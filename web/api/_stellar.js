// Server side of passkey payments. The fee account (FEE_SECRET, testnet only) pays the network fees,
// creates each passkey wallet and gives it a little test USDC. It never signs for a rider:
// only the rider's passkey can approve a payment from their wallet. It is also the demo fleet operator:
// it co-signs each fare paid through the site, so the contract counts it in the machine's revenue history.
import {
  Address, Keypair, Operation, StrKey, TransactionBuilder, authorizeEntry, buildAuthorizationEntryPreimage, hash,
  inspectAuthEntry, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { CONTRACT_ID, MAX_ATTESTED_FARE, PASSPHRASE, RPC_URL, USDC_SAC, WALLET_WASM_HASH, WELCOME_USDC } from "../src/config.js";

export const server = new rpc.Server(RPC_URL);
const networkId = hash(Buffer.from(PASSPHRASE));

function feeAccount() {
  if (!process.env.FEE_SECRET) throw new Error("FEE_SECRET is not set on the server");
  return Keypair.fromSecret(process.env.FEE_SECRET);
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// ---------- one transaction paid by the fee account ----------
async function run(op) {
  const fees = feeAccount();
  const account = await server.getAccount(fees.publicKey());
  let tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(op).setTimeout(60).build();
  tx = await server.prepareTransaction(tx); // simulates, keeps the auth we give, adds the resource fee
  tx.sign(fees);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("transaction refused by the network");
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`transaction ${res.status}`);
  return { hash: sent.hash, value: res.returnValue ? scValToNative(res.returnValue) : null };
}

// ---------- passkey wallets ----------
// The wallet address only depends on the fee account and the passkey's id, so it can always be found again.
export function walletFor(credentialId) {
  const salt = hash(Buffer.from(credentialId, "base64url"));
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId,
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(feeAccount().publicKey()).toScAddress(),
      salt,
    })),
  }));
  return { salt, address: StrKey.encodeContract(hash(preimage.toXDR())) };
}

async function exists(contractId) {
  try {
    await server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
    return true;
  } catch {
    return false;
  }
}

export async function createWallet(credentialId, publicKeyHex) {
  const publicKey = Buffer.from(publicKeyHex, "hex");
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error("bad public key");
  const { salt, address } = walletFor(credentialId);
  if (await exists(address)) return { address, created: false };
  const fees = feeAccount();
  const deployed = await run(Operation.createCustomContract({
    address: Address.fromString(fees.publicKey()),
    wasmHash: Buffer.from(WALLET_WASM_HASH, "hex"),
    salt,
    constructorArgs: [xdr.ScVal.scvBytes(publicKey)],
  }));
  if (deployed.value !== address) throw new Error(`wallet deployed at ${deployed.value}, expected ${address}`);
  // The welcome USDC is a bonus: if the fee account has run out, the wallet still exists.
  const gift = await run(Operation.invokeContractFunction({
    contract: USDC_SAC,
    function: "transfer",
    args: [new Address(fees.publicKey()).toScVal(), new Address(address).toScVal(), nativeToScVal(WELCOME_USDC, { type: "i128" })],
  })).catch(() => null);
  return { address, created: true, gift: !!gift, txs: [deployed.hash, gift?.hash].filter(Boolean) };
}

// ---------- paying a ride ----------
const payRide = (machineId, wallet, fare, auth = []) => Operation.invokeContractFunction({
  contract: CONTRACT_ID,
  function: "pay_ride",
  args: [nativeToScVal(machineId, { type: "u32" }), new Address(wallet).toScVal(), nativeToScVal(BigInt(fare), { type: "i128" })],
  auth,
});


// The operator's part of a passkey payment: simulated with the fee account as source, the contract asks
// the operator (= that source) to approve, and the simulation returns it as a source-account entry.
async function operatorAsSource(machineId, wallet, fare) {
  const fees = feeAccount();
  const account = await server.getAccount(fees.publicKey());
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(payRide(machineId, wallet, fare)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation failed");
  const entry = (sim.result.auth || []).find((e) => inspectAuthEntry(e).credentialType === "sourceAccount");
  if (!entry) throw new Error("this machine is not operated by the ElevAsset demo fleet");
  return entry;
}

// ---------- the demo fleet operator co-signs a fare paid with Varial ----------
// A real operator signs only the rides its vehicles recorded. The demo operator signs any fare paid through
// the site, within limits: one plain pay_ride call on our contract, nothing nested, never paid by itself.
export async function attestRide(entryXdr) {
  const operator = feeAccount();
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
  const info = inspectAuthEntry(entry);
  const fn = info.invocation.function.contractFn;
  if (info.address !== operator.publicKey() || !fn
    || Address.fromScAddress(fn.contractAddress).toString() !== CONTRACT_ID || fn.functionName.toString() !== "pay_ride") {
    throw new Error("the operator only co-signs ride payments on the ElevAsset contract");
  }
  if (info.invocation.subInvocations.length) throw new Error("the operator does not approve anything inside a ride");
  const [, rider, fare] = fn.args.map((a) => scValToNative(a));
  if (rider === operator.publicKey()) throw new Error("the operator never pays a ride");
  if (!(BigInt(fare) > 0n && BigInt(fare) <= MAX_ATTESTED_FARE)) throw new Error("the demo operator vouches for fares up to 1 USDC");
  const validUntil = (await server.getLatestLedger()).sequence + 60; // about 5 minutes
  const signed = await authorizeEntry(entry, operator, validUntil, PASSPHRASE);
  return { entry: signed.toXDR("base64") };
}

// Step 1: what the passkey must sign. The SDK builds the payload for every credential format
// (including the address-bound V2 one), so the WebAuthn challenge always matches what __check_auth receives.
export async function preparePay(machineId, wallet, fare) {
  const fees = feeAccount();
  const account = await server.getAccount(fees.publicKey());
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(payRide(machineId, wallet, fare)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation failed");
  const entry = (sim.result.auth || []).find((e) => inspectAuthEntry(e).address === wallet);
  if (!entry) throw new Error("the contract did not ask this wallet to approve");
  const validUntil = sim.latestLedger + 60; // about 5 minutes to approve
  const payload = hash(buildAuthorizationEntryPreimage(entry, validUntil, PASSPHRASE).toXDR());
  return { entry: entry.toXDR("base64"), validUntil, challenge: Buffer.from(payload).toString("base64url") };
}

// Step 2: put the passkey's signature in the authorization and send the payment.
export async function submitPay(machineId, wallet, fare, entryXdr, validUntil, webauthn) {
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
  // The fee account only pays for this exact call: pay_ride on our contract, from this wallet.
  const fn = inspectAuthEntry(entry).invocation.function.contractFn;
  if (inspectAuthEntry(entry).address !== wallet || Address.fromScAddress(fn.contractAddress).toString() !== CONTRACT_ID
    || fn.functionName.toString() !== "pay_ride") {
    throw new Error("this authorization is not a ride payment from this wallet");
  }
  // Same fields as the contract's Signature struct (a map with symbol keys, in alphabetical order).
  const signatureScVal = nativeToScVal({
    authenticator_data: Buffer.from(webauthn.authenticatorData, "base64url"),
    client_data_json: Buffer.from(webauthn.clientDataJSON, "base64url"),
    signature: Buffer.from(webauthn.signature, "hex"),
  }, { type: { authenticator_data: ["symbol", null], client_data_json: ["symbol", null], signature: ["symbol", null] } });
  const signed = await authorizeEntry(entry, async () => ({ signatureScVal }), validUntil, PASSPHRASE, wallet);
  // The fee account is also the demo fleet operator, and the source of this transaction: its co-signature
  // of the fare is the transaction's own signature. It only has to be listed next to the rider's.
  const { hash: txHash, value } = await run(payRide(machineId, wallet, fare, [signed, await operatorAsSource(machineId, wallet, fare)]));
  return { hash: txHash, toReserve: String(value.to_reserve ?? 0), toLender: String(value.to_lender), toOwner: String(value.to_owner ?? value.to_borrower) };
}