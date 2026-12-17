// ElevAsset web app: talks to the machine_loan contract on Stellar testnet.
// Read-only calls are simulated (free). Writes are signed with Varial (ex-Freighter).
import {
  Account, Address, BASE_FEE, Contract, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative,
} from "@stellar/stellar-sdk";
import { isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/freighter-api";

const CONTRACT_ID = "CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const EXPERT = "https://stellar.expert/explorer/testnet";
// Any address works as the source of a simulation: nothing is signed or sent.
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const UNIT = 10_000_000n; // 7 decimals

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);
const $ = (id) => document.getElementById(id);

const STATUS = [
  { label: "Current", css: "s0", help: "On schedule: the lender gets its share of each fare." },
  { label: "Late", css: "s1", help: "An installment is overdue, still inside the grace window." },
  { label: "Seized", css: "s2", help: "Grace window over: fares go to the lender until the arrears are paid." },
  { label: "Repaid", css: "s3", help: "Loan fully repaid: every fare goes to the owner." },
];
const ERRORS = {
  1: "Invalid amount.",
  2: "Invalid terms (period, grace or share).",
  3: "No loan for this machine number.",
  4: "This loan is already fully repaid.",
  5: "Lender and owner must be two different accounts.",
  10: "Not enough USDC in this account.",
  13: "This account has no USDC trustline yet (add USDC in Varial).",
};

let me = null;      // connected address
let loan = null;    // last loan read
let status = null;  // last status read

// ---------- helpers ----------
const usdc = (v) => (Number(v) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 4 });
const toUnits = (txt) => {
  const [i, d = ""] = String(txt).trim().split(".");
  return BigInt(i || "0") * UNIT + BigInt((d + "0000000").slice(0, 7));
};
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const machineId = () => Number($("machine").value || 0);
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const addr = (a) => new Address(a).toScVal();

function log(html, kind = "") {
  const el = document.createElement("div");
  el.className = kind;
  el.innerHTML = `${new Date().toLocaleTimeString()} · ${html}`;
  $("log").prepend(el);
}

function explain(err) {
  const m = String(err?.message || err).match(/Error\(Contract, #(\d+)\)/);
  if (m && ERRORS[m[1]]) return ERRORS[m[1]];
  if (/User declined|rejected/i.test(String(err))) return "Signature cancelled in Varial.";
  return String(err?.message || err).slice(0, 220);
}

// ---------- read-only (simulation) ----------
async function view(method, ...args) {
  const source = new Account(NULL_ACCOUNT, "0");
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(method, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation failed");
  return scValToNative(sim.result.retval);
}

// ---------- write (signed with Varial) ----------
async function send(method, args, button) {
  if (!me) { log("Connect Varial first.", "err"); return null; }
  button.disabled = true;
  try {
    const account = await server.getAccount(me);
    let tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(contract.call(method, ...args)).setTimeout(180).build();
    tx = await server.prepareTransaction(tx);
    log(`Sign <b>${method}</b> in Varial…`);
    const signed = await signTransaction(tx.toXDR(), { networkPassphrase: PASSPHRASE, address: me });
    if (signed.error) throw new Error(signed.error.message || signed.error);
    const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed.signedTxXdr, PASSPHRASE));
    if (sent.status === "ERROR") throw new Error("transaction refused by the network");
    const link = `<a href="${EXPERT}/tx/${sent.hash}" target="_blank">${sent.hash.slice(0, 10)}…</a>`;
    log(`Sent ${link}, waiting for the ledger…`);
    const res = await server.pollTransaction(sent.hash);
    if (res.status !== "SUCCESS") throw new Error(`transaction ${res.status}`);
    log(`✅ <b>${method}</b> confirmed · ${link}`, "ok");
    return res.returnValue ? scValToNative(res.returnValue) : null;
  } catch (e) {
    log(`❌ ${explain(e)}`, "err");
    return null;
  } finally {
    button.disabled = false;
    refresh();
  }
}

// ---------- wallet ----------
$("connect").onclick = async () => {
  const c = await isConnected();
  if (!c.isConnected) { log('Varial is not installed: <a href="https://www.freighter.app" target="_blank">install it</a>.', "err"); return; }
  const r = await requestAccess();
  if (r.error || !r.address) { log("Access refused in Varial.", "err"); return; }
  const n = await getNetwork();
  if (n.networkPassphrase !== PASSPHRASE) { log("Switch Varial to <b>Testnet</b>, then connect again.", "err"); return; }
  me = r.address;
  $("connect").querySelector("span").textContent = short(me);
  $("connect").classList.add("on");
  log(`Connected as <span class="mono">${me}</span>`, "ok");
  refresh();
};

// ---------- live card ----------
function fmtDuration(s) {
  const neg = s < 0; s = Math.abs(Math.floor(s));
  const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return neg ? `-${t}` : t;
}

function tick() {
  if (!loan || status === null) return;
  const now = Date.now() / 1000;
  const start = Number(loan.start), period = Number(loan.period_secs), grace = Number(loan.grace_secs);
  const paidPeriods = Number(BigInt(loan.repaid) / BigInt(loan.installment));
  const due = start + (paidPeriods + 1) * period;
  if (status === 3) { $("countdown-label").textContent = "Loan"; $("countdown").textContent = "closed"; return; }
  if (now < due) { $("countdown-label").textContent = "Next installment due in"; $("countdown").textContent = fmtDuration(due - now); }
  else if (now < due + grace) { $("countdown-label").textContent = "Seizure in"; $("countdown").textContent = fmtDuration(due + grace - now); }
  else { $("countdown-label").textContent = "Seized for"; $("countdown").textContent = fmtDuration(now - due - grace); }
}

async function refresh() {
  const id = machineId();
  try {
    const [l, s, a, c] = await Promise.all([
      view("loan", u32(id)), view("status", u32(id)), view("arrears", u32(id)), view("controller", u32(id)),
    ]);
    loan = l; status = Number(s);
    const st = STATUS[status];
    $("badge").className = `badge ${st.css}`;
    $("badge").textContent = st.label.toUpperCase();
    $("badge-help").textContent = st.help;
    $("card").classList.remove("m-s0", "m-s1", "m-s2", "m-s3");
    $("card").classList.add(`m-${st.css}`);
    const who = c === l.lender ? "Lender" : "Owner";
    $("controller").innerHTML = `<b>${who}</b> · ${short(c)}${me && c === me ? " (you)" : ""}`;
    $("repaid").textContent = usdc(l.repaid);
    $("total").textContent = usdc(l.total_due);
    $("arrears").textContent = usdc(a);
    $("installment").textContent = usdc(l.installment);
    $("period").textContent = `${Number(l.period_secs) / 60} min`;
    $("share").textContent = `${l.share_bps / 100}%`;
    $("bar").style.width = `${Math.min(100, (Number(l.repaid) / Number(l.total_due)) * 100)}%`;
    $("updated").textContent = `updated ${new Date().toLocaleTimeString()}`;
    tick();
    preview();
  } catch (e) {
    loan = null; status = null;
    $("badge").className = "badge"; $("badge").textContent = "—"; $("badge-help").textContent = "";
    $("updated").textContent = explain(e);
  }
}

async function preview() {
  const fare = $("fare").value;
  if (!loan || !(Number(fare) > 0)) { $("preview").innerHTML = ""; return; }
  try {
    const p = await view("preview_ride", u32(machineId()), i128(toUnits(fare)));
    const l = Number(p.to_lender), o = Number(p.to_borrower), tot = l + o || 1;
    const pl = Math.round((l / tot) * 100);
    $("preview").innerHTML = `
      <div class="splitbar">
        <div style="width:${pl}%">${pl ? pl + "%" : ""}</div>
        <div style="width:${100 - pl}%">${100 - pl ? 100 - pl + "%" : ""}</div>
      </div>
      <div class="legend">
        <div><div class="muted small">TO THE LENDER</div><b>${usdc(p.to_lender)}</b> USDC</div>
        <div style="text-align:right"><div class="muted small">TO THE OWNER</div><b>${usdc(p.to_borrower)}</b> USDC</div>
      </div>`;
  } catch (e) { $("preview").textContent = explain(e); }
}

// ---------- actions ----------
$("pay").onclick = () =>
  send("pay_ride", [u32(machineId()), addr(me || NULL_ACCOUNT), i128(toUnits($("fare").value))], $("pay"));

$("repay").onclick = () =>
  send("repay", [u32(machineId()), i128(toUnits($("r-amount").value))], $("repay"));

$("lend").onclick = async () => {
  const borrower = $("l-borrower").value.trim();
  if (!/^G[A-Z2-7]{55}$/.test(borrower)) { log("Enter the owner's G… address.", "err"); return; }
  const id = await send("create_loan", [
    addr(me || NULL_ACCOUNT), addr(borrower), addr(USDC_SAC),
    i128(toUnits($("l-principal").value)), i128(toUnits($("l-total").value)), i128(toUnits($("l-installment").value)),
    u64(Math.round(Number($("l-period").value) * 60)), u64(Math.round(Number($("l-grace").value) * 60)),
    u32(Math.round(Number($("l-share").value) * 100)),
  ], $("lend"));
  if (id !== null) {
    $("machine").value = id;
    log(`🚕 Machine <b>#${id}</b> financed.`, "ok");
    refresh();
  }
};

// ---------- tabs & loop ----------
const METER_TABS = ["sim", "lend", "owner"];
function go(name) {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${name}`));
  $("card").classList.toggle("hidden", !METER_TABS.includes(name));
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => go(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach((b) => (b.onclick = () => go(b.dataset.goto)));
$("refresh").onclick = refresh;
$("machine").onchange = refresh;
$("fare").oninput = preview;
$("contract-link").href = `${EXPERT}/contract/${CONTRACT_ID}`;
$("contract-link").textContent = CONTRACT_ID;
$("contract-short").href = `${EXPERT}/contract/${CONTRACT_ID}`;
$("contract-short").textContent = short(CONTRACT_ID);

refresh();
setInterval(tick, 1000);
setInterval(refresh, 10_000);
