#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
adb install -r Connector.apk
adb shell am start -W -n vn.habao.connector/.MainActivity
