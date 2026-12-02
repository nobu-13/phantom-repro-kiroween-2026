// Typed input contract and strict schema validation (unsupported input rejection, actionable failures).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FAILURE_HINTS, generate, prepare } from '../src/index.ts';
import { CODE_DIGEST, codesOf, generator, mutated, policy, prepared, reference, requestBytes, reseal } from './support.ts';

const rejects = (bytes: Uint8Array, code: string) => {
  const outcome = prepare(bytes, reference, policy);
  assert.deepEqual(codesOf(outcome), [code]);
  return outcome;
};

test('the fixture request prepares: Task A artifacts validate, every spec item is confirmed in the reference', () => {
  const p = prepared();
  assert.equal(p.request.requestId, 'generation-candy-counter-synthetic-phantom');
  assert.deepEqual(p.spec.contract.scenarioIds, ['scenario-wrapper-only-candy', 'scenario-plain-bag']);
  assert.deepEqual(p.spec.dependency, {
    name: 'candy-counter', version: '1.0.0', artifactDigest: reference.definition.packages[0]!.artifactDigest,
    afterVersion: '1.1.0', afterArtifactDigest: reference.definition.packages[1]!.artifactDigest,
  });
  assert.deepEqual([...new Set(p.referenceReads.map((r) => r.specItem))].sort(), ['interaction.factoryExport', 'interaction.feedMethod', 'interaction.totalMethod']);
  // Each spec item is confirmed in both library versions and in the consumer.
  assert.equal(p.referenceReads.length, 9);
  for (const r of p.referenceReads) assert.ok(r.lineStart >= 1 && r.lineEnd >= r.lineStart && /^[0-9a-f]{64}$/.test(r.sha256));
});

test('unsupported request format, malformed JSON and non-UTF-8 input are rejected with distinct codes', () => {
  rejects(mutated((r) => { r.requestFormat = 'phantom-repro/candidate-generation-request/v2'; }), 'unsupported_request_format');
  rejects(new TextEncoder().encode('{"requestFormat":'), 'input_not_json');
  rejects(new Uint8Array([0x7b, 0xff, 0x7d]), 'input_not_json');
  rejects(new TextEncoder().encode('[]'), 'input_not_json');
});

test('strict schema: unknown, missing and mistyped fields are rejected with a JSON pointer', () => {
  const cases: [string, (r: Record<string, any>) => void, string][] = [
    ['unknown top-level field', (r) => { r.extra = true; }, '/extra'],
    ['missing field', (r) => { delete r.candidateLayout; }, '/candidateLayout'],
    ['synthetic must be true', (r) => { r.synthetic = false; }, '/synthetic'],
    ['wrong type', (r) => { r.requestId = 7; }, '/requestId'],
    ['unknown nested field', (r) => { r.interactionSpec.extra = 'x'; }, '/interactionSpec/extra'],
    ['bad entrypoint', (r) => { r.candidateLayout.entrypoint = 'src/../../escape.mjs'; }, '/candidateLayout/entrypoint'],
    ['bad scenario id for a file name', (r) => { r.scenarioInputs[0].scenarioId = '../x'; }, '/scenarioInputs/0/scenarioId'],
    ['fractional number in scenario data', (r) => { r.scenarioInputs[0].items[0].weight = 1.5; }, '/scenarioInputs/0/items/0/weight'],
    ['labels on a non-status probe', (r) => { r.observableBindings[0].labels = { completed: 'a', threw: 'b' }; }, '/observableBindings/0/labels'],
    ['equal status labels', (r) => { r.observableBindings[2].labels.threw = 'OK'; }, '/observableBindings/2/labels'],
    ['forbidden identifier as the factory export', (r) => { r.interactionSpec.factoryExport = 'eval'; }, '/interactionSpec/factoryExport'],
    ['keyword as a method name', (r) => { r.interactionSpec.feedMethod = 'import'; }, '/interactionSpec/feedMethod'],
    ['duplicate interaction names', (r) => { r.interactionSpec.totalMethod = 'add'; }, '/interactionSpec'],
  ];
  for (const [name, fn, location] of cases) {
    const outcome = prepare(mutated(fn), reference, policy);
    assert.equal(outcome.ok, false, name);
    if (!outcome.ok) {
      assert.equal(outcome.failures[0]!.code, 'input_schema_invalid', name);
      assert.equal(outcome.failures[0]!.location, location, name);
    }
  }
});

test('unsupported probe and probe/type mismatches are rejected', () => {
  rejects(mutated((r) => { r.observableBindings[0].probe = 'stdout_text'; }), 'unsupported_probe');
  rejects(mutated((r) => { r.observableBindings[0].probe = 'total_after_feed'; }), 'unsupported_probe');
  rejects(mutated((r) => { r.observableBindings[1].probe = 'feed_threw'; }), 'unsupported_probe');
  // Both labels must be members of different equivalence classes of the contract.
  rejects(mutated((r) => { r.observableBindings[2].labels.completed = 'done'; }), 'unsupported_probe');
  rejects(mutated((r) => { r.observableBindings[2].labels = { completed: 'ok', threw: 'OK' }; }), 'unsupported_probe');
});

test('Task A validation of projectRequest, reproContract and changeSet is applied', () => {
  rejects(mutated((r) => { r.projectRequest.usage = 'public_everything'; }), 'project_request_invalid');
  rejects(mutated((r) => { r.projectRequest.requestId = 'tampered-without-new-digest'; }), 'project_request_invalid');
  rejects(mutated((r) => { r.reproContract.scenarios = []; }), 'contract_invalid');
  rejects(mutated((r) => { r.changeSet.afterArtifactDigest = r.changeSet.beforeArtifactDigest; }), 'change_set_invalid');
});

test('cross-checks against the reference: snapshot, allowed input, pins, ChangeSet, scenarios, bindings, spec', () => {
  rejects(mutated((r) => { r.reference.referenceId = 'another-reference'; }), 'reference_mismatch');
  rejects(mutated((r) => { r.reference.referenceSnapshotDigest = `sha256:${'a'.repeat(64)}`; }), 'reference_mismatch');
  rejects(mutated((r) => { r.scenarioInputs.reverse(); }), 'scenario_input_mismatch');
  rejects(mutated((r) => { r.scenarioInputs[1].items.push({ wrapper: 'foil' }); }), 'scenario_input_mismatch');
  rejects(mutated((r) => { r.scenarioInputs.pop(); }), 'scenario_input_mismatch');
  rejects(mutated((r) => { r.observableBindings.reverse(); }), 'observable_binding_mismatch');
  rejects(mutated((r) => { r.observableBindings.pop(); }), 'observable_binding_mismatch');
  rejects(mutated((r) => { r.interactionSpec.feedMethod = 'push'; }), 'spec_not_found_in_reference');
  rejects(mutated((r) => { r.interactionSpec.factoryExport = 'makeCounter'; }), 'spec_not_found_in_reference');
  rejects(mutated((r) => { r.interactionSpec.targetDependency = 'other-counter'; }), 'dependency_pin_mismatch');
  // Changes to Task A artifacts, re-sealed so that they pass Task A validation and reach the cross-checks.
  rejects(mutated((r) => { r.projectRequest.inputSnapshotDigest = `sha256:${'b'.repeat(64)}`; reseal(r.projectRequest); }), 'input_snapshot_mismatch');
  rejects(mutated((r) => { r.projectRequest.allowedInputRefs = ['input-something-else']; reseal(r.projectRequest); }), 'input_not_allowed');
  rejects(mutated((r) => { r.reproContract.targetDependencies[0].version = '1.1.0'; reseal(r.reproContract); }), 'dependency_pin_mismatch');
  rejects(mutated((r) => { r.reproContract.targetDependencies[0].artifactDigest = `sha256:${'c'.repeat(64)}`; reseal(r.reproContract); }), 'dependency_pin_mismatch');
  rejects(mutated((r) => { r.changeSet.afterArtifactDigest = `sha256:${'d'.repeat(64)}`; reseal(r.changeSet); }), 'change_set_reference_mismatch');
  rejects(mutated((r) => { r.changeSet.afterVersion = '1.2.0'; reseal(r.changeSet); }), 'change_set_reference_mismatch');
});

test('generator identity and case shape must match the generator that is asked to run', () => {
  for (const [fn, code] of [
    [(r: Record<string, any>) => { r.generator.generatorId = 'phantom-model-generator'; }, 'unsupported_generator'],
    [(r: Record<string, any>) => { r.generator.generatorVersion = '2.0.0'; }, 'unsupported_generator'],
    [(r: Record<string, any>) => { r.generator.caseShape = 'http-handler/v1'; }, 'unsupported_case_shape'],
  ] as const) {
    const p = prepared(mutated(fn));
    assert.deepEqual(codesOf(generate(p, generator, CODE_DIGEST)), [code]);
  }
});

test('every failure code has an actionable hint and no failure echoes input values', () => {
  for (const [code, hint] of Object.entries(FAILURE_HINTS)) assert.ok(hint.length > 30 && /[.]$/.test(hint), code);
  // Values never appear in a failure; only the JSON pointer of the field does.
  const secret = 'FICTIONAL-SECRET-0123456789';
  for (const fn of [(r: Record<string, any>) => { r.requestId = `${secret} with spaces`; }, (r: Record<string, any>) => { r.scenarioInputs[0].items = secret; },
    (r: Record<string, any>) => { r.interactionSpec.feedMethod = `${secret}!`; }, (r: Record<string, any>) => { r.projectRequest.usage = secret; }]) {
    const outcome = prepare(mutated(fn), reference, policy);
    assert.equal(outcome.ok, false);
    assert.ok(!JSON.stringify(outcome).includes(secret));
  }
});

test('the unmodified fixture request bytes are what the tests use', () => {
  assert.ok(requestBytes.length > 1000);
  assert.equal(prepare(requestBytes, reference, policy).ok, true);
});

test('G-01: an engagement methodId other than the approved Runner method is refused before generation', () => {
  rejects(mutated((r) => { r.reproContract.engagementObservations[0].methodId = 'method-synthetic-fixture'; reseal(r.reproContract); }), 'unsupported_engagement_method');
  rejects(mutated((r) => { r.reproContract.engagementObservations[0].methodId = 'node-external-file-access-trace/v2'; reseal(r.reproContract); }), 'unsupported_engagement_method');
  assert.equal(prepared().request.reproContract.engagementObservations instanceof Array, true);
});

test('H-11: an observable with an extractor other than stdout-json/v1 is refused (the Candidate writes one stdout-json/v1 document)', () => {
  for (const id of ['stderr-json/v1', 'observation-file-json/v1', 'extractor-candy-count'])
    rejects(mutated((r) => { r.reproContract.observables[1].extractorId = id; reseal(r.reproContract); }), 'unsupported_extractor');
});
