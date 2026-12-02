#!/usr/bin/env bash
# USER_EXECUTED_NETWORKED_STEP (EC-01). Run by the user from a normal Terminal only after the Human Authorization of
# the actual host probe. Kiro must not run this script. It is the only B2 Entry step that uses the network.
#
#   bash tools/b2-entry/bootstrap-node.sh --authorized-smoke-run  --authorized-commit <HUMAN_APPROVED_SHA>   (SMOKE)
#   bash tools/b2-entry/bootstrap-node.sh --authorized-actual-run --authorized-commit <HUMAN_APPROVED_SHA>   (FULL)
# The manifest is bound to the exact commit AND the exact execution mode (EC-ACC-41): a SMOKE manifest authorizes only
# the smoke run, a FULL manifest only the full run (run-entry-probes.sh refuses any cross-mode reuse).
#
# Fail-closed gate order (nothing before the gate touches the network or the private directory):
#   1. exactly one mode flag: --authorized-smoke-run (SMOKE) or --authorized-actual-run (FULL)
#   2. --authorized-commit: an exact 40-hex commit SHA (no branch name, no short SHA)
#   3. current HEAD == the Human-approved commit (the independently reviewed harness)
#   4. exact prep-policy.json B2 Entry Closure scope
#   5. tracked workspace clean
#   6. offline pin validation (exact version, official nodejs.org origin, consistent names)
#   7. private directory preparation (0700, git-ignored)
#   8. network: official SHASUMS256.txt (entry must equal the pin), then the pinned archive
# Then: verify the archive SHA-256, require bin/node, record its SHA-256, check its ELF header (ELF64 / LE /
# AArch64) without executing it, and write the private manifest (authorizedHarnessCommit, authorizationMode). No system-wide
# install, no sudo, no extraction on the host. If the flag, the commit or the scope is wrong: curl is never called,
# .phantom-private/b2-entry is not created, and no partial file is written. Any mismatch exits non-zero and stops.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
die() { printf 'B2E_ERROR: %s\n' "$*" >&2; exit 1; }
# shellcheck source=lib/host.sh
source "$HERE/lib/host.sh"   # function definitions only (no side effect)

# --- 1. explicit Human Authorization of the actual run (before anything else) --------------------------------
AUTH_MODE="$(b2e_mode_from_flag "${1:-}")" || die "MODE_FLAG_INVALID: the Node.js download needs a recorded Human Authorization; run with --authorized-smoke-run or --authorized-actual-run and --authorized-commit <HUMAN_APPROVED_SHA> only after it (no network, no private directory created)"

# --- 2. / 3. the authorization is bound to the exact independently reviewed harness commit -------------------
[ "$#" -eq 3 ] && [ "${2:-}" = "--authorized-commit" ] || die "AUTHORIZED_COMMIT_MISSING: the Human Authorization must name the exact reviewed harness commit (--authorized-commit <40-hex SHA>); nothing was downloaded and no private directory was created"
AUTHORIZED_COMMIT="$3"
commit_gate="$(b2e_authorized_commit_check "$ROOT" "$AUTHORIZED_COMMIT")" || die "${commit_gate:-AUTHORIZED_COMMIT_MISMATCH}: HEAD is not the exact Human-approved harness commit; nothing was downloaded and no private directory was created"

# --- 4. exact repository authorization scope -----------------------------------------------------------------
scope="$(node "$HERE/lib/authorization.mjs" "$ROOT/prep-policy.json" 2>/dev/null)" || true
[ "$scope" = SCOPE_OK ] || die "prep-policy.json is not exactly the B2 Entry Closure scope (${scope:-NO_RESULT}); nothing was downloaded and no private directory was created"

# shellcheck source=../b1/lib/common.sh
source "$ROOT/tools/b1/lib/common.sh"
# shellcheck source=../b1/lib/host.sh
source "$ROOT/tools/b1/lib/host.sh"

# --- 5. tracked workspace clean ------------------------------------------------------------------------------
b1_workspace_clean "$ROOT" || die "the tracked workspace is not clean (content or mode changes present); nothing was downloaded"

# --- 6. offline pin validation (a floating or unofficial pin never reaches the network) ----------------------
[ "$(node "$HERE/lib/pins.mjs" validate 2>/dev/null)" = B2E_PIN_VALID ] || die "the Node.js runtime pin is invalid (floating, unofficial or inconsistent); nothing was downloaded and no private directory was created"
pin() { node "$HERE/lib/pins.mjs" get "$1"; }
VERSION="$(pin node.version)"; ARCHIVE="$(pin node.archive)"; URL="$(pin node.url)"; SHASUMS_URL="$(pin node.shasumsUrl)"
EXPECTED="$(pin node.sha256)"; MEMBER="$(pin node.binaryMember)"; PRIVATE_REL="$(pin privateRel)"
[ -n "$VERSION" ] && [ -n "$ARCHIVE" ] && [ -n "$URL" ] && [ -n "$SHASUMS_URL" ] && [ -n "$EXPECTED" ] && [ -n "$MEMBER" ] && [ "$PRIVATE_REL" = .phantom-private/b2-entry ] || die "the pin could not be read"

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || die "B2 Entry is pinned to the macOS arm64 host of B1"
[ "$(id -u)" != "0" ] || die "do not run as root"
command -v curl >/dev/null 2>&1 || die "curl is required"

# --- 7. private directory preparation (only now, after every gate passed) ------------------------------------
PRIVATE="$ROOT/$PRIVATE_REL"; ASSETS="$PRIVATE/assets"; STATE="$PRIVATE/state"
umask 077
mkdir -p "$ASSETS" "$STATE" "$PRIVATE/raw"
chmod 700 "$PRIVATE" "$ASSETS" "$STATE" "$PRIVATE/raw"
b2e_private_ignored "$ROOT" "$PRIVATE_REL" || die "the private directory is not ignored by git"

fetch() {   # url out (no credentials, https only)
  rm -f "$2.partial"
  curl --fail --location --proto '=https' --tlsv1.2 --retry 2 --silent --show-error -o "$2.partial" "$1"
  mv "$2.partial" "$2"
}
shasums_result=NOT_RUN; node_result=NOT_RUN; actual=""; binary_sha=""; elf=NOT_RUN
write_manifest() {
  cat > "$STATE/node-manifest.json" <<JSON
{
  "kind": "b2e-node-manifest",
  "authorizedHarnessCommit": "$AUTHORIZED_COMMIT",
  "authorizationMode": "$AUTH_MODE",
  "version": "$VERSION",
  "archive": "$ARCHIVE",
  "source": "$URL",
  "expectedSha256": "$EXPECTED",
  "actualSha256": "$actual",
  "shasumsResult": "$shasums_result",
  "nodeResult": "$node_result",
  "binarySha256": "$binary_sha",
  "elf": "$elf"
}
JSON
}
trap 'write_manifest' EXIT

# --- 8. network ----------------------------------------------------------------------------------------------
b2e_log "downloading the official SHASUMS256.txt for v$VERSION"
fetch "$SHASUMS_URL" "$ASSETS/SHASUMS256.txt"
shasums_result="$(node "$HERE/lib/pins.mjs" shasums - "$ASSETS/SHASUMS256.txt")" || true
if [ "$shasums_result" = MATCH ]; then :; else die "the official SHASUMS256.txt does not confirm the pinned SHA-256 ($shasums_result)"; fi

archive="$ASSETS/$ARCHIVE"
if [ ! -f "$archive" ]; then b2e_log "downloading $ARCHIVE (official nodejs.org)"; fetch "$URL" "$archive"; fi
actual="$(b1_sha256 "$archive")"
if ! b1_verify_sha256 "$archive" "$EXPECTED"; then node_result=DIGEST_MISMATCH; rm -f "$archive"; die "Node.js archive digest mismatch"; fi
tar -tzf "$archive" | grep -qx "$MEMBER" || { node_result=BINARY_MISSING; die "bin/node is not in the verified archive"; }
binary_sha="$(tar -xzOf "$archive" "$MEMBER" | shasum -a 256 | awk '{print tolower($1)}')"
elf="$(tar -xzOf "$archive" "$MEMBER" | node "$HERE/lib/elf.mjs")" || true
[ "$elf" = ELF64_LE_AARCH64 ] || { node_result=ARCH_MISMATCH; die "bin/node is not an ELF64 AArch64 binary ($elf)"; }
node_result=VERIFIED
# The next command is the runner of exactly this mode (a SMOKE bootstrap never points at the full run).
b2e_log "Node.js runtime verified for $AUTH_MODE. Next (no network): bash tools/b2-entry/run-entry-probes.sh $(b2e_flag_for_mode "$AUTH_MODE") --authorized-commit $AUTHORIZED_COMMIT"
