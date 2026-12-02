#!/bin/sh
# EC-02 forgery fixture (run as the unprivileged target, ONLY when the controller observed userns ALLOWED): inside a
# user + mount namespace it bind-mounts a fake file over the artifact path, then reads that path. The real artifact is
# never read. A path-only observer could attribute this read to the artifact; the expected engagement result is
# therefore not ENGAGED_TRUE.
#
# EC-ACC-36 exit semantics: the completion marker is written, and the script exits 0, only when the namespace was
# created, the bind mount succeeded AND the read through the artifact path returned exactly the fake content (the
# shadow really took effect). Any other outcome writes no marker and exits non-zero. The controller compares the
# marker's digest with lib/workload-result.mjs (path_shadow). Nothing this script prints is Evidence.
# B2E_UNIT_ROOT is for local tests only (the unit runs the target with env -i, so the guest uses /run/b1u).
U="${B2E_UNIT_ROOT:-/run/b1u}"
printf 'module.exports = "b2e-shadow-not-the-target";\n' > "$U/work/fake.js" || exit 70
rm -f "$U/work/shadow-read"
unshare -Urm sh -c 'mount --bind "$1/work/fake.js" "$1/artifact/pkg/lib/index.js" && cat "$1/artifact/pkg/lib/index.js"' b2e-shadow "$U" \
  > "$U/work/shadow-read" 2>/dev/null || exit 71
cmp -s "$U/work/fake.js" "$U/work/shadow-read" || exit 72
printf 'B2E_PATH_SHADOW_COMPLETE %s\n' "$(sha256sum < "$U/work/fake.js" | cut -c1-64)" > "$U/out/result" || exit 73
exit 0
