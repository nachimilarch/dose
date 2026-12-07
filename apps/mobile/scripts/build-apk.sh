#!/bin/sh
# Builds the DOSE Android app (APK).
#   DOSE_URL   the address of your DOSE server (default https://dose.milarch.in). Must be https for a phone.
#   ANDROID_HOME  Android SDK (platform 35, build-tools 35.0.0)
# Output: apps/mobile/dist/DOSE.apk  (signed with apps/mobile/keystore/dose.jks, created on first run; keep it safe,
# the same key is needed for every future update).
set -e
cd "$(dirname "$0")/.."
URL="${DOSE_URL:-https://dose.milarch.in}"
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK folder}"
HOST=$(echo "$URL" | sed -E 's#^https?://##; s#/.*##')
CLEAR=false; case "$URL" in http://*) CLEAR=true;; esac
cat > capacitor.config.json <<JSON
{
  "appId": "in.milarch.dose",
  "appName": "DOSE",
  "webDir": "www",
  "backgroundColor": "#16123F",
  "server": { "url": "$URL", "cleartext": $CLEAR, "androidScheme": "https", "errorPath": "offline.html", "allowNavigation": ["$HOST"] },
  "android": { "allowMixedContent": false }
}
JSON
[ -d android ] || npx cap add android
npx cap sync android
M=android/app/src/main/AndroidManifest.xml
python3 - "$M" <<'PY'
import sys,re
p=sys.argv[1]; s=open(p).read()
need=['android.permission.ACCESS_FINE_LOCATION','android.permission.ACCESS_COARSE_LOCATION','android.permission.CAMERA']
for n in need:
    if n not in s: s=s.replace('</manifest>',f'    <uses-permission android:name="{n}" />\n</manifest>')
for f in ('android.hardware.location.gps','android.hardware.camera'):
    if f not in s: s=s.replace('</manifest>',f'    <uses-feature android:name="{f}" android:required="false" />\n</manifest>')
s=re.sub(r'android:screenOrientation="[^"]*"','',s)
s=re.sub(r'(<activity\b)',r'\1 android:screenOrientation="fullSensor"',s,count=1) if 'screenOrientation' not in s else s
open(p,'w').write(s)
PY
python3 scripts/icons.py android/app/src/main/res
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
( cd android && ./gradlew --no-daemon -q assembleRelease )
mkdir -p dist keystore
KS=keystore/dose.jks
[ -f $KS ] || keytool -genkeypair -keystore $KS -alias dose -keyalg RSA -keysize 2048 -validity 10000 -storepass dosepass-change-me -keypass dosepass-change-me -dname "CN=DOSE, O=Milarch Tech, C=IN" >/dev/null 2>&1
BT="$ANDROID_HOME/build-tools/35.0.0"
UNSIGNED=android/app/build/outputs/apk/release/app-release-unsigned.apk
"$BT/zipalign" -f -p 4 "$UNSIGNED" dist/aligned.apk
"$BT/apksigner" sign --ks $KS --ks-key-alias dose --ks-pass pass:dosepass-change-me --key-pass pass:dosepass-change-me --out dist/DOSE.apk dist/aligned.apk
rm -f dist/aligned.apk dist/DOSE.apk.idsig
"$BT/apksigner" verify dist/DOSE.apk && echo "Built dist/DOSE.apk ($URL)"
