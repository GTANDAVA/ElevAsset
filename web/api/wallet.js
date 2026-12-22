// POST /api/wallet { credentialId, publicKey } -> { address }
// Creates the passkey's wallet on testnet (once) and gives it some test USDC.
import { createWallet, json } from "./_stellar.js";

export async function POST(request) {
  try {
    const { credentialId, publicKey } = await request.json();
    if (!/^[A-Za-z0-9_-]{16,400}$/.test(credentialId ?? "") || !/^[0-9a-f]{130}$/.test(publicKey ?? "")) {
      return json({ error: "bad request" }, 400);
    }
    return json(await createWallet(credentialId, publicKey));
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, 500);
  }
}
