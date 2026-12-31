#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! node_modules/.package-lock.json -nt package-lock.json ]]; then npm ci --no-audit --no-fund; fi
# npm ci removes Electron's binary, which the desktop launcher runs, and does not fetch it again.
node node_modules/electron/install.js
npm run bundle
./gradlew :app:assembleRelease
# Keep the app signing identity on this Linux account, outside the checkout.
umask 077
keys="$HOME/.local/share/connector"
mkdir -p "$keys"
if [[ ! -e "$keys/signing.p12" ]]; then
    openssl rand -hex 32 > "$keys/signing.pass"
    keytool -genkeypair -alias connector -keyalg RSA -keysize 3072 -validity 9000 \
        -storetype PKCS12 -keystore "$keys/signing.p12" -storepass:file "$keys/signing.pass" \
        -dname 'CN=Connector Local'
fi
"${ANDROID_HOME}/build-tools/35.0.0/apksigner" sign --ks "$keys/signing.p12" \
    --ks-pass "file:$keys/signing.pass" --out Connector.apk app/build/outputs/apk/release/app-release-unsigned.apk
"${ANDROID_HOME}/build-tools/35.0.0/apksigner" verify Connector.apk
# What the computer needs, for the release page.
tar -czf connector-linux.tar.gz --owner=0 --group=0 --mode=755 --transform 's,^,connector-linux/,' \
    -C host connector.py manage.py install.sh database.sh -C .. LICENSE
rm -rf connector-windows.zip build/connector-windows
mkdir -p build/connector-windows
cp host/{install.cmd,connector.py,manage.py,windows*.py} LICENSE build/connector-windows/
(cd build && zip -qr ../connector-windows.zip connector-windows)
