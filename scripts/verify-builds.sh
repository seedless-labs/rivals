#!/usr/bin/env bash
# Rebuild pm-AMM and Squads v4 from source in solana-verify's Docker image and
# compare the hash with the program bytes live on mainnet.
# Unofficial, independent check. Needs: docker, solana-verify, git, solana CLI optional.
set -euo pipefail

WORK="${WORK:-$HOME/rivals-ext}"
RPC="${RPC:-https://api.mainnet-beta.solana.com}"
mkdir -p "$WORK"

check() { # name repo commit subdir library program_id solana_version
  local name=$1 repo=$2 commit=$3 sub=$4 lib=$5 pid=$6 sv=$7
  local dir="$WORK/$name"
  [ -d "$dir/.git" ] || git clone -q "$repo" "$dir"
  git -C "$dir" checkout -q "$commit"
  rm -rf "$dir/$sub/target"  # a stale target/ silently reuses the last build
  echo "== $name @ $commit"
  local onchain
  onchain=$(solana-verify get-program-hash -u "$RPC" "$pid")
  echo "on-chain: $onchain"
  (solana-verify build --library-name "$lib" \
      --base-image "solanafoundation/solana-verifiable-build:$sv" "$(cd "$dir/$sub" && pwd)") >"$WORK/$name.build.log" 2>&1 \
    || { echo "build FAILED, see $WORK/$name.build.log"; return 0; }
  local built
  built=$(solana-verify get-executable-hash "$dir/$sub/target/deploy/$lib.so")
  echo "rebuilt:  $built"
  [ "$onchain" = "$built" ] && echo "MATCH" || echo "MISMATCH"
}

check pm-amm https://github.com/sparkfun-labs/pm-amm d5b407b anchor pm_amm \
  GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y 3.1.14  # 3.0.14 (Anchor.toml) cannot parse the lockfile; no image reproduces it
check squads-v4 https://github.com/Squads-Protocol/v4 64af733 . squads_multisig_program \
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf 1.18.16  # deployed 20 Nov 2024, Anchor.toml solana 1.18.16
