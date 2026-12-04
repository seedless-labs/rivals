/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/
import Rivals.Settle

/-!
# What we prove about the settle bot

Method: one invariant `Inv`, a list of facts that hold for a fresh bet vault and that every
move keeps true. Each guarantee at the bottom then reads off `Inv` for any reachable state.
-/

namespace Rivals

/-! ## Signing -/

/-- Signing keeps the answer. -/
theorem sign_ans (r : Role) (p : Proposal) (n : Nat) : (sign r p n).ans = p.ans := by
  cases r <;> simp only [sign] <;> split <;> rfl

/-- After a sign, the bot's flag is set only if it was set before or the bot signed. -/
theorem sign_byBot {r : Role} {p : Proposal} {n : Nat} (h : (sign r p n).byBot = true) :
    p.byBot = true ∨ r = .bot := by
  cases r <;> simp only [sign] at h <;> split at h <;> simp_all

/-- After a sign, the checker's flag is set only if it was set before or the checker signed. -/
theorem sign_byChecker {r : Role} {p : Proposal} {n : Nat} (h : (sign r p n).byChecker = true) :
    p.byChecker = true ∨ r = .checker := by
  cases r <;> simp only [sign] at h <;> split at h <;> simp_all

/-- Signing an active proposal leaves it active, or approves it with both signatures and a
time lock starting at `n`. -/
theorem sign_kind {r : Role} {p : Proposal} {n : Nat} (h : p.kind = .active) :
    (sign r p n).kind = .active ∨
      ((sign r p n).kind = .approved ∧ (sign r p n).byBot = true ∧
        (sign r p n).byChecker = true ∧ (sign r p n).approvedAt = some n) := by
  cases r <;> simp only [sign] <;> split <;> simp_all

/-! ## The invariant -/

/-- Facts that hold in every reachable state. -/
structure Inv (s : State) : Prop where
  /-- Every old proposal is cancelled. -/
  hist     : ∀ p ∈ s.history, p.kind = .cancelled
  /-- A live proposal exists only after trading closed. -/
  afterEnd : ∀ p, s.live = some p → s.endTs ≤ s.now
  /-- The bot's signature means the memo matches the bot's own derivation. -/
  botOk    : ∀ p, s.live = some p → p.byBot = true → s.view .bot = p.ans
  /-- The checker's signature means the memo matches the checker's own derivation. -/
  chkOk    : ∀ p, s.live = some p → p.byChecker = true → s.view .checker = p.ans
  /-- A live proposal past active carries both signatures and a lock start after close. -/
  signed   : ∀ p, s.live = some p → p.kind ≠ .active →
               p.byBot = true ∧ p.byChecker = true ∧ ∃ t, p.approvedAt = some t ∧ s.endTs ≤ t
  /-- The live proposal is never a cancelled one. -/
  notCanc  : ∀ p, s.live = some p → p.kind ≠ .cancelled
  /-- An executed live proposal means the market resolved to its answer. -/
  execRes  : ∀ p, s.live = some p → p.kind = .executed → s.resolved = some p.ans
  /-- A resolve means an executed live proposal with that answer. -/
  resExec  : ∀ a, s.resolved = some a → ∃ p, s.live = some p ∧ p.kind = .executed ∧ p.ans = a
  /-- A resolve landed after trading close plus the time lock. -/
  resAt    : ∀ a, s.resolved = some a → ∃ r, s.resolvedAt = some r ∧ s.endTs + s.timeLock ≤ r
  /-- The resolve count is 0 before a resolve and 1 after. -/
  count    : (s.resolved = none ∧ s.resolveCount = 0) ∨ (s.resolved ≠ none ∧ s.resolveCount = 1)
  /-- A settled bet vault means a resolved market. -/
  settled  : s.settled = true → s.resolved ≠ none

/-- A fresh bet vault satisfies the invariant. -/
theorem inv_init : Inv (init now endTs timeLock view) := by
  constructor <;> simp [init]

/-- A live proposal that is active or approved means no resolve yet. -/
theorem Inv.unresolved {s : State} (I : Inv s) {p : Proposal} (hp : s.live = some p)
    (hk : p.kind ≠ .executed) : s.resolved = none := by
  cases hr : s.resolved with
  | none => rfl
  | some a =>
    obtain ⟨q, hq, hqk, _⟩ := I.resExec a hr
    rw [hp] at hq
    injection hq with hq
    subst hq
    exact absurd hqk hk

/-- Time passing keeps the invariant. -/
theorem inv_tick {s : State} (I : Inv s) : Inv (step s (.tick dt)) where
  hist := I.hist
  afterEnd p hp := Nat.le_trans (I.afterEnd p hp) (Nat.le_add_right _ _)
  botOk := I.botOk
  chkOk := I.chkOk
  signed := I.signed
  notCanc := I.notCanc
  execRes := I.execRes
  resExec := I.resExec
  resAt := I.resAt
  count := I.count
  settled := I.settled

/-- A propose keeps the invariant. -/
theorem inv_propose {s : State} (I : Inv s) : Inv (step s .propose) := by
  simp only [step]
  split
  · rename_i hg
    obtain ⟨_, hr, hs, he⟩ := hg
    have none_res : ∀ a, s.resolved = some a → False := fun a ha => by rw [hr] at ha; cases ha
    exact {
      hist := I.hist
      afterEnd := fun _ _ => he
      botOk := fun p hp _ => by injection hp with hp; subst hp; rfl
      chkOk := fun p hp hc => by injection hp with hp; subst hp; cases hc
      signed := fun p hp hk => by injection hp with hp; subst hp; exact absurd rfl hk
      notCanc := fun p hp => by injection hp with hp; subst hp; nofun
      execRes := fun p hp hk => by injection hp with hp; subst hp; cases hk
      resExec := fun a ha => (none_res a ha).elim
      resAt := fun a ha => (none_res a ha).elim
      count := I.count
      settled := fun h => by rw [hs] at h; cases h }
  · exact I

/-- A sign keeps the invariant. -/
theorem inv_approve {s : State} (I : Inv s) : Inv (step s (.approve r)) := by
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i hg
      obtain ⟨hk, hv⟩ := hg
      have hres := I.unresolved hp (by rw [hk]; nofun)
      have none_res : ∀ a, s.resolved = some a → False := fun a ha => by rw [hres] at ha; cases ha
      have hend := I.afterEnd p hp
      exact {
        hist := I.hist
        afterEnd := fun _ _ => hend
        botOk := fun q hq hb => by
          injection hq with hq; subst hq
          rw [sign_ans]
          rcases sign_byBot hb with hb | rfl
          · exact I.botOk p hp hb
          · exact hv
        chkOk := fun q hq hc => by
          injection hq with hq; subst hq
          rw [sign_ans]
          rcases sign_byChecker hc with hc | rfl
          · exact I.chkOk p hp hc
          · exact hv
        signed := fun q hq hqk => by
          injection hq with hq; subst hq
          rcases sign_kind (r := r) (n := s.now) hk with ha | ⟨_, hb, hc, ht⟩
          · exact absurd ha hqk
          · exact ⟨hb, hc, s.now, ht, hend⟩
        notCanc := fun q hq => by
          injection hq with hq; subst hq
          rcases sign_kind (r := r) (n := s.now) hk with ha | ⟨ha, _⟩ <;> rw [ha] <;> nofun
        execRes := fun q hq hqk => by
          injection hq with hq; subst hq
          rcases sign_kind (r := r) (n := s.now) hk with ha | ⟨ha, _⟩ <;> rw [ha] at hqk <;> cases hqk
        resExec := fun a ha => (none_res a ha).elim
        resAt := fun a ha => (none_res a ha).elim
        count := I.count
        settled := I.settled }
    · exact I
  · exact I

/-- An execute keeps the invariant. -/
theorem inv_execute {s : State} (I : Inv s) : Inv (step s .execute) := by
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i t ht
      split
      · rename_i hg
        obtain ⟨hk, hlock, _, hr⟩ := hg
        obtain ⟨hb, hc, t', ht', hte⟩ := I.signed p hp (by rw [hk]; nofun)
        rw [ht] at ht'
        injection ht' with ht'
        subst ht'
        exact {
          hist := I.hist
          afterEnd := fun _ _ => I.afterEnd p hp
          botOk := fun q hq _ => by injection hq with hq; subst hq; exact I.botOk p hp hb
          chkOk := fun q hq _ => by injection hq with hq; subst hq; exact I.chkOk p hp hc
          signed := fun q hq _ => by injection hq with hq; subst hq; exact ⟨hb, hc, t, ht, hte⟩
          notCanc := fun q hq => by injection hq with hq; subst hq; nofun
          execRes := fun q hq _ => by injection hq with hq; subst hq; rfl
          resExec := fun a ha => by injection ha with ha; subst ha; exact ⟨_, rfl, rfl, rfl⟩
          resAt := fun _ _ => ⟨s.now, rfl, show s.endTs + s.timeLock ≤ s.now by omega⟩
          count := by
            rcases I.count with ⟨_, h0⟩ | ⟨hn, _⟩
            · exact Or.inr ⟨nofun, by rw [h0]⟩
            · exact absurd hr hn
          settled := fun _ => nofun }
      · exact I
    · exact I
  · exact I

/-- A veto keeps the invariant. -/
theorem inv_cancel {s : State} (I : Inv s) : Inv (step s .cancel) := by
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i hg
      have hres := I.unresolved hp (by rcases hg with hg | hg <;> rw [hg] <;> nofun)
      have none_res : ∀ a, s.resolved = some a → False := fun a ha => by rw [hres] at ha; cases ha
      exact {
        hist := fun q hq => by
          rcases List.mem_cons.mp hq with rfl | hq
          · rfl
          · exact I.hist q hq
        afterEnd := fun _ hq => by cases hq
        botOk := fun _ hq => by cases hq
        chkOk := fun _ hq => by cases hq
        signed := fun _ hq => by cases hq
        notCanc := fun _ hq => by cases hq
        execRes := fun _ hq => by cases hq
        resExec := fun a ha => (none_res a ha).elim
        resAt := fun a ha => (none_res a ha).elim
        count := I.count
        settled := I.settled }
    · exact I
  · exact I

/-- A settle keeps the invariant. -/
theorem inv_settle {s : State} (I : Inv s) : Inv (step s .settle) := by
  simp only [step]
  split
  · rename_i hg
    exact { I with settled := fun _ => hg }
  · exact I

/-- Every move keeps the invariant. -/
theorem inv_step {s : State} (I : Inv s) : ∀ a, Inv (step s a)
  | .tick _    => inv_tick I
  | .propose   => inv_propose I
  | .approve _ => inv_approve I
  | .execute   => inv_execute I
  | .cancel    => inv_cancel I
  | .settle    => inv_settle I

/-- Every reachable state satisfies the invariant. -/
theorem inv_reachable {s : State} (h : Reachable s) : Inv s := by
  induction h with
  | init => exact inv_init
  | step a _ ih => exact inv_step ih a

/-! ## The five guarantees -/

/-- **1a. A resolve never changes.** Once the market resolves, no move changes the answer. -/
theorem resolve_sticky {s : State} (h : s.resolved = some a) (act : Action) :
    (step s act).resolved = some a := by
  cases act <;> simp only [step] <;> (repeat' split) <;> simp_all

/-- **1a, for any sequence of moves.** -/
theorem resolve_sticky_run {s : State} (h : s.resolved = some a) (as : List Action) :
    (run s as).resolved = some a := by
  induction as generalizing s with
  | nil => exact h
  | cons act rest ih => exact ih (resolve_sticky h act)

/-- **1b. A market resolves at most once.** -/
theorem resolve_at_most_once {s : State} (h : Reachable s) : s.resolveCount ≤ 1 := by
  rcases (inv_reachable h).count with ⟨_, hc⟩ | ⟨_, hc⟩ <;> omega

/-- **2. Both of our processes agreed.** A resolve to `a` means the bot and the checker each
derived exactly `a` from FPL on their own: same side, same data hash. -/
theorem resolve_needs_both {s : State} (h : Reachable s) (hr : s.resolved = some a) :
    s.view .bot = a ∧ s.view .checker = a := by
  have I := inv_reachable h
  obtain ⟨p, hp, hk, rfl⟩ := I.resExec a hr
  obtain ⟨hb, hc, _⟩ := I.signed p hp (by rw [hk]; nofun)
  exact ⟨I.botOk p hp hb, I.chkOk p hp hc⟩

/-- **3. Never early.** A resolve lands no sooner than trading close plus the full time lock. -/
theorem resolve_after_lock {s : State} (h : Reachable s) (hr : s.resolved = some a) :
    ∃ r, s.resolvedAt = some r ∧ s.endTs + s.timeLock ≤ r :=
  (inv_reachable h).resAt a hr

/-- **4. One live proposal.** Across every proposal ever made for this bet vault, at most one
is not cancelled. -/
theorem one_live {s : State} (h : Reachable s) :
    ((s.live.toList ++ s.history).filter (fun p => p.kind != .cancelled)).length ≤ 1 := by
  have I := inv_reachable h
  have hh : s.history.filter (fun p => p.kind != .cancelled) = [] := by
    rw [List.filter_eq_nil_iff]
    intro p hp
    simp [I.hist p hp]
  rw [List.filter_append, hh, List.append_nil]
  exact Nat.le_trans (List.length_filter_le _ _) (by cases s.live <;> simp)

/-- **5. No settle before a resolve.** The bet vault settles only after the market resolved. -/
theorem settle_after_resolve {s : State} (h : Reachable s) (hs : s.settled = true) :
    s.resolved ≠ none :=
  (inv_reachable h).settled hs

end Rivals
