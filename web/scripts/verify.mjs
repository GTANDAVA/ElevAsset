// ElevAsset: check the live testnet deployment in about 20 seconds.
// Read-only: no key, no signature, no transaction sent. Run: cd web && npm install && npm run verify
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Account, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

const RPC = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const EXPERT = "https://stellar.expert/explorer/testnet";
const KEEP_UNTIL = Date.parse("2027-03-05T00:00:00Z");
const ROOT = new URL("../../", import.meta.url);

const CONTRACTS = [
  { name: "machine_credit (v2.1, fares co-signed by the operator)", id: "CAOPI53VBS6EWS3E2LKTMJQWT5R2RPP5BHFV7R3BGBTR2QTQ43ZJZEAK", wasm: "b80da897e075d068afbf3c981d418000211fa073a4d1dd885815eabcc2639b8e", build: "machine_credit.wasm" },
  { name: "machine_credit (v2, previous)", id: "CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC", wasm: "a20c6fd3e402d1e2bb5de2818d672b7047a9db2b8d10a14787458039a143068e", build: "-" },
  { name: "machine_loan (v1)", id: "CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC", wasm: "58ac3699d0e56270f865fabcb18c37c497327639d8077704b8583dbf07178b77", build: "machine_loan.wasm" },
  { name: "passkey_wallet (code, one instance per passkey)", id: null, wasm: "9832738a38f1b56035687906f35a4175d878e72d27505d5bf8c0d4a0152aa1b5", build: "passkey_wallet.wasm" },
];
const OPERATOR = "GDWDS6SD5AE46LRJQPTPCRDJB2ZXJEM3WUPHBBTE7NMJUKNTPMOWU4XD"; // demo fleet operator
const STATUS = ["Free", "Current", "Late", "Seized", "Foreclosed"];

const server = new rpc.Server(RPC);
let failed = 0;
const ok = (msg) => console.log(`  ✅ ${msg}`);
const bad = (msg) => { failed++; console.log(`  ❌ ${msg}`); };
const info = (msg) => console.log(`     ${msg}`);
const usdc = (v) => (Number(v) / 1e7).toFixed(4).replace(/\.?0+$/, "") + " USDC";
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;

const latest = (await server.getLatestLedger()).sequence;
const keepLedger = latest + Math.ceil((KEEP_UNTIL - Date.now()) / 5000); // ~5 s per ledger
const ledgerDate = (seq) => new Date(Date.now() + (seq - latest) * 5000).toISOString().slice(0, 10);
const alive = (label, until) => (until >= keepLedger ? ok : bad)(`${label} alive until ledger ${until} (≈ ${ledgerDate(until)})`);

async function entry(key) {
  const r = await server.getLedgerEntries(key);
  return r.entries[0] ?? null;
}
async function read(id, method, ...args) {
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(id).call(method, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error.split("\n")[0]);
  return scValToNative(sim.result.retval);
}
const u32 = (n) => nativeToScVal(n, { type: "u32" });

console.log(`ElevAsset live check · Stellar testnet · ledger ${latest}\n`);

// 1. Contracts: exist, WASM hash, lifetime of instance and code
for (const c of CONTRACTS) {
  console.log(c.name);
  let hash = c.wasm;
  if (c.id) {
    const inst = await server.getContractData(c.id, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent).catch(() => null);
    if (!inst) { bad(`contract ${c.id} not found`); continue; }
    ok(`contract exists: ${EXPERT}/contract/${c.id}`);
    const exe = inst.val.contractData.val.instance.executable;
    hash = (exe.wasmHash ?? exe.wasm).toString("hex");
    (hash === c.wasm ? ok : bad)(`WASM hash ${hash}`);
    alive("instance", inst.liveUntilLedgerSeq);
  }
  const code = await entry(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") })));
  if (!code) { bad(`code ${hash} not found`); continue; }
  if (!c.id) ok(`code on chain, WASM hash ${hash}`);
  alive("code", code.liveUntilLedgerSeq);
  const local = new URL(`target/wasm32v1-none/release/${c.build}`, ROOT);
  if (existsSync(local)) {
    const mine = createHash("sha256").update(readFileSync(local)).digest("hex");
    info(mine === hash ? "same hash as your local build" : `your local build hashes to ${mine.slice(0, 16)}… (a different toolchain gives different bytes)`);
  }
}

// 2. Demo machine and loan on v2
const V2 = CONTRACTS[0].id;
console.log("\nDemo machine #0 (v2.1)");
try {
  const m = await read(V2, "machine", u32(0));
  (m.operator === OPERATOR ? ok : bad)(`operated by the ElevAsset demo fleet (${short(m.operator)}): every fare it counts was co-signed`);
  ok(`${m.kind}, ${m.rides} rides, ${usdc(m.earned)} earned, ${m.reserve_bps / 100}% to maintenance`);
  const [status, controller, limit, split] = await Promise.all([
    read(V2, "status", u32(0)), read(V2, "controller", u32(0)), read(V2, "credit_limit", u32(0)), read(V2, "preview_ride", u32(0), nativeToScVal(4_000_000n, { type: "i128" })),
  ]);
  const s = Array.isArray(status) ? status[0] : status;
  ok(`state ${typeof s === "number" ? STATUS[s] : s}, controlled by ${short(controller)} (${controller === m.owner ? "owner" : "lender"}), credit limit ${usdc(limit)}`);
  const sum = BigInt(split.to_reserve) + BigInt(split.to_lender) + BigInt(split.to_owner);
  (sum === 4_000_000n ? ok : bad)(`a 0.4 USDC fare now splits ${usdc(split.to_reserve)} maintenance / ${usdc(split.to_lender)} lender / ${usdc(split.to_owner)} owner (sum ${usdc(sum)})`);
} catch (e) { bad(`machine #0 unreadable: ${e.message}`); }

// 3. Open offers a judge can borrow from
console.log("\nOffers (v2.1)");
let open = 0;
for (let id = 0; id < 200; id++) {
  let o;
  try { o = await read(V2, "offer", u32(id)); } catch { break; }
  const live = o.open && o.expiration_ledger > latest && (!o.operator || o.operator === OPERATOR);
  if (live) open++;
  info(`#${id} ${live ? "OPEN " : "closed"} lend ${usdc(o.principal)}, repay ${usdc(o.total_due)}, ${usdc(o.installment)} every ${Number(o.period_secs) / 60} min, ${o.share_bps / 100}% of fares${live ? `, until ≈ ${ledgerDate(o.expiration_ledger)}` : ""}`);
}
(open > 0 ? ok : bad)(`${open} open offer(s) to borrow from`);

// 4. Every transaction linked in the README succeeded
console.log("\nTransactions linked in the README");
const readme = readFileSync(new URL("README.md", ROOT), "utf8");
const hashes = [...new Set([...readme.matchAll(/explorer\/testnet\/tx\/([0-9a-f]{64})/g)].map((m) => m[1]))];
for (const h of hashes) {
  const r = await fetch(`${HORIZON}/transactions/${h}`);
  const t = r.ok ? await r.json() : null;
  (t?.successful ? ok : bad)(`${h.slice(0, 8)}… ${t ? (t.successful ? "succeeded" : "FAILED") : "not found"}${t ? ` on ${t.created_at.slice(0, 10)}` : ""}`);
}
(hashes.length >= 10 ? ok : bad)(`${hashes.length} transactions checked`);

console.log(failed ? `\n❌ ${failed} check(s) failed` : "\n✅ All checks passed");
process.exit(failed ? 1 : 0);
