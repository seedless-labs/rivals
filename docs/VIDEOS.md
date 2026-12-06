# videos

both videos open with the same 15-second card, so a judge has the answer before any demo starts. then the existing captioned cut runs.

## the 15-second open (both videos)

| t | on screen |
| --- | --- |
| 0:00 | prediction markets only list what someone is trusted to settle. so only the big questions get one. |
| 0:05 | rivals settles from public data. no single resolver: two reads must agree, a bonded dispute window, rules proven in lean. |
| 0:10 | live on the pm-amm, solana devnet: the trades, volume and fees from `traction.devnet.json`, outside wallets counted apart from ours |

## demo video (`web/public/demo.mp4`)

open card, then the 55s product cut: find a league, practice pick, how it settles, the resolver on a mainnet fork, lean ci, end card.

judge checklist by 0:30: real user (fpl mini-leagues), the problem (nobody can price or fairly settle them), it works (live trade), why solana ($1 bets need near-zero fees).

## technical video (`web/public/tech.mp4`)

open card, then the 91s technical cut: architecture, `rivals_resolver` propose / dispute / finalize / decide, the dispute path, lean proofs, the outside check of squads and pm-amm.

## rebuild

`scripts/video-open.sh` renders the card from the live numbers and prepends it to both cuts (ffmpeg, 1920x1080, 30fps, 96k audio to match). originals are kept as `*-cut.mp4`.
