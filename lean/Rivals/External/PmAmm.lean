/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/

/-!
# pm-AMM, independent unofficial check

Models two pieces of `sparkfun-labs/pm-amm` at commit `d5b407b`
(`anchor/programs/pm_amm/src`). Every guard cites the Rust line it copies.

1. `resolve_market` (`instructions/resolve_market.rs`): authority only, after expiry, once.
2. `bet_payout` plus the `claim_bet` update (`state.rs:893-907`,
   `instructions/bet/claim_bet.rs:56-58`): the vault never pays out more than its pool.

Not modelled: the swap and LP curve, accrual rounding, group markets, token transfers,
and the Rust compiler. Amounts are `Nat`: the model assumes no `u64` overflow, which the
program enforces with `overflow-checks = true` in its release profile.
This is our own check, not an audit, and pm-AMM's authors have not reviewed it.
-/

namespace Rivals.External.PmAmm

/-- The winning side of a market (`state.rs`, `Side`). -/
inductive Side where
  /-- Yes wins. -/
  | yes
  /-- No wins. -/
  | no
  deriving DecidableEq, Repr

/-- The fields of `Market` that `resolve_market` reads or writes. -/
structure Market where
  /-- `market.authority`, the only key allowed to resolve. -/
  authority : Nat
  /-- `market.end_ts`. -/
  endTs : Int
  /-- `market.resolved`. -/
  resolved : Bool
  /-- `market.winning_side`, `none` before resolution. -/
  winning : Option Side

/-- `resolve_market::handler`. `none` is a failed transaction, state unchanged. -/
def resolve (m : Market) (signer : Nat) (side : Side) (now : Int) : Option Market :=
  if signer = m.authority          -- resolve_market.rs:16 constraint
     ∧ m.resolved = false          -- resolve_market.rs:31
     ∧ m.endTs ≤ now               -- resolve_market.rs:32
  then some { m with resolved := true, winning := some side }
  else none

/-- Only the market authority can resolve. -/
theorem resolve_needs_authority {m m' : Market} {sg s now}
    (h : resolve m sg s now = some m') : sg = m.authority := by
  unfold resolve at h; split at h <;> simp_all

/-- No resolve before `end_ts`. -/
theorem resolve_needs_expiry {m m' : Market} {sg s now}
    (h : resolve m sg s now = some m') : m.endTs ≤ now := by
  unfold resolve at h; split at h <;> simp_all

/-- A resolve marks the market resolved with the chosen side. -/
theorem resolve_sets {m m' : Market} {sg s now}
    (h : resolve m sg s now = some m') : m'.resolved = true ∧ m'.winning = some s := by
  unfold resolve at h; split at h <;> simp_all; cases h; simp

/-- A resolved market can never be resolved again, by anyone, at any time. -/
theorem resolve_at_most_once {m : Market} (h : m.resolved = true) (sg s now) :
    resolve m sg s now = none := by
  unfold resolve; simp [h]

/-- Once resolved, the winning side never changes, whatever resolves are tried after. -/
theorem winning_fixed {m m' : Market} {sg s now}
    (h : resolve m sg s now = some m') (tries : List (Nat × Side × Int)) :
    tries.foldl (fun acc t => (resolve acc t.1 t.2.1 t.2.2).getD acc) m' = m' := by
  have hr := (resolve_sets h).1
  induction tries with
  | nil => rfl
  | cons t ts ih => simp [List.foldl, resolve_at_most_once hr, ih]

/-! ## Bet vault payouts -/

/-- `state.rs:893` `bet_payout`. `Nat` subtraction is `saturating_sub`. The `u128` product
fits because `stake < winning_total` on that branch, so the quotient is at most `pool`. -/
def betPayout (pool stake wt claimed paid : Nat) : Nat :=
  if wt = 0 ∨ stake = 0 then 0
  else if wt ≤ claimed + stake then pool - paid
  else pool * stake / wt

/-- The `BetVault` fields `claim_bet` touches. `wt` is the payout basis: the winning
side's stake, or every stake once the vault is voided (`state.rs:874` `payout_basis`). -/
structure Vault where
  /-- `payout_pool`. -/
  pool : Nat
  /-- `winning_total` (or total stake when voided). -/
  wt : Nat
  /-- `claimed_stake`. -/
  claimed : Nat
  /-- `paid_out`. -/
  paid : Nat

/-- One `claim_bet` (`claim_bet.rs:56-58`). -/
def claim (v : Vault) (stake : Nat) : Vault :=
  { v with claimed := v.claimed + stake,
           paid := v.paid + betPayout v.pool stake v.wt v.claimed v.paid }

/-- What every reachable vault satisfies. -/
def Inv (v : Vault) : Prop :=
  v.paid ≤ v.pool ∧ (v.claimed < v.wt → v.paid * v.wt ≤ v.pool * v.claimed)

/-- A fresh vault satisfies the invariant. -/
theorem inv_init (pool wt : Nat) : Inv ⟨pool, wt, 0, 0⟩ := by
  simp [Inv]

/-- Every claim keeps the invariant. -/
theorem inv_claim {v : Vault} (h : Inv v) (stake : Nat) : Inv (claim v stake) := by
  obtain ⟨hp, hr⟩ := h
  obtain ⟨pool, wt, c, p⟩ := v
  simp only [Inv, claim, betPayout] at *
  by_cases h0 : wt = 0 ∨ stake = 0
  · rcases h0 with h0 | h0
    · subst h0; simp_all
    · subst h0; simp_all
  · simp only [h0, ite_false]
    have hw : 0 < wt := by omega
    by_cases hf : wt ≤ c + stake
    · simp only [hf, ite_true]; omega
    · simp only [hf, ite_false]
      have hc : c < wt := by omega
      have hq := Nat.div_mul_le_self (pool * stake) wt
      have hr' := hr hc
      have key : (p + pool * stake / wt) * wt ≤ pool * (c + stake) := by
        rw [Nat.add_mul, Nat.mul_add]; omega
      refine ⟨?_, fun _ => key⟩
      have : (p + pool * stake / wt) * wt ≤ pool * wt :=
        Nat.le_trans key (Nat.mul_le_mul_left _ (by omega))
      exact Nat.le_of_mul_le_mul_right this hw

/-- Any sequence of claims, with any stakes (even ones no position holds), pays out at
most the pool. So the vault can never be drained past its pool by `claim_bet`. -/
theorem paid_le_pool (pool wt : Nat) (stakes : List Nat) :
    (stakes.foldl claim ⟨pool, wt, 0, 0⟩).paid ≤ pool := by
  suffices ∀ v : Vault, Inv v → Inv (stakes.foldl claim v) ∧ (stakes.foldl claim v).pool = v.pool by
    obtain ⟨hi, hp⟩ := this _ (inv_init pool wt)
    have := hi.1; simp only at hp; omega
  induction stakes with
  | nil => intro v h; exact ⟨h, rfl⟩
  | cons s ss ih =>
    intro v h
    obtain ⟨hi, hp⟩ := ih _ (inv_claim h s)
    exact ⟨hi, hp.trans rfl⟩

end Rivals.External.PmAmm
