//! KingsAuth key splitting.
//!
//! A wallet key never exists whole. It is created as three shares (device,
//! app, backup) and any two of them sign together. This crate defines the
//! contract the engine and the wallet service code against; the protocols
//! behind it are DKLs23 for ECDSA chains and FROST for Solana.
//!
//! Phase 0 status: the contract is fixed here and checked by tests. The
//! protocol libraries are wired in once they can be downloaded and pinned.

use std::fmt;

/// Which signature scheme a chain needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Curve {
    /// ECDSA over secp256k1: the Espees network, EVM chains, Tron. Protocol: DKLs23.
    Secp256k1,
    /// EdDSA over ed25519: Solana. Protocol: FROST.
    Ed25519,
}

/// The three holders of a share.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Party {
    /// On the user's device, unlocked by their passkey.
    Device = 1,
    /// Held by the developer's server through the engine.
    App = 2,
    /// Encrypted with a passkey-derived key (WebAuthn PRF) or a backup file.
    Backup = 3,
}

/// Two parties are needed for any signature. Valid pairs are any two distinct parties.
pub fn is_signing_pair(a: Party, b: Party) -> bool {
    a != b
}

/// One party's share, always encrypted at rest. The plaintext lives only in
/// memory during a protocol round and is zeroed afterwards.
pub struct EncryptedShare {
    pub party: Party,
    pub curve: Curve,
    pub public_key: Vec<u8>,
    pub ciphertext: Vec<u8>,
}

impl fmt::Debug for EncryptedShare {
    // Never print share material, even encrypted.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EncryptedShare")
            .field("party", &self.party)
            .field("curve", &self.curve)
            .field("ciphertext", &format_args!("<{} bytes>", self.ciphertext.len()))
            .finish()
    }
}

/// A protocol message from one party to another. Messages travel through the
/// app's server; they reveal nothing about the key on their own.
#[derive(Clone, Debug)]
pub struct Message {
    pub from: Party,
    pub to: Party,
    pub round: u8,
    pub payload: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    SameParty,
    WrongCurve,
    BadMessage,
    /// The share does not belong to this wallet's public key.
    ShareMismatch,
    /// The protocol library is not linked in this build.
    NotAvailable,
}

/// Distributed key generation: each party runs one session; no party ever
/// sees the whole key.
pub trait KeyGen {
    fn start(curve: Curve, me: Party) -> Result<(Self, Vec<Message>), Error>
    where
        Self: Sized;
    fn receive(&mut self, msg: Message) -> Result<Vec<Message>, Error>;
    /// Finishes once every round is done; returns this party's share.
    fn finish(self) -> Result<EncryptedShare, Error>;
}

/// Threshold signing by two parties over a 32-byte digest.
pub trait Sign {
    fn start(share: &EncryptedShare, peer: Party, digest: [u8; 32]) -> Result<(Self, Vec<Message>), Error>
    where
        Self: Sized;
    fn receive(&mut self, msg: Message) -> Result<Vec<Message>, Error>;
    /// The finished signature, in the chain's own encoding.
    fn finish(self) -> Result<Vec<u8>, Error>;
}

/// Refresh: the same two parties replace all three shares without changing
/// the public key or address. Used after a device is lost or on a schedule.
pub trait Refresh {
    fn start(share: &EncryptedShare, peer: Party) -> Result<(Self, Vec<Message>), Error>
    where
        Self: Sized;
    fn receive(&mut self, msg: Message) -> Result<Vec<Message>, Error>;
    fn finish(self) -> Result<EncryptedShare, Error>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_two_distinct_parties_can_sign() {
        use Party::*;
        for (a, b) in [(Device, App), (Device, Backup), (App, Backup)] {
            assert!(is_signing_pair(a, b));
        }
        assert!(!is_signing_pair(App, App));
    }

    #[test]
    fn share_debug_hides_material() {
        let s = EncryptedShare { party: Party::App, curve: Curve::Secp256k1, public_key: vec![2; 33], ciphertext: vec![7; 64] };
        let shown = format!("{s:?}");
        assert!(shown.contains("<64 bytes>"));
        assert!(!shown.contains("7, 7"));
    }
}
