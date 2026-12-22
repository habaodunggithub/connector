#!/usr/bin/env bash
# Isolated Android UI test. No sockets, real credentials or writes to the user's tmux server.
set -euo pipefail
cd "$(dirname "$0")/../.."
npm run bundle
work="$(mktemp -d)"
cp -r gradle gradlew settings.gradle build.gradle "$work"
mkdir -p "$work/app"
cp -r app/src app/build.gradle "$work/app/"
sed -i "s/applicationId 'vn.habao.connector'/applicationId 'vn.habao.connector.uitest'/" "$work/app/build.gradle"
sed -i 's/android:label="Connector"/android:label="Connector UI Test"/; /android.permission.INTERNET/d' "$work/app/src/main/AndroidManifest.xml"
assets="$work/app/src/main/assets"
echo '{}' > "$assets/host.json"
cp tests/phone/fixture.js "$assets/fixture.js"
sed -i '/<script defer/i <script defer src="fixture.js"></script>' "$assets/index.html"
sed -i 's/\bConnector\./TestConnector./g' "$assets/main.js"
cd "$work"
./gradlew :app:assembleDebug
adb install --no-incremental -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -W -n vn.habao.connector.uitest/vn.habao.connector.MainActivity
