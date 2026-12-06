# submission pack, solana perps & pm hackathon (main track + pm-amm track)

form: 5 steps, short description 280 chars, full description markdown 5000 chars. deadline 8 dec 22:00 wat, our submit sun 6 dec 22:00.

every surface opens with the same answer, so a judge has it in the first 10 seconds: **prediction markets only list what someone is trusted to settle. rivals settles from public data with no single resolver, which opens the long tail, starting with 11m+ fpl players.**

numbers: refresh with `npm run traction:devnet` right before submitting, then paste the new trades / volume / fees / wallets into the full description below. the site reads the same file live.

## name

rivals

## short description (280 max, 266 now)

prediction markets only list what someone is trusted to settle. rivals settles from public data with no single resolver, so any fpl mini-league becomes a live pm-amm market: two reads must agree, a bonded dispute window, rules proven in lean. trade it now on devnet.

## links

- live: https://rivals.seedlesslabs.xyz
- repo: https://github.com/seedless-labs/rivals
- demo video: https://rivals.seedlesslabs.xyz/demo.mp4
- technical video: https://rivals.seedlesslabs.xyz/tech.mp4
- on-chain numbers: https://rivals.seedlesslabs.xyz/traction.devnet.json
- resolver program: `B38V2uabLjisW8Ge4u8ws9g3LPPAx8z12C8rRv6rcu5S` (devnet live, mainnet fork-tested)

## full description (5000 max)

```markdown
## rivals: any question with public data becomes a market that settles itself

**how this makes prediction markets on solana better, easier and more useful:** a prediction market can only list what someone is trusted to settle, so today only the big questions get markets. rivals settles from public data with no single resolver: two separate reads must agree on the result and its data hash, then a bonded dispute window runs, with a 2-of-3 time-locked backstop, and the rules are proven in lean 4. that opens the long tail. first up is the fpl mini-league: 11m+ people play fantasy premier league, most of them in a private league with friends, and no venue will ever list "does rob top our league this week". rivals does, on the pm-amm, and it settles on its own.

**live now, on-chain:** 99 trades, 1,056.45 usdc volume and 21.14 usdc in fees on the pm-amm across 4 markets on solana devnet (test usdc, mainnet launch is costed and next). 26 of the wallets are our own market makers, counted apart; the one-tap test wallet for outside traders opened 2026-12-06, and the outside count is live on the site. every number is read from the chain by `npm run traction:devnet`, and every trade opens on solscan.

### the judge test
- **real user, real problem:** fpl mini-leagues already run on banter and side bets in group chats. nobody can price them, and nobody trusts one friend to settle. rivals prices them and settles them from fpl's own numbers.
- **working end to end:** open the site, tap "use a test wallet" (we drip 0.01 sol + 100 test usdc, no faucet, no install), buy yes or no on a real league, and watch it on solscan. settlement runs end to end on a mainnet fork: propose, dispute, finalize, claim.
- **why solana:** a $1 bet only works if the fee is near zero and the trade lands in seconds. the pm-amm, squads v4 and txline all live on solana, so the market, the backstop and the match proofs are on one chain.
- **execution:** our own resolver program (pinocchio), 21 lean theorems in ci with an axiom audit, and an outside check of the programs we sit on.

### why the pm-amm
- **order book:** a mini-league market is a few friends. there is no market maker, so a book sits empty. the pm-amm quotes a price from the first second.
- **lmsr and constant product:** both lose the most to arbitrage (lvr) when a price sits near 0 or 1, and a "who tops the week" price heads there fast once the matches start. the pm-amm keeps that loss uniform at any price (paradigm, moallemi and robinson, 2024).
- **parimutuel:** you can't exit, and the odds only exist at the end. we keep the good part: stakes in a pm-amm commitment vault set the launch odds, then the vault launches a pool you can trade in and out of until the deadline.
- **time:** liquidity shrinks as `L0·sqrt(T−t)`, matching a gameweek where the answer firms up as matches finish, so late trades move the price the way the news does.

### depth of the integration
markets are pm-amm bet vaults: commit, launch, swap, resolve, claim. the resolver of every vault is the pda of our program `rivals_resolver`, not a key. it checks the vault is a real pm-amm bet vault, takes a bonded proposal with the sha256 of the fpl data, and after the window it cpis pm-amm `resolve_bet_vault`, signing as its pda. the page trades through the same swap path (quote, 95% min-out) the scripts use, with the 2% fee split to the dao and the market creator.

### product today
- live site with practice picks (no wallet) and real devnet trading (test wallet in one tap)
- 4 markets per league: who tops the gameweek, head-to-head, captain 10+, the season race
- settle bot + independent checker: propose only after fpl marks the week finished and two reads hash the same
- resolver on devnet and fork-tested on mainnet state: both paths and six refusals

### proven, not just tested
lean 4, checked on every push: a resolve happens at most once and never changes, needs the bot and the checker to agree on side and data hash, never lands before close plus the lock, at most one live proposal per vault, nothing settles before a resolve. squads v4 rebuilds byte for byte from source. pm-amm's mainnet bytes don't reproduce from source, and we say so (`docs/EXTERNAL-CHECK.md`).

### why now, and after the hackathon
prediction markets are 0.04 to 0.19% of solana volume, and the big venues fight over the same headline questions. the long tail is where nobody competes, and fpl alone is 11m players in a 38-week season. next: mainnet launch of the first league, one-click "open markets for my league" for any league owner with the creator half of the fee going to them, then other public-data games (fantasy nba, chess.com clubs).
```

## pm-amm track answers, in their order

| criterion | where it's answered | the one line |
| --- | --- | --- |
| traction | "live now, on-chain" | trades, volume and fees on the pm-amm, read from chain, outside wallets split from ours |
| why the pm-amm | "why the pm-amm" | a few friends can't fill an order book; lmsr/cpmm bleed at extreme prices; parimutuel can't exit |
| narrative | first paragraph + "why now" | only trusted-to-settle questions get markets; we make the long tail settle itself |
| depth of integration | "depth of the integration" | every bet vault's resolver is our program's pda, which cpis `resolve_bet_vault` |
| product today | "product today" | live site, one-tap test wallet, real devnet trades, settle path fork-tested |
| standalone potential | "why now, and after the hackathon" | 38-week season, any league owner opens markets, creator fee goes to them |

## submit checklist

1. `npm run traction:devnet`, paste fresh numbers
2. merge the PR, production deploy
3. submit the 5-step form (both tracks), then reply under the hackathon launch post
