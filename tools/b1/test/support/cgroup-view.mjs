// Stub harness for limit_raise_probe (probe-guest.sh). Emulates the controller side (unit cgroup files, the
// cgroup-view status the unit setup writes, the controller's own cgroup namespace) and the target output.
// No VM, no real cgroup: every input is a fixture.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseObservations } from '../../sanitize-evidence.mjs';

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const DEFAULT_FILES = Object.freeze({ 'memory.max': '67108864', 'pids.max': '64', 'cpu.max': '100000 100000' });
export const ALL_DENIED = Object.freeze(['memory.max=DENIED', 'pids.max=DENIED', 'cpu.max=DENIED']);
// A correct namespace-rooted view: supported, created, rooted, mounted, own limits visible, no parent, no sibling.
export const GOOD_VIEW = Object.freeze({ supported: 'YES', viewFile: true, nsIn: 'cgroup:[4026532999]', nsCtl: 'cgroup:[4026531835]', mount: 'YES', rooted: 'YES', controllers: 'YES', selfLimits: 'YES', parent: 'NO', sibling: 'NO', decoy: true });

// Runs limit_raise_probe on unit "mem" with the given fixture; returns the parsed observations and the work dir.
export function runLimitProbe(dir, guestPath, { target = ALL_DENIED, files = DEFAULT_FILES, mutate = '', view = {} } = {}) {
  const v = { ...GOOD_VIEW, ...view };
  const cg = path.join(dir, 'cgroot', 'b1'), units = path.join(dir, 'units');
  fs.mkdirSync(path.join(cg, 'mem'), { recursive: true }); fs.mkdirSync(path.join(units, 'mem'), { recursive: true });
  for (const [f, val] of Object.entries(files)) fs.writeFileSync(path.join(cg, 'mem', f), `${val}\n`);
  const lines = [];
  for (const [k, key] of [['rooted', 'rooted'], ['controllers', 'controllers'], ['selfLimits', 'self_limits'], ['parent', 'parent'], ['sibling', 'sibling']])
    if (v[k] !== undefined && v[k] !== null) lines.push(`${key}=${v[k]}`);
  lines.push(...target);
  const viewWrite = v.viewFile ? `printf 'ns=%s\\nmount=%s\\n' ${q(v.nsIn)} ${q(v.mount)} > "$UNITS/mem/cgroup-view";` : '';
  const decoy = v.decoy ? '' : 'mkdir() { return 1; };';
  const script = `B1_GUEST_LIB_ONLY=1 source ${q(guestPath)}; CG=${q(cg)}; UNITS=${q(units)}; B1_CGROUPNS=${q(v.supported)};
    controller_cgroupns() { printf '%s' ${q(v.nsCtl)}; }; ${decoy}
    unit_exec() { echo "exec $1" >> ${q(path.join(dir, 'calls'))}; [ -d "$CG/mem_sibling" ] && echo decoy_present >> ${q(path.join(dir, 'calls'))}; ${viewWrite} ${mutate} printf '%s\\n' ${lines.map(q).join(' ')}; };
    limit_raise_probe mem; [ -d "$CG/mem_sibling" ] && echo DECOY_LEFT >&2; true`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 30000 });
  if (r.status !== 0) throw new Error(`limit probe stub failed: ${r.stderr}`);
  const obs = parseObservations(r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => l.replace(/^\{/, '{"side":"reference",')).join('\n') + '\n');
  return { obs, stdout: r.stdout, stderr: r.stderr, calls: fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : '' };
}
export const val = (list, check) => list.find((o) => o.check === check)?.observed;
