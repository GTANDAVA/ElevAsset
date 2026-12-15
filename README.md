# ElevAsset

**Machines that pay off their own loans. Miss a payment and the fares go to the lender, automatically.**

A robotaxi (or any machine that earns money) is financed by a lender on Stellar.
Every fare paid to the machine is split on-chain by a Soroban contract:

| Loan state | Who gets the fare |
|---|---|
| On schedule | 30% lender, 70% owner (share set at loan creation) |
| Late, inside the grace window | same split |
| **Seized** (installment unpaid after the grace window) | 100% lender until the arrears are covered, then back to normal |
| Repaid | 100% owner |

Seizure is a **state**, not an action: no keeper, no admin, no tow truck. The contract recomputes it from the ledger clock on every call.

> Work in progress for Stellar Hacks: Full Orbit (Dec 2026). The vehicle is **simulated**; the loan, the fares and the seizure are real Soroban logic.

## How to run the tests
```bash
cargo test
```

## Status
- [x] `machine_loan` contract: create_loan, pay_ride, repay, status, arrears, controller, preview_ride (15 tests)
- [ ] Testnet deployment (contract ID + tx links)
- [ ] Web app: Lend, My taxi, Taxi simulator, For judges
- [ ] "How to run" for judges

## License
MIT
