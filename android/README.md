# DeepAICode2API Android

This directory contains the native Kotlin/Jetpack Compose app that embeds and
starts the existing Go gateway as an Android foreground service.

## Requirements

- ARM64 Android device (Moto G84 is supported)
- Android 7.0 / API 24 or newer
- Android SDK 35
- JDK 17+

## Build

The supported build is GitHub Actions. Open **Actions > Android APK**, run
the workflow, and download the `android-apk` artifact.

The workflow is defined in
[`.github/workflows/android.yml`](../../.github/workflows/android.yml).

For a local reproduction:

```bash
make android
# or
sh scripts/build-android-apk.sh
```

The resulting debug APK is copied to:

```text
dist/deepaicode2api-<version>-debug.apk
```

## Runtime

The app stores its state in private app storage:

```text
<app files>/gateway/state.json
```

The Go executable is extracted on service start from:

```text
app/src/main/assets/bin/deepaicode2api
```

LAN mode listens on `0.0.0.0:10087` and requires the app's generated or
configured admin password. Local-only mode listens on `127.0.0.1:10087`.
