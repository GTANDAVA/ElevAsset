// POST /api/attest   { entry }  -> { entry }
// entry: the operator's authorization entry (base64 XDR) from simulating pay_ride. The demo fleet operator
// checks it is a plain ride payment on the ElevAsset contract and returns it signed.
import { attestRide, json } from "./_stellar.js";

export async function POST(request) {
  try {
    const b = await request.json();
    if (typeof b.entry !== "string" || b.entry.length > 4000) return json({ error: "bad request" }, 400);
    return json(await attestRide(b.entry));
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, 400);
  }
}
