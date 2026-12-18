#!/bin/sh
# Builds openGym-TV.apk with the Android SDK's own tools (no Gradle):
# aapt2 for resources, javac + d8 for code, zipalign + apksigner to sign.
# The signing key is made on the first run (signing/); keep it to install updates over the app.
#
#   TV_URL=https://tv.example.com/ ./build.sh
#
# TV_URL is the address of your opengym-tv server: the page the app opens full screen.
set -e
cd "$(dirname "$0")"
case "${TV_URL:-}" in
  https://*) ;;
  *) echo "Set TV_URL to your opengym-tv address, e.g. TV_URL=https://tv.example.com/ ./build.sh" >&2; exit 1 ;;
esac
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
OUT=build
rm -rf "$OUT"; mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" signing

# The resources, plus the address the app opens (escaped for XML).
cp -R res/. "$OUT/res/"
mkdir -p "$OUT/res/values"
ESCAPED=$(printf '%s' "$TV_URL" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e "s/'/\\\\'/g")
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <string name="tv_url" translatable="false">%s</string>\n</resources>\n' "$ESCAPED" > "$OUT/res/values/config.xml"

"$BT/aapt2" compile --dir "$OUT/res" -o "$OUT/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -o "$OUT/unsigned.apk" \
  --java "$OUT/gen" --min-sdk-version 23 --target-sdk-version 34 "$OUT/res.zip"

javac -source 8 -target 8 -bootclasspath "$JAR" -Xlint:-options -d "$OUT/classes" \
  $(find src "$OUT/gen" -name '*.java')
"$BT/d8" --min-api 23 --lib "$JAR" --output "$OUT" $(find "$OUT/classes" -name '*.class')
(cd "$OUT" && zip -q unsigned.apk classes.dex)

"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ ! -f signing/opengym-tv.jks ]; then
  head -c 24 /dev/urandom | base64 | tr -d '/+=' > signing/password.txt
  keytool -genkeypair -keystore signing/opengym-tv.jks -alias opengym-tv -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=openGym TV" -storepass "$(cat signing/password.txt)" \
    -keypass "$(cat signing/password.txt)" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks signing/opengym-tv.jks --ks-pass file:signing/password.txt \
  --out ../openGym-TV.apk "$OUT/aligned.apk"
"$BT/apksigner" verify ../openGym-TV.apk
echo "Built $(cd .. && pwd)/openGym-TV.apk ($(wc -c < ../openGym-TV.apk | tr -d ' ') bytes)"
