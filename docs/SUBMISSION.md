# submission pack, solana perps & pm hackathon

Form: 5 steps, short description 280 chars, full description markdown 5000 chars. Deadline 8 Dec 22:00 WAT, our submit Sun 6 Dec 22:00.

$0 entry: nothing on mainnet costs us money. Judges try it free (practice picks, no wallet) and see settlement run end to end on a mainnet fork. Mainnet launch is the next step, costed in `docs/DEMO.md`.

Video: https://rivals.seedlesslabs.xyz/demo.mp4 (55s, captioned, also in `web/public/demo.mp4`).

## name

rivals

## short description (280 max)

bet on your fpl mini-league. paste a league id, get yes/no markets on who tops the gameweek. a market settles once, only after two independent fpl reads agree and a 2h dispute window closes, proven in lean. try it free now, no wallet.

## links

- live: https://rivals.seedlesslabs.xyz
- repo: https://github.com/seedless-labs/rivals
- demo video: https://rivals.seedlesslabs.xyz/demo.mp4
- technical video: https://rivals.seedlesslabs.xyz/tech.mp4 (91s: architecture, resolver, dispute path, lean proofs, dependency check)
- resolver program (fork-tested, mainnet next): `B38V2uabLjisW8Ge4u8ws9g3LPPAx8z12C8rRv6rcu5S`

## full description (5000 max)

```markdown
## rivals: bet on your fpl mini-league, settled by rules nobody can bend

11m+ people play fantasy premier league, and most of them sit in a mini-league with friends. the banter is already there. rivals puts a live price on it.

**the guarantee:** a market resolves once and never changes. it resolves only after two separate processes read fpl on their own and agree on the answer and the data hash, and only after a 2h dispute window closes. that is machine-checked in lean 4 on every push, not just tested.

### try it in 60 seconds, free

open rivals.seedlesslabs.xyz, paste any classic league id (or use the demo league), and make practice picks. no wallet, no money. you get the same markets and odds, and your picks settle from fpl's own numbers when the gameweek ends.

### the markets

- **gw_top**: does this manager top the league this gameweek
- **h2h**: does manager a beat manager b this gameweek, net of transfer hits
- **captain10**: does the captain score 10+ raw points
- **season_above**: is manager a above manager b on season points after a set gameweek

### how a market settles

markets run on pm-amm. the resolver is our own program, `rivals_resolver` (pinocchio), whose PDA is the only key that can resolve a bet vault:

1. **propose**: anyone posts the result with a bond plus the sha256 of the fpl data it used. the program checks the vault is a real pm-amm bet vault it resolves.
2. **dispute**: anyone who disagrees posts a matching bond inside the window. the claim freezes.
3. **finalize**: if nobody disputes, anyone calls finalize after the window. the program CPIs pm-amm `resolve_bet_vault`, signing with its PDA, and returns the bond.
4. **decide**: a disputed claim goes to a 2-of-3 squads v4 vault with a 2h lock as backstop. whoever was right takes both bonds.

our settle bot only proposes once fpl marks the gameweek `finished` and `data_checked` and two reads past the cache hash the same. a second process, the checker, rebuilds the result from its own reads and refuses anything that doesn't byte-match. we forged a side to test it: refused.

### proven, not just tested

lean 4 proofs in `lean/`, checked in ci with an axiom audit (only lean's three standard axioms, no `sorry`). for any order of actions:

1. a resolve happens at most once and never changes
2. it needs the bot and the checker to each derive the same side and data hash
3. it never lands before trading close plus the lock
4. a bet vault has at most one live proposal
5. nothing settles before a resolve

we also checked the programs underneath, unofficially: squads v4 rebuilds byte for byte from source and its execute rules are proven; pm-amm's resolve-once and payouts-never-exceed-the-pool are proven on its source, but its mainnet bytes don't reproduce, and we say so (`docs/EXTERNAL-CHECK.md`).

### run against mainnet state, at $0

everything runs on a surfpool fork of solana mainnet with the real pm-amm, squads and txline programs:

- vault, commits, launch, trade, settle and claim on pm-amm
- `rivals_resolver` deployed: the undisputed path, the disputed path through squads, and six refusals (stranger init, a vault we don't resolve, early finalize, a second claim, finalizing a disputed claim, decide by a non-backstop)
- the squads lifecycle: propose, forged side refused, 2/3 approve, execute blocked inside the lock, execute after it
- txline `validate_stat_v4` match proofs against the live mainnet program
- a costed dry run of the mainnet launch: one market for under 1 SOL

### stack

typescript, @solana/web3.js, @pm-amm/sdk, pinocchio (rust) for the resolver, squads v4, lean 4, vite, vercel edge proxy for fpl (fpl blocks most cloud ips). keys load from disk at runtime, the repo holds none.

### next

1. deploy `rivals_resolver` to mainnet and open the first real league market
2. one-click "open markets for my league" for any league owner
3. a public settle feed: every claim, its fpl hash and the window countdown
```

## demo video script (~90s, cedar voice)

Record desktop Chrome at rivals.seedlesslabs.xyz plus one terminal. Never show any wallet seed.

| t | screen | voiceover |
| --- | --- | --- |
| 0:00 | landing, demo league loaded | your fpl mini-league already has the banter. rivals puts a price on it. |
| 0:08 | paste league id, table fills | paste any league id. rivals reads the table and the live gameweek. |
| 0:18 | practice pick on gw top, price shown | every market is yes or no. try it free, no wallet. |
| 0:30 | how it settles tab | the hard part is settling fairly. so a market resolves once, and only when two separate readers agree on the fpl data. |
| 0:45 | terminal: `npm run fork:resolver`, propose → finalize, then refusals scroll | this is our resolver on a mainnet fork. propose with a bond and a data hash. dispute, or finalize after the window. bad calls get refused. |
| 1:05 | terminal: settle-fork, dispute path | we posted a wrong result. the checker disputed it, and the right side won. |
| 1:15 | lean ci runs green, what Proofs.lean proves | and the rules are proven in lean on every push. |
| 1:25 | end card: rivals.seedlesslabs.xyz | rivals. bet your mates, settled by rules nobody can bend. |

## submit checklist

1. merge this PR
2. record video, done, served from the site
3. flip repo public
4. submit the 5-step form, then reply under the hackathon launch post
