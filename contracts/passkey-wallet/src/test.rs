#![cfg(test)]
extern crate std;

use super::*;
use p256::ecdsa::{signature::Signer, Signature as P256Signature, SigningKey};
use soroban_sdk::{Address, Bytes, BytesN, Env, IntoVal, Vec};
use std::format;

struct Setup {
    env: Env,
    wallet: Address,
    key: SigningKey,
}

fn setup() -> Setup {
    let env = Env::default();
    let key = SigningKey::from_bytes(&[7u8; 32].into()).unwrap();
    let point = key.verifying_key().to_encoded_point(false);
    let public_key = BytesN::<65>::from_array(&env, point.as_bytes().try_into().unwrap());
    let wallet = env.register(PasskeyWallet, (public_key,));
    Setup { env, wallet, key }
}

/// What a browser would produce for this payload: authenticator data, client data JSON, signature.
fn sign(s: &Setup, payload: &[u8; 32], challenge: &str, flags: u8) -> Signature {
    let env = &s.env;
    let mut auth_data = [0u8; 37];
    auth_data[32] = flags;
    let json = format!(
        r#"{{"type":"webauthn.get","challenge":"{challenge}","origin":"https://elevasset.vercel.app","crossOrigin":false}}"#
    );
    let _ = payload;
    let cdj = Bytes::from_slice(env, json.as_bytes());
    let mut signed = std::vec::Vec::from(auth_data);
    signed.extend_from_slice(&env.crypto().sha256(&cdj).to_array());
    let sig: P256Signature = s.key.sign(&signed);
    let sig = sig.normalize_s().unwrap_or(sig);
    Signature {
        authenticator_data: Bytes::from_slice(env, &auth_data),
        client_data_json: cdj,
        signature: BytesN::from_array(env, &sig.to_bytes().into()),
    }
}

fn b64(payload: &[u8; 32]) -> std::string::String {
    std::string::String::from_utf8(base64url(payload).to_vec()).unwrap()
}

fn check(
    s: &Setup,
    payload: &[u8; 32],
    sig: Signature,
) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
    s.env.try_invoke_contract_check_auth::<Error>(
        &s.wallet,
        &BytesN::from_array(&s.env, payload),
        sig.into_val(&s.env),
        &Vec::new(&s.env),
    )
}

#[test]
fn base64url_is_standard() {
    // 32 zero bytes, and a known vector computed with Node's Buffer.toString("base64url").
    assert_eq!(
        b64(&[0u8; 32]),
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    );
    let mut v = [0u8; 32];
    for (i, b) in v.iter_mut().enumerate() {
        *b = (i as u8) * 8 + 3;
    }
    assert_eq!(b64(&v), "AwsTGyMrMztDS1NbY2tze4OLk5ujq7O7w8vT2-Pr8_s");
}

#[test]
fn a_valid_passkey_signature_is_accepted() {
    let s = setup();
    let payload = [42u8; 32];
    let sig = sign(&s, &payload, &b64(&payload), 0x05);
    assert_eq!(check(&s, &payload, sig), Ok(()));
}

#[test]
fn a_signature_for_another_transaction_is_refused() {
    let s = setup();
    let payload = [42u8; 32];
    let other = [43u8; 32];
    let sig = sign(&s, &other, &b64(&other), 0x05);
    assert_eq!(check(&s, &payload, sig), Err(Ok(Error::WrongChallenge)));
}

#[test]
fn a_longer_challenge_is_refused() {
    let s = setup();
    let payload = [42u8; 32];
    let sig = sign(&s, &payload, &format!("{}A", b64(&payload)), 0x05);
    assert_eq!(check(&s, &payload, sig), Err(Ok(Error::WrongChallenge)));
}

#[test]
fn no_user_presence_is_refused() {
    let s = setup();
    let payload = [42u8; 32];
    let sig = sign(&s, &payload, &b64(&payload), 0x04);
    assert_eq!(check(&s, &payload, sig), Err(Ok(Error::UserNotPresent)));
}

#[test]
fn another_passkey_is_refused() {
    let s = setup();
    let payload = [42u8; 32];
    let mut sig = sign(&s, &payload, &b64(&payload), 0x05);
    let thief = SigningKey::from_bytes(&[9u8; 32].into()).unwrap();
    let mut signed = std::vec::Vec::from([0u8; 37]);
    signed[32] = 0x05;
    signed.extend_from_slice(&s.env.crypto().sha256(&sig.client_data_json).to_array());
    let forged: P256Signature = thief.sign(&signed);
    let forged = forged.normalize_s().unwrap_or(forged);
    sig.signature = BytesN::from_array(&s.env, &forged.to_bytes().into());
    assert!(check(&s, &payload, sig).is_err());
}

#[test]
fn changed_authenticator_data_is_refused() {
    let s = setup();
    let payload = [42u8; 32];
    let mut sig = sign(&s, &payload, &b64(&payload), 0x05);
    sig.authenticator_data.set(0, 1);
    assert!(check(&s, &payload, sig).is_err());
}

#[test]
fn the_public_key_is_kept() {
    let s = setup();
    let client = PasskeyWalletClient::new(&s.env, &s.wallet);
    let point = s.key.verifying_key().to_encoded_point(false);
    assert_eq!(client.public_key().to_array().as_slice(), point.as_bytes());
}
