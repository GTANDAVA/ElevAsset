// ElevAsset web app: talks to the machine_credit contract (v2) on Stellar testnet.
// Two sides: Operate (pay a machine) and Borrow (pledge a machine, lend to machines).
// Read-only calls are simulated (free). Writes are signed with Varial (ex-Freighter).
import {
  Account, Address, BASE_FEE, Contract, Operation, TransactionBuilder,
  inspectAuthEntry, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { DAY, DUSK, FILM_LENGTH, MACHINES, NIGHT } from "./machines.js";
import { isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/freighter-api";
import QRCode from "qrcode";
import { CONTRACT_ID, EXPLORER as EXPERT, OPERATOR, PASSPHRASE, RPC_URL, USDC_SAC } from "./config.js";
import { createWallet, passkeySupported, payWithPasskey, savedWallet } from "./passkey.js";
// Any address works as the source of a simulation: nothing is signed or sent.
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const UNIT = 10_000_000n; // 7 decimals
const LEDGERS_PER_DAY = 17_280;

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);
const $ = (id) => document.getElementById(id);

// Status of a machine, as the contract returns it (0..4).
const STATUS = [
  { key: "free", label: "No loan", help: "After the maintenance reserve, everything it earns goes to the owner." },
  { key: "current", label: "On schedule", help: "The lender gets its share of each fare. The owner keeps the rest." },
  { key: "late", label: "Late", help: "A payment is overdue, but the grace period is still running." },
  { key: "seized", label: "Seized", help: "Fares go to the lender until the overdue amount is paid. The owner cannot use it privately." },
  { key: "foreclosed", label: "Foreclosed", help: "Too many payments missed: the machine now belongs to the lender. It keeps working." },
];
// Errors of the contract (101-112). The USDC contract's own errors are recognised by their message.
const ERRORS = {
  101: "Invalid amount.",
  102: "Invalid terms (period, grace, share or reserve).",
  103: "No machine with this number.",
  104: "No offer with this number.",
  105: "This offer was already taken or cancelled.",
  106: "This machine already has a loan.",
  107: "This machine has no loan.",
  108: "This offer is above the machine's credit limit.",
  109: "This offer is in another token.",
  110: "The lender and the owner must be two different accounts.",
  111: "The machine was foreclosed: it belongs to the lender now.",
  112: "Not foreclosed yet.",
  113: "You own this machine: a payment you make yourself does not count. Pay from another account or with a passkey.",
  114: "This offer trusts another fleet operator than this machine's.",
  115: "This offer has expired.",
};
// Symbol stored in the contract -> machine of the catalogue.
const KIND = { robotaxi: "taxi", taxi: "taxi", patrol: "patrol", host: "host", home: "home", housekeeping: "home", waiter: "waiter" };
const SYMBOL = { taxi: "robotaxi", patrol: "patrol", host: "host", home: "housekeeping", waiter: "waiter" };
const kindOf = (m) => KIND[m?.kind] ?? "taxi";
// "1 ride", "3 paid days": the unit of one payment for this kind of machine.
const count = (m) => { const u = MACHINES[kindOf(m)].unit; return `${m.rides} ${u[m.rides === 1 ? 0 : 1]}`; };

let me = null;      // connected address
let current = null; // { id, m, loan, status, arrears, controller, limit } of the machine on screen
let regKind = "taxi";

// ---------- helpers ----------
const usdc = (v) => (Number(v) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 4 });
const toUnits = (txt) => {
  const [i, d = ""] = String(txt).trim().split(".");
  return BigInt(i || "0") * UNIT + BigInt((d + "0000000").slice(0, 7));
};
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const who = (a) => (me && a === me ? "you" : short(a));
const machineId = () => Number($("machine").value || 0);
const u32 = (n) => nativeToScVal(n, { type: "u32" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const addr = (a) => new Address(a).toScVal();
const sym = (s) => xdr.ScVal.scvSymbol(s);
const minutes = (s) => `${+(Number(s) / 60).toFixed(1)} min`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let toastTimer;
function log(html, kind = "") {
  $("log-box").hidden = false;
  $("toast").innerHTML = html;
  $("toast").className = `toast ${kind}`;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
  const el = document.createElement("div");
  el.className = kind;
  el.innerHTML = `${new Date().toLocaleTimeString()} · ${html}`;
  $("log").prepend(el);
}

function explain(err) {
  const s = String(err?.message || err);
  if (/balance is not sufficient|insufficient balance/i.test(s)) return "Not enough USDC in this account.";
  if (/trustline/i.test(s)) return "This account has no USDC trustline yet (add USDC in Varial).";
  if (/allowance/i.test(s)) return "The lender's allowance is too low or expired: the lender should publish a new offer.";
  const m = s.match(/Error\(Contract, #(\d+)\)/);
  if (m && ERRORS[m[1]]) return ERRORS[m[1]];
  if (/User declined|rejected/i.test(s)) return "Signature cancelled in Varial.";
  return s.slice(0, 220);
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
const tryView = (method, ...args) => view(method, ...args).catch(() => null);

// "Not found" (errors 103, 104) ends the list. Any other failure (network, rate limit) is retried, then thrown,
// so a hiccup never shows an empty list.
async function readOne(method, id) {
  for (let attempt = 0; ; attempt++) {
    try { return await view(method, u32(id)); } catch (e) {
      if (/Error\(Contract, #10[34]\)/.test(String(e.message))) return null;
      if (attempt >= 2) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}

// The contract has no list: read ids 0, 1, 2… until one is missing.
async function readAll(method, max = 60) {
  const out = [];
  for (let start = 0; start < max; start += 8) {
    const batch = await Promise.all([...Array(8)].map((_, i) => readOne(method, start + i)));
    for (const [i, v] of batch.entries()) { if (v === null) return out; out.push({ id: start + i, ...v }); }
  }
  return out;
}

// Open offers whose allowance has not expired yet.
async function liveOffers() {
  const [offers, latest] = await Promise.all([readAll("offer"), server.getLatestLedger()]);
  return { all: offers, open: offers.filter((o) => o.open && (o.expiration_ledger === undefined || o.expiration_ledger > latest.sequence)) };
}

// ---------- write (signed with Varial) ----------
// A fare only counts if the machine's fleet operator co-signs it. Simulate once to get the operator's
// part of the authorization, have the demo operator sign it (/api/attest), and rebuild the transaction with it.
async function withOperator(account, method, args) {
  const seq = account.sequenceNumber();
  const draft = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(method, ...args)).setTimeout(180).build();
  const sim = await server.simulateTransaction(draft);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation failed");
  log("The fleet operator co-signs the ride…");
  const auth = await Promise.all((sim.result.auth || []).map(async (entry) => {
    if (inspectAuthEntry(entry).address !== OPERATOR) return entry;
    const r = await fetch("/api/attest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entry: entry.toXDR("base64") }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || "the operator did not co-sign");
    return xdr.SorobanAuthorizationEntry.fromXDR(body.entry, "base64");
  }));
  return new TransactionBuilder(new Account(me, seq), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeContractFunction({ contract: CONTRACT_ID, function: method, args, auth })).setTimeout(180).build();
}

async function send(method, args, button) {
  if (!me) { log("Connect Varial first.", "err"); return null; }
  button.disabled = true;
  try {
    const account = await server.getAccount(me);
    let tx = method === "pay_ride" ? await withOperator(account, method, args)
      : new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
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
    log(`<b>${method}</b> confirmed · ${link}`, "ok");
    return res.returnValue ? scValToNative(res.returnValue) ?? true : true;
  } catch (e) {
    log(esc(explain(e)), "err");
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
  $("connect").textContent = short(me);
  log(`Connected as <span class="mono">${me}</span>`, "ok");
  refresh();
};

// ---------- live machine card ----------
function fmtDuration(s) {
  s = Math.max(0, Math.floor(s));
  const two = (n) => String(n).padStart(2, "0");
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${two(Math.floor((s % 86400) / 3600))}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m`;
  return `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

// Same clock as the contract: due dates follow the start, the grace, and how many payments are covered.
function tick() {
  const l = current?.loan;
  $("clock").hidden = !l;
  if (!l) return;
  const now = Date.now() / 1000;
  const start = Number(l.start), period = Number(l.period_secs), grace = Number(l.grace_secs);
  const paid = Number(BigInt(l.repaid) / BigInt(l.installment));
  const due = start + (paid + 1) * period;
  const foreclose = start + (paid + l.foreclose_after) * period + grace;
  if (now < due) { $("countdown-label").textContent = "Next payment in"; $("countdown").textContent = fmtDuration(due - now); }
  else if (now < due + grace) { $("countdown-label").textContent = "Seizure in"; $("countdown").textContent = fmtDuration(due + grace - now); }
  else if (now < foreclose) { $("countdown-label").textContent = "Foreclosure in"; $("countdown").textContent = fmtDuration(foreclose - now); }
  else { $("countdown-label").textContent = "Foreclosed"; $("countdown").textContent = "now"; }
}

function nums(pairs) {
  $("nums").innerHTML = pairs.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join("");
}

async function refresh() {
  const id = machineId();
  try {
    const m = await view("machine", u32(id));
    const [s, a, c, lim, l] = await Promise.all([
      view("status", u32(id)), view("arrears", u32(id)), view("controller", u32(id)), view("credit_limit", u32(id)),
      m.pledged ? view("loan", u32(id)) : null,
    ]);
    current = { id, m, loan: l, status: Number(s), arrears: a, controller: c, limit: lim };
    const st = STATUS[current.status];
    $("card").dataset.status = st.key;
    $("badge").textContent = st.label;
    $("badge-help").textContent = st.help;
    $("book-title").textContent = `${MACHINES[kindOf(m)].name} #${id}`;
    $("book-state").textContent = st.label;
    $("book-repaid").textContent = l ? `${usdc(l.repaid)} of ${usdc(l.total_due)} USDC repaid` : `${usdc(m.earned)} USDC earned`;
    const control = `${c === m.owner ? "Owner" : "Lender"} <small>${who(c)}</small>`;
    $("track").hidden = !l;
    if (l) {
      nums([
        ["Repaid", `${usdc(l.repaid)} <small>of ${usdc(l.total_due)} USDC</small>`],
        ["Overdue", `${usdc(a)} <small>USDC</small>`],
        ["Each payment", `${usdc(l.installment)} <small>every ${minutes(l.period_secs)}</small>`],
        ["Lender share", `${l.share_bps / 100}% <small>after ${m.reserve_bps / 100}% upkeep</small>`],
        ["In control", control],
      ]);
      // The road is the loan: the dot stands at what is repaid, the flag at what should be repaid by now.
      const pct = (v) => Math.min(100, (Number(v) / Number(l.total_due)) * 100);
      const at = pct(l.repaid), should = pct(l.repaid + a);
      $("bar").style.width = $("cab").style.left = $("gap").style.left = `${at}%`;
      $("gap").style.width = `${should - at}%`;
      $("flag").hidden = a === 0n;
      $("flag").style.left = `${should}%`;
      $("flag").classList.toggle("left", should < 25);
    } else {
      nums([
        ["Earned", `${usdc(m.earned)} <small>USDC</small>`],
        ["Paid", count(m)],
        ["Maintenance", `${m.reserve_bps / 100}% <small>of each payment</small>`],
        ["Credit limit", `${usdc(lim)} <small>USDC</small>`],
        ["Owner", control],
      ]);
    }
    $("updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
    dress();
    tick();
    preview();
    machinePanels();
  } catch (e) {
    current = null;
    delete $("card").dataset.status;
    $("badge").textContent = "Not available";
    $("badge-help").textContent = explain(e);
    $("track").hidden = true;
    nums([]);
    for (const k of ["book-state", "book-repaid"]) $(k).textContent = "–";
    $("book-title").textContent = `Machine #${id}`;
    $("updated").textContent = $("preview").innerHTML = "";
    tick();
    machinePanels();
  }
  if (page === "garage") showMine();
  if (page === "lend") showOffers().catch(() => {}); // keep the last list if the network hiccups
}

// Three blocks whose widths are the real split of the fare.
function fillFare([elR, elL, elO], toReserve, toLender, toOwner) {
  for (const [el, v, w] of [[elR, toReserve, "maintenance"], [elL, toLender, "to the lender"], [elO, toOwner, "to the owner"]]) {
    el.style.flexGrow = Number(v); // units, so the blocks always fill the row
    el.classList.toggle("none", Number(v) === 0);
    el.innerHTML = Number(v) === 0 ? "" : `<b>${usdc(v)}</b><small>${w}</small>`;
  }
}
const fareRow = () => '<div class="fare"><div class="to-r"></div><div class="to-l"></div><div class="to-o"></div></div>';

async function preview() {
  const fare = $("fare").value;
  if (!current || !(Number(fare) > 0)) { $("preview").innerHTML = ""; return; }
  try {
    const p = await view("preview_ride", u32(machineId()), i128(toUnits(fare)));
    $("preview").innerHTML = fareRow();
    fillFare($("preview").firstChild.children, p.to_reserve, p.to_lender, p.to_owner);
  } catch (e) { $("preview").textContent = explain(e); }
}

// ---------- operate: pay a machine ----------
$("pay").onclick = () =>
  send("pay_ride", [u32(machineId()), addr(me || NULL_ACCOUNT), i128(toUnits($("fare").value))], $("pay"));

// Pay with a passkey: no wallet app, no XLM (the server pays the network fee).
async function balanceOf(address) {
  const source = new Account(NULL_ACCOUNT, "0");
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(USDC_SAC).call("balance", addr(address))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(sim) ? scValToNative(sim.result.retval) : 0n;
}
async function showPasskeyWallet() {
  const w = savedWallet();
  if (!passkeySupported()) { $("pay-passkey").disabled = true; $("passkey-info").textContent = "This browser has no passkeys."; return; }
  if (!w) { $("passkey-info").textContent = "Face, fingerprint or phone PIN. No wallet app, no XLM. A new passkey gets 1 test USDC."; return; }
  $("passkey-info").innerHTML = `Your passkey wallet <a href="${EXPERT}/contract/${w.address}" target="_blank" rel="noopener" class="mono">${short(w.address)}</a> · ${usdc(await balanceOf(w.address))} USDC`;
}
$("pay-passkey").onclick = async () => {
  const b = $("pay-passkey");
  b.disabled = true;
  try {
    if (!savedWallet()) {
      log("Create your passkey, then wait a few seconds for your wallet…");
      const w = await createWallet();
      log(`Passkey wallet ready <span class="mono">${short(w.address)}</span> with 1 test USDC.`, "ok");
    }
    log("Approve the payment with your passkey…");
    const r = await payWithPasskey(machineId(), toUnits($("fare").value));
    log(`Paid with a passkey · ${usdc(r.toReserve)} maintenance, ${usdc(r.toLender)} lender, ${usdc(r.toOwner)} owner · <a href="${EXPERT}/tx/${r.hash}" target="_blank" rel="noopener">${r.hash.slice(0, 10)}…</a>`, "ok");
  } catch (e) {
    const msg = e.name === "NotAllowedError" ? "Passkey cancelled." : explain(e.code ? `Error(Contract, #${e.code})` : e);
    log(esc(msg), "err");
  } finally {
    b.disabled = false;
    refresh();
    showPasskeyWallet();
  }
};
// The QR on the machine: the same page, for this machine, on the visitor's phone.
async function showQr() {
  const url = `${location.origin}/#ride/${current ? kindOf(current.m) : "taxi"}/${machineId()}`;
  $("qr-link").href = url;
  $("qr-link").innerHTML = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#1d232b", light: "#ffffff" } });
}

// ---------- borrow: register, my machines ----------
const kinds = Object.entries(MACHINES);
$("reg-kinds").innerHTML = kinds.map(([k, m]) => `<button type="button" data-reg="${k}">${m.name}</button>`).join("");
function pickReg(k) {
  regKind = k;
  document.querySelectorAll("[data-reg]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.reg === k));
}
document.querySelectorAll("[data-reg]").forEach((b) => (b.onclick = () => pickReg(b.dataset.reg)));
pickReg("taxi");

$("register").onclick = async () => {
  const pct = Number($("reg-reserve").value);
  if (!(pct >= 0 && pct <= 30)) { log("The maintenance reserve must be between 0 and 30%.", "err"); return; }
  const to = $("reg-reserve-to").value.trim() || me;
  if (me && !/^[GC][A-Z2-7]{55}$/.test(to)) { log("Enter a valid G… address for the reserve, or leave it empty.", "err"); return; }
  const id = await send("register_machine", [addr(me || NULL_ACCOUNT), sym(SYMBOL[regKind]), addr(OPERATOR), addr(to || NULL_ACCOUNT), u32(Math.round(pct * 100))], $("register"));
  if (id !== null) {
    log(`${MACHINES[regKind].name} <b>#${id}</b> registered. Share its QR code to get paid.`, "ok");
    location.hash = `machine/${id}`;
  }
};

async function showMine() {
  if (!me) { $("mine").innerHTML = '<p class="muted">Connect Varial to see your machines.</p>'; return; }
  const all = await readAll("machine");
  const mine = all.filter((m) => m.owner === me);
  if (!mine.length) { $("mine").innerHTML = '<p class="muted">No machine yet. Register one below.</p>'; return; }
  const rows = await Promise.all(mine.map(async (m) => {
    const [s, lim] = await Promise.all([tryView("status", u32(m.id)), tryView("credit_limit", u32(m.id))]);
    const st = STATUS[Number(s ?? 0)], k = MACHINES[kindOf(m)];
    return `<a class="mini" href="#machine/${m.id}" style="--photo:url(${k.photo})" data-status="${st.key}">
      <span class="mini-photo"></span>
      <span><b>${k.name} #${m.id}</b><small class="pill">${st.label}</small></span>
      <span><small>Earned</small>${usdc(m.earned)} USDC · ${count(m)}</span>
      <span><small>${m.pledged ? "Pledged" : "Can borrow"}</small>${m.pledged ? "loan running" : `${usdc(lim ?? 0)} USDC`}</span>
    </a>`;
  }));
  $("mine").innerHTML = rows.join("");
}

// The machine page: what I can do with it right now.
let offersCache = [];
async function machinePanels() {
  if (page !== "machine") return;
  const c = current;
  const mineNow = !!(c && me && c.m.owner === me);
  $("repay-panel").hidden = !(c?.loan && me && c.loan.borrower === me && c.status !== 4);
  $("settle-panel").hidden = !(c?.status === 4);
  $("credit-panel").hidden = !c || !!c.loan;
  if (!c || c.loan) return;
  $("credit-line").innerHTML = `This ${MACHINES[kindOf(c.m)].one} earned <b>${usdc(c.m.earned)} USDC</b> in ${count(c.m)}. It can borrow up to <b>${usdc(c.limit)} USDC</b> now.`;
  $("credit-sub").textContent = mineNow ? "Pick an offer up to its credit limit. The USDC goes straight to you." : "Only its owner can pledge it. Connect the owner's account.";
  offersCache = (await liveOffers()).open;
  const fits = offersCache.filter((o) => o.token === USDC_SAC && o.lender !== c.m.owner
    && o.operator === c.m.operator && c.m.reserve_bps <= o.max_reserve_bps);
  if (!fits.length) { $("offers-for-me").innerHTML = '<p class="muted">No open offer yet. A lender can publish one in <a href="#lend">Lend</a>.</p>'; return; }
  $("offers-for-me").innerHTML = fits.map((o) => offerCard(o, BigInt(o.principal) <= BigInt(c.limit) && mineNow
    ? `<button class="btn primary" data-accept="${o.id}">Borrow ${usdc(o.principal)} USDC</button>`
    : `<span class="subline">${BigInt(o.principal) > BigInt(c.limit) ? "Above its credit limit" : "Owner only"}</span>`)).join("");
  document.querySelectorAll("[data-accept]").forEach((b) => (b.onclick = async () => {
    const ok = await send("borrow", [u32(c.id), u32(Number(b.dataset.accept))], b);
    if (ok !== null) log(`Borrowed. Your ${MACHINES[kindOf(c.m)].one} now repays the loan with its ${kindOf(c.m) === "taxi" ? "fares" : "rent"}.`, "ok");
  }));
}

function offerCard(o, action) {
  const count = Math.ceil(Number(o.total_due) / Number(o.installment));
  return `<div class="offer">
    <div><small>You borrow</small><span class="big">${usdc(o.principal)} USDC</span><small>Offer #${o.id} · from ${who(o.lender)}</small></div>
    <div><small>You repay</small><span class="big">${usdc(o.total_due)} USDC*</span></div>
    <div><small>Lender share</small>${o.share_bps / 100}% of each fare · grace ${minutes(o.grace_secs)}</div>
    <div><small>Machine to lender after</small>${o.foreclose_after} missed payments</div>
    <div class="offer-act">${action}</div>
  </div>`;
}

$("repay").onclick = () => send("repay", [u32(machineId()), i128(toUnits($("r-amount").value))], $("repay"));
$("settle").onclick = () => send("settle_foreclosure", [u32(machineId())], $("settle"));

// ---------- lend: publish an offer, my offers and loans ----------
$("lend").onclick = async () => {
  if (!deal()) { log("Check the offer terms first.", "err"); return; }
  const latest = (await server.getLatestLedger()).sequence;
  const id = await send("publish_offer", [
    addr(me || NULL_ACCOUNT), addr(USDC_SAC),
    i128(toUnits($("l-principal").value)), i128(toUnits($("l-total").value)), i128(toUnits($("l-installment").value)),
    u64(Math.round(Number($("l-period").value) * 60)), u64(Math.round(Number($("l-grace").value) * 60)),
    u32(Math.round(Number($("l-share").value) * 100)), u32(Math.round(Number($("l-foreclose").value))),
    addr(OPERATOR), u32(Math.round(Number($("l-max-reserve").value) * 100)),
    u32(latest + 7 * LEDGERS_PER_DAY),
  ], $("lend"));
  if (id !== null) log(`Offer <b>#${id}</b> published. It is visible to every machine owner.`, "ok");
};

async function showOffers() {
  const [{ open }, machines] = await Promise.all([liveOffers(), readAll("machine")]);
  $("all-offers").innerHTML = open.length ? open.map((o) => offerCard(o, "")).join("") : '<p class="muted">No open offer right now.</p>';
  const f = open[0];
  $("offers-note").innerHTML = f ? `* You borrow ${usdc(f.principal)} USDC and give back ${usdc(f.total_due)} USDC.<br>You pay it back in ${Math.ceil(Number(f.total_due) / Number(f.installment))} equal parts, one per month (on testnet, 1 month = ${minutes(f.period_secs)}utes).` : "";
  if (!me) { $("my-offers").innerHTML = '<p class="muted">Connect Varial to see your offers.</p>'; return; }
  const loans = (await Promise.all(machines.filter((m) => m.pledged).map(async (m) => ({ m, l: await tryView("loan", u32(m.id)), s: await tryView("status", u32(m.id)) }))))
    .filter((x) => x.l?.lender === me);
  const mineOpen = open.filter((o) => o.lender === me);
  const html = [
    ...loans.map(({ m, l, s }) => `<a class="mini" href="#machine/${m.id}" style="--photo:url(${MACHINES[kindOf(m)].photo})" data-status="${STATUS[Number(s)].key}">
      <span class="mini-photo"></span>
      <span><b>${MACHINES[kindOf(m)].name} #${m.id}</b><small class="pill">${STATUS[Number(s)].label}</small></span>
      <span><small>Repaid</small>${usdc(l.repaid)} of ${usdc(l.total_due)} USDC</span>
      <span><small>Borrower</small>${who(l.borrower)}</span>
    </a>`),
    ...mineOpen.map((o) => offerCard(o, `<button class="btn" data-cancel="${o.id}">Cancel</button>`)),
  ];
  $("my-offers").innerHTML = html.length ? html.join("") : '<p class="muted">No offer or loan yet.</p>';
  document.querySelectorAll("[data-cancel]").forEach((b) => (b.onclick = () => send("cancel_offer", [u32(Number(b.dataset.cancel))], b)));
}

// Offer terms in one sentence (same rules as the contract).
const TERMS = ["l-principal", "l-total", "l-installment", "l-period", "l-grace", "l-share", "l-foreclose"];
function deal() {
  const [p, t, i, per, g, sh, fc] = TERMS.map((id) => Number($(id).value));
  let bad = "";
  if (!(p > 0)) bad = "Enter the amount you lend.";
  else if (t < p) bad = "You get back less than you lend.";
  else if (!(i > 0) || i > t) bad = "Each payment must be above 0 and no more than the total you get back.";
  else if (!(per > 0) || g < 0 || g >= per) bad = "The grace must be shorter than the time between two payments.";
  else if (!(sh > 0) || sh > 100) bad = "Your share must be above 0 and no more than 100%.";
  else if (!(fc >= 2) || !Number.isInteger(fc)) bad = "Foreclosure needs at least 2 missed payments.";
  const count = Math.ceil(t / i - 1e-9);
  $("deal").classList.toggle("bad", !!bad);
  $("deal").textContent = bad || `You earn ${+(t - p).toFixed(4)} USDC, in ${count} ${count > 1 ? "payments" : "payment"}. A payment more than ${g} min late: you get the fares. ${fc} missed: the machine is yours.`;
  return !bad;
}
TERMS.forEach((id) => ($(id).oninput = deal));
deal();

// ---------- machines catalogue ----------
$("fleet").innerHTML = kinds.map(([k, m]) => `
  <article class="unit" style="--photo:url(${m.photo});--at:${m.at}">
    <div><h2>${m.name}</h2><p>${m.does}</p></div>
    <div class="unit-foot">
      <p class="cost"><b>${m.price}</b><a href="${m.source}" target="_blank" rel="noopener">${m.extra}</a></p>
      <a class="btn primary" href="#garage/${k}">Register one</a>
    </div>
  </article>`).join("");

// ---------- discover: the same fare in five situations ----------
const CASES = [
  [400_000, 0, 3_600_000, "No loan: 10% goes to maintenance, the owner keeps the rest."],
  [400_000, 1_080_000, 2_520_000, "A loan runs on schedule. The lender gets its 30% share of what is left after maintenance."],
  [400_000, 1_640_000, 1_960_000, "Seized: the overdue 0.08 goes to the lender first, then 30% of the rest. The owner loses private use."],
  [400_000, 3_600_000, 0, "Foreclosed after 3 missed payments: the machine is the lender's now. It keeps earning, for its new owner."],
  [400_000, 0, 3_600_000, "The loan is paid off. The machine is free and can borrow again."],
];
const caseButtons = document.querySelectorAll("[data-case]");
function showCase(n) {
  caseButtons.forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.case) === n));
  fillFare([$("case-r"), $("case-l"), $("case-o")], ...CASES[n].slice(0, 3));
  $("case-text").textContent = CASES[n][3];
}
caseButtons.forEach((b) => (b.onclick = () => showCase(Number(b.dataset.case))));
showCase(1);
document.querySelectorAll("[data-tx]").forEach((a) => { a.href = `${EXPERT}/tx/${a.dataset.tx}`; a.target = "_blank"; a.rel = "noopener"; });

// ---------- pages and menu ----------
const PAGES = ["discover", "machines", "ride", "garage", "machine", "lend", "judges"];
let page = "discover";
// Words and photo of the live pages follow the kind of machine.
function dress() {
  const k = current ? kindOf(current.m) : "taxi", m = MACHINES[k];
  $("photo").style.backgroundImage = `url(${m.photo})`;
  $("photo").style.setProperty("--at", m.at);
  const owner = page === "machine";
  $("live-title").textContent = owner ? `${m.name} #${machineId()}` : m.title;
  $("live-sub").textContent = owner ? (current?.loan ? m.repays : "Its work is its credit history") : m.sub;
  $("pay-title").textContent = m.pay;
  $("pay").textContent = m.button;
}
// #ride/taxi/3 and #machine/3 open machine 3; #garage/waiter picks a kind to register.
function route() {
  const parts = location.hash.slice(1).split("/");
  page = PAGES.includes(parts[0]) ? parts[0] : "discover";
  const id = parts.find((p, i) => i > 0 && /^\d{1,9}$/.test(p));
  if (page === "garage" && Object.hasOwn(MACHINES, parts[1] ?? "")) pickReg(parts[1]);
  if (id !== undefined && machineId() !== Number(id)) $("machine").value = Number(id);
  document.querySelectorAll("[data-page]").forEach((p) => (p.hidden = !p.dataset.page.split(" ").includes(page)));
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav.split(" ").includes(page)));
  document.querySelector("aside").classList.remove("open");
  $("menu-btn").setAttribute("aria-expanded", "false");
  scrollTo(0, 0);
  dress();
  if (page === "ride") { showQr(); showPasskeyWallet(); }
  refresh();
}
addEventListener("hashchange", route);
$("menu-btn").onclick = () => $("menu-btn").setAttribute("aria-expanded", document.querySelector("aside").classList.toggle("open"));

// ---------- motion: hero video, blocks rising in ----------
// Follows the system's reduced-motion setting until the visitor chooses with the button.
const videos = [$("hero-video"), $("film-video")];
const onScreen = new Set();
let moving = localStorage.getItem("motion") ? localStorage.getItem("motion") === "on" : !matchMedia("(prefers-reduced-motion: reduce)").matches;
function setMotion() {
  document.documentElement.classList.toggle("still", !moving);
  document.querySelectorAll("[data-motion]").forEach((b) => (b.textContent = moving ? "Pause motion" : "Play motion"));
  for (const v of videos) if (moving && onScreen.has(v)) v.play().catch(() => {}); else v.pause();
}
document.querySelectorAll("[data-motion]").forEach((b) => (b.onclick = () => { moving = !moving; localStorage.setItem("motion", moving ? "on" : "off"); setMotion(); }));
// A video only runs while it is on screen.
const screenWatch = new IntersectionObserver((entries) => { entries.forEach((e) => onScreen[e.isIntersecting ? "add" : "delete"](e.target)); setMotion(); });
videos.forEach((v) => screenWatch.observe(v));

// The film: the caption follows the picture, a chapter jumps to its scene.
const film = $("film-video");
$("chapters").innerHTML = DAY.map(([k], i) => `<button type="button" data-scene="${i}"><i></i>${MACHINES[k]?.name ?? "Together"}</button>`).join("");
const chapters = [...document.querySelectorAll("[data-scene]")];
let scene = -1;
function showScene() {
  const t = (film.currentTime + 0.4) % FILM_LENGTH;
  const n = DAY.findLastIndex((d) => d[3] <= t), end = DAY[n + 1]?.[3] ?? FILM_LENGTH;
  chapters[n].firstChild.style.setProperty("--done", (t - DAY[n][3]) / (end - DAY[n][3]));
  const dusk = n === DAY.length - 1 && t < NIGHT, key = n + (dusk ? "dusk" : "");
  if (key === scene) return;
  scene = key;
  const [k, time, text] = DAY[n];
  const [cTime, cName, cText] = dusk ? DUSK : [time, MACHINES[k]?.name ?? "Machines that pay their own loan", text];
  $("scene-time").textContent = cTime; $("scene-name").textContent = cName; $("scene-text").textContent = cText;
  chapters.forEach((b, i) => b.setAttribute("aria-pressed", i === n));
}
film.ontimeupdate = film.onseeked = showScene;
chapters.forEach((b, i) => (b.onclick = () => { film.currentTime = DAY[i][3] + 0.1; }));
showScene();
const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}), { rootMargin: "0px 0px -8% 0px" });
document.querySelectorAll(".block, .tiles figure, .trip li, .unit, .steps li").forEach((el) => { el.classList.add("rise"); seen.observe(el); });
setMotion();

// ---------- loop ----------
$("refresh").onclick = refresh;
$("machine").onchange = () => { if (page === "ride") showQr(); refresh(); };
$("fare").oninput = preview;
$("contract-link").href = `${EXPERT}/contract/${CONTRACT_ID}`;
$("contract-link").textContent = CONTRACT_ID;

route();
setInterval(tick, 1000);
setInterval(() => { if (!document.hidden) refresh(); }, 15_000);
