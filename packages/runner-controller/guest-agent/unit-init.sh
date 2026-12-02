#!/bin/sh
# Runs as root inside the unit's new mount / pid / ipc / uts namespaces and network namespace (Stage 2A source only).
# Builds the target's view, then drops to an unprivileged user with the closed environment and starts the fixed
# invocation passed as arguments ([runtime, /phantom/app/<entry>, /phantom/in/scenario.json], validated by main.ts).
set -eu
unit="$1"
shift
case "$unit" in
  /phantom/unit/pu-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;
  *) exit 70 ;;
esac
# Stage 2B WP4: the RUNTIME_VALIDATION_1VM invocation is exactly [runtime, /phantom/rv/workload-v1.mjs]: the reviewed
# workload read-only, the unit tmpfs as /tmp and HOME, the Runner's state hidden, an empty environment.
if [ "$#" -eq 2 ]; then
  [ "$1" = /opt/phantom/node/bin/node ] && [ "$2" = /phantom/rv/workload-v1.mjs ] || exit 70
  mount --make-rprivate /
  mount --bind "$unit/w/tmp" /tmp
  mount --bind "$unit/w/home" /phantom/home
  mount --bind /phantom/rv /phantom/rv
  mount -o remount,bind,ro /phantom/rv
  for d in /phantom/state /phantom/unit /opt/phantom/agent; do
    mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs "$d"
  done
  cd /phantom/rv
  exec setpriv --reuid=65534 --regid=65534 --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all env -i "$@"
fi
[ "$#" -eq 3 ] || exit 70
mount --make-rprivate /
# Fresh writable state from the size-limited tmpfs prepared for this unit.
mount --bind "$unit/w/tmp" /tmp
mount --bind "$unit/w/home" /phantom/home
# The application, the dependency tree and the scenario are read-only.
for d in /phantom/app /phantom/node_modules /phantom/in; do
  mount --bind "$d" "$d"
  mount -o remount,bind,ro "$d"
done
# Hide the Runner's own state from the target. The staging directory lives under the host /tmp, which the bind mount
# above already replaced with the unit's tmpfs.
for d in /phantom/state /phantom/unit /opt/phantom/agent; do
  mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs "$d"
done
cd /phantom/app
exec setpriv --reuid=65534 --regid=65534 --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all \
  env -i PATH=/usr/bin:/bin HOME=/phantom/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC "$@"
