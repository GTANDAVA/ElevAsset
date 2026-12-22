//! A wallet that is unlocked by a passkey (Face ID, fingerprint, phone PIN).
//!
//! The rider never needs a wallet extension or XLM: the wallet is a contract
//! account, and every call it makes (for example `pay_ride`) must carry a
//! WebAuthn signature from the passkey whose public key was set at creation.
//!
//! How a signature is checked (WebAuthn, ES256):
//! 1. `client_data_json` must contain the transaction's payload as its
//!    `challenge`, so a signature cannot be reused for another transaction.
//! 2. The authenticator must report that the user was present.
//! 3. The P-256 signature must cover `authenticator_data || sha256(client_data_json)`.
//!
//! The public key cannot be changed and there is no admin.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Bytes, BytesN, Env, Vec,
};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    PublicKey,
}

/// What the web page sends for each signature. Field names match the WebAuthn response.
#[contracttype]
#[derive(Clone)]
pub struct Signature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    /// r || s, 32 bytes each, with a low s.
    pub signature: BytesN<64>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The signed data is not about this transaction.
    WrongChallenge = 1,
    /// The authenticator did not confirm that a person was there.
    UserNotPresent = 2,
    /// The WebAuthn data is malformed or too large.
    BadData = 3,
}

/// Longest client data we accept (real ones are about 150 to 250 bytes).
const MAX_CLIENT_DATA: usize = 1024;
/// `"challenge":"` then the payload in base64url without padding (43 characters).
const KEY: &[u8] = b"\"challenge\":\"";
const CHALLENGE_LEN: usize = 43;

#[contract]
pub struct PasskeyWallet;

#[contractimpl]
impl PasskeyWallet {
    /// `public_key`: the passkey's P-256 key, uncompressed (0x04 || x || y).
    pub fn __constructor(env: Env, public_key: BytesN<65>) {
        env.storage()
            .instance()
            .set(&DataKey::PublicKey, &public_key);
    }

    pub fn public_key(env: Env) -> BytesN<65> {
        env.storage()
            .instance()
            .get(&DataKey::PublicKey)
            .expect("set at creation")
    }
}

#[contractimpl]
impl CustomAccountInterface for PasskeyWallet {
    type Signature = Signature;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        // 1. The challenge is this transaction.
        let expected = base64url(&signature_payload.to_array());
        let cdj = &signature.client_data_json;
        let len = cdj.len() as usize;
        if len > MAX_CLIENT_DATA {
            return Err(Error::BadData);
        }
        let mut buf = [0u8; MAX_CLIENT_DATA];
        cdj.copy_into_slice(&mut buf[..len]);
        let challenge = find_challenge(&buf[..len]).ok_or(Error::WrongChallenge)?;
        if challenge != expected {
            return Err(Error::WrongChallenge);
        }

        // 2. User present (bit 0 of the flags, right after the 32-byte RP id hash).
        let flags = signature.authenticator_data.get(32).ok_or(Error::BadData)?;
        if flags & 0x01 == 0 {
            return Err(Error::UserNotPresent);
        }

        // 3. The passkey signed authenticator_data || sha256(client_data_json).
        let mut signed = signature.authenticator_data.clone();
        signed.append(&Bytes::from_array(
            &env,
            &env.crypto().sha256(cdj).to_array(),
        ));
        let digest = env.crypto().sha256(&signed);
        let key = Self::public_key(env.clone());
        env.crypto()
            .secp256r1_verify(&key, &digest, &signature.signature);
        // Checking a signature writes nothing (writes here would make every payment pay storage rent).
        Ok(())
    }
}

/// The 43 characters after `"challenge":"`, if any.
fn find_challenge(json: &[u8]) -> Option<[u8; CHALLENGE_LEN]> {
    let start = json.windows(KEY.len()).position(|w| w == KEY)? + KEY.len();
    let value = json.get(start..start + CHALLENGE_LEN + 1)?;
    // The value must end right there: exactly 43 characters, then the closing quote.
    if value[CHALLENGE_LEN] != b'"' {
        return None;
    }
    let mut out = [0u8; CHALLENGE_LEN];
    out.copy_from_slice(&value[..CHALLENGE_LEN]);
    Some(out)
}

/// base64url without padding of 32 bytes (always 43 characters).
fn base64url(data: &[u8; 32]) -> [u8; CHALLENGE_LEN] {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = [0u8; CHALLENGE_LEN];
    let mut o = 0;
    let mut i = 0;
    while i + 3 <= 32 {
        let n = (data[i] as u32) << 16 | (data[i + 1] as u32) << 8 | data[i + 2] as u32;
        out[o] = ABC[(n >> 18) as usize & 63];
        out[o + 1] = ABC[(n >> 12) as usize & 63];
        out[o + 2] = ABC[(n >> 6) as usize & 63];
        out[o + 3] = ABC[n as usize & 63];
        o += 4;
        i += 3;
    }
    // 2 bytes left (32 = 10 * 3 + 2) give 3 characters.
    let n = (data[30] as u32) << 16 | (data[31] as u32) << 8;
    out[o] = ABC[(n >> 18) as usize & 63];
    out[o + 1] = ABC[(n >> 12) as usize & 63];
    out[o + 2] = ABC[(n >> 6) as usize & 63];
    out
}

mod test;
