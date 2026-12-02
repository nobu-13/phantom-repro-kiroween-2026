// Failure vocabulary of the Stage 1 Candidate Generator. Every failure has a closed code, a location (a JSON pointer
// or a file path inside the input or the artifact) and an actionable hint. Input values are never echoed: inputs may
// hold text the caller did not mean to print.

export const FAILURE_HINTS = Object.freeze({
  // Request and input contract.
  input_not_json: 'The generation request must be UTF-8 JSON text. Fix the syntax and retry.',
  input_schema_invalid: 'A request field is missing, has the wrong type or is not part of the v1 request contract. Compare the field at the location with docs in packages/candidate-generator/README.md §3.',
  unsupported_request_format: 'Only requestFormat "phantom-repro/candidate-generation-request/v1" is supported.',
  unsupported_generator: 'The request names a generator id, version or kind this package does not provide.',
  unsupported_case_shape: 'The deterministic generator supports only caseShape "dependency-feed-sequence/v1".',
  unsupported_engagement_method: 'Every contract engagement observation must name the approved Runner method node-external-file-access-trace/v1 (HD-B2P-02).',
  unsupported_extractor: 'Every contract observable must use extractor stdout-json/v1: the generated Candidate reports its observations as one stdout-json/v1 document (H-11).',
  unsupported_probe: 'An observable binding uses a probe that does not fit the observable type or domain in the contract.',
  project_request_invalid: 'projectRequest fails the Task A validateProjectRequest check. Fix it with the Task A rules.',
  contract_invalid: 'reproContract fails the Task A validateReproContract check. Fix it with the Task A rules.',
  change_set_invalid: 'changeSet fails the Task A validateChangeSet check. Fix it with the Task A rules.',
  reference_mismatch: 'The request names a reference id or snapshot digest that differs from the loaded reference fixture.',
  input_snapshot_mismatch: 'projectRequest.inputSnapshotDigest must equal the reference snapshot digest the generator reads.',
  input_not_allowed: 'projectRequest.allowedInputRefs does not include the reference inputRef. The generator reads only allowed inputs.',
  dependency_pin_mismatch: 'A contract target dependency pin (name, version, artifactDigest) does not match the reference package files.',
  change_set_reference_mismatch: 'The ChangeSet before/after versions or digests do not match the reference packages.',
  scenario_input_mismatch: 'scenarioInputs must cover exactly the contract scenarios, and each input digest must equal the reference bug scenario digest.',
  observable_binding_mismatch: 'observableBindings must bind every contract observable exactly once and nothing else.',
  spec_not_found_in_reference: 'An interactionSpec item could not be confirmed by static reading of the reference. Correct the spec or the reference.',
  // Reference fixture and file trees.
  reference_invalid: 'reference.json is missing, not JSON or not the v1 reference format.',
  reference_inventory_mismatch: 'The reference directory holds files that reference.json does not list, or lacks listed files.',
  reference_digest_mismatch: 'A reference file does not match the SHA-256 recorded in reference.json.',
  input_root_refused: 'Inputs are read only from packages/candidate-generator/fixtures or from a test temporary directory.',
  unsafe_path: 'A path is absolute, contains "..", a backslash, a control character or an empty segment.',
  symlink_rejected: 'Symbolic links are not followed. Replace the link with a regular file.',
  unsupported_entry_type: 'Only regular files and directories are accepted.',
  sensitive_path_in_input: 'A path names a sensitive or protected location (credentials, keys, VCS metadata or private evidence). Remove it from the input.',
  file_too_large: 'A file exceeds the size limit of the static policy.',
  tree_too_large: 'The tree exceeds the file-count or total-size limit of the static policy.',
  static_policy_mismatch: 'The static policy file differs from the pinned SHA-256. The policy is fixed code-reviewed data; do not edit it in place.',
  // Output.
  output_location_refused: 'Output goes only to an existing, empty, non-symlink directory inside the OS temporary directory.',
  materialization_failed: 'Writing the artifact failed. Nothing is reused; delete the directory and retry with a new one.',
  // Artifact integrity.
  manifest_invalid: 'The artifact manifest is missing, not JSON or not the v1 manifest format.',
  manifest_mismatch: 'The recorded manifest digest, Candidate digest or identity file disagrees with the recomputed value.',
  file_set_mismatch: 'The artifact files differ from the manifest file list (extra, missing or renamed files).',
  digest_mismatch: 'A file does not match the SHA-256 or size recorded in the manifest.',
  candidate_contract_invalid: 'The Task A Candidate fails validateCandidate or disagrees with the manifest.',
  provenance_mismatch: 'The manifest provenance does not match the request, reference, policy or generator identity it is checked against.',
  // Static validation of Candidate files.
  unsupported_file_type: 'Candidate files must use an extension allowed by the static policy.',
  unsupported_syntax: 'The static reader rejects syntax it cannot analyse safely (regular expression literals, template substitutions, escapes outside strings, non-ASCII code).',
  forbidden_import: 'An import names a module outside the allowed built-ins, a URL or an absolute path.',
  undeclared_dependency: 'An import names a package that is not declared in package.json and the dependency inventory.',
  unused_declared_dependency: 'A declared dependency is never imported. The inventory must list exactly the imported packages.',
  unresolved_relative_import: 'A relative import or path literal does not resolve to a file of the Candidate.',
  forbidden_construct: 'The file uses a construct the static policy forbids (dynamic code loading, process control, environment access or a forbidden global).',
  absolute_or_escaping_path: 'A path literal is absolute or escapes the Candidate root.',
  protected_path_reference: 'A literal names a protected or sensitive location.',
  reference_path_reference: 'A literal names the reference fixture. A Candidate may not depend on the reference.',
  dependency_manifest_invalid: 'package.json must hold only the allowed keys, no scripts, and dependencies equal to the pinned inventory.',
  // Independence.
  reference_file_copy: 'A Candidate file is byte-identical to a reference file.',
  reference_token_copy: 'A Candidate file shares a run of literal tokens with the reference at or above the policy window.',
  reference_structure_copy: 'A Candidate code file shares a run of normalized tokens (identifiers renamed) with reference code at or above the policy window.',
  contract_fixture_mismatch: 'A contract_fixture file differs from the canonical serialization of the request data it is bound to.',
  origin_not_allowed: 'Every Candidate file must have origin "generated" or "contract_fixture".',
  generation_not_reproducible: 'Regenerating from the same validated input did not give a byte-identical manifest.',
  unsupported_generator_kind: 'Stage 1 admits only deterministic generators: reproducibility cannot be established otherwise.',
  // Phantom Engine (HD-0023 T2): case input, relation extraction, P0 / P1 and their verification.
  engine_input_invalid: 'The engine input is not a case intake: a field is missing, has the wrong type or is outside its limits.',
  engine_policy_not_loaded: 'The static policy must be the pinned policy loaded by loadStaticPolicy (not a hand-made object).',
  engine_code_digest_invalid: 'The engine code digest must be a sha256 digest computed from the generator source.',
  engine_profile_unsupported: 'The engine supports only the profile node-local-process/v1.',
  engine_runtime_unsupported: 'The reference application and both dependency sides must be ES modules ("type": "module") with a .js / .mjs entry.',
  dependency_source_identity_unsupported: 'The Runner TargetArtifactManifest has only the synthetic_fixture source identity; a dependency of a public case cannot be identified yet.',
  case_dependency_digest_mismatch: 'A dependency side does not match its TargetArtifactManifest digest in the ChangeSet or the contract pin (its bytes changed).',
  case_reference_snapshot_mismatch: 'The reference application files do not match the declared reference application snapshot digest.',
  case_scenario_mismatch: 'A scenario file is not the canonical form of its items, or its digests do not match, or the scenarios differ from the contract.',
  case_contract_mismatch: 'The contract pin, ChangeSet sides or observables do not match the case dependencies.',
  engine_change_set_unsupported: 'Only a version change of the one target dependency (applicationScope node_modules/<name>, no patch) can be applied to P0.',
  relation_source_unreadable: 'A reference application file cannot be read by the static tokenizer (syntax it does not analyse); its relation cannot be extracted.',
  relation_import_unsupported: 'The target dependency must be imported once, by one module, with one named import and no alias, default or namespace import.',
  relation_dynamic_load_unsupported: 'The reference application loads modules at run time; its relation to the target dependency cannot be extracted statically.',
  relation_driver_not_found: 'No single exported function with one parameter creates the target dependency object.',
  relation_shape_unsupported: 'The driver is not exactly the dependency-feed-sequence/v1 shape (factory call, try { for-of feed loop; return } catch { return }). Other logic is not converted.',
  relation_result_unsupported: 'A result field is neither a threw flag (false / true), the total read (same method both times) nor a status label (two different strings).',
  relation_entry_unsupported: 'The run entry does not read the scenario file with JSON.parse, call the driver once and print one stdout JSON document.',
  relation_observable_unmapped: 'The run entry does not map every contract observable exactly once to a driver result field of a fitting probe.',
  relation_not_in_dependency: 'The before side of the target dependency does not export the factory or define the feed / total methods.',
  change_breaks_relation: 'The after side of the target dependency no longer exports the factory or defines the feed / total methods; P1 cannot be derived.',
  p1_derivation_invalid: 'P1 is not exactly P0 with the ChangeSet applied (only the target dependency version in package.json may change).',
  engine_candidate_invalid: 'A generated Candidate failed its integrity, static or reference-independence checks; nothing is returned.',
  engine_candidate_not_reproducible: 'Regenerating P0 / P1 from the same case, policy and code digest gave different digests.',
  // HD-0025: the dependency-pure-function/v1 shape, Case Package v3 dependency sides and their limited entry rule.
  pure_function_scenario_unsupported: 'A dependency-pure-function/v1 scenario must hold exactly one item {"input": <string>} with a well-formed string of at most 4096 code units.',
  dependency_attachment_invalid: 'A v3 dependency side lists a file in the wrong class: runtime files are package.json and .js / .mjs files; attachments are only licence, readme and .d.ts files at the package root.',
  dependency_exports_unsupported: 'A v3 dependency side "exports" must be a string, {".": string} or a flat object of types / import / default naming a runtime .js / .mjs file (import and default must agree; types must be a .d.ts attachment).',
} as const);

export type FailureCode = keyof typeof FAILURE_HINTS;

export interface Failure {
  readonly code: FailureCode;
  readonly location: string;
  readonly hint: string;
}

export function failure(code: FailureCode, location: string): Failure {
  return Object.freeze({ code, location, hint: FAILURE_HINTS[code] });
}

// Thrown inside a stage and converted to a Failure at the stage boundary. Never carries input values.
export class GeneratorError extends Error {
  readonly failure: Failure;
  constructor(code: FailureCode, location: string) {
    super(`${code} at ${location}`);
    this.name = 'GeneratorError';
    this.failure = failure(code, location);
  }
}

export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failures: readonly Failure[] };

export function ok<T>(value: T): Outcome<T> {
  return Object.freeze({ ok: true as const, value });
}

export function failed<T>(failures: readonly Failure[]): Outcome<T> {
  return Object.freeze({ ok: false as const, failures: Object.freeze([...failures]) });
}

// Runs a stage; a GeneratorError becomes a failed Outcome. Any other error is a programming error and propagates.
export function guard<T>(fn: () => T): Outcome<T> {
  try {
    return ok(fn());
  } catch (error) {
    if (error instanceof GeneratorError) return failed([error.failure]);
    throw error;
  }
}
