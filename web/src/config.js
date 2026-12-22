// Everything that points at the chain, in one place. Used by the page and by the server (web/api).
// machine_credit (v2): register a machine, pay it, borrow against it. See deployments/testnet-v2.md.
export const CONTRACT_ID = "CBRBMYUVGRGTKKU5PM4XNK4HNKMS3TFWSCTYZJT6UKA7QHODSCLSHVTC";
// The first contract (v1, one loan per machine), kept for its testnet history.
export const V1_CONTRACT_ID = "CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC";
export const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = "Test SDF Network ; September 2015";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

// Passkey wallets (contracts/passkey-wallet), uploaded once to testnet.
export const WALLET_WASM_HASH = "9832738a38f1b56035687906f35a4175d878e72d27505d5bf8c0d4a0152aa1b5";
// Test USDC given to each new passkey wallet so a visitor can pay a ride (7 decimals).
export const WELCOME_USDC = 10_000_000n; // 1 USDC
