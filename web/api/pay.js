// POST /api/pay
//   { step: "prepare", machineId, wallet, fare }                          -> { entry, validUntil, challenge }
//   { step: "submit",  machineId, wallet, fare, entry, validUntil, webauthn } -> { hash, toReserve, toLender, toOwner }
// fare is in USDC units with 7 decimals (0.4 USDC = "4000000").
import { json, preparePay, submitPay } from "./_stellar.js";

export async function POST(request) {
  try {
    const b = await request.json();
    const machineId = Number(b.machineId);
    if (!Number.isInteger(machineId) || machineId < 0 || machineId > 4_294_967_295
      || !/^C[A-Z2-7]{55}$/.test(b.wallet ?? "") || !/^[1-9]\d{0,15}$/.test(String(b.fare ?? ""))) {
      return json({ error: "bad request" }, 400);
    }
    if (b.step === "prepare") return json(await preparePay(machineId, b.wallet, b.fare));
    if (b.step === "submit") {
      const w = b.webauthn ?? {};
      if (typeof b.entry !== "string" || !/^[0-9a-f]{128}$/.test(w.signature ?? "")
        || typeof w.authenticatorData !== "string" || typeof w.clientDataJSON !== "string") {
        return json({ error: "bad request" }, 400);
      }
      return json(await submitPay(machineId, b.wallet, b.fare, b.entry, Number(b.validUntil), w));
    }
    return json({ error: "unknown step" }, 400);
  } catch (e) {
    const m = String(e.message || e).match(/Error\(Contract, #(\d+)\)/);
    return json({ error: String(e.message || e).slice(0, 300), code: m ? Number(m[1]) : null }, 500);
  }
}
