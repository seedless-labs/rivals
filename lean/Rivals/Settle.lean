/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/

/-!
# The rivals settle bot, as a state machine

This file models `src/settle.ts` `step()`, one bet vault at a time.
Every guard below cites the line of TypeScript it copies.

What is modelled: the bot and the checker, each deriving the answer from FPL on its own,
the Squads proposal for this bet vault, its approvals, the time lock, the resolve and the
bet vault settle.

What is not modelled: the pm-AMM program (pricing, payouts) and the Squads program itself.
The model takes "Squads executes only after threshold and time lock" and "pm-AMM resolves
once" as given. The proofs are about the rules our bot follows.

The owner key (the third Squads signer) is modelled only as a veto: it can cancel a
proposal before it executes. It never signs a resolve in this model.
-/

namespace Rivals

/-- The two sides of a market. -/
inductive Side where
  /-- The market resolves yes. -/
  | yes
  /-- The market resolves no. -/
  | no
  deriving DecidableEq, Repr

/-- What a resolve says: the side, and the sha256 of the FPL data it came from, kept abstract
as a number. Matches the memo `rivals:resolve:<vault>:<side>:sha256:<hex>`. -/
structure Answer where
  /-- The side the market resolves to. -/
  side : Side
  /-- The sha256 of the FPL data the side was derived from. -/
  hash : Nat
  deriving DecidableEq, Repr

/-- The two processes we run. Each derives the answer from FPL by itself
(`derive(role, e)` in `settle.ts`). -/
inductive Role where
  /-- The bot: proposes, signs, executes and settles. -/
  | bot
  /-- The checker: a second process with its own key that only signs. -/
  | checker
  deriving DecidableEq, Repr

/-- Squads proposal status. Draft and Active are one state here, since the bot creates and
activates in one go. Executing is folded into executed. -/
inductive Kind where
  /-- Open for signatures. -/
  | active
  /-- Reached threshold; the time lock is running. -/
  | approved
  /-- The resolve went through. -/
  | executed
  /-- Vetoed before execution. -/
  | cancelled
  deriving DecidableEq, Repr

/-- A Squads proposal to resolve this bet vault's market. -/
structure Proposal where
  /-- The answer written in the proposal's memo. -/
  ans        : Answer
  /-- The proposal's status. -/
  kind       : Kind
  /-- Whether the bot has signed. -/
  byBot      : Bool
  /-- Whether the checker has signed. -/
  byChecker  : Bool
  /-- When the second approval landed; the time lock counts from here. -/
  approvedAt : Option Nat
  deriving DecidableEq, Repr

/-- Everything the settle loop can observe or change for one bet vault. -/
structure State where
  /-- The Clock sysvar (`chainNow()`). -/
  now          : Nat
  /-- The market's `endTs`, when trading closes. -/
  endTs        : Nat
  /-- The Squads time lock, 2h in production. -/
  timeLock     : Nat
  /-- What each role derives from FPL, fixed for the run (memoised per process). -/
  view         : Role → Answer
  /-- The one proposal that counts as live, if any. -/
  live         : Option Proposal
  /-- Older proposals, all cancelled. -/
  history      : List Proposal
  /-- The market's `resolved` flag, with the answer it resolved to. -/
  resolved     : Option Answer
  /-- When the resolve executed. -/
  resolvedAt   : Option Nat
  /-- How many times a resolve has executed. -/
  resolveCount : Nat
  /-- The bet vault's `settled` flag. -/
  settled      : Bool

/-- Every move the system can make. -/
inductive Action where
  /-- Time passes. -/
  | tick (dt : Nat)
  /-- The bot opens a proposal with its own answer and signs it. -/
  | propose
  /-- A role signs the live proposal. -/
  | approve (r : Role)
  /-- The bot executes the resolve. -/
  | execute
  /-- The owner key vetoes a proposal that has not executed. -/
  | cancel
  /-- The bot settles the bet vault. -/
  | settle

/-- Adds `r`'s signature. Two signatures move the proposal to approved and start the time lock
at `now`. -/
def sign (r : Role) (p : Proposal) (now : Nat) : Proposal :=
  let p' := match r with
    | .bot     => { p with byBot := true }
    | .checker => { p with byChecker := true }
  if p'.byBot && p'.byChecker then { p' with kind := .approved, approvedAt := some now } else p'

/-- One move. A move whose guard fails leaves the state unchanged. -/
def step (s : State) : Action → State
  | .tick dt => { s with now := s.now + dt }
  -- settle.ts: `if (now < endTs) return "trading open"` and `if (!live) { propose; approve }`
  | .propose =>
    if s.live = none ∧ s.resolved = none ∧ s.settled = false ∧ s.endTs ≤ s.now then
      { s with live := some { ans := s.view .bot, kind := .active, byBot := true,
                               byChecker := false, approvedAt := none } }
    else s
  -- settle.ts: `if (live.kind === "Active")`, and a role signs only if its own
  -- derivation matches the memo (`mine(role)`)
  | .approve r =>
    match s.live with
    | some p =>
      if p.kind = .active ∧ s.view r = p.ans then { s with live := some (sign r p s.now) } else s
    | none => s
  -- settle.ts: `if (now < live.unlocksAt) return "time lock"`, then the bot re-derives
  -- and executes only on a match
  | .execute =>
    match s.live with
    | some p =>
      match p.approvedAt with
      | some t =>
        if p.kind = .approved ∧ t + s.timeLock ≤ s.now ∧ s.view .bot = p.ans ∧ s.resolved = none then
          { s with live := some { p with kind := .executed }, resolved := some p.ans,
                   resolvedAt := some s.now, resolveCount := s.resolveCount + 1 }
        else s
      | none => s
    | none => s
  -- Squads cancel works only before execution. A cancelled proposal stops being live.
  | .cancel =>
    match s.live with
    | some p =>
      if p.kind = .active ∨ p.kind = .approved then
        { s with live := none, history := { p with kind := .cancelled } :: s.history }
      else s
    | none => s
  -- settle.ts: `if (pool.resolved) settleBetVault`
  | .settle => if s.resolved ≠ none then { s with settled := true } else s

/-- A fresh bet vault: nothing proposed, nothing resolved. -/
def init (now endTs timeLock : Nat) (view : Role → Answer) : State :=
  { now, endTs, timeLock, view, live := none, history := [], resolved := none,
    resolvedAt := none, resolveCount := 0, settled := false }

/-- The states reachable from a fresh bet vault by any sequence of moves. -/
inductive Reachable : State → Prop where
  /-- A fresh bet vault is reachable. -/
  | init (now endTs timeLock view) : Reachable (init now endTs timeLock view)
  /-- One move from a reachable state is reachable. -/
  | step {s} (a : Action) : Reachable s → Reachable (step s a)

/-- Runs a list of moves in order. -/
def run (s : State) (as : List Action) : State := as.foldl step s

end Rivals
