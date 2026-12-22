// ElevAsset web app: talks to the machine_loan contract on Stellar testnet.
// Read-only calls are simulated (free). Writes are signed with Varial (ex-Freighter).
import {
  Account, Address, BASE_FEE, Contract, TransactionBuilder,
  nativeToScVal, rpc, scValToNative,
} from "@stellar/stellar-sdk";
import { DAY, DUSK, FILM_LENGTH, MACHINES, NIGHT } from "./machines.js";
import { isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/freighter-api";
import QRCode from "qrcode";
import { CONTRACT_ID, EXPLORER as EXPERT, PASSPHRASE, RPC_URL, USDC_SAC } from "./config.js";
import { createWallet, passkeySupported, payWithPasskey, savedWallet } from "./passkey.js";
// Any address works as the source of a simulation: nothing is signed or sent.
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const UNIT = 10_000_000n; // 7 decimals

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);
const $ = (id) => document.getElementById(id);

const STATUS = [
  { label: "On schedule", help: "The lender gets its share of each payment." },
  { label: "Late", help: "A payment is overdue, but the grace period is still running." },
  { label: "Seized", help: "What it earns goes to the lender until the overdue amount is paid." },
  { label: "Repaid", help: "The loan is paid off. Everything it earns goes to the owner." },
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
let lendKind = "taxi"; // machine chosen on the Finance page

// Kind of machine behind a loan: loan 0 is the taxi of the testnet demo, the others are remembered here.
const kindOf = (id) => (id !== 0 && MACHINES[localStorage.getItem(`kind:${id}`)] ? localStorage.getItem(`kind:${id}`) : "taxi");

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
    log(`<b>${method}</b> confirmed · ${link}`, "ok");
    return res.returnValue ? scValToNative(res.returnValue) : null;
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

// ---------- live card ----------
function fmtDuration(s) {
  s = Math.max(0, Math.floor(s));
  const two = (n) => String(n).padStart(2, "0");
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${two(Math.floor((s % 86400) / 3600))}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m`;
  return `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

function tick() {
  if (!loan || status === null) return;
  const now = Date.now() / 1000;
  const start = Number(loan.start), period = Number(loan.period_secs), grace = Number(loan.grace_secs);
  const paidPeriods = Number(BigInt(loan.repaid) / BigInt(loan.installment));
  const due = start + (paidPeriods + 1) * period;
  if (status === 3) { $("countdown-label").textContent = "Loan"; $("countdown").textContent = "closed"; return; }
  if (now < due) { $("countdown-label").textContent = "Next payment in"; $("countdown").textContent = fmtDuration(due - now); }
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
    $("card").dataset.status = status;
    $("badge").textContent = st.label;
    $("badge-help").textContent = st.help;
    $("book-title").textContent = `${MACHINES[kindOf(id)].name} #${id}`;
    $("book-state").textContent = st.label;
    $("book-repaid").textContent = `${usdc(l.repaid)} of ${usdc(l.total_due)} USDC`;
    const who = c === l.lender ? "Lender" : "Owner";
    $("controller").innerHTML = `${who} <small>${me && c === me ? "you" : short(c)}</small>`;
    $("repaid").textContent = usdc(l.repaid);
    $("total").textContent = usdc(l.total_due);
    $("arrears").textContent = usdc(a);
    $("installment").textContent = usdc(l.installment);
    $("period").textContent = `${Number(l.period_secs) / 60} min`;
    $("share").textContent = `${l.share_bps / 100}%`;
    // The road is the loan: the taxi stands at what is repaid, the flag at what should be repaid by now.
    const pct = (v) => Math.min(100, (Number(v) / Number(l.total_due)) * 100);
    const at = pct(l.repaid), should = pct(l.repaid + a);
    $("bar").style.width = $("cab").style.left = $("gap").style.left = `${at}%`;
    $("gap").style.width = `${should - at}%`;
    $("flag").hidden = a === 0n;
    $("flag").style.left = `${should}%`;
    $("flag").classList.toggle("left", should < 25);
    $("updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
    tick();
    preview();
  } catch (e) {
    loan = null; status = null;
    delete $("card").dataset.status;
    $("countdown-label").textContent = "Next payment";
    $("badge").textContent = "Not available";
    $("badge-help").textContent = explain(e);
    for (const k of ["repaid", "total", "arrears", "installment", "period", "share", "controller", "countdown", "book-state", "book-repaid"]) $(k).textContent = "–";
    $("book-title").textContent = `${MACHINES[kindOf(id)].name} #${id}`;
    $("bar").style.width = $("gap").style.width = $("cab").style.left = "0";
    $("flag").hidden = true;
    $("updated").textContent = $("preview").innerHTML = "";
  }
}

// Two blocks whose widths are the real split of the fare.
function fillFare(elL, elO, toLender, toOwner) {
  for (const [el, v, who] of [[elL, toLender, "to the lender"], [elO, toOwner, "to the owner"]]) {
    el.style.flexGrow = Number(v); // units, so the two blocks always fill the row
    el.classList.toggle("none", Number(v) === 0);
    el.innerHTML = Number(v) === 0 ? "" : `<b>${usdc(v)}</b><small>${who}</small>`;
  }
}

async function preview() {
  const fare = $("fare").value;
  if (!loan || !(Number(fare) > 0)) { $("preview").innerHTML = ""; return; }
  try {
    const p = await view("preview_ride", u32(machineId()), i128(toUnits(fare)));
    $("preview").innerHTML = '<div class="fare"><div class="to-l"></div><div class="to-o"></div></div>';
    const [l, o] = $("preview").firstChild.children;
    fillFare(l, o, p.to_lender, p.to_borrower);
  } catch (e) { $("preview").textContent = explain(e); }
}

// ---------- actions ----------
$("pay").onclick = () =>
  send("pay_ride", [u32(machineId()), addr(me || NULL_ACCOUNT), i128(toUnits($("fare").value))], $("pay"));

// ---------- pay with a passkey (no wallet app, no XLM: the server pays the network fee) ----------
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
    log(`Paid with a passkey · ${usdc(r.toLender)} to the lender, ${usdc(r.toOwner)} to the owner · <a href="${EXPERT}/tx/${r.hash}" target="_blank" rel="noopener">${r.hash.slice(0, 10)}…</a>`, "ok");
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
  const url = `${location.origin}/#ride/${kindOf(machineId())}/${machineId()}`;
  $("qr-link").href = url;
  $("qr-link").innerHTML = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#1d232b", light: "#ffffff" } });
}

$("repay").onclick = () =>
  send("repay", [u32(machineId()), i128(toUnits($("r-amount").value))], $("repay"));

$("lend").onclick = async () => {
  const borrower = $("l-borrower").value.trim();
  if (!/^G[A-Z2-7]{55}$/.test(borrower)) { log("Enter the owner's G… address.", "err"); return; }
  if (!deal()) { log("Check the loan terms first.", "err"); return; }
  const id = await send("create_loan", [
    addr(me || NULL_ACCOUNT), addr(borrower), addr(USDC_SAC),
    i128(toUnits($("l-principal").value)), i128(toUnits($("l-total").value)), i128(toUnits($("l-installment").value)),
    u64(Math.round(Number($("l-period").value) * 60)), u64(Math.round(Number($("l-grace").value) * 60)),
    u32(Math.round(Number($("l-share").value) * 100)),
  ], $("lend"));
  if (id !== null) {
    localStorage.setItem(`kind:${id}`, lendKind);
    $("machine").value = id;
    log(`${MACHINES[lendKind].name} <b>#${id}</b> financed.`, "ok");
    location.hash = `ride/${lendKind}/${id}`; // this link shows the right machine on another device too
    refresh();
  }
};

// ---------- loan terms in one sentence (same rules as the contract) ----------
const TERMS = ["l-principal", "l-total", "l-installment", "l-period", "l-grace", "l-share"];
function deal() {
  const [p, t, i, per, g, sh] = TERMS.map((id) => Number($(id).value));
  let bad = "";
  if (!(p > 0)) bad = "Enter the amount you lend.";
  else if (t < p) bad = "You get back less than you lend.";
  else if (!(i > 0) || i > t) bad = "Each payment must be above 0 and no more than the total you get back.";
  else if (!(per > 0) || g < 0 || g >= per) bad = "The grace must be shorter than the time between two payments.";
  else if (!(sh > 0) || sh > 100) bad = "Your share must be above 0 and no more than 100%.";
  const count = Math.ceil(t / i - 1e-9);
  $("deal").classList.toggle("bad", !!bad);
  $("deal").textContent = bad || `You earn ${+(t - p).toFixed(4)} USDC once the loan is repaid, in ${count} ${count > 1 ? "payments" : "payment"}. If one is more than ${g} min late, the ${MACHINES[lendKind].one} is seized.`;
  return !bad;
}
TERMS.forEach((id) => ($(id).oninput = deal));

// ---------- machines: catalogue and choice on the Finance page ----------
const kinds = Object.entries(MACHINES);
$("fleet").innerHTML = kinds.map(([k, m]) => `
  <article class="unit" style="--photo:url(${m.photo});--at:${m.at}">
    <div><h2>${m.name}</h2><p>${m.does}</p></div>
    <div class="unit-foot">
      <p class="cost"><b>${m.price}</b><a href="${m.source}" target="_blank" rel="noopener">${m.extra}</a></p>
      <a class="btn primary" href="#lend/${k}">Finance it</a>
    </div>
  </article>`).join("");
$("lend-kinds").innerHTML = kinds.map(([k, m]) => `<button type="button" data-kind="${k}">${m.name}</button>`).join("");
function pickKind(k) {
  lendKind = k;
  document.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kind === k));
  deal();
}
document.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => pickKind(b.dataset.kind)));
pickKind("taxi");

// ---------- discover: the same fare in the four situations ----------
const CASES = [
  [1_200_000, 2_800_000, "The taxi is up to date. The lender gets its 30% share and the owner keeps the rest."],
  [1_200_000, 2_800_000, "A payment was missed, but the grace period is still running. Nothing changes yet."],
  [1_760_000, 2_240_000, "The grace period is over. The overdue 0.08 goes to the lender first, then 30% of what is left."],
  [0, 4_000_000, "The loan is paid off. The whole fare goes to the owner."],
];
const caseButtons = document.querySelectorAll("[data-case]");
function showCase(n) {
  caseButtons.forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.case) === n));
  fillFare($("case-l"), $("case-o"), CASES[n][0], CASES[n][1]);
  $("case-text").textContent = CASES[n][2];
}
caseButtons.forEach((b) => (b.onclick = () => showCase(Number(b.dataset.case))));
showCase(0);
document.querySelectorAll("[data-tx]").forEach((a) => { a.href = `${EXPERT}/tx/${a.dataset.tx}`; a.target = "_blank"; a.rel = "noopener"; });

// ---------- pages and menu ----------
const PAGES = ["discover", "machines", "ride", "lend", "owner", "judges"];
let page = "discover";
// Words and photo of the live pages follow the kind of machine.
function dress() {
  const id = machineId(), k = kindOf(id), m = MACHINES[k];
  $("kind").value = k;
  $("kind").disabled = id === 0;
  $("photo").style.backgroundImage = `url(${m.photo})`;
  $("photo").style.setProperty("--at", m.at);
  $("live-title").textContent = page === "owner" ? `My ${m.one}` : m.title;
  $("live-sub").textContent = page === "owner" ? "Its work repays the loan for you" : m.sub;
  $("pay-title").textContent = m.pay;
  $("pay").textContent = m.button;
  if (page === "ride") { showQr(); showPasskeyWallet(); }
}
// #lend/waiter picks a machine, #ride/waiter/3 opens loan 3 as a restaurant robot.
function route() {
  const [name, kind, id] = location.hash.slice(1).split("/");
  page = PAGES.includes(name) ? name : "discover";
  if (Object.hasOwn(MACHINES, kind ?? "")) {
    if (page === "lend") pickKind(kind);
    else if (/^\d{1,9}$/.test(id ?? "")) {
      if (Number(id) !== 0) localStorage.setItem(`kind:${Number(id)}`, kind);
      if (machineId() !== Number(id)) { $("machine").value = Number(id); refresh(); }
    }
  }
  document.querySelectorAll("[data-page]").forEach((p) => (p.hidden = !p.dataset.page.split(" ").includes(page)));
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === page));
  dress();
  document.querySelector("aside").classList.remove("open");
  $("menu-btn").setAttribute("aria-expanded", "false");
  scrollTo(0, 0);
}
addEventListener("hashchange", route);
route();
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
document.querySelectorAll(".block, .tiles figure, .trip li, .unit").forEach((el) => { el.classList.add("rise"); seen.observe(el); });
setMotion();

// ---------- loop ----------
$("refresh").onclick = refresh;
$("machine").onchange = () => { dress(); refresh(); };
$("kind").onchange = () => { localStorage.setItem(`kind:${machineId()}`, $("kind").value); dress(); refresh(); };
$("fare").oninput = preview;
$("contract-link").href = `${EXPERT}/contract/${CONTRACT_ID}`;
$("contract-link").textContent = CONTRACT_ID;

refresh();
setInterval(tick, 1000);
setInterval(refresh, 10_000);
