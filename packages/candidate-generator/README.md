# Candidate Generator (Stage 1, code only)

> **SYNTHETIC | NOT REAL_OS VERIFIED | NEVER EXECUTED.** This package builds a Candidate (a phantom) as data from a
> hand-written synthetic reference. It does not run the Candidate, the reference or anything else. Admission is a data
> decision and never a permission to execute.

Authorization: `prep-policy.json` phase `core-generator-code-only`, scope `CORE_GENERATOR_CODE_ONLY` (Human Decision
`CORE_GENERATOR_CODE_ONLY_CONDITIONALLY_AUTHORIZED`, 2026-11-09, basis `9203039`). The package has no `package.json` and
no dependency of its own. It uses the Task A Verifier public API (`packages/verifier-core/src/index.ts`) read-only.

## 1. What it does

```
request.json + reference fixture + pinned static policy
  -> prepare      strict request contract, Task A validation, cross-checks, spec + reference reads
  -> generate     CandidateGenerator.generate(spec) -> GeneratedSourceSet -> artifact (manifest, Task A Candidate)
  -> write/read   test temporary directory only
  -> admit        ADMITTED / REJECTED over five properties; executionPermission is always NOT_GRANTED
```

| Module | Responsibility |
|---|---|
| `src/input.ts` | Request v1 contract, Task A validation, cross-checks, static confirmation of the interaction spec |
| `src/reference.ts` | `reference.json` schema, exact inventory, per-file SHA-256, package and snapshot digests |
| `src/generator.ts` | `CandidateGenerator` interface, `GeneratedSourceSet`, `GeneratorIdentity` |
| `src/deterministic-generator.ts` | The only generator: fixed templates, no model |
| `src/artifact.ts` | Manifest, Task A Candidate, on-disk layout, strict re-parse, integrity check |
| `src/static-analysis.ts` | Imports, dependency inventory, forbidden constructs, path literals |
| `src/similarity.ts` | Reference copy detection (bytes, literal tokens, normalized tokens) |
| `src/admission.ts` | Admission record and the five properties |
| `src/fixture-io.ts` | The only file system access (read roots, write roots, symlink and name rules) |
| `src/lexer.ts` | Conservative tokenizer (text only) |
| `src/static-policy.ts` | Pinned static policy (`fixtures/config/candidate-static-policy.v1.json`, SHA-256 in code) |

## 2. Properties and what Stage 1 can show

| Property | Stage 1 status | Basis |
|---|---|---|
| Artifact integrity | ESTABLISHED when checks pass | files = manifest SHA-256 and sizes = Task A Candidate files = identity digests |
| Generation reproducibility | ESTABLISHED when checks pass | admission regenerates in memory from the same validated input and requires the same manifest and Candidate digests |
| Structural independence | ESTABLISHED when checks pass (static only) | file origins, imports, dependency inventory, literals, no reference copy at byte / literal-token / normalized-token level |
| Runtime independence | NOT_PROVEN | needs an authorized isolated Runner execution |
| Behavioral equivalence | NOT_PROVEN | needs measured RunRecords evaluated by the Verifier |

A digest mismatch alone is never taken as independence. The token checks detect copying of token sequences. They do
not detect an equivalent re-implementation and they do not show behaviour.

## 3. Generation request v1 (`fixtures/requests/candy-counter-phantom.request.json`)

Every object is closed: unknown fields are rejected. Failures carry a code, a JSON pointer and a hint, never the value.

| Field | Content and checks |
|---|---|
| `requestFormat` | `phantom-repro/candidate-generation-request/v1` (other values: `unsupported_request_format`) |
| `synthetic`, `notice` | `true`; 1–16 notice lines |
| `requestId` | label |
| `generator` | `generatorId`, `generatorVersion`, `caseShape`; must match the generator asked to run (`unsupported_generator`, `unsupported_case_shape`) |
| `reference` | `referenceId`, `referenceSnapshotDigest`; must equal the loaded fixture (`reference_mismatch`) |
| `projectRequest` | Task A ProjectRequest; `inputSnapshotDigest` = reference snapshot, `allowedInputRefs` contains the reference `inputRef` |
| `reproContract` | Task A ReproContract; exactly one target dependency pin equal to the reference 1.0.0 package (name, version, artifact digest) |
| `changeSet` | Task A ChangeSet; before = reference 1.0.0, after = reference 1.1.0 |
| `scenarioInputs` | the contract scenarios in contract order; each `items` digest equals the reference bug scenario digest; JSON with safe integers only |
| `interactionSpec` | `targetDependency`, `factoryExport`, `feedMethod`, `totalMethod`; identifiers only (no keyword, no forbidden global); each confirmed by static reading of both library versions and the consumer |
| `observableBindings` | exactly the contract observables in order; probes `feed_threw` (boolean), `total_after_feed` (safe_integer), `status_label` (ENUM_EQUIVALENCE; the two labels in different classes) |
| `candidateLayout` | `candidateId`, `packageName`, `entrypoint` (`src/<name>.mjs`) |

The generator receives a `GenerationSpec` built from these fields. It holds names and contract data only; no reference
source text reaches the generator (`provenance.referenceTextPassedToGenerator` is the constant `false`, and a test checks
that no reference source line appears in the spec).

## 4. Artifact

```
files/<Candidate files>            package.json, src/<entry>.mjs, scenarios/<scenarioId>.json
phantom-candidate-manifest.json    per-file SHA-256, size, mode, origin, trace; dependency inventory; provenance
candidate.json                     Task A Candidate (validateCandidate, candidateOrigin "generated")
artifact-identity.json             manifest digest and Candidate digest
```

- File origins: `generated` (templates) or `contract_fixture` (canonical JSON of the request scenario inputs; its bytes
  must equal what the request produces).
- Dependency inventory: the pinned target dependency, not vendored; `package.json` dependencies, the inventory and the
  imported packages must be the same set. No `scripts`.
- Provenance: generator id, version, kind and code digest; static policy SHA-256; request, contract, ProjectRequest and
  ChangeSet digests; reference id and snapshot digest; spec digest; reference reads (file, SHA-256, line range, purpose,
  spec item).
- The generator never reads its own source. The caller supplies the code digest; the tests compute it from `src/*.ts`
  with `sourceTreeDigest`.

## 5. Boundaries

- Reads: `fixtures/` or a directory inside the OS temporary directory (tests copy a fixture there to test rejections).
  Symlinks, special files, unsafe names, sensitive names (`.env*`, `.ssh`, `.aws`, `.git`, keys, `node_modules`,
  private evidence) and oversize trees are refused.
- Writes: only into an existing, empty, non-symlink directory inside the OS temporary directory, exclusive create, mode
  0644.
- Imports of `src/`: `node:fs`, `node:os`, `node:path`, `node:url`, `node:crypto`, `node:module` (built-in name list
  only), the Verifier public API and own modules. No process, network, worker or VM module. The repository scan in
  `tools/prep/check.test.mjs` checks every code file of this package.
- The names the static reader rejects in Candidates (for example the network globals) live in the pinned JSON policy,
  because the repository scan rejects those names in any code file of this package, even as string literals.
- Negative test vectors are JSON data (`test/vectors/static-vectors.json`) for the same reason.
- The static reader refuses what it cannot analyse safely: regular expression literals, division, template
  substitutions, escapes outside strings, non-ASCII code, private names and hashbangs.

## 6. Tests

```sh
node --test "packages/candidate-generator/test/**/*.test.ts"
npx tsc -p packages/candidate-generator/tsconfig.json
```

Both are part of the root `npm test` and `npm run typecheck`.

## 7. Adding a model-assisted generator later

Implement `CandidateGenerator` and produce a `GeneratedSourceSet`. The artifact, static, similarity and admission
contracts take that type and do not change. Stage 1 refuses `kind: "model_assisted"` (`unsupported_generator_kind`),
because model connectivity is denied and admission requires reproducibility. A later stage would need its own
authorization and its own reproducibility rule (for example a recorded, replayable model transcript).

## Phantom Engine (HD-0023 T2, `MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY`)

`generatePhantomPair({ intake, policy, codeDigest })` turns a T1 Case Intake (runner-controller `case-intake.ts`, read
as plain data) into P0 and P1. Deterministic, no model, no file system, process or network; nothing is executed.

| Step | Module | What it does |
|---|---|---|
| case | `src/phantom-engine.ts` | Re-checks the bytes against the case digests: dependency sides against their TargetArtifactManifest digests (ChangeSet sides, contract pin), the reference application against its snapshot digest, scenario files against their input digests; contract and ChangeSet by Task A |
| runtime | `src/phantom-engine.ts` | Profile `node-local-process/v1`; the application and both dependency sides are ES modules |
| relation | `src/relation.ts` | Extracts the `dependency-feed-sequence/v1` relation from the text (driver module, factory, feed and total methods, result fields, observable mapping, both dependency sides). Any other structure is refused with a `relation_*` code |
| P0 | `src/phantom-engine.ts` | The template generator builds the phantom from the relation and the contract. The application logic is not carried over; no reference text reaches the generator |
| P1 | `src/phantom-engine.ts` | `applyChangeSetToP0`: P0 with the target dependency version changed in `package.json`; every other file byte-identical |
| checks | `src/phantom-engine.ts` | Integrity, the static reader, reference independence (application and both dependency sides) and the P1 derivation. Any failure returns no Candidate |

`verifyPhantomPair` re-verifies a pair (integrity, derivation, reproducibility). The Runner binds the pair to the
Four-Cell Plan with its own independent checks (`runner-controller/src/four-cell-plan.ts bindCandidatesToPlan`).
Limits: only the synthetic fixture dependency identity exists (a public case is refused with
`dependency_source_identity_unsupported`); only a version change of one dependency is applied (no patch); runtime
independence and behavioural equivalence stay NOT_PROVEN.
