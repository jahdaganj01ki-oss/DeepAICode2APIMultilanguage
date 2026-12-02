#!/usr/bin/env sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ANDROID_DIR="$ROOT/android"
ASSET_DIR="$ANDROID_DIR/app/src/main/assets/bin"

mkdir -p "$ASSET_DIR"
VERSION=$(git -C "$ROOT" describe --tags --always --dirty 2>/dev/null || echo dev)

echo "Building Go gateway for Android ARM64..."
CGO_ENABLED=0 GOOS=android GOARCH=arm64 \
  go build -C "$ROOT" -trimpath \
  -ldflags "-s -w -X main.version=$VERSION" \
  -o "$ASSET_DIR/deepaicode2api" .

echo "Building debug APK..."
export ANDROID_HOME=/opt/android-sdk
export ANDROID_SDK_ROOT=/opt/android-sdk
export JAVA_HOME=/opt/jdk17

cd "$ANDROID_DIR"
if [ ! -f gradlew ]; then
  gradle wrapper --gradle-version 8.10.2 --distribution-type bin
fi
./gradlew --no-daemon --max-workers=1 assembleDebug

APK="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
DIST="$ROOT/dist"
mkdir -p "$DIST"
cp "$APK" "$DIST/deepaicode2api-$VERSION-debug.apk"

echo "APK: $DIST/deepaicode2api-$VERSION-debug.apk"
