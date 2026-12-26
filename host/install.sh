#!/usr/bin/env bash
# Puts Connector on this computer, for this user only. Run it again to update.
set -euo pipefail
cd "$(dirname "$0")"
install -d -m 700 "$HOME/.local/lib/connector"
install -d "$HOME/.local/bin"
install -m 700 connector.py "$HOME/.local/lib/connector/connector.py"
install -m 755 manage.py "$HOME/.local/bin/connector"
install -m 755 database.sh "$HOME/.local/bin/connector-db"
echo "Installed. This computer now has:"
"$HOME/.local/bin/connector" status
echo
if [[ ":$PATH:" == *":$HOME/.local/bin:"* ]]; then command=connector; else command="~/.local/bin/connector"; fi
echo "To pair a Connector client:  $command pair"
