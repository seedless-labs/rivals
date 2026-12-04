# external check: pm-amm and squads v4

our own independent check of the two programs rivals depends on. unofficial: not an audit, and neither team has reviewed it. two parts: rebuild the program from source and compare it with the bytes on mainnet, then model the few rules rivals relies on in lean and prove them.

## 1. byte rebuilds

`scripts/verify-builds.sh` clones each repo at a pinned commit, builds it in the solana foundation's verifiable-build docker image with `solana-verify` 0.6.1, and compares `solana-verify get-executable-hash` with `get-program-hash` on mainnet. it wipes `target/` first: a stale `target/` silently reuses the last build and gives the same hash for every image.

| program | mainnet id | commit | image | on-chain hash | rebuilt hash | result |
|---|---|---|---|---|---|---|
| squads v4 | `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` | `64af733` (19 nov 2024) | 1.18.16 | `d48660…2fac` | `d48660…2fac` | **match** |
| pm-amm | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | `d5b407b` (15 oct 2026) | 3.1.14 | `dab7ae…b835` | `bef00f…0099` | **no match** |

**squads.** the program is frozen (no upgrade authority), last deployed at slot 302582236 (20 nov 2024). commit `64af733` on main reproduces it byte for byte, and the program source is unchanged from there to `8ba270d` (the release merge of 22 nov 2024). note: osec's verify registry still points at the older `3742e55` (jan 2024) and reports the program as not verified. `3742e55` does not reproduce the mainnet bytes on any of the 1.16 or 1.17 images we tried; `64af733` does.

**pm-amm.** not reproducible in any standard image we tried:
- 3.0.14 (the `Anchor.toml` version): fails, the lockfile pins `base64ct` 1.8.3, which needs cargo edition 2024 and that image's cargo is 1.84.
- 3.1.2 to 3.1.14: builds, all give the same `.so` of 1,513,024 bytes. pm-amm's `MAINNET.md` logs 1,513,072 bytes (`cd12a8a7…`) for this deploy, so it is 48 bytes off.
- 4.3.0: builds, 1,387,336 bytes.
- 2.3.13: fails.

the deploy slot in `MAINNET.md` (457158853) is the program's last deploy slot, and the program source at `d5b407b` is the 15 oct fix that deploy records, so the commit is right. the most likely cause is a local, non-docker build. so: the source we modelled is very likely what runs, but we cannot prove it from bytes. pm-amm is upgradeable by a single key (`2TBg…pUpv7`), and its own `MAINNET.md` says that key can replace the program. it is not osec-verified.

## 2. lean models

`lean/Rivals/External/`, built in ci with the rest of `lean/`. every guard cites the rust line it copies. `lean/Rivals/Axioms.lean` pins each theorem to lean's standard axioms, no `sorry`.

**pm-amm** (`PmAmm.lean`, commit `d5b407b`)
- `resolve_needs_authority`, `resolve_needs_expiry`: only the market authority resolves, and never before `end_ts` (`resolve_market.rs:16,32`).
- `resolve_at_most_once`, `winning_fixed`: a resolved market can never be resolved again, so the winning side never changes (`resolve_market.rs:31`).
- `paid_le_pool`: any sequence of `claim_bet` calls, with any stakes, even ones no position holds, pays out at most the vault's pool (`state.rs:893` `bet_payout`, `claim_bet.rs:56-58`). the floored share plus the final sweep can never overdraw. the invariant is `paid ≤ pool` and `paid × basis ≤ pool × claimed` until the basis is fully claimed. covers the voided path too: same function, basis = total stake.

**squads v4** (`Squads.lean`, commit `64af733`, the bytes on mainnet)
- `execute_needs_threshold`: a vault transaction executes only after `threshold` distinct members with the vote permission approved it.
- `execute_needs_lock`: only after the time lock has fully elapsed since approval.
- `execute_needs_executor`, `execute_at_most_once`: only a member with the execute permission, and at most once.
- `execute_ignores_config`, stated on purpose: execute reads neither the threshold nor the stale index, so an approved proposal still executes after the multisig changes. squads documents this as intended (`vault_transaction_execute.rs:77-78`). rivals' multisig has no config authority, so members and threshold never change; if that ever changes, cancel pending proposals when a signer is removed.

## what this does not cover

- the pm-amm swap and lp curve, accrual rounding, group markets, token transfers.
- squads reject and cancel votes, config transactions, batches, spending limits, the cpi itself.
- the rust compiler, anchor, and the solana runtime. amounts are modelled as unbounded naturals; pm-amm builds with `overflow-checks = true`.
- that pm-amm's mainnet bytes come from `d5b407b` (see above).

run it: `./scripts/verify-builds.sh` (docker, `solana-verify`, about 10 min on apple silicon) and `cd lean && lake build`.
