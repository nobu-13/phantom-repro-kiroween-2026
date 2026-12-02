// B2-P1c: Lima command construction (no shell, closed operations), injection resistance, transport results,
// instance listing and the instance configuration checks. Pure, no I/O except reading the approved B1 files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  LIMA_CONFIG_CHECKS,
  LIMA_REQUIRED_LIMITATIONS,
  LIMA_VERSION,
  UBUNTU_IMAGE_SHA256,
  VM_NAME_PATTERN,
  buildLimaCommand,
  checkInstanceConfig,
  checkTransportResult,
  isSafeAbsolutePath,
  parseInstanceList,
  renderInstanceConfig,
  vmNameFor,
} from '../src/index.ts';
import { CONTEXT, VALID_CONFIG } from './support/lima-fakes.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const b1 = (rel: string) => readFileSync(path.resolve(here, '../../../tools/b1', rel), 'utf8');
const VM = vmNameFor('run-1-trial-0');

test('B2-P1c the Lima pin, image digest and required limitation equal the approved B1 pins', () => {
  const pins = JSON.parse(b1('config/pins.json')) as { lima: { version: string }; image: { sha256: string }; limitations: string[] };
  assert.equal(LIMA_VERSION, pins.lima.version);
  assert.equal(UBUNTU_IMAGE_SHA256, pins.image.sha256);
  assert.deepEqual([...LIMA_REQUIRED_LIMITATIONS], pins.limitations);
});

test('B2-P1c the 12 configuration checks are exactly the approved B1 check set, in order', () => {
  const keys = [...b1('lib/lima-config-check.mjs').matchAll(/\['([a-z0-9_]+)', \(c\)/g)].map((m) => m[1]);
  assert.equal(keys.length, 12);
  assert.deepEqual(LIMA_CONFIG_CHECKS.map(([k]) => k), keys);
});

test('B2-P1c the rendered instance configuration equals the approved B1 template (values fixed, no mounts / forwards / networks)', () => {
  const image = '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img';
  const rendered = renderInstanceConfig(image) ?? '';
  const meaningful = (t: string) => t.split('\n').filter((l) => l.trim() !== '' && !l.trimStart().startsWith('#'));
  const template = b1('config/b1-isolation.yaml.tmpl').replaceAll('@IMAGE_PATH@', image).replaceAll('@IMAGE_SHA256@', UBUNTU_IMAGE_SHA256);
  assert.deepEqual(meaningful(rendered), meaningful(template));
  for (const bad of ['relative.img', '/a b/x.img', '/x/../y.img', '/x/y.img"\nmounts: [{location: "~"}]', '/x/-y.img', '/x/y.qcow2', '/x/$(id).img'])
    assert.equal(renderInstanceConfig(bad), undefined, bad);
});

test('B2-P1c argv shapes are fixed per operation; the environment is built from scratch', () => {
  const argv = (op: Parameters<typeof buildLimaCommand>[1], args = {}) => {
    const r = buildLimaCommand(CONTEXT, op, args);
    assert.ok(r.ok, JSON.stringify(r));
    return r.ok ? r.command : undefined;
  };
  assert.deepEqual(argv('version')?.argv, [CONTEXT.limactlPath, '--version']);
  assert.deepEqual(argv('list')?.argv, [CONTEXT.limactlPath, 'list', '--json']);
  assert.deepEqual(argv('create', { vmName: VM, configPath: `/c/${VM}.yaml` })?.argv, [CONTEXT.limactlPath, 'create', '--tty=false', '--name', VM, `/c/${VM}.yaml`]);
  assert.deepEqual(argv('start', { vmName: VM })?.argv, [CONTEXT.limactlPath, 'start', '--tty=false', VM]);
  assert.deepEqual(argv('delete', { vmName: VM })?.argv, [CONTEXT.limactlPath, 'delete', '--force', VM]);
  const env = argv('list')?.env ?? {};
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'LIMA_HOME', 'PATH']);
  assert.equal(env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin');
  for (const leaked of ['SSH_AUTH_SOCK', 'AWS_ACCESS_KEY_ID', 'HTTPS_PROXY', 'http_proxy', 'DOCKER_HOST', 'GITHUB_TOKEN']) assert.ok(!(leaked in env), leaked);
  assert.ok(Object.isFrozen(argv('list')?.argv) && Object.isFrozen(env));
});

test('B2-P1c command injection and unsafe arguments are rejected before any transport call', () => {
  const rule = (op: Parameters<typeof buildLimaCommand>[1], args: Record<string, unknown>, context = CONTEXT) => {
    const r = buildLimaCommand(context, op, args as never);
    return r.ok ? 'OK' : r.rule;
  };
  for (const vmName of ['prc-x; rm -rf ~', '--help', '-prc', 'PRC-0123456789ABCDEF', 'prc-0123456789abcde', 'prc-0123456789abcdef0', '$(id)', 'b1-abc-r', 'prc-0123456789abcdef\n', ''])
    assert.equal(rule('delete', { vmName }), 'vm_name_invalid', JSON.stringify(vmName));
  for (const configPath of ['relative.yaml', '/a/../b.yaml', '/a b.yaml', '/a;b.yaml', '/a/-b.yaml', '/a/b.yml', '/a/$(id).yaml', '/a/`id`.yaml', '/a/b.yaml\n--set'])
    assert.equal(rule('create', { vmName: VM, configPath }), 'config_path_unsafe', configPath);
  assert.equal(rule('list', { vmName: VM }), 'arguments_not_closed');
  assert.equal(rule('delete', { vmName: VM, force: false }), 'arguments_not_closed');
  assert.equal(rule('shell' as never, {}), 'unknown_operation');
  assert.equal(rule('list', {}, { ...CONTEXT, limactlPath: '/usr/local/bin/lima' }), 'limactl_path_unsafe');
  assert.equal(rule('list', {}, { ...CONTEXT, limactlPath: 'limactl' }), 'limactl_path_unsafe');
  assert.equal(rule('list', {}, { ...CONTEXT, limaHome: '/Users/op/.lima;rm' }), 'lima_home_unsafe');
  assert.equal(rule('list', {}, { ...CONTEXT, homeDir: '~' }), 'home_dir_unsafe');
  assert.equal(rule('list', {}, { ...CONTEXT, timeoutsMs: { ...CONTEXT.timeoutsMs, list: 0 } }), 'timeout_invalid');
  // The longest Lima socket path must stay below UNIX_PATH_MAX (104).
  assert.equal(rule('start', { vmName: VM }, { ...CONTEXT, limaHome: `/Users/op/${'x'.repeat(50)}` }), 'socket_path_too_long');
  for (const ok of ['/a', '/a/b.c', '/Users/op/.prc-lima']) assert.equal(isSafeAbsolutePath(ok), true, ok);
});

test('B2-P1c VM names are derived from the resource id only: deterministic, fixed shape, metacharacters cannot leak', () => {
  for (const id of ['run-1-trial-0', 'run-1-trial-1', "x'; rm -rf / #", '$(curl evil)', '../../etc', 'a'.repeat(1000)]) {
    const name = vmNameFor(id);
    assert.match(name, VM_NAME_PATTERN);
    assert.equal(vmNameFor(id), name);
  }
  assert.notEqual(vmNameFor('run-1-trial-0'), vmNameFor('run-1-trial-1'));
});

test('B2-P1c transport results: only a well-formed EXITED is usable; everything else fails closed', () => {
  assert.deepEqual(checkTransportResult({ status: 'EXITED', exitCode: 0, stdout: 'x', stderr: '' }), { ok: true, exitCode: 0, stdout: 'x' });
  const cases: [unknown, string][] = [
    [{ status: 'TIMED_OUT' }, 'transport_timed_out'],
    [{ status: 'FAILED_TO_RUN' }, 'transport_failed_to_run'],
    [{ status: 'TIMED_OUT', exitCode: 0 }, 'transport_result_malformed'],
    [{ status: 'EXITED', exitCode: -1, stdout: '', stderr: '' }, 'exit_code_invalid'],
    [{ status: 'EXITED', exitCode: 256, stdout: '', stderr: '' }, 'exit_code_invalid'],
    [{ status: 'EXITED', exitCode: '0', stdout: '', stderr: '' }, 'exit_code_invalid'],
    [{ status: 'EXITED', exitCode: 0, stdout: null, stderr: '' }, 'output_not_text'],
    [{ status: 'EXITED', exitCode: 0, stdout: 'x'.repeat(4 * 1024 * 1024 + 1), stderr: '' }, 'output_too_large'],
    [{ status: 'EXITED', exitCode: 0, stdout: '' }, 'transport_result_malformed'],
    [{ status: 'KILLED' }, 'transport_result_malformed'],
    [null, 'transport_result_malformed'],
    ['EXITED', 'transport_result_malformed'],
  ];
  for (const [input, rule] of cases) assert.deepEqual(checkTransportResult(input), { ok: false, rule }, JSON.stringify(input)?.slice(0, 60));
});

test('B2-P1c instance listings: malformed, duplicated or oddly named entries are VERIFY_ERROR, never "absent"', () => {
  assert.deepEqual(parseInstanceList(''), { ok: true, instances: [] });
  const ok = parseInstanceList(`${JSON.stringify({ name: VM, config: VALID_CONFIG })}\n\n`);
  assert.ok(ok.ok && ok.instances.length === 1 && ok.instances[0]?.name === VM);
  for (const [text, rule] of [
    ['{"name":', 'list_line_not_json'],
    ['[]', 'list_entry_malformed'],
    ['{"status":"Running"}', 'list_entry_malformed'.replace('malformed', 'name_invalid')],
    ['{"name":"a b"}', 'list_entry_name_invalid'],
    [`{"name":"${VM}"}\n{"name":"${VM}"}`, 'list_entry_duplicated'],
  ] as const)
    assert.deepEqual(parseInstanceList(text), { ok: false, rule }, text);
});

test('B2-P1c instance configuration checks: valid passes; each unsafe or missing value fails (missing = VERIFY_ERROR)', () => {
  assert.deepEqual(checkInstanceConfig(VALID_CONFIG), { ok: true });
  const fails = (edit: (c: Record<string, unknown>) => void) => {
    const c = structuredClone(VALID_CONFIG) as Record<string, unknown>;
    edit(c);
    const r = checkInstanceConfig(c);
    return r.ok ? [] : r.failed;
  };
  assert.deepEqual(fails((c) => (c.vmType = 'qemu')), ['cfg_vm_type_vz:NO']);
  assert.deepEqual(fails((c) => (c.arch = 'x86_64')), ['cfg_arch_aarch64:NO']);
  assert.deepEqual(fails((c) => (c.plain = false)), ['cfg_plain:NO']);
  assert.deepEqual(fails((c) => (c.mounts = [{ location: '~' }])), ['cfg_no_mounts:NO']);
  // B1 semantics kept exactly: an absent mounts / portForwards key is read as null (= none), not as a failure.
  assert.deepEqual(fails((c) => delete c.mounts), []);
  assert.deepEqual(fails((c) => (c.mounts = null)), []);
  assert.deepEqual(fails((c) => (c.portForwards = [{ guestPort: 80 }])), ['cfg_no_port_forwards:NO']);
  assert.deepEqual(fails((c) => ((c.ssh as Record<string, unknown>).forwardAgent = true)), ['cfg_no_forward_agent:NO']);
  assert.deepEqual(fails((c) => ((c.ssh as Record<string, unknown>).loadDotSSHPubKeys = true)), ['cfg_no_load_dot_ssh_pubkeys:NO']);
  assert.deepEqual(fails((c) => (c.propagateProxyEnv = true)), ['cfg_no_propagate_proxy_env:NO']);
  assert.deepEqual(fails((c) => ((c.containerd as Record<string, unknown>).user = true)), ['cfg_no_containerd_user:NO']);
  assert.deepEqual(fails((c) => delete c.hostResolver), ['cfg_no_host_resolver:VERIFY_ERROR']);
  assert.deepEqual(fails((c) => delete c.ssh), ['cfg_no_forward_agent:VERIFY_ERROR', 'cfg_no_forward_x11:VERIFY_ERROR', 'cfg_no_load_dot_ssh_pubkeys:VERIFY_ERROR']);
  assert.deepEqual(fails((c) => (c.networks = [{ lima: 'shared' }])), ['cfg_no_networks:NO']);
  assert.deepEqual(fails((c) => (c.additionalDisks = ['data'])), ['cfg_no_additional_disks:NO']);
  const missing = checkInstanceConfig(undefined);
  assert.ok(!missing.ok && missing.failed.length === 12 && missing.failed.every((f) => f.endsWith(':VERIFY_ERROR')));
});
