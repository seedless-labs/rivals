# rivals

[![lean proofs](https://github.com/seedless-labs/rivals/actions/workflows/lean.yml/badge.svg)](https://github.com/seedless-labs/rivals/actions/workflows/lean.yml)

**how rivals makes prediction markets on solana better, easier and more useful:** a prediction market can only list what someone is trusted to settle, so only the big questions get markets. rivals settles from public data with no single resolver. two separate reads must agree on the result and its data hash, then a bonded dispute window runs, with a 2-of-3 time-locked backstop, and the rules are proven in lean 4. that opens the long tail, starting with the fpl mini-league: 11m+ players, and no venue will ever list "does rob top our league this week".

**live on solana devnet:** trades, volume and fees on the pm-amm, read straight from the chain: [`traction.devnet.json`](https://rivals.seedlesslabs.xyz/traction.devnet.json) (`npm run traction:devnet`). outside wallets are counted apart from our own market-maker wallets.

**try it in 30 seconds:** open [rivals.seedlesslabs.xyz](https://rivals.seedlesslabs.xyz), tap "use a test wallet" (we send 0.01 devnet sol + 100 test usdc, no faucet), buy yes or no, open the trade on solscan.

| judges ask | rivals |
| --- | --- |
| real user + problem | fpl mini-leagues run on side bets in group chats. nobody can price them, nobody trusts one friend to settle them |
| works end to end | trade on devnet from the site; settlement (propose, dispute, finalize, claim) runs on a mainnet fork |
| why solana | a $1 bet needs near-zero fees and seconds to land; pm-amm, squads v4 and txline all live here |
| execution | own resolver program (pinocchio), 21 lean theorems in ci, outside check of the programs underneath |

## why the pm-amm

- **vs an order book:** a mini-league market is a few friends. no market maker, so a book sits empty. the pm-amm quotes from the first second.
- **vs lmsr and constant product:** both lose the most to arbitrage (lvr) when the price sits near 0 or 1, where a "who tops the week" price heads once matches start. the pm-amm keeps lvr uniform at any price ([paradigm, 2024](https://www.paradigm.xyz/2024/11/pm-amm)).
- **vs parimutuel:** no exit, and odds only exist at the end. we keep its good part: stakes in a pm-amm commitment vault set the launch odds, then the vault launches a pool you can trade in and out of.
- **time:** liquidity shrinks as `L0·sqrt(T−t)`, like a gameweek where the answer firms up as matches finish.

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

## our resolver program (live on devnet, fork-tested on mainnet state)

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

devnet (real chain, test usdc):

```
npm run list:devnet       # list a league's markets on devnet (bot key, devnet resolver config)
npm run traction:devnet   # read every pm-amm swap on our markets -> web/public/traction.devnet.json
RIVALS_NET=devnet npx tsx scripts/trade-devnet.ts <key.json> 0 yes 2   # one trade, same path as the page
```

`api/drip.ts` sends a new wallet 0.01 devnet sol + 100 test usdc once, so anyone trades from the page with no faucet.

keys live in `~/.rivals`, never in this repo.

## license

MIT, see `LICENSE`.
