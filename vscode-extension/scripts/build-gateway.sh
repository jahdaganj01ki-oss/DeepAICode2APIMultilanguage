#!/usr/bin/env sh
set -eu

EXTENSION_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ROOT=$(CDPATH= cd -- "$EXTENSION_DIR/.." && pwd)
OUT="$EXTENSION_DIR/resources/bin"
VERSION=$(git -C "$ROOT" describe --tags --always 2>/dev/null || echo dev)

mkdir -p "$OUT"

build_target() {
  target_os=$1
  target_arch=$2
  suffix=
  if [ "$target_os" = windows ]; then
    suffix=.exe
  fi
  echo "Building bundled gateway for $target_os/$target_arch..."
  CGO_ENABLED=0 GOOS="$target_os" GOARCH="$target_arch" \
    go build -C "$ROOT" -trimpath \
    -ldflags "-s -w -X main.version=$VERSION" \
    -o "$OUT/deepaicode2api-$target_os-$target_arch$suffix" .
}

build_target linux amd64
build_target linux arm64
build_target darwin amd64
build_target darwin arm64
build_target windows amd64
build_target windows arm64
