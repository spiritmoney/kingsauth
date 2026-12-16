#!/usr/bin/env bash
# Decides whether one chain runs, and writes down what it decided.
# Reads: CHAIN_KEY, PREFIX, WANTED (comma list or empty), TESTNET_FUNDER_KEY, RPC_URL.
# Writes: run=true|false to $GITHUB_OUTPUT, and "$STATUS_DIR/$CHAIN_KEY.status"
# holding "ran" or "skipped: <reason>". The summary job reads those files.
set -u
STATUS_DIR="${STATUS_DIR:-status}"
mkdir -p "$STATUS_DIR"
run=true
reason=""
if [ -n "${WANTED:-}" ] && ! echo ",${WANTED}," | tr -d ' ' | grep -q ",${CHAIN_KEY},"; then
  run=false; reason="not asked for in this run"
elif [ -z "${TESTNET_FUNDER_KEY:-}" ]; then
  run=false; reason="the TESTNET_FUNDER_KEY secret is not set"
elif [ -z "${RPC_URL:-}" ]; then
  run=false; reason="the ${PREFIX}_RPC_URL secret is not set"
fi
if [ "$run" = true ]; then
  echo "ran" > "$STATUS_DIR/$CHAIN_KEY.status"
else
  echo "skipped: $reason" > "$STATUS_DIR/$CHAIN_KEY.status"
  echo "::notice title=$CHAIN_KEY skipped::$reason."
fi
echo "run=$run" >> "${GITHUB_OUTPUT:-/dev/null}"
