# machine_credit (v2) on testnet

Deployed on 22 Dec 2026 from branch `v2-machine-credit` (commit 28925b7: a lender's allowance adds up across open offers, contract errors 101-112).

| What | Value |
|---|---|
| Contract | [`CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC`](https://stellar.expert/explorer/testnet/contract/CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC) |
| WASM hash | `a20c6fd3e402d1e2bb5de2818d672b7047a9db2b8d10a14787458039a143068e` |
| Constructor | `horizon_secs = 3600`, `min_history_secs = 600` (minutes instead of days, for the demo) |
| Token | testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| CLI alias | `elevasset-v2` |

The contract has no admin: the account that deployed it has no power over it.

## Mini demo (machine #0)
Roles: owner `GAVIW2…VZDX`, rider `GCWLNX…LWQF`, lender `GCCSNS…PLL2`, maintenance reserve `GDMSUF…PXIS`.

| Step | Result | Tx |
|---|---|---|
| `register_machine` (robotaxi, 10% maintenance reserve) | machine #0 | [919b261c…](https://stellar.expert/explorer/testnet/tx/919b261ce9b91421484d36ba6b4e946835d6f765329c6499ee5635c86a216c1d) |
| Ride 1, 0.2 USDC, no loan | 0.02 reserve, 0.18 owner | [f6fa7b8e…](https://stellar.expert/explorer/testnet/tx/f6fa7b8e9dac9d5992d59ffdc6e5742785fd8e4055204d1687eedcc057efed4d) |
| Ride 2, 0.2 USDC, no loan | 0.02 reserve, 0.18 owner | [ccdf7f28…](https://stellar.expert/explorer/testnet/tx/ccdf7f28a2e0df06ac38c2b8c016b49707e6006120c338846ba6a6d036428909) |
| `credit_limit` | **1.08 USDC** (0.36 proven in 10 min, projected over 1 h, 50% advance) | read only |
| Offer A by the lender: lend 0.5, get 0.6, 0.2 every 10 min, 5 min grace, 30% share, foreclosure after 3 missed | offer #0 | [8c769438…](https://stellar.expert/explorer/testnet/tx/8c7694383ae15ffbeb9a8248b4e072e72076f274e369aa9414ec851c2560bb55) |
| Offer B by the same lender: lend 0.3 | offer #1, allowance now 0.8 | [4113aaef…](https://stellar.expert/explorer/testnet/tx/4113aaef210e791fa0e5b5a0abc51050ade8cf76dccbda277f5530f3e79342e0) |
| `borrow` machine #0 with offer A | 0.5 USDC to the owner, allowance 0.3 left for offer B | [2a973dd6…](https://stellar.expert/explorer/testnet/tx/2a973dd66eb3facd18a2d41f1e21a96a2e9469cd5af3931872b6cf034ad87b96) |
| Ride 3, 0.2 USDC, loan running | 0.02 reserve, 0.054 lender (30%), 0.126 owner | [17b30a92…](https://stellar.expert/explorer/testnet/tx/17b30a9260cad4198edee161c8f7736231c17563e136c7bbed5d1762ca4783e5) |
| `cancel_offer` B | allowance back to 0 | [3a2b5286…](https://stellar.expert/explorer/testnet/tx/3a2b528692469769f1eed02030cdf8f437ea2191c120f58a126b0b4df724e7bb) |
| Ride paid with a passkey (site API) | 0.01 reserve, 0.027 lender, 0.063 owner | [841525ee…](https://stellar.expert/explorer/testnet/tx/841525ee88ef5bc0cc2030abb3940ef2eec71850ef814684e4c56a6bfa3fafd9) |

## How long it stays online
All extended until ledger ~7,644,870, about **5 March 2027**:

| Entry | Lives until ledger |
|---|---|
| v2 code (a20c6fd3…) | 7,644,896 |
| v2 instance | 7,644,871 |
| v2 machine #0, offers #0 and #1, loan #0 | 7,644,873 – 7,644,879 |
| v1 contract (CBKAIMGK…) instance, code, loan #0 | 7,644,875 – 7,644,897 |
| Passkey wallet code (9832738a…) | 7,644,883 |

Machines, offers and loans created later live 7 days and are extended each time they are used (threshold 3 days).

Testnet rent is very high at the moment: the v2 code costs about 820 testnet XLM per day of extension. The extensions used about 135,000 testnet XLM from 11 Friendbot accounts (`elev-ttl-1` to `elev-ttl-11`). To extend again, in steps of 8 days (one funded account per step):

```powershell
stellar contract extend --wasm-hash a20c6fd3e402d1e2bb5de2818d672b7047a9db2b8d10a14787458039a143068e --ledgers-to-extend 138240 --source-account <funded account> --network testnet
stellar contract extend --id elevasset-v2 --durability persistent --ledgers-to-extend 138240 --source-account <funded account> --network testnet
```

## Earlier deployments, not used
- `CA6YZCOKOA4JX4Y3GUJJ2QTI5WXPOG6ICPRQKKCNGNW7EOVNBHJEFR4B`: before the rent fix.
- `CB3XAV6THJ425G43C5VQKEYS7M6HB2DLHAOI3FNSKI2J7G53KC75Y4TR`: before the allowance fix (two open offers of one lender overwrote each other).

## v2.1: fares co-signed by the fleet operator (22 Dec 2026, current)

| What | Value |
|---|---|
| Contract | `CAOPI53VBS6EWS3E2LKTMJQWT5R2RPP5BHFV7R3BGBTR2QTQ43ZJZEAK` (alias `elevasset-v21`) |
| WASM hash | `b80da897e075d068afbf3c981d418000211fa073a4d1dd885815eabcc2639b8e` |
| Constructor | horizon 3600 s, min history 600 s, token = testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Demo fleet operator | `GDWDS6SD5AE46LRJQPTPCRDJB2ZXJEM3WUPHBBTE7NMJUKNTPMOWU4XD` (the site's fee account) |
| Deploy tx | `7b77617fd415ea373e7e74cca8624a72db7f236afc95bf67405f38f5f3e77255` |
| Demo | machine #0 robotaxi (2 co-signed rides), offers #0-#5 from the demo lender (0.5 → 0.6, max reserve 10 %), judge test on machine #1 (offer #5 taken) |
| Alive until | instance, code, machine #0 and offers #0-#5: about ledger 7,644,800 (≈ 5 March 2027) |

Extend an entry: `stellar contract extend --id CAOPI53V… --durability persistent --key-xdr <key> --ledgers-to-extend <N> --source-account <payer> --network testnet`. Rent is cheap on testnet now: the whole code extension to 5 March cost about 80 XLM.

The v2 contract below (`CBRBMYUV…`) stays live as it is, for its history (loan, seizure, foreclosure of robotaxi #0).