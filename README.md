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

## On testnet
| What | Link |
|---|---|
| `machine_loan` contract | [`CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC`](https://stellar.expert/explorer/testnet/contract/CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC) |
| WASM upload | [tx b06f5022…](https://stellar.expert/explorer/testnet/tx/b06f5022a273bd08ef9f3838ec66a7dcd9fe184779f889cc47b38c037a36c4ae) |
| Contract deploy | [tx 6eed63f4…](https://stellar.expert/explorer/testnet/tx/6eed63f4a3b8f95fcaf45f3e8605393537f5dc9f9a6106e8808622d752bcc777) |

WASM hash: `58ac3699d0e56270f865fabcb18c37c497327639d8077704b8583dbf07178b77`

## How to run the tests
```bash
cargo test
```

## Status
- [x] `machine_loan` contract: create_loan, pay_ride, repay, status, arrears, controller, preview_ride (15 tests)
- [x] Testnet deployment (contract ID + tx links)
- [ ] Demo loan and real rides on testnet
- [ ] Web app: Lend, My taxi, Taxi simulator, For judges
- [ ] "How to run" for judges

## Built with AI assistance
The code was written with the help of an AI coding assistant (Claude), reviewed and run by the author.

## License
MIT
