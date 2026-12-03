# going live on mainnet

rivals.seedlesslabs.xyz is built for mainnet and reads `web/public/markets.mainnet.json`. No file, no markets: the league table still works, the market cards stay empty. One run of `list:mainnet` creates the markets and writes that file.

## cost (measured, dry run 1 Dec 2026, league 1757, gw 14, 4 markets, $1 a side)

| what | amount |
| --- | --- |
| bot SOL spent (rent for 4 bet vaults, 4 markets, mints, pools, the 2-of-3 squads resolver, fees) | 0.2020 SOL |
| bot USDC account rent (made by the fork cheatcode in the dry run, real on mainnet) | 0.0021 SOL |
| settle buffer (squads proposals, approvals, execute, claims) | 0.0100 SOL |
| seed liquidity, yes and no on 4 markets | 8.00 USDC |

Bot wallet `BLwcrSbkwnUESWV2GuY5LMKw1rvV62rkbVJmxAij1YoP` holds 0.0125 SOL. It needs **0.21 SOL and 8 USDC** on top.

The seed comes back: the bot holds both sides of every market, so it redeems at settlement.

## launch plan: 1 market (dry run 2 Dec 2026, `COUNT=1`, gw14 top, $1 a side)

| what | amount |
| --- | --- |
| bot SOL spent (vault, market, mints, pool, resolver, fees) | 0.0524 SOL |
| bot USDC account rent | 0.0021 SOL |
| settle buffer | 0.0100 SOL |
| seed liquidity | 2.00 USDC |

Bot holds 0.0125 SOL, so the ask is **0.053 SOL and 2 USDC**. Launch with `LEAGUE=1757 GW=14 COUNT=1 npm run list:mainnet`.

## steps

1. Dry run, $0. Re-check the cost before every funding ask:
   ```
   npm run fork:dry                       # spare surfpool on :8999, leaves :8899 alone
   LEAGUE=1757 GW=14 npm run list:dry     # prints DRY COST, writes ~/.rivals/markets.dry.json
   ```
2. Fund the bot wallet with the amounts above.
3. Launch. Creates the resolver (first run only, writes `~/.rivals/squads.mainnet.json`), 4 markets, the registry:
   ```
   LEAGUE=1757 GW=14 npm run list:mainnet
   ```
4. Ship the registry: commit `web/public/markets.mainnet.json` through a PR. The Vercel build serves it.
5. Run the settle bot. It re-reads the registry every pass, so new markets need no restart:
   ```
   npm run settle:mainnet -- --role bot
   npm run settle:mainnet -- --role checker   # second process, second key
   ```

## guards

- `list:mainnet` refuses without `RIVALS_CONFIRM=yes` (the script sets it, typing the command is the confirm).
- A missing mainnet resolver throws, it is never recreated silently. `createResolver` refuses if the squads file exists.
- Dry mode refuses `:8899` and any non-fork net, and only ever writes `squads.dry.json` and `markets.dry.json`.
- Keys load from `~/.rivals` at runtime. Nothing in this repo holds a key.
