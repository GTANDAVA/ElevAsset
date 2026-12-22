// Everything that points at the chain, in one place. Used by the page and by the server (web/api).
// To move to another loan contract (v2), change CONTRACT_ID: it must keep pay_ride(machine_id, rider, fare).
export const CONTRACT_ID = "CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC";
export const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = "Test SDF Network ; September 2015";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

// Passkey wallets (contracts/passkey-wallet), uploaded once to testnet.
export const WALLET_WASM_HASH = "9832738a38f1b56035687906f35a4175d878e72d27505d5bf8c0d4a0152aa1b5";
// Test USDC given to each new passkey wallet so a visitor can pay a ride (7 decimals).
export const WELCOME_USDC = 10_000_000n; // 1 USDC
