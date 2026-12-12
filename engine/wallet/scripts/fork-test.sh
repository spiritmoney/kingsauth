#!/usr/bin/env bash
# Runs the smart account tests against a fork of Base Sepolia: anvil forks
# the chain at its latest block, so the Safe, the Safe4337Module and the
# EntryPoint are the ones deployed there, not local copies. The tests
# check the deployed code against Safe's published hashes, deploy a Safe
# on first send through a stand-in bundler, and send again.
#
# Usage: scripts/fork-test.sh <Base Sepolia RPC address>   (needs anvil)
#
# Tests for other chains (session keys need Ethereum Sepolia) skip on this
# fork; run the script with an Ethereum Sepolia RPC address to cover them.
set -euo pipefail
rpc=${1:?give a Base Sepolia (or Ethereum Sepolia) RPC address}
cd "$(dirname "$0")/.."
KINGSAUTH_FORK_RPC=$rpc go test -count=1 -v ./safe ./service \
  -run 'TestPublishedCode|TestDeployOnFirstSend|TestSessionKey|TestSmartAccountSends|TestBundlerChecksAndReceipts|TestSessionKeys|TestSessionRevoke' 2>&1 |
  grep -E '^(=== RUN|--- |ok|FAIL|PASS)|skip'
