// Stage 2B execution readiness for RUNTIME_VALIDATION_1VM (WP5; r6 audit P0-1 / P0-2). Fail closed.
//
// P0-1 trusted readiness evidence. A readiness fact is never taken from the caller. Pre-execution evidence is an ISSUED
// object (module-private WeakSet) and only two issuers exist:
//   collectPreflightEvidence  origin VERIFIER: runs every approved verifier below itself, on the real host, the live
//                             Policy, the repository and the bindings a grant was verified against. Nothing it
//                             reports comes from the caller: the caller hands over the objects to inspect (the grant,
//                             the registry, the backend, the clock reading, the runtime verification), and each is
//                             accepted only when it was itself issued by its own module (WeakSet / instanceof).
//   issuePreflightEvidenceForTests  origin TEST, used only by src/testing/ (boundary-checked). The production admission
//                             refuses TEST evidence, and an admission built from it is never a production admission.
// A plain object claiming VERIFIED is no evidence (evidence_not_issued); so is a look-alike of an issued set.
//
// P0-2 pre-execution readiness and post-execution acceptance are separate. evaluateReadiness covers the PREFLIGHT items
// only: what must hold BEFORE a VM exists. The POST_EXECUTION items can only be shown by an executed run; they are
// evaluated by acceptRuntimeValidation (runtime-validation-entry.ts) over an execution record that only the production
// entry could issue, and the production entry refuses in this scope, so no POST item is ever VERIFIED here. A
// post-execution item inside preflight evidence is NO-GO (post_execution_evidence_in_preflight).
//
// Stage 2B WP6-3 (HD-0005, HDR-01): Phase A. Items 7 lima_binary, 8 guest_image, 10 lima_home, 11 vm_limit and
// 13 network_isolation_configured are verified from read-only host facts (lima-host-checks.ts) of the Lima host context
// (ctx.limaHost: the CLI path and the image path), without a Lima backend, a transport, a config writer or a Lima
// invocation; this module imports none of them. `backend` stays in PreflightContext and in the verifier signatures
// (pinned compatibility) and is never read. Without the Lima host context the basis stays `no Lima backend`.
// The facts that need the run's backend, transport and writer are Phase B, checked at VM creation
// (checkVmCreationBinding: the bound configuration equals the admission digest; for a production admission an APPROVED
// writer of that backend and a REAL_GATED transport). No SHA-256 pin of the Lima binary exists (HDR-07), so item 7 is
// never VERIFIED here (lima_binary_pin_absent). The GO criterion is unchanged: every item VERIFIED exactly once.
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-digest.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree, readLivePolicyBytes, readRuntimeValidationWorkload } from './code-integrity.ts';
import { HOST_CLOCK_SOURCE, HOST_CLOCK_SOURCE_BOUND, isIssuedHostClockReading } from './host-clock.ts';
import { isProductionHostClockReading } from './host-clock-source.ts';
import {
  LIMA_BINARY_SHA256_PIN, ancestorDirectoryRules, checkPrivateRuntimeRoot, guestImageRules, hostFileIdentity, limaBinaryRules, renderedInstanceConfigCheck, sha256OfRegularFile, vmLimitRules,
  type HostFileIdentity,
} from './lima-host-checks.ts';
import { PrivateRunRegistry } from './run-registry.ts';
import { GUEST_IMAGE_ARTIFACT, runtimeArchiveReadiness } from './runtime-guest-artifact.ts';
import type { RuntimeVerification } from './runtime-pin.ts';
import {
  OPERATION_KEY_MAX_VALIDITY_MS, RUNTIME_VALIDATION_OPERATION, STAGE_2B_APPROVED_LIMITS, TRUSTED_CLOCK_AVAILABLE, TRUSTED_CLOCK_MAX_UNCERTAINTY_MS, TRUSTED_OPERATION_KEYS,
  runtimeValidationGrantBindings, runtimeValidationGrantState,
} from './runtime-validation-authorization.ts';

export const STAGE_2B_POLICY_PHASE = 'core-runner-runtime-validation-one-vm' as const;
export const STAGE_2B_POLICY_SCOPE = 'CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM' as const;
// No sanitized Stage 2B evidence writer exists yet (sanitized_runtime_validation_evidence needs the Stage 2B Policy).
export const EVIDENCE_WRITER_AVAILABLE = false as const;
// Stage 2B r7 audit P0: the reviewed Stage 2B Policy content. SHA-256 of the canonical JSON (canonicalJson) of the policy
// WITHOUT implementationAuthorizationBasis: phase, scope, Allowed, Denied, Exceptions and every other field. The basis is
// excluded on purpose: it names the code commit (which contains this constant) and the Human approval record (written
// after this code), so including it would be circular. The FULL file, basis included, is bound separately by the
// Human-signed authorization: its eim-v2 digest contains the SHA-256 of prep-policy.json (TRUST_BOUNDARY).
export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;
export const STAGE_2B_POLICY_BASIS_KEYS = Object.freeze(['stage2bAuditClosureCommit', 'authorizedBy', 'date', 'approvalRecord'] as const);

// Pre-execution: every item is mandatory and has exactly one approved verifier.
export const PREFLIGHT_ITEMS = Object.freeze([
  ['policy_identity', 'verifyPolicyIdentity: the live prep-policy.json bytes are the ones the Human-signed eim-v2 digest binds, their content (without the basis) has STAGE_2B_APPROVED_POLICY_CONTENT_SHA256, and the basis is exactly a recorded human approval (no placeholder)'],
  ['human_authorization', 'verifyHumanAuthorization: a grant issued by authorizeRuntimeValidationCore (durably consumed nonce) that is not yet claimed'],
  ['trusted_key', 'verifyTrustedKey: TRUSTED_OPERATION_KEYS holds exactly one key, scoped to [RUNTIME_VALIDATION_1VM], validity <= 7 days, and it is the anchor that verified the grant'],
  ['trusted_clock', 'verifyTrustedClock: the host-clock adapter is bound (HOST_CLOCK_SOURCE_BOUND, TRUSTED_CLOCK_AVAILABLE) and the grant used a production reading of the bound OS clock (host-clock-source.ts) within 1000 ms'],
  ['nonce_registry', 'verifyNonceRegistry: the PrivateRunRegistry at the bound private data root is held, clock initialized, the grant nonce consumed for the grant run, audit() empty'],
  ['node_archive', 'verifyNodeArchive: runtimeArchiveReadiness of the verifyNodeRuntimeAsset result is MET for the approved pin'],
  ['lima_binary', 'verifyLimaBinary (Phase A, read only): the Lima CLI file of the Lima host context (safe absolute path, regular file, no link, owned by the user, not writable by others, executable) has the SHA-256 of the Lima 2.2.1 pin; no pin exists yet (HDR-07), so NOT_VERIFIED (lima_binary_pin_absent); Lima is not invoked'],
  ['guest_image', 'verifyGuestImage (Phase A, read only): the image file of the Lima host context (safe absolute path, regular .img file, no link, not writable by others) has the SHA-256 of the pin, and the pin equals the signed guestImageSha256'],
  ['private_root', 'verifyPrivateRoot: checkPrivateRuntimeRoot on the signed private data root reports no private-root rule'],
  ['lima_home', 'verifyPrivateRoot (Phase A, file system only): the same check reports no Lima-home rule (designated temporary path, owner-only, no link, no instance) and the Lima host context is given; that the run backend uses it is checked in Phase B'],
  ['vm_limit', 'verifyVmLimit (Phase A, file system only): STAGE_2B_APPROVED_LIMITS has maxVms = maxTrials = 1 and the Lima home holds no trial VM entry; Lima is not invoked'],
  ['resource_controls_available', 'verifyResourceControls: the guest Agent tree digest equals the signed guestAgentDigest and the Agent is enabled (it applies and reads back cpu.max, memory, swap 0, pids, tmpfs)'],
  ['network_isolation_configured', 'verifyNetworkIsolationConfig (Phase A, nothing written): the instance configuration rendered for the image of the Lima host context has each isolation line exactly once (plain, no network, port forward or mount, no proxy propagation); its digest is carried into the admission, and the backend binding, the writer and the transport are checked at VM creation (Phase B)'],
  ['workload_identity', 'verifyWorkloadIdentity: the synthetic workload file exists in the repository and its digest equals the signed workloadDigest'],
  ['evidence_collection_ready', 'verifyEvidenceCollectionReady: a reviewed sanitized summary writer exists (EVIDENCE_WRITER_AVAILABLE); raw output stays in the private root'],
] as const);
// Post-execution: shown only by an executed run. Never VERIFIED before execution.
export const POST_EXECUTION_ITEMS = Object.freeze([
  ['resource_enforcement_effective', 'run evidence: the unit limits were in force during the trial (read-back plus the observed peaks / kills)'],
  ['network_denial_effective', 'run evidence: the egress drop counter of the unit stayed 0 and no non-loopback connection succeeded'],
  ['vm_lifecycle_and_cleanup', 'run evidence: exactly one VM was created and deleted, the ledger run closed cleaned, only owned paths removed (isOwnedCleanupTarget)'],
  ['evidence_complete', 'run evidence: every mandatory observation is present in the sanitized summary; a missing one is NOT_RUN, never PASS'],
  ['runtime_acceptance', 'run evidence: the acceptance criteria of the Stage 2B runtime validation hold on the recorded facts'],
] as const);
export type PreflightItem = (typeof PREFLIGHT_ITEMS)[number][0];
export type PostExecutionItem = (typeof POST_EXECUTION_ITEMS)[number][0];
export type ItemStatus = 'VERIFIED' | 'NOT_VERIFIED';
export interface ItemCheck { readonly item: string; readonly status: ItemStatus; readonly basis: string }
export type EvidenceOrigin = 'VERIFIER' | 'TEST';
export interface PreflightEvidence { readonly origin: EvidenceOrigin; readonly runId: string; readonly vmConfigDigest: string; readonly items: readonly ItemCheck[] }

const PREFLIGHT_NAMES: readonly string[] = PREFLIGHT_ITEMS.map(([i]) => i);
const POST_NAMES: readonly string[] = POST_EXECUTION_ITEMS.map(([i]) => i);
const ISSUED_EVIDENCE = new WeakSet<object>();

function issue(origin: EvidenceOrigin, runId: string, items: readonly ItemCheck[], vmConfigDigest: string): PreflightEvidence {
  const set: PreflightEvidence = Object.freeze({ origin, runId, vmConfigDigest, items: Object.freeze(items.map((c) => Object.freeze({ item: c.item, status: c.status, basis: c.basis }))) });
  ISSUED_EVIDENCE.add(set);
  return set;
}
export function isIssuedPreflightEvidence(v: unknown): v is PreflightEvidence {
  return typeof v === 'object' && v !== null && ISSUED_EVIDENCE.has(v);
}

// --- Stage 2B WP6-4A A2 (HD-0007): the Phase A host binding -------------------------------------------------------
// This module is the only issuer of PhaseAHostBinding handles. A handle is a frozen `{ hostBinding: 'PHASE_A' }`; its
// facts live in the module-private HOST_BINDINGS map, so a hand-made object, a copy, a Proxy or Object.create of a
// handle is never a binding. A binding is attached to exactly one issued evidence set (EVIDENCE_BINDINGS) and carries
// its origin, run and configuration digest; the admission and the run lease take it over (runtime-validation-entry.ts),
// and Phase B compares it with the run's backend and the files again (runtime-validation-host-binding.ts). Phase A
// only reads files (lstat, a read-only open for the digests); it reads no backend, transport or writer.
// VERIFIER: issued inside collectPreflightEvidence only, when the Lima host context is given, items 7, 8, 10, 11 and 13
// are VERIFIED in the same collection, the grant is issued, the configuration digest is carried, every ancestor
// directory passes ancestorDirectoryRules, and the identities taken before the verifiers equal those taken around the
// digests. No Lima binary pin exists (HDR-07), so item 7 is never VERIFIED and no VERIFIER binding is issued today.
// TEST: issued by issuePreflightEvidenceForTests (src/testing/ only) for test files; never a production binding.
export interface PhaseAHostBindingView {
  readonly origin: EvidenceOrigin;
  readonly runId: string;
  readonly nonce: string;
  readonly limaCliPath: string;
  readonly limaCliIdentity: HostFileIdentity;
  readonly limaCliSha256: string;
  readonly limaHome: string;
  readonly limaHomeIdentity: HostFileIdentity;
  readonly imagePath: string;
  readonly imageIdentity: HostFileIdentity;
  readonly imageSha256: string;
  readonly configDir: string;
  readonly vmConfigDigest: string;
}
export interface TestHostFacts {
  readonly nonce: string;
  readonly limaCliPath: string;
  readonly imagePath: string;
  readonly limaHome: string;
  readonly configDir: string;
}
const HOST_BINDINGS = new WeakMap<object, PhaseAHostBindingView>();
const EVIDENCE_BINDINGS = new WeakMap<object, object>();
const PHASE_A_ITEMS: readonly PreflightItem[] = Object.freeze(['lima_binary', 'guest_image', 'lima_home', 'vm_limit', 'network_isolation_configured']);
const sameIdentity = (a: HostFileIdentity | undefined, b: HostFileIdentity | undefined): boolean =>
  a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.mode === b.mode && a.uid === b.uid;
const isDirectoryIdentity = (i: HostFileIdentity) => (i.mode & 0o170000) === 0o040000;

interface CapturedHost { readonly cli: HostFileIdentity; readonly cliSha: string; readonly image: HostFileIdentity; readonly imageSha: string; readonly home: HostFileIdentity }
function hostIdentities(cli: string, image: string, home: string): { readonly cli: HostFileIdentity | undefined; readonly image: HostFileIdentity | undefined; readonly home: HostFileIdentity | undefined } {
  return { cli: hostFileIdentity(cli), image: hostFileIdentity(image), home: hostFileIdentity(home) };
}
// Identity, digest, identity again: a file that changed while it was read gives no facts.
function captureHost(cli: string, image: string, home: string): CapturedHost | undefined {
  if ([cli, image, home].some((p) => ancestorDirectoryRules(p).length > 0)) return undefined;
  const before = hostIdentities(cli, image, home);
  const cliSha = sha256OfRegularFile(cli);
  const imageSha = sha256OfRegularFile(image);
  const after = hostIdentities(cli, image, home);
  if (cliSha === undefined || imageSha === undefined || !sameIdentity(before.cli, after.cli) || !sameIdentity(before.image, after.image) || !sameIdentity(before.home, after.home)) return undefined;
  if (isDirectoryIdentity(after.cli!) || isDirectoryIdentity(after.image!) || !isDirectoryIdentity(after.home!)) return undefined;
  return { cli: after.cli!, cliSha, image: after.image!, imageSha, home: after.home! };
}
function issueHostBinding(evidence: object, view: PhaseAHostBindingView): void {
  const handle = Object.freeze({ hostBinding: 'PHASE_A' as const });
  HOST_BINDINGS.set(handle, Object.freeze({ ...view }));
  EVIDENCE_BINDINGS.set(evidence, handle);
}

export function isIssuedPhaseAHostBinding(v: unknown): boolean {
  return typeof v === 'object' && v !== null && HOST_BINDINGS.has(v);
}
// Read only: the frozen facts of an issued binding (undefined for anything else).
export function phaseAHostBindingView(v: unknown): PhaseAHostBindingView | undefined {
  return typeof v === 'object' && v !== null ? HOST_BINDINGS.get(v) : undefined;
}
// The binding issued with this evidence set, if any.
export function hostBindingOfEvidence(evidence: unknown): object | undefined {
  return isIssuedPreflightEvidence(evidence) ? EVIDENCE_BINDINGS.get(evidence) : undefined;
}

// Test-origin evidence: for the core admission tests only (src/testing/ re-exports it; no production module may name it).
// With `host`, a TEST host binding of these (test) files is issued with it; never a production binding.
export function issuePreflightEvidenceForTests(runId: string, items: readonly ItemCheck[], vmConfigDigest = '', host?: TestHostFacts): PreflightEvidence {
  const evidence = issue('TEST', runId, items, vmConfigDigest);
  if (host !== undefined && /^sha256:[0-9a-f]{64}$/.test(vmConfigDigest)) {
    const f = captureHost(host.limaCliPath, host.imagePath, host.limaHome);
    if (f !== undefined)
      issueHostBinding(evidence, { origin: 'TEST', runId, nonce: host.nonce, limaCliPath: host.limaCliPath, limaCliIdentity: f.cli, limaCliSha256: f.cliSha, limaHome: host.limaHome, limaHomeIdentity: f.home,
        imagePath: host.imagePath, imageIdentity: f.image, imageSha256: f.imageSha, configDir: host.configDir, vmConfigDigest });
  }
  return evidence;
}

export interface ReadinessResult {
  readonly decision: 'GO' | 'NO_GO';
  readonly origin: EvidenceOrigin | 'NONE';
  readonly runId: string;
  // The verified instance configuration digest (P1); the admission carries it to VM creation.
  readonly vmConfigDigest: string;
  readonly items: readonly { readonly item: PreflightItem; readonly method: string; readonly status: ItemStatus | 'MISSING'; readonly basis: string }[];
  readonly blocking: readonly PreflightItem[];
  readonly rules: readonly string[];
}

// GO only for issued evidence of an accepted origin that has every PREFLIGHT item exactly once, VERIFIED, and nothing
// else (no post-execution item, no unknown item).
export function evaluateReadiness(evidence: unknown, options: { readonly allowTestOrigin?: boolean } = {}): ReadinessResult {
  const rules: string[] = [];
  const issued = isIssuedPreflightEvidence(evidence);
  if (!issued) rules.push('evidence_not_issued');
  else if (evidence.origin !== 'VERIFIER' && options.allowTestOrigin !== true) rules.push('evidence_origin_not_verifier');
  const given = issued ? evidence.items : [];
  if (given.some((c) => POST_NAMES.includes(c.item))) rules.push('post_execution_evidence_in_preflight');
  if (given.some((c) => !PREFLIGHT_NAMES.includes(c.item) && !POST_NAMES.includes(c.item))) rules.push('evidence_item_unknown');
  if (new Set(given.map((c) => c.item)).size !== given.length) rules.push('evidence_item_duplicated');
  const vmConfigDigest = issued ? evidence.vmConfigDigest : '';
  if (!/^sha256:[0-9a-f]{64}$/.test(vmConfigDigest)) rules.push('vm_config_digest_absent');
  const items = PREFLIGHT_ITEMS.map(([item, method]) => {
    const c = given.find((x) => x.item === item);
    const ok = c !== undefined && (c.status === 'VERIFIED' || c.status === 'NOT_VERIFIED') && typeof c.basis === 'string' && c.basis.length > 0;
    return Object.freeze({ item, method, status: ok ? c.status : ('MISSING' as const), basis: ok ? c.basis : 'no issued evidence' });
  });
  const blocking = items.filter((i) => i.status !== 'VERIFIED').map((i) => i.item);
  return Object.freeze({
    decision: rules.length === 0 && blocking.length === 0 ? ('GO' as const) : ('NO_GO' as const), origin: issued ? evidence.origin : ('NONE' as const), runId: issued ? evidence.runId : '', vmConfigDigest,
    items: Object.freeze(items), blocking: Object.freeze(blocking), rules: Object.freeze(rules),
  });
}

// --- Approved verifiers (origin VERIFIER only through collectPreflightEvidence) ---------------------------------
// Each returns a plain check; a check by itself is not evidence. Each reads the real state itself.
const verified = (item: PreflightItem, basis: string): ItemCheck => Object.freeze({ item, status: 'VERIFIED' as const, basis });
const notVerified = (item: PreflightItem, basis: string): ItemCheck => Object.freeze({ item, status: 'NOT_VERIFIED' as const, basis });
const PLACEHOLDER = ['PENDING', 'HUMAN', 'APPROVAL'].join('_');

// Pure: `bytes` are the live policy bytes, `boundSha256` the prep-policy.json SHA-256 inside the signed eim-v2 manifest.
export function checkPolicyIdentityBytes(bytes: Uint8Array | undefined, boundSha256: string | undefined): ItemCheck {
  if (bytes === undefined) return notVerified('policy_identity', 'live policy unreadable');
  if (typeof boundSha256 !== 'string' || createHash('sha256').update(bytes).digest('hex') !== boundSha256) return notVerified('policy_identity', 'live policy bytes are not the ones the signed authorization binds');
  let p: unknown;
  try { p = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { return notVerified('policy_identity', 'live policy unreadable'); }
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return notVerified('policy_identity', 'live policy unreadable');
  const policy = p as Record<string, unknown>;
  if (policy.phase !== STAGE_2B_POLICY_PHASE || policy.implementationAuthorizationScope !== STAGE_2B_POLICY_SCOPE) return notVerified('policy_identity', `live phase is ${String(policy.phase)}`);
  const { implementationAuthorizationBasis: basis, ...content } = policy;
  const text = canonicalJson(content);
  if (text === undefined || createHash('sha256').update(text).digest('hex') !== STAGE_2B_APPROVED_POLICY_CONTENT_SHA256) return notVerified('policy_identity', 'policy content is not the approved Stage 2B content');
  if ((canonicalJson(basis) ?? PLACEHOLDER).includes(PLACEHOLDER)) return notVerified('policy_identity', 'approval placeholder present');
  const b = (typeof basis === 'object' && basis !== null && !Array.isArray(basis) ? basis : {}) as Record<string, unknown>;
  if (Object.keys(b).join() !== STAGE_2B_POLICY_BASIS_KEYS.join() || typeof b.stage2bAuditClosureCommit !== 'string' || !/^[0-9a-f]{40}$/.test(b.stage2bAuditClosureCommit))
    return notVerified('policy_identity', 'basis is not exactly the Stage 2B approval record');
  if (b.authorizedBy !== 'human' || typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || typeof b.approvalRecord !== 'string' || !/^HD-[A-Z0-9-]{4,64}$/.test(b.approvalRecord))
    return notVerified('policy_identity', 'no recorded human approval');
  return verified('policy_identity', `Stage 2B policy approved in ${b.approvalRecord}, sha256 ${boundSha256}`);
}

export function verifyPolicyIdentity(repositoryRoot: string, grant: unknown): ItemCheck {
  const b = runtimeValidationGrantBindings(grant);
  if (b === undefined) return notVerified('policy_identity', 'no issued grant: the approved Policy SHA-256 is bound by its signed eim-v2 digest');
  // Read the bytes first, then recompute the manifest: both must agree with each other and with the signed digest.
  const bytes = readLivePolicyBytes(repositoryRoot);
  const m = computeExecutionIntegrityManifest(repositoryRoot);
  if (!m.ok || m.digest !== b.expected.integrityManifestDigest) return notVerified('policy_identity', 'the repository is not the integrity manifest the authorization signed');
  const entry = m.manifest.entries.find((e) => e.path === 'prep-policy.json' && e.role === 'TRUST_BOUNDARY' && e.kind === 'file');
  return checkPolicyIdentityBytes(bytes, entry?.value);
}

export function verifyHumanAuthorization(grant: unknown): ItemCheck {
  const s = runtimeValidationGrantState(grant);
  if (s === 'CLAIMABLE') return verified('human_authorization', 'issued grant, nonce durably consumed, not claimed');
  return notVerified('human_authorization', s === 'CLAIMED' ? 'grant already claimed' : 'no issued grant');
}

export function verifyTrustedKey(grant: unknown): ItemCheck {
  if (TRUSTED_OPERATION_KEYS.length !== 1) return notVerified('trusted_key', TRUSTED_OPERATION_KEYS.length === 0 ? 'TRUSTED_OPERATION_KEYS is empty' : 'more than one operation key');
  const k = TRUSTED_OPERATION_KEYS[0]!;
  if (k.operations.join() !== RUNTIME_VALIDATION_OPERATION) return notVerified('trusted_key', 'key scope is not exactly [RUNTIME_VALIDATION_1VM]');
  if (k.validUntilEpochMs - k.validFromEpochMs > OPERATION_KEY_MAX_VALIDITY_MS) return notVerified('trusted_key', 'key validity longer than 7 days');
  if (runtimeValidationGrantBindings(grant)?.anchor !== k) return notVerified('trusted_key', 'the grant was not verified with the trusted key');
  return verified('trusted_key', `grant verified with ${k.keyId}`);
}

export function verifyTrustedClock(grant: unknown): ItemCheck {
  if (!HOST_CLOCK_SOURCE_BOUND || !TRUSTED_CLOCK_AVAILABLE) return notVerified('trusted_clock', 'host-clock adapter not bound to the OS clocks');
  const c = runtimeValidationGrantBindings(grant)?.clock;
  if (!isIssuedHostClockReading(c) || c.source !== HOST_CLOCK_SOURCE || c.uncertaintyMs > TRUSTED_CLOCK_MAX_UNCERTAINTY_MS) return notVerified('trusted_clock', 'no issued reading within 1000 ms');
  // WP1a: a reading of a test clock (any other adapter) is never production evidence.
  if (!isProductionHostClockReading(c)) return notVerified('trusted_clock', 'the reading is not from the bound OS clock source');
  return verified('trusted_clock', `issued host-clock reading, uncertainty ${c.uncertaintyMs} ms (HP-03-a, not an attestation)`);
}

export function verifyNonceRegistry(registry: unknown, grant: unknown): ItemCheck {
  const b = runtimeValidationGrantBindings(grant);
  if (b === undefined) return notVerified('nonce_registry', 'no issued grant');
  if (!(registry instanceof PrivateRunRegistry) || !registry.isHeld()) return notVerified('nonce_registry', 'no held private run registry');
  if (registry.root !== b.expected.privateDataRoot) return notVerified('nonce_registry', 'registry is not at the signed private data root');
  const g = grant as { runId: string; nonce: string };
  if (!registry.clockState().initialized) return notVerified('nonce_registry', 'registry clock not initialized');
  if (!registry.consumedNonces().has(g.nonce) || registry.activeRunId !== g.runId) return notVerified('nonce_registry', 'grant nonce not consumed for this run');
  if (registry.audit().length > 0) return notVerified('nonce_registry', 'registry audit not clean');
  return verified('nonce_registry', 'held, initialized, nonce consumed for the run, audit clean');
}

export function verifyNodeArchive(verification: RuntimeVerification | undefined, runtimeProfile: unknown): ItemCheck {
  const r = runtimeArchiveReadiness(verification, runtimeProfile);
  return r.status === 'MET' ? verified('node_archive', `archive ${r.sha256} verified offline`) : notVerified('node_archive', r.status === 'UNMET_HUMAN_PREREQUISITE' ? r.rule : r.rules.join(','));
}

// Stage 2B WP6-3 (HDR-01): the Lima host context of Phase A, given by the operator (paths, not authority). Every value
// is re-checked here from the file system; the image is also bound to the pin and the signed value, the CLI to the pin.
export interface PhaseALimaHost {
  readonly limaCliPath: string;
  readonly imagePath: string;
}
// The pinned basis (stage2b-entry-admission.test.ts) for "no Lima host context": kept verbatim.
const NO_LIMA_HOST = 'no Lima backend';
const isLimaHost = (v: unknown): v is PhaseALimaHost =>
  typeof v === 'object' && v !== null && typeof (v as PhaseALimaHost).limaCliPath === 'string' && typeof (v as PhaseALimaHost).imagePath === 'string';

// `_backend` is never read (Phase A; pinned signature kept).
export function verifyLimaBinary(_backend: unknown, host?: PhaseALimaHost): ItemCheck {
  if (!isLimaHost(host)) return notVerified('lima_binary', NO_LIMA_HOST);
  const rules = limaBinaryRules(host.limaCliPath, LIMA_BINARY_SHA256_PIN);
  return rules.length === 0 ? verified('lima_binary', `Lima CLI ${host.limaCliPath} equals the Lima 2.2.1 pin`) : notVerified('lima_binary', rules.join(','));
}

export function verifyGuestImage(_backend: unknown, grant: unknown, host?: PhaseALimaHost): ItemCheck {
  if (!isLimaHost(host)) return notVerified('guest_image', NO_LIMA_HOST);
  const rules = guestImageRules(host.imagePath, GUEST_IMAGE_ARTIFACT.sha256);
  if (rules.length > 0) return notVerified('guest_image', rules.join(','));
  if (runtimeValidationGrantBindings(grant)?.expected.guestImageSha256 !== GUEST_IMAGE_ARTIFACT.sha256) return notVerified('guest_image', 'image SHA-256 does not equal the pin and the signed value');
  return verified('guest_image', `image ${GUEST_IMAGE_ARTIFACT.sha256}`);
}

export function verifyPrivateRoot(grant: unknown, limaHome: string, repositoryRoot: string, _backend: unknown, host?: PhaseALimaHost): readonly [ItemCheck, ItemCheck] {
  const root = runtimeValidationGrantBindings(grant)?.expected.privateDataRoot;
  if (root === undefined) return [notVerified('private_root', 'no issued grant'), notVerified('lima_home', 'no issued grant')];
  const rules = checkPrivateRuntimeRoot(root, limaHome, repositoryRoot);
  const both = rules.filter((x) => x === 'private_root_or_lima_home_path_unsafe' || x === 'context_unreadable');
  const lima = rules.filter((x) => x.startsWith('lima_home'));
  const priv = rules.filter((x) => !x.startsWith('lima_home'));
  // Phase A: the Lima home is checked on the file system only (checkPrivateRuntimeRoot: designated path, owner, mode,
  // no instance). That the run's backend uses it is Phase B. Without the Lima host context it stays NOT_VERIFIED.
  if (!isLimaHost(host)) lima.push('no_lima_backend');
  return [
    priv.length === 0 ? verified('private_root', 'checkPrivateRuntimeRoot: no private-root rule') : notVerified('private_root', priv.join(',')),
    lima.length === 0 && both.length === 0 ? verified('lima_home', 'checkPrivateRuntimeRoot: no Lima-home rule') : notVerified('lima_home', [...both, ...lima].join(',')),
  ];
}

export function verifyVmLimit(_backend: unknown, host?: PhaseALimaHost, limaHome?: string): ItemCheck {
  if (STAGE_2B_APPROVED_LIMITS.maxVms !== 1 || STAGE_2B_APPROVED_LIMITS.maxTrials !== 1) return notVerified('vm_limit', 'limits are not one VM');
  if (!isLimaHost(host) || typeof limaHome !== 'string') return notVerified('vm_limit', NO_LIMA_HOST);
  const rules = vmLimitRules(STAGE_2B_APPROVED_LIMITS, limaHome);
  return rules.length === 0 ? verified('vm_limit', 'one VM, one trial in code; the Lima home holds no trial VM') : notVerified('vm_limit', rules.join(','));
}

export function verifyResourceControls(repositoryRoot: string, grant: unknown): ItemCheck {
  const tree = readGuestAgentTree(repositoryRoot);
  if (!tree.ok) return notVerified('resource_controls_available', tree.rule);
  if (runtimeValidationGrantBindings(grant)?.expected.guestAgentDigest !== tree.digest) return notVerified('resource_controls_available', 'guest Agent digest does not equal the signed value');
  const main = tree.files.find((f) => f.name === 'main.ts');
  if (main === undefined || !/^export const AGENT_EXECUTION_ENABLED = true;$/m.test(Buffer.from(main.bytes).toString('utf8')))
    return notVerified('resource_controls_available', 'guest Agent not enabled (AGENT_EXECUTION_ENABLED false)');
  // Stage 2B WP4: an enabled Agent must serve RUNTIME_VALIDATION_1VM requests only (Candidate requests refused).
  if (!/^export const CANDIDATE_REQUESTS_ACCEPTED = false;$/m.test(Buffer.from(main.bytes).toString('utf8')))
    return notVerified('resource_controls_available', 'guest Agent accepts Candidate requests');
  return verified('resource_controls_available', `guest Agent ${tree.digest} enabled`);
}

// Phase A: the configuration the run would render for the image (nothing is written) has every isolation line once.
// Its digest is carried into the admission; checkVmCreationBinding (Phase B) requires the backend's bound
// configuration to equal it, and for a production admission an APPROVED writer and a REAL_GATED transport.
// `_backend` and `_configWriter` are never read (Phase A; signature kept).
export function verifyNetworkIsolationConfig(_backend: unknown, _configWriter?: unknown, host?: PhaseALimaHost): ItemCheck {
  if (!isLimaHost(host)) return notVerified('network_isolation_configured', NO_LIMA_HOST);
  const c = renderedInstanceConfigCheck(host.imagePath);
  if (c.rules.length > 0 || c.digest === undefined) return notVerified('network_isolation_configured', c.rules.join(','));
  return verified('network_isolation_configured', `rendered instance configuration ${c.digest}`);
}

export function verifyWorkloadIdentity(repositoryRoot: string, grant: unknown): ItemCheck {
  const w = readRuntimeValidationWorkload(repositoryRoot);
  if (!w.ok) return notVerified('workload_identity', w.rule);
  return runtimeValidationGrantBindings(grant)?.expected.workloadDigest === w.digest ? verified('workload_identity', `workload ${w.digest}`) : notVerified('workload_identity', 'workload digest does not equal the signed value');
}

export function verifyEvidenceCollectionReady(): ItemCheck {
  return EVIDENCE_WRITER_AVAILABLE ? verified('evidence_collection_ready', 'sanitized summary writer available') : notVerified('evidence_collection_ready', 'no sanitized summary writer yet');
}

export interface PreflightContext {
  readonly repositoryRoot: string;
  readonly grant: unknown;
  readonly registry: unknown;
  readonly backend: unknown;
  readonly limaHome: string;
  readonly runtimeVerification: RuntimeVerification | undefined;
  readonly runtimeProfile: unknown;
  // Stage 2B WP6-1b (W-B'): the writer the run opened; production evidence needs it to be the APPROVED factory writer
  // AND the writer of `backend` (identity). Absent = no approved writer.
  // Stage 2B WP6-3: not read by Phase A (the writer is Phase B, checkVmCreationBinding); kept for compatibility.
  readonly configWriter?: unknown;
  // Stage 2B WP6-3 (HDR-01): the Lima host context of Phase A. Absent = items 7, 8, 10, 11, 13 NOT_VERIFIED.
  readonly limaHost?: PhaseALimaHost;
}

// The only issuer of VERIFIER evidence: every approved verifier, in item order, each fail closed on an exception.
export function collectPreflightEvidence(ctx: PreflightContext): PreflightEvidence {
  const guard = (item: PreflightItem, f: () => ItemCheck): ItemCheck => { try { return f(); } catch { return notVerified(item, 'verifier_failed'); } };
  // Stage 2B WP6-4A A2: the identities before the verifiers read the files (compared with the binding's facts below).
  const host = isLimaHost(ctx.limaHost) ? ctx.limaHost : undefined;
  let pre: ReturnType<typeof hostIdentities> | undefined;
  try { pre = host === undefined ? undefined : hostIdentities(host.limaCliPath, host.imagePath, ctx.limaHome); } catch { pre = undefined; }
  let roots: readonly [ItemCheck, ItemCheck];
  try { roots = verifyPrivateRoot(ctx.grant, ctx.limaHome, ctx.repositoryRoot, ctx.backend, ctx.limaHost); } catch { roots = [notVerified('private_root', 'verifier_failed'), notVerified('lima_home', 'verifier_failed')]; }
  const checks: ItemCheck[] = [
    guard('policy_identity', () => verifyPolicyIdentity(ctx.repositoryRoot, ctx.grant)),
    guard('human_authorization', () => verifyHumanAuthorization(ctx.grant)),
    guard('trusted_key', () => verifyTrustedKey(ctx.grant)),
    guard('trusted_clock', () => verifyTrustedClock(ctx.grant)),
    guard('nonce_registry', () => verifyNonceRegistry(ctx.registry, ctx.grant)),
    guard('node_archive', () => verifyNodeArchive(ctx.runtimeVerification, ctx.runtimeProfile)),
    guard('lima_binary', () => verifyLimaBinary(ctx.backend, ctx.limaHost)),
    guard('guest_image', () => verifyGuestImage(ctx.backend, ctx.grant, ctx.limaHost)),
    roots[0], roots[1],
    guard('vm_limit', () => verifyVmLimit(ctx.backend, ctx.limaHost, ctx.limaHome)),
    guard('resource_controls_available', () => verifyResourceControls(ctx.repositoryRoot, ctx.grant)),
    guard('network_isolation_configured', () => verifyNetworkIsolationConfig(ctx.backend, ctx.configWriter, ctx.limaHost)),
    guard('workload_identity', () => verifyWorkloadIdentity(ctx.repositoryRoot, ctx.grant)),
    guard('evidence_collection_ready', () => verifyEvidenceCollectionReady()),
  ];
  const runId = runtimeValidationGrantState(ctx.grant) === 'NOT_ISSUED' ? '' : (ctx.grant as { runId: string }).runId;
  // The configuration digest is carried only when its item was VERIFIED here.
  const net = checks.find((c) => c.item === 'network_isolation_configured');
  const vmConfigDigest = net?.status === 'VERIFIED' && isLimaHost(ctx.limaHost) ? renderedInstanceConfigCheck(ctx.limaHost.imagePath).digest ?? '' : '';
  const evidence = issue('VERIFIER', runId, checks, vmConfigDigest);
  // Stage 2B WP6-4A A2: the VERIFIER host binding (conditions above; never issued while item 7 has no pin).
  try {
    const bindings = runtimeValidationGrantBindings(ctx.grant);
    const phaseA = PHASE_A_ITEMS.every((i) => checks.find((c) => c.item === i)?.status === 'VERIFIED');
    if (host !== undefined && pre !== undefined && bindings !== undefined && phaseA && vmConfigDigest !== '') {
      const f = captureHost(host.limaCliPath, host.imagePath, ctx.limaHome);
      if (f !== undefined && sameIdentity(pre.cli, f.cli) && sameIdentity(pre.image, f.image) && sameIdentity(pre.home, f.home))
        issueHostBinding(evidence, { origin: 'VERIFIER', runId, nonce: (ctx.grant as { nonce: string }).nonce, limaCliPath: host.limaCliPath, limaCliIdentity: f.cli, limaCliSha256: f.cliSha,
          limaHome: ctx.limaHome, limaHomeIdentity: f.home, imagePath: host.imagePath, imageIdentity: f.image, imageSha256: f.imageSha, configDir: `${bindings.expected.privateDataRoot}/configs`, vmConfigDigest });
    }
  } catch { /* no binding: Phase B and the production admission refuse (host_binding_absent) */ }
  return evidence;
}
