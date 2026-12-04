/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/

/-!
# Squads v4, independent unofficial check

Models the vault-transaction path of `Squads-Protocol/v4` at commit `64af733`
(`programs/squads_multisig_program/src`). `scripts/verify-builds.sh` rebuilds that commit
and gets the exact hash of the frozen mainnet program `SQDS4…pCf` (`d48660…2fac`).
Approve votes (`state/proposal.rs:44-63`, `instructions/proposal_vote.rs:55-80`) and
execute (`instructions/vault_transaction_execute.rs:57-82`).

Proven: a proposal reaches `Approved` only with `threshold` distinct approvals, executes
only after the time lock, and executes at most once.

Also stated as a theorem, on purpose: execute does not read the threshold or the stale
index. A proposal approved under an old config still executes after the multisig changes.
Squads documents this as intended (`vault_transaction_execute.rs:77-78`). For rivals it
means: if a signer is ever removed, cancel their pending proposals too.

Not modelled: reject and cancel votes, config transactions, batches, spending limits,
the CPI itself and the Rust compiler. This is our own check, not an audit, and Squads
has not reviewed it.
-/

namespace Rivals.External.Squads

/-- `ProposalStatus` (`state/proposal.rs`), reduced to the states this path uses. -/
inductive Status where
  /-- Open for votes. -/
  | active
  /-- Reached threshold at this unix time. -/
  | approved (ts : Int)
  /-- Executed. Terminal. -/
  | executed
  deriving DecidableEq, Repr

/-- The multisig fields this path reads. -/
structure Multisig where
  /-- `threshold`. -/
  threshold : Nat
  /-- `time_lock`, seconds. -/
  timeLock : Nat
  /-- `stale_transaction_index`. -/
  staleIdx : Nat
  /-- Members holding the `Vote` permission. -/
  voters : List Nat
  /-- Members holding the `Execute` permission. -/
  executors : List Nat

/-- The proposal fields this path reads. -/
structure Proposal where
  /-- `transaction_index`. -/
  idx : Nat
  /-- `status`. -/
  status : Status
  /-- `approved`, the keys that voted yes. -/
  approved : List Nat

/-- `proposal_approve`: `none` is a failed transaction. -/
def approve (m : Multisig) (p : Proposal) (member : Nat) (now : Int) : Option Proposal :=
  if member ∈ m.voters                   -- proposal_vote.rs:55-61
     ∧ p.status = .active                -- proposal_vote.rs:67
     ∧ m.staleIdx < p.idx                -- proposal_vote.rs:72
     ∧ member ∉ p.approved               -- proposal.rs:52 AlreadyApproved
  then
    let ap := member :: p.approved
    some { p with approved := ap,
                  status := if m.threshold ≤ ap.length then .approved now else .active }
  else none

/-- `vault_transaction_execute`: `none` is a failed transaction. -/
def execute (m : Multisig) (p : Proposal) (member : Nat) (now : Int) : Option Proposal :=
  if member ∈ m.executors then           -- vault_transaction_execute.rs:57-64
    match p.status with
    | .approved ts =>
      if (m.timeLock : Int) ≤ now - ts   -- vault_transaction_execute.rs:69-72
      then some { p with status := .executed } else none
    | _ => none                           -- vault_transaction_execute.rs:75
  else none

/-- One step on a proposal under a fixed multisig. -/
inductive Step (m : Multisig) : Proposal → Proposal → Prop where
  /-- A successful approve. -/
  | approve {p p' member now} : approve m p member now = some p' → Step m p p'
  /-- A successful execute. -/
  | execute {p p' member now} : execute m p member now = some p' → Step m p p'

/-- What every proposal reachable from a fresh one satisfies. -/
def Inv (m : Multisig) (p : Proposal) : Prop :=
  p.approved.Nodup ∧ (∀ a ∈ p.approved, a ∈ m.voters) ∧
  (p.status ≠ .active → m.threshold ≤ p.approved.length)

/-- A fresh proposal: active, no votes. -/
theorem inv_init (m : Multisig) (idx : Nat) : Inv m ⟨idx, .active, []⟩ := by
  simp [Inv]

/-- Every step keeps the invariant. -/
theorem inv_step {m : Multisig} {p p' : Proposal} (h : Inv m p) (s : Step m p p') :
    Inv m p' := by
  obtain ⟨hn, hv, ht⟩ := h
  cases s with
  | approve ha =>
    unfold approve at ha; split at ha
    · rename_i hc
      obtain ⟨hm, hs, -, hna⟩ := hc
      cases ha
      refine ⟨List.nodup_cons.mpr ⟨hna, hn⟩, ?_, ?_⟩
      · intro a ha; simp at ha; rcases ha with rfl | ha
        · exact hm
        · exact hv a ha
      · intro hne; dsimp only at hne ⊢; split at hne
        · assumption
        · exact absurd rfl hne
    · cases ha
  | execute he =>
    unfold execute at he; split at he
    · split at he
      · split at he
        · cases he; exact ⟨hn, hv, fun _ => ht (by simp_all)⟩
        · cases he
      · cases he
    · cases he

/-- Execute needs the `Approved` status and an elapsed time lock. -/
theorem execute_needs_lock {m : Multisig} {p p' : Proposal} {member now}
    (h : execute m p member now = some p') :
    ∃ ts, p.status = .approved ts ∧ (m.timeLock : Int) ≤ now - ts := by
  unfold execute at h; split at h
  · split at h
    · rename_i ts hs; split at h
      · exact ⟨ts, hs, by assumption⟩
      · cases h
    · cases h
  · cases h

/-- Execute needs a member with the `Execute` permission. -/
theorem execute_needs_executor {m : Multisig} {p p' : Proposal} {member now}
    (h : execute m p member now = some p') : member ∈ m.executors := by
  unfold execute at h; split at h
  · assumption
  · cases h

/-- An executed proposal never executes again. -/
theorem execute_at_most_once {m : Multisig} {p p' : Proposal} {member now}
    (h : execute m p member now = some p') (m2 : Multisig) (member2 now2) :
    execute m2 p' member2 now2 = none := by
  unfold execute at h; split at h
  · split at h
    · split at h
      · cases h; unfold execute; split <;> rfl
      · cases h
    · cases h
  · cases h

/-- On any reachable proposal, execute succeeds only if `threshold` distinct voters
approved it. -/
theorem execute_needs_threshold {m : Multisig} {p p' : Proposal} {member now}
    (hi : Inv m p) (h : execute m p member now = some p') :
    p.approved.Nodup ∧ (∀ a ∈ p.approved, a ∈ m.voters) ∧ m.threshold ≤ p.approved.length := by
  obtain ⟨ts, hs, -⟩ := execute_needs_lock h
  exact ⟨hi.1, hi.2.1, hi.2.2 (by simp [hs])⟩

/-- The documented gap: execute reads neither the threshold nor the stale index, so
changing them does not stop an already approved proposal. -/
theorem execute_ignores_config (m : Multisig) (p : Proposal) (member : Nat) (now : Int)
    (t s : Nat) :
    execute { m with threshold := t, staleIdx := s } p member now = execute m p member now := by
  rfl

end Rivals.External.Squads
