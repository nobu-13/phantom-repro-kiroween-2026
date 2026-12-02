#!/usr/bin/env node
// EC-01 Node.js runtime pin: validation (offline), SHASUMS256.txt matching and the B1 pin binding.
// Floating versions, unofficial origins and inconsistent archive names are rejected. No network access here.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const B2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(B2E_DIR, '../..');
export const PINS_FILE = path.join(B2E_DIR, 'config/pins.json');
export const OFFICIAL_ORIGIN = 'https://nodejs.org/dist/';
const EXACT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function loadPins(file = PINS_FILE) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// Exact MAJOR.MINOR.PATCH only. "latest", "lts/*", "26", "26.13", "v26.13.0", "26.x", "^26.13.0", "26.13.0-rc.1" are floating or not exact.
export function isExactVersion(v) { return typeof v === 'string' && EXACT_SEMVER.test(v); }

export function validateNodePin(node) {
  const errors = [];
  if (!node || typeof node !== 'object') return ['node_pin_missing'];
  const v = node.version;
  if (!isExactVersion(v)) errors.push('floating_or_inexact_version');
  if (node.platform !== 'linux') errors.push('platform_not_linux');
  if (node.arch !== 'arm64') errors.push('arch_not_arm64');
  if (node.elfMachine !== 'AARCH64') errors.push('elf_machine_not_aarch64');
  if (!SHA256.test(String(node.sha256 ?? ''))) errors.push('sha256_malformed');
  if (isExactVersion(v)) {
    const root = `node-v${v}-linux-arm64`;
    if (node.archive !== `${root}.tar.gz`) errors.push('archive_name_inconsistent');
    if (node.archiveRoot !== root) errors.push('archive_root_inconsistent');
    if (node.binaryMember !== `${root}/bin/node`) errors.push('binary_member_inconsistent');
    if (node.url !== `${OFFICIAL_ORIGIN}v${v}/${root}.tar.gz`) errors.push('url_not_official_or_inconsistent');
    if (node.shasumsUrl !== `${OFFICIAL_ORIGIN}v${v}/SHASUMS256.txt`) errors.push('shasums_url_not_official_or_inconsistent');
  }
  for (const key of ['url', 'shasumsUrl']) {
    const u = String(node[key] ?? '');
    if (!u.startsWith(OFFICIAL_ORIGIN) || /\/(latest|latest-[^/]*|lts)\//i.test(u)) errors.push(`${key}_not_official_exact`);
  }
  return [...new Set(errors)];
}

export function validatePins(pins, root = ROOT) {
  const errors = validateNodePin(pins?.node).map((e) => `node:${e}`);
  if (pins?.kind !== 'b2-entry-pins') errors.push('kind');
  if (pins?.measuredVerification !== 'DISABLED') errors.push('measured_verification_not_disabled');
  if (pins?.trialModel !== 'FRESH_VM_PER_TRIAL') errors.push('trial_model_changed');
  if (!Array.isArray(pins?.requiredLimitations) || !pins.requiredLimitations.includes('outer_host_loopback_block_not_available_on_lima_2_2_1')) errors.push('required_limitation_missing');
  if (pins?.privateRel !== '.phantom-private/b2-entry') errors.push('private_rel');
  try {
    const b1 = path.join(root, pins.b1Pins.path);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(b1)).digest('hex');
    if (actual !== pins.b1Pins.sha256) errors.push('b1_pins_changed');
  } catch { errors.push('b1_pins_unreadable'); }
  return errors;
}

// One exact "<sha256>  <archive>" line. Missing, duplicated or malformed entries are errors (never a guess).
export function shasumsEntry(text, archive) {
  const hits = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line === '') continue;
    const m = /^([0-9a-f]{64}) [ *]?(\S+)$/.exec(line);
    if (!m) return { result: 'SHASUMS_MALFORMED' };
    if (m[2] === archive) hits.push(m[1]);
  }
  if (hits.length === 0) return { result: 'SHASUMS_ENTRY_MISSING' };
  if (hits.length > 1) return { result: 'SHASUMS_ENTRY_DUPLICATED' };
  return { result: 'FOUND', sha256: hits[0] };
}
export function compareShasums(text, node) {
  const e = shasumsEntry(text, node.archive);
  if (e.result !== 'FOUND') return e.result;
  return e.sha256 === node.sha256 ? 'MATCH' : 'PIN_DIFFERS_FROM_OFFICIAL';
}

function get(obj, dotted) { return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [cmd, arg, file] = process.argv.slice(2);
  const pins = loadPins(process.env.B2E_PINS_FILE || PINS_FILE);
  if (cmd === 'validate') {
    const errors = validatePins(pins, process.env.B2E_ROOT || ROOT);
    if (errors.length) { console.error(`B2E_PIN_INVALID: ${errors.join(',')}`); process.exit(1); }
    console.log('B2E_PIN_VALID');
  } else if (cmd === 'get') {
    const v = get(pins, arg);
    if (typeof v !== 'string' || v === '') process.exit(1);
    process.stdout.write(v);
  } else if (cmd === 'shasums') {
    // usage: pins.mjs shasums - <SHASUMS256.txt>
    const r = compareShasums(fs.readFileSync(file, 'utf8'), pins.node);
    console.log(r);
    process.exit(r === 'MATCH' ? 0 : 1);
  } else { console.error('usage: pins.mjs validate | get <key> | shasums - <file>'); process.exit(2); }
}
