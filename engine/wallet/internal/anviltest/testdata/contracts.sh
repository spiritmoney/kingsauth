#!/usr/bin/env bash
# Rebuilds contracts.json: the runtime code of the audited contracts the
# smart account uses, keyed by the address each has on every chain. The
# local chain test puts them in place with anvil_setCode.
#
# The code comes from the npm releases of the contracts, not from source:
#   @safe-global/safe-contracts@1.4.1
#   @safe-global/safe-4337@0.3.0
#   @account-abstraction/contracts@0.7.0
# Contracts with constructor values (the EntryPoint and its SenderCreator,
# the Safe4337Module) are deployed on a scratch anvil first and their code
# read back. The test checks the published code hashes of the others.
#
# The AllowanceModule v0.1.0 (session keys) has no npm build: it is
# compiled from Safe's source (safe-global/safe-modules,
# modules/allowances/contracts: AllowanceModule.sol, Enum.sol,
# SignatureDecoder.sol) with solc 0.7.6 and the optimizer at 200 runs, as
# that project's hardhat config does. Give the folder holding those files
# and a solc-0.7.6 binary as the second argument.
#
# Usage: contracts.sh <node_modules folder> <allowance source folder>
#   (needs anvil, cast, python3)
set -euo pipefail
nm=${1:?give the node_modules folder that has the three packages}
allow=${2:?give the folder with the AllowanceModule source and solc-0.7.6}
out=$(cd "$(dirname "$0")" && pwd)/contracts.json
port=8599
anvil --port $port --silent & pid=$!
trap 'kill $pid' EXIT
sleep 1
rpc=http://127.0.0.1:$port
from=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266  # anvil's first account, unlocked
art() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" "$1" "$2"; }
deploy() { cast send --rpc-url $rpc --unlocked --from $from --create "$1" --json | python3 -c "import json,sys;print(json.load(sys.stdin)['contractAddress'])"; }

sc=$nm/@safe-global/safe-contracts/build/artifacts/contracts
m=$nm/@safe-global/safe-4337/build/artifacts/contracts
ep_art=$nm/@account-abstraction/contracts/artifacts/EntryPoint.json

ep_local=$(deploy "$(art $ep_art bytecode)")
sender_creator=$(cast compute-address --nonce 1 "$ep_local" | awk '{print $NF}')
module_local=$(deploy "$(art $m/Safe4337Module.sol/Safe4337Module.json bytecode)$(cast abi-encode 'f(address)' 0x0000000071727De22E5E9d8BAf0edAc6f37da032 | cut -c3-)")

allowance=$(cd "$allow" && ./solc-0.7.6 --optimize --optimize-runs 200 --bin-runtime AllowanceModule.sol 2>/dev/null | awk '/AllowanceModule.sol:AllowanceModule/{f=1} f&&/^[0-9a-f]+$/{print; exit}')

python3 - "$out" <<PY
import json, sys
def art(p): return json.load(open(p))['deployedBytecode']
codes = {
  "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762": art("$sc/SafeL2.sol/SafeL2.json"),
  "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67": art("$sc/proxies/SafeProxyFactory.sol/SafeProxyFactory.json"),
  "0x9641d764fc13c8B624c04430C7356C1C7C8102e2": art("$sc/libraries/MultiSendCallOnly.sol/MultiSendCallOnly.json"),
  "0x2dd68b007B46fBe91B9A7c3EDa5A7a1063cB5b47": art("$m/SafeModuleSetup.sol/SafeModuleSetup.json"),
  "0x0000000071727De22E5E9d8BAf0edAc6f37da032": "$(cast code --rpc-url $rpc $ep_local)",
  "$sender_creator": "$(cast code --rpc-url $rpc $sender_creator)",
  "0x75cf11467937ce3F2f357CE24ffc3DBF8fD5c226": "$(cast code --rpc-url $rpc $module_local)",
  "0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134": "0x$allowance",
}
json.dump(codes, open(sys.argv[1], "w"), indent=1)
PY
echo "wrote $out"
