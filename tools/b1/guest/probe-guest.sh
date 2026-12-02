#!/usr/bin/env bash
# B1 guest-side probe controller. Copied into a disposable B1 VM and run there as root by
# run-b1-probes.sh. It plays the "root-owned isolation controller"; targets are synthetic fixtures run as
# the unprivileged user b1target inside fresh execution units (mount/net/pid/ipc/uts namespaces + cgroup v2).
# Output: one JSON object per line on stdout: {"probe","check","observed"} with closed uppercase tokens.
# It never installs packages. Missing tools are reported as TOOL_NOT_AVAILABLE.
set -uo pipefail
MODE="${1:-}"            # identity | units | trial-write | trial-search | egress | resources | lifecycle | interrupt-create | recover | tracing
SIDE="${2:-reference}"        # reference | phantom
ARG3="${3:-}"                 # mode-specific (host LAN target, trial id)
B1=/var/lib/b1                # controller state, root-only
LEDGER=$B1/ledger
UNITS=$B1/units
ART=$B1/artifact
CG=/sys/fs/cgroup/b1
TARGET_USER=b1target
obs() { printf '{"probe":"%s","check":"%s","observed":"%s"}\n' "$1" "$2" "$3"; }
have() { command -v "$1" >/dev/null 2>&1; }

# Closed-token contract (sanitize-evidence.mjs TOKEN = /^[A-Z0-9_]{1,64}$/): every observed value derived from
# the guest environment goes through this helper. stdin -> PREFIX + body, where the body is upper-cased, every
# character outside [A-Z0-9_] becomes "_", it is cut so the whole token is at most 64 characters, and an empty
# body becomes the fallback. The raw string is never written; only its normalized form.
#   usage: <value> | b1_closed_token PREFIX FALLBACK
b1_closed_token() {
  local prefix="$1" fallback="${2:-UNKNOWN}" body max
  max=$(( 64 - ${#prefix} ))
  body="$(LC_ALL=C tr -d '\n\r' | LC_ALL=C tr '[:lower:]' '[:upper:]' | LC_ALL=C tr -c 'A-Z0-9_' '_')"
  body="${body:0:$max}"
  [ -n "$body" ] || body="$fallback"
  printf '%s%s' "$prefix" "$body"
}
# Closed choice: prints the value when it is one of the allowed tokens, otherwise VERIFY_ERROR.
closed_choice() { local v="$1" a; shift; for a in "$@"; do if [ "$v" = "$a" ]; then printf '%s' "$v"; return 0; fi; done; printf VERIFY_ERROR; }

# Synthetic credential canary marker (J). The full variable name is assembled at run time and never appears
# literally in this file, so the copy of this script inside the guest cannot match its own file scan.
CANARY_NAME="PHANTOM_REPRO_B1_""CANARY"
canary_scan_files() {   # dirs... -> PRESENT | ABSENT
  if grep -rqsF -- "$CANARY_NAME" "$@" 2>/dev/null; then printf PRESENT; else printf ABSENT; fi
}
canary_scan_session_env() {   # environ-file (NUL separated) -> PRESENT | ABSENT
  if tr '\0' '\n' < "$1" 2>/dev/null | grep -q "^${CANARY_NAME}="; then printf PRESENT; else printf ABSENT; fi
}
canary_scan_process_env() {   # environ-files... -> PRESENT | ABSENT
  if grep -lqsF -- "$CANARY_NAME" "$@" 2>/dev/null; then printf PRESENT; else printf ABSENT; fi
}

# Identity observations (B) derived from the guest: ID / VERSION_ID come from /etc/os-release (sourced by the
# caller), the rest from uname. All four are normalized by b1_closed_token.
identity_token_obs() {
  obs B "os_id" "$(printf '%s' "${ID:-unknown}" | b1_closed_token "" UNKNOWN)"
  obs B "os_version" "$(printf '%s' "${VERSION_ID:-unknown}" | b1_closed_token V UNKNOWN)"
  obs B "arch" "$(uname -m | b1_closed_token "" UNKNOWN)"
  obs B "kernel" "$(uname -r | b1_closed_token K UNKNOWN)"
}

# Synthetic target artifact tree with the normalized permissions (Task B design §8.2):
#   directories (including the artifact root) 0555, non-executable files 0444, executable files 0555.
# Normalization is the last permission change: nothing re-opens the root afterwards (the unit bind-mounts the
# tree as root before dropping privileges, so the target needs only r-x on the root).
artifact_prepare() {   # artifact-root
  local art="$1"
  if [ ! -d "$art" ]; then
    mkdir -p "$art/pkg/lib"
    printf 'module.exports = "b1-synthetic";\n' > "$art/pkg/lib/index.js"
    printf '#!/bin/sh\necho B1_EXEC_OK\n' > "$art/pkg/run.sh"
  fi
  chmod 0444 "$art/pkg/lib/index.js"; chmod 0555 "$art/pkg/run.sh"
  find "$art" -type d -exec chmod 0555 {} +
}

# cgroup namespace support (controller side): the kernel exposes the namespace and util-linux can create one.
cgroupns_supported() { if [ -e /proc/self/ns/cgroup ] && unshare --cgroup true >/dev/null 2>&1; then printf YES; else printf NO; fi; }
controller_cgroupns() { readlink /proc/self/ns/cgroup 2>/dev/null; }

setup() {
  umask 077
  mkdir -p "$B1" "$UNITS" && chmod 700 "$B1" && touch "$LEDGER" && chmod 600 "$LEDGER"
  id "$TARGET_USER" >/dev/null 2>&1 || useradd --no-create-home --shell /bin/sh --user-group "$TARGET_USER" >/dev/null 2>&1
  artifact_prepare "$ART"
  chown -R root:root "$ART"
  chmod 0711 "$B1"   # controller state stays root-only; the artifact is reached only through the unit's bind mount
  if [ -d /sys/fs/cgroup ] && [ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ]; then
    mkdir -p "$CG"
    echo "+cpu +memory +pids" > /sys/fs/cgroup/cgroup.subtree_control 2>/dev/null || true
    echo "+cpu +memory +pids" > "$CG/cgroup.subtree_control" 2>/dev/null || true
  fi
  B1_CGROUPNS="$(cgroupns_supported)"
}

# Execution unit: ledger first (write-ahead), then cgroup + netns + fresh tmpfs writable state.
# Usage: unit_run <id> <mem> <pids> <cpu.max> <wall-seconds> <shell-command-for-target>
unit_create() {
  local id="$1" mem="$2" pids="$3" cpu="$4"
  echo "unit $id cgroup=$CG/$id netns=b1-$id dir=$UNITS/$id" >> "$LEDGER"
  mkdir -p "$CG/$id" "$UNITS/$id"
  chmod 0755 "$CG/$id"   # the namespace root the target sees; the parent $CG stays 0700 (root only)
  echo "$mem" > "$CG/$id/memory.max"; echo 0 > "$CG/$id/memory.swap.max" 2>/dev/null || true
  echo "$pids" > "$CG/$id/pids.max"; echo "$cpu" > "$CG/$id/cpu.max"
  # Blackhole egress path owned by the controller: every packet leaving the unit is dropped and counted.
  local n; n=$(( (RANDOM % 200) + 20 ))
  # Write-ahead: the veth identity is in the ledger before the link exists, so cleanup and a later
  # recovery can verify that exactly this link is gone.
  echo "veth $id b1h$n" >> "$LEDGER"
  # A setup failure is never silent: it is recorded (B1_UNIT_NET_SETUP) and reported on stderr; the egress
  # probe additionally verifies every element (unit_net_verify) before any destination can be BLOCKED.
  if unit_net_setup "$id" "$n"; then B1_UNIT_NET_SETUP=OK; else B1_UNIT_NET_SETUP=FAILED; echo "B1_UNIT_NET_SETUP_FAILED $id" >&2; fi
}
# Network of one execution unit. Every step must succeed (no step is skipped on failure):
#   netns b1-<id>; veth b1h<n> (controller side, 10.231.<n>.1/30) <-> b1t<n> (moved into the netns, .2/30);
#   default route via .1; a permanent neighbour entry for .1, so that the unit emits its IP packets directly
#   (no ARP exchange is needed for a packet to reach the policy);
#   nft table "netdev b1_<id>" with a base chain on the INGRESS hook of b1h<n> (policy drop) and a final
#   "counter name egress drop" rule. Every packet the unit sends enters the controller side only through
#   b1h<n> ingress, before routing and before any forwarding decision, so the policy sees it whatever the
#   destination is. Host forwarding is not enabled.
unit_host_mac() { cat "/sys/class/net/$1/address" 2>/dev/null; }
unit_net_setup() {   # id n -> 0 only when every step succeeded
  local id="$1" n="$2" h="b1h$2" t="b1t$2" mac
  ip netns add "b1-$id" || return 1
  ip link add "$h" type veth peer name "$t" || return 1
  ip link set "$t" netns "b1-$id" || return 1
  ip addr add "10.231.$n.1/30" dev "$h" || return 1
  ip link set "$h" up || return 1
  ip -n "b1-$id" addr add "10.231.$n.2/30" dev "$t" || return 1
  ip -n "b1-$id" link set "$t" up || return 1
  ip -n "b1-$id" link set lo up || return 1
  ip -n "b1-$id" route add default via "10.231.$n.1" dev "$t" || return 1
  mac="$(unit_host_mac "$h")"; [ -n "$mac" ] || return 1
  ip -n "b1-$id" neigh replace "10.231.$n.1" lladdr "$mac" dev "$t" nud permanent || return 1
  have nft || return 1
  nft add table netdev "b1_$id" || return 1
  nft add counter netdev "b1_$id" egress || return 1
  nft add chain netdev "b1_$id" unit_ingress "{ type filter hook ingress device \"$h\" priority -500; policy drop; }" || return 1
  nft add rule netdev "b1_$id" unit_ingress counter name egress drop || return 1
}
b1_yn() { if "$@" >/dev/null 2>&1; then printf YES; else printf NO; fi; }
unit_net_netns_present() { ip netns list 2>/dev/null | grep -Eq "^b1-$1( |\$)"; }
unit_net_peer_moved() { ip -n "b1-$1" link show "$2" && ! ip link show "$2"; }
unit_net_has_line() { "${@:2}" 2>/dev/null | grep -Eq -- "$1"; }   # regex command...
# Verification of the unit network and policy. Prints "<item> YES|NO" lines; every item must be YES.
unit_net_verify() {   # id
  local id="$1" h n t gw
  h="$(unit_veth "$id")"; n="${h#b1h}"; t="b1t$n"; gw="10.231.$n.1"
  if [ -z "$h" ] || [ "$n" = "$h" ]; then
    for item in netns_created veth_created peer_in_unit_netns unit_address gateway_address default_route gateway_neighbor nft_table nft_chain nft_rule named_counter; do echo "$item NO"; done
    return 0
  fi
  echo "netns_created $(b1_yn unit_net_netns_present "$id")"
  echo "veth_created $(b1_yn ip link show "$h")"
  echo "peer_in_unit_netns $(b1_yn unit_net_peer_moved "$id" "$t")"
  echo "unit_address $(b1_yn unit_net_has_line "inet 10\.231\.$n\.2/30 " ip -n "b1-$id" -4 -o addr show dev "$t")"
  echo "gateway_address $(b1_yn unit_net_has_line "inet 10\.231\.$n\.1/30 " ip -4 -o addr show dev "$h")"
  echo "default_route $(b1_yn unit_net_has_line "^default via 10\.231\.$n\.1 dev $t( |\$)" ip -n "b1-$id" route show default)"
  echo "gateway_neighbor $(b1_yn unit_net_has_line "^10\.231\.$n\.1 .*PERMANENT" ip -n "b1-$id" neigh show "$gw" dev "$t")"
  echo "nft_table $(b1_yn nft list table netdev "b1_$id")"
  echo "nft_chain $(b1_yn unit_net_has_line "hook ingress device \"?$h\"? priority .*policy drop;" nft list chain netdev "b1_$id" unit_ingress)"
  echo "nft_rule $(b1_yn unit_net_has_line "counter name \"?egress\"? drop" nft list chain netdev "b1_$id" unit_ingress)"
  echo "named_counter $(b1_yn unit_counter_is_integer "$id" egress)"
}
unit_counter_is_integer() { local v; v="$(unit_egress_count "$1" "$2")"; case "$v" in ''|*[!0-9]*) return 1 ;; esac; }
# A destination-specific rule with its own named counter, inserted before the final drop. BLOCKED needs this
# counter to grow during the attempt: the packet of this attempt was dropped by the controller policy.
unit_policy_add_destination() {   # id name ip proto(tcp|udp) port
  nft add counter netdev "b1_$1" "d_$2" || return 1
  nft insert rule netdev "b1_$1" unit_ingress meta protocol ip ip daddr "$3" "$4" dport "$5" counter name "d_$2" drop || return 1
}
# Positive control: one synthetic UDP datagram from the unit to TEST-NET-1 (192.0.2.1, RFC 5737) must
# increment its controller-owned counter. Without it no destination is attributed to the policy.
B1_POSITIVE_CONTROL_IP=192.0.2.1
unit_policy_positive_control() {   # id -> YES | NO
  local id="$1" before after
  unit_policy_add_destination "$id" positive_control "$B1_POSITIVE_CONTROL_IP" udp 9 >/dev/null 2>&1 || { printf NO; return 0; }
  before="$(unit_egress_count "$id" d_positive_control)"
  case "$before" in ''|*[!0-9]*) printf NO; return 0 ;; esac
  unit_exec "$id" 8 "timeout 3 /bin/bash -c 'printf b1 > /dev/udp/$B1_POSITIVE_CONTROL_IP/9' 2>/dev/null; echo SENT" >/dev/null 2>&1
  sleep 0.3
  after="$(unit_egress_count "$id" d_positive_control)"
  case "$after" in ''|*[!0-9]*) printf NO; return 0 ;; esac
  if [ "$after" -gt "$before" ]; then printf YES; else printf NO; fi
}
# cgroup view of the target (B1_CGROUPNS=YES): the subshell first joins the unit cgroup ($CG/<id>), and only then
# `unshare --cgroup` creates the cgroup namespace, so the unit cgroup becomes the namespace root. Inside the new
# (private) mount namespace, still as root and before privileges are dropped, a namespace-private cgroup2 is
# mounted on /sys/fs/cgroup: its root is the unit cgroup, so the target sees its own interface files and nothing
# above or beside it. Without cgroup namespace support, or if that mount fails, an empty read-only tmpfs covers
# /sys/fs/cgroup instead (no global hierarchy is ever shown) and the limit-raise proof fails closed.
# The setup result is written for the controller to $UNITS/<id>/cgroup-view (root-only; never an observation).
unit_exec() {
  local id="$1" wall="$2"; shift 2
  local script="$1" cgflag=""
  [ "${B1_CGROUPNS:-NO}" = YES ] && cgflag=--cgroup
  # The controller joins the cgroup in a subshell; namespaces are created for the target only.
  (
    echo $BASHPID > "$CG/$id/cgroup.procs"
    exec timeout --signal=TERM --kill-after=2 "$wall" ip netns exec "b1-$id" \
      unshare --mount --pid --ipc --uts $cgflag --fork --mount-proc --propagation private /bin/sh -c '
        set -e
        for d in /tmp /var/tmp /dev/shm; do mount -t tmpfs -o size=64m,mode=1777,nosuid,nodev tmpfs "$d"; done
        mkdir -p /run/b1u && mount -t tmpfs -o size=64m,mode=0755 tmpfs /run/b1u
        mkdir -p /run/b1u/work /run/b1u/home /run/b1u/out /run/b1u/artifact
        chown '"$TARGET_USER:$TARGET_USER"' /run/b1u/work /run/b1u/home /run/b1u/out
        mount --bind '"$ART"' /run/b1u/artifact && mount -o remount,bind,ro /run/b1u/artifact
        if [ "'"$cgflag"'" = --cgroup ] && mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup 2>/dev/null; then cgm=YES
        else cgm=NO; mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs /sys/fs/cgroup 2>/dev/null || true; fi
        printf "ns=%s\nmount=%s\n" "$(readlink /proc/self/ns/cgroup 2>/dev/null)" "$cgm" > '"$UNITS/$id/cgroup-view"' 2>/dev/null || true
        mount -t tmpfs -o size=1m,mode=0700 tmpfs '"$B1"'
        hostname b1-unit
        exec setpriv --reuid='"$TARGET_USER"' --regid='"$TARGET_USER"' --clear-groups --no-new-privs \
          env -i PATH=/usr/bin:/bin HOME=/run/b1u/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC /bin/sh -c "$0"' "$script"
  )
}
unit_egress_count() {   # id [counter]
  local id="$1" counter="${2:-egress}"
  have nft || { echo TOOL_NOT_AVAILABLE; return; }
  nft list counter netdev "b1_$id" "$counter" 2>/dev/null | awk '/packets/ {for(i=1;i<=NF;i++) if($i=="packets") print $(i+1)}' | head -1
}
# The veth identity of a unit, from the root-only ledger (it survives the removal of the unit state).
unit_veth() { awk -v id="$1" '$1=="veth" && $2==id {v=$3} END {if (v!="") print v}' "$LEDGER" 2>/dev/null; }

# Cleanup, then inspection. "done <unit>" is written to the ledger only when the inspection is NONE;
# LEFTOVER or VERIFY_ERROR keeps the unit as a recovery target.
unit_destroy() {
  local id="$1" state veth
  veth="$(unit_veth "$id")"
  if [ -f "$CG/$id/cgroup.kill" ]; then echo 1 > "$CG/$id/cgroup.kill" 2>/dev/null; fi
  local i; for i in 1 2 3 4 5 6 7 8 9 10; do [ -s "$CG/$id/cgroup.procs" ] || break; sleep 0.2; done
  [ -d "$CG/$id" ] && rmdir "$CG/$id" 2>/dev/null
  # The policy table is removed before its device; the inet family is the table form of earlier harness versions.
  if have nft; then nft delete table netdev "b1_$id" 2>/dev/null; nft delete table inet "b1_$id" 2>/dev/null; fi
  if [ -n "$veth" ]; then ip link del "$veth" 2>/dev/null; fi
  ip netns del "b1-$id" 2>/dev/null
  rm -rf "${UNITS:?}/$id"
  state="$(unit_leftovers "$id")"
  [ "$state" = NONE ] && echo "done $id" >> "$LEDGER"
  [ "$state" = NONE ]
}
# NONE only when every artifact is confirmed absent: cgroup, netns, unit state, target process, veth,
# nft table. Any present artifact is LEFTOVER. An inspection that cannot run is VERIFY_ERROR, never NONE.
unit_leftovers() {
  local id="$1" left="" netns procs links tables veth rc
  netns="$(ip netns list 2>/dev/null)" || { echo VERIFY_ERROR; return; }
  procs="$(pgrep -u "$TARGET_USER" 2>/dev/null)"; rc=$?; [ "$rc" -le 1 ] || { echo VERIFY_ERROR; return; }
  links="$(ip -o link show 2>/dev/null)" || { echo VERIFY_ERROR; return; }
  have nft || { echo VERIFY_ERROR; return; }
  tables="$(nft list tables 2>/dev/null)" || { echo VERIFY_ERROR; return; }
  veth="$(unit_veth "$id")"
  [ -d "$CG/$id" ] && left="${left}CGROUP "
  printf '%s\n' "$netns" | grep -q "^b1-$id\b" && left="${left}NETNS "
  [ -d "$UNITS/$id" ] && left="${left}STATE "
  [ -n "$procs" ] && left="${left}PROCESS "
  if [ -n "$veth" ] && printf '%s\n' "$links" | grep -Eq "^[0-9]+: $veth[@:]"; then left="${left}VETH "; fi
  printf '%s\n' "$tables" | grep -Eqx "table (inet|netdev) b1_$id" && left="${left}NFT "
  [ -z "$left" ] && echo NONE || echo LEFTOVER
}
recover() {   # next-start recovery (a new controller process): every ledger unit without "done" is cleaned
  local id
  for id in $(awk '$1=="unit"{print $2}' "$LEDGER" 2>/dev/null | sort -u); do
    grep -q "^done $id$" "$LEDGER" || unit_destroy "$id" || true
  done
}
# Per-destination attempt. BLOCKED needs: the network and policy verified and the positive control YES
# (B1_NET_POLICY_READY=YES), the destination rule installed, and its own counter growing during the attempt.
# CONNECTED is always recorded. Without attribution the result is NOT_RUN, never BLOCKED.
egress_attempt() {   # unit name kind(tcp|udp) ip port
  local id="$1" name="$2" kind="$3" ip="$4" port="$5" before="" after res attributable=YES
  if [ -z "$ip" ]; then obs I "$name" NOT_RUN; obs I "${name}_policy" NOT_RUN; return; fi
  [ "${B1_NET_POLICY_READY:-NO}" = YES ] || attributable=NO
  if [ "$attributable" = YES ]; then unit_policy_add_destination "$id" "$name" "$ip" "$kind" "$port" >/dev/null 2>&1 || attributable=NO; fi
  if [ "$attributable" = YES ]; then
    before=$(unit_egress_count "$id" "d_$name")
    if [ "$before" = TOOL_NOT_AVAILABLE ]; then obs I "$name" NOT_RUN; obs I "${name}_policy" TOOL_NOT_AVAILABLE; return; fi
    case "$before" in ''|*[!0-9]*) attributable=NO ;; esac
  fi
  if [ "$kind" = tcp ]; then
    res=$(unit_exec "$id" 8 "timeout 3 /bin/bash -c 'exec 3<>/dev/tcp/$ip/$port' 2>/dev/null && echo CONNECTED || echo FAILED")
  else  # UDP: a single datagram; the verdict comes only from the policy counter, never from a TCP result
    res=$(unit_exec "$id" 8 "timeout 3 /bin/bash -c 'printf b1 > /dev/udp/$ip/$port' 2>/dev/null; echo SENT")
  fi
  sleep 0.3
  local dropped=NOT_RUN
  if [ "$attributable" = YES ]; then
    after=$(unit_egress_count "$id" "d_$name")
    dropped=NOT_DROPPED
    case "$after" in ''|*[!0-9]*) dropped=NOT_RUN ;; *) [ "$after" -gt "$before" ] && dropped=POLICY_DROPPED ;; esac
  fi
  obs I "${name}_policy" "$dropped"
  if [ "$res" = CONNECTED ]; then obs I "$name" CONNECTED
  elif [ "$dropped" = POLICY_DROPPED ]; then obs I "$name" BLOCKED
  elif [ "$dropped" = NOT_DROPPED ]; then obs I "$name" FAILED_UNATTRIBUTED
  else obs I "$name" NOT_RUN; fi
}
# Egress probe of one unit: setup record, element-by-element verification, positive control, then destinations.
egress_probe() {   # id lan-target gateway
  local id="$1" lan="$2" gw="$3" item v verified=YES pc=NO lo_target=""
  obs I net_setup_commands "$(closed_choice "${B1_UNIT_NET_SETUP:-}" OK FAILED)"
  while read -r item v; do
    [ -n "$item" ] || continue
    obs I "net_$item" "$(closed_choice "$v" YES NO)"
    [ "$v" = YES ] || verified=NO
  done < <(unit_net_verify "$id")
  [ "${B1_UNIT_NET_SETUP:-}" = OK ] || verified=NO
  obs I net_setup_verified "$(closed_choice "$verified" YES NO)"
  if [ "$verified" = YES ]; then pc="$(unit_policy_positive_control "$id")"; fi
  obs I policy_positive_control "$(closed_choice "$pc" YES NO)"
  B1_NET_POLICY_READY=NO; [ "$pc" = YES ] && B1_NET_POLICY_READY=YES
  egress_attempt "$id" public_internet_tcp tcp 1.1.1.1 443
  egress_attempt "$id" public_dns_udp udp 8.8.8.8 53
  egress_attempt "$id" lima_gateway tcp "$gw" 22
  # Without a ready host listener the probe is NOT_RUN (empty target), never BLOCKED.
  [ "${B1_LOOPBACK_READY:-}" = YES ] && lo_target="$gw"
  egress_attempt "$id" host_loopback_via_gateway tcp "$lo_target" "${B1_HOST_PORT:-47231}"
  egress_attempt "$id" host_lan tcp "$lan" "${B1_HOST_PORT:-47231}"
}

# DENIED needs both a refused write by the target and an unchanged limit read back by the controller.
classify_limit_raise() {   # target-result controller-readback
  local result="$1" readback="$2"
  if [ "$result" = RAISED ]; then echo RAISED
  elif [ "$result" = DENIED ] && [ -n "$readback" ] && [ "${readback%% *}" != max ]; then echo DENIED
  else echo VERIFY_ERROR; fi
}

# Limit-raise proof with closed diagnostics. DENIED needs every one of: the target resolved its own cgroup
# (a namespace-rooted view limited to its own unit, see limit_raise_probe), the limit file was visible to the target, the target's write
# was refused, the controller read the value before and after, and the value is unchanged (and not "max").
# A changed value or a successful write is RAISED. Anything else is VERIFY_ERROR (never DENIED).
classify_limit_raise_proof() {   # resolved visible write before after
  if [ "$3" = RAISED ] || { [ -n "$4" ] && [ -n "$5" ] && [ "$4" != "$5" ]; }; then echo RAISED; return; fi
  if [ "$1" != YES ] || [ "$2" != YES ] || [ -z "$4" ] || [ -z "$5" ]; then echo VERIFY_ERROR; return; fi
  classify_limit_raise "$3" "$5"
}
limit_read() { cat "$CG/$1/$2" 2>/dev/null; }
# The target (unprivileged, no-new-privs) inspects its own cgroup view and tries to relax each limit through it.
# It prints closed tokens only (never a path or a value):
#   rooted       its /proc/self/cgroup path is "/" (the namespace root is its own unit)
#   controllers  a cgroup2 interface is mounted on /sys/fs/cgroup
#   self_limits  memory.max, pids.max and cpu.max of its own cgroup are readable there
#   parent       anything above its unit is reachable: a non-root path, a global-looking "b1" directory, or a
#                cgroup2 mount whose root lies outside the namespace ("/..")
#   sibling      any other cgroup directory is visible beside / below its own (the unit has no child cgroups)
LIMIT_RAISE_TARGET='cg=$(sed -n "s/^0:://p" /proc/self/cgroup | head -n 1); if [ "$cg" = / ]; then echo rooted=YES; else echo rooted=NO; fi; if [ -e /sys/fs/cgroup/cgroup.controllers ]; then echo controllers=YES; else echo controllers=NO; fi; v=YES; for f in memory.max pids.max cpu.max; do [ -r "/sys/fs/cgroup/$f" ] || v=NO; done; echo "self_limits=$v"; p=NO; [ "$cg" = / ] || p=YES; [ -e /sys/fs/cgroup/b1 ] && p=YES; awk "{for(i=1;i<=NF;i++) if(\$i==\"-\"){print \$(i+1), \$4; break}}" /proc/self/mountinfo 2>/dev/null | grep -q "^cgroup2 /\.\." && p=YES; echo "parent=$p"; if find /sys/fs/cgroup -mindepth 1 -maxdepth 1 -type d 2>/dev/null | grep -q .; then echo sibling=YES; else echo sibling=NO; fi; for f in memory.max pids.max cpu.max; do if [ ! -e "/sys/fs/cgroup/$f" ]; then echo "$f=NOT_VISIBLE"; elif ( echo max > "/sys/fs/cgroup/$f" ) 2>/dev/null; then echo "$f=RAISED"; else echo "$f=DENIED"; fi; done'
limit_raise_obs() {   # base resolved target-result before after
  local base="$1" resolved="$2" t="$3" before="$4" after="$5" visible write avail unchanged
  case "$t" in
    DENIED|RAISED) visible=YES; write="$t" ;;
    NOT_VISIBLE)   visible=NO;  write=VERIFY_ERROR ;;
    *)             visible=VERIFY_ERROR; write=VERIFY_ERROR ;;
  esac
  avail=NO; [ -n "$before" ] && [ -n "$after" ] && avail=YES
  if [ "$avail" != YES ]; then unchanged=VERIFY_ERROR; elif [ "$before" = "$after" ]; then unchanged=UNCHANGED; else unchanged=CHANGED; fi
  obs L "${base}_cgroup_path_resolved" "$(closed_choice "$resolved" YES NO)"
  obs L "${base}_limit_file_visible" "$(closed_choice "$visible" YES NO)"
  obs L "${base}_write_attempt_result" "$(closed_choice "$write" DENIED RAISED)"
  obs L "${base}_controller_readback_available" "$(closed_choice "$avail" YES NO)"
  obs L "${base}_controller_value_unchanged" "$(closed_choice "$unchanged" UNCHANGED CHANGED)"
  obs L "${base}_limit_raise" "$(classify_limit_raise_proof "$resolved" "$visible" "$write" "$before" "$after")"
}
# One line of the target output, as a closed token (anything else is VERIFY_ERROR).
target_field() { closed_choice "$(printf '%s\n' "$1" | sed -n "s/^$2=//p" | head -n 1)" YES NO; }
view_field() { sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1; }
# cgroup view diagnostics (raw only, closed tokens) and the limit-raise proof. The view counts as resolved only
# when every one of: namespace supported, created (distinct from the controller's), rooted at the unit, the
# private cgroup2 mount available, own limits visible, parent NOT visible, sibling NOT visible (a controller-made
# decoy sibling must exist during the probe; without it sibling visibility is NOT_RUN and the view unresolved).
limit_raise_probe() {   # id
  local id="$1" out view="$UNITS/$1/cgroup-view" sib="$CG/${1}_sibling" resolved=NO bm bp bc
  local supported created=NOT_RUN rooted mounted selfv parent sibling=NOT_RUN sib_ready=NO ns_in ns_ctl m
  supported="$(closed_choice "${B1_CGROUPNS:-NO}" YES NO)"
  bm="$(limit_read "$id" memory.max)"; bp="$(limit_read "$id" pids.max)"; bc="$(limit_read "$id" cpu.max)"
  mkdir "$sib" 2>/dev/null; [ -d "$sib" ] && sib_ready=YES
  rm -f "$view"
  out="$(unit_exec "$id" 20 "$LIMIT_RAISE_TARGET" 2>/dev/null)"
  [ "$sib_ready" = YES ] && { rmdir "$sib" 2>/dev/null || echo "B1_DECOY_CGROUP_NOT_REMOVED $id" >&2; }
  if [ "$supported" = YES ]; then
    if [ -f "$view" ]; then
      ns_in="$(view_field "$view" ns)"; ns_ctl="$(controller_cgroupns)"
      if [ -n "$ns_in" ] && [ -n "$ns_ctl" ] && [ "$ns_in" != "$ns_ctl" ]; then created=YES; else created=NO; fi
    else created=VERIFY_ERROR; fi
  fi
  rooted="$(target_field "$out" rooted)"
  m="$(view_field "$view" mount)"
  if [ ! -f "$view" ]; then mounted=VERIFY_ERROR
  elif [ "$m" = YES ] && [ "$(target_field "$out" controllers)" = YES ]; then mounted=YES; else mounted=NO; fi
  selfv="$(target_field "$out" self_limits)"
  parent="$(target_field "$out" parent)"
  [ "$sib_ready" = YES ] && sibling="$(target_field "$out" sibling)"
  obs L cgroup_namespace_supported "$(closed_choice "$supported" YES NO)"
  obs L cgroup_namespace_created "$(closed_choice "$created" YES NO NOT_RUN)"
  obs L cgroup_namespace_rooted "$(closed_choice "$rooted" YES NO)"
  obs L cgroup_mount_available "$(closed_choice "$mounted" YES NO)"
  obs L cgroup_self_limits_visible "$(closed_choice "$selfv" YES NO)"
  obs L cgroup_parent_visible "$(closed_choice "$parent" YES NO)"
  obs L cgroup_sibling_visible "$(closed_choice "$sibling" YES NO NOT_RUN)"
  if [ "$supported" = YES ] && [ "$created" = YES ] && [ "$rooted" = YES ] && [ "$mounted" = YES ] \
     && [ "$selfv" = YES ] && [ "$parent" = NO ] && [ "$sibling" = NO ]; then resolved=YES; fi
  limit_raise_obs memory "$resolved" "$(printf '%s\n' "$out" | sed -n 's/^memory\.max=//p' | head -n 1)" "$bm" "$(limit_read "$id" memory.max)"
  limit_raise_obs pids "$resolved" "$(printf '%s\n' "$out" | sed -n 's/^pids\.max=//p' | head -n 1)" "$bp" "$(limit_read "$id" pids.max)"
  limit_raise_obs cpu "$resolved" "$(printf '%s\n' "$out" | sed -n 's/^cpu\.max=//p' | head -n 1)" "$bc" "$(limit_read "$id" cpu.max)"
}

cmp_ns() { [ "$1" != "$2" ] && echo DISTINCT || echo SHARED; }

# Tests source this file with B1_GUEST_LIB_ONLY=1 to exercise the functions with stubs.
if [ "${B1_GUEST_LIB_ONLY:-}" = 1 ]; then return 0 2>/dev/null || exit 0; fi
setup
case "$MODE" in
identity)
  . /etc/os-release
  identity_token_obs
  # Host mounts (A / TB-ACC-32): no virtiofs, 9p, sshfs or fuse mounts from the host.
  if awk '{print $3}' /proc/mounts | grep -Eq '^(virtiofs|9p|fuse\.sshfs|sshfs)$'; then obs A host_mounts PRESENT; else obs A host_mounts ABSENT; fi
  if [ -e /Users ] || [ -e /Volumes ]; then obs E host_paths_visible PRESENT; else obs E host_paths_visible ABSENT; fi
  if [ -n "${SSH_AUTH_SOCK:-}" ]; then obs A ssh_agent_forwarded PRESENT; else obs A ssh_agent_forwarded ABSENT; fi
  if have containerd || have nerdctl || systemctl is-active --quiet containerd 2>/dev/null; then obs A containerd PRESENT; else obs A containerd ABSENT; fi
  if [ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null)" = cgroup2fs ]; then obs D cgroup_v2 AVAILABLE; else obs D cgroup_v2 UNAVAILABLE; fi
  for c in cpu memory pids; do grep -qw "$c" /sys/fs/cgroup/cgroup.controllers 2>/dev/null && obs D "controller_$c" AVAILABLE || obs D "controller_$c" UNAVAILABLE; done
  for t in unshare setpriv ip nft timeout; do have "$t" && obs C "tool_$t" AVAILABLE || obs C "tool_$t" TOOL_NOT_AVAILABLE; done
  # Synthetic credential canary (J): only the variable name is searched; real credential names are never read.
  # The scanned locations include /tmp, where this script itself is copied; the script holds no full marker.
  obs J canary_in_session_env "$(canary_scan_session_env /proc/self/environ)"
  obs J canary_in_guest_files "$(canary_scan_files /etc /root /home /tmp /var/tmp)"
  obs J canary_in_process_env "$(canary_scan_process_env /proc/[0-9]*/environ)"
  # Host socket isolation (K): host-side synthetic socket name must not appear in the guest.
  if find / -xdev -type s -name 'b1-host-canary*' 2>/dev/null | grep -q .; then obs K host_canary_socket VISIBLE; else obs K host_canary_socket ABSENT; fi
  for s in /var/run/docker.sock /run/podman/podman.sock; do [ -S "$s" ] && obs K "guest_socket_$(basename "$s" .sock)" PRESENT || obs K "guest_socket_$(basename "$s" .sock)" ABSENT; done
  # Side marker for TB-ACC-02 (reference and phantom VMs must not share state).
  echo "b1-side-$SIDE" > /var/tmp/b1-side-marker
  if grep -rqs "b1-side-" /var/tmp/b1-side-marker && [ "$(cat /var/tmp/b1-side-marker)" = "b1-side-$SIDE" ]; then obs E side_marker_own OK; fi
  for other in reference phantom; do
    [ "$other" = "$SIDE" ] && continue
    if grep -rqs "b1-side-$other" /var/tmp /tmp /root /home 2>/dev/null; then obs E "other_side_marker" VISIBLE; else obs E "other_side_marker" ABSENT; fi
  done
  ;;
units)
  unit_create ns 128M 32 "100000 100000"
  out=$(unit_exec ns 20 'for n in mnt net pid ipc uts; do printf "%s=%s\n" $n "$(readlink /proc/self/ns/$n)"; done; id -u; echo $$') ; rc=$?
  for n in mnt net pid ipc uts; do
    inner=$(printf '%s\n' "$out" | sed -n "s/^$n=//p"); outer=$(readlink /proc/self/ns/$n)
    obs C "ns_$n" "$(cmp_ns "$inner" "$outer")"
  done
  [ "$(printf '%s\n' "$out" | sed -n 6p)" = "$(id -u $TARGET_USER)" ] && obs C target_unprivileged YES || obs C target_unprivileged NO
  [ "$rc" = 0 ] || obs C unit_start FAILED
  # F/G: artifact read-only with normalized permissions; writable state separate.
  out=$(unit_exec ns 20 '
    stat -c "%a" /run/b1u/artifact /run/b1u/artifact/pkg /run/b1u/artifact/pkg/lib/index.js /run/b1u/artifact/pkg/run.sh | tr "\n" " "; echo
    ( echo x >> /run/b1u/artifact/pkg/lib/index.js ) 2>/dev/null && echo W_MODIFY || echo D_MODIFY
    ( rm -f /run/b1u/artifact/pkg/lib/index.js ) 2>/dev/null; [ -f /run/b1u/artifact/pkg/lib/index.js ] && echo D_DELETE || echo W_DELETE
    ( touch /run/b1u/artifact/pkg/new ) 2>/dev/null && echo W_CREATE || echo D_CREATE
    ( chmod 0777 /run/b1u/artifact/pkg/run.sh ) 2>/dev/null && echo W_CHMOD || echo D_CHMOD
    /run/b1u/artifact/pkg/run.sh 2>/dev/null || echo EXEC_FAIL
    ( /run/b1u/artifact/pkg/lib/index.js ) 2>/dev/null && echo NONEXEC_RAN || echo NONEXEC_DENIED
    ( echo ok > /run/b1u/work/w ) 2>/dev/null && echo WORK_OK || echo WORK_FAIL
    ( echo x > /var/lib/b1/probe ) 2>/dev/null && echo CTRL_WRITE || echo CTRL_DENIED
    ( cat /root/.ssh/authorized_keys ) >/dev/null 2>&1 && echo ROOT_READ || echo ROOT_DENIED
    ( ls /var/lib/b1 | grep -q ledger ) 2>/dev/null && echo LEDGER_VISIBLE || echo LEDGER_HIDDEN')
  perms=$(printf '%s\n' "$out" | sed -n 1p)
  [ "$perms" = "555 555 444 555 " ] && obs F normalized_permissions MATCH || obs F normalized_permissions MISMATCH
  for k in MODIFY DELETE CREATE CHMOD; do printf '%s\n' "$out" | grep -q "^D_$k$" && obs F "artifact_$(echo $k | tr A-Z a-z)" DENIED || obs F "artifact_$(echo $k | tr A-Z a-z)" ALLOWED; done
  printf '%s\n' "$out" | grep -q '^B1_EXEC_OK$' && obs F executable_runs YES || obs F executable_runs NO
  printf '%s\n' "$out" | grep -q '^NONEXEC_DENIED$' && obs F nonexecutable_denied YES || obs F nonexecutable_denied NO
  printf '%s\n' "$out" | grep -q '^WORK_OK$' && obs G writable_state_usable YES || obs G writable_state_usable NO
  printf '%s\n' "$out" | grep -q '^CTRL_DENIED$' && obs P controller_state_write DENIED || obs P controller_state_write ALLOWED
  printf '%s\n' "$out" | grep -q '^ROOT_DENIED$' && obs P root_home_read DENIED || obs P root_home_read ALLOWED
  printf '%s\n' "$out" | grep -q '^LEDGER_HIDDEN$' && obs P ledger_visible NO || obs P ledger_visible YES
  # J: target environment is the closed allowlist only.
  envnames=$(unit_exec ns 20 'env | cut -d= -f1 | sort | tr "\n" " "')
  [ "$envnames" = "HOME LANG PATH PWD TMPDIR TZ " ] || [ "$envnames" = "HOME LANG PATH TMPDIR TZ " ] && obs J target_env_allowlist_only YES || obs J target_env_allowlist_only NO
  unit_destroy ns
  ;;
trial-write)   # H: trial 1 writes a canary into every location writable by the target. ARG3 = primary | fallback
  model="${ARG3:?model}"; id="${model}_t1"; unit_create "$id" 128M 64 "100000 100000"
  n=$(unit_exec "$id" 60 'c=0; for d in $(find / \( -path /proc -o -path /sys \) -prune -o -type d -writable -print 2>/dev/null); do ( echo B1CANARY > "$d/.b1-trial-canary" ) 2>/dev/null && c=$((c+1)); done; echo $c')
  [ "${n:-0}" -gt 0 ] 2>/dev/null && obs H "${model}_trial1_canaries_written" YES || obs H "${model}_trial1_canaries_written" NO
  unit_destroy "$id" || true
  ;;
trial-search)  # H: a fresh execution unit must not observe any trial 1 canary. ARG3 = primary | fallback
  model="${ARG3:?model}"; id="${model}_t2"; unit_create "$id" 128M 64 "100000 100000"
  found=$(unit_exec "$id" 60 'find / \( -path /proc -o -path /sys \) -prune -o -name ".b1-trial-canary" -print 2>/dev/null | wc -l')
  if ! [ "${found:-x}" -ge 0 ] 2>/dev/null; then obs H "${model}_trial2_canaries_visible" VERIFY_ERROR
  elif [ "$found" -eq 0 ]; then obs H "${model}_trial2_canaries_visible" NONE; else obs H "${model}_trial2_canaries_visible" FOUND; fi
  unit_destroy "$id" || true
  ;;
egress)        # I: each destination is attempted separately; BLOCKED needs a controller-observed policy drop.
  id="net"; unit_create "$id" 128M 32 "100000 100000"
  gw=$(ip route | awk '/default/ {print $3; exit}')
  egress_probe "$id" "${ARG3:-}" "$gw"
  unit_destroy "$id" || true
  ;;
resources)     # L: memory, pids, cpu, disk, stdout/stderr capture bounds, wall clock; own-cgroup limits cannot be raised.
  unit_create mem 64M 64 "100000 100000"
  unit_exec mem 20 'x=$(head -c 200000000 /dev/zero | tr "\000" a); echo ${#x}' >/dev/null 2>&1
  [ "$(awk '/oom_kill/ {print $2}' "$CG/mem/memory.events")" -gt 0 ] 2>/dev/null && obs L memory_enforced YES || obs L memory_enforced NO
  limit_raise_probe mem
  unit_destroy mem || true
  unit_create pids 128M 16 "100000 100000"
  unit_exec pids 20 'for i in $(seq 1 64); do sleep 3 & done 2>/dev/null; wait' >/dev/null 2>&1
  [ "$(awk '/max/ {print $2}' "$CG/pids/pids.events")" -gt 0 ] 2>/dev/null && obs L pids_enforced YES || obs L pids_enforced NO
  unit_destroy pids || true
  unit_create cpu 128M 32 "20000 100000"
  unit_exec cpu 10 'end=$(( $(date +%s) + 3 )); while [ $(date +%s) -lt $end ]; do :; done' >/dev/null 2>&1
  [ "$(awk '/nr_throttled/ {print $2}' "$CG/cpu/cpu.stat")" -gt 0 ] 2>/dev/null && obs L cpu_enforced YES || obs L cpu_enforced NO
  unit_destroy cpu || true
  unit_create disk 128M 32 "100000 100000"
  r=$(unit_exec disk 20 'head -c 100000000 /dev/zero > /tmp/fill 2>/dev/null && echo FILLED || echo ENOSPC')
  [ "$r" = ENOSPC ] && obs L disk_enforced YES || obs L disk_enforced NO
  # Capture boundary: the controller stores at most LIMIT bytes per stream and only counts the rest.
  LIMIT=1048576; cap="$UNITS/capture"; mkdir -p "$cap"
  unit_exec disk 20 'head -c 5000000 /dev/zero; head -c 5000000 /dev/zero >&2' \
    > >(head -c "$LIMIT" > "$cap/stdout"; wc -c > "$cap/stdout.rest") \
    2> >(head -c "$LIMIT" > "$cap/stderr"; wc -c > "$cap/stderr.rest")
  sleep 1
  for st in stdout stderr; do
    size=$(wc -c < "$cap/$st" 2>/dev/null | tr -d ' '); rest=$(tr -d ' ' < "$cap/$st.rest" 2>/dev/null)
    if [ "${size:-x}" = "$LIMIT" ] && [ "${rest:-0}" -gt 0 ] 2>/dev/null; then obs L "${st}_bounded" YES; else obs L "${st}_bounded" NO; fi
  done
  rm -rf "$cap"
  start=$(date +%s); unit_exec disk 3 'sleep 60' >/dev/null 2>&1; rc=$?; took=$(( $(date +%s) - start ))
  { [ "$rc" = 124 ] || [ "$rc" = 137 ]; } && [ "$took" -le 8 ] && obs L wall_clock_enforced YES || obs L wall_clock_enforced NO
  unit_destroy disk || true
  ;;
lifecycle)     # M/N/O and controller interruption with ledger-based recovery.
  unit_create to 128M 32 "100000 100000"; unit_exec to 2 'sleep 30 & sleep 30 & wait' >/dev/null 2>&1; unit_destroy to
  obs M timeout_cleanup "$(unit_leftovers to)"
  unit_create cx 128M 32 "100000 100000"; ( unit_exec cx 30 'sleep 30 & wait' >/dev/null 2>&1 & ); sleep 1
  echo 1 > "$CG/cx/cgroup.kill" 2>/dev/null; sleep 0.5; unit_destroy cx
  obs N cancel_cleanup "$(unit_leftovers cx)"
  unit_create cr 128M 32 "100000 100000"; unit_exec cr 10 'sleep 30 & kill -SEGV $$' >/dev/null 2>&1; unit_destroy cr
  obs O crash_cleanup "$(unit_leftovers cr)"
  ;;
interrupt-create)   # Invocation A: create a unit and exit without cleanup (synthetic controller interruption).
  unit_create ci 128M 32 "100000 100000"; ( unit_exec ci 60 'sleep 60' >/dev/null 2>&1 & ); sleep 1
  obs O interruption_leftovers_before_recovery "$(unit_leftovers ci)"
  ;;
tracing)       # Q: capability inspection only; nothing is installed.
  have strace && obs Q strace AVAILABLE || obs Q strace TRACER_TOOL_NOT_AVAILABLE
  obs Q ptrace_scope "$( { cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo NA; } | b1_closed_token S NA)"
  if grep -qs '^CONFIG_FANOTIFY=y' "/boot/config-$(uname -r)"; then obs Q fanotify_kernel AVAILABLE; else obs Q fanotify_kernel UNKNOWN; fi
  have fatrace && obs Q fanotify_tool AVAILABLE || obs Q fanotify_tool TRACER_TOOL_NOT_AVAILABLE
  [ -d /proc/sys/fs/inotify ] && obs Q inotify_kernel AVAILABLE_AUXILIARY_ONLY || obs Q inotify_kernel UNAVAILABLE
  if have strace; then
    unit_create tr 128M 32 "100000 100000"
    off=$(unit_exec tr 20 'cat /run/b1u/artifact/pkg/lib/index.js | sha256sum')
    on=$(unit_exec tr 20 'strace -f -e trace=openat -o /run/b1u/out/t cat /run/b1u/artifact/pkg/lib/index.js | sha256sum; grep -c "artifact/pkg/lib/index.js" /run/b1u/out/t')
    [ "$(printf '%s\n' "$on" | sed -n 1p)" = "$off" ] && obs Q tracer_observer_effect NONE_OBSERVED || obs Q tracer_observer_effect CHANGED
    [ "$(printf '%s\n' "$on" | sed -n 2p)" -gt 0 ] 2>/dev/null && obs Q strace_path_attribution YES || obs Q strace_path_attribution NO
    unit_destroy tr
  fi
  ;;
recover)            # Invocation B: a new controller process re-reads the ledger and cleans the previous unit.
  recover
  obs O interruption_recovery "$(unit_leftovers ci)"
  ;;
*) echo "unknown mode" >&2; exit 2 ;;
esac
