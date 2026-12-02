# shellcheck shell=bash
# B1 asset pins. The canonical machine-readable source is tools/b1/config/pins.json (Human Decision,
# 2026-11-03); this file only reads it, so the shell scripts, the Node sanitizer and the tests share one source.
_b1_pins_json="$(cd "$(dirname "${BASH_SOURCE[0]}")/../config" && pwd)/pins.json"
_b1_pin() { node -e 'const p=require(process.argv[1]);const v=process.argv[2].split(".").reduce((o,k)=>o?.[k],p);if(typeof v!=="string"||v==="")process.exit(1);process.stdout.write(v)' "$_b1_pins_json" "$1"; }
B1_LIMA_VERSION="$(_b1_pin lima.version)"
B1_LIMA_ARCHIVE="$(_b1_pin lima.archive)"
B1_LIMA_URL="$(_b1_pin lima.url)"
B1_LIMA_SHA256="$(_b1_pin lima.sha256)"
B1_IMAGE_OS="$(_b1_pin image.os)"
B1_IMAGE_ARCH="$(_b1_pin image.arch)"
B1_IMAGE_SNAPSHOT="$(_b1_pin image.snapshot)"
B1_IMAGE_SHA256="$(_b1_pin image.sha256)"
B1_IMAGE_TEMPLATE_RELPATH="$(_b1_pin image.templateRelpath)"
B1_IMAGE_FILE="$(_b1_pin image.file)"
B1_PRIVATE_REL="$(_b1_pin privateRel)"
