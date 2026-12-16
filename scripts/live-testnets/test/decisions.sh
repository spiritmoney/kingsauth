#!/usr/bin/env bash
# Tests the decision steps of .github/workflows/live-testnets.yml without GitHub.
set -u
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
bad=0
check() { if [ "$2" != "$3" ]; then echo "FAIL: $1 (wanted '$3', got '$2')"; bad=1; else echo "ok: $1"; fi; }

gate() { # chain wanted funder rpc -> prints run=
  rm -rf "$tmp/g"; GITHUB_OUTPUT="$tmp/o"; : > "$tmp/o"
  CHAIN_KEY="$1" PREFIX="$(echo "$1" | tr 'a-z-' 'A-Z_')" WANTED="$2" TESTNET_FUNDER_KEY="$3" RPC_URL="$4" STATUS_DIR="$tmp/g" GITHUB_OUTPUT="$tmp/o" "$here/gate.sh" >/dev/null
  cat "$tmp/o"
}
check "runs with a key and an address" "$(gate base-sepolia "" k u)" "run=true"
check "skips with no funder key" "$(gate base-sepolia "" "" u)" "run=false"
check "skips with no address" "$(gate base-sepolia "" k "")" "run=false"
check "skips a chain not asked for" "$(gate base-sepolia "polygon-amoy" k u)" "run=false"
check "runs a chain that is asked for, with spaces" "$(gate base-sepolia "polygon-amoy, base-sepolia" k u)" "run=true"
check "names the missing secret" "$(gate polygon-amoy "" k "" >/dev/null; cat "$tmp/g/polygon-amoy.status")" "skipped: the POLYGON_AMOY_RPC_URL secret is not set"

summ() { GITHUB_OUTPUT="$tmp/so"; : > "$tmp/so"; GITHUB_STEP_SUMMARY="$tmp/sum"; : > "$tmp/sum"; export GITHUB_OUTPUT GITHUB_STEP_SUMMARY; "$here/summary.sh" "$tmp/s" >/dev/null 2>&1; echo $?; }
rm -rf "$tmp/s"; mkdir -p "$tmp/s"
echo "skipped: the BASE_SEPOLIA_RPC_URL secret is not set" > "$tmp/s/base-sepolia.status"
echo "skipped: not asked for in this run" > "$tmp/s/polygon-amoy.status"
check "nothing ran: the summary fails" "$(summ)" "1"
check "nothing ran: says so" "$(grep -c 'Nothing was tested: add TESTNET_FUNDER_KEY and at least one <CHAIN>_RPC_URL secret.' "$tmp/sum")" "1"
check "nothing ran: ran=0" "$(cat "$tmp/so")" "ran=0"
rm -rf "$tmp/s"; mkdir -p "$tmp/s"
check "no status files at all: fails" "$(summ)" "1"

mkdir -p "$tmp/s/status-ethereum-sepolia"
echo ran > "$tmp/s/status-ethereum-sepolia/ethereum-sepolia.status"
echo "skipped: the BNB_TESTNET_RPC_URL secret is not set" > "$tmp/s/bnb-testnet.status"
check "some ran: the summary passes" "$(summ)" "0"
check "some ran: skipped chains come first" "$(head -n1 "$tmp/sum")" "## Skipped chains"
check "some ran: the skipped chain is listed" "$(grep -c '^- bnb-testnet: the BNB_TESTNET_RPC_URL secret is not set' "$tmp/sum")" "1"
check "some ran: ran=1" "$(cat "$tmp/so")" "ran=1"
rm -rf "$tmp/s"; mkdir -p "$tmp/s"; echo ran > "$tmp/s/base-sepolia.status"
check "all ran: passes, no skipped heading" "$(summ; grep -c 'Skipped' "$tmp/sum")" "$(printf '0\n0')"
exit $bad
