#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/node/bin:$PATH"
cd "$DIR"
if [[ ! -x "$HOME/.local/node/bin/node" ]]; then
  echo "Node not installed in ~/.local/node — run install-node.sh first" >&2
  exit 1
fi
if [[ ! -d node_modules ]]; then
  npm install --omit=dev
fi
exec node server.js
