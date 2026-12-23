#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

const USDC: i128 = 10_000_000;
const PERIOD: u64 = 300;
const GRACE: u64 = 180;
const HORIZON: u64 = 3_600; // demo: revenue projected over 1 h
const MIN_HISTORY: u64 = 600; // demo: a machine counts as at least 10 min old

struct S<'a> {
    env: Env,
    c: MachineCreditClient<'a>,
    usdc: TokenClient<'a>,
    lender: Address,
    owner: Address,
    rider: Address,
    garage: Address,
    fleet: Address,
}

fn setup() -> S<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    env.ledger().set_sequence_number(100);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let usdc = TokenClient::new(&env, &sac.address());
    let mint = StellarAssetClient::new(&env, &sac.address());
    let lender = Address::generate(&env);
    let owner = Address::generate(&env);
    let rider = Address::generate(&env);
    let garage = Address::generate(&env);
    let fleet = Address::generate(&env);
    mint.mint(&lender, &(10_000 * USDC));
    mint.mint(&rider, &(100_000 * USDC));
    mint.mint(&owner, &(500 * USDC));
    let id = env.register(MachineCredit, (HORIZON, MIN_HISTORY, sac.address()));
    let c = MachineCreditClient::new(&env, &id);
    S {
        env,
        c,
        usdc,
        lender,
        owner,
        rider,
        garage,
        fleet,
    }
}

fn at(s: &S, t: u64) {
    s.env.ledger().set_timestamp(1_000 + t);
}

/// Robotaxi with a 10% maintenance reserve.
fn taxi(s: &S) -> u32 {
    s.c.register_machine(
        &s.owner,
        &symbol_short!("robotaxi"),
        &s.fleet,
        &s.garage,
        &1_000,
    )
}

/// 100 USDC lent, 110 to pay back, 10 every 5 min, 30% of fares, foreclose after 3.
fn offer(s: &S) -> u32 {
    s.c.publish_offer(
        &s.lender,
        &s.usdc.address,
        &(100 * USDC),
        &(110 * USDC),
        &(10 * USDC),
        &PERIOD,
        &GRACE,
        &3_000,
        &3,
        &s.fleet,
        &1_000,
        &10_000,
    )
}

/// Taxi earns 360 USDC net in its first 10 min -> limit 360 * 3600/600 * 50% = 1,080.
fn proven_taxi(s: &S) -> u32 {
    let id = taxi(s);
    s.c.pay_ride(&id, &s.rider, &(400 * USDC)); // net 360 after 10%
    at(s, MIN_HISTORY);
    id
}

fn pledged(s: &S) -> u32 {
    let id = proven_taxi(s);
    let o = offer(s);
    s.c.borrow(&id, &o);
    id
}

// ---------- Operate ----------

#[test]
fn free_machine_fare_goes_to_reserve_and_owner() {
    let s = setup();
    let id = taxi(&s);
    let split = s.c.pay_ride(&id, &s.rider, &(10 * USDC));
    assert_eq!(
        split,
        Split {
            to_reserve: USDC,
            to_lender: 0,
            to_owner: 9 * USDC,
            status: Status::Free
        }
    );
    assert_eq!(s.usdc.balance(&s.garage), USDC);
    assert_eq!(s.usdc.balance(&s.owner), 509 * USDC);
    let m = s.c.machine(&id);
    assert_eq!((m.earned, m.rides), (9 * USDC, 1));
}

#[test]
fn reserve_is_capped() {
    let s = setup();
    assert_eq!(
        s.c.try_register_machine(
            &s.owner,
            &symbol_short!("waiter"),
            &s.fleet,
            &s.garage,
            &3_001
        ),
        Err(Ok(Error::InvalidTerms))
    );
}

#[test]
fn machine_can_be_sold_when_free() {
    let s = setup();
    let id = taxi(&s);
    s.c.transfer_machine(&id, &s.rider);
    assert_eq!(s.c.machine(&id).owner, s.rider);
}

// ---------- Credit limit ----------

#[test]
fn new_machine_cannot_borrow() {
    let s = setup();
    let id = taxi(&s);
    assert_eq!(s.c.credit_limit(&id), 0);
    let o = offer(&s);
    assert_eq!(s.c.try_borrow(&id, &o), Err(Ok(Error::OverCreditLimit)));
}

#[test]
fn credit_limit_is_half_of_projected_proven_revenue() {
    let s = setup();
    let id = proven_taxi(&s);
    assert_eq!(s.c.credit_limit(&id), 1_080 * USDC);
    // Twice as old with the same revenue: half the rate, half the limit.
    at(&s, 2 * MIN_HISTORY);
    assert_eq!(s.c.credit_limit(&id), 540 * USDC);
}

#[test]
fn lucky_first_minute_does_not_inflate_the_limit() {
    let s = setup();
    let id = taxi(&s);
    s.c.pay_ride(&id, &s.rider, &(10 * USDC)); // net 9
    at(&s, 60); // 1 min old, counted as 10 min
    assert_eq!(s.c.credit_limit(&id), 9 * USDC * 6 / 2);
}

// ---------- Borrow ----------

#[test]
fn offer_moves_no_money_until_accepted() {
    let s = setup();
    offer(&s);
    assert_eq!(s.usdc.balance(&s.lender), 10_000 * USDC);
    assert_eq!(s.usdc.allowance(&s.lender, &s.c.address), 100 * USDC);
}

#[test]
fn borrow_sends_principal_from_lender_to_owner() {
    let s = setup();
    let id = pledged(&s);
    assert_eq!(s.usdc.balance(&s.lender), 9_900 * USDC);
    assert!(s.c.machine(&id).pledged);
    assert_eq!(s.c.status(&id), Status::Current);
    assert_eq!(s.c.credit_limit(&id), 0);
    assert_eq!(s.usdc.balance(&s.c.address), 0);
}

#[test]
fn pledged_machine_cannot_be_sold_or_pledged_twice() {
    let s = setup();
    let id = pledged(&s);
    assert_eq!(
        s.c.try_transfer_machine(&id, &s.rider),
        Err(Ok(Error::AlreadyPledged))
    );
    let o2 = offer(&s);
    assert_eq!(s.c.try_borrow(&id, &o2), Err(Ok(Error::AlreadyPledged)));
}

#[test]
fn an_offer_is_taken_once_and_can_be_cancelled() {
    let s = setup();
    let a = proven_taxi(&s);
    let b = proven_taxi(&s);
    let o = offer(&s);
    s.c.borrow(&a, &o);
    assert_eq!(s.c.try_borrow(&b, &o), Err(Ok(Error::OfferClosed)));
    let o2 = offer(&s);
    s.c.cancel_offer(&o2);
    assert_eq!(s.usdc.allowance(&s.lender, &s.c.address), 0);
    assert_eq!(s.c.try_borrow(&b, &o2), Err(Ok(Error::OfferClosed)));
}

#[test]
fn bad_offers_are_rejected() {
    let s = setup();
    let bad = |p: i128, due: i128, inst: i128, grace: u64, share: u32, fc: u32| {
        s.c.try_publish_offer(
            &s.lender,
            &s.usdc.address,
            &p,
            &due,
            &inst,
            &PERIOD,
            &grace,
            &share,
            &fc,
            &s.fleet,
            &1_000,
            &10_000,
        )
    };
    assert_eq!(bad(0, 1, 1, GRACE, 1, 3), Err(Ok(Error::InvalidAmount)));
    assert_eq!(bad(10, 5, 1, GRACE, 1, 3), Err(Ok(Error::InvalidAmount)));
    assert_eq!(bad(10, 10, 1, PERIOD, 1, 3), Err(Ok(Error::InvalidTerms)));
    assert_eq!(bad(10, 10, 1, GRACE, 0, 3), Err(Ok(Error::InvalidTerms)));
    assert_eq!(bad(10, 10, 1, GRACE, 1, 1), Err(Ok(Error::InvalidTerms)));
}

#[test]
fn lender_cannot_borrow_from_itself() {
    let s = setup();
    let id = s.c.register_machine(
        &s.lender,
        &symbol_short!("robotaxi"),
        &s.fleet,
        &s.garage,
        &0,
    );
    s.c.pay_ride(&id, &s.rider, &(300 * USDC));
    at(&s, MIN_HISTORY);
    let o = offer(&s);
    assert_eq!(s.c.try_borrow(&id, &o), Err(Ok(Error::SameParty)));
}

// ---------- Waterfall and the ladder ----------

#[test]
fn on_schedule_waterfall_reserve_then_lender_share_then_owner() {
    let s = setup();
    let id = pledged(&s);
    let split = s.c.pay_ride(&id, &s.rider, &(10 * USDC));
    // 1 reserve, 30% of 9 = 2.7 lender, 6.3 owner
    assert_eq!(split.to_reserve, USDC);
    assert_eq!(split.to_lender, 27_000_000);
    assert_eq!(split.to_owner, 63_000_000);
    assert_eq!(s.c.loan(&id).repaid, 27_000_000);
}

#[test]
fn ladder_current_late_seized_foreclosed() {
    let s = setup();
    let id = pledged(&s);
    let start = MIN_HISTORY;
    at(&s, start + PERIOD);
    assert_eq!(s.c.status(&id), Status::Late);
    at(&s, start + PERIOD + GRACE);
    assert_eq!(s.c.status(&id), Status::Seized);
    assert_eq!(s.c.controller(&id), s.lender);
    assert!(!s.c.can_use(&id, &s.owner));
    at(&s, start + 2 * PERIOD + GRACE);
    assert_eq!(s.c.status(&id), Status::Seized); // 2 missed
    at(&s, start + 3 * PERIOD);
    assert_eq!(s.c.status(&id), Status::Foreclosed); // 3 missed
    assert_eq!(s.c.controller(&id), s.lender);
}

#[test]
fn seized_fares_cover_arrears_first_and_give_back_control() {
    let s = setup();
    let id = pledged(&s);
    at(&s, MIN_HISTORY + PERIOD + GRACE);
    assert_eq!(s.c.arrears(&id), 10 * USDC);
    let split = s.c.pay_ride(&id, &s.rider, &(20 * USDC)); // net 18
    assert_eq!(split.status, Status::Seized);
    // 10 arrears + 30% of the other 8 = 12.4
    assert_eq!(split.to_lender, 124_000_000);
    assert_eq!(s.c.status(&id), Status::Current);
    assert!(s.c.can_use(&id, &s.owner));
}

#[test]
fn foreclosure_moves_the_machine_to_the_lender_on_next_fare() {
    let s = setup();
    let id = pledged(&s);
    at(&s, MIN_HISTORY + 3 * PERIOD);
    let owner_before = s.usdc.balance(&s.owner);
    let split = s.c.pay_ride(&id, &s.rider, &(10 * USDC));
    assert_eq!(split.status, Status::Free); // settled first, lender now owns it
    assert_eq!(split.to_owner, 9 * USDC);
    let m = s.c.machine(&id);
    assert_eq!(m.owner, s.lender);
    assert!(!m.pledged);
    assert_eq!(s.usdc.balance(&s.owner), owner_before);
    assert_eq!(s.c.status(&id), Status::Free);
    assert!(s.c.can_use(&id, &s.lender));
    assert!(!s.c.can_use(&id, &s.owner));
    assert_eq!(s.c.try_repay(&id, &USDC), Err(Ok(Error::NotPledged)));
}

#[test]
fn borrower_cannot_repay_after_foreclosure_and_anyone_can_record_it() {
    let s = setup();
    let id = pledged(&s);
    assert_eq!(
        s.c.try_settle_foreclosure(&id),
        Err(Ok(Error::NotForeclosed))
    );
    at(&s, MIN_HISTORY + 3 * PERIOD);
    assert_eq!(s.c.try_repay(&id, &(30 * USDC)), Err(Ok(Error::Foreclosed)));
    assert_eq!(s.c.settle_foreclosure(&id), s.lender);
    assert_eq!(s.c.machine(&id).rides, 0); // history restarts with the new owner
}

#[test]
fn repaying_frees_the_machine() {
    let s = setup();
    let id = pledged(&s);
    assert_eq!(s.c.repay(&id, &(500 * USDC)), 110 * USDC); // never overpays
    assert_eq!(s.c.status(&id), Status::Free);
    assert!(!s.c.machine(&id).pledged);
    s.c.transfer_machine(&id, &s.rider); // can be sold again
}

#[test]
fn fares_alone_can_repay_the_loan() {
    let s = setup();
    let id = pledged(&s);
    for _ in 0..5 {
        s.c.pay_ride(&id, &s.rider, &(100 * USDC)); // 27 each to lender
    }
    assert_eq!(s.c.status(&id), Status::Free);
    assert_eq!(s.usdc.balance(&s.lender), 9_900 * USDC + 110 * USDC);
}

#[test]
fn money_is_conserved_and_contract_holds_nothing() {
    let s = setup();
    let id = pledged(&s);
    let all = |s: &S| {
        s.usdc.balance(&s.lender)
            + s.usdc.balance(&s.owner)
            + s.usdc.balance(&s.rider)
            + s.usdc.balance(&s.garage)
    };
    let before = all(&s);
    for (i, f) in [1i128, 7, 999, 3 * USDC, 41 * USDC, 2].iter().enumerate() {
        at(&s, MIN_HISTORY + i as u64 * 250);
        let sp = s.c.pay_ride(&id, &s.rider, f);
        assert_eq!(sp.to_reserve + sp.to_lender + sp.to_owner, *f);
    }
    assert_eq!(all(&s), before);
    assert_eq!(s.usdc.balance(&s.c.address), 0);
}

#[test]
fn preview_matches_real_ride() {
    let s = setup();
    let id = pledged(&s);
    at(&s, MIN_HISTORY + PERIOD + GRACE);
    let p = s.c.preview_ride(&id, &(15 * USDC));
    assert_eq!(s.c.pay_ride(&id, &s.rider, &(15 * USDC)), p);
}

#[test]
fn signatures_required() {
    let s = setup();
    let id = pledged(&s);
    assert!(s.env.auths().iter().any(|(w, _)| *w == s.owner)); // borrow
    s.c.pay_ride(&id, &s.rider, &USDC);
    let a = s.env.auths();
    assert!(a.iter().any(|(w, _)| *w == s.rider));
    assert!(a.iter().any(|(w, _)| *w == s.fleet)); // operator co-signs
    assert!(!a.iter().any(|(w, _)| *w == s.owner || *w == s.lender));
}

#[test]
fn events_on_every_state_change() {
    let s = setup();
    let n = |s: &S| {
        s.env
            .events()
            .all()
            .filter_by_contract(&s.c.address)
            .events()
            .len()
    };
    let id = proven_taxi(&s);
    let o = offer(&s);
    assert_eq!(n(&s), 1); // OfferPublished
    s.c.borrow(&id, &o);
    assert_eq!(n(&s), 1); // Borrowed
    s.c.repay(&id, &(110 * USDC));
    assert_eq!(n(&s), 2); // Repayment + LoanClosed
}

#[test]
fn unknown_ids_are_rejected() {
    let s = setup();
    assert_eq!(s.c.try_status(&9), Err(Ok(Error::MachineNotFound)));
    assert_eq!(s.c.try_offer(&9), Err(Ok(Error::OfferNotFound)));
    let id = taxi(&s);
    assert_eq!(s.c.try_loan(&id), Err(Ok(Error::NotPledged)));
    assert_eq!(
        s.c.try_pay_ride(&id, &s.rider, &0),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn several_open_offers_from_one_lender_all_stay_backed() {
    let s = setup();
    let a = proven_taxi(&s);
    let b = proven_taxi(&s);
    let o1 = offer(&s);
    let o2 = offer(&s);
    let o3 = offer(&s);
    assert_eq!(s.usdc.allowance(&s.lender, &s.c.address), 300 * USDC);
    s.c.cancel_offer(&o3);
    assert_eq!(s.usdc.allowance(&s.lender, &s.c.address), 200 * USDC);
    s.c.borrow(&a, &o1);
    s.c.borrow(&b, &o2);
    assert_eq!(s.usdc.allowance(&s.lender, &s.c.address), 0);
    assert_eq!(s.usdc.balance(&s.lender), 9_800 * USDC);
}

#[test]
fn error_codes_do_not_clash_with_token_errors() {
    assert_eq!(Error::InvalidAmount as u32, 101);
    assert_eq!(Error::NotForeclosed as u32, 112);
    assert_eq!(Error::OfferExpired as u32, 115);
}

// ---------- Revenue must be real ----------

#[test]
fn owner_cannot_pay_their_own_machine() {
    let s = setup();
    let id = taxi(&s);
    assert_eq!(
        s.c.try_pay_ride(&id, &s.owner, &(100 * USDC)),
        Err(Ok(Error::SelfPaid))
    );
    assert_eq!(
        s.c.try_pay_ride(&id, &s.garage, &(100 * USDC)),
        Err(Ok(Error::SelfPaid))
    );
    assert_eq!(s.c.machine(&id).earned, 0);
}

#[test]
fn a_fare_needs_the_operator_signature() {
    let s = setup();
    let id = taxi(&s);
    s.env.set_auths(&[]); // nobody signs
    s.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &s.rider,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &s.c.address,
            fn_name: "pay_ride",
            args: soroban_sdk::vec![
                &s.env,
                id.into_val(&s.env),
                s.rider.into_val(&s.env),
                (USDC).into_val(&s.env)
            ],
            sub_invokes: &[],
        },
    }]);
    // The rider signed, the operator did not: the ride does not count.
    assert!(s.c.try_pay_ride(&id, &s.rider, &USDC).is_err());
    assert_eq!(s.c.machine(&id).rides, 0);
}

#[test]
fn offer_only_lends_to_machines_of_its_operator() {
    let s = setup();
    let other_fleet = Address::generate(&s.env);
    let id = s.c.register_machine(
        &s.owner,
        &symbol_short!("robotaxi"),
        &other_fleet,
        &s.garage,
        &1_000,
    );
    s.c.pay_ride(&id, &s.rider, &(400 * USDC));
    at(&s, MIN_HISTORY);
    let o = offer(&s);
    assert_eq!(s.c.try_borrow(&id, &o), Err(Ok(Error::WrongOperator)));
}

#[test]
fn offer_caps_the_maintenance_reserve() {
    let s = setup();
    let id = s.c.register_machine(
        &s.owner,
        &symbol_short!("robotaxi"),
        &s.fleet,
        &s.garage,
        &2_000, // 20 % > the offer's 10 %
    );
    s.c.pay_ride(&id, &s.rider, &(400 * USDC));
    at(&s, MIN_HISTORY);
    let o = offer(&s);
    assert_eq!(s.c.try_borrow(&id, &o), Err(Ok(Error::InvalidTerms)));
}

#[test]
fn expired_offer_cannot_be_taken_or_published() {
    let s = setup();
    let id = proven_taxi(&s);
    let o = offer(&s); // allowance until ledger 10,000
    s.env.ledger().set_sequence_number(10_001);
    assert_eq!(s.c.try_borrow(&id, &o), Err(Ok(Error::OfferExpired)));
    assert_eq!(
        s.c.try_publish_offer(
            &s.lender,
            &s.usdc.address,
            &(100 * USDC),
            &(110 * USDC),
            &(10 * USDC),
            &PERIOD,
            &GRACE,
            &3_000,
            &3,
            &s.fleet,
            &1_000,
            &10_000,
        ),
        Err(Ok(Error::InvalidTerms))
    );
}

#[test]
fn only_the_contract_token_is_accepted() {
    let s = setup();
    let fake = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env));
    assert_eq!(s.c.token(), s.usdc.address);
    assert_eq!(
        s.c.try_publish_offer(
            &s.lender,
            &fake.address(),
            &(100 * USDC),
            &(110 * USDC),
            &(10 * USDC),
            &PERIOD,
            &GRACE,
            &3_000,
            &3,
            &s.fleet,
            &1_000,
            &10_000,
        ),
        Err(Ok(Error::WrongToken))
    );
}
