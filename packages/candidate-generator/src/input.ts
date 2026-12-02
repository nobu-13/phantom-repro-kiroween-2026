// Generation input contract (request v1) and spec preparation.
//   1. Strict parse of the request (unknown fields rejected, every field typed).
//   2. Task A validation of projectRequest, reproContract and changeSet (verifier-core public API, read only).
//   3. Cross-checks against the loaded reference fixture: snapshot digest, allowed input, dependency pins, ChangeSet
//      sides, scenario inputs and observable bindings.
//   4. Static confirmation of every interactionSpec item in the reference text, recorded as reference reads
//      (file, SHA-256, line range, purpose). Only names and line numbers leave this stage: the generator receives a
//      GenerationSpec that contains no reference source text.
import { validateChangeSet, validateProjectRequest, validateReproContract } from '../../verifier-core/src/index.ts';
import { canonicalDigest, sha256Hex } from './canonical-json.ts';
import { GeneratorError } from './errors.ts';
import { KEYWORDS, tokenize, type Token } from './lexer.ts';
import { scenarioInputDigest, type LoadedReference, type ReferencePackage } from './reference.ts';
import { DIGEST, EXPORT_NAME, ID, PACKAGE_NAME, PINNED_VERSION, Reader, decodeUtf8, isRecord, parseJsonObject, pointer, type JsonRecord } from './schema.ts';
import type { StaticPolicy } from './static-policy.ts';

export const REQUEST_FORMAT = 'phantom-repro/candidate-generation-request/v1';
export const CASE_SHAPE_FEED_SEQUENCE = 'dependency-feed-sequence/v1';
export const PROBES = ['feed_threw', 'total_after_feed', 'status_label'] as const;
// The only engagement method the B2 Runner accepts (HD-B2P-02, runner-controller method-consistency.ts). A contract that
// names another method would be refused by the Runner's Admission before any VM exists, so it is refused here too.
export const SUPPORTED_ENGAGEMENT_METHODS = Object.freeze(['node-external-file-access-trace/v1'] as const);
// H-11: the generated Candidate writes one stdout-json/v1 document; contract observables must be read with it.
export const SUPPORTED_EXTRACTORS = Object.freeze(['stdout-json/v1'] as const);
export type Probe = (typeof PROBES)[number];

const SCENARIO_FILE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENTRYPOINT = /^src\/[a-z0-9][a-z0-9-]{0,63}\.mjs$/;

export interface ObservableBinding {
  readonly observableId: string;
  readonly probe: Probe;
  readonly labels?: { readonly completed: string; readonly threw: string };
}

export interface GenerationRequest {
  readonly requestId: string;
  readonly generator: { readonly generatorId: string; readonly generatorVersion: string; readonly caseShape: string };
  readonly reference: { readonly referenceId: string; readonly referenceSnapshotDigest: string };
  readonly projectRequest: JsonRecord;
  readonly reproContract: JsonRecord;
  readonly changeSet: JsonRecord;
  readonly scenarioInputs: readonly { readonly scenarioId: string; readonly items: readonly unknown[] }[];
  readonly interactionSpec: { readonly targetDependency: string; readonly factoryExport: string; readonly feedMethod: string; readonly totalMethod: string };
  readonly observableBindings: readonly ObservableBinding[];
  readonly candidateLayout: { readonly candidateId: string; readonly packageName: string; readonly entrypoint: string };
}

// Everything the generator may see. No reference bytes.
export interface GenerationSpec {
  readonly specFormat: 'phantom-repro/generation-spec/v1';
  readonly requestId: string;
  readonly caseShape: string;
  readonly candidate: { readonly candidateId: string; readonly packageName: string; readonly entrypoint: string };
  readonly contract: { readonly contractId: string; readonly contractVersion: string; readonly scenarioIds: readonly string[] };
  readonly dependency: { readonly name: string; readonly version: string; readonly artifactDigest: string; readonly afterVersion: string; readonly afterArtifactDigest: string };
  readonly interaction: { readonly factoryExport: string; readonly feedMethod: string; readonly totalMethod: string };
  readonly observables: readonly ObservableBinding[];
  readonly scenarioInputs: readonly { readonly scenarioId: string; readonly items: readonly unknown[] }[];
}

export interface ReferenceRead {
  readonly path: string; // path inside the reference directory
  readonly sha256: string;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly purpose: string;
  readonly specItem: string;
}

export interface PreparedGeneration {
  readonly request: GenerationRequest;
  readonly requestDigest: string;
  readonly reproContractDigest: string;
  readonly projectRequestDigest: string;
  readonly changeSetDigest: string;
  readonly reference: LoadedReference;
  readonly policy: StaticPolicy;
  readonly spec: GenerationSpec;
  readonly specDigest: string;
  readonly referenceReads: readonly ReferenceRead[];
}

// Digest of request data. canonical JSON refuses values outside its domain (for example fractional numbers): an input error.
function inputDigest(value: unknown, at: string): string {
  try {
    return canonicalDigest(value);
  } catch {
    throw new GeneratorError('input_schema_invalid', at);
  }
}

function jsonDomain(r: Reader, value: unknown, at: string, depth = 0): void {
  if (depth > 16) r.fail(at);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
  if (typeof value === 'number') { if (!Number.isSafeInteger(value)) r.fail(at); return; }
  if (Array.isArray(value)) { if (value.length > 256) r.fail(at); value.forEach((v, i) => jsonDomain(r, v, pointer(at, i), depth + 1)); return; }
  if (isRecord(value)) { if (Object.keys(value).length > 64) r.fail(at); for (const [k, v] of Object.entries(value)) jsonDomain(r, v, pointer(at, k), depth + 1); return; }
  r.fail(at);
}

const identifierName = (r: Reader, value: unknown, at: string, policy: StaticPolicy): string => {
  const name = r.string(value, at, EXPORT_NAME, 64);
  if (KEYWORDS.has(name) || policy.forbiddenIdentifiers.has(name) || name === 'process' || name === 'import') r.fail(at);
  return name;
};

export function parseGenerationRequest(text: string, policy: StaticPolicy): GenerationRequest {
  const r = new Reader('input_schema_invalid');
  const root = parseJsonObject(text, 'input_not_json', '');
  if (root.requestFormat !== REQUEST_FORMAT) throw new GeneratorError('unsupported_request_format', '/requestFormat');
  r.record(root, '', ['requestFormat', 'synthetic', 'notice', 'requestId', 'generator', 'reference', 'projectRequest', 'reproContract',
    'changeSet', 'scenarioInputs', 'interactionSpec', 'observableBindings', 'candidateLayout']);
  r.literal(root.synthetic, '/synthetic', true);
  r.stringList(root.notice, '/notice', 1, 16);
  const gen = r.record(root.generator, '/generator', ['generatorId', 'generatorVersion', 'caseShape']);
  const ref = r.record(root.reference, '/reference', ['referenceId', 'referenceSnapshotDigest']);
  const project = isRecord(root.projectRequest) ? root.projectRequest : r.fail('/projectRequest');
  const contract = isRecord(root.reproContract) ? root.reproContract : r.fail('/reproContract');
  const changeSet = isRecord(root.changeSet) ? root.changeSet : r.fail('/changeSet');
  const scenarioInputs = r.array(root.scenarioInputs, '/scenarioInputs', 1, 16).map((s, i) => {
    const at = pointer('/scenarioInputs', i);
    const rec = r.record(s, at, ['scenarioId', 'items']);
    const items = r.array(rec.items, pointer(at, 'items'), 0, 256);
    jsonDomain(r, items, pointer(at, 'items'));
    return Object.freeze({ scenarioId: r.string(rec.scenarioId, pointer(at, 'scenarioId'), SCENARIO_FILE_ID), items: Object.freeze([...items]) });
  });
  const spec = r.record(root.interactionSpec, '/interactionSpec', ['targetDependency', 'factoryExport', 'feedMethod', 'totalMethod']);
  const bindings = r.array(root.observableBindings, '/observableBindings', 1, 16).map((b, i) => {
    const at = pointer('/observableBindings', i);
    const rec = r.record(b, at, ['observableId', 'probe'], ['labels']);
    const probe = PROBES.find((p) => p === rec.probe);
    if (probe === undefined) throw new GeneratorError('unsupported_probe', pointer(at, 'probe'));
    const observableId = r.string(rec.observableId, pointer(at, 'observableId'), ID);
    if ((probe === 'status_label') !== Object.hasOwn(rec, 'labels')) r.fail(pointer(at, 'labels'));
    if (probe !== 'status_label') return Object.freeze({ observableId, probe });
    const labels = r.record(rec.labels, pointer(at, 'labels'), ['completed', 'threw']);
    const completed = r.string(labels.completed, pointer(pointer(at, 'labels'), 'completed'), /^[A-Za-z0-9_-]{1,32}$/);
    const threw = r.string(labels.threw, pointer(pointer(at, 'labels'), 'threw'), /^[A-Za-z0-9_-]{1,32}$/);
    if (completed === threw) r.fail(pointer(at, 'labels'));
    return Object.freeze({ observableId, probe, labels: Object.freeze({ completed, threw }) });
  });
  const layout = r.record(root.candidateLayout, '/candidateLayout', ['candidateId', 'packageName', 'entrypoint']);
  const interactionSpec = Object.freeze({
    targetDependency: r.string(spec.targetDependency, '/interactionSpec/targetDependency', PACKAGE_NAME),
    factoryExport: identifierName(r, spec.factoryExport, '/interactionSpec/factoryExport', policy),
    feedMethod: identifierName(r, spec.feedMethod, '/interactionSpec/feedMethod', policy),
    totalMethod: identifierName(r, spec.totalMethod, '/interactionSpec/totalMethod', policy),
  });
  if (new Set([interactionSpec.factoryExport, interactionSpec.feedMethod, interactionSpec.totalMethod]).size !== 3) r.fail('/interactionSpec');
  return Object.freeze({
    requestId: r.string(root.requestId, '/requestId', ID),
    generator: Object.freeze({
      generatorId: r.string(gen.generatorId, '/generator/generatorId', ID),
      generatorVersion: r.string(gen.generatorVersion, '/generator/generatorVersion', PINNED_VERSION),
      caseShape: r.string(gen.caseShape, '/generator/caseShape', /^[a-z0-9-]{1,64}\/v[0-9]+$/),
    }),
    reference: Object.freeze({
      referenceId: r.string(ref.referenceId, '/reference/referenceId', ID),
      referenceSnapshotDigest: r.string(ref.referenceSnapshotDigest, '/reference/referenceSnapshotDigest', DIGEST),
    }),
    projectRequest: project,
    reproContract: contract,
    changeSet,
    scenarioInputs: Object.freeze(scenarioInputs),
    interactionSpec,
    observableBindings: Object.freeze(bindings),
    candidateLayout: Object.freeze({
      candidateId: r.string(layout.candidateId, '/candidateLayout/candidateId', ID),
      packageName: r.string(layout.packageName, '/candidateLayout/packageName', PACKAGE_NAME),
      entrypoint: r.string(layout.entrypoint, '/candidateLayout/entrypoint', ENTRYPOINT),
    }),
  });
}

// --- static confirmation in the reference text -----------------------------------------------------------------

function tokensOf(reference: LoadedReference, path: string): { tokens: Token[]; sha256: string } {
  const file = reference.files.find((f) => f.path === path);
  if (file === undefined) throw new GeneratorError('reference_invalid', path);
  return { tokens: tokenize(decodeUtf8(file.bytes, 'reference_invalid', path), path), sha256: sha256Hex(file.bytes) };
}

function find(tokens: readonly Token[], pattern: readonly (string | ((t: Token, i: number) => boolean))[]): { start: number; end: number } | undefined {
  outer: for (let i = 0; i + pattern.length <= tokens.length; i++) {
    for (let k = 0; k < pattern.length; k++) {
      const p = pattern[k]!;
      const t = tokens[i + k]!;
      if (typeof p === 'string' ? t.value !== p || t.kind === 'str' : !p(t, i + k)) continue outer;
    }
    return { start: tokens[i]!.line, end: tokens[i + pattern.length - 1]!.line };
  }
  return undefined;
}

function confirm(reference: LoadedReference, path: string, pattern: Parameters<typeof find>[1], purpose: string, specItem: string): ReferenceRead {
  const { tokens, sha256 } = tokensOf(reference, path);
  const hit = find(tokens, pattern);
  if (hit === undefined) throw new GeneratorError('spec_not_found_in_reference', `${path}#${specItem}`);
  return Object.freeze({ path, sha256, lineStart: hit.start, lineEnd: hit.end, purpose, specItem });
}

function confirmImport(reference: LoadedReference, path: string, name: string, dependency: string): ReferenceRead {
  const { tokens, sha256 } = tokensOf(reference, path);
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.value !== 'import' || tokens[i]!.kind !== 'id' || tokens[i + 1]?.value !== '{') continue;
    let k = i + 2;
    let named = false;
    while (k < tokens.length && tokens[k]!.value !== '}') { if (tokens[k]!.kind === 'id' && tokens[k]!.value === name) named = true; k++; }
    if (named && tokens[k + 1]?.value === 'from' && tokens[k + 2]?.kind === 'str' && tokens[k + 2]!.value === dependency)
      return Object.freeze({ path, sha256, lineStart: tokens[i]!.line, lineEnd: tokens[k + 2]!.line, purpose: 'consumer imports the factory from the target dependency', specItem: 'interaction.factoryExport' });
  }
  throw new GeneratorError('spec_not_found_in_reference', `${path}#interaction.factoryExport`);
}

const notAfterDot = (tokens: readonly Token[]) => (t: Token, i: number) => t.kind === 'id' && tokens[i - 1]?.value !== '.';

function confirmSpec(reference: LoadedReference, request: GenerationRequest): ReferenceRead[] {
  const { factoryExport, feedMethod, totalMethod, targetDependency } = request.interactionSpec;
  const reads: ReferenceRead[] = [];
  for (const pkg of reference.definition.packages) {
    if (!pkg.exports.includes(factoryExport)) throw new GeneratorError('spec_not_found_in_reference', `${pkg.directory}#exports`);
    const entry = `${pkg.directory}/${pkg.entry}`;
    reads.push(confirm(reference, entry, ['export', 'function', factoryExport, '('], `${pkg.name}@${pkg.version} exports the factory`, 'interaction.factoryExport'));
    const tokens = tokensOf(reference, entry).tokens;
    const def = (name: string) => [(t: Token, i: number) => t.value === name && notAfterDot(tokens)(t, i), '('] as const;
    reads.push(confirm(reference, entry, def(feedMethod), `${pkg.name}@${pkg.version} defines the feed method`, 'interaction.feedMethod'));
    reads.push(confirm(reference, entry, def(totalMethod), `${pkg.name}@${pkg.version} defines the total method`, 'interaction.totalMethod'));
  }
  const consumerEntry = `${reference.definition.consumer.directory}/${reference.definition.consumer.entry}`;
  reads.push(confirmImport(reference, consumerEntry, factoryExport, targetDependency));
  reads.push(confirm(reference, consumerEntry, ['.', feedMethod, '('], 'consumer calls the feed method per item', 'interaction.feedMethod'));
  reads.push(confirm(reference, consumerEntry, ['.', totalMethod, '('], 'consumer reads the total after feeding', 'interaction.totalMethod'));
  return reads;
}

// --- cross-checks --------------------------------------------------------------------------------------------------

function taskA(result: { ok: boolean }, code: 'project_request_invalid' | 'contract_invalid' | 'change_set_invalid', at: string): void {
  if (!result.ok) throw new GeneratorError(code, at);
}

function samePin(pin: unknown, pkg: ReferencePackage): boolean {
  return isRecord(pin) && pin.name === pkg.name && pin.version === pkg.version && pin.artifactDigest === pkg.artifactDigest && Object.keys(pin).length === 3;
}

export interface ContractObservable { observableId: string; domain: JsonRecord; correspondence: JsonRecord; delta: JsonRecord }

function classesOf(rec: JsonRecord): string[][] {
  return Array.isArray(rec.classes) ? rec.classes.map((c) => (isRecord(c) && Array.isArray(c.members) ? c.members.map(String) : [])) : [];
}

export function checkBinding(binding: ObservableBinding, observable: ContractObservable, at: string): void {
  const kind = observable.domain.kind;
  if (binding.probe === 'feed_threw' && kind !== 'boolean') throw new GeneratorError('unsupported_probe', at);
  if (binding.probe === 'total_after_feed' && kind !== 'safe_integer') throw new GeneratorError('unsupported_probe', at);
  if (binding.probe === 'status_label') {
    if (kind !== 'string' || observable.correspondence.relation !== 'ENUM_EQUIVALENCE') throw new GeneratorError('unsupported_probe', at);
    const { completed, threw } = binding.labels!;
    for (const classes of [classesOf(observable.correspondence), ...(observable.delta.policy === 'EQUIVALENCE_CLASS_CHANGE' ? [classesOf(observable.delta)] : [])]) {
      const a = classes.findIndex((m) => m.includes(completed));
      const b = classes.findIndex((m) => m.includes(threw));
      if (a < 0 || b < 0 || a === b) throw new GeneratorError('unsupported_probe', `${at}/labels`);
    }
  }
}

export function prepareGeneration(requestBytes: Uint8Array, reference: LoadedReference, policy: StaticPolicy): PreparedGeneration {
  const request = parseGenerationRequest(decodeUtf8(requestBytes, 'input_not_json', ''), policy);
  taskA(validateProjectRequest(request.projectRequest), 'project_request_invalid', '/projectRequest');
  taskA(validateReproContract(request.reproContract), 'contract_invalid', '/reproContract');
  taskA(validateChangeSet(request.changeSet), 'change_set_invalid', '/changeSet');
  const engagements = request.reproContract.engagementObservations as readonly JsonRecord[];
  (request.reproContract.observables as readonly JsonRecord[]).forEach((o, i) => {
    if (!(SUPPORTED_EXTRACTORS as readonly unknown[]).includes(o.extractorId)) throw new GeneratorError('unsupported_extractor', pointer(pointer('/reproContract/observables', i), 'extractorId'));
  });
  engagements.forEach((e, i) => {
    if (!(SUPPORTED_ENGAGEMENT_METHODS as readonly unknown[]).includes(e.methodId)) throw new GeneratorError('unsupported_engagement_method', pointer(pointer('/reproContract/engagementObservations', i), 'methodId'));
  });
  const def = reference.definition;
  if (request.reference.referenceId !== def.referenceId || request.reference.referenceSnapshotDigest !== reference.snapshotDigest)
    throw new GeneratorError('reference_mismatch', '/reference');
  const project = request.projectRequest;
  if (project.inputSnapshotDigest !== reference.snapshotDigest) throw new GeneratorError('input_snapshot_mismatch', '/projectRequest/inputSnapshotDigest');
  if (!Array.isArray(project.allowedInputRefs) || !project.allowedInputRefs.includes(def.inputRef))
    throw new GeneratorError('input_not_allowed', '/projectRequest/allowedInputRefs');
  const contract = request.reproContract;
  const [before, after] = def.packages as readonly [ReferencePackage, ReferencePackage];
  if (request.interactionSpec.targetDependency !== before.name) throw new GeneratorError('dependency_pin_mismatch', '/interactionSpec/targetDependency');
  const pins = contract.targetDependencies;
  if (!Array.isArray(pins) || pins.length !== 1 || !samePin(pins[0], before)) throw new GeneratorError('dependency_pin_mismatch', '/reproContract/targetDependencies');
  const cs = request.changeSet;
  if (!isRecord(cs.targetDependency) || cs.targetDependency.name !== before.name || cs.beforeVersion !== before.version ||
    cs.beforeArtifactDigest !== before.artifactDigest || cs.afterVersion !== after.version || cs.afterArtifactDigest !== after.artifactDigest)
    throw new GeneratorError('change_set_reference_mismatch', '/changeSet');
  // Scenario inputs: the contract scenarios, in contract order, each bound to the reference bug scenario by digest.
  const contractScenarios = (contract.scenarios as readonly JsonRecord[]).map((s) => String(s.scenarioId));
  const inputIds = request.scenarioInputs.map((s) => s.scenarioId);
  if (JSON.stringify(contractScenarios) !== JSON.stringify(inputIds)) throw new GeneratorError('scenario_input_mismatch', '/scenarioInputs');
  request.scenarioInputs.forEach((input, i) => {
    const scenario = def.scenarios.find((s) => s.scenarioId === input.scenarioId);
    if (scenario === undefined || scenario.inputDigest !== scenarioInputDigest(input.items) || scenario.itemCount !== input.items.length)
      throw new GeneratorError('scenario_input_mismatch', pointer('/scenarioInputs', i));
  });
  // Observable bindings: exactly the contract observables, in contract order.
  const observables = contract.observables as readonly ContractObservable[];
  if (JSON.stringify(observables.map((o) => o.observableId)) !== JSON.stringify(request.observableBindings.map((b) => b.observableId)))
    throw new GeneratorError('observable_binding_mismatch', '/observableBindings');
  request.observableBindings.forEach((b, i) => checkBinding(b, observables[i]!, pointer('/observableBindings', i)));
  const referenceReads = confirmSpec(reference, request);
  const spec: GenerationSpec = Object.freeze({
    specFormat: 'phantom-repro/generation-spec/v1',
    requestId: request.requestId,
    caseShape: request.generator.caseShape,
    candidate: request.candidateLayout,
    contract: Object.freeze({ contractId: String(contract.contractId), contractVersion: String(contract.contractVersion), scenarioIds: Object.freeze(contractScenarios) }),
    dependency: Object.freeze({ name: before.name, version: before.version, artifactDigest: before.artifactDigest, afterVersion: after.version, afterArtifactDigest: after.artifactDigest }),
    interaction: Object.freeze({ factoryExport: request.interactionSpec.factoryExport, feedMethod: request.interactionSpec.feedMethod, totalMethod: request.interactionSpec.totalMethod }),
    observables: request.observableBindings,
    scenarioInputs: request.scenarioInputs,
  });
  return Object.freeze({
    request,
    requestDigest: inputDigest(JSON.parse(decodeUtf8(requestBytes, 'input_not_json', '')), ''),
    reproContractDigest: String(contract.digest),
    projectRequestDigest: String(project.digest),
    changeSetDigest: String(cs.digest),
    reference,
    policy,
    spec,
    specDigest: canonicalDigest(spec),
    referenceReads: Object.freeze(referenceReads),
  });
}

// --- HD-0025: the case shape dependency-pure-function/v1 ---------------------------------------------------------
// A separate shape with its own binding and spec types; the feed-sequence types above are unchanged (its probes and
// the feed template never see this shape).
export const CASE_SHAPE_PURE_FUNCTION = 'dependency-pure-function/v1';
export const PURE_FUNCTION_PROBES = Object.freeze(['return_string'] as const);
// One scenario item {"input": <string>}: a well-formed UTF-16 string of at most this many code units.
export const PURE_FUNCTION_LIMITS = Object.freeze({ maxInputLength: 4096, inputKey: 'input' as const });

export interface PureFunctionBinding {
  readonly observableId: string;
  readonly probe: (typeof PURE_FUNCTION_PROBES)[number];
}

// Everything the pure-function template may see. No reference bytes.
export interface PureFunctionGenerationSpec {
  readonly specFormat: 'phantom-repro/generation-spec/pure-function/v1';
  readonly requestId: string;
  readonly caseShape: typeof CASE_SHAPE_PURE_FUNCTION;
  readonly candidate: { readonly candidateId: string; readonly packageName: string; readonly entrypoint: string };
  readonly contract: { readonly contractId: string; readonly contractVersion: string; readonly scenarioIds: readonly string[] };
  readonly dependency: { readonly name: string; readonly version: string; readonly artifactDigest: string; readonly afterVersion: string; readonly afterArtifactDigest: string };
  readonly interaction: { readonly importForm: 'default'; readonly inputKey: typeof PURE_FUNCTION_LIMITS.inputKey };
  readonly observables: readonly PureFunctionBinding[];
  readonly scenarioInputs: readonly { readonly scenarioId: string; readonly items: readonly unknown[] }[];
}

// return_string reports the call's string result: the observable must be a string compared EXACT.
export function checkPureFunctionBinding(binding: PureFunctionBinding, observable: ContractObservable, at: string): void {
  if (binding.probe !== 'return_string' || observable.domain.kind !== 'string' || observable.correspondence.relation !== 'EXACT') throw new GeneratorError('unsupported_probe', at);
}
