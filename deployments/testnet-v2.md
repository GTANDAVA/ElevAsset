# machine_credit (v2) on testnet

Deployed on 22 Dec 2026 from branch `v2-machine-credit` (commit ffc37b9).

| What | Value |
|---|---|
| Contract | [`CB3XAV6THJ425G43C5VQKEYS7M6HB2DLHAOI3FNSKI2J7G53KC75Y4TR`](https://stellar.expert/explorer/testnet/contract/CB3XAV6THJ425G43C5VQKEYS7M6HB2DLHAOI3FNSKI2J7G53KC75Y4TR) |
| WASM hash | `2b82c01e31b2ac8541c024a9330a7a4f552a37ce4950df643622e37934615c1d` |
| Constructor | `horizon_secs = 3600`, `min_history_secs = 600` (minutes instead of days, for the demo) |
| Token | testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| CLI alias | `elevasset-v2` |

The contract has no admin: the account that deployed it has no power over it.

## Mini demo (machine #0)
Roles: owner `GAVIW2…VZDX`, rider `GCWLNX…LWQF`, lender `GCCSNS…PLL2`, maintenance reserve `GDMSUF…PXIS`.

| Step | Result | Tx |
|---|---|---|
| `register_machine` (robotaxi, 10% maintenance reserve) | machine #0 | [632dcb12…](https://stellar.expert/explorer/testnet/tx/632dcb1280aa71474c9649f3f1f00581f6d35a3770fc24717da6859d078d96eb) |
| Ride 1, 0.2 USDC, no loan | 0.02 reserve, 0.18 owner | [2fd92d02…](https://stellar.expert/explorer/testnet/tx/2fd92d02990a3091582dbdbc6fcd9f5a5359106c28c0c905cd2c20452f2fd81a) |
| Ride 2, 0.2 USDC, no loan | 0.02 reserve, 0.18 owner | [169e36bf…](https://stellar.expert/explorer/testnet/tx/169e36bf1926b7cd4e28fcd2a009ee99d1a28fa343dddaf79a46481d1507fd74) |
| `credit_limit` | **1.08 USDC** (0.36 proven in 10 min, projected over 1 h, 50% advance) | read only |
| `publish_offer` by the lender: lend 0.5, get 0.6 back, 0.2 every 10 min, 5 min grace, 30% share, foreclosure after 3 missed payments | offer #0 | [f2062885…](https://stellar.expert/explorer/testnet/tx/f2062885bf09bf4d2c89b9ab62b06af5b0915c501c64de1d2763a602eb8047a9) |
| `borrow` by the owner (machine #0 pledged, offer #0) | 0.5 USDC to the owner | [96641253…](https://stellar.expert/explorer/testnet/tx/96641253e96d53f3c7712ce1a24f1a7e130128faa8ebb65db296009fc27c5721) |
| Ride 3, 0.2 USDC, loan running | 0.02 reserve, 0.054 lender (30%), 0.126 owner; status Current | [45d8ff81…](https://stellar.expert/explorer/testnet/tx/45d8ff81a8f4d876a790139d085a383a7b202e1404738d4f6d5f020ee3f1d376) |

## Testnet costs (December 2026)
Testnet rent is very high at the moment, so storage lifetimes are short:
- WASM upload: about 5,200 testnet XLM. Each call: about 17 XLM.
- Records (machines, offers, loans) live 7 days and are extended when used (threshold 3 days).
- The contract instance and code do not extend themselves. They were extended once, by 10 days (about 2,240 XLM), to ledger 6559116 (about 1 Jan 2027). Extend again before judging if needed:

```powershell
stellar contract extend --id elevasset-v2 --ledgers-to-extend 172800 --durability persistent --source-account <funded account> --network testnet
stellar contract extend --wasm-hash 2b82c01e31b2ac8541c024a9330a7a4f552a37ce4950df643622e37934615c1d --ledgers-to-extend 172800 --source-account <funded account> --network testnet
```

An earlier deployment, `CA6YZCOKOA4JX4Y3GUJJ2QTI5WXPOG6ICPRQKKCNGNW7EOVNBHJEFR4B` (before the rent fix), is not used.
