// Stage 2B WP5 (synthetic, non-executing): sanitized evidence summary of RUNTIME_VALIDATION_1VM. Every record is a TEST
// execution record (test grant, TEST admission, registered test guest, protocol-built response). Nothing runs. The
// only files written are in a fresh OS temporary directory of this test (exclusive create, no symlink).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson, canonicalSha256Digest } from '../src/canonical-digest.ts';
import { isProductionExecutionRecord } from '../src/runtime-validation-acceptance.ts';
import { acceptRuntimeValidation, executeRuntimeValidation, isAdmittedRuntimeValidation } from '../src/runtime-validation-entry.ts';
import {
  REQUIRED_LIMITATIONS, SANITIZED_SUMMARY_FORMAT, SANITIZED_SUMMARY_MAX_BYTES, buildSanitizedRuntimeValidationSummary, readSanitizedRuntimeValidationSummary,
  renderSanitizedRuntimeValidationMarkdown, scanSanitizedText, verifySanitizedSummaryAgainstRecord,
} from '../src/runtime-validation-evidence.ts';
import { EVIDENCE_WRITER_AVAILABLE, POST_EXECUTION_ITEMS, verifyEvidenceCollectionReady } from '../src/runtime-validation-readiness.ts';
import { acceptRuntimeValidationForTests, issueTestExecutionRecord } from '../src/testing/acceptance-for-tests.ts';
import { buildSanitizedSummaryForTests, verifySanitizedSummaryAgainstRecordForTests } from '../src/testing/sanitized-evidence-for-tests.ts';
import { ISSUED_NONCES, ISSUED_SIGNATURES, PRIVATE_ROOT, VM_NAME, admit, grantFor, guestFacts, recordInput, repositoryRoot, type Over } from './support/stage2b-record-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const enc = new TextEncoder();

function built(over: Over = {}, runId?: string) {
  const record = issueTestExecutionRecord(runId === undefined ? recordInput(over) : recordInput(over, runId));
  const b = buildSanitizedSummaryForTests(record, repositoryRoot);
  if (!b.ok) assert.fail(b.rules.join());
  return { record, text: b.text, digest: b.digest, body: JSON.parse(b.text).body };
}
// Re-serializes an edited body with a correct body digest (the strongest tampering that needs no secret).
function reseal(body: unknown): string {
  return `${canonicalJson({ format: SANITIZED_SUMMARY_FORMAT, body, bodyDigest: canonicalSha256Digest(body) })}\n`;
}
function edit(text: string, change: (b: any) => void): string {
  const b = structuredClone(JSON.parse(text).body);
  change(b);
  return reseal(b);
}
const status = (body: any, item: string) => body.acceptance.items.find((i: { item: string }) => i.item === item).status;
const refused = (text: string, rule: string, opts: { expectedDigest?: string } = {}) => {
  const r = readSanitizedRuntimeValidationSummary(text, opts);
  assert.equal(r.ok, false, rule);
  if (!r.ok) {
    assert.equal(r.status, 'NOT_VERIFIED');
    assert.ok(r.rules.includes(rule), `${rule}: ${r.rules.join()}`);
  }
};

test('WP5 a complete synthetic record gives a closed, canonical SYNTHETIC_TEST summary that reads back and renders', () => {
  const { record, text, digest, body } = built();
  const r = readSanitizedRuntimeValidationSummary(text, { expectedDigest: digest });
  assert.ok(r.ok);
  assert.equal(r.digestPinned, true);
  assert.equal(r.authority, 'NONE');
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['body', 'bodyDigest', 'format']);
  assert.deepEqual(Object.keys(body).sort(), ['acceptance', 'artifacts', 'authority', 'evidenceClass', 'executionClaim', 'facts', 'format', 'limitations', 'measuredVerificationEvidence', 'operation', 'privateEvidenceRefs', 'runRef']);
  assert.equal(body.evidenceClass, 'SYNTHETIC_TEST');
  assert.equal(body.executionClaim, 'NO_REAL_EXECUTION_SYNTHETIC_RECORD');
  assert.equal(body.measuredVerificationEvidence, false);
  assert.deepEqual(body.authority, { executionAuthorization: 'NONE', approval: 'NONE', productionAcceptance: 'NONE', sharing: 'NOT_APPROVED' });
  assert.deepEqual(body.limitations, [...REQUIRED_LIMITATIONS.SYNTHETIC_TEST]);
  assert.ok(body.limitations.includes('SYNTHETIC_TEST_DATA_NO_REAL_EXECUTION'));
  assert.equal(body.acceptance.verifierPath, 'TEST_VERIFIER');
  assert.equal(body.acceptance.decision, 'ACCEPTED');
  assert.deepEqual(body.acceptance.items.map((i: { item: string }) => i.item), POST_EXECUTION_ITEMS.map(([i]) => i));
  assert.equal(body.facts.workload.outcome, 'SUCCESS');
  assert.equal(body.facts.resourceUsage.memoryPeakBytes.value, 120 * 1024 * 1024);
  assert.equal(body.facts.configuredLimits.provenance, 'APPROVED_CONFIGURATION_NOT_MEASURED');
  assert.equal(body.artifacts.integrityManifestDigest.startsWith('eim-v2:sha256:'), true);
  // Canonical and deterministic: the same record rebuilds byte-identical text; the record matches its summary.
  assert.equal(text, `${canonicalJson(JSON.parse(text))}\n`);
  const again = buildSanitizedSummaryForTests(record, repositoryRoot);
  assert.ok(again.ok && again.text === text);
  assert.deepEqual(verifySanitizedSummaryAgainstRecordForTests(text, record, repositoryRoot), { ok: true, digest });
  assert.ok(enc.encode(text).length <= SANITIZED_SUMMARY_MAX_BYTES);
  const md = renderSanitizedRuntimeValidationMarkdown(text, { expectedDigest: digest });
  assert.ok(md.ok);
  if (md.ok) {
    assert.ok(md.markdown.includes('SYNTHETIC TEST EVIDENCE') && md.markdown.includes('No VM, guest or workload was run'));
    assert.ok(md.markdown.includes('Not measured verification evidence') && md.markdown.includes('(matches the pinned value)'));
  }
});

test('WP5 synthetic and production evidence stay separate; a TEST record never yields a production summary', () => {
  const { record, text } = built();
  assert.equal(isProductionExecutionRecord(record), false);
  // The production builder and the production record check refuse TEST records.
  assert.deepEqual(buildSanitizedRuntimeValidationSummary(record, { repositoryRoot }), { ok: false, rules: ['execution_record_not_production'] });
  const p = verifySanitizedSummaryAgainstRecord(text, record, { repositoryRoot });
  assert.ok(!p.ok && p.rules.includes('execution_record_not_production'));
  // Forged and look-alike records give no summary on either path.
  for (const forged of [undefined, null, {}, { ...record }, Object.freeze({ ...record, origin: 'PRODUCTION' }), JSON.parse(text)]) {
    const a = buildSanitizedSummaryForTests(forged, repositoryRoot);
    assert.ok(!a.ok && a.rules[0] === 'execution_record_absent');
    assert.ok(!buildSanitizedRuntimeValidationSummary(forged, { repositoryRoot }).ok);
  }
  // Relabelling: class, claim, verifier path and limitations must agree; a fully consistent relabel cannot keep
  // ACCEPTED (the production guest authority is absent), fails the pinned digest and does not match its record.
  refused(edit(text, (b) => { b.evidenceClass = 'PRODUCTION_RUNTIME_VALIDATION'; }), 'summary_execution_claim_contradicts_class');
  refused(edit(text, (b) => { b.evidenceClass = 'PRODUCTION_RUNTIME_VALIDATION'; b.executionClaim = 'PRODUCTION_ENTRY_RECORD_NOT_INDEPENDENTLY_PROVEN'; }), 'summary_verifier_path_contradicts_class');
  const relabel = (b: any) => {
    b.evidenceClass = 'PRODUCTION_RUNTIME_VALIDATION'; b.executionClaim = 'PRODUCTION_ENTRY_RECORD_NOT_INDEPENDENTLY_PROVEN';
    b.acceptance.verifierPath = 'PRODUCTION_VERIFIER'; b.limitations = [...REQUIRED_LIMITATIONS.PRODUCTION_RUNTIME_VALIDATION];
  };
  refused(edit(text, relabel), 'summary_production_guest_authority_claimed');
  refused(edit(text, (b) => { relabel(b); b.acceptance.ruleCodes = ['production_guest_authority_absent']; }), 'summary_decision_contradicts_items');
  const forgedProd = edit(text, (b) => { relabel(b); b.acceptance.ruleCodes = ['production_guest_authority_absent']; b.acceptance.decision = 'NOT_ACCEPTED'; });
  const fr = readSanitizedRuntimeValidationSummary(forgedProd);
  assert.ok(fr.ok && fr.authority === 'NONE' && (fr.body as any).acceptance.decision === 'NOT_ACCEPTED', 'a relabelled summary reads only as an unpinned NOT_ACCEPTED record');
  refused(forgedProd, 'summary_digest_not_pinned_value', { expectedDigest: built().digest });
  const vr = verifySanitizedSummaryAgainstRecordForTests(forgedProd, record, repositoryRoot);
  assert.ok(!vr.ok && vr.rules.includes('summary_does_not_match_record'));
});

test('WP5 the summary confers no authority; the runtime entry stays REFUSED and the evidence writer stays unavailable', () => {
  const { text, body } = built();
  const read = readSanitizedRuntimeValidationSummary(text);
  assert.ok(read.ok);
  for (const v of [text, body, read, JSON.parse(text), read.ok ? read.body : undefined]) {
    const a = acceptRuntimeValidation(v, v, { repositoryRoot });
    assert.ok(a.decision === 'NOT_ACCEPTED' && !a.productionAcceptance && a.items.every((i) => i.status === 'NOT_RUN'));
    assert.equal(acceptRuntimeValidationForTests(v, repositoryRoot).decision, 'NOT_ACCEPTED');
    assert.equal(executeRuntimeValidation(v).result, 'REFUSED');
    assert.equal(isAdmittedRuntimeValidation(v), false);
  }
  assert.equal(EVIDENCE_WRITER_AVAILABLE, false);
  assert.equal(verifyEvidenceCollectionReady().status, 'NOT_VERIFIED');
  refused(edit(text, (b) => { b.authority.executionAuthorization = 'GRANTED'; }), 'summary_claims_authority');
  refused(edit(text, (b) => { b.authority.sharing = 'APPROVED'; }), 'summary_claims_authority');
  refused(edit(text, (b) => { b.measuredVerificationEvidence = true; }), 'summary_claims_measured_evidence');
  refused(edit(text, (b) => { b.executionClaim = 'REAL_EXECUTION_PROVEN'; }), 'summary_execution_claim_contradicts_class');
  // The pure module has no file, process or network access, and only src/testing/ passes allowTest.
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-evidence.ts'), 'utf8');
  for (const t of ["from 'node:fs'", 'writeFile', 'allowTest: true']) assert.ok(!src.includes(t), t);
});

test('WP5 private paths, hostnames, VM names and run ids from the private record never reach the summary', () => {
  const stderr = enc.encode('connecting from ghost-mac.local as ghost-operator@ghost-mac.local in /Users/ghost-operator/PhantomReproPrivate/raw\n');
  const { text, body } = built({ facts: { stderr: { kept: stderr, observedBytes: stderr.length } } }, 'rv-ghost-private-1');
  for (const s of [PRIVATE_ROOT, 'ghost-operator', 'ghost-mac', '/Users/', '/private/tmp', '.prc-private', VM_NAME, 'rv-ghost-private-1', 'PhantomReproPrivate', '@'])
    assert.ok(!text.includes(s), s);
  assert.equal(body.facts.evidence.stderrObservedBytes, stderr.length, 'only the byte count of stderr is kept');
  const base = built().text;
  // Allowlisted fields only take enums, digests and codes: a path or hostname in any of them is refused.
  refused(edit(base, (b) => { b.artifacts.vmConfigDigest = '/Users/ghost-operator/configs/prc.yaml'; }), 'summary_forbidden_text');
  refused(edit(base, (b) => { b.artifacts.vmConfigDigest = 'ghost-mac.lan'; }), 'summary_forbidden_text');
  refused(edit(base, (b) => { b.artifacts.vmConfigDigest = 'prc-0123456789abcdef'; }), 'summary_digest_invalid');
  refused(edit(base, (b) => { b.acceptance.ruleCodes = ['residual_vm:prc-0123456789abcdef-on-ghost-mac']; b.acceptance.decision = 'NOT_ACCEPTED'; }), 'summary_rule_codes_invalid');
  refused(edit(base, (b) => { b.acceptance.ruleCodes = ['Host ghost-mac']; b.acceptance.decision = 'NOT_ACCEPTED'; }), 'summary_rule_codes_invalid');
  refused(edit(base, (b) => { b.runRef = 'rv-ghost-private-1'; }), 'summary_run_ref_invalid');
});

test('WP5 credentials, signatures, nonces and raw guest output never reach the summary', () => {
  const secret = enc.encode('AKIAGHOSTGHOSTGHOST12 -----BEGIN PRIVATE KEY----- token=ghp_ghostghostghostghostghost\n');
  const { text } = built({ facts: { stdout: { kept: secret, observedBytes: secret.length } } });
  for (const s of [...ISSUED_SIGNATURES, ...ISSUED_NONCES, 'AKIA', 'PRIVATE KEY', 'ghp_', 'signatureBase64', 'nonce', 'base64', 'hd-stage2b-runtime-validation-1'])
    assert.ok(!text.includes(s), s.slice(0, 16));
  const base = built().text;
  refused(edit(base, (b) => { b.artifacts.agentRequestDigest = ISSUED_SIGNATURES[0]; }), 'summary_opaque_payload');
  refused(edit(base, (b) => { b.privateEvidenceRefs.agentResponseSha256 = '-----BEGIN PRIVATE KEY-----'; }), 'summary_forbidden_text');
  refused(edit(base, (b) => { b.runRef = 'AKIAGHOSTGHOSTGHOST12'; }), 'summary_forbidden_text');
  refused(edit(base, (b) => { b.acceptance.ruleCodes = ['password_ghost']; b.acceptance.decision = 'NOT_ACCEPTED'; }), 'summary_forbidden_text');
  // The builder's private-value scan (defence in depth behind the closed schema): any known private value is a leak.
  assert.deepEqual(scanSanitizedText(base, ['rv-ghost-zz']), []);
  assert.deepEqual(scanSanitizedText(`${base}rv-ghost-zz`, ['rv-ghost-zz']), ['summary_private_value_leak']);
  assert.deepEqual(scanSanitizedText(`{"x":"${VM_NAME}"}`, [VM_NAME]), ['summary_private_value_leak']);
  assert.deepEqual(scanSanitizedText(base, ['a'.repeat(64)]), [], 'hex-only values are not treated as leaks of a digest');
});

test('WP5 unexpected fields at any level are rejected', () => {
  const base = built().text;
  refused(edit(base, (b) => { b.note = 'shared with ghost team'; }), 'summary_unknown_or_missing_field');
  refused(edit(base, (b) => { b.signatureBase64 = 'x'; }), 'summary_forbidden_text');
  refused(edit(base, (b) => { b.facts.cleanup.hostName = 'ghost'; }), 'summary_provenance_missing_or_contradictory:cleanup');
  refused(edit(base, (b) => { b.facts.resourceUsage.memoryPeakBytes.unit = 'B'; }), 'summary_measurement_invalid');
  refused(edit(base, (b) => { b.artifacts.guestStdout = 'x'; }), 'summary_artifacts_invalid');
  refused(edit(base, (b) => { b.acceptance.items[0].basis = 'guest said so'; }), 'summary_items_invalid');
  refused(edit(base, (b) => { b.privateEvidenceRefs.rawPath = 'x'; }), 'summary_private_refs_invalid');
  refused(edit(base, (b) => { delete b.limitations; }), 'summary_unknown_or_missing_field');
  refused(edit(base, (b) => { b.limitations.pop(); }), 'summary_limitations_not_exact');
  const doc = JSON.parse(base);
  refused(`${canonicalJson({ ...doc, extra: 'x' })}\n`, 'summary_envelope_invalid');
  refused(`${canonicalJson({ ...doc, format: 'phantom-repro/other/v1' })}\n`, 'summary_envelope_invalid');
});

test('WP5 oversized, truncated, non-canonical and non-text input is NOT_VERIFIED', () => {
  const base = built().text;
  refused(`${base.slice(0, -1)}${' '.repeat(SANITIZED_SUMMARY_MAX_BYTES)}\n`, 'summary_oversized');
  refused(edit(base, (b) => { b.acceptance.decision = 'NOT_ACCEPTED'; b.acceptance.ruleCodes = Array.from({ length: 65 }, (_, i) => `rule_${i}`); }), 'summary_rule_codes_invalid');
  refused(base.slice(0, Math.floor(base.length / 2)), 'summary_not_json');
  refused(base.slice(0, -1), 'summary_not_canonical');
  refused(JSON.stringify(JSON.parse(base), null, 2), 'summary_not_canonical');
  for (const v of [undefined, null, 1, enc.encode(base), JSON.parse(base)]) refused(v as string, 'summary_not_text');
  // Incomplete evidence: a truncated output stays NOT_VERIFIED, and claiming otherwise is refused.
  const big = new Uint8Array(70_000).fill(65);
  const { text, body } = built({ facts: { stdout: { kept: big, observedBytes: big.length }, events: { timedOut: false, cancelled: false, outputLimitHit: true } } });
  assert.equal(status(body, 'evidence_complete'), 'NOT_VERIFIED');
  assert.equal(body.facts.evidence.outputLimitHit, true);
  assert.ok(!text.includes('AAAAAAAAAA'), 'no raw output');
  refused(edit(text, (b) => { b.acceptance.items.find((i: any) => i.item === 'evidence_complete').status = 'VERIFIED'; }), 'summary_evidence_verified_while_truncated');
});

test('WP5 digest mismatch and tampering after serialization are detected', () => {
  const { record, text, digest } = built();
  const doc = JSON.parse(text);
  refused(`${canonicalJson({ ...doc, bodyDigest: `sha256:${'0'.repeat(64)}` })}\n`, 'summary_body_digest_mismatch');
  // One value changed without re-sealing.
  const raw = text.replace(`"value":${120 * 1024 * 1024}`, `"value":${100 * 1024 * 1024}`);
  assert.notEqual(raw, text);
  refused(raw, 'summary_body_digest_mismatch');
  // Re-sealed (body digest recomputed): reads as a different document, so the pinned digest and the record check fail.
  const resealed = edit(text, (b) => { b.facts.resourceUsage.memoryPeakBytes.value = 100 * 1024 * 1024; });
  assert.ok(readSanitizedRuntimeValidationSummary(resealed).ok);
  refused(resealed, 'summary_digest_not_pinned_value', { expectedDigest: digest });
  const v = verifySanitizedSummaryAgainstRecordForTests(resealed, record, repositoryRoot);
  assert.ok(!v.ok && v.rules.includes('summary_does_not_match_record'));
  // Invalid digest formats in the artifact references.
  refused(edit(text, (b) => { b.artifacts.workloadDigest = `sha256:${'0'.repeat(63)}`; }), 'summary_digest_invalid');
  refused(edit(text, (b) => { b.artifacts.integrityManifestDigest = `sha256:${'0'.repeat(64)}`; }), 'summary_digest_invalid');
  refused(edit(text, (b) => { b.artifacts.auditedCommitSha = 'a'.repeat(39); }), 'summary_digest_invalid');
  refused(edit(text, (b) => { b.artifacts.runtime.nodeVersion = 'v99.0.0'; }), 'summary_runtime_identity_invalid');
  refused(edit(text, (b) => { b.facts.configuredLimits.memoryMiB = 4096; }), 'summary_configured_limits_not_approved');
  // The record itself is frozen: building a summary does not change the private evidence.
  assert.throws(() => { (record as { agentResponseText: string }).agentResponseText = ''; });
});

test('WP5 missing or contradictory provenance and conflicting statuses are NOT_VERIFIED', () => {
  const { text } = built();
  refused(edit(text, (b) => { delete b.facts.workload.provenance; }), 'summary_provenance_missing_or_contradictory:workload');
  refused(edit(text, (b) => { b.facts.resourceUsage.provenance = 'CONTROLLER_RECOMPUTED'; }), 'summary_provenance_missing_or_contradictory:resourceUsage');
  refused(edit(text, (b) => { b.facts.configuredLimits.provenance = 'GUEST_REPORTED_CONTROLLER_PARSED'; }), 'summary_provenance_missing_or_contradictory:configuredLimits');
  refused(edit(text, (b) => { b.facts.cleanup.provenance = 'CONTROLLER_RECOMPUTED'; }), 'summary_provenance_missing_or_contradictory:cleanup');
  refused(edit(text, (b) => { b.artifacts.provenance = 'GUEST_REPORTED'; }), 'summary_provenance_missing_or_contradictory:artifacts');
  refused(edit(text, (b) => { delete b.acceptance.provenance; }), 'summary_provenance_missing_or_contradictory:acceptance');
  refused(edit(text, (b) => { b.artifacts = { status: 'ABSENT' }; }), 'summary_artifacts_and_facts_contradict');
  // Conflicting statuses.
  refused(edit(text, (b) => { b.acceptance.items[1].status = 'NOT_VERIFIED'; }), 'summary_decision_contradicts_items');
  refused(edit(text, (b) => { b.facts.cleanup.residualVmCount = 1; }), 'summary_cleanup_verified_without_facts');
  refused(edit(text, (b) => { b.facts.workload.outcome = 'FAILURE'; }), 'summary_acceptance_verified_without_facts');
  refused(edit(text, (b) => { b.facts.resourceUsage.egressPackets = { status: 'MEASURED', value: 3 }; }), 'summary_network_verified_without_measurement');
  refused(edit(text, (b) => { b.facts.resourceUsage.pidsPeak = { status: 'MEASURED', value: 129 }; }), 'summary_resource_verified_without_measurement');
  refused(edit(text, (b) => { b.acceptance.items[0].status = 'NOT_RUN'; b.acceptance.decision = 'NOT_ACCEPTED'; }), 'summary_not_run_with_facts');
  refused(edit(text, (b) => { b.acceptance.items[0].status = 'PASS'; }), 'summary_items_invalid');
  refused(edit(text, (b) => { b.acceptance.items.reverse(); }), 'summary_items_invalid');
  refused(edit(text, (b) => { b.acceptance.decision = 'NOT_ACCEPTED'; }), 'summary_decision_contradicts_items');
});

test('WP5 NOT_RUN and NOT_VERIFIED are preserved and never become VERIFIED', () => {
  // A binding failure: every item NOT_RUN, no artifacts and no facts.
  const g = grantFor('rv-ghost-bind-1');
  const other = grantFor('rv-ghost-bind-2');
  admit(other, 'rv-ghost-bind-2');
  const bind = built({ grant: other, admission: admit(g, 'rv-ghost-bind-1') }, 'rv-ghost-bind-1');
  assert.ok(bind.body.acceptance.items.every((i: any) => i.status === 'NOT_RUN'));
  assert.ok(bind.body.acceptance.ruleCodes.includes('run_id_mismatch'));
  assert.deepEqual(bind.body.facts, { status: 'ABSENT' });
  assert.deepEqual(bind.body.artifacts, { status: 'ABSENT' });
  refused(edit(bind.text, (b) => { b.acceptance.items[0].status = 'VERIFIED'; }), 'summary_status_without_facts');
  refused(edit(bind.text, (b) => { for (const i of b.acceptance.items) i.status = 'VERIFIED'; b.acceptance.ruleCodes = []; b.acceptance.decision = 'ACCEPTED'; }), 'summary_status_without_facts');
  // Not started: NOT_RUN.
  const notRun = built({ facts: { started: false } });
  assert.ok(notRun.body.acceptance.items.every((i: any) => i.status === 'NOT_RUN') && notRun.body.facts.status === 'ABSENT');
  // A missing measurement: NOT_MEASURED and NOT_VERIFIED; promoting it is refused.
  const m = guestFacts().measured;
  const miss = built({ facts: { measured: { ...m, cpuUsageUsec: null } } });
  assert.deepEqual(miss.body.facts.resourceUsage.cpuUsageUsec, { status: 'NOT_MEASURED' });
  assert.equal(status(miss.body, 'resource_enforcement_effective'), 'NOT_VERIFIED');
  assert.equal(miss.body.acceptance.decision, 'NOT_ACCEPTED');
  refused(edit(miss.text, (b) => { b.acceptance.items[0].status = 'VERIFIED'; }), 'summary_resource_verified_without_measurement');
  refused(edit(miss.text, (b) => { b.facts.resourceUsage.cpuUsageUsec = { status: 'MEASURED', value: -1 }; }), 'summary_measurement_invalid');
  // An unauthorized guest: items may verify, the decision stays NOT_ACCEPTED with the rule kept.
  const ung = built({ guest: {} });
  assert.equal(ung.body.acceptance.decision, 'NOT_ACCEPTED');
  assert.ok(ung.body.acceptance.ruleCodes.includes('guest_not_authorized'));
  refused(edit(ung.text, (b) => { b.acceptance.decision = 'ACCEPTED'; }), 'summary_decision_contradicts_items');
  refused(edit(ung.text, (b) => { b.acceptance.ruleCodes = []; b.acceptance.decision = 'ACCEPTED'; }), 'summary_digest_not_pinned_value', { expectedDigest: ung.digest });
  const md = renderSanitizedRuntimeValidationMarkdown(bind.text);
  assert.ok(md.ok && md.markdown.includes('Facts: `ABSENT`') && md.markdown.includes('| resource_enforcement_effective | NOT_RUN |'));
});

// Test-only temporary-file support: exclusive create (no overwrite), no symlink followed, owner-only, never deletes
// or rewrites an existing file. Durable production placement is a Human Gate (no writer in src).
function writeExclusive(dir: string, name: string, text: string): void {
  if (!/^[a-z0-9][a-z0-9.-]{0,63}\.(json|md)$/.test(name)) throw new Error('name_invalid');
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || fs.realpathSync(dir) !== dir) throw new Error('directory_not_plain');
  const fd = fs.openSync(path.join(dir, name), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
}
function readNoFollow(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > SANITIZED_SUMMARY_MAX_BYTES) throw new Error('not_a_small_file');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
function tmp(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prc-wp5-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('WP5 test-only files: exclusive create, no overwrite, no symlink, raw evidence untouched', (t) => {
  const dir = tmp(t);
  const { text, digest } = built();
  // A synthetic "raw" file standing for private evidence: never read into, rewritten or deleted by the summary path.
  const rawFile = path.join(dir, 'raw-synthetic.json');
  writeExclusive(dir, 'raw-synthetic.json', '{"synthetic":"raw"}\n');
  writeExclusive(dir, 'summary.json', text);
  assert.equal((fs.statSync(path.join(dir, 'summary.json')).mode & 0o777), 0o600);
  const back = readNoFollow(path.join(dir, 'summary.json'));
  assert.ok(readSanitizedRuntimeValidationSummary(back, { expectedDigest: digest }).ok);
  // No overwrite.
  assert.throws(() => writeExclusive(dir, 'summary.json', text), /EEXIST/);
  assert.throws(() => writeExclusive(dir, 'raw-synthetic.json', text), /EEXIST/);
  assert.equal(fs.readFileSync(rawFile, 'utf8'), '{"synthetic":"raw"}\n');
  // A symlink at the target is not followed (O_EXCL: the link itself exists) and its target is unchanged.
  fs.symlinkSync(rawFile, path.join(dir, 'link.json'));
  assert.throws(() => writeExclusive(dir, 'link.json', text), /EEXIST/);
  assert.throws(() => readNoFollow(path.join(dir, 'link.json')), /ELOOP/);
  assert.equal(fs.readFileSync(rawFile, 'utf8'), '{"synthetic":"raw"}\n');
  // A symlinked directory and unsafe names are refused.
  const sub = path.join(dir, 'sub');
  fs.mkdirSync(sub, { mode: 0o700 });
  fs.symlinkSync(sub, path.join(dir, 'sublink'));
  assert.throws(() => writeExclusive(path.join(dir, 'sublink'), 'summary.json', text), /directory_not_plain/);
  for (const n of ['../summary.json', 'a/b.json', '.hidden.json', 'summary.sh']) assert.throws(() => writeExclusive(dir, n, text), /name_invalid/);
  // A tampered file on disk reads as NOT_VERIFIED.
  writeExclusive(dir, 'tampered.json', text.replace('"SUCCESS"', '"FAILURE"'));
  assert.equal(readSanitizedRuntimeValidationSummary(readNoFollow(path.join(dir, 'tampered.json'))).ok, false);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['link.json', 'raw-synthetic.json', 'sub', 'sublink', 'summary.json', 'tampered.json']);
});
