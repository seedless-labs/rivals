/-!
# The rivals settle bot, as a state machine

This file is a model of `src/settle.ts` `step()`, one bet vault at a time.
Every guard below cites the line of TypeScript it copies.

What is modelled: the bot and the checker, each deriving the answer from FPL on its own,
the Squads proposal for this bet vault, its approvals, the time lock, the resolve and the
bet vault settle.

What is NOT modelled: the pm-AMM program (pricing, payouts) and the Squads program itself.
We take "Squads executes only after threshold + time lock" and "pm-AMM resolves once" as
given. The proofs are about the rules OUR bot follows.

The owner key (the third Squads signer) is modelled only as a veto: it can cancel a
proposal before it executes. It never signs a resolve in this model.
-/

namespace Rivals

/-- yes or no, the two sides of a market. -/
inductive Side | yes | no
  deriving DecidableEq, Repr

/-- What a resolve says: the side, and the sha256 of the FPL data it came from
    (kept abstract as a number). Matches the memo `rivals:resolve:<vault>:<side>:sha256:<hex>`. -/
structure Answer where
  side : Side
  hash : Nat
  deriving DecidableEq, Repr

/-- The two processes we run. Each one derives the answer from FPL by itself
    (`derive(role, e)` in settle.ts). -/
inductive Role | bot | checker
  deriving DecidableEq, Repr

/-- Squads proposal status. Draft and Active are one state here: the bot creates and
    activates in one go. Executing is folded into Executed. -/
inductive Kind | active | approved | executed | cancelled
  deriving DecidableEq, Repr

structure Proposal where
  ans        : Answer
  kind       : Kind
  byBot      : Bool
  byChecker  : Bool
  /-- when the second approval landed; the time lock counts from here -/
  approvedAt : Option Nat
  deriving DecidableEq, Repr

structure State where
  /-- the Clock sysvar (`chainNow()`) -/
  now          : Nat
  /-- the market's `endTs`: trading closes here -/
  endTs        : Nat
  /-- the Squads time lock (2h in prod) -/
  timeLock     : Nat
  /-- what each role derives from FPL. Fixed for the run (memoised per process). -/
  view         : Role → Answer
  /-- the one proposal that counts as LIVE, if any -/
  live         : Option Proposal
  /-- older proposals that were cancelled -/
  history      : List Proposal
  /-- the market's `resolved` flag, with the answer it resolved to -/
  resolved     : Option Answer
  resolvedAt   : Option Nat
  /-- how many times a resolve has executed -/
  resolveCount : Nat
  /-- the bet vault's `settled` flag -/
  settled      : Bool

/-- Every move the system can make. -/
inductive Action
  /-- time passes -/
  | tick (dt : Nat)
  /-- bot opens a proposal with its own answer and signs it -/
  | propose
  /-- a role signs the live proposal -/
  | approve (r : Role)
  /-- bot executes the resolve -/
  | execute
  /-- the owner key vetoes a proposal that has not executed -/
  | cancel
  /-- bot settles the bet vault -/
  | settle

/-- A role signs. Two signatures move the proposal to approved and start the time lock. -/
def sign (r : Role) (p : Proposal) (now : Nat) : Proposal :=
  let p' := match r with
    | .bot     => { p with byBot := true }
    | .checker => { p with byChecker := true }
  if p'.byBot && p'.byChecker then { p' with kind := .approved, approvedAt := some now } else p'

def step (s : State) : Action → State
  | .tick dt => { s with now := s.now + dt }
  -- settle.ts: `if (now < endTs) return "trading open"` and `if (!live) { propose; approve }`
  | .propose =>
    if s.live = none ∧ s.resolved = none ∧ s.settled = false ∧ s.endTs ≤ s.now then
      { s with live := some { ans := s.view .bot, kind := .active, byBot := true,
                               byChecker := false, approvedAt := none } }
    else s
  -- settle.ts: `if (live.kind === "Active")`, and a role signs only `if` its own
  -- derivation matches the memo (`mine(role)`)
  | .approve r =>
    match s.live with
    | some p => if p.kind = .active ∧ s.view r = p.ans then { s with live := some (sign r p s.now) } else s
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
  -- Squads cancel: only before execution. A cancelled proposal stops being LIVE.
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

/-- Every state you can get to from a fresh bet vault by any sequence of actions. -/
inductive Reachable : State → Prop
  | init (now endTs timeLock view) : Reachable (init now endTs timeLock view)
  | step {s} (a : Action) : Reachable s → Reachable (step s a)

/-- Run a list of actions. -/
def run (s : State) (as : List Action) : State := as.foldl step s

end Rivals
