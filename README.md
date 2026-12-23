# ElevAsset

[![CI](https://github.com/GTANDAVA/ElevAsset/actions/workflows/ci.yml/badge.svg)](https://github.com/GTANDAVA/ElevAsset/actions/workflows/ci.yml)

**The machine is the collateral. Its revenue repays the loan.**

A robotaxi or a rented robot earns money every day, yet lenders look at its owner, not at what it earns. ElevAsset lets the owner borrow against what the machine has **proven it earns on-chain**, and every payment repays the lender **in the same transaction**. Miss payments, and the revenue goes to the lender first. Miss too many, and the machine **changes owner and keeps working**: no tow truck, no court, no lost income.

**What makes it different.** Revenue-based credit usually lends against a merchant's sales or a token. Here the **working machine itself** is the pledge: its credit limit, the split of every payment, seizure and foreclosure all live in one Soroban contract with no admin key.

**Live on mainnet:** a real 1 USDC loan against a robotaxi, repaid at 1.05, with real USDC ([8 transactions](#verified-on-mainnet-one-small-real-loan-23-dec-2026)). The app and the judge path run on testnet.

**Live app: https://elevasset.vercel.app** (Stellar testnet) · **[Demo video (1:20)](https://youtu.be/pdQk7Vlb5YM)** · **Contract:** [`CAOPI53V…ZJZEAK`](https://stellar.expert/explorer/testnet/contract/CAOPI53VBS6EWS3E2LKTMJQWT5R2RPP5BHFV7R3BGBTR2QTQ43ZJZEAK) · **68 tests** · Built for Stellar Hacks: Full Orbit (Dec 2026)

> **Trust model.** No admin key: nobody can upgrade, pause or drain the contract. The contract **never holds funds**: every fare is split into direct transfers from the rider to the maintenance reserve, the lender and the owner, and a loan goes straight from the lender to the owner. A lender's offer is backed by a token allowance, not a deposit.
>
> **Revenue you can trust.** A fare only counts if the machine's **fleet operator co-signs it** (it vouches the ride happened), and an owner cannot pay their own machine. Each lender chooses which operator it trusts. In the demo, the operator is the ElevAsset server ("demo fleet").

## The problems we solve

| # | Problem today | What ElevAsset does |
|---|---|---|
| 1 | A machine that earns money every day **cannot borrow against that income**: banks look at the owner's file, not at what the machine earns. | The machine's **proven revenue sets its credit limit**. |
| 2 | Lenders must **chase repayment**: invoices, reminders, debt collectors. | **Every fare repays the loan at the source**, in the same transaction as the payment. Nobody has to send an installment. |
| 3 | Enforcing a default is **slow and costly**: GPS trackers, kill switches, tow trucks, courts. | Miss a payment and the fares go to the lender; miss three and the machine belongs to the lender. **The ledger clock decides**, no keeper, no admin. |
| 4 | A seized machine is usually **stopped**, so its income is lost for everyone. | The machine **keeps working**, for the lender. |
| 5 | Declared revenue can be **faked**. | Each payment is **co-signed by the fleet operator**, and an owner cannot pay their own machine. |
| 6 | Paying in crypto is **too hard for a rider**. | A rider pays with a **passkey** (face or fingerprint): no wallet app, no XLM. |

## Why a blockchain, and why Stellar

**Why a blockchain.** Owner, lender, operator and rider do not trust each other. A shared ledger gives them one record of the machine's revenue that nobody can edit, splits each payment between them **atomically** (all or nothing), and enforces the loan terms with code instead of a servicer or a court. Any lender, anywhere, can read the same history and make an offer.

**Why Stellar.**

| Need | What Stellar gives |
|---|---|
| Split every small fare in 3 | Network fees of a fraction of a cent, and ledgers that close in about 5 seconds |
| Real money, not a volatile token | **USDC** issued natively on Stellar, used from the contract through its Stellar Asset Contract |
| Riders with no crypto app | **Passkeys** verified on-chain (secp256r1) in a Soroban smart account, with the network fee sponsored |
| Rider + operator signatures on one payment | Soroban's built-in **multi-party authorization** |
| Owners and lenders who want cash | Stellar's **anchors** and cash-out networks to move USDC to and from local money (not integrated yet) |

## One contract, two sides

| Operate | Borrow |
|---|---|
| A rider scans the QR on the machine and pays the fare (with Varial, or a **passkey**: face, fingerprint, no wallet app, no XLM). | The owner sees the machine's **credit limit**, computed by the contract from its recorded fares. |
| The contract splits the fare at once: **maintenance reserve → lender → owner**. | A lender publishes an **offer** (amount, repayment, period, grace, share, foreclosure threshold, **the operator it trusts**, max maintenance share). |
| Every fare **co-signed by the fleet operator** is recorded: that is the machine's **credit history**. | The owner pledges the machine and accepts the offer: the USDC arrives at once. The fares repay it. |

### Two revenue models, one contract

| Machine | Who pays | What |
|---|---|---|
| Robotaxi | each **rider** | every ride |
| Restaurant, housekeeping, reception, patrol robot | the **business that rents it** (restaurant, hotel, office, plant) | a daily (or nightly) rent, as in robot-as-a-service |

Both go through the same `pay_ride` and the same split. For a rented robot, the co-signing operator is the **rental company**, which confirms the robot actually worked that day. A robot used by its own owner proves no revenue (the money only moves between the owner's pockets), so the contract refuses it and that robot cannot borrow. Reference rents on the site: $1,215 a month for a restaurant robot (about $40 a day), $499 a month for a housekeeping robot.

### How it works: one fare, one transaction

```
 RIDER scans the QR on the machine, pays 0.40 USDC (Varial or passkey)
   │
   ▼
 machine_credit.pay_ride(machine, rider, fare)      holds nothing, only routes
   │  signed by the rider AND co-signed by the machine's fleet operator; refused if the owner pays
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
4. On the Robotaxi #0 page, press **Pay with a passkey**. A wallet is created for your passkey and gets 1 test USDC; the server pays the network fee and co-signs the fare as the demo fleet operator. Approve with your face or fingerprint: the fare is split in 3 on-chain, with a link to the transaction.

**Borrow with your own machine (about 5 min, one testnet account, no USDC needed)**
5. Install Varial (ex-Freighter), switch to **Testnet**, fund the account with Friendbot, and add the **USDC** asset (a trustline, so the loan can reach you).
6. **My machines**: connect Varial and **register** a machine (a new machine has a credit limit of 0).
7. Open its page with **Use a machine** and **pay it twice with a passkey** (0.40 USDC each, the default price, paid from the 1 test USDC the passkey wallet receives). Paying it from your own Varial account is refused: an owner cannot pay their own machine. Its credit limit becomes about 2 USDC.
8. Back on its machine page: **Borrow 0.5 USDC** from one of the open demo offers (valid until 5 March 2027). The USDC arrives at once.
9. Wait one period plus the grace (15 min): the machine is **seized**, with no transaction. Two more periods: **foreclosed**, it belongs to the demo lender.

This exact path was tested with a brand-new account on 22 Dec 2026: [ad8c0f91…](https://stellar.expert/explorer/testnet/tx/ad8c0f914adaa39dc0a5571ab51ba95036d7530bc23c33e8dc0388dbc9faa5f7) passkey ride, [2ff612a8…](https://stellar.expert/explorer/testnet/tx/2ff612a8731b5c012f751c0d1e1177560e68be265482e144dd391c48b855b4a9) Varial ride (operator co-sign through `/api/attest`), credit limit 1.62 USDC, [dbae79d1…](https://stellar.expert/explorer/testnet/tx/dbae79d17a124c2e4107677ad6f4de4aa03da9505512f53e6ac475830a5519dc) borrow from offer #5. With a second account you can also be the lender: **Lend** → publish an offer.

## Verified on testnet (22 Dec 2026)

**machine_credit v2.1** ([`CAOPI53V…ZJZEAK`](https://stellar.expert/explorer/testnet/contract/CAOPI53VBS6EWS3E2LKTMJQWT5R2RPP5BHFV7R3BGBTR2QTQ43ZJZEAK)): fares co-signed by the fleet operator.

| Step | Result | Tx |
|---|---|---|
| Deploy (horizon 1 h, min history 10 min, testnet USDC only) | contract created | [7b77617f…](https://stellar.expert/explorer/testnet/tx/7b77617fd415ea373e7e74cca8624a72db7f236afc95bf67405f38f5f3e77255) |
| Register a robotaxi, operated by the demo fleet (10% maintenance) | machine #0 | [a29b7811…](https://stellar.expert/explorer/testnet/tx/a29b7811cece1d1af940a7ca126a04d03f17d5c7924ed3fe2b39ed47e4dff8d6) |
| Ride co-signed by the operator | 0.02 maintenance, 0.18 owner | [4b0170ff…](https://stellar.expert/explorer/testnet/tx/4b0170ff2fd6209fc14c5f22c959c9cc4c5490e608892088baa270516d21ca9b) |
| Ride co-signed by the operator | 0.02 maintenance, 0.18 owner | [d2139a7d…](https://stellar.expert/explorer/testnet/tx/d2139a7d7927a186795991d308b511a0c0af623fe7628d38afc1578214e8ba99) |
| **Owner pays their own machine** | **refused** (error 113 SelfPaid, caught in simulation) | none |
| **Ride without the operator's signature** | **refused** by the network | `69630218…` (failed, as expected) |
| Lender publishes 6 offers: lend 0.5, get 0.6 back, trusts the demo fleet, max 10% maintenance | offers #0-#5, valid until 5 Mar 2027 | [3a84819a…](https://stellar.expert/explorer/testnet/tx/3a84819a1d1682de74663291dc61c2d736b63c4ae22864c78aa719ea64ba2b85) |
| New account: ride paid with a **passkey** (operator = transaction source) | 0.03 maintenance, 0.27 owner | [ad8c0f91…](https://stellar.expert/explorer/testnet/tx/ad8c0f914adaa39dc0a5571ab51ba95036d7530bc23c33e8dc0388dbc9faa5f7) |
| New account: ride paid from a wallet (operator co-signs via `/api/attest`) | 0.03 maintenance, 0.27 owner | [2ff612a8…](https://stellar.expert/explorer/testnet/tx/2ff612a8731b5c012f751c0d1e1177560e68be265482e144dd391c48b855b4a9) |
| New account borrows with offer #5 | 0.5 USDC straight to the owner | [dbae79d1…](https://stellar.expert/explorer/testnet/tx/dbae79d17a124c2e4107677ad6f4de4aa03da9505512f53e6ac475830a5519dc) |

**machine_credit v2** (previous, fares not co-signed, still live at [`CBRBMYUV…SCLSHVTC`](https://stellar.expert/explorer/testnet/contract/CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC)): loan, lender share, seizure and foreclosure seen live on robotaxi #0.

| Step | Result | Tx |
|---|---|---|
| Owner borrows 0.5 USDC | straight to the owner | [2a973dd6…](https://stellar.expert/explorer/testnet/tx/2a973dd66eb3facd18a2d41f1e21a96a2e9469cd5af3931872b6cf034ad87b96) |
| Ride, loan running | 0.02 maintenance, 0.054 lender, 0.126 owner | [17b30a92…](https://stellar.expert/explorer/testnet/tx/17b30a9260cad4198edee161c8f7736231c17563e136c7bbed5d1762ca4783e5) |
| Ride paid with a passkey | 0.01 maintenance, 0.027 lender, 0.063 owner | [841525ee…](https://stellar.expert/explorer/testnet/tx/841525ee88ef5bc0cc2030abb3940ef2eec71850ef814684e4c56a6bfa3fafd9) |
| 3 payments missed | **foreclosed**: the machine is the lender's, every fare goes to it | no transaction needed |

Contract ids, WASM hashes and how long each entry stays alive (until about 5 March 2027): [`deployments/testnet-v2.md`](deployments/testnet-v2.md).

## Verified on mainnet: one small, real loan (23 Dec 2026)

The same `machine_credit` v2.1 code (WASM `b80da897…`) runs on **Stellar mainnet** with Circle's real USDC, as a one-off proof with tiny amounts. The site and the judge path stay on testnet.

**Contract:** [`CBSF6LZN…ZQQNCALV`](https://stellar.expert/explorer/public/contract/CBSF6LZNGQGAGTH5EO5ERTMCPHAVUJOGDKFDVZBFOVW3KDAQZQQNCALV) · 4 new accounts (operator, lender, owner, rider), no admin key.

| Step | Result | Transaction |
|---|---|---|
| Upload and deploy, real USDC | contract live | [511f0b23…](https://stellar.expert/explorer/public/tx/511f0b232588ce10cd7b3677deef5e468f163b203413f470a294b2785d397664) · [dad5f2b9…](https://stellar.expert/explorer/public/tx/dad5f2b91b101a793419b567fcd9351513df64cbf31156525309f2f416822547) |
| `register_machine` (robotaxi, 10 % maintenance) | machine #0 | [59d46c3d…](https://stellar.expert/explorer/public/tx/59d46c3dc533167a925722444684d7734943a5b4d458c6b59bf4e852ac1f9dcc) |
| `publish_offer`: lend 1 USDC, get 1.05 back | offer #0 | [01022911…](https://stellar.expert/explorer/public/tx/010229110184ac15c705d2c726c27f1b7eb8f6bec0cd69ffac078e7cf48b4641) |
| Ride 1, 1 USDC, co-signed by the operator | 0.10 maintenance, 0.90 owner | [fd66eeef…](https://stellar.expert/explorer/public/tx/fd66eeefe44bfe6773ba0d11e542bdca8a2a5da598241bcb21226f538848535e) |
| Ride 2, 1 USDC, co-signed by the operator | 0.10 maintenance, 0.90 owner | [9359c2ce…](https://stellar.expert/explorer/public/tx/9359c2ce3bf3879f8b232da9adcd451eb00b993c9539e27fde0db732a6cecbab) |
| `borrow` against the robotaxi | 1 USDC straight to the owner | [db4f5635…](https://stellar.expert/explorer/public/tx/db4f56351a3e96a0336c93a250798f9e488fe49e55fcc0e79c3a274b4047ab08) |
| `repay` | 1.05 USDC straight to the lender | [dc8e9ad7…](https://stellar.expert/explorer/public/tx/dc8e9ad7454de06bac4d20a6eb90076988f5e48c28f0937dc75a35cb4f8de90d) |

What it proves: the contract works with real money exactly as on testnet. What it does not: the machine is still simulated, the operator is our own account, and the contract is **not audited**, so it is a proof, not a product.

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
| Robotaxi | Rides, day and night | about $37,000 (build cost announced in 2022) |
| Reception robot | Welcoming guests at a front desk | $13,500 |
| Restaurant robot | Serving tables | $15,900, or $1,215 a month |
| Housekeeping robot | Rented by the day to hotels | $20,000, or $499 a month |
| Patrol robot | Night inspection of industrial sites | about $75,000 |

## Real vs simulated

| Real (on Stellar testnet) | Simulated |
|---|---|
| Machine registry and revenue history (fares co-signed by the operator, self-payment refused), credit limit, lender offers, loans, the 3-way split of every fare, seizure, foreclosure and transfer of the machine, in one Soroban contract with testnet USDC | The machines, their riders and the fleet operator. In the demo the operator (our server) co-signs any fare paid through the site, up to 1 USDC; a real operator co-signs only the rides its vehicles recorded |
| Passkey wallets (a Soroban smart account that checks a WebAuthn P-256 signature) and the sponsored network fee | The film and machine images (AI-generated) |

The demo uses **minutes** instead of days (payment period 10 min, credit horizon 1 h) so judges can see a seizure live. Not audited.

## Security review (22 Dec 2026)

We checked the three contracts against the 23 rules of the community checklist [soroban-common-mistakes](https://github.com/mariaelisaaraya/stellar-security-guide) (auth, re-initialisation, storage and TTL, arithmetic, external calls, errors, events, loops).

**What holds**

- **No admin key, no upgrade.** Nobody can pause, drain or change a contract after deploy. Config is set once in `__constructor`.
- **Funds never sit in a contract.** Every fare, loan and repayment goes straight from payer to receiver, so there is nothing to steal from the contract.
- **The right party signs.** The rider and the machine's fleet operator sign `pay_ride`, the lender signs `publish_offer` and `cancel_offer`, the owner signs `borrow` and `transfer_machine`, and the borrower signs `repay`. `settle_foreclosure` needs no signature because it only writes down what the clock decided.
- **Allowances add up.** Several offers from one lender add to one allowance, and cancelling one offer takes back only its share (bug found and fixed on 22 Dec, with a test).
- **Overflow checks are on** in release builds. Rounding always favours the payer, never the contract. There are no loops over growing lists. Errors are typed (101-115), and every state change emits an event.
- **Passkey wallet:** the signed challenge must be this exact transaction, the user must be present, and the P-256 signature is checked by the host. The key cannot be changed.

**Fixed in v2.1 (22 Dec 2026)**

| # | Limit found | Fix |
|---|---|---|
| 1 | **Revenue history could be faked**: an owner paid their own machine from a second account and raised its credit limit. | Every fare must be **co-signed by the machine's fleet operator**, and the owner (or its reserve account) cannot be the rider (error 113). An offer names the operator the lender trusts (error 114). |
| 2 | The owner chose the maintenance reserve (up to 30 %), paid before the lender's share. | An offer sets a **maximum reserve**: a machine above it cannot take the offer. |
| 4 | An offer whose allowance expired still looked open, and `borrow` failed at the token transfer. | `borrow` checks the expiry first (error 115), and the site hides expired offers. |
| 5 | A machine could be registered with any token. | The token is set once in the constructor: **testnet USDC only**. |

**Known limits left (by design for the hackathon)**

| # | Limit | Why it matters | Production answer |
|---|---|---|---|
| 3 | A new offer resets the lender's allowance expiry for all their open offers. | An earlier offer can expire sooner or later than published. | The site always publishes with the same far expiry (5 Mar 2027). Later, the contract keeps one budget per offer. |
| 6 | The demo operator is our own server, and it co-signs any fare paid through the site. | In the demo, the guarantee is the mechanism, not the operator. | A real fleet operator co-signs only rides its vehicles recorded, and lenders choose which operators they trust. |

None of these limits lets anyone take funds they were not sent. The contracts are unaudited. Apart from the one small mainnet proof above (a few USDC), they run on testnet: a professional audit is needed before any real use.

## How it is built

| Part | Where | What |
|---|---|---|
| `machine_credit` (v2.1) | [`contracts/machine-credit`](contracts/machine-credit/src/lib.rs) | Register, pay a ride (waterfall split, co-signed by the fleet operator), credit limit, offers backed by a cumulative allowance, borrow, repay, settle foreclosure, transfer. Typed errors 101-115, an event on every state change. **32 tests** |
| `machine_loan` (v1) | [`contracts/machine-loan`](contracts/machine-loan/src/lib.rs) | The first version: one loan per machine, seizure and recovery. **28 tests**. Live at [`CBKAIMGK…TQVUC`](https://stellar.expert/explorer/testnet/contract/CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC), [demo of 16 Dec 2026](scripts/demo-testnet.ps1) |
| `passkey_wallet` | [`contracts/passkey-wallet`](contracts/passkey-wallet/src/lib.rs) | Custom account: `__check_auth` verifies a WebAuthn passkey signature (secp256r1) over the Soroban auth payload. **8 tests** |
| Web app | [`web/`](web) | Vite + @stellar/stellar-sdk + Varial (Freighter API). `web/api/` holds the serverless functions: deploy a passkey wallet, submit a passkey payment (fee paid from a testnet account), and `attest`, where the demo operator co-signs a fare paid from a wallet |

CI on every push: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `stellar contract build`, web build.

Credit limit = fares earned × horizon ÷ max(age, minimum history) × 50 %. A young machine is treated as at least `min_history` old, so one lucky hour cannot inflate its limit.

## How to run it yourself
**Fastest:** use the live app, https://elevasset.vercel.app (testnet, nothing to install), and follow [For judges](#for-judges-5-minutes).

**Locally** (Node.js 20 or later). One command starts the demo:
```bash
git clone https://github.com/GTANDAVA/ElevAsset && cd ElevAsset/web && npm install && npm run dev
```
Open http://localhost:5180. The page reads the live testnet contracts.

| Environment variable | Needed for | Value |
|---|---|---|
| `FEE_SECRET` (in `web/.env.local`, see [`web/.env.example`](web/.env.example), never commit it) | passkey payments and the operator's co-signature of a fare | secret key of a funded **testnet** account |

Without `FEE_SECRET` you can browse every machine and loan, connect Varial, register a machine and publish an offer. **Paying a ride needs the fleet operator's signature**: on the live app the demo operator signs; locally it signs only if `FEE_SECRET` is the key of the account set as `OPERATOR` in [`web/src/config.js`](web/src/config.js) (change both to use your own operator).

## How to run the tests
```bash
cargo test                                   # 68 tests: machine-credit 32, machine-loan 28, passkey-wallet 8
stellar contract build --package machine-credit
```

## Status
- [x] `machine_credit` v2: operate + borrow, seizure and foreclosure, deployed on testnet, real demo
- [x] `machine_credit` v2.1: fares co-signed by the fleet operator, no self-paid rides, operator and max reserve in offers
- [x] Web app: Operate (pay, QR, passkey) and Borrow (my machines, credit limit, offers, loan, lend)
- [x] Pay a ride with a passkey, no wallet app, no XLM
- [x] Contracts kept alive on testnet until about 5 March 2027
- [x] Verification script for judges (`npm run verify`)
- [x] Demo video, real testnet actions in the app ([YouTube, 1:20](https://youtu.be/pdQk7Vlb5YM))
- [ ] Platform fee (0.5 % of fares, 1 % at signing) in the contract
- [ ] Automatic rent for rented robots: the business authorizes once, then the rent is paid every day on its own

## Projections (roadmap)
- **Collateral that enforces itself.** A connected machine can read `controller()` and `can_use()` from the contract and obey: when seized it stops private use by the owner, when foreclosed it works for the lender or, as a last resort, drives itself back to the lender's depot. A regular car can be hidden; an autonomous machine hands itself in. This needs the manufacturer or fleet operator to agree to read the contract, may only stop a machine when it is parked and empty (never with a passenger), and must follow local repossession law. Today this is **simulated**: the contract exposes both functions, no real machine reads them yet.
- **Finance the purchase of a new machine.** Today a machine borrows against the fares it has already earned. Next: the lender pays the **seller** directly, and the new machine is **pledged from day one**. The credit limit comes from the operator's commitment (the revenue it contracts for that machine) instead of past fares, and the first fares start repaying at once.
- **Extra collateral, released as the machine proves its revenue.** A buyer with no machine history can add crypto or tokenized shares as extra collateral, valued by a price oracle (such as Reflector). As co-signed fares prove the machine's revenue, that extra collateral is released step by step, until the machine alone backs the loan.

## Assumptions and limits as of 23 Dec 2026

| Area | Assumption or limit today |
|---|---|
| Network | Stellar **testnet** only, with testnet USDC. Contracts not audited. |
| Machines | No physical machine yet: machines, riders and the fleet operator are simulated; our server plays the demo operator. |
| Revenue proof | The guarantee relies on the **operator** co-signing only real rides or rental days. A dishonest operator could still inflate revenue: each lender chooses which operators it trusts. |
| Machine control | No real machine reads `controller()` yet; remote handover is a projection (see above). |
| Credit formula | 50 % of the revenue over the horizon, horizon 1 h and minimum history 10 min in the demo: demo values, to be calibrated on real fleet data. |
| Time | The demo uses minutes instead of days (payment period 10 min) so judges can see a seizure live. |
| Market figures | The robotaxi example (125 rides a week, $20 a ride) is our own estimate from public Waymo figures, not a measured result. |
| Business model | The 0.5 % and 1 % fees are planned, not in the contract yet. |
| Legal | Lending licences, KYC of lenders and borrowers, and repossession rules depend on each country. Not covered by this prototype; business-to-business fleets are the first target. |

## Built with AI assistance
The code was written with the help of an AI coding assistant (Claude), reviewed and run by the author.

## License
MIT
