#!/bin/sh
# Moves itself into the unit cgroup, then becomes the given fixed command (Stage 2A source only).
set -eu
cg="$1"
shift
case "$cg" in
  /sys/fs/cgroup/phantom/pu-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;
  *) exit 70 ;;
esac
echo "$$" > "$cg/cgroup.procs"
exec "$@"
