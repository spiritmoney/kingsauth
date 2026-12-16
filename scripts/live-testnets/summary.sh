#!/usr/bin/env bash
# Reads every *.status file in the directory given as $1 and decides whether
# the run tested anything.
#   - No chain ran: prints the reason, fails.
#   - Some ran: passes, with the skipped chains listed first.
# Writes ran=<count> to $GITHUB_OUTPUT and the report (markdown) to
# $GITHUB_STEP_SUMMARY, or to stdout when that is not set.
set -u
dir="${1:?usage: summary.sh <status dir>}"
out="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
ran=0; skipped=""
shopt -s nullglob
for f in "$dir"/*.status "$dir"/*/*.status; do
  chain="$(basename "$f" .status)"
  line="$(head -n1 "$f")"
  if [ "$line" = "ran" ]; then ran=$((ran + 1)); else skipped="$skipped- $chain: ${line#skipped: }"$'\n'; fi
done
echo "ran=$ran" >> "${GITHUB_OUTPUT:-/dev/null}"
if [ "$ran" -eq 0 ]; then
  msg="Nothing was tested: add TESTNET_FUNDER_KEY and at least one <CHAIN>_RPC_URL secret."
  { echo "## $msg"; [ -n "$skipped" ] && { echo; echo "Skipped:"; printf '%s' "$skipped"; }; } >> "$out"
  echo "::error title=Nothing was tested::$msg"
  exit 1
fi
{
  if [ -n "$skipped" ]; then echo "## Skipped chains"; echo; printf '%s' "$skipped"; echo; fi
  echo "$ran chain(s) were tested."
} >> "$out"
