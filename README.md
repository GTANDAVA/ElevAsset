# ElevAsset

[![CI](https://github.com/GTANDAVA/ElevAsset/actions/workflows/ci.yml/badge.svg)](https://github.com/GTANDAVA/ElevAsset/actions/workflows/ci.yml)

**The machine is the collateral. Its fares repay the loan.**

A robotaxi, a delivery robot or a cleaning robot earns money every day. ElevAsset lets its owner borrow against what it has **proven it earns on-chain**, and every fare repays the lender **in the same second the rider pays**. Miss payments, and the fares go to the lender first. Miss too many, and the machine belongs to the lender, and keeps working.

**Live app: https://elevasset.vercel.app** (Stellar testnet) · **Contract:** [`CBRBMYUV…SCLSHVTC`](https://stellar.expert/explorer/testnet/contract/CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC) · **62 tests** · Built for Stellar Hacks: Full Orbit (Dec 2026)

> **Trust model.** No admin key: nobody can upgrade, pause or drain the contract. The contract **never holds funds**: every fare is split into direct transfers from the rider to the maintenance reserve, the lender and the owner, and a loan goes straight from the lender to the owner. A lender's offer is backed by a token allowance, not a deposit.

## One contract, two sides

| Operate | Borrow |
|---|---|
| A rider scans the QR on the machine and pays the fare (with Varial, or a **passkey**: face, fingerprint, no wallet app, no XLM). | The owner sees the machine's **credit limit**, computed by the contract from its recorded fares. |
| The contract splits the fare at once: **maintenance reserve → lender → owner**. | A lender publishes an **offer** (amount, repayment, period, grace, share, foreclosure threshold). |
| Every fare is recorded: that is the machine's **credit history**. | The owner pledges the machine and accepts the offer: the USDC arrives at once. The fares repay it. |

### How it works: one fare, one transaction

```
 RIDER scans the QR on the machine, pays 0.40 USDC (Varial or passkey)
   │
   ▼
 machine_credit.pay_ride(machine, rider, fare)      holds nothing, only routes
   │  reads the loan state from the ledger clock: Free / Current / Late / Seized / Foreclosed
   │
   ├──► 1. MAINTENANCE RESERVE   reserve % of the fare (charging, cleaning, repairs)
   ├──► 2. LENDER                share of the rest; arrears first if seized; all if foreclosed
   └──► 3. OWNER                 what is left
        + the fare is added to the machine's revenue history → its credit limit
```

Three direct USDC transfers from the rider's account, in the same transaction. The rider never sees the loan.

### What happens to one fare of 0.40 USDC (10% maintenance, 30% lender share)

| Machine state | Maintenance | Lender | Owner | Who controls the machine |
|---|---|---|---|---|
| **Free** (no loan) | 0.04 | 0 | 0.36 | owner |
| **Current** (loan on schedule) | 0.04 | 0.108 | 0.252 | owner |
| **Late** (payment overdue, grace running) | 0.04 | 0.108 | 0.252 | owner |
| **Seized** (overdue past grace, 0.08 behind) | 0.04 | 0.164 (arrears first, then 30%) | 0.196 | **lender** |
| **Foreclosed** (3 payments missed) | 0.04 | 0.36 (it is the lender's machine now) | 0 | **lender, for good** |

The state is **recomputed from the ledger clock on every call**: no keeper, no admin, no tow truck. Seizure needs no transaction. A real machine reads `controller()` and `can_use()` to know who it obeys.

## For judges: 5 minutes

**Check the whole deployment in 20 seconds** (read-only, no key): `cd web && npm install && npm run verify`. It checks the 3 contracts (WASM hash, alive until 5 March 2027), the demo machine, the open offers and every transaction linked below, and prints ✅ or ❌.

**No wallet needed (2 min)**
1. Open https://elevasset.vercel.app/#ride/taxi/0: **Robotaxi #0** of the testnet demo, read live from the contract (state, repaid, overdue, countdown to seizure and foreclosure).
2. Open **Lend**: the open offers, read from the contract. Open **For judges** for what is real and what is simulated.
3. Check the transactions below on stellar.expert.

**Pay a ride with a passkey (1 min, any phone or laptop with a passkey)**
4. On the Robotaxi #0 page, press **Pay with a passkey**. A wallet is created for your passkey and gets 1 test USDC; the server pays the network fee. Approve with your face or fingerprint: the fare is split in 3 on-chain, with a link to the transaction.

**Borrow with your own machine (about 5 min, one testnet account, no USDC needed)**
5. Install Varial (ex-Freighter), switch to **Testnet**, fund the account with Friendbot, and add the **USDC** asset (a trustline, so the loan can reach you).
6. **My machines**: connect Varial and **register** a machine (a new machine has a credit limit of 0).
7. Open its page with **Use a machine** and **pay it twice with a passkey** (0.30 USDC each, paid from the 1 test USDC the passkey wallet receives). Its credit limit becomes about 1.6 USDC.
8. Back on its machine page: **Borrow 0.5 USDC** from one of the open demo offers (valid until 5 March 2027). The USDC arrives at once.
9. Wait one period plus the grace (15 min): the machine is **seized**, with no transaction. Two more periods: **foreclosed**, it belongs to the demo lender.

This exact path was tested with a brand-new account on 22 Dec 2026: [2 passkey rides](https://stellar.expert/explorer/testnet/tx/9b5cffc8fcccb170ee57e8f8cf7c364b8f13ff65a742966e87f256e554cab92e), credit limit 1.62 USDC, [borrow from offer #7](https://stellar.expert/explorer/testnet/tx/be2bf77c248191072ec54346576a4d30b84bf0a0ee14c12060461c82b339fadf). With a second account you can also be the lender: **Lend** → publish an offer.

## Verified on testnet (22 Dec 2026)

| Step | Result | Tx |
|---|---|---|
| Register a robotaxi (10% maintenance reserve) | machine #0 | [919b261c…](https://stellar.expert/explorer/testnet/tx/919b261ce9b91421484d36ba6b4e946835d6f765329c6499ee5635c86a216c1d) |
| Ride, no loan | 0.02 maintenance, 0.18 owner | [f6fa7b8e…](https://stellar.expert/explorer/testnet/tx/f6fa7b8e9dac9d5992d59ffdc6e5742785fd8e4055204d1687eedcc057efed4d) |
| Ride, no loan | 0.02 maintenance, 0.18 owner | [ccdf7f28…](https://stellar.expert/explorer/testnet/tx/ccdf7f28a2e0df06ac38c2b8c016b49707e6006120c338846ba6a6d036428909) |
| `credit_limit` | **1.08 USDC** from those fares | read for free |
| Lender publishes offer A: lend 0.5, get 0.6 back, foreclosure after 3 missed | offer #0 | [8c769438…](https://stellar.expert/explorer/testnet/tx/8c7694383ae15ffbeb9a8248b4e072e72076f274e369aa9414ec851c2560bb55) |
| Same lender publishes offer B: lend 0.3 | offer #1, allowance 0.8 | [4113aaef…](https://stellar.expert/explorer/testnet/tx/4113aaef210e791fa0e5b5a0abc51050ade8cf76dccbda277f5530f3e79342e0) |
| Owner borrows with offer A | 0.5 USDC straight to the owner | [2a973dd6…](https://stellar.expert/explorer/testnet/tx/2a973dd66eb3facd18a2d41f1e21a96a2e9469cd5af3931872b6cf034ad87b96) |
| Ride, loan running | 0.02 maintenance, 0.054 lender, 0.126 owner | [17b30a92…](https://stellar.expert/explorer/testnet/tx/17b30a9260cad4198edee161c8f7736231c17563e136c7bbed5d1762ca4783e5) |
| Lender cancels offer B | allowance back to 0 | [3a2b5286…](https://stellar.expert/explorer/testnet/tx/3a2b528692469769f1eed02030cdf8f437ea2191c120f58a126b0b4df724e7bb) |
| Ride paid with a **passkey** | 0.01 maintenance, 0.027 lender, 0.063 owner | [841525ee…](https://stellar.expert/explorer/testnet/tx/841525ee88ef5bc0cc2030abb3940ef2eec71850ef814684e4c56a6bfa3fafd9) |

Contract ids, WASM hashes and how long each entry stays alive (until about 5 March 2027): [`deployments/testnet-v2.md`](deployments/testnet-v2.md).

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

### The five machines of the demo

| Machine | What it earns from | Comparable price |
|---|---|---|
| Robotaxi | Rides, day and night | under $30,000 (target) |
| Reception robot | Welcoming guests at a front desk | $13,500 |
| Restaurant robot | Serving tables | $15,900, or $1,215 a month |
| Housekeeping robot | Rented by the day to hotels | $20,000, or $499 a month |
| Patrol robot | Night inspection of industrial sites | about $75,000 |

## Real vs simulated

| Real (on Stellar testnet) | Simulated |
|---|---|
| Machine registry and revenue history, credit limit, lender offers, loans, the 3-way split of every fare, seizure, foreclosure and transfer of the machine, in one Soroban contract with testnet USDC | The machines themselves and their riders. A ride is a payment to the machine; nothing checks that a physical ride happened |
| Passkey wallets (a Soroban smart account that checks a WebAuthn P-256 signature) and the sponsored network fee | The film and machine images (AI-generated) |

The demo uses **minutes** instead of days (payment period 10 min, credit horizon 1 h) so judges can see a seizure live. Not audited.

## Security review (22 Dec 2026)

We checked the three contracts against the 23 rules of the community checklist [soroban-common-mistakes](https://github.com/mariaelisaaraya/stellar-security-guide) (auth, re-initialisation, storage and TTL, arithmetic, external calls, errors, events, loops).

**What holds**

- **No admin key, no upgrade.** Nobody can pause, drain or change a contract after deploy. Config is set once in `__constructor`.
- **Funds never sit in a contract.** Every fare, loan and repayment goes straight from payer to receiver, so there is nothing to steal from the contract.
- **The right party signs.** The rider signs `pay_ride`, the lender signs `publish_offer` and `cancel_offer`, the owner signs `borrow` and `transfer_machine`, and the borrower signs `repay`. `settle_foreclosure` needs no signature because it only writes down what the clock decided.
- **Allowances add up.** Several offers from one lender add to one allowance, and cancelling one offer takes back only its share (bug found and fixed on 22 Dec, with a test).
- **Overflow checks are on** in release builds. Rounding always favours the payer, never the contract. There are no loops over growing lists. Errors are typed (101-112), and every state change emits an event.
- **Passkey wallet:** the signed challenge must be this exact transaction, the user must be present, and the P-256 signature is checked by the host. The key cannot be changed.

**Known limits (by design for the hackathon, fixed in production)**

| # | Limit | Why it matters | Production answer |
|---|---|---|---|
| 1 | **Revenue history can be faked.** Anyone can pay their own machine from a second account, even their own passkey wallet, and raise its credit limit. | A lender could lend against fake revenue. | Fares come from the fleet operator's signed ride feed (an oracle). Lenders lend only to machines from approved operators. |
| 2 | The owner chooses `reserve_to` and `reserve_bps` (max 30 %) at registration. | Up to 30 % of each fare is paid before the lender's share. | Offers carry a maximum reserve, and the reserve goes to an approved maintenance provider. |
| 3 | A new offer resets the lender's allowance expiry for all their open offers. | An earlier offer can expire sooner or later than published. | The site always publishes with the same far expiry (5 Mar 2027). Later, the contract keeps one budget per offer and checks it in `borrow`. |
| 4 | An offer whose allowance expired still shows as open. `borrow` then fails at the token transfer. | No loss, only a confusing error. | Check `expiration_ledger` in `borrow` and hide expired offers in the site. |
| 5 | A machine can be registered with any token. | No loss for lenders (an offer must use the same token), but a rider could pay in a fake token. | The site lists testnet USDC machines only. In production, use a token allowlist. |

None of these limits lets anyone take funds they were not sent. The contracts are on testnet and unaudited: a professional audit is needed before any mainnet use.

## How it is built

| Part | Where | What |
|---|---|---|
| `machine_credit` (v2) | [`contracts/machine-credit`](contracts/machine-credit/src/lib.rs) | Register, pay a ride (waterfall split), credit limit, offers backed by a cumulative allowance, borrow, repay, settle foreclosure, transfer. Typed errors 101-112, an event on every state change. **26 tests** |
| `machine_loan` (v1) | [`contracts/machine-loan`](contracts/machine-loan/src/lib.rs) | The first version: one loan per machine, seizure and recovery. **28 tests**. Live at [`CBKAIMGK…TQVUC`](https://stellar.expert/explorer/testnet/contract/CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC), [demo of 16 Dec 2026](scripts/demo-testnet.ps1) |
| `passkey_wallet` | [`contracts/passkey-wallet`](contracts/passkey-wallet/src/lib.rs) | Custom account: `__check_auth` verifies a WebAuthn passkey signature (secp256r1) over the Soroban auth payload. **8 tests** |
| Web app | [`web/`](web) | Vite + @stellar/stellar-sdk + Varial (Freighter API). `web/api/` holds the two serverless functions that deploy a passkey wallet and submit a passkey payment, paying the fee from a testnet account |

CI on every push: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `stellar contract build`, web build.

Credit limit = fares earned × horizon ÷ max(age, minimum history) × 50 %. A young machine is treated as at least `min_history` old, so one lucky hour cannot inflate its limit.

## How to run it yourself
1. Install [Node.js](https://nodejs.org) 20 or later, then clone this repository.
2. `cd web`, `npm install`, `npm run dev`, open http://localhost:5180. It reads the live testnet contracts.
3. To pay with Varial: switch it to **Testnet** and add test USDC. Passkey payments locally need a funded testnet account as `FEE_SECRET` in `web/.env.local` (never commit it).

Or simply use the live app: https://elevasset.vercel.app

## How to run the tests
```bash
cargo test                                   # 62 tests: machine-credit 26, machine-loan 28, passkey-wallet 8
stellar contract build --package machine-credit
```

## Status
- [x] `machine_credit` v2: operate + borrow, seizure and foreclosure, deployed on testnet, real demo
- [x] Web app: Operate (pay, QR, passkey) and Borrow (my machines, credit limit, offers, loan, lend)
- [x] Pay a ride with a passkey, no wallet app, no XLM
- [x] Contracts kept alive on testnet until about 5 March 2027
- [x] Verification script for judges (`npm run verify`)
- [ ] Platform fee (0.5 % of fares, 1 % at signing) in the contract

## Roadmap
- **Finance the purchase of a new machine.** Today a machine borrows against the fares it has already earned. Next: the lender pays the **seller** directly, and the new machine is **pledged from day one**. The credit limit comes from the operator's commitment (the revenue it contracts for that machine) instead of past fares, and the first fares start repaying at once.
- **Extra collateral, released as the machine proves its revenue.** A buyer with no machine history can add crypto or tokenized shares as extra collateral, valued by a price oracle (such as Reflector). As co-signed fares prove the machine's revenue, that extra collateral is released step by step, until the machine alone backs the loan.

## Built with AI assistance
The code was written with the help of an AI coding assistant (Claude), reviewed and run by the author.

## License
MIT
