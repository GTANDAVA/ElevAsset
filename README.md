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

> Work in progress for Stellar Hacks: Full Orbit (Dec 2026). The machines are **simulated**; the loan, the fares and the seizure are real Soroban logic.

**Live app: https://elevasset.vercel.app** (Stellar testnet)

**Trust model:** there is no admin key, and the contract never holds funds. Every payment goes straight from the payer's wallet to the lender and the owner in the same transaction.

## For judges: a 5-minute tour
1. **Discover** (1 min): watch the film *A day at work*. Five machines go through a working day, and each one pays its own loan from what it earns.
2. **Machines** (30 s): the five kinds of machine, with comparable market prices and their sources.
3. **Robotaxi #0** (30 s): the card at the bottom of the Discover page reads loan #0 live from the testnet contract (state and amount repaid). This loan was really seized and then recovered on 16 Dec 2026 (see the transactions below).
4. **For judges** (30 s): the steps to see a seizure and a recovery yourself in about 10 minutes, and what is real versus simulated.
5. **Use a machine / Finance a machine** (2 min, needs Varial on Testnet with test USDC): lend to a machine, pay a ride and watch the fare split between the lender and the owner. While a loan is seized, the fare goes to the lender first.

Steps 1 to 4 need no wallet.

### The five machines
The contract only knows a loan number. The kind of machine is a label in the web app, so one contract serves them all.

| Machine | What it earns from | Comparable price |
|---|---|---|
| Robotaxi | Rides, day and night | under $30,000 (target) |
| Reception robot | Welcoming guests at a front desk | $13,500 |
| Restaurant robot | Serving tables | $15,900, or $1,215 a month |
| Housekeeping robot | Rented by the day to hotels | $20,000, or $499 a month |
| Patrol robot | Night inspection of industrial sites | about $75,000 |

The machine images and the film are AI-generated.

## Market fit: who needs this, and how big it is

**The problem.** Earning machines are expensive and their owners are often small operators: a fleet owner with a few robotaxis, a hotel renting a housekeeping robot, a security firm with one patrol robot. Banks lend on paper credit history, not on what the machine actually earns. Lenders who do finance machines enforce repayment off-chain, with GPS trackers and remote "starter interrupt" kill switches, installed in about 2 million US cars ([NPR, 2014](https://www.npr.org/sections/alltechconsidered/2014/10/16/356693782/your-car-wont-start-did-you-make-the-loan-payment)).

**ElevAsset's answer.** The machine's own fares repay the loan, on-chain, in the same second the rider pays. A missed payment redirects the fares to the lender automatically. The machine keeps working, so nobody loses the income.

| Signal | Figure | Source |
|---|---|---|
| Equipment financed in the US alone | **$1.51 trillion** (2025 estimate) | [ELFA Industry Horizon Report 2026-2027](https://www.textileworld.com/textile-world/2026/11/industry-horizon-report-shows-equipment-finance-industry-expanded-to-1-5-trillion/) |
| Robots rented "as a service" | **$2.0 billion** in 2025, **$7.6 billion** by 2033 (+18 %/year) | [Grand View Research](https://www.grandviewresearch.com/industry-analysis/robot-as-a-service-market-report) |
| Robotaxis already earning | Waymo: about **4,000** cars, **500,000** paid rides a week, 15 US cities (Sep 2026) | [TechCrunch, 24 Sep 2026](https://techcrunch.com/2026/09/24/waymo-is-scaling-fast-heres-what-the-fleet-data-shows/) |

**Order of magnitude for one robotaxi** (our assumptions, not sourced): Waymo's figures give about 125 paid rides per car per week. At an assumed $20 per ride, that is $2,500 a week of fares. With 30 % going to the lender, a $30,000 loan is repaid in about 40 weeks, without the owner sending a single payment.

**Who uses ElevAsset**
- **Owners** of earning machines: borrow against what the machine has already proven it earns on-chain.
- **Lenders** (credit funds, fleet financiers, DeFi lenders): get repaid at the source, with an automatic seizure of revenue instead of a tow truck.
- **Riders and customers**: just pay for the service, with a passkey and no crypto app.

**How ElevAsset makes money (planned, not in the contract yet):** **0.5 % of each fare** routed while a loan runs, plus **1 % of the principal** when an offer is accepted. On the robotaxi example above, that is about $12.50 a week during the loan and $300 at signing.

## On testnet
| What | Link |
|---|---|
| `machine_loan` contract | [`CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC`](https://stellar.expert/explorer/testnet/contract/CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC) |
| WASM upload | [tx b06f5022…](https://stellar.expert/explorer/testnet/tx/b06f5022a273bd08ef9f3838ec66a7dcd9fe184779f889cc47b38c037a36c4ae) |
| Contract deploy | [tx 6eed63f4…](https://stellar.expert/explorer/testnet/tx/6eed63f4a3b8f95fcaf45f3e8605393537f5dc9f9a6106e8808622d752bcc777) |

### First real demo on testnet (machine #0, 16 Dec 2026)
Loan of 2 USDC, 2.2 to repay, 0.2 every 5 min, 3 min grace, 30% of fares to the lender. Replay it with `scripts/demo-testnet.ps1`.

| Step | status | arrears | controller | Fare split (0.4 USDC) | Tx |
|---|---|---|---|---|---|
| Loan created | Current | 0 | owner | | [d8445ca9…](https://stellar.expert/explorer/testnet/tx/d8445ca9cf5e4f358feba06c6816f05081584ac2b1c721921edbca5a269aa51f) |
| Ride 1, on schedule | Current | 0 | owner | 0.12 lender / 0.28 owner | [b81969c2…](https://stellar.expert/explorer/testnet/tx/b81969c2fcfc828a647996d63805f86e2158229d5e8eac9127501055a5fc6ffe) |
| Installment missed, grace over | **Seized** | 0.08 | **lender** | | (no transaction needed) |
| Ride 2, while seized | back to Current | 0 | owner | 0.176 lender (0.08 arrears + 30% of the rest) / 0.224 owner | [feaa4a4e…](https://stellar.expert/explorer/testnet/tx/feaa4a4ec21072e90e8a89d5aea6d1bf4de546e17feb16fca27e03452c48eb27) |

WASM hash: `58ac3699d0e56270f865fabcb18c37c497327639d8077704b8583dbf07178b77`

## How to run it yourself (3 steps)
1. Install [Node.js](https://nodejs.org) 20 or later, then clone this repository.
2. In the `web` folder, run `npm install`, then `npm run dev`.
3. Open http://localhost:5180. To pay, install **Varial** (ex-Freighter), switch it to **Testnet** and add test USDC.

Or simply use the live app: https://elevasset.vercel.app

## How to run the tests
```bash
cargo test
```

## Status
- [x] `machine_loan` contract: create_loan, pay_ride, repay, status, arrears, controller, preview_ride (15 tests)
- [x] Testnet deployment (contract ID + tx links)
- [x] Demo loan and real rides on testnet (seizure and recovery, see above)
- [x] Web app: five machines, film, use a machine, finance a machine, my machine, for judges (Varial)
- [x] Live link: https://elevasset.vercel.app
- [x] "How to run" for judges
- [ ] Passkey sign-in (pay a ride without a wallet extension)

## Built with AI assistance
The code was written with the help of an AI coding assistant (Claude), reviewed and run by the author.

## License
MIT
