#!/bin/sh
# Copies the docs into the package, so `node_modules/kingsauth/docs` holds
# them for people and AI agents working offline.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
rm -rf "$here/docs"
mkdir -p "$here/docs"
cp "$here"/../../docs/*.md "$here"/../../docs/llms.txt "$here/docs/"
