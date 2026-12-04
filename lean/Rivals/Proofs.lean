import Rivals.Settle

/-!
# What we prove about the settle bot

Method: one invariant `Inv`, a list of facts that hold in a fresh bet vault and that every
action keeps true. Then each theorem below reads off `Inv` for any reachable state.
-/

namespace Rivals

structure Inv (s : State) : Prop where
  hist     : ∀ p ∈ s.history, p.kind = .cancelled
  afterEnd : ∀ p, s.live = some p → s.endTs ≤ s.now
  botOk    : ∀ p, s.live = some p → p.byBot = true → s.view .bot = p.ans
  chkOk    : ∀ p, s.live = some p → p.byChecker = true → s.view .checker = p.ans
  signed   : ∀ p, s.live = some p → p.kind ≠ .active →
               p.byBot = true ∧ p.byChecker = true ∧ ∃ t, p.approvedAt = some t ∧ s.endTs ≤ t
  notCanc  : ∀ p, s.live = some p → p.kind ≠ .cancelled
  execRes  : ∀ p, s.live = some p → p.kind = .executed → s.resolved = some p.ans
  resExec  : ∀ a, s.resolved = some a → ∃ p, s.live = some p ∧ p.kind = .executed ∧ p.ans = a
  resAt    : ∀ a, s.resolved = some a → ∃ r, s.resolvedAt = some r ∧ s.endTs + s.timeLock ≤ r
  count    : (s.resolved = none ∧ s.resolveCount = 0) ∨ (s.resolved ≠ none ∧ s.resolveCount = 1)
  settled  : s.settled = true → s.resolved ≠ none

theorem inv_init : Inv (init now endTs timeLock view) := by
  constructor <;> simp [init]

theorem inv_tick {s : State} (h : Inv s) : Inv (step s (.tick dt)) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  refine ⟨h1, fun p hp => ?_, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩
  have := h2 p hp
  show s.endTs ≤ s.now + dt
  omega

theorem inv_propose {s : State} (h : Inv s) : Inv (step s .propose) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  simp only [step]
  split
  · rename_i hg
    obtain ⟨hl, hr, hs, he⟩ := hg
    refine ⟨h1, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩ <;> simp_all
  · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩

theorem inv_approve {s : State} (h : Inv s) : Inv (step s (.approve r)) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i hg
      obtain ⟨hk, hv⟩ := hg
      have hres : s.resolved = none := by
        cases hr : s.resolved with
        | none => rfl
        | some a =>
          obtain ⟨q, hq, hqk, _⟩ := h8 a hr
          rw [hp] at hq; cases hq; simp_all
      have hend := h2 p hp
      refine ⟨h1, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩ <;>
        cases r <;> simp_all [sign] <;> (try split) <;> simp_all <;>
        intro p' hp' <;> subst hp' <;> simp_all
    · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩
  · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩

theorem inv_execute {s : State} (h : Inv s) : Inv (step s .execute) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i t ht
      split
      · rename_i hg
        obtain ⟨hk, hlock, hv, hr⟩ := hg
        have hs := h5 p hp (by simp [hk])
        obtain ⟨hb, hc, t', ht', hte⟩ := hs
        rw [ht] at ht'; cases ht'
        have hend := h2 p hp
        refine ⟨h1, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩ <;> simp_all <;> omega
      · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩
    · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩
  · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩

theorem inv_cancel {s : State} (h : Inv s) : Inv (step s .cancel) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  simp only [step]
  split
  · rename_i p hp
    split
    · rename_i hg
      have hres : s.resolved = none := by
        cases hr : s.resolved with
        | none => rfl
        | some a =>
          obtain ⟨q, hq, hqk, _⟩ := h8 a hr
          rw [hp] at hq; cases hq; rcases hg with hg | hg <;> simp_all
      refine ⟨?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩ <;> simp_all
    · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩
  · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩

theorem inv_settle {s : State} (h : Inv s) : Inv (step s .settle) := by
  obtain ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩ := h
  simp only [step]
  split
  · rename_i hg
    exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, fun _ => hg⟩
  · exact ⟨h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11⟩

theorem inv_step {s : State} (h : Inv s) : ∀ a, Inv (step s a)
  | .tick _    => inv_tick h
  | .propose   => inv_propose h
  | .approve _ => inv_approve h
  | .execute   => inv_execute h
  | .cancel    => inv_cancel h
  | .settle    => inv_settle h

/-- Every reachable state satisfies the invariant. -/
theorem inv_reachable {s : State} (h : Reachable s) : Inv s := by
  induction h with
  | init => exact inv_init
  | step a _ ih => exact inv_step ih a

/-! ## The five guarantees -/

/-- **1a. A resolve never changes.** Once the market says yes (or no), no action by anyone
    in this model can change it. -/
theorem resolve_sticky {s : State} (h : s.resolved = some a) (act : Action) :
    (step s act).resolved = some a := by
  cases act <;> simp only [step] <;> (repeat' split) <;> simp_all

/-- **1a, for any sequence of actions.** -/
theorem resolve_sticky_run {s : State} (h : s.resolved = some a) (as : List Action) :
    (run s as).resolved = some a := by
  induction as generalizing s with
  | nil => exact h
  | cons act rest ih => exact ih (resolve_sticky h act)

/-- **1b. A market resolves at most once.** -/
theorem resolve_at_most_once {s : State} (h : Reachable s) : s.resolveCount ≤ 1 := by
  rcases (inv_reachable h).count with ⟨_, hc⟩ | ⟨_, hc⟩ <;> omega

/-- **2. Both of our processes agreed.** If the market resolved to `a`, then the bot and the
    checker each derived exactly `a` from FPL on their own: same side, same data hash. -/
theorem resolve_needs_both {s : State} (h : Reachable s) (hr : s.resolved = some a) :
    s.view .bot = a ∧ s.view .checker = a := by
  have I := inv_reachable h
  obtain ⟨p, hp, hk, rfl⟩ := I.resExec a hr
  obtain ⟨hb, hc, _⟩ := I.signed p hp (by simp [hk])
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
    rw [List.filter_eq_nil_iff]; intro p hp; simp [I.hist p hp]
  rw [List.filter_append, hh, List.append_nil]
  cases s.live <;> simp [List.filter] <;> split <;> simp

/-- **5. No payout before a resolve.** The bet vault only settles after the market resolved. -/
theorem settle_after_resolve {s : State} (h : Reachable s) (hs : s.settled = true) :
    s.resolved ≠ none :=
  (inv_reachable h).settled hs

end Rivals
