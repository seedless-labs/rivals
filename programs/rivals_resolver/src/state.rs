//! Byte layouts. Fixed offsets, little endian, no serializer.

pub const CONFIG_SEED: &[u8] = b"config";
pub const RESOLVER_SEED: &[u8] = b"resolver";
pub const CLAIM_SEED: &[u8] = b"claim";

/// Config, PDA ["config"].
/// 0 bump · 1 resolver_bump · 8..40 backstop (Squads vault) · 40..48 bond lamports · 48..56 window secs
pub const CONFIG_LEN: usize = 56;

/// Claim, PDA ["claim", bet_vault].
/// 0 status · 1 side · 2 bump · 3 decided_by · 8..40 bet_vault · 40..72 market · 72..104 poster
/// 104..136 challenger · 136..168 data_hash (sha256 of the FPL evidence) · 168..176 bond
/// 176..184 deadline (unix) · 184..192 proposed_at (unix)
pub const CLAIM_LEN: usize = 192;

pub const PENDING: u8 = 1;
pub const DISPUTED: u8 = 2;
pub const FINALIZED: u8 = 3;

pub const BY_WINDOW: u8 = 0;
pub const BY_BACKSTOP: u8 = 1;

#[inline(always)]
pub fn rd_u64(d: &[u8], o: usize) -> u64 { u64::from_le_bytes(d[o..o + 8].try_into().unwrap()) }
#[inline(always)]
pub fn rd_i64(d: &[u8], o: usize) -> i64 { i64::from_le_bytes(d[o..o + 8].try_into().unwrap()) }
#[inline(always)]
pub fn rd_key(d: &[u8], o: usize) -> &[u8; 32] { d[o..o + 32].try_into().unwrap() }
