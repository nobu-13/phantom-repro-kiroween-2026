#!/usr/bin/env bash
# USER_EXECUTED_NETWORKED_STEP
# B1 asset bootstrap. Run by the user from a normal Terminal (outside the Kiro Sandbox).
# Kiro must not run this script. It is the only B1 step that uses the network.
#
# 1. create the private B1 directory   2. download the pinned Lima archive   3. verify its SHA-256
# 4. extract Lima (no system-wide install, no sudo)   5. read the fixed image location from the verified
# Lima template and download the image   6. verify the image SHA-256   7. write the private asset manifest
# Nothing downloaded is executed before its digest is verified. Any failure exits non-zero.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$HERE/lib/common.sh"
# shellcheck source=lib/pins.sh
source "$HERE/lib/pins.sh"

ROOT="$(b1_repo_root)"
PRIVATE="$ROOT/$B1_PRIVATE_REL"
ASSETS="$PRIVATE/assets"
TOOLS="$PRIVATE/tools"
STATE="$PRIVATE/state"
LIMA_DIR="$TOOLS/lima-$B1_LIMA_VERSION"

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || b1_die "B1 is pinned to macOS arm64"
[ "$(id -u)" != "0" ] || b1_die "do not run B1 as root"
command -v curl >/dev/null 2>&1 || b1_die "curl is required"

umask 077
mkdir -p "$ASSETS" "$TOOLS" "$STATE" "$PRIVATE/lima-home" "$PRIVATE/raw"
chmod 700 "$PRIVATE" "$ASSETS" "$TOOLS" "$STATE" "$PRIVATE/lima-home" "$PRIVATE/raw"

# Downloads to a .partial file without credentials or proxy-specific headers, then moves it into place.
fetch() {
  local url="$1" out="$2"
  rm -f "$out.partial"
  curl --fail --location --proto '=https' --tlsv1.2 --retry 2 --silent --show-error -o "$out.partial" "$url"
  mv "$out.partial" "$out"
}

lima_archive="$ASSETS/$B1_LIMA_ARCHIVE"
lima_result="NOT_RUN"; image_result="NOT_RUN"; lima_actual=""; image_actual=""; image_location=""; limactl_sha256=""
write_manifest() {
  cat > "$STATE/asset-manifest.json" <<JSON
{
  "kind": "b1-asset-manifest",
  "limaVersion": "$B1_LIMA_VERSION",
  "limaArchive": "$B1_LIMA_ARCHIVE",
  "limaSource": "$B1_LIMA_URL",
  "limaExpectedSha256": "$B1_LIMA_SHA256",
  "limaActualSha256": "$lima_actual",
  "limaResult": "$lima_result",
  "limactlSha256": "$limactl_sha256",
  "imageOs": "$B1_IMAGE_OS",
  "imageArch": "$B1_IMAGE_ARCH",
  "imageSnapshot": "$B1_IMAGE_SNAPSHOT",
  "imageSource": "$image_location",
  "imageExpectedSha256": "$B1_IMAGE_SHA256",
  "imageActualSha256": "$image_actual",
  "imageResult": "$image_result"
}
JSON
}
trap 'write_manifest' EXIT

# --- Lima archive ------------------------------------------------------------------------------------
if [ ! -f "$lima_archive" ]; then
  b1_log "downloading $B1_LIMA_ARCHIVE (official GitHub release v$B1_LIMA_VERSION)"
  fetch "$B1_LIMA_URL" "$lima_archive"
fi
lima_actual="$(b1_sha256 "$lima_archive")"
if ! b1_verify_sha256 "$lima_archive" "$B1_LIMA_SHA256"; then
  lima_result="DIGEST_MISMATCH"; rm -f "$lima_archive"; b1_die "Lima archive digest mismatch; nothing was extracted"
fi
lima_result="VERIFIED"
if [ ! -x "$LIMA_DIR/bin/limactl" ]; then
  rm -rf "$LIMA_DIR.partial"; mkdir -p "$LIMA_DIR.partial"
  tar -xzf "$lima_archive" -C "$LIMA_DIR.partial"   # keeps the release layout (bin/, share/)
  rm -rf "$LIMA_DIR"; mv "$LIMA_DIR.partial" "$LIMA_DIR"
fi
# Bind the extracted binary to the verified archive: its digest is recorded and re-checked before every run.
[ -f "$LIMA_DIR/bin/limactl" ] || { lima_result="EXTRACTION_INCOMPLETE"; b1_die "bin/limactl missing from the verified archive"; }
member="$(tar -tzf "$lima_archive" | grep -E '^(\./)?bin/limactl$' | head -1)"
[ -n "$member" ] || { lima_result="EXTRACTION_INCOMPLETE"; b1_die "bin/limactl not found in the verified archive"; }
limactl_sha256="$(tar -xzOf "$lima_archive" "$member" | shasum -a 256 | awk '{print tolower($1)}')"
if [ "$(b1_sha256 "$LIMA_DIR/bin/limactl")" != "$limactl_sha256" ]; then
  lima_result="EXTRACTED_BINARY_MISMATCH"; b1_die "extracted limactl differs from the verified archive; remove the private tools directory and retry"
fi

# --- Guest image -------------------------------------------------------------------------------------
template="$LIMA_DIR/$B1_IMAGE_TEMPLATE_RELPATH"
image_location="$(b1_image_location_from_template "$template" "$B1_IMAGE_SHA256" "$B1_IMAGE_ARCH")" \
  || { image_result="NOT_IN_PINNED_TEMPLATE"; b1_die "the pinned image digest is not in the Lima v$B1_LIMA_VERSION template"; }
case "$image_location" in https://*) ;; *) image_result="UNEXPECTED_LOCATION"; b1_die "image location is not https";; esac
image="$ASSETS/$B1_IMAGE_FILE"
if [ ! -f "$image" ]; then
  b1_log "downloading the pinned Ubuntu image ($B1_IMAGE_SNAPSHOT)"
  fetch "$image_location" "$image"
fi
image_actual="$(b1_sha256 "$image")"
if ! b1_verify_sha256 "$image" "$B1_IMAGE_SHA256"; then
  image_result="DIGEST_MISMATCH"; rm -f "$image"; b1_die "image digest mismatch"
fi
image_result="VERIFIED"
b1_log "assets verified. Next (no network needed): bash tools/b1/run-b1-probes.sh"
