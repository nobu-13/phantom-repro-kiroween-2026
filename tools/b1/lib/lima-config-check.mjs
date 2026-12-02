#!/usr/bin/env node
// Structural check of the actual Lima instance configuration (TB-ACC-32) from `limactl list --json`.
// Prints one `cfg_<key>=YES|NO|VERIFY_ERROR` line per check. A missing value is VERIFY_ERROR, never YES.
// networkOpts.hostLoopback is not checked: it does not exist in Lima v2.2.1 (limitation recorded in pins.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const empty = (v) => v === null || (Array.isArray(v) && v.length === 0);
export const CONFIG_CHECKS = Object.freeze([
  ['vm_type_vz', (c) => c.vmType, (v) => v === 'vz'],
  ['arch_aarch64', (c) => c.arch, (v) => v === 'aarch64'],
  ['plain', (c) => c.plain, (v) => v === true],
  ['no_mounts', (c) => (Object.hasOwn(c, 'mounts') ? c.mounts : null), empty],
  ['no_port_forwards', (c) => (Object.hasOwn(c, 'portForwards') ? c.portForwards : null), empty],
  ['no_forward_agent', (c) => c.ssh?.forwardAgent, (v) => v === false],
  ['no_forward_x11', (c) => c.ssh?.forwardX11, (v) => v === false],
  ['no_load_dot_ssh_pubkeys', (c) => c.ssh?.loadDotSSHPubKeys, (v) => v === false],
  ['no_propagate_proxy_env', (c) => c.propagateProxyEnv, (v) => v === false],
  ['no_containerd_system', (c) => c.containerd?.system, (v) => v === false],
  ['no_containerd_user', (c) => c.containerd?.user, (v) => v === false],
  ['no_host_resolver', (c) => c.hostResolver?.enabled, (v) => v === false],
]);

export function checkLimaConfig(text) {
  let instance;
  try {
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    if (lines.length !== 1) throw new Error('expected exactly one instance');
    instance = JSON.parse(lines[0]);
  } catch {
    return CONFIG_CHECKS.map(([key]) => [`cfg_${key}`, 'VERIFY_ERROR']);
  }
  const config = instance && typeof instance.config === 'object' && instance.config !== null ? instance.config : undefined;
  return CONFIG_CHECKS.map(([key, get, ok]) => {
    if (config === undefined) return [`cfg_${key}`, 'VERIFY_ERROR'];
    const v = get(config);
    if (v === undefined) return [`cfg_${key}`, 'VERIFY_ERROR'];
    return [`cfg_${key}`, ok(v) ? 'YES' : 'NO'];
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const text = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const [k, v] of checkLimaConfig(text)) console.log(`${k}=${v}`);
}
