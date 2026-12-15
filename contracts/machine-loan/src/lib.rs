//! ElevAsset — machine_loan
//!
//! A machine that earns money (a robotaxi, a delivery robot, a charger...)
//! pays off its own loan with its fares.
//!
//! * While the loan is on schedule, each fare is split: `share_bps` goes to
//!   the lender, the rest to the borrower (the machine's owner).
//! * If an installment is still unpaid `grace_secs` after its due date, the
//!   loan is **seized**: fares go 100% to the lender until the arrears are
//!   covered. Then the normal split comes back on its own.
//!
//! Seizure is a *state*, not an action: no keeper, no admin, no extra
//! transaction. It is recomputed from the ledger clock on every call.
//!
//! There is no admin key. Nobody can move funds or change the terms of a
//! running loan. Funds never stay in this contract: every payment goes
//! straight from the payer to the lender and the borrower.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const BPS: i128 = 10_000;
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextId,
    Loan(u32),
}

/// Terms and progress of one machine's loan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub lender: Address,
    pub borrower: Address,
    /// Token used for the loan and the fares (testnet USDC via its SAC).
    pub token: Address,
    /// Amount sent to the borrower at creation.
    pub principal: i128,
    /// Total the borrower must pay back (principal + the lender's fee).
    pub total_due: i128,
    /// Amount due at the end of each period.
    pub installment: i128,
    pub period_secs: u64,
    pub grace_secs: u64,
    /// Lender's cut of each fare while the loan is on schedule (basis points).
    pub share_bps: u32,
    pub start: u64,
    /// Total already paid back to the lender.
    pub repaid: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// Nothing overdue.
    Current = 0,
    /// An installment is overdue, still inside the grace window.
    Late = 1,
    /// Overdue past the grace window: fares go to the lender.
    Seized = 2,
    /// Fully paid back.
    Repaid = 3,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidTerms = 2,
    LoanNotFound = 3,
    LoanClosed = 4,
    SameParty = 5,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanCreated {
    #[topic]
    pub machine_id: u32,
    pub lender: Address,
    pub borrower: Address,
    pub principal: i128,
    pub total_due: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RidePaid {
    #[topic]
    pub machine_id: u32,
    pub fare: i128,
    pub to_lender: i128,
    pub to_borrower: i128,
    pub status: Status,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Repayment {
    #[topic]
    pub machine_id: u32,
    pub amount: i128,
    pub repaid: i128,
}

/// What a fare does under the loan's current state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub to_lender: i128,
    pub to_borrower: i128,
    pub status: Status,
}

#[contract]
pub struct MachineLoan;

#[contractimpl]
impl MachineLoan {
    /// The lender funds a machine: `principal` goes straight to the borrower.
    /// Returns the new machine id.
    #[allow(clippy::too_many_arguments)]
    pub fn create_loan(
        env: Env,
        lender: Address,
        borrower: Address,
        token: Address,
        principal: i128,
        total_due: i128,
        installment: i128,
        period_secs: u64,
        grace_secs: u64,
        share_bps: u32,
    ) -> Result<u32, Error> {
        lender.require_auth();
        if lender == borrower {
            return Err(Error::SameParty);
        }
        if principal <= 0 || total_due < principal || installment <= 0 || installment > total_due
        {
            return Err(Error::InvalidAmount);
        }
        if period_secs == 0 || grace_secs >= period_secs || share_bps == 0 || share_bps > 10_000 {
            return Err(Error::InvalidTerms);
        }

        let id: u32 = env.storage().instance().get(&DataKey::NextId).unwrap_or(0);
        let loan = Loan {
            lender: lender.clone(),
            borrower: borrower.clone(),
            token: token.clone(),
            principal,
            total_due,
            installment,
            period_secs,
            grace_secs,
            share_bps,
            start: env.ledger().timestamp(),
            repaid: 0,
        };
        save(&env, id, &loan);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        token::TokenClient::new(&env, &token).transfer(&lender, &borrower, &principal);

        LoanCreated {
            machine_id: id,
            lender,
            borrower,
            principal,
            total_due,
        }
        .publish(&env);
        Ok(id)
    }

    /// A rider pays a fare to the machine. The contract splits it at once
    /// between lender and borrower, according to the loan's state.
    pub fn pay_ride(env: Env, machine_id: u32, rider: Address, fare: i128) -> Result<Split, Error> {
        rider.require_auth();
        if fare <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut loan = load(&env, machine_id)?;
        let split = split_fare(&loan, env.ledger().timestamp(), fare);

        let tok = token::TokenClient::new(&env, &loan.token);
        if split.to_lender > 0 {
            tok.transfer(&rider, &loan.lender, &split.to_lender);
            loan.repaid += split.to_lender;
        }
        if split.to_borrower > 0 {
            tok.transfer(&rider, &loan.borrower, &split.to_borrower);
        }
        save(&env, machine_id, &loan);

        RidePaid {
            machine_id,
            fare,
            to_lender: split.to_lender,
            to_borrower: split.to_borrower,
            status: split.status,
        }
        .publish(&env);
        Ok(split)
    }

    /// The borrower pays the lender directly, on top of the fares.
    /// Never takes more than what is still owed. Returns the amount taken.
    pub fn repay(env: Env, machine_id: u32, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut loan = load(&env, machine_id)?;
        loan.borrower.require_auth();
        let left = loan.total_due - loan.repaid;
        if left <= 0 {
            return Err(Error::LoanClosed);
        }
        let paid = if amount < left { amount } else { left };
        token::TokenClient::new(&env, &loan.token).transfer(&loan.borrower, &loan.lender, &paid);
        loan.repaid += paid;
        save(&env, machine_id, &loan);

        Repayment {
            machine_id,
            amount: paid,
            repaid: loan.repaid,
        }
        .publish(&env);
        Ok(paid)
    }

    // ---------- read-only views (free to call) ----------

    pub fn loan(env: Env, machine_id: u32) -> Result<Loan, Error> {
        load(&env, machine_id)
    }

    pub fn status(env: Env, machine_id: u32) -> Result<Status, Error> {
        let loan = load(&env, machine_id)?;
        Ok(status_at(&loan, env.ledger().timestamp()))
    }

    /// Amount that should have been paid by now but was not.
    pub fn arrears(env: Env, machine_id: u32) -> Result<i128, Error> {
        let loan = load(&env, machine_id)?;
        Ok(arrears_at(&loan, env.ledger().timestamp()))
    }

    /// Who controls the machine right now: the borrower, or the lender
    /// while the loan is seized. A machine's software obeys this address.
    pub fn controller(env: Env, machine_id: u32) -> Result<Address, Error> {
        let loan = load(&env, machine_id)?;
        Ok(match status_at(&loan, env.ledger().timestamp()) {
            Status::Seized => loan.lender,
            _ => loan.borrower,
        })
    }

    /// Preview of what a fare would do right now (no transfer).
    pub fn preview_ride(env: Env, machine_id: u32, fare: i128) -> Result<Split, Error> {
        if fare <= 0 {
            return Err(Error::InvalidAmount);
        }
        let loan = load(&env, machine_id)?;
        Ok(split_fare(&loan, env.ledger().timestamp(), fare))
    }
}

// ---------- pure logic (no storage, easy to test) ----------

/// Total that should be paid by time `now`.
fn expected_at(loan: &Loan, now: u64) -> i128 {
    let periods = (now.saturating_sub(loan.start) / loan.period_secs) as i128;
    let expected = loan.installment.saturating_mul(periods);
    if expected > loan.total_due {
        loan.total_due
    } else {
        expected
    }
}

fn arrears_at(loan: &Loan, now: u64) -> i128 {
    let gap = expected_at(loan, now) - loan.repaid;
    if gap > 0 {
        gap
    } else {
        0
    }
}

fn status_at(loan: &Loan, now: u64) -> Status {
    if loan.repaid >= loan.total_due {
        return Status::Repaid;
    }
    if arrears_at(loan, now) == 0 {
        return Status::Current;
    }
    // Due date of the oldest unpaid installment.
    let paid_periods = (loan.repaid / loan.installment) as u64;
    let oldest_due = loan.start + (paid_periods + 1) * loan.period_secs;
    if now >= oldest_due + loan.grace_secs {
        Status::Seized
    } else {
        Status::Late
    }
}

fn split_fare(loan: &Loan, now: u64, fare: i128) -> Split {
    let status = status_at(loan, now);
    let left = loan.total_due - loan.repaid;
    let share = |amount: i128| amount * loan.share_bps as i128 / BPS;
    let wanted = match status {
        Status::Repaid => 0,
        // Seized: the lender takes everything until the arrears are covered,
        // then the normal share of what is left of the fare.
        Status::Seized => {
            let arrears = arrears_at(loan, now);
            if fare <= arrears {
                fare
            } else {
                arrears + share(fare - arrears)
            }
        }
        Status::Current | Status::Late => share(fare),
    };
    let mut to_lender = if wanted < fare { wanted } else { fare };
    if to_lender > left {
        to_lender = left;
    }
    if to_lender < 0 {
        to_lender = 0;
    }
    Split {
        to_lender,
        to_borrower: fare - to_lender,
        status,
    }
}

fn load(env: &Env, id: u32) -> Result<Loan, Error> {
    let key = DataKey::Loan(id);
    let loan: Loan = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::LoanNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Ok(loan)
}

fn save(env: &Env, id: u32, loan: &Loan) {
    let key = DataKey::Loan(id);
    env.storage().persistent().set(&key, loan);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
