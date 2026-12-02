#!/bin/sh
# Installs the pinned Node.js runtime into a fresh trial VM (Stage 2A: SOURCE ONLY, PROVISION_ENABLED=0; never run).
# Run as root through `sudo -n` only after this file was installed root-owned by coreutils `install` and its SHA-256
# matched on the host (candidate-lima-transfer.ts buildBootstrapInstallCommand / buildBootstrapDigestCommand).
# Argument: the staged archive /tmp/phantom-stage-<trialId>/bootstrap/node-v26.13.0-linux-arm64.tar.gz (nothing else).
# Checks, in order (any failure: exit non-zero, nothing is left at /opt/phantom/node):
#   1. the target /opt/phantom/node does not exist yet (fresh VM only)
#   2. the archive is a regular file, not a link, and its SHA-256 is the pin (runtime-pin.ts)
#   3. the member list: every member under node-v26.13.0-linux-arm64/, no absolute path, no "..", no device / fifo
#   4. extraction into a new root-owned directory, without the archive's owners, then bin/node is a regular file
#   5. bin/node reports exactly v26.13.0 on linux arm64 (the only execution of the runtime here)
#   6. the directory is moved into place read-only
# No network, no package manager, no download.
set -eu
PROVISION_ENABLED=0
[ "$PROVISION_ENABLED" = 1 ] || { echo "provision:not_enabled" >&2; exit 3; }
PIN_SHA256=439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791
PIN_ROOT=node-v26.13.0-linux-arm64
PIN_VERSION=v26.13.0
TARGET=/opt/phantom/node
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
[ "$#" -eq 1 ] || exit 64
archive="$1"
case "$archive" in
  /tmp/phantom-stage-*/bootstrap/node-v26.13.0-linux-arm64.tar.gz) ;;
  *) exit 64 ;;
esac
case "$archive" in *..*|*' '*) exit 64 ;; esac
[ "$(id -u)" = 0 ] || exit 77
[ ! -e "$TARGET" ] && [ ! -L "$TARGET" ] || { echo "provision:target_exists" >&2; exit 65; }
[ -f "$archive" ] && [ ! -L "$archive" ] || { echo "provision:archive_not_regular" >&2; exit 65; }
sum=$(sha256sum -- "$archive" | cut -d ' ' -f 1)
[ "$sum" = "$PIN_SHA256" ] || { echo "provision:archive_digest_mismatch" >&2; exit 65; }
work=$(mktemp -d /opt/phantom/.node.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
tar -tvzf "$archive" > "$work/.list"
# Member types: regular file, directory or symbolic link only (the official archive has links inside bin/).
if grep -qv '^[-dl]' "$work/.list"; then echo "provision:member_type" >&2; exit 65; fi
tar -tzf "$archive" | while IFS= read -r m; do
  case "$m" in
    "$PIN_ROOT"/*|"$PIN_ROOT/") ;;
    *) echo "provision:member_outside_root" >&2; exit 65 ;;
  esac
  case "$m" in /*|*../*|*/..|..) echo "provision:member_traversal" >&2; exit 65 ;; esac
done
rm -f "$work/.list"
tar -xzf "$archive" -C "$work" --no-same-owner --no-same-permissions --no-overwrite-dir
node="$work/$PIN_ROOT/bin/node"
[ -f "$node" ] && [ ! -L "$node" ] || { echo "provision:binary_not_regular" >&2; exit 65; }
# Links inside the tree must stay inside it.
find "$work/$PIN_ROOT" -type l | while IFS= read -r l; do
  t=$(readlink -f -- "$l")
  case "$t" in "$work/$PIN_ROOT"/*) ;; *) echo "provision:link_escapes_root" >&2; exit 65 ;; esac
done
v=$("$node" -p 'process.version + " " + process.platform + " " + process.arch')
[ "$v" = "$PIN_VERSION linux arm64" ] || { echo "provision:runtime_identity_mismatch" >&2; exit 65; }
chown -R root:root "$work/$PIN_ROOT"
chmod -R a-w,go-w "$work/$PIN_ROOT"
mv -- "$work/$PIN_ROOT" "$TARGET"
echo "provision:ok"
