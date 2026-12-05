# rivals

[![lean proofs](https://github.com/seedless-labs/rivals/actions/workflows/lean.yml/badge.svg)](https://github.com/seedless-labs/rivals/actions/workflows/lean.yml)

prediction markets on your fpl mini-league. paste a classic league id, get yes/no markets on who tops the gameweek, head-to-heads, captain hauls and the season race.

**the guarantee:** a market resolves once and never changes, only after two independent fpl reads agree on the answer and the data hash, and only after a dispute window closes. machine-checked in lean 4 on every push.

**try it free in 60 seconds:** open [rivals.seedlesslabs.xyz](https://rivals.seedlesslabs.xyz), paste any league id, make practice picks. no wallet, no money.

## why

11m+ people play fpl, and most of them sit in a mini-league with friends. the banter is already there. rivals puts a live price on it: every manager gets a yes price, and it moves as match points land.

## markets

- `gw_top`: does this manager top the league this gameweek (a shared top counts)
- `h2h`: does manager a beat manager b this gameweek, net of transfer hits
- `captain10`: does the captain score 10+ raw points
- `season_above`: is manager a above manager b on season points after a set gameweek (pm-AMM markets run 30 days max, so the race closes ~3 gameweeks out)

ties resolve no, except `gw_top`.

## how it settles (squads path)

the first design used mainnet programs only. our own resolver program below now sits in front, with this squads vault as its backstop.

1. markets run on pm-amm (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`). stakes in a commitment vault set the launch odds, so the crowd seeds the price.
2. the only key that can resolve a market is a squads v4 vault: 2 of 3 approvals (bot, checker, owner) and a 2h time lock. no config authority, so members, threshold and lock are frozen at creation.
3. the bot proposes only after fpl marks the gameweek `finished` and `data_checked`, and two reads taken past the proxy cache hash the same.
4. every proposal carries a memo with the sha256 of the fpl data it was decided on. the checker rebuilds the transaction from its own reads and byte-matches it before it approves.
5. match facts (goals, cards, corners) are proven onchain through txline `validate_stat_v4`, posted publicly before the resolve.
6. the 2h lock is the dispute window. the owner can reject during it.

time-locked multisig, anyone can check the proof.

## our resolver program (new, fork-tested)

`programs/rivals_resolver`, pinocchio, program id `B38V2uabLjisW8Ge4u8ws9g3LPPAx8z12C8rRv6rcu5S`. new bet vaults name its PDA as the pm-amm resolver, so a market settles without trusting one key:

1. **propose**: anyone posts the result with a bond plus the sha256 of the fpl data. the program checks the vault is a real pm-amm bet vault that it resolves.
2. **dispute**: anyone who disagrees posts a matching bond inside the window. the claim freezes.
3. **finalize**: once the window passes undisputed, anyone can call it. the program CPIs pm-amm `resolve_bet_vault`, signing with its PDA, and returns the bond.
4. **decide**: a disputed claim goes to the squads vault above (2 of 3 + 2h lock) as backstop. whoever was right takes both bonds.

config is set once, and only by the program's upgrade authority. rent comes from the full rent sysvar, because pinocchio 0.12's helper assumes SIMD-0194 and would under-fund accounts on mainnet today.

`npm run fork:resolver` deploys it to the surfpool mainnet fork and runs both paths plus six refusals: init by a stranger, a vault we don't resolve, early finalize, a second claim, finalizing a disputed claim, and decide by a non-backstop. needs `surfpool` on 8999 (`npm run fork:dry`) and `cargo build-sbf --arch v0` in `programs/rivals_resolver` first.

## proven

the settle bot's rules are modelled in lean 4 (`lean/`) and machine-checked on every push. the model mirrors `src/settle.ts` `step()`, with each guard citing the line it copies. for every state reachable from a fresh bet vault, by any order of actions:

1. **a resolve never changes, and happens at most once.** `resolve_sticky_run`, `resolve_at_most_once`
2. **both processes agreed.** a market resolves to an answer only if the bot and the checker each derived that exact side and fpl data hash on their own. `resolve_needs_both`
3. **never early.** a resolve lands no sooner than trading close plus the full time lock. `resolve_after_lock`
4. **one live proposal.** across every proposal for a bet vault, at most one is not cancelled. `one_live`
5. **no settle before a resolve.** `settle_after_resolve`

what this does not prove: pm-amm pricing and the squads program in full. we also ran our own unofficial check of both (`docs/EXTERNAL-CHECK.md`): squads v4 rebuilds byte for byte from source, and lean proves its execute needs threshold, lock and runs once; pm-amm's resolve is authority-only and once, and bet vault claims never pay out more than the pool. pm-amm's mainnet bytes do not reproduce from source in any standard image, so that model rests on the repo. the owner key is modelled as a veto only. ci runs the official `leanprover/lean-action` with an axiom audit, and `lean/Rivals/Axioms.lean` pins each guarantee's axioms with `#guard_msgs`: only lean's three standard ones, no `sorry`.

run it: `cd lean && lake build`

## tested

all on a surfpool mainnet fork, $0:

- vault, commits, launch, trade, settle and claim on pm-amm
- full squads lifecycle: propose, a forged side refused by the checker, 2/3 approve, execute blocked inside the lock, execute after it
- txline proof verified against the live mainnet program
- fpl reads through the edge proxy at rivals-fpl.vercel.app

## run it

```
npm i
npm run fork    # surfpool mainnet fork on :8899
npm run e2e     # full lifecycle, defaults to RIVALS_NET=fork
```

keys live in `~/.rivals`, never in this repo.

## license

MIT, see `LICENSE`.
