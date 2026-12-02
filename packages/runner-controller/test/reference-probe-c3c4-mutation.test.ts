// HD-0030 WP-C C3 + C4: single-point data mutation. Every leaf of the fixed probe request, every identity field of the
// Agent's operation and trial responses, and bytes across a signed v2 envelope are mutated one at a time; each mutant
// must be refused, and the unmutated value must then still pass (so a refusal is the mutation's effect, not a broken
// fixture). Pure data: nothing is executed or written. (Source-code mutants of the five modules are a separate,
// recorded development check; they are not part of this file.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as agent from '../guest-agent/protocol.ts';
import { canonicalJson } from '../src/canonical-digest.ts';
import { verifyReferenceProbeAuthorizationV2Core } from '../src/reference-probe-authorization-v2.ts';
import { parseReferenceProbeOperationResponse, parseReferenceProbeTrialResponse } from '../src/reference-probe-request.ts';
import { T0, TRIAL_FACTS, anchorOf, bytesOf, clockAt, emptyLedger, envelopeOf, fixture, observation, payloadOf, testKey } from './support/reference-probe-c3c4-fixtures.ts';

const F = fixture();
const BUILT = F.execution.request;
const enc = new TextEncoder();
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

// Every leaf path of a JSON value with one mutant of its value.
function leaves(v: Json, at: (string | number)[] = []): { path: (string | number)[]; mutant: Json }[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, [...at, i]));
  if (v !== null && typeof v === 'object') return Object.keys(v).flatMap((k) => leaves(v[k]!, [...at, k]));
  const mutant: Json = typeof v === 'string' ? `${v}x` : typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : 'x';
  return [{ path: at, mutant }];
}
function setAt(root: Json, p: (string | number)[], value: Json): Json {
  const copy = JSON.parse(JSON.stringify(root)) as Json;
  let cur = copy as Record<string | number, Json>;
  for (const k of p.slice(0, -1)) cur = cur[k] as Record<string | number, Json>;
  cur[p.at(-1)!] = value;
  return copy;
}

test('mutation: every leaf of the fixed probe request is refused by the guest; the original then passes', () => {
  const base = JSON.parse(new TextDecoder().decode(BUILT.bytes)) as Json;
  let killed = 0;
  const all = leaves(base);
  for (const { path, mutant } of all) {
    const m = setAt(base, path, mutant);
    const rules = agent.validateReferenceProbeRequest(m);
    if (rules.length > 0 && !agent.parseReferenceProbeRequest(enc.encode(`${canonicalJson(m)}\n`)).ok) killed += 1;
    else if (path.join('.') === 'trialId') {
      // The guest cannot know the execution trial id by itself; main.ts accepts a request only at the staged path of its
      // own trial id, and that path is fixed in the scope-checked agent command, so a changed trial id is refused there.
      const agentPath = F.execution.transferSteps.find((x) => x.name === 'agent:verify-runtime')!.command.argv.at(-1);
      assert.notEqual(agent.stagedRequestPath(String(mutant)), agentPath);
      assert.equal(agent.stagedRequestPath(BUILT.request.trialId), agentPath);
      killed += 1;
    } else assert.fail(`survived: ${path.join('.')}`);
  }
  // A well-formed but substituted v1 binding digest passes the guest's form check; the host refuses every answer for
  // that request, because its digest is not the bound request digest.
  const sub = setAt(base, ['probeBindingDigest'], `sha256:${'5'.repeat(64)}`) as Record<string, Json>;
  const subParsed = agent.parseReferenceProbeRequest(enc.encode(`${canonicalJson(sub)}\n`));
  assert.ok(subParsed.ok);
  const answer = enc.encode(agent.operationResponse('verify-runtime', BUILT.request.trialId, (subParsed as { digest: string }).digest, true, []));
  assert.equal(parseReferenceProbeOperationResponse(answer, 'verify-runtime', BUILT).status, 'INVALID');
  assert.equal(killed, all.length);
  assert.ok(all.length > 60, String(all.length));
  assert.deepEqual(agent.validateReferenceProbeRequest(base), []);
});

test('mutation: every identity field of the four operation responses is refused; the original then passes', () => {
  let total = 0;
  for (const op of ['verify-runtime', 'install-bundle', 'prepare-unit', 'run-trial'] as const) {
    const base = JSON.parse(agent.operationResponse(op, BUILT.request.trialId, BUILT.digest, true, [])) as Json;
    for (const { path, mutant } of leaves(base)) {
      const r = parseReferenceProbeOperationResponse(enc.encode(JSON.stringify(setAt(base, path, mutant))), op, BUILT);
      assert.notEqual(r.status, 'OK', `${op} ${path.join('.')}`);
      total += 1;
    }
    assert.deepEqual(parseReferenceProbeOperationResponse(enc.encode(JSON.stringify(base)), op, BUILT), { status: 'OK' });
  }
  assert.equal(total, 4 * 5);
});

test('mutation: the identity, format and consistency fields of the trial response are refused; the original then passes', () => {
  const req = (agent.parseReferenceProbeRequest(BUILT.bytes) as { request: agent.ReferenceProbeRequest }).request;
  const base = JSON.parse(agent.referenceProbeTrialResponse(req, BUILT.digest, TRIAL_FACTS)) as Json;
  const fields = ['format', 'operation', 'trialId', 'requestDigest', 'stdout.observedBytes', 'stdout.truncated', 'stderr.observedBytes', 'stderr.truncated', 'engagement.method',
    'engagement.trace.observedBytes', 'exit.kind', 'cleanup.unitRemoved', 'events.egressAttempts'];
  for (const f of fields) {
    const p = f.split('.');
    const m = setAt(base, p, leaves(p.reduce<Json>((v, k) => (v as Record<string, Json>)[k]!, base))[0]!.mutant);
    const r = parseReferenceProbeTrialResponse(enc.encode(JSON.stringify(m)), BUILT);
    const changedOutcome = r.ok && (f === 'cleanup.unitRemoved' ? r.result.recoveryRequired : f === 'events.egressAttempts' ? r.result.terminationCause === 'NETWORK_POLICY_DENIED' : false);
    assert.ok(!r.ok || changedOutcome, `${f} survived`);
  }
  const ok = parseReferenceProbeTrialResponse(enc.encode(JSON.stringify(base)), BUILT);
  assert.ok(ok.ok && ok.result.executionStatus === 'completed' && !ok.result.recoveryRequired);
});

test('mutation: single-byte changes across a signed v2 envelope are refused; the original then reaches only the runtime archive rule', () => {
  const k = testKey();
  const ctx = { anchors: [anchorOf(k)], clock: clockAt(T0), nonceLedger: emptyLedger(), executionBinding: { record: F.execution.record, digest: F.execution.executionBindingDigest, input: F.input }, observation: observation(null) };
  const bytes = bytesOf(envelopeOf(k, payloadOf(F, k)));
  const only = verifyReferenceProbeAuthorizationV2Core(bytes, ctx);
  assert.deepEqual(only.status === 'REFUSED' && [...only.rules], ['runtime_archive_not_observed']);
  let tried = 0;
  for (let i = 0; i < bytes.length - 1; i += 23) {
    const m = new Uint8Array(bytes);
    m[i] = m[i]! === 0x30 ? 0x31 : m[i]! === 0x61 ? 0x62 : m[i]! ^ 0x01;
    const r = verifyReferenceProbeAuthorizationV2Core(m, ctx);
    assert.equal(r.status, 'REFUSED', String(i));
    assert.ok(r.status === 'REFUSED' && r.rules.some((x) => x !== 'runtime_archive_not_observed'), `byte ${i} survived`);
    tried += 1;
  }
  assert.ok(tried > 100, String(tried));
});
