#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -d node_modules ]]; then npm ci --no-audit --no-fund; fi
npm run bundle
python3 tools/configure.py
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
