//! rivals_resolver: an optimistic resolver for pm-AMM bet vaults.
//!
//! Anyone proposes the result with a bond and the sha256 of the evidence. If nobody disputes
//! before the window ends, anyone finalizes: this program CPIs pm-AMM `resolve_bet_vault`,
//! signing as the resolver PDA. A dispute (matching bond) freezes the claim and hands the call
//! to the backstop, a Squads vault, which decides; the side that was right takes both bonds.


pub mod state;

use pinocchio::{
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{clock::Clock, Sysvar},
    AccountView, Address, ProgramResult,
};
use pinocchio_system::instructions::{CreateAccount, Transfer};
use state::*;

#[cfg(target_os = "solana")]
pinocchio::entrypoint!(process);

/// pm-AMM program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
pub const PM_AMM: Address = Address::new_from_array([
    230, 11, 216, 166, 97, 199, 123, 207, 167, 171, 211, 156, 233, 61, 237, 53, 57, 36, 9, 216,
    222, 103, 112, 255, 94, 34, 20, 176, 230, 154, 132, 194,
]);
/// BPFLoaderUpgradeab1e11111111111111111111111
pub const LOADER: Address = Address::new_from_array([
    2, 168, 246, 145, 78, 136, 161, 176, 226, 16, 21, 62, 247, 99, 174, 43, 0, 194, 185, 61, 22,
    193, 36, 210, 192, 83, 122, 16, 4, 128, 0, 0,
]);
/// sha256("global:resolve_bet_vault")[..8], from the pm-AMM IDL
pub const RESOLVE_DISC: [u8; 8] = [87, 30, 92, 24, 68, 181, 99, 230];
/// sha256("account:BetVault")[..8]
pub const BET_VAULT_DISC: [u8; 8] = [103, 78, 21, 234, 18, 250, 230, 209];
/// BetVault: 8 disc · 8..40 authority · 40..72 resolver
const BV_RESOLVER: usize = 40;

#[repr(u32)]
pub enum Err {
    BadInstruction = 6000,
    BadConfig,
    NotUpgradeAuthority,
    BadPda,
    NotPmAmmVault,
    WrongResolver,
    BadSide,
    NotPending,
    WindowClosed,
    WindowOpen,
    NotDisputed,
    NotBackstop,
    WrongPayee,
    ZeroWindow,
}
impl From<Err> for ProgramError {
    fn from(e: Err) -> Self { ProgramError::Custom(e as u32) }
}

pub fn process(program_id: &Address, accounts: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(Err::BadInstruction)?;
    match tag {
        0 => init_config(program_id, accounts, rest),
        1 => propose(program_id, accounts, rest),
        2 => dispute(program_id, accounts),
        3 => finalize(program_id, accounts),
        4 => decide(program_id, accounts, rest),
        _ => Err(Err::BadInstruction.into()),
    }
}

fn now() -> Result<i64, ProgramError> { Ok(Clock::get()?.unix_timestamp) }

fn signer(a: &AccountView) -> ProgramResult {
    if a.is_signer() { Ok(()) } else { Err(ProgramError::MissingRequiredSignature) }
}

fn check_pda(a: &AccountView, seeds: &[&[u8]], bump: u8, program_id: &Address) -> ProgramResult {
    let mut all: [&[u8]; 3] = [&[]; 3];
    let n = seeds.len();
    all[..n].copy_from_slice(seeds);
    let b = [bump];
    all[n] = &b;
    let key = match n {
        1 => Address::derive_address(&[all[0], all[1]], None, program_id),
        2 => Address::derive_address(&[all[0], all[1], all[2]], None, program_id),
        _ => return Err(Err::BadPda.into()),
    };
    if a.address() == &key { Ok(()) } else { Err(Err::BadPda.into()) }
}

fn load_config(program_id: &Address, cfg: &AccountView) -> Result<([u8; 32], u64, i64, u8), ProgramError> {
    if !cfg.owned_by(program_id) || cfg.data_len() != CONFIG_LEN {
        return Err(Err::BadConfig.into());
    }
    let d = cfg.try_borrow()?;
    check_pda(cfg, &[CONFIG_SEED], d[0], program_id)?;
    Ok((*rd_key(&d, 8), rd_u64(&d, 40), rd_i64(&d, 48), d[1]))
}

/// Move lamports out of an account this program owns.
fn pay(from: &mut AccountView, to: &mut AccountView, lamports: u64) -> ProgramResult {
    if lamports == 0 { return Ok(()); }
    let f = from.lamports().checked_sub(lamports).ok_or(ProgramError::InsufficientFunds)?;
    let t = to.lamports().checked_add(lamports).ok_or(ProgramError::ArithmeticOverflow)?;
    from.set_lamports(f);
    to.set_lamports(t);
    Ok(())
}

/// 0 init_config(backstop [32], bond u64, window i64)
/// accounts: [authority (signer, w), config (w), program, program_data, system]
/// Rent-exempt minimum from the full Rent sysvar (lamports_per_byte_year u64, exemption_threshold f64).
/// pinocchio 0.12's Rent assumes SIMD-0194 (threshold folded into one field); mainnet still runs
/// 3480 x 2.0, so its helper would under-fund new accounts by half. Same formula as solana-rent.
fn rent_exempt(len: usize) -> Result<u64, ProgramError> {
    let mut b = [0u8; 16];
    pinocchio::sysvars::get_sysvar(&mut b, &pinocchio::sysvars::rent::RENT_ID, 0)?;
    let per_year = u64::from_le_bytes(b[0..8].try_into().unwrap());
    let threshold = f64::from_le_bytes(b[8..16].try_into().unwrap());
    let base = (128 + len as u64).checked_mul(per_year).ok_or(ProgramError::ArithmeticOverflow)?;
    Ok(if threshold == 2.0 { base.checked_mul(2).ok_or(ProgramError::ArithmeticOverflow)? } else { (base as f64 * threshold) as u64 })
}

/// Only the program's upgrade authority can run it, once.
fn init_config(program_id: &Address, accounts: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [auth, cfg, prog, pdata, _system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(auth)?;
    if d.len() != 48 { return Err(Err::BadInstruction.into()); }
    // upgrade authority gate: program -> programdata -> authority
    if prog.address() != program_id { return Err(Err::NotUpgradeAuthority.into()); }
    let (pd_key, _) = Address::find_program_address(&[program_id.as_ref()], &LOADER);
    if pdata.address() != &pd_key || !pdata.owned_by(&LOADER) { return Err(Err::NotUpgradeAuthority.into()); }
    {
        let pd = pdata.try_borrow()?;
        if pd.len() < 45 || pd[12] != 1 || &pd[13..45] != auth.address().as_ref() {
            return Err(Err::NotUpgradeAuthority.into());
        }
    }
    let window = i64::from_le_bytes(d[40..48].try_into().unwrap());
    if window <= 0 { return Err(Err::ZeroWindow.into()); }

    let (cfg_key, bump) = Address::find_program_address(&[CONFIG_SEED], program_id);
    if cfg.address() != &cfg_key { return Err(Err::BadPda.into()); }
    let (_, rbump) = Address::find_program_address(&[RESOLVER_SEED], program_id);

    let bump_b = [bump];
    let seeds = [Seed::from(CONFIG_SEED), Seed::from(&bump_b)];
    CreateAccount {
        from: auth,
        to: cfg,
        lamports: rent_exempt(CONFIG_LEN)?,
        space: CONFIG_LEN as u64,
        owner: program_id,
    }
    .invoke_signed(&[Signer::from(&seeds[..])])?;

    let mut c = cfg.try_borrow_mut()?;
    c[0] = bump;
    c[1] = rbump;
    c[8..56].copy_from_slice(d);
    Ok(())
}

/// 1 propose(side u8, data_hash [32])
/// accounts: [poster (signer, w), config, claim (w), bet_vault, market, system]
fn propose(program_id: &Address, accounts: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [poster, cfg, claim, vault, market, _system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(poster)?;
    if d.len() != 33 || d[0] > 1 { return Err(Err::BadSide.into()); }
    let (_, bond, window, rbump) = load_config(program_id, cfg)?;

    // the bet vault must be a pm-AMM BetVault whose resolver is our PDA
    if !vault.owned_by(&PM_AMM) { return Err(Err::NotPmAmmVault.into()); }
    {
        let v = vault.try_borrow()?;
        if v.len() < BV_RESOLVER + 32 || v[..8] != BET_VAULT_DISC { return Err(Err::NotPmAmmVault.into()); }
        let resolver = Address::derive_address(&[RESOLVER_SEED, &[rbump]], None, program_id);
        if &v[BV_RESOLVER..BV_RESOLVER + 32] != resolver.as_ref() { return Err(Err::WrongResolver.into()); }
    }

    let (claim_key, bump) = Address::find_program_address(&[CLAIM_SEED, vault.address().as_ref()], program_id);
    if claim.address() != &claim_key { return Err(Err::BadPda.into()); }
    // a claim exists once per bet vault; a second propose fails here (account in use)
    let bump_b = [bump];
    let seeds = [Seed::from(CLAIM_SEED), Seed::from(vault.address().as_ref()), Seed::from(&bump_b)];
    CreateAccount {
        from: poster,
        to: claim,
        lamports: rent_exempt(CLAIM_LEN)?.checked_add(bond).ok_or(ProgramError::ArithmeticOverflow)?,
        space: CLAIM_LEN as u64,
        owner: program_id,
    }
    .invoke_signed(&[Signer::from(&seeds[..])])?;

    let t = now()?;
    let mut c = claim.try_borrow_mut()?;
    c[0] = PENDING;
    c[1] = d[0];
    c[2] = bump;
    c[3] = BY_WINDOW;
    c[8..40].copy_from_slice(vault.address().as_ref());
    c[40..72].copy_from_slice(market.address().as_ref());
    c[72..104].copy_from_slice(poster.address().as_ref());
    c[136..168].copy_from_slice(&d[1..33]);
    c[168..176].copy_from_slice(&bond.to_le_bytes());
    c[176..184].copy_from_slice(&t.checked_add(window).ok_or(ProgramError::ArithmeticOverflow)?.to_le_bytes());
    c[184..192].copy_from_slice(&t.to_le_bytes());
    Ok(())
}

fn load_claim(program_id: &Address, claim: &AccountView) -> ProgramResult {
    if !claim.owned_by(program_id) || claim.data_len() != CLAIM_LEN { return Err(Err::BadPda.into()); }
    let c = claim.try_borrow()?;
    check_pda(claim, &[CLAIM_SEED, rd_key(&c, 8)], c[2], program_id)
}

/// 2 dispute()
/// accounts: [challenger (signer, w), config, claim (w), system]
/// Matching bond, only while the window is open.
fn dispute(program_id: &Address, accounts: &mut [AccountView]) -> ProgramResult {
    let [challenger, cfg, claim, _system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(challenger)?;
    load_config(program_id, cfg)?;
    load_claim(program_id, claim)?;
    let bond = {
        let c = claim.try_borrow()?;
        if c[0] != PENDING { return Err(Err::NotPending.into()); }
        if now()? >= rd_i64(&c, 176) { return Err(Err::WindowClosed.into()); }
        rd_u64(&c, 168)
    };
    Transfer { from: challenger, to: claim, lamports: bond }.invoke()?;
    let mut c = claim.try_borrow_mut()?;
    c[0] = DISPUTED;
    c[104..136].copy_from_slice(challenger.address().as_ref());
    Ok(())
}

/// CPI pm-AMM resolve_bet_vault(side), the resolver PDA signs.
fn resolve_cpi(resolver: &AccountView, vault: &AccountView, market: &AccountView, pm: &AccountView, side: u8, rbump: u8) -> ProgramResult {
    if pm.address() != &PM_AMM { return Err(Err::NotPmAmmVault.into()); }
    let data = [RESOLVE_DISC[0], RESOLVE_DISC[1], RESOLVE_DISC[2], RESOLVE_DISC[3], RESOLVE_DISC[4], RESOLVE_DISC[5], RESOLVE_DISC[6], RESOLVE_DISC[7], side];
    let metas = [
        InstructionAccount::readonly_signer(resolver.address()),
        InstructionAccount::readonly(vault.address()),
        InstructionAccount::writable(market.address()),
    ];
    let ix = InstructionView { program_id: &PM_AMM, data: &data, accounts: &metas };
    let b = [rbump];
    let seeds = [Seed::from(RESOLVER_SEED), Seed::from(&b)];
    invoke_signed(&ix, &[resolver, vault, market], &[Signer::from(&seeds[..])])
}

/// 3 finalize(), permissionless after the window, if undisputed.
/// accounts: [config, claim (w), resolver, bet_vault, market (w), pm_amm, poster (w)]
fn finalize(program_id: &Address, accounts: &mut [AccountView]) -> ProgramResult {
    let [cfg, claim, resolver, vault, market, pm, poster, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let (_, _, _, rbump) = load_config(program_id, cfg)?;
    load_claim(program_id, claim)?;
    let (side, bond) = {
        let c = claim.try_borrow()?;
        if c[0] != PENDING { return Err(Err::NotPending.into()); }
        if now()? < rd_i64(&c, 176) { return Err(Err::WindowOpen.into()); }
        if rd_key(&c, 8) != vault.address().as_array() || rd_key(&c, 40) != market.address().as_array() {
            return Err(Err::BadPda.into());
        }
        if rd_key(&c, 72) != poster.address().as_array() { return Err(Err::WrongPayee.into()); }
        (c[1], rd_u64(&c, 168))
    };
    check_pda(resolver, &[RESOLVER_SEED], rbump, program_id)?;
    resolve_cpi(resolver, vault, market, pm, side, rbump)?;
    claim.try_borrow_mut()?[0] = FINALIZED;
    pay(claim, poster, bond)
}

/// 4 decide(side u8), backstop only, after a dispute. Right side takes both bonds.
/// accounts: [backstop (signer), config, claim (w), resolver, bet_vault, market (w), pm_amm, poster (w), challenger (w)]
fn decide(program_id: &Address, accounts: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [backstop, cfg, claim, resolver, vault, market, pm, poster, challenger, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(backstop)?;
    if d.len() != 1 || d[0] > 1 { return Err(Err::BadSide.into()); }
    let (bkey, _, _, rbump) = load_config(program_id, cfg)?;
    if backstop.address().as_array() != &bkey { return Err(Err::NotBackstop.into()); }
    load_claim(program_id, claim)?;
    let (proposed, bond) = {
        let c = claim.try_borrow()?;
        if c[0] != DISPUTED { return Err(Err::NotDisputed.into()); }
        if rd_key(&c, 8) != vault.address().as_array() || rd_key(&c, 40) != market.address().as_array() {
            return Err(Err::BadPda.into());
        }
        if rd_key(&c, 72) != poster.address().as_array() || rd_key(&c, 104) != challenger.address().as_array() {
            return Err(Err::WrongPayee.into());
        }
        (c[1], rd_u64(&c, 168))
    };
    check_pda(resolver, &[RESOLVER_SEED], rbump, program_id)?;
    resolve_cpi(resolver, vault, market, pm, d[0], rbump)?;
    {
        let mut c = claim.try_borrow_mut()?;
        c[0] = FINALIZED;
        c[1] = d[0];
        c[3] = BY_BACKSTOP;
    }
    let both = bond.checked_mul(2).ok_or(ProgramError::ArithmeticOverflow)?;
    if d[0] == proposed { pay(claim, poster, both) } else { pay(claim, challenger, both) }
}
