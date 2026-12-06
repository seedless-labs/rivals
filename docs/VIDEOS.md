# videos

both videos are one voiced, captioned cut over live product footage: no text card. the voice answers the judging brief as the product is used.

## demo (2:11) · `rivals.seedlesslabs.xyz/demo.mp4`

| t | voice |
| --- | --- |
| 0:00 | prediction markets only list what someone is trusted to settle. so the big questions get markets, and your fpl mini-league never does. |
| 0:08 | rivals fixes that. eleven million people play fantasy premier league, most of them in a private league with friends. paste the league id, and every gameweek gets its own markets. |
| 0:20 | who tops the week, head to head, captain ten plus, the season race. each one is a pm-amm market, live on solana devnet. |
| 0:30 | no install, no faucet. tap use a test wallet, and we drip it devnet sol and a hundred test usdc. |
| 0:38 | buy yes on abc topping the week. the price moves straight away. that's a real swap on the pm-amm, and it lands in seconds. |
| 0:47 | here it is on the solana explorer. fees this low are why a five dollar bet between mates works on solana. |
| 0:55 | why the pm-amm? a league market is a few friends, so an order book sits empty. lmsr and constant product leak the most near zero or one. parimutuel won't let you sell. the pm-amm quotes from the first trade, and you can exit any time. |
| 1:14 | the numbers, read from the chain. ninety nine trades, a thousand and fifty six usdc volume, twenty one usdc in fees, across twenty six wallets. |
| 1:25 | settling is the hard part. we wait until fpl marks the week final. two separate readers must agree on the result and a hash of the data. then anyone can dispute for two hours, with a bond. |
| 1:39 | our resolver program is live on devnet. its pda is the only key that can resolve these pm-amm vaults. |
| 1:47 | we posted a wrong result on purpose. refused. |
| 1:51 | and the rules are proven in lean, on every push. |
| 1:57 | we built all of this from zero during the hackathon. next is mainnet, where any league owner opens markets and earns the creator fee. rivals. call it before your mates do. |

## tech (2:11) · `rivals.seedlesslabs.xyz/tech.mp4`

| t | voice |
| --- | --- |
| 0:00 | this is how rivals settles a market, and why you can trust it. everything you'll see is on chain or in the repo. |
| 0:07 | three programs. pm-amm holds the money and runs trading. our resolver, written in pinocchio, holds the resolve key through its pda. and a two of three squads vault is the backstop. |
| 0:20 | why the pm-amm. it keeps arbitrage loss the same at every price, where lmsr and constant product leak most near the edges. and liquidity shrinks as the deadline nears, just like a gameweek firming up as the matches finish. |
| 0:37 | every market is a pm-amm bet vault. commits set the launch odds, then launch, swap, resolve and claim. the page trades through the same swap path as our scripts, with a ninety five percent minimum out. |
| 0:51 | off chain, a settle bot and a separate checker read fpl on their own. they wait for finished and data checked, then hash the exact bytes they used. |
| 1:01 | anyone proposes with a bond and that hash. if nobody disputes for two hours, anyone can finalize. the program signs as its pda, calls resolve bet vault on the pm-amm, and returns the bond. |
| 1:15 | a dispute freezes the claim. the squads vault decides behind a time lock, and the right side takes both bonds. |
| 1:22 | bad paths fail on chain. a stranger init, a vault we don't resolve, an early finalize, a second claim. |
| 1:30 | twenty one lean theorems, checked in ci with an axiom audit. a market resolves at most once, never changes, needs both readers, and never lands before the lock. |
| 1:41 | and it's live. the resolver is deployed on devnet, with ninety nine trades on the pm-amm so far, read from the chain. |
| 1:51 | we also checked what we build on. squads rebuilds byte for byte from source. pm-amm's mainnet bytes don't reproduce, and we say so. |
| 2:00 | mainnet costs under one sol per market, and it's the next step. rivals. settled by rules nobody can bend. |
