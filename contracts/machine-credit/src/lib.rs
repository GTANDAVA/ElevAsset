//! ElevAsset v2 — machine_credit
//!
//! Two sides of one contract:
//!
//! 1. **Operate.** An owner registers a machine that earns money (robotaxi,
//!    patrol robot, host robot...). Riders pay fares to the machine. Every
//!    fare is split at once by a waterfall: maintenance reserve, then the
//!    lender (if the machine is pledged), then the owner. Every fare is also
//!    recorded, so the machine builds an on-chain revenue history.
//!
//! 2. **Borrow.** The machine is the collateral. Its proven revenue sets how
//!    much its owner may borrow. A lender publishes an offer, the owner
//!    accepts it with the machine. While the loan runs, the machine cannot be
//!    sold or pledged twice.
//!
//! If installments are missed, the loan climbs a ladder, recomputed from the
//! ledger clock on every call (no keeper, no admin):
//!
//! | Status     | Fares (after reserve)                    | Who controls the machine |
//! |------------|------------------------------------------|--------------------------|
//! | Current    | `share_bps` to the lender, rest to owner | owner                    |
//! | Late       | same (grace window)                      | owner                    |
//! | Seized     | 100% to the lender until arrears paid    | lender                   |
//! | Foreclosed | the machine now belongs to the lender    | lender, owner locked out |
//!
//! Foreclosure happens once `foreclose_after` installments are unpaid past
//! the grace window. The debt is then settled by the machine itself.
//!
//! **Revenue must be real.** Every fare is co-signed by the machine's
//! operator (the fleet company that runs the meter), and an owner cannot
//! pay their own machine. A lender's offer names the one operator it trusts,
//! so a machine whose rides nobody vouches for cannot borrow from it.
//!
//! There is no admin key. Funds never stay in this contract: every transfer
//! goes straight from the payer to the receiver. A lender's offer is backed
//! by a token allowance, not by a deposit.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Symbol,
};

const BPS: i128 = 10_000;
/// Owners may borrow up to this share of the revenue the machine has proven.
pub const ADVANCE_BPS: i128 = 5_000;
/// Maintenance reserve is capped so the waterfall always leaves money to pay.
pub const MAX_RESERVE_BPS: u32 = 3_000;
const DAY_IN_LEDGERS: u32 = 17_280;
// Records are small, so keeping them alive is cheap. The contract code and
// instance are not bumped on each call (24 KB of rent would land on one
// unlucky user): anyone can extend them with `stellar contract extend`.
const TTL_THRESHOLD: u32 = 3 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 7 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// (horizon_secs, min_history_secs), set once at deploy.
    Config,
    /// The one token machines and offers use (testnet USDC), set once at deploy.
    Token,
    NextMachine,
    NextOffer,
    Machine(u32),
    Offer(u32),
    Loan(u32),
}

/// A machine and its on-chain revenue history.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Machine {
    pub owner: Address,
    /// "robotaxi", "patrol", "host", "housekeeping", "waiter"...
    pub kind: Symbol,
    /// Token the fares are paid in (testnet USDC via its SAC).
    pub token: Address,
    /// Fleet operator that co-signs every fare: it vouches the ride happened.
    pub operator: Address,
    /// Where the maintenance reserve goes (charging, cleaning, repairs).
    pub reserve_to: Address,
    pub reserve_bps: u32,
    pub registered_at: u64,
    /// Fares earned after the maintenance reserve, since registration.
    pub earned: i128,
    pub rides: u32,
    /// True while a loan runs on this machine (the loan is keyed by machine id).
    pub pledged: bool,
}

/// A lender's standing offer. Backed by an allowance, not a deposit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub lender: Address,
    pub token: Address,
    pub principal: i128,
    pub total_due: i128,
    pub installment: i128,
    pub period_secs: u64,
    pub grace_secs: u64,
    /// Lender's cut of each fare (after reserve) while on schedule.
    pub share_bps: u32,
    /// Unpaid installments (past grace) after which the machine goes to the lender.
    pub foreclose_after: u32,
    /// The only operator whose machines may take this offer.
    pub operator: Address,
    /// Highest maintenance reserve a machine may take before the lender is paid.
    pub max_reserve_bps: u32,
    /// Last ledger of the allowance that backs this offer.
    pub expiration_ledger: u32,
    pub open: bool,
}

/// A running loan on one machine.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub offer_id: u32,
    pub lender: Address,
    pub borrower: Address,
    pub principal: i128,
    pub total_due: i128,
    pub installment: i128,
    pub period_secs: u64,
    pub grace_secs: u64,
    pub share_bps: u32,
    pub foreclose_after: u32,
    pub start: u64,
    pub repaid: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// Not pledged.
    Free = 0,
    Current = 1,
    /// An installment is overdue, still inside the grace window.
    Late = 2,
    /// Overdue past grace: fares go to the lender, owner loses private use.
    Seized = 3,
    /// Too many installments missed: the machine belongs to the lender.
    Foreclosed = 4,
}

/// What a fare does under the machine's current state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub to_reserve: i128,
    pub to_lender: i128,
    pub to_owner: i128,
    pub status: Status,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
/// Codes start at 101 so they never clash with token (SAC) error codes.
pub enum Error {
    InvalidAmount = 101,
    InvalidTerms = 102,
    MachineNotFound = 103,
    OfferNotFound = 104,
    OfferClosed = 105,
    AlreadyPledged = 106,
    NotPledged = 107,
    OverCreditLimit = 108,
    WrongToken = 109,
    SameParty = 110,
    Foreclosed = 111,
    NotForeclosed = 112,
    /// The owner (or the reserve account) paid their own machine.
    SelfPaid = 113,
    /// The machine's operator is not the one this offer trusts.
    WrongOperator = 114,
    /// The allowance behind this offer has expired.
    OfferExpired = 115,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MachineRegistered {
    #[topic]
    pub machine_id: u32,
    pub owner: Address,
    pub kind: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MachineTransferred {
    #[topic]
    pub machine_id: u32,
    pub from: Address,
    pub to: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferPublished {
    #[topic]
    pub offer_id: u32,
    pub lender: Address,
    pub principal: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferCancelled {
    #[topic]
    pub offer_id: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Borrowed {
    #[topic]
    pub machine_id: u32,
    pub offer_id: u32,
    pub borrower: Address,
    pub lender: Address,
    pub principal: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RidePaid {
    #[topic]
    pub machine_id: u32,
    pub fare: i128,
    pub to_reserve: i128,
    pub to_lender: i128,
    pub to_owner: i128,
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

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanClosed {
    #[topic]
    pub machine_id: u32,
    pub foreclosed: bool,
}

#[contract]
pub struct MachineCredit;

#[contractimpl]
impl MachineCredit {
    /// `horizon_secs`: revenue is projected over this window to set the
    /// credit limit (90 days on mainnet; minutes on the testnet demo).
    /// `min_history_secs`: a younger machine is treated as this old, so a
    /// lucky first hour cannot inflate its limit. Set once, no admin.
    /// `token`: the only token fares and loans use (testnet USDC).
    pub fn __constructor(env: Env, horizon_secs: u64, min_history_secs: u64, token: Address) {
        if horizon_secs == 0 || min_history_secs == 0 {
            panic!("horizon and min history must be > 0");
        }
        env.storage()
            .instance()
            .set(&DataKey::Config, &(horizon_secs, min_history_secs));
        env.storage().instance().set(&DataKey::Token, &token);
    }

    /// The token every machine and offer uses.
    pub fn token(env: Env) -> Address {
        token_of(&env)
    }

    // ---------------- Operate ----------------

    /// Register a machine run by `operator`. Returns its id.
    pub fn register_machine(
        env: Env,
        owner: Address,
        kind: Symbol,
        operator: Address,
        reserve_to: Address,
        reserve_bps: u32,
    ) -> Result<u32, Error> {
        owner.require_auth();
        if reserve_bps > MAX_RESERVE_BPS {
            return Err(Error::InvalidTerms);
        }
        let token = token_of(&env);
        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextMachine)
            .unwrap_or(0);
        let m = Machine {
            owner: owner.clone(),
            kind: kind.clone(),
            token,
            operator,
            reserve_to,
            reserve_bps,
            registered_at: env.ledger().timestamp(),
            earned: 0,
            rides: 0,
            pledged: false,
        };
        put(&env, DataKey::Machine(id), &m);
        env.storage()
            .instance()
            .set(&DataKey::NextMachine, &(id + 1));
        MachineRegistered {
            machine_id: id,
            owner,
            kind,
        }
        .publish(&env);
        Ok(id)
    }

    /// A rider pays a fare to the machine. Split at once by the waterfall:
    /// maintenance reserve, lender, owner. Recorded in the revenue history.
    /// The machine's operator co-signs: it vouches that the ride happened.
    pub fn pay_ride(env: Env, machine_id: u32, rider: Address, fare: i128) -> Result<Split, Error> {
        rider.require_auth();
        if fare <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        let mut m = get_machine(&env, machine_id)?;
        m.operator.require_auth();
        // Paying yourself would only inflate the revenue history.
        if rider == m.owner || rider == m.reserve_to {
            return Err(Error::SelfPaid);
        }
        // A foreclosure is settled before the fare: the lender is the owner now.
        if m.pledged {
            let loan = get_loan(&env, machine_id)?;
            if status_at(&loan, now) == Status::Foreclosed {
                foreclose(&env, machine_id, &mut m, &loan);
            }
        }
        let loan = if m.pledged {
            Some(get_loan(&env, machine_id)?)
        } else {
            None
        };
        let split = split_fare(&m, loan.as_ref(), now, fare);

        let tok = token::TokenClient::new(&env, &m.token);
        if split.to_reserve > 0 {
            tok.transfer(&rider, &m.reserve_to, &split.to_reserve);
        }
        if let Some(mut loan) = loan {
            if split.to_lender > 0 {
                tok.transfer(&rider, &loan.lender, &split.to_lender);
                loan.repaid += split.to_lender;
            }
            if loan.repaid >= loan.total_due {
                close_loan(&env, machine_id, &mut m, false);
            } else {
                put(&env, DataKey::Loan(machine_id), &loan);
            }
        }
        if split.to_owner > 0 {
            tok.transfer(&rider, &m.owner, &split.to_owner);
        }
        m.earned += fare - split.to_reserve;
        m.rides += 1;
        put(&env, DataKey::Machine(machine_id), &m);

        RidePaid {
            machine_id,
            fare,
            to_reserve: split.to_reserve,
            to_lender: split.to_lender,
            to_owner: split.to_owner,
            status: split.status,
        }
        .publish(&env);
        Ok(split)
    }

    /// Sell or give a machine. Refused while it is pledged.
    pub fn transfer_machine(env: Env, machine_id: u32, to: Address) -> Result<(), Error> {
        let mut m = get_machine(&env, machine_id)?;
        m.owner.require_auth();
        if m.pledged {
            return Err(Error::AlreadyPledged);
        }
        let from = m.owner.clone();
        m.owner = to.clone();
        put(&env, DataKey::Machine(machine_id), &m);
        MachineTransferred {
            machine_id,
            from,
            to,
        }
        .publish(&env);
        Ok(())
    }

    // ---------------- Borrow ----------------

    /// A lender publishes an offer. In the same call the lender allows this
    /// contract to move `principal` from the lender's account, until
    /// `expiration_ledger`. No money leaves the lender until an owner accepts.
    #[allow(clippy::too_many_arguments)]
    pub fn publish_offer(
        env: Env,
        lender: Address,
        token: Address,
        principal: i128,
        total_due: i128,
        installment: i128,
        period_secs: u64,
        grace_secs: u64,
        share_bps: u32,
        foreclose_after: u32,
        operator: Address,
        max_reserve_bps: u32,
        expiration_ledger: u32,
    ) -> Result<u32, Error> {
        lender.require_auth();
        if token != token_of(&env) {
            return Err(Error::WrongToken);
        }
        if principal <= 0 || total_due < principal || installment <= 0 || installment > total_due {
            return Err(Error::InvalidAmount);
        }
        if period_secs == 0
            || grace_secs >= period_secs
            || share_bps == 0
            || share_bps > 10_000
            || foreclose_after < 2
            || max_reserve_bps > MAX_RESERVE_BPS
            || expiration_ledger < env.ledger().sequence()
        {
            return Err(Error::InvalidTerms);
        }
        // One allowance per (lender, contract): add this offer on top of the
        // lender's other open offers instead of overwriting them.
        let tok = token::TokenClient::new(&env, &token);
        let me = env.current_contract_address();
        let current = tok.allowance(&lender, &me);
        tok.approve(&lender, &me, &(current + principal), &expiration_ledger);
        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextOffer)
            .unwrap_or(0);
        let offer = Offer {
            lender: lender.clone(),
            token,
            principal,
            total_due,
            installment,
            period_secs,
            grace_secs,
            share_bps,
            foreclose_after,
            operator,
            max_reserve_bps,
            expiration_ledger,
            open: true,
        };
        put(&env, DataKey::Offer(id), &offer);
        env.storage().instance().set(&DataKey::NextOffer, &(id + 1));
        OfferPublished {
            offer_id: id,
            lender,
            principal,
        }
        .publish(&env);
        Ok(id)
    }

    /// The lender withdraws an offer nobody accepted.
    pub fn cancel_offer(env: Env, offer_id: u32) -> Result<(), Error> {
        let mut offer = get_offer(&env, offer_id)?;
        offer.lender.require_auth();
        if !offer.open {
            return Err(Error::OfferClosed);
        }
        offer.open = false;
        put(&env, DataKey::Offer(offer_id), &offer);
        // Take back only this offer's part of the lender's allowance.
        let tok = token::TokenClient::new(&env, &offer.token);
        let me = env.current_contract_address();
        let left = tok.allowance(&offer.lender, &me) - offer.principal;
        if left > 0 && offer.expiration_ledger >= env.ledger().sequence() {
            tok.approve(&offer.lender, &me, &left, &offer.expiration_ledger);
        } else {
            tok.approve(&offer.lender, &me, &0, &0);
        }
        OfferCancelled { offer_id }.publish(&env);
        Ok(())
    }

    /// The owner pledges the machine and accepts an offer. The principal goes
    /// straight from the lender to the owner.
    pub fn borrow(env: Env, machine_id: u32, offer_id: u32) -> Result<(), Error> {
        let mut m = get_machine(&env, machine_id)?;
        m.owner.require_auth();
        if m.pledged {
            return Err(Error::AlreadyPledged);
        }
        let mut offer = get_offer(&env, offer_id)?;
        if !offer.open {
            return Err(Error::OfferClosed);
        }
        if offer.token != m.token {
            return Err(Error::WrongToken);
        }
        if offer.lender == m.owner {
            return Err(Error::SameParty);
        }
        if offer.operator != m.operator {
            return Err(Error::WrongOperator);
        }
        if m.reserve_bps > offer.max_reserve_bps {
            return Err(Error::InvalidTerms);
        }
        if offer.expiration_ledger < env.ledger().sequence() {
            return Err(Error::OfferExpired);
        }
        if offer.principal > limit_of(&env, &m) {
            return Err(Error::OverCreditLimit);
        }
        token::TokenClient::new(&env, &offer.token).transfer_from(
            &env.current_contract_address(),
            &offer.lender,
            &m.owner,
            &offer.principal,
        );
        offer.open = false;
        put(&env, DataKey::Offer(offer_id), &offer);
        let loan = Loan {
            offer_id,
            lender: offer.lender.clone(),
            borrower: m.owner.clone(),
            principal: offer.principal,
            total_due: offer.total_due,
            installment: offer.installment,
            period_secs: offer.period_secs,
            grace_secs: offer.grace_secs,
            share_bps: offer.share_bps,
            foreclose_after: offer.foreclose_after,
            start: env.ledger().timestamp(),
            repaid: 0,
        };
        put(&env, DataKey::Loan(machine_id), &loan);
        m.pledged = true;
        put(&env, DataKey::Machine(machine_id), &m);
        Borrowed {
            machine_id,
            offer_id,
            borrower: m.owner,
            lender: offer.lender,
            principal: offer.principal,
        }
        .publish(&env);
        Ok(())
    }

    /// The borrower pays the lender directly, on top of the fares. Never
    /// takes more than what is still owed. Returns the amount taken.
    pub fn repay(env: Env, machine_id: u32, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Err(Error::NotPledged);
        }
        let mut loan = get_loan(&env, machine_id)?;
        loan.borrower.require_auth();
        if status_at(&loan, env.ledger().timestamp()) == Status::Foreclosed {
            return Err(Error::Foreclosed);
        }
        let left = loan.total_due - loan.repaid;
        let paid = if amount < left { amount } else { left };
        token::TokenClient::new(&env, &m.token).transfer(&loan.borrower, &loan.lender, &paid);
        loan.repaid += paid;
        Repayment {
            machine_id,
            amount: paid,
            repaid: loan.repaid,
        }
        .publish(&env);
        if loan.repaid >= loan.total_due {
            close_loan(&env, machine_id, &mut m, false);
            put(&env, DataKey::Machine(machine_id), &m);
        } else {
            put(&env, DataKey::Loan(machine_id), &loan);
        }
        Ok(paid)
    }

    /// The lender records a foreclosure on the registry. Anyone may call it:
    /// it only writes down what the clock already decided.
    pub fn settle_foreclosure(env: Env, machine_id: u32) -> Result<Address, Error> {
        let mut m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Err(Error::NotPledged);
        }
        let loan = get_loan(&env, machine_id)?;
        if status_at(&loan, env.ledger().timestamp()) != Status::Foreclosed {
            return Err(Error::NotForeclosed);
        }
        foreclose(&env, machine_id, &mut m, &loan);
        put(&env, DataKey::Machine(machine_id), &m);
        Ok(m.owner)
    }

    // ---------------- read-only views (free) ----------------

    pub fn machine(env: Env, machine_id: u32) -> Result<Machine, Error> {
        get_machine(&env, machine_id)
    }

    pub fn offer(env: Env, offer_id: u32) -> Result<Offer, Error> {
        get_offer(&env, offer_id)
    }

    pub fn loan(env: Env, machine_id: u32) -> Result<Loan, Error> {
        let m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Err(Error::NotPledged);
        }
        get_loan(&env, machine_id)
    }

    pub fn status(env: Env, machine_id: u32) -> Result<Status, Error> {
        let m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Ok(Status::Free);
        }
        Ok(status_at(
            &get_loan(&env, machine_id)?,
            env.ledger().timestamp(),
        ))
    }

    /// Amount that should have been paid by now but was not.
    pub fn arrears(env: Env, machine_id: u32) -> Result<i128, Error> {
        let m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Ok(0);
        }
        Ok(arrears_at(
            &get_loan(&env, machine_id)?,
            env.ledger().timestamp(),
        ))
    }

    /// Most this machine's owner may borrow now, from its proven revenue.
    pub fn credit_limit(env: Env, machine_id: u32) -> Result<i128, Error> {
        let m = get_machine(&env, machine_id)?;
        Ok(limit_of(&env, &m))
    }

    /// Who the machine obeys right now: the owner, or the lender while the
    /// loan is seized or foreclosed.
    pub fn controller(env: Env, machine_id: u32) -> Result<Address, Error> {
        let m = get_machine(&env, machine_id)?;
        if !m.pledged {
            return Ok(m.owner);
        }
        let loan = get_loan(&env, machine_id)?;
        Ok(match status_at(&loan, env.ledger().timestamp()) {
            Status::Seized | Status::Foreclosed => loan.lender,
            _ => m.owner,
        })
    }

    /// May `who` use the machine privately (outside paid rides)?
    /// The owner loses this while seized, and for good once foreclosed.
    /// Paid rides stay open to everyone, so the machine keeps earning.
    pub fn can_use(env: Env, machine_id: u32, who: Address) -> Result<bool, Error> {
        Ok(who == Self::controller(env, machine_id)?)
    }

    /// Preview of what a fare would do right now (no transfer).
    pub fn preview_ride(env: Env, machine_id: u32, fare: i128) -> Result<Split, Error> {
        if fare <= 0 {
            return Err(Error::InvalidAmount);
        }
        let m = get_machine(&env, machine_id)?;
        let loan = if m.pledged {
            Some(get_loan(&env, machine_id)?)
        } else {
            None
        };
        Ok(split_fare(
            &m,
            loan.as_ref(),
            env.ledger().timestamp(),
            fare,
        ))
    }
}

// ---------------- pure logic ----------------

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
    let arrears = arrears_at(loan, now);
    if arrears == 0 {
        return Status::Current;
    }
    // Due date of the oldest unpaid installment.
    let paid_periods = (loan.repaid / loan.installment) as u64;
    let oldest_due = loan.start + (paid_periods + 1) * loan.period_secs;
    if now < oldest_due + loan.grace_secs {
        return Status::Late;
    }
    // Installments unpaid, rounded up: a partly paid one still counts.
    let missed = (arrears + loan.installment - 1) / loan.installment;
    if missed >= loan.foreclose_after as i128 {
        Status::Foreclosed
    } else {
        Status::Seized
    }
}

fn split_fare(m: &Machine, loan: Option<&Loan>, now: u64, fare: i128) -> Split {
    let to_reserve = fare * m.reserve_bps as i128 / BPS;
    let net = fare - to_reserve;
    let Some(loan) = loan else {
        return Split {
            to_reserve,
            to_lender: 0,
            to_owner: net,
            status: Status::Free,
        };
    };
    let status = status_at(loan, now);
    let left = loan.total_due - loan.repaid;
    let share = |amount: i128| amount * loan.share_bps as i128 / BPS;
    let wanted = match status {
        // Settled before the split; a preview shows the lender as owner.
        Status::Foreclosed | Status::Free => net,
        Status::Seized => {
            let arrears = arrears_at(loan, now);
            if net <= arrears {
                net
            } else {
                arrears + share(net - arrears)
            }
        }
        Status::Current | Status::Late => share(net),
    };
    let mut to_lender = if wanted < net { wanted } else { net };
    if status != Status::Foreclosed && to_lender > left {
        to_lender = left;
    }
    Split {
        to_reserve,
        to_lender,
        to_owner: net - to_lender,
        status,
    }
}

/// Revenue earned per second since registration (floored at the minimum
/// history), projected over the horizon, times the advance rate.
fn limit_of(env: &Env, m: &Machine) -> i128 {
    if m.pledged || m.earned <= 0 {
        return 0;
    }
    let (horizon, min_history): (u64, u64) =
        env.storage().instance().get(&DataKey::Config).unwrap();
    let age = env.ledger().timestamp().saturating_sub(m.registered_at);
    let age = if age < min_history { min_history } else { age };
    m.earned * horizon as i128 / age as i128 * ADVANCE_BPS / BPS
}

// ---------------- state changes ----------------

fn foreclose(env: &Env, machine_id: u32, m: &mut Machine, loan: &Loan) {
    let from = m.owner.clone();
    m.owner = loan.lender.clone();
    // Repossessed machines restart their history with the new owner.
    m.earned = 0;
    m.rides = 0;
    m.registered_at = env.ledger().timestamp();
    close_loan(env, machine_id, m, true);
    MachineTransferred {
        machine_id,
        from,
        to: loan.lender.clone(),
    }
    .publish(env);
}

fn close_loan(env: &Env, machine_id: u32, m: &mut Machine, foreclosed: bool) {
    m.pledged = false;
    env.storage()
        .persistent()
        .remove(&DataKey::Loan(machine_id));
    LoanClosed {
        machine_id,
        foreclosed,
    }
    .publish(env);
}

// ---------------- storage ----------------

fn put<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: DataKey, v: &T) {
    env.storage().persistent().set(&key, v);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn token_of(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Token).unwrap()
}

fn get_machine(env: &Env, id: u32) -> Result<Machine, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Machine(id))
        .ok_or(Error::MachineNotFound)
}

fn get_offer(env: &Env, id: u32) -> Result<Offer, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Offer(id))
        .ok_or(Error::OfferNotFound)
}

fn get_loan(env: &Env, machine_id: u32) -> Result<Loan, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Loan(machine_id))
        .ok_or(Error::NotPledged)
}

#[cfg(test)]
mod test;
