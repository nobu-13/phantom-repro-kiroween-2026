// HD-0030 WP-C C3: per-operation acceptance in the guest Agent and the guest tree change, checked as text and as pure
// protocol data. guest-agent/main.ts is only read as text (never imported, never run); guest-agent/protocol.ts is
// imported as data. Nothing is executed and nothing is written.
//   - AGENT_EXECUTION_ENABLED and CANDIDATE_REQUESTS_ACCEPTED are unchanged (false); RV_REQUESTS_ACCEPTED and
//     REFERENCE_PROBE_REQUESTS_ACCEPTED are new and false. With AGENT_EXECUTION_ENABLED true, every request kind would still
//     be refused before its path while its own flag is false.
//   - The change is additive: removing exactly the HD-0030 additions gives back the baseline bytes of main.ts and
//     protocol.ts (7f39d22); the launcher and the shell scripts are byte-identical; the guest tree digest moved from its
//     baseline value to the value recomputed from the new bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as agent from '../guest-agent/protocol.ts';
import { canonicalJson } from '../src/canonical-digest.ts';
import { readGuestAgentTree } from '../src/code-integrity.ts';
import { fixture } from './support/reference-probe-c3c4-fixtures.ts';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../guest-agent');
const REPO = path.resolve(DIR, '../../..');
const MAIN = fs.readFileSync(path.join(DIR, 'main.ts'), 'utf8');
const PROTOCOL = fs.readFileSync(path.join(DIR, 'protocol.ts'), 'utf8');
const sha = (t: string | Buffer) => createHash('sha256').update(t).digest('hex');
const enc = new TextEncoder();
const F = fixture();

// Baseline Evidence (HD-0030 section 2): the values at baseline 7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d (also pinned by the
// WP-B boundary test before HD-0030, from ee7df15), and the values recomputed from the bytes after the HD-0030 change.
export const GUEST_TREE_BASELINE = Object.freeze({
  commit: '7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d',
  treeDigest: 'sha256:c95eeee369bc460c1734a2edc70ce5ab337324b463b56879aadedb75633ff028',
  mainSha256: 'd2ccb817691c282f926c4d57636fd3c48298de265520f0e5b9df764a0b8896c8',
  protocolSha256: '438b29956d5b3826b5b1e2263e96bc0c05e7a4c93188b815da882675fc800cfc',
});
export const GUEST_TREE_HD_0030 = Object.freeze({
  treeDigest: 'sha256:5ae12921fd0cc0e3845eab3eeb99526c3e042d3bd8d0c15ea07aa2a3f9b3c1bc',
  mainSha256: '9f46ad092739e2840a918be882bca59b4439d6eab8e1a433ecf48ddbf16770b4',
  protocolSha256: 'aeede7d8f45e42efebc8441c47133b687c0954b1e2e6fa22081da8f2ab6a28a1',
});
const UNCHANGED = Object.freeze({
  agent: 'a19508a2954b5cd184816ff3f3a0269d84e14ccd78254e9152011ebf4fa0b1ad',
  'join-cgroup.sh': 'c3f84f5af123d572af1cb4ce99601331eaaadddf60a6844cdd47cbe0075f0679',
  'provision-runtime.sh': '82c36b9a18554f65c1bd6c48149a1177c81a4313c4cb05a86d9ca3b2e4e67107',
  'unit-init.sh': '5a4bec3de5534ebd2277eabb90b55ca841f85f428307e632d4ac49f2faf88135',
});

test('flags: the existing switches are unchanged and false; the two per-operation switches are new and false', () => {
  for (const line of ['export const AGENT_EXECUTION_ENABLED = false;', 'export const CANDIDATE_REQUESTS_ACCEPTED = false;', 'export const RV_REQUESTS_ACCEPTED = false;',
    'export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;']) {
    assert.match(MAIN, new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), line);
    assert.equal(MAIN.split(line.slice(0, line.indexOf(' = '))).length, 2, `${line} declared once`);
  }
  // No switch is assigned anywhere else.
  for (const name of ['AGENT_EXECUTION_ENABLED', 'CANDIDATE_REQUESTS_ACCEPTED', 'RV_REQUESTS_ACCEPTED', 'REFERENCE_PROBE_REQUESTS_ACCEPTED'])
    assert.ok(!new RegExp(`(?<!const )\\b${name}\\s*=[^=]`).test(MAIN), name);
});

test('dispatch: Agent switch, then each request kind refused by its own flag before its path is entered (RV, probe, Candidate)', () => {
  const at = (s: string) => { const i = MAIN.indexOf(s); assert.ok(i > 0, s); assert.equal(MAIN.indexOf(s, i + 1), -1, `${s} once`); return i; };
  const gate = at('if (!AGENT_EXECUTION_ENABLED) {');
  const rvRefuse = at("if (rv !== undefined && rv.ok && !RV_REQUESTS_ACCEPTED) { write(operationResponse(op, 'invalid', 'invalid', false, ['rv_requests_not_accepted'])); return 65; }");
  const rvEnter = at('if (rv !== undefined && rv.ok) return rvMain(op, requestPath, rv.request, rv.digest);');
  const probeParse = at('const probe = bytes === undefined ? undefined : parseReferenceProbeRequest(new Uint8Array(bytes));');
  const probeRefuse = at("if (probe !== undefined && probe.ok && !REFERENCE_PROBE_REQUESTS_ACCEPTED) { write(operationResponse(op, 'invalid', 'invalid', false, ['reference_probe_requests_not_accepted'])); return 65; }");
  const probeEnter = at('if (probe !== undefined && probe.ok) return probeMain(op, requestPath, probe.request, probe.digest);');
  const candidateRefuse = at('if (!CANDIDATE_REQUESTS_ACCEPTED) {');
  const candidate = at('const parsed = bytes === undefined ? undefined : parseRequest(new Uint8Array(bytes));');
  assert.ok(gate < rvRefuse && rvRefuse < rvEnter && rvEnter < probeParse && probeParse < probeRefuse && probeRefuse < probeEnter && probeEnter < candidateRefuse && candidateRefuse < candidate);
  // The paths are entered only from those lines.
  assert.equal(MAIN.split('return rvMain(').length, 2);
  assert.equal(MAIN.split('return probeMain(').length, 2);
  // The probe path writes its own state file and its own trial response, and runs the pinned invocation of the request.
  const body = MAIN.slice(MAIN.indexOf('async function probeMain('), MAIN.indexOf('if (process.argv[1] !== undefined'));
  for (const s of ['if (requestPath !== `${stageDir(r.trialId)}/agent-request.json`) { write(operationResponse(op, r.trialId, digest, false, [\'request_path_not_for_trial\'])); return 65; }', 'loadProbeState(r.trialId, digest)', 'write(referenceProbeTrialResponse(p, digest, facts));', "if (s.ran) return reply(false, ['trial_already_run']);", 'await runTrial(r, s);', 'const r = referenceProbeAgentRequest(p);'])
    assert.ok(body.includes(s), s);
  assert.ok(MAIN.includes('const probeStatePath = (trialId: string) => `${GUEST_ROOTS.state}/${trialId}.probe.json`;'));
});

test('each request kind parses only on its own path (so a flag never opens another kind)', () => {
  const rv = enc.encode(`${canonicalJson({ format: agent.RV_REQUEST_FORMAT, operation: agent.RV_OPERATION, trialId: 'rv-1-trial-0', workload: agent.RV_WORKLOAD, limits: agent.RV_TRIAL_LIMITS, network: 'deny' })}\n`);
  const probe = F.execution.request.bytes;
  const candidate = enc.encode(`${canonicalJson(F.execution.request.agentView)}\n`);
  const parsers: [string, (b: Uint8Array) => { ok: boolean }][] = [['rv', agent.parseRvRequest], ['probe', agent.parseReferenceProbeRequest], ['candidate', agent.parseRequest]];
  for (const [kind, bytes] of [['rv', rv], ['probe', probe], ['candidate', candidate]] as const)
    for (const [name, parse] of parsers) assert.equal(parse(bytes).ok, name === kind, `${kind} by ${name}`);
});

test('the guest change is additive: removing exactly the HD-0030 additions gives back the baseline bytes', () => {
  let m = MAIN.replace('  parseReferenceProbeRequest, referenceProbeAgentRequest, referenceProbeTrialResponse, type ReferenceProbeRequest,\n', '');
  const a = m.indexOf('// HD-0030 WP-C C3: per-operation acceptance.');
  const endFlag = 'export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;\n';
  m = m.slice(0, a) + m.slice(m.indexOf(endFlag) + endFlag.length);
  m = m.split('\n').filter((l) => !/^ {2}\/\/ HD-0030: |RV_REQUESTS_ACCEPTED\)|REFERENCE_PROBE_REQUESTS_ACCEPTED\)|^ {2}const probe = |^ {2}if \(probe !== undefined && probe\.ok\) return probeMain/.test(l)).join('\n');
  m = m.slice(0, m.indexOf('// --- HD-0030 WP-C C3: the REFERENCE_PROBE_1TRIAL path')) + m.slice(m.indexOf('if (process.argv[1] !== undefined'));
  assert.equal(sha(m), GUEST_TREE_BASELINE.mainSha256, 'main.ts minus the additions is the baseline main.ts');
  const p = PROTOCOL.slice(0, PROTOCOL.indexOf('\n// --- HD-0030 WP-C C3: REFERENCE_PROBE_1TRIAL'));
  assert.equal(sha(p), GUEST_TREE_BASELINE.protocolSha256, 'protocol.ts minus the appended section is the baseline protocol.ts');
});

test('guest tree digest: the baseline value is kept as evidence and the new value is recomputed from the bytes; the launcher and scripts are unchanged', () => {
  const g = readGuestAgentTree(REPO);
  assert.ok(g.ok);
  assert.equal((g as { digest: string }).digest, GUEST_TREE_HD_0030.treeDigest);
  assert.notEqual(GUEST_TREE_HD_0030.treeDigest, GUEST_TREE_BASELINE.treeDigest);
  assert.equal(sha(fs.readFileSync(path.join(DIR, 'main.ts'))), GUEST_TREE_HD_0030.mainSha256);
  assert.equal(sha(fs.readFileSync(path.join(DIR, 'protocol.ts'))), GUEST_TREE_HD_0030.protocolSha256);
  for (const [name, h] of Object.entries(UNCHANGED)) assert.equal(sha(fs.readFileSync(path.join(DIR, name))), h, name);
  assert.deepEqual(fs.readdirSync(DIR).sort(), ['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh']);
  // The Execution Binding names the new tree (bound from the bytes, never the baseline value).
  assert.equal(F.execution.record.guestAgent.guestAgentDigest, GUEST_TREE_HD_0030.treeDigest);
});
