#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const USDC: i128 = 10_000_000; // 7 decimals
const PERIOD: u64 = 300; // 5 min (demo setting)
const GRACE: u64 = 180; // 3 min

struct Setup<'a> {
    env: Env,
    client: MachineLoanClient<'a>,
    usdc: TokenClient<'a>,
    lender: Address,
    borrower: Address,
    rider: Address,
}

fn setup() -> Setup<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);

    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    let usdc = TokenClient::new(&env, &sac.address());
    let mint = StellarAssetClient::new(&env, &sac.address());

    let lender = Address::generate(&env);
    let borrower = Address::generate(&env);
    let rider = Address::generate(&env);
    mint.mint(&lender, &(10_000 * USDC));
    mint.mint(&rider, &(10_000 * USDC));
    // the borrower also has some savings, to repay more than the principal
    mint.mint(&borrower, &(500 * USDC));

    let id = env.register(MachineLoan, ());
    let client = MachineLoanClient::new(&env, &id);
    Setup {
        env,
        client,
        usdc,
        lender,
        borrower,
        rider,
    }
}

/// Demo loan: 1,000 lent, 1,100 to pay back, 100 every 5 min, 30% of fares.
fn demo_loan(s: &Setup) -> u32 {
    s.client.create_loan(
        &s.lender,
        &s.borrower,
        &s.usdc.address,
        &(1_000 * USDC),
        &(1_100 * USDC),
        &(100 * USDC),
        &PERIOD,
        &GRACE,
        &3_000,
    )
}

fn at(s: &Setup, secs_after_start: u64) {
    s.env.ledger().set_timestamp(1_000 + secs_after_start);
}

#[test]
fn create_loan_sends_principal_to_borrower() {
    let s = setup();
    let id = demo_loan(&s);
    assert_eq!(id, 0);
    assert_eq!(s.usdc.balance(&s.borrower), 1_500 * USDC);
    assert_eq!(s.usdc.balance(&s.lender), 9_000 * USDC);
    assert_eq!(s.usdc.balance(&s.client.address), 0);
    assert_eq!(s.client.status(&id), Status::Current);
    assert_eq!(s.client.controller(&id), s.borrower);
    assert_eq!(demo_loan(&s), 1);
}

#[test]
fn create_loan_rejects_bad_terms() {
    let s = setup();
    let c = &s.client;
    let t = &s.usdc.address;
    let (l, b) = (&s.lender, &s.borrower);
    let p = 1_000 * USDC;
    assert_eq!(
        c.try_create_loan(l, l, t, &p, &p, &p, &PERIOD, &GRACE, &3_000),
        Err(Ok(Error::SameParty))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &0, &p, &p, &PERIOD, &GRACE, &3_000),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &(p - 1), &p, &PERIOD, &GRACE, &3_000),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &p, &(p + 1), &PERIOD, &GRACE, &3_000),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &p, &p, &PERIOD, &PERIOD, &3_000),
        Err(Ok(Error::InvalidTerms))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &p, &p, &0, &0, &3_000),
        Err(Ok(Error::InvalidTerms))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &p, &p, &PERIOD, &GRACE, &0),
        Err(Ok(Error::InvalidTerms))
    );
    assert_eq!(
        c.try_create_loan(l, b, t, &p, &p, &p, &PERIOD, &GRACE, &10_001),
        Err(Ok(Error::InvalidTerms))
    );
}

#[test]
fn on_schedule_fare_is_split_30_70() {
    let s = setup();
    let id = demo_loan(&s);
    let split = s.client.pay_ride(&id, &s.rider, &(20 * USDC));
    assert_eq!(split.status, Status::Current);
    assert_eq!(split.to_lender, 6 * USDC);
    assert_eq!(split.to_borrower, 14 * USDC);
    assert_eq!(s.usdc.balance(&s.lender), 9_006 * USDC);
    assert_eq!(s.usdc.balance(&s.borrower), 1_514 * USDC);
    assert_eq!(s.usdc.balance(&s.client.address), 0);
    assert_eq!(s.client.loan(&id).repaid, 6 * USDC);
}

#[test]
fn late_inside_grace_keeps_normal_split() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + 60); // first 100 due, 60 s late
    assert_eq!(s.client.arrears(&id), 100 * USDC);
    assert_eq!(s.client.status(&id), Status::Late);
    assert_eq!(s.client.controller(&id), s.borrower);
    let split = s.client.pay_ride(&id, &s.rider, &(10 * USDC));
    assert_eq!(split.status, Status::Late);
    assert_eq!(split.to_lender, 3 * USDC);
}

#[test]
fn past_grace_loan_is_seized_and_fares_go_to_lender() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + GRACE); // exactly at the end of the grace window
    assert_eq!(s.client.status(&id), Status::Seized);
    assert_eq!(s.client.controller(&id), s.lender);

    let split = s.client.pay_ride(&id, &s.rider, &(40 * USDC));
    assert_eq!(split.status, Status::Seized);
    assert_eq!(split.to_lender, 40 * USDC);
    assert_eq!(split.to_borrower, 0);
    assert_eq!(s.client.arrears(&id), 60 * USDC);
}

#[test]
fn seized_fare_larger_than_arrears_clears_them_then_shares_the_rest() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + GRACE);
    // arrears 100; fare 200 -> 100 + 30% of 100 = 130 to lender
    let split = s.client.pay_ride(&id, &s.rider, &(200 * USDC));
    assert_eq!(split.to_lender, 130 * USDC);
    assert_eq!(split.to_borrower, 70 * USDC);
    assert_eq!(s.client.status(&id), Status::Current);
    assert_eq!(s.client.controller(&id), s.borrower);
}

#[test]
fn covering_arrears_brings_loan_back_to_current() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + GRACE);
    s.client.pay_ride(&id, &s.rider, &(60 * USDC));
    assert_eq!(s.client.status(&id), Status::Seized);
    s.client.pay_ride(&id, &s.rider, &(40 * USDC));
    assert_eq!(s.client.arrears(&id), 0);
    assert_eq!(s.client.status(&id), Status::Current);
    let split = s.client.pay_ride(&id, &s.rider, &(10 * USDC));
    assert_eq!(split.to_lender, 3 * USDC);
}

#[test]
fn repay_unseizes_and_never_overpays() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + GRACE);
    assert_eq!(s.client.repay(&id, &(100 * USDC)), 100 * USDC);
    assert_eq!(s.client.status(&id), Status::Current);

    // borrower tries to pay far more than owed: only 1,000 left is taken
    assert_eq!(s.client.repay(&id, &(5_000 * USDC)), 1_000 * USDC);
    assert_eq!(s.client.status(&id), Status::Repaid);
    assert_eq!(s.client.try_repay(&id, &USDC), Err(Ok(Error::LoanClosed)));
}

#[test]
fn after_full_repayment_fares_go_entirely_to_borrower() {
    let s = setup();
    let id = demo_loan(&s);
    s.client.repay(&id, &(1_100 * USDC));
    at(&s, 50 * PERIOD);
    assert_eq!(s.client.status(&id), Status::Repaid);
    let split = s.client.pay_ride(&id, &s.rider, &(10 * USDC));
    assert_eq!(split.to_lender, 0);
    assert_eq!(split.to_borrower, 10 * USDC);
}

#[test]
fn lender_never_receives_more_than_total_due() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, 100 * PERIOD); // everything is due and overdue
    s.client.pay_ride(&id, &s.rider, &(5_000 * USDC));
    let loan = s.client.loan(&id);
    assert_eq!(loan.repaid, 1_100 * USDC);
    assert_eq!(s.usdc.balance(&s.lender), (9_000 + 1_100) * USDC);
    assert_eq!(s.client.status(&id), Status::Repaid);
}

#[test]
fn arrears_are_capped_at_total_due() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, 1_000 * PERIOD);
    assert_eq!(s.client.arrears(&id), 1_100 * USDC);
}

#[test]
fn preview_matches_real_ride() {
    let s = setup();
    let id = demo_loan(&s);
    at(&s, PERIOD + GRACE + 1);
    let preview = s.client.preview_ride(&id, &(25 * USDC));
    let real = s.client.pay_ride(&id, &s.rider, &(25 * USDC));
    assert_eq!(preview, real);
}

#[test]
fn bad_fares_and_unknown_machines_are_rejected() {
    let s = setup();
    let id = demo_loan(&s);
    assert_eq!(
        s.client.try_pay_ride(&id, &s.rider, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.client.try_pay_ride(&42, &s.rider, &USDC),
        Err(Ok(Error::LoanNotFound))
    );
    assert_eq!(s.client.try_status(&42), Err(Ok(Error::LoanNotFound)));
    assert_eq!(s.client.try_repay(&id, &-1), Err(Ok(Error::InvalidAmount)));
}

#[test]
fn ride_needs_the_rider_signature_and_repay_the_borrower_signature() {
    let s = setup();
    let id = demo_loan(&s);
    s.client.pay_ride(&id, &s.rider, &USDC);
    let auths = s.env.auths();
    assert!(auths.iter().any(|(who, _)| *who == s.rider));
    assert!(!auths.iter().any(|(who, _)| *who == s.lender));

    s.client.repay(&id, &USDC);
    let auths = s.env.auths();
    assert!(auths.iter().any(|(who, _)| *who == s.borrower));
}

#[test]
fn second_installment_missed_after_first_paid() {
    let s = setup();
    let id = demo_loan(&s);
    s.client.repay(&id, &(100 * USDC)); // first installment paid early
    at(&s, 2 * PERIOD + GRACE - 1);
    assert_eq!(s.client.status(&id), Status::Late);
    at(&s, 2 * PERIOD + GRACE);
    assert_eq!(s.client.status(&id), Status::Seized);
    assert_eq!(s.client.arrears(&id), 100 * USDC);
}
