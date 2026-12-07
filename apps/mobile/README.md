# DOSE Android app

A Capacitor shell that opens your DOSE server full-screen and adds location (geofenced call reports, GPS tracking),
camera and sensor-driven rotation. Because it loads the live web app, every web release reaches the phones with
no new APK. Company logo and colours come from the server as usual.

Build (needs JDK 17+, Android SDK platform 35 + build-tools 35.0.0, Node):

    export ANDROID_HOME=/path/to/android-sdk
    DOSE_URL=https://dose.milarch.in npm run apk      # output: dist/DOSE.apk

`DOSE_URL` must be the public https address of the server (a phone cannot reach `localhost`). To test on a phone
against your Mac on the same Wi-Fi, use `DOSE_URL=http://<mac-ip>:8100` (cleartext is switched on automatically
for http addresses; use https for anything you hand out).

The APK is signed with `keystore/dose.jks`, created on the first build. Keep that file safe and backed up:
Android only installs updates signed with the same key. Change the keystore password in `scripts/build-apk.sh`
before publishing to the Play Store.
