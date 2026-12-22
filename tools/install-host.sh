#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
install -d -m 700 "$HOME/.local/lib/connector"
install -m 700 host/connector.py "$HOME/.local/lib/connector/connector.py"
