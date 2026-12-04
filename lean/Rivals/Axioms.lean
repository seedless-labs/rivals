/-
Copyright (c) 2026 Seedless Labs, Inc. All rights reserved.
-/
import Rivals.Proofs
import Rivals.External.PmAmm
import Rivals.External.Squads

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

/-! External checks (unofficial): pm-AMM and Squads v4. -/

/-- info: 'Rivals.External.PmAmm.resolve_at_most_once' depends on axioms: [propext] -/
#guard_msgs in #print axioms External.PmAmm.resolve_at_most_once

/-- info: 'Rivals.External.PmAmm.resolve_needs_authority' depends on axioms: [propext] -/
#guard_msgs in #print axioms External.PmAmm.resolve_needs_authority

/-- info: 'Rivals.External.PmAmm.winning_fixed' depends on axioms: [propext] -/
#guard_msgs in #print axioms External.PmAmm.winning_fixed

/-- info: 'Rivals.External.PmAmm.paid_le_pool' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.PmAmm.paid_le_pool

/-- info: 'Rivals.External.Squads.execute_needs_lock' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.Squads.execute_needs_lock

/-- info: 'Rivals.External.Squads.execute_at_most_once' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.Squads.execute_at_most_once

/-- info: 'Rivals.External.Squads.execute_needs_threshold' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.Squads.execute_needs_threshold

/-- info: 'Rivals.External.Squads.inv_step' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.Squads.inv_step

/-- info: 'Rivals.External.Squads.execute_ignores_config' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in #print axioms External.Squads.execute_ignores_config

end Rivals
