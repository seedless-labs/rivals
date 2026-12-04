# submission pack, solana perps & pm hackathon

Form: 5 steps, short description 280 chars, full description markdown 5000 chars. Deadline 8 Dec 22:00 WAT, our submit Sun 6 Dec 22:00.

Fill after launch: `<MARKET>` (from `web/public/markets.mainnet.json`), `<VIDEO>`, `<RESOLVER>`.

## name

rivals

## short description (280 max)

prediction markets on your fpl mini-league. paste a league id, trade yes/no on who tops the gameweek. runs on pm-amm, resolves through a 2-of-3 squads vault with a 2h lock, and every resolve carries a hash of the fpl data. time-locked multisig, anyone can check the proof.

## links

- live: https://rivals.seedlesslabs.xyz
- repo: https://github.com/seedless-labs/rivals
- demo video: `<VIDEO>`
- mainnet market: https://solscan.io/account/`<MARKET>`
- resolver vault: https://solscan.io/account/`<RESOLVER>`

## full description (5000 max)

```markdown
## rivals: prediction markets on your fpl mini-league

11m+ people play fantasy premier league, and most of them sit in a mini-league with friends. the banter is already there. rivals puts a live price on it.

paste a classic league id. rivals reads the league and opens yes/no markets on it:

- **gw_top**: does this manager top the league this gameweek (a shared top counts)
- **h2h**: does manager a beat manager b this gameweek, net of transfer hits
- **captain10**: does the captain score 10+ raw points
- **season_above**: is manager a above manager b on season points after a set gameweek

prices move as match points land. the league table, live scores and your position sit on one page.

### live on mainnet

rivals.seedlesslabs.xyz runs against solana mainnet. the demo market is a real pm-amm market on a real league, seeded by the bot on both sides. connect a wallet, buy yes or no with usdc, watch the price move.

### no custom programs

rivals deploys nothing. it composes three live mainnet programs:

1. **pm-amm** for the markets. stakes in a commitment vault set the launch odds, so the crowd seeds the price, then the market trades on the amm.
2. **squads v4** as the only key that can resolve. a 2-of-3 vault (bot, checker, owner) with a 2h time lock and no config authority, so members, threshold and lock are frozen at creation.
3. **txline** `validate_stat_v4` for match facts, verified onchain against the live program.

### how a market settles

1. the bot waits until fpl marks the gameweek `finished` and `data_checked`, then takes two reads past the proxy cache. they must hash the same.
2. it proposes the resolve through squads. the proposal carries a memo with the sha256 of the fpl data it decided on.
3. the checker, a second process with its own key, rebuilds the transaction from its own fpl reads and byte-matches it. no match, no approval. we tested a forged side: the checker refused it.
4. 2 of 3 approve. execute is blocked inside the 2h lock. the lock is the dispute window: the owner can reject during it.
5. after the lock, execute resolves the market and holders claim.

anyone can take the memo hash, pull the same fpl endpoint and check it. time-locked multisig, anyone can check the proof.

### proven in lean

the settle bot's rules are machine-checked in lean 4 on every push (`lean/`). for any order of actions: a resolve happens at most once and never changes, it needs the bot and the checker to each derive the same answer and data hash on their own, it never lands before trading close plus the 2h lock, a bet vault has at most one live proposal, and nothing settles before a resolve. we also checked the two programs underneath, independently and unofficially: squads v4 rebuilds byte for byte from source and its execute rules are proven; pm-amm's resolve-once and bet payouts never exceeding the pool are proven on its source, but its mainnet bytes do not reproduce, so we say so (`docs/EXTERNAL-CHECK.md`).

### tested

all of it ran on a surfpool mainnet fork at $0 before a cent went to mainnet:

- vault, commits, launch, trade, settle and claim on pm-amm
- the full squads lifecycle: propose, a forged side refused, 2/3 approve, execute blocked inside the lock, execute after it
- the txline proof against the live mainnet program
- fpl reads through our edge proxy (fpl blocks most cloud ips, the proxy sends a browser user agent and caches)
- a costed dry run of the mainnet launch, so the funding ask was measured, not guessed

### stack

typescript, @solana/web3.js, @pm-amm/sdk, squads v4, anchor client for txline, vite web app, vercel edge proxy for fpl. keys load from disk at runtime, the repo holds none.

### what's next

- one-click "open markets for my league" so any league owner can launch, not just the bot
- more market kinds: chip usage, transfer hits, bench points
- a settle feed page that shows every proposal, its hash and the lock countdown
```

## demo video script (~2 min, cedar voice)

Record on desktop Chrome at rivals.seedlesslabs.xyz, wallet = test wallet, never the codex wallet seed on screen.

| t | screen | voiceover |
| --- | --- | --- |
| 0:00 | landing, league 1757 loaded | your fpl mini-league already has the banter. rivals puts a price on it. |
| 0:10 | paste league id, table fills | paste a league id. rivals reads the table and the live gameweek. |
| 0:20 | market card, gw top, yes price | every market is yes or no. this one: does the leader top gameweek 14. |
| 0:35 | connect wallet, buy yes $0.50, price ticks | buy with usdc. the price moves. it's a pm-amm market on mainnet, no custom program. |
| 0:55 | solscan: market account | here's the market onchain. |
| 1:05 | settlement panel, resolver vault | who resolves it? a squads vault. two of three keys, a two hour lock. |
| 1:20 | terminal: settle-fork run, checker refuses forged side | the bot proposes with a hash of the fpl data. the checker rebuilds it from its own reads. a forged side gets refused. |
| 1:40 | proposal memo with sha256, lock countdown | the lock is the dispute window. anyone can check the hash. |
| 1:50 | end card: rivals.seedlesslabs.xyz | rivals. time-locked multisig, anyone can check the proof. |

The terminal shot (1:20) comes from `npm run settle-fork` on the fork, recordable today.

## after funding, in order

1. `LEAGUE=1757 GW=14 COUNT=1 npm run list:mainnet` (before GW14 first kickoff, 5 Dec 12:30Z)
2. PR `web/public/markets.mainnet.json`, Vercel ships it
3. start `settle:mainnet` bot + checker
4. one real buy from the test wallet, record the video
5. fill `<MARKET>` `<VIDEO>` `<RESOLVER>` above, flip repo public, submit, reply under the hackathon post
