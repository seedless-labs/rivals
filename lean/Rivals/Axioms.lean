/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/
import Rivals.Proofs

/-!
# Axiom audit

Pins the axioms each guarantee depends on. The build fails if any of them ever needs
`sorryAx` or a new axiom. Only Lean's three standard axioms are allowed.
-/

namespace Rivals

/-- info: 'Rivals.resolve_sticky_run' depends on axioms: [propext] -/
#guard_msgs in #print axioms resolve_sticky_run

/-- info: 'Rivals.resolve_at_most_once' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in #print axioms resolve_at_most_once

/-- info: 'Rivals.resolve_needs_both' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in #print axioms resolve_needs_both

/-- info: 'Rivals.resolve_after_lock' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in #print axioms resolve_after_lock

/-- info: 'Rivals.one_live' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms one_live

/-- info: 'Rivals.settle_after_resolve' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in #print axioms settle_after_resolve

end Rivals
