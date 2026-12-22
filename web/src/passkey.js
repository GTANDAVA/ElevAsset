// Passkeys in the browser (WebAuthn). The phone keeps the private key; we only ever see the public key and signatures.
const KEY = "passkey-wallet"; // { id, publicKey, address } of this device's passkey wallet

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export const passkeySupported = () => !!window.PublicKeyCredential;
export const savedWallet = () => JSON.parse(localStorage.getItem(KEY) || "null");

async function api(path, body) {
  const r = await fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({ error: `server error ${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(data.error || `server error ${r.status}`), { code: data.code });
  return data;
}

// A new passkey, then its wallet on testnet (with some test USDC).
export async function createWallet() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "ElevAsset" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `ElevAsset rider ${new Date().toLocaleDateString()}`, displayName: "ElevAsset rider" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], // ES256 (P-256), what the wallet contract checks
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    },
  });
  const spki = new Uint8Array(cred.response.getPublicKey()); // the last 65 bytes are the raw key 04 || x || y
  const saved = { id: b64u(cred.rawId), publicKey: hex(spki.slice(-65)) };
  const { address } = await api("wallet", { credentialId: saved.id, publicKey: saved.publicKey });
  localStorage.setItem(KEY, JSON.stringify({ ...saved, address }));
  return { ...saved, address };
}

// Pay a ride: the server prepares it, the passkey approves it, the server sends it and pays the fee.
export async function payWithPasskey(machineId, fare) {
  const w = savedWallet();
  const base = { machineId, wallet: w.address, fare: String(fare) };
  const { entry, validUntil, challenge } = await api("pay", { step: "prepare", ...base });
  const a = await navigator.credentials.get({
    publicKey: { challenge: fromB64u(challenge), allowCredentials: [{ type: "public-key", id: fromB64u(w.id) }], userVerification: "required" },
  });
  const webauthn = {
    authenticatorData: b64u(a.response.authenticatorData),
    clientDataJSON: b64u(a.response.clientDataJSON),
    signature: hex(derToRaw(new Uint8Array(a.response.signature))),
  };
  return api("pay", { step: "submit", ...base, entry, validUntil, webauthn });
}

// WebAuthn gives an ASN.1 DER signature; the contract wants r || s (32 bytes each) with a low s.
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
function derToRaw(der) {
  let i = 2;
  const read = () => { const len = der[i + 1]; const v = der.slice(i + 2, i + 2 + len); i += 2 + len; return v; };
  const r = read(), s = read();
  let sn = BigInt(`0x${hex(s)}`);
  if (sn > N / 2n) sn = N - sn;
  const to32 = (v) => { const out = new Uint8Array(32); const t = v.slice(Math.max(0, v.length - 32)); out.set(t, 32 - t.length); return out; };
  const sBytes = Uint8Array.from(sn.toString(16).padStart(64, "0").match(/../g), (h) => parseInt(h, 16));
  const raw = new Uint8Array(64);
  raw.set(to32(r), 0);
  raw.set(sBytes, 32);
  return raw;
}
