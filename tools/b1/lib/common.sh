# shellcheck shell=bash
# Common helpers for the B1 host-executed probe harness. No network access happens in this file.
set -euo pipefail

b1_repo_root() { cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd; }

b1_die() { printf 'B1_ERROR: %s\n' "$*" >&2; exit 1; }
b1_log() { printf 'B1: %s\n' "$*" >&2; }

# Prints the lowercase SHA-256 of a file (macOS shasum or GNU sha256sum).
b1_sha256() {
  local file="$1"
  [ -f "$file" ] || return 2
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$file" | awk '{print tolower($1)}'
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$file" | awk '{print tolower($1)}'
  else return 3; fi
}

# Exit status 0 only when the file exists and its SHA-256 equals the expected value exactly.
b1_verify_sha256() {
  local file="$1" expected="$2" actual
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { b1_log "expected digest is malformed"; return 4; }
  actual="$(b1_sha256 "$file")" || { b1_log "missing or unreadable: $(basename "$file")"; return 2; }
  if [ "$actual" != "$expected" ]; then
    b1_log "digest mismatch for $(basename "$file") (expected ${expected}, actual ${actual})"
    return 1
  fi
}

# Extracts the image location whose digest equals the pinned digest from a Lima image template.
# Template entries look like:  - location: "<url>"  /  arch: "aarch64"  /  digest: "sha256:<hex>"
b1_image_location_from_template() {
  local template="$1" digest="$2" arch="$3"
  [ -f "$template" ] || return 2
  awk -v want="sha256:${digest}" -v arch="$arch" '
    function val(s) { sub(/^[^:]*:[ \t]*/, "", s); gsub(/["\047]/, "", s); sub(/[ \t]+$/, "", s); return s }
    /^[ \t]*-[ \t]*location:/ { if (loc != "" && d == want && a == arch) { print loc; found=1; exit } loc=val($0); a=""; d=""; next }
    /^[ \t]*arch:/     { a=val($0); next }
    /^[ \t]*digest:/   { d=val($0); next }
    END { if (!found && loc != "" && d == want && a == arch) { print loc; found=1 } if (!found) exit 1 }
  ' "$template"
}

# The probe run must never use a floating or unpinned Lima: checks `limactl --version`.
b1_check_lima_version() {
  local limactl="$1" expected="$2" out
  [ -x "$limactl" ] || { b1_log "limactl not found in the private tool directory"; return 2; }
  out="$("$limactl" --version 2>/dev/null)" || return 3
  case "$out" in
    *" ${expected}"|*" ${expected} "*|*"version ${expected}"*) return 0 ;;
    *) b1_log "unexpected Lima version: ${out}"; return 1 ;;
  esac
}
