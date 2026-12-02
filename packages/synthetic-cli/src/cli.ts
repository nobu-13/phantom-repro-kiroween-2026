// PHANTOM REPRO synthetic verification demo CLI (Authorization SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY), with the HD-0023 T3
// case flow (intake / generate / plan, case-flow.ts).
//
//   run      --case <case> --out <new directory> [--variant <variant>]
//   verify   --bundle <directory>
//   list
//   intake   --case <case package> [--format text|json]
//   generate --case <case package> [--format text|json]
//   plan     --case <case package> [--format text|json]
//   local-run --case candy-counter --out <new directory>
//   help
//
// intake / generate / plan: Case Intake -> Phantom Engine (P0, P1 = P0 + ChangeSet) -> Four-Cell Plan, over the bundled
// case package only. They write nothing, run nothing and give no verdict (NOT_RUN).
// run: loads a bundled static fixture, assembles the four synthetic cells, verifies them with the existing
// Verifier, writes a new Evidence Bundle and then reloads and re-verifies it from disk.
// verify: reloads an existing bundle and re-verifies it. Bundles are data; nothing in them is executed.
// local-run (WP-M1-L2 Stage 1): the local synthetic four-cell run of the bundled candy-counter case. --out is only the
// Evidence destination (a new directory; no input path, URL or repository is taken).
// Stage 2A: after the argument and output checks the flow asks the real local port (runLocalRealFlow). While either
// execution permission is false it is refused before anything is read, placed, started or written (exit 3). With both
// given: Case Intake -> Phantom Engine -> Four-Cell Plan -> 24 local trials -> claim-level RunRecords -> Verifier
// (UNVERIFIED) and the local comparison (never a verdict) -> a new Evidence Bundle, reloaded and re-verified. A STOPPED,
// refused or partial run is shown and never written as a bundle.
// Stage 2B prep: the general CLI never reaches the real port. `local-run` here checks its arguments and output and is then
// refused (local_real_entry_required); the one entry that may ask for the real port is local-real-run.ts, run directly by
// a human with --confirm LOCAL_PROCESS_NOT_ISOLATED. Both use localRunWithIssuer (tests: a fake-dependency issuer).
// No network, no child process, no Runner, no VM, no candidate or target code. Results are SYNTHETIC.
import { createHash } from 'node:crypto';
import { AssemblyError, assemble } from './assemble.ts';
import { BundleError, OutputRefusedError, assertOutputAvailable, readBundle, writeBundle } from './bundle.ts';
import { CASE_IDS, CaseError, applyVariant, isCaseId, loadFixture, variantInfo, variantNames, type JsonObject } from './cases.ts';
import {
  CASE_FLOW_LABEL, CASE_FLOW_NOTICES, EXIT, LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL, LOCAL_PROCESS_FAKE_DEPS_NOTICES, LOCAL_PROCESS_FLOW_LABEL, LOCAL_REAL_NOTICES,
  LOCAL_SYNTHETIC_FLOW_LABEL, LOCAL_SYNTHETIC_NOTICES, LOCAL_SYNTHETIC_ORIGIN, NOTICES, REAL_OS_LABEL, RUNNER_INTEGRATION, SYNTHETIC_LABEL,
} from './labels.ts';
import { CASE_PACKAGE_IDS, CaseFlowReadError, isCasePackageId, runBundledCaseFlow, type CaseFlowSources, type CaseFlowStage, type CaseFlowSummary } from './case-flow.ts';
import {
  LOCAL_RUN_CASE_IDS, loadBundledCase, localExecutionSummary, runLocalFlowWithIssuedPort, writeLocalSyntheticBundle, type LocalFlowResult, type LocalFourCellResult, type LocalPortIssue,
} from './local-flow.ts';
import { verifyInput, VerificationError, type VerificationOutcome } from './verify.ts';

export interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = [
  'usage:',
  '  synthetic-cli run --case <case> --out <new directory> [--variant <variant>]',
  '  synthetic-cli verify --bundle <directory>',
  '  synthetic-cli list',
  '  synthetic-cli intake --case <case package> [--format text|json]',
  '  synthetic-cli generate --case <case package> [--format text|json]',
  '  synthetic-cli plan --case <case package> [--format text|json]',
  '  synthetic-cli local-run --case candy-counter --out <new directory>',
  '  synthetic-cli help',
  `cases: ${CASE_IDS.join(', ')}`,
  `case packages: ${CASE_PACKAGE_IDS.join(', ')}`,
];

const HELP = [
  'PHANTOM REPRO synthetic CLI',
  '',
  'Synthetic verification (existing Verifier over a bundled, hand-written fixture):',
  '  run      assemble the four synthetic cells, verify them and write a new Evidence Bundle (exit 0 PASS, 1 FAIL, 2 UNVERIFIED)',
  '  verify   reload an Evidence Bundle and verify it again',
  '  list     the bundled cases and their variants',
  '',
  'Case flow (product functions; plans only, runs nothing, no verdict):',
  '  intake   check the bundled case package with Case Intake (structure, digests, contract) and build the R0 / R1 bundles',
  '  generate intake, then the Phantom Engine: P0 from the extracted relation, P1 = P0 + the same ChangeSet',
  '  plan     generate, then bind P0 / P1 to the Four-Cell Plan with independent Runner-side checks (executable=false, NOT_RUN)',
  '',
  'Local synthetic run (not permitted in this build):',
  '  local-run the local four-cell run of candy-counter (24 local child processes, NOT isolated, UNVERIFIED); refused while the real execution is not authorized (nothing is placed, started or written)',
  '',
  'examples:',
  '  node packages/synthetic-cli/src/bin.ts plan --case candy-counter',
  '  node packages/synthetic-cli/src/bin.ts plan --case candy-counter --format json',
  '  node packages/synthetic-cli/src/bin.ts run --case candy-counter --out ./candy-bundle',
  '',
  'Only bundled case packages can be used; no path is read from the command line.',
  'exit codes: 0 completed (intake / generate / plan) or PASS (run / verify), 1 FAIL, 2 UNVERIFIED, 3 rejected (no result), 4 output path refused, 64 usage error, 70 internal error (local-run)',
];

type Options = Record<string, string>;

function parseOptions(args: readonly string[], allowed: readonly string[]): Options | undefined {
  const options: Options = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag === undefined || !flag.startsWith('--')) return undefined;
    const name = flag.slice(2);
    if (!allowed.includes(name) || Object.hasOwn(options, name)) return undefined;
    if (value === undefined || value.startsWith('--') || value.length === 0) return undefined;
    options[name] = value;
  }
  return options;
}

function verdictExit(verdict: VerificationOutcome['overallVerdict']): number {
  return verdict === 'PASS' ? EXIT.PASS : verdict === 'FAIL' ? EXIT.FAIL : EXIT.UNVERIFIED;
}

function header(io: Io): void {
  io.out('PHANTOM REPRO synthetic verification demo');
  io.out(`  ${SYNTHETIC_LABEL} | ${REAL_OS_LABEL}`);
  io.out('  evidenceClass=synthetic  independence=self_run_private');
  io.out(`  Task B Runner: ${RUNNER_INTEGRATION} (bundled fixture values only; no process, no VM, no network)`);
}

function printOutcome(io: Io, outcome: VerificationOutcome, recordsNote = 'synthetic, from the bundled fixture'): void {
  const records = outcome.report.boundDigests.runRecordDigests.length;
  io.out(`RunRecords verified: ${records} (${recordsNote})`);
  io.out(`overall verdict: ${outcome.overallVerdict} (${SYNTHETIC_LABEL}, ${REAL_OS_LABEL})`);
  io.out('axes:');
  for (const axis of outcome.axes) {
    const reason = axis.reasonCode === undefined ? '' : ` ${axis.reasonCode}${axis.detail === undefined ? '' : ` (${axis.detail})`}`;
    const stage = axis.verdict === 'PASS' || axis.stage === undefined ? '' : ` at ${axis.stage}`;
    io.out(`  ${axis.axis} ${axis.verdict}${reason}${stage}`);
  }
  io.out(`report digest: ${outcome.report.digest}`);
}

function printNotices(io: Io): void {
  io.out('notices:');
  for (const notice of NOTICES) io.out(`  - ${notice}`);
}

function run(args: readonly string[], io: Io): number {
  const options = parseOptions(args, ['case', 'out', 'variant']);
  if (options === undefined || options.case === undefined || options.out === undefined) {
    for (const line of USAGE) io.err(line);
    return EXIT.USAGE;
  }
  if (!isCaseId(options.case)) {
    io.err(`unknown case: only the bundled cases can be run (${CASE_IDS.join(', ')})`);
    return EXIT.USAGE;
  }
  const caseId = options.case;
  assertOutputAvailable(options.out);
  let fixture = loadFixture(caseId);
  const variant = options.variant ?? null;
  if (variant !== null) {
    if (!variantNames(fixture).includes(variant)) {
      io.err(`unknown variant for ${caseId}: ${variantNames(fixture).join(', ')}`);
      return EXIT.USAGE;
    }
    fixture = applyVariant(fixture, variant);
  }
  header(io);
  io.out(`case: ${caseId}  variant: ${variant ?? 'none'}`);
  if (variant !== null) {
    const info = variantInfo(fixture, variant);
    io.out(`  ${info.description}`);
    io.out(`  expected (registered in the fixture): ${info.expectedOverallVerdict} ${info.expectedReason}`);
  }
  const input = assemble(fixture);
  const outcome = verifyInput(input);
  const written = writeBundle(options.out, { caseId, variant }, input, outcome);
  // The result shown is the one re-verified from disk, not the in-memory one.
  const reloaded = readBundle(written.directory);
  if (reloaded.outcome.report.digest !== outcome.report.digest) throw new BundleError('bundle_reload_mismatch');
  io.out(`cells: R0 R1 P0 P1, written to ${written.directory}`);
  printOutcome(io, reloaded.outcome);
  io.out(`bundle digest (sha256 of manifest.json): sha256:${reloaded.manifestSha256}`);
  printNotices(io);
  return verdictExit(reloaded.outcome.overallVerdict);
}

function verify(args: readonly string[], io: Io): number {
  const options = parseOptions(args, ['bundle']);
  if (options === undefined || options.bundle === undefined) {
    for (const line of USAGE) io.err(line);
    return EXIT.USAGE;
  }
  const loaded = readBundle(options.bundle);
  // Product Completion WP-1: the texts are selected by the origin the reader verified; a fixture bundle prints exactly
  // what it printed before. Nothing printed below is taken as free text from the manifest.
  const origin = evidenceOriginOf(loaded.manifest);
  const display = ORIGIN_DISPLAY[origin];
  if (origin === 'FIXTURE') header(io);
  else localHeader(io, display);
  io.out(`bundle: ${loaded.directory}`);
  io.out(`case: ${String(loaded.manifest.caseId)}  variant: ${loaded.manifest.variant === null ? 'none' : String(loaded.manifest.variant)}`);
  io.out('integrity: SHA-256 of every file, every artifact digest and the regenerated report match (not signed)');
  const local = origin === 'FIXTURE' ? undefined : (loaded.manifest.localExecution as JsonObject | undefined);
  if (origin !== 'FIXTURE') printLocalRecorded(io, local);
  printOutcome(io, loaded.outcome, display.recordsNote);
  if (origin !== 'FIXTURE') printLocalComparison(io, local);
  io.out(`bundle digest (sha256 of manifest.json): sha256:${loaded.manifestSha256}`);
  io.out('notices:');
  for (const notice of display.notices) io.out(`  - ${notice}`);
  return verdictExit(loaded.outcome.overallVerdict);
}

// Product Completion WP-1: where the RunRecords of a bundle the reader accepted came from. readBundle has already checked
// the origin, the port, the execution label, the notices and the whole localExecution block against the port (and refuses
// anything else); this classification repeats the closed rules so that no display is chosen for an unrecognised bundle.
export type EvidenceOrigin = 'FIXTURE' | 'LOCAL_SYNTHETIC_FAKE' | 'LOCAL_PROCESS_FAKE_DEPS' | 'REAL_LOCAL';
export function evidenceOriginOf(manifest: JsonObject): EvidenceOrigin {
  const hasOrigin = Object.hasOwn(manifest, 'origin');
  const hasLocal = Object.hasOwn(manifest, 'localExecution');
  if (!hasOrigin && !hasLocal) return 'FIXTURE';
  if (manifest.origin === LOCAL_SYNTHETIC_ORIGIN && !hasLocal && manifest.executionLabel === LOCAL_SYNTHETIC_FLOW_LABEL) return 'LOCAL_SYNTHETIC_FAKE';
  const le = manifest.localExecution;
  if (manifest.origin === LOCAL_SYNTHETIC_ORIGIN && typeof le === 'object' && le !== null && !Array.isArray(le)) {
    const port = (le as JsonObject).port;
    if (port === 'REAL_LOCAL' && manifest.executionLabel === LOCAL_PROCESS_FLOW_LABEL) return 'REAL_LOCAL';
    if (port === 'LOCAL_PROCESS_FAKE_DEPS' && manifest.executionLabel === LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL) return 'LOCAL_PROCESS_FAKE_DEPS';
  }
  throw new BundleError('bundle_origin_unrecognised');
}

interface OriginDisplay {
  readonly executionLabel: string;
  readonly origin: string;
  readonly runner: string;
  readonly recordsNote: string;
  readonly notices: readonly string[];
}
// A bundle is the record its producer wrote. It is integrity-checked, not signed, and never an independent proof.
const RECORD_NOT_PROOF = 'Record, not proof: the bundle holds what its producer recorded. It is not an independent proof that any process ran or of what it did.';
const ORIGIN_DISPLAY: Readonly<Record<EvidenceOrigin, OriginDisplay>> = Object.freeze({
  FIXTURE: Object.freeze({ executionLabel: `${SYNTHETIC_LABEL} | ${REAL_OS_LABEL}`, origin: 'FIXTURE', runner: '', recordsNote: 'synthetic, from the bundled fixture', notices: NOTICES }),
  LOCAL_SYNTHETIC_FAKE: Object.freeze({
    executionLabel: LOCAL_SYNTHETIC_FLOW_LABEL,
    origin: 'LOCAL_SYNTHETIC_FAKE (local synthetic flow over the in-memory FAKE port of the tests; no process ran)',
    runner: 'the in-memory FAKE port of the tests, not the Task B Runner',
    recordsNote: 'claim level, answers of the in-memory FAKE port; no process ran',
    notices: Object.freeze([...LOCAL_SYNTHETIC_NOTICES, RECORD_NOT_PROOF]),
  }),
  LOCAL_PROCESS_FAKE_DEPS: Object.freeze({
    executionLabel: LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL,
    origin: 'LOCAL_PROCESS_FAKE_DEPS (local process port over fake file system, process and clock dependencies; nothing was placed or started, real execution NOT_RUN)',
    runner: 'the local process port of the synthetic CLI over fake dependencies, not the Task B Runner',
    recordsNote: 'claim level, from the local process port over fake dependencies; no process ran',
    notices: Object.freeze([...LOCAL_PROCESS_FAKE_DEPS_NOTICES, RECORD_NOT_PROOF]),
  }),
  REAL_LOCAL: Object.freeze({
    executionLabel: LOCAL_PROCESS_FLOW_LABEL,
    origin: 'REAL_LOCAL (the bundle records trials run as local child processes of the user\'s own account; NOT isolated)',
    runner: 'the local process port of the synthetic CLI, not the Task B Runner',
    recordsNote: 'claim level, recorded by the local run; not independently verified',
    notices: Object.freeze([...LOCAL_REAL_NOTICES, RECORD_NOT_PROOF]),
  }),
});

function localHeader(io: Io, d: OriginDisplay): void {
  io.out('PHANTOM REPRO Evidence Bundle verification');
  io.out(`  ${d.executionLabel}`);
  io.out(`  evidence origin: ${d.origin}`);
  io.out('  evidenceClass=synthetic  independence=self_run_private  provenanceAssurance=claim  engagement=absent');
  io.out(`  Task B Runner: ${RUNNER_INTEGRATION} (the RunRecords came from ${d.runner})`);
}

// The trial counts and execution labels of the verified localExecution block (recomputed by the reader from the records).
function printLocalRecorded(io: Io, le: JsonObject | undefined): void {
  if (le === undefined) {
    io.out('trials recorded: no local execution summary in this bundle (in-memory FAKE port); no trial was executed');
    return;
  }
  const counts = (le.counts ?? {}) as JsonObject;
  const trials = Array.isArray(le.trials) ? (le.trials as JsonObject[]) : [];
  const byStatus = new Map<string, number>();
  for (const t of trials) byStatus.set(String(t.status), (byStatus.get(String(t.status)) ?? 0) + 1);
  const statuses = [...byStatus.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k} ${n}`).join(', ');
  io.out(`trials recorded: ${String(counts.total)} (observed ${String(counts.observed)}, observation failed ${String(counts.observationFailed)}; by status: ${statuses}); a stopped, refused or partial run is never written as a bundle`);
  io.out(`real execution: ${String(le.realExecution)}  isolation: ${String(le.isolation)}  network: ${String(le.network)}  output: ${String(le.outputCapture)}  TOCTOU: ${String(le.toctou)}`);
  io.out(`provenanceAssurance: ${String(le.provenanceAssurance)}  engagement: ${String(le.engagement)}`);
}

function printLocalComparison(io: Io, le: JsonObject | undefined): void {
  const cmp = le === undefined ? undefined : (le.localComparison as JsonObject | undefined);
  const scenarios = cmp !== undefined && Array.isArray(cmp.scenarios) ? (cmp.scenarios as JsonObject[]) : [];
  if (scenarios.length === 0) {
    io.out('local comparison: not recorded in this bundle');
    return;
  }
  io.out('local comparison (not a Verifier verdict; LOCAL_MATCH is not a PASS):');
  for (const c of scenarios) io.out(`  ${String(c.scenarioId)}: R0/P0 ${String(c.beforeR0P0)}  R1/P1 ${String(c.afterR1P1)}  change ${String(c.changeSameInBoth)}`);
}

function list(io: Io): number {
  header(io);
  for (const caseId of CASE_IDS) {
    io.out(`case: ${caseId}`);
    const fixture = loadFixture(caseId);
    for (const name of variantNames(fixture)) {
      const info = variantInfo(fixture, name);
      io.out(`  --variant ${name}: expected ${info.expectedOverallVerdict} ${info.expectedReason}`);
    }
  }
  return EXIT.PASS;
}

function printFlow(io: Io, s: CaseFlowSummary): void {
  io.out('PHANTOM REPRO case flow (Case Intake -> Phantom Engine -> Four-Cell Plan)');
  io.out(`  ${CASE_FLOW_LABEL}`);
  io.out(`case: ${s.caseId}  profile: ${s.intake.profile}  step: ${s.stage}`);
  io.out(`case digest: ${s.intake.caseDigest}`);
  io.out(`source: ${s.intake.source.kind}  licence ${s.intake.source.license} (${s.intake.source.licenseAssurance})`);
  io.out(`repro contract: ${s.intake.reproContractDigest}`);
  io.out(`change set: ${s.intake.changeSetDigest}`);
  io.out(`  before: ${s.intake.dependencies.before}`);
  io.out(`  after:  ${s.intake.dependencies.after}`);
  io.out(`reference application snapshot: ${s.intake.referenceAppSnapshotDigest}`);
  io.out(`reference bundles: R0 ${s.intake.references.R0}  R1 ${s.intake.references.R1}`);
  for (const sc of s.intake.scenarios) io.out(`scenario: ${sc.scenarioId} (input ${sc.inputDigest})`);
  if (s.engine !== undefined) {
    const e = s.engine;
    io.out(`engine: ${e.engineId} ${e.engineVersion}  code digest ${e.codeDigest}  static policy sha256:${e.staticPolicySha256}`);
    io.out(`relation: ${e.relation.caseShape}  ${e.relation.driverModule}#${e.relation.driverExport} -> ${e.relation.factoryExport}() .${e.relation.feedMethod}() .${e.relation.totalMethod}()  (${e.relationDigest})`);
    for (const c of [e.P0, e.P1]) {
      io.out(`${c.cell}: ${c.candidateId}  candidate ${c.candidateDigest}`);
      io.out(`    manifest ${c.manifestDigest}  derivation ${c.derivation}  pins ${c.dependency.name}@${c.dependency.version}`);
      for (const f of c.files) io.out(`    file ${f.path} sha256:${f.sha256} (${f.bytes} bytes)`);
    }
  }
  if (s.plan !== undefined) {
    const p = s.plan;
    io.out(`plan: ${p.status}  run id ${p.runId}`);
    for (const c of p.cells) io.out(`  ${c.cell} ${c.role} ${c.status}  ${c.dependency}  bundle ${c.bundleDigest}${c.candidateDigest === undefined ? '' : `  candidate ${c.candidateDigest}`}`);
    const byCell = Object.entries(p.totals.trialsByCell).map(([k, v]) => `${k} ${v}`).join(', ');
    io.out(`trials: ${p.totals.trials} (${byCell}), fresh VM per trial: ${p.totals.vms}`);
    for (const t of p.trials) io.out(`  ${t.trialId}  ${t.cell}  ${t.scenarioId}  trial ${t.trialNumber}  ${t.vmName}  ${t.executionStatus}`);
    io.out(`plan digest: ${p.planDigest}`);
    io.out(`draft plan digest: ${p.draftPlanDigest}`);
  }
  io.out(`executable: ${String(s.executable)}  execution status: ${s.executionStatus}  verdict: none (nothing ran; no RunRecord exists)`);
  io.out('notices:');
  for (const n of CASE_FLOW_NOTICES) io.out(`  - ${n}`);
}

function caseFlow(stage: CaseFlowStage, args: readonly string[], io: Io): number {
  const options = parseOptions(args, ['case', 'format']);
  if (options === undefined || options.case === undefined || (options.format !== undefined && options.format !== 'text' && options.format !== 'json')) {
    for (const line of USAGE) io.err(line);
    return EXIT.USAGE;
  }
  if (!isCasePackageId(options.case)) {
    io.err(`unknown case package: only the bundled case packages can be used (${CASE_PACKAGE_IDS.join(', ')})`);
    return EXIT.USAGE;
  }
  let result;
  try {
    result = runBundledCaseFlow(options.case, stage);
  } catch (error) {
    if (!(error instanceof CaseFlowReadError)) throw error;
    io.err(`REJECTED at read: ${error.code}`);
    io.err('nothing was generated or planned; nothing ran.');
    return EXIT.REJECTED;
  }
  if (!result.ok) {
    io.err(`REJECTED at ${result.stage}:`);
    for (const e of result.errors.slice(0, 20)) io.err(`  ${e.code}${e.at === '' ? '' : ` at ${e.at}`}${e.rule === undefined ? '' : ` (${e.rule})`}`);
    if (result.errors.length > 20) io.err(`  ... ${result.errors.length - 20} more`);
    io.err('nothing was generated or planned past this step; nothing ran.');
    return EXIT.REJECTED;
  }
  if (options.format === 'json') io.out(JSON.stringify(result.summary, null, 2));
  else printFlow(io, result.summary);
  return EXIT.COMPLETED;
}

// The confirmation the human entry requires (an exact value; the general CLI takes no --confirm).
export const LOCAL_REAL_RUN_CONFIRMATION = 'LOCAL_PROCESS_NOT_ISOLATED' as const;
function localRunOptions(args: readonly string[], io: Io, confirm = false): { readonly out: string } | number {
  const options = parseOptions(args, confirm ? ['case', 'out', 'confirm'] : ['case', 'out']);
  if (options === undefined || options.case === undefined || options.out === undefined || (confirm && options.confirm !== LOCAL_REAL_RUN_CONFIRMATION)) {
    for (const line of USAGE) io.err(line);
    return EXIT.USAGE;
  }
  if (!LOCAL_RUN_CASE_IDS.includes(options.case)) {
    io.err(`unknown case: local-run accepts the bundled case only (${LOCAL_RUN_CASE_IDS.join(', ')}); no path, URL or repository is read`);
    return EXIT.USAGE;
  }
  // The Evidence destination: a new directory in an existing parent, not an existing path or a link (nothing is overwritten).
  return { out: assertOutputAvailable(options.out) };
}

function printLocalTrials(io: Io, local: LocalFourCellResult): void {
  io.err(`port: ${local.port}  real execution: ${local.realExecution}  status: ${local.status}`);
  // The port's notes (closed tokens, checked by the adapter: e.g. readback_mismatch, placement_failed, run_root_invalid,
  // run_root_removed) follow as notes=…; the reasons and their meaning are unchanged.
  for (const t of local.trials) io.err(`  ${t.trialId} ${t.cell} ${t.status} by=${t.executedBy}${t.reasons.length === 0 ? '' : ` ${t.reasons.join(',')}`}${t.portNotes.length === 0 ? '' : ` notes=${t.portNotes.join(',')}`}`);
}

// Where a local run is when an error escapes it (Stage 2A-A1): before the flow, once the flow was asked to run (a local
// trial may have started from then on), or after it returned. The port it was run over.
interface LocalRunTrace { phase: 'BEFORE_FLOW' | 'FLOW_STARTED' | 'FLOW_RETURNED'; readonly port: 'REAL_LOCAL' | 'LOCAL_PROCESS_FAKE_DEPS' }

// beforeWrite (Stage 2B final fix): asked after the trials and right before the Evidence Bundle is written; a rule it
// returns refuses the bundle (nothing written, nothing retried).
async function localRunFlow(out: string, io: Io, flow: () => Promise<LocalFlowResult>, trace: LocalRunTrace, beforeWrite: () => string | undefined = () => undefined): Promise<number> {
  trace.phase = 'FLOW_STARTED';
  const result = await flow();
  trace.phase = 'FLOW_RETURNED';
  if (!result.ok) {
    if (result.stage === 'local_real_port') {
      io.err(`REFUSED: ${result.errors.map((e) => e.code).join(', ')}`);
      io.err('nothing was read, placed, started or written; the real execution is NOT_RUN.');
      return EXIT.REJECTED;
    }
    io.err(`REJECTED at ${result.stage}: ${result.errors.map((e) => e.code).join(', ')}`);
    if (result.local !== undefined) printLocalTrials(io, result.local);
    io.err('no Evidence Bundle was written: a STOPPED, refused or partial run is never a bundle.');
    return EXIT.REJECTED;
  }
  // A process-port run that is not complete (a trial not started, start unknown) is shown and never written.
  if (result.local.port !== 'FAKE' && localExecutionSummary(result) === undefined) {
    io.err(`REJECTED at local_execution: run_not_complete_for_evidence`);
    printLocalTrials(io, result.local);
    io.err('no Evidence Bundle was written: a STOPPED, refused or partial run is never a bundle.');
    return EXIT.REJECTED;
  }
  const refusal = beforeWrite();
  if (refusal !== undefined) {
    io.err(`REJECTED at evidence: ${refusal}`);
    printLocalTrials(io, result.local);
    io.err('no Evidence Bundle was written; the trials that ran are not retried.');
    return EXIT.REJECTED;
  }
  const written = writeLocalSyntheticBundle(out, result);
  const reloaded = readBundle(written.directory);
  if (reloaded.outcome.report.digest !== result.outcome.report.digest) throw new BundleError('bundle_reload_mismatch');
  const m = reloaded.manifest;
  const le = (m.localExecution ?? {}) as Record<string, unknown>;
  io.out('PHANTOM REPRO local synthetic run');
  io.out(`  ${String(m.executionLabel)}`);
  io.out(`  port: ${String(le.port ?? result.local.port)}  real execution: ${String(le.realExecution ?? result.local.realExecution)}  provenanceAssurance: claim  engagement: absent`);
  const s = result.summary.trials;
  io.out(`trials: ${s.total} (observed ${s.observed}, observation failed ${s.observationFailed}, start unknown ${s.startUnknown}, not run ${s.notRun})`);
  io.out(`Verifier verdict: ${reloaded.outcome.overallVerdict} (Task A Verifier, unchanged)`);
  for (const axis of reloaded.outcome.axes) io.out(`  ${axis.axis} ${axis.verdict}${axis.reasonCode === undefined ? '' : ` ${axis.reasonCode}`}${axis.stage === undefined ? '' : ` at ${axis.stage}`}`);
  io.out('local comparison (not a Verifier verdict):');
  for (const c of result.summary.comparison.scenarios) io.out(`  ${c.scenarioId}: R0/P0 ${c.beforeR0P0}  R1/P1 ${c.afterR1P1}  change ${c.changeSameInBoth}`);
  io.out(`written to ${written.directory}`);
  io.out(`bundle digest (sha256 of manifest.json): sha256:${reloaded.manifestSha256}`);
  io.out('notices:');
  for (const n of Array.isArray(m.notices) ? m.notices : []) io.out(`  - ${String(n)}`);
  return verdictExit(reloaded.outcome.overallVerdict);
}

// Every error of an asynchronous local run ends here: a known error is REJECTED / OUTPUT_REFUSED, any other error is an
// INTERNAL_ERROR (never 0). Once the flow was asked to run over the real port, the process residue is reported UNKNOWN
// (never denied); nothing is retried or recovered. The diagnostic is the error's class and message (no stack, no data).
async function guardedLocalRun(io: Io, trace: LocalRunTrace, go: () => Promise<number> | number): Promise<number> {
  try {
    return await go();
  } catch (error) {
    if (trace.phase !== 'BEFORE_FLOW')
      io.err(trace.port === 'REAL_LOCAL'
        ? `process residue: UNKNOWN (the local run failed at ${trace.phase}; a local trial may have started). Check for remaining processes and run roots (phantom-local-synthetic-*) before anything else; nothing was retried.`
        : `process residue: NONE_REAL (port ${trace.port}: no real process; the run failed at ${trace.phase}).`);
    const known = knownError(error, io, true);
    if (known !== undefined) return known;
    const name = error instanceof Error ? error.name : typeof error;
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
    io.err(`INTERNAL ERROR at ${trace.phase}: ${name}: ${message}`);
    io.err('no verdict was produced; the local run did not complete.');
    return EXIT.INTERNAL_ERROR;
  }
}

// The general CLI's local-run: arguments and output checked, then refused (the real port has its own human entry).
function localRun(args: readonly string[], io: Io): Promise<number> {
  const trace: LocalRunTrace = { phase: 'BEFORE_FLOW', port: 'REAL_LOCAL' };
  return guardedLocalRun(io, trace, () => {
    const o = localRunOptions(args, io);
    if (typeof o === 'number') return o;
    io.err('REFUSED: local_real_entry_required');
    io.err(`the real local run has its own entry: node packages/synthetic-cli/src/local-real-run.ts --case candy-counter --out <new directory> --confirm ${LOCAL_REAL_RUN_CONFIRMATION}`);
    io.err('nothing was read, placed, started or written; the real execution is NOT_RUN.');
    return EXIT.REJECTED;
  });
}

// SHA-256 over the flow's inputs (the case package, the static policy and every generator source, with their paths).
function inputsDigest(s: CaseFlowSources): string {
  const h = createHash('sha256');
  h.update(`case:${s.caseId}\n`).update(s.casePackage).update('\npolicy\n').update(s.staticPolicy);
  for (const f of s.generatorSources) h.update(`\nsource:${f.path}\n`).update(f.bytes);
  return h.digest('hex');
}

// The local run over an issued port (Stage 2B prep): local-real-run.ts with the real port, the tests with a fake-dependency
// port. The issued port must be of the declared kind. The flow's inputs are hashed when loaded and again after the run.
export function localRunWithIssuer(args: readonly string[], io: Io, issue: () => LocalPortIssue, declared: 'REAL_LOCAL' | 'LOCAL_PROCESS_FAKE_DEPS', loadSources: () => CaseFlowSources = loadBundledCase): Promise<number> {
  const trace: LocalRunTrace = { phase: 'BEFORE_FLOW', port: declared };
  return guardedLocalRun(io, trace, async () => {
    const o = localRunOptions(args, io, declared === 'REAL_LOCAL');
    if (typeof o === 'number') return o;
    const checked = (): LocalPortIssue => {
      const r = issue();
      return r.ok && r.port.kind !== declared ? { ok: false, rules: ['issued_port_kind_mismatch'] } : r;
    };
    // Stage 2B final fix: the inputs are hashed when loaded and again after the trials, before any Evidence is written; a
    // change refuses the bundle. A run that ended without a bundle is still checked (and reported).
    let before: string | undefined;
    let compared = false;
    const load = (): CaseFlowSources => { const s = loadSources(); before = inputsDigest(s); return s; };
    const unchanged = (): boolean => {
      compared = true;
      const after = inputsDigest(loadSources());
      io.err(`inputs sha256 (case package, static policy, generator sources): before ${before} after ${after} unchanged ${before === after ? 'yes' : 'NO'}`);
      return before === after;
    };
    const code = await localRunFlow(o.out, io, () => runLocalFlowWithIssuedPort(checked, load), trace, () => (before === undefined || unchanged() ? undefined : 'inputs_changed_during_run'));
    if (before !== undefined && !compared && !unchanged()) return EXIT.REJECTED;
    return code;
  });
}

// WP-M1-L2 Stage 2A: the command-line entry. local-run asynchronously, every other command through main.
export async function mainAsync(argv: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== 'local-run') return main(argv, io);
  return localRun(rest, io);
}

// The synchronous commands: their known errors, anything else is thrown (unchanged).
function handleError(error: unknown, io: Io): number {
  const known = knownError(error, io, false);
  if (known === undefined) throw error;
  return known;
}

// caseFlowRead: local-run reads the bundled case package itself, so its read errors are known there (REJECTED).
function knownError(error: unknown, io: Io, caseFlowRead: boolean): number | undefined {
  if (caseFlowRead && error instanceof CaseFlowReadError) {
    io.err(`REJECTED at read: ${error.code}`);
    io.err('no verdict was produced.');
    return EXIT.REJECTED;
  }
  if (error instanceof OutputRefusedError) {
    io.err(`refused: ${error.message} (the output directory must not exist; nothing was overwritten)`);
    return EXIT.OUTPUT_REFUSED;
  }
  if (error instanceof BundleError || error instanceof AssemblyError || error instanceof CaseError || error instanceof VerificationError) {
    io.err(`REJECTED: ${error.message}`);
    const issues = 'issues' in error && Array.isArray(error.issues) ? (error.issues as string[]) : [];
    for (const issue of issues.slice(0, 20)) io.err(`  ${issue}`);
    io.err('no verdict was produced.');
    return EXIT.REJECTED;
  }
  return undefined;
}

// Every command but local-run (unchanged, synchronous). local-run is asynchronous: mainAsync (bin.ts) runs it.
export function main(argv: readonly string[], io: Io): number {
  const [command, ...rest] = argv;
  try {
    if (command === 'run') return run(rest, io);
    if (command === 'verify') return verify(rest, io);
    if (command === 'list' && rest.length === 0) return list(io);
    if (command === 'intake' || command === 'generate' || command === 'plan') return caseFlow(command, rest, io);
    if (command === 'local-run') {
      io.err('local-run is asynchronous: run it through the command-line entry (bin.ts).');
      return EXIT.USAGE;
    }
    if ((command === 'help' || command === '--help' || command === '-h') && rest.length === 0) {
      for (const line of HELP) io.out(line);
      return EXIT.COMPLETED;
    }
    for (const line of USAGE) io.err(line);
    return EXIT.USAGE;
  } catch (error) {
    return handleError(error, io);
  }
}
