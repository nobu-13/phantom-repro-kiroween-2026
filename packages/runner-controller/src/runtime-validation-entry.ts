// Stage 2B (STAGE2B-R5-DESIGN-20261110-01, item 5 / 6; r6 audit P0-1 / P0-2): the ONLY admission into the future
// RUNTIME_VALIDATION_1VM entry. The entry itself (VM creation) is not written. Whatever it will be, it can obtain an
// admission only here, and only
//   1. after evaluateReadiness returned GO over ISSUED preflight evidence for the grant's run. The production admission
//      collects that evidence itself (collectPreflightEvidence, origin VERIFIER) and never takes evidence or facts from
//      the caller; a self-reported VERIFIED value is never evidence,
//   2. after checkPrivateRuntimeRoot, run HERE on the signed private data root (not a caller's result), returned no rule,
//   3. by claiming a grant of authorizeRuntimeValidationCore, which exists only after the nonce and the clock record were
//      committed durably and read back; a grant is claimable once, so an admission is issued at most once per grant.
// The checks run in this order; the grant is claimed last, so a NO-GO or a bad root leaves it unclaimed (no execution
// happened; the nonce stays consumed). The admission is an issued object (WeakSet): a look-alike is never admitted.
// admitRuntimeValidationCore exists for tests (TEST evidence, injected root check); its admissions are never production
// admissions. executeRuntimeValidation is the production entry and is always REFUSED in this scope.
// Post-execution acceptance (P0-2, WP7) is separate: acceptRuntimeValidation needs an execution record that only the
// production entry could issue; it issues none, so nothing is accepted and every post-execution item stays NOT_RUN.
import { instanceConfigBindingRules, limaBackendProvenance, limaBackendUsesConfigWriter } from './lima-backend.ts';
import { checkPrivateRuntimeRoot } from './lima-host-checks.ts';
import { claimRuntimeValidationGrant, runtimeValidationGrantBindings, runtimeValidationGrantState } from './runtime-validation-authorization.ts';
import { evaluateRuntimeValidationAcceptance, type RuntimeValidationAcceptance } from './runtime-validation-acceptance.ts';
import { configWriterLeaseIs, isApprovedRuntimeValidationConfigWriter, publishedConfigOfLease } from './runtime-validation-config-writer.ts';
import {
  collectPreflightEvidence, evaluateReadiness, hostBindingOfEvidence, phaseAHostBindingView, type EvidenceOrigin, type PhaseAHostBindingView, type PreflightContext, type PreflightItem,
} from './runtime-validation-readiness.ts';
import { phaseBHostBindingRules, type PhaseBStage } from './runtime-validation-host-binding.ts';
import { isTestLease, issueTestRuntimeValidationLease, leaseView, markLeaseRecoveryRequired, revokeLeaseExecution, type LeaseIssueResult } from './runtime-validation-lease.ts';

export interface RuntimeValidationAdmission {
  readonly runId: string;
  readonly nonce: string;
  readonly privateDataRoot: string;
  readonly limaHome: string;
  readonly evidenceOrigin: EvidenceOrigin;
  // r7 audit P1: the instance configuration digest verified by the preflight; VM creation must use exactly it.
  readonly vmConfigDigest: string;
}
export type AdmissionResult =
  | { readonly ok: true; readonly admission: RuntimeValidationAdmission }
  | { readonly ok: false; readonly stage: 'READINESS' | 'PRIVATE_ROOT' | 'GRANT'; readonly rules: readonly string[] };

const ADMITTED = new WeakSet<object>();
const PRODUCTION_ADMITTED = new WeakSet<object>();
// Stage 2B WP6-4A A2: host bindings admitted once; admission -> binding; lease -> binding; lease <-> backend (one each).
const ADMITTED_BINDINGS = new WeakSet<object>();
const ADMISSION_BINDINGS = new WeakMap<object, object>();
const LEASE_BINDINGS = new WeakMap<object, object>();
const LEASE_BACKENDS = new WeakMap<object, object>();
const BACKEND_LEASES = new WeakMap<object, object>();

export interface AdmissionInput {
  readonly grant: unknown;
  readonly evidence: unknown;
  readonly privateDataRoot: string;
  readonly limaHome: string;
  readonly repositoryRoot: string;
}
type RootCheck = (root: string, limaHome: string, repositoryRoot: string) => readonly string[];
const refused = (stage: 'READINESS' | 'PRIVATE_ROOT' | 'GRANT', rules: readonly string[]): AdmissionResult => Object.freeze({ ok: false as const, stage, rules: Object.freeze([...rules]) });

function admit(input: AdmissionInput, rootCheck: RootCheck, production: boolean): AdmissionResult {
  const readiness = evaluateReadiness(input.evidence, { allowTestOrigin: !production });
  if (readiness.decision !== 'GO') return refused('READINESS', [...readiness.rules, ...readiness.blocking.map((i: PreflightItem) => `not_verified:${i}`)]);
  // Evidence is for one run: evidence collected for another grant's run never admits this grant.
  if (runtimeValidationGrantState(input.grant) !== 'NOT_ISSUED' && (input.grant as { runId: string }).runId !== readiness.runId) return refused('READINESS', ['evidence_not_for_grant']);
  // Stage 2B WP6-4A A2: the Phase A host binding issued with this evidence (same origin, run, configuration digest and
  // grant nonce), admitted once. A production admission requires one; a TEST admission without one stays possible
  // (unchanged), and Phase B refuses it (host_binding_absent).
  const binding = hostBindingOfEvidence(input.evidence);
  const hb = phaseAHostBindingView(binding);
  if (hb !== undefined) {
    const grantNonce = runtimeValidationGrantState(input.grant) !== 'NOT_ISSUED' ? (input.grant as { nonce: string }).nonce : undefined;
    if (hb.origin !== readiness.origin || hb.runId !== readiness.runId || hb.vmConfigDigest !== readiness.vmConfigDigest || hb.limaHome !== input.limaHome) return refused('READINESS', ['host_binding_not_for_evidence']);
    if (grantNonce !== hb.nonce) return refused('READINESS', ['host_binding_not_for_grant']);
    if (ADMITTED_BINDINGS.has(binding as object)) return refused('READINESS', ['host_binding_already_admitted']);
  } else if (production) return refused('READINESS', ['host_binding_absent']);
  let root: readonly string[];
  try { root = rootCheck(input.privateDataRoot, input.limaHome, input.repositoryRoot); } catch { root = ['private_root_check_failed']; }
  if (!Array.isArray(root) || root.length > 0) return refused('PRIVATE_ROOT', Array.isArray(root) ? root : ['private_root_check_failed']);
  const claim = claimRuntimeValidationGrant(input.grant);
  if (!claim.ok) return refused('GRANT', [claim.rule]);
  const admission: RuntimeValidationAdmission = Object.freeze({ runId: claim.runId, nonce: claim.nonce, privateDataRoot: input.privateDataRoot, limaHome: input.limaHome, evidenceOrigin: readiness.origin as EvidenceOrigin,
    vmConfigDigest: readiness.vmConfigDigest });
  ADMITTED.add(admission);
  if (production) PRODUCTION_ADMITTED.add(admission);
  if (hb !== undefined) {
    ADMITTED_BINDINGS.add(binding as object);
    ADMISSION_BINDINGS.set(admission, binding as object);
  }
  return Object.freeze({ ok: true as const, admission });
}

// For tests only: TEST evidence is accepted and the root check is injected (tests cannot create a root outside the OS
// temporary directory). Its admissions are never production admissions.
export function admitRuntimeValidationCore(input: AdmissionInput, rootCheck: RootCheck): AdmissionResult {
  return admit(input, rootCheck, false);
}

// The production admission: no evidence and no root path from the caller. The evidence is collected here by the approved
// verifiers (origin VERIFIER only), the private data root is the one the grant was signed for, and the real
// checkPrivateRuntimeRoot runs on it.
export function admitRuntimeValidation(ctx: PreflightContext): AdmissionResult {
  const evidence = collectPreflightEvidence(ctx);
  const root = runtimeValidationGrantBindings(ctx.grant)?.expected.privateDataRoot ?? '';
  return admit({ grant: ctx.grant, evidence, privateDataRoot: root, limaHome: ctx.limaHome, repositoryRoot: ctx.repositoryRoot }, checkPrivateRuntimeRoot, true);
}

export function isAdmittedRuntimeValidation(v: unknown): v is RuntimeValidationAdmission {
  return typeof v === 'object' && v !== null && ADMITTED.has(v);
}
export function isProductionAdmission(v: unknown): boolean {
  return typeof v === 'object' && v !== null && PRODUCTION_ADMITTED.has(v);
}

// The production entry: the only place a Stage 2B VM could ever be created. Not implemented in this scope: it refuses
// every input before any VM, Lima or file operation; a non-admitted or test admission is named as such.
export function executeRuntimeValidation(admission: unknown): { readonly result: 'REFUSED'; readonly rules: readonly string[] } {
  const rules = !isAdmittedRuntimeValidation(admission) ? ['admission_absent'] : !isProductionAdmission(admission) ? ['admission_not_production'] : [];
  return Object.freeze({ result: 'REFUSED' as const, rules: Object.freeze([...rules, 'runtime_validation_entry_not_implemented']) });
}

// r7 audit P1: the check the (future) entry runs on the backend it will create the VM with, right before the creation.
// Empty = the backend is bound to exactly the configuration the admission verified, it still re-renders to that digest,
// and (for a production admission) its writer is an APPROVED writer. The bound backend itself repeats the digest check
// and reads the published file back at VM creation (createTrialVm, shared by LimaBackend and AsyncLimaBackend), so a later change refuses there too.
export function checkVmCreationBinding(admission: unknown, backend: unknown, configWriter?: unknown): readonly string[] {
  if (!isAdmittedRuntimeValidation(admission)) return Object.freeze(['admission_absent']);
  // Stage 2B WP0: the synchronous or the asynchronous backend, through the one shared view (limaBackendProvenance).
  const p = limaBackendProvenance(backend);
  if (p === undefined) return Object.freeze(['backend_not_lima']);
  const rules = [...instanceConfigBindingRules(p.configBinding, p, p.configWriterAuthority)];
  if (p.configBinding?.digest !== admission.vmConfigDigest) rules.push('vm_config_not_bound_to_admission');
  if (isProductionAdmission(admission) && !(isApprovedRuntimeValidationConfigWriter(configWriter) && limaBackendUsesConfigWriter(backend, configWriter))) rules.push('config_writer_not_approved');
  if (isProductionAdmission(admission) && !p.realTransport) rules.push('backend_not_real_transport');
  return Object.freeze([...new Set(rules)]);
}

// --- Post-execution acceptance (P0-2; WP7) ----------------------------------------------------------------------
// Delegates to runtime-validation-acceptance.ts. Only a PRODUCTION execution record could be accepted here, and only
// the (future, reviewed) production entry could issue one: none exists in this scope, so every input is NOT_ACCEPTED
// and, without an executed trial, every post-execution item stays NOT_RUN. A TEST record is refused here
// (execution_record_not_production). The production path always re-checks the integrity manifest (repositoryRoot).
export function acceptRuntimeValidation(executionRecord: unknown, _postEvidence?: unknown, options: { readonly repositoryRoot?: string } = {}): RuntimeValidationAcceptance {
  return evaluateRuntimeValidationAcceptance(executionRecord, { allowTest: false, ...(options.repositoryRoot === undefined ? {} : { repositoryRoot: options.repositoryRoot }) });
}

// --- Run lease (Stage 2B WP6-2, HD-0004; TEST only) ----------------------------------------------------------
// The only caller of the lease issuer (checked by test/boundary.test.ts). The admission is checked here (an issued
// admission of this module) and consumed before anything else, so one admission gives at most one lease attempt. A
// production admission is refused: no production lease issuer exists. The lease grants no execution, write or OS
// operation; nothing in src accepts its permits yet.
const LEASED_ADMISSIONS = new WeakSet<object>();

export function beginRuntimeValidationRun(admission: unknown, ctx: { readonly grant: unknown; readonly registry: unknown; readonly reading: unknown }): LeaseIssueResult {
  if (!isAdmittedRuntimeValidation(admission)) return Object.freeze({ ok: false as const, rules: Object.freeze(['admission_absent']) });
  if (LEASED_ADMISSIONS.has(admission)) return Object.freeze({ ok: false as const, rules: Object.freeze(['admission_already_leased']) });
  LEASED_ADMISSIONS.add(admission);
  if (isProductionAdmission(admission)) return Object.freeze({ ok: false as const, rules: Object.freeze(['production_lease_not_implemented']) });
  // Stage 2B WP6-4A A2: the TEST issue (the only call), then the lease takes over the admission's host binding.
  const issued = ((): LeaseIssueResult => {
    return issueTestRuntimeValidationLease({ grant: ctx?.grant, runId: admission.runId, nonce: admission.nonce, privateDataRoot: admission.privateDataRoot, limaHome: admission.limaHome,
      vmConfigDigest: admission.vmConfigDigest, registry: ctx?.registry, reading: ctx?.reading });
  })();
  const binding = ADMISSION_BINDINGS.get(admission);
  if (issued.ok && binding !== undefined) LEASE_BINDINGS.set(issued.lease, binding);
  return issued;
}

// Stage 2B WP6-4A A2 / A3: the host binding a lease took over (read only; undefined for none).
export function leaseHostBindingView(lease: unknown): PhaseAHostBindingView | undefined {
  return typeof lease === 'object' && lease !== null ? phaseAHostBindingView(LEASE_BINDINGS.get(lease)) : undefined;
}

// Stage 2B WP6-4A A2 (HD-0007): Phase B host binding at S4 (before the first Lima command), S7 (right before VM
// creation) and S10 (before deletion). Empty = the run's backend is bound to exactly the host facts Phase A verified for
// this lease, and the files still have the same identity and digest; the first backend that passes is the lease's only
// backend (and is no other lease's backend). Any rule fails closed on the lease: S4 / S7 -> CLEANUP_ONLY; S10 ->
// RECOVERY_REQUIRED (no deletion with an unverified CLI or Lima home). This is a check of TEST leases over injected
// fakes in this scope; it is not a production authority, and the (future) driver must call it together with
// checkVmCreationBinding (not enforceable statically before the driver exists).
export function checkPhaseBHostBinding(lease: unknown, backend: unknown, stage: PhaseBStage, configWriter?: unknown): readonly string[] {
  if (!isTestLease(lease)) return Object.freeze(['lease_not_issued']);
  const l = lease as object;
  const fail = (rules: readonly string[]): readonly string[] => {
    if (stage === 'S10') markLeaseRecoveryRequired(l, `host_binding_${rules[0]}`);
    else revokeLeaseExecution(l, `host_binding_${rules[0]}`);
    return Object.freeze([...rules]);
  };
  const view = phaseAHostBindingView(LEASE_BINDINGS.get(l));
  if (view === undefined) return fail(['host_binding_absent']);
  if (view.runId !== leaseView(l)?.runId) return fail(['host_binding_not_for_run']);
  const bound = LEASE_BACKENDS.get(l);
  if (bound !== undefined && bound !== backend) return fail(['backend_not_bound_to_lease']);
  if (typeof backend === 'object' && backend !== null && BACKEND_LEASES.has(backend) && BACKEND_LEASES.get(backend) !== l) return fail(['backend_bound_to_other_lease']);
  // A4: at S7 the backend's writer is also the writer bound to this lease (S5 permit).
  // WP6-4B1 (B1): at S7 the lease has published exactly one configuration at S6, with the bound digest, in the bound
  // directory, and the writer still reads it back unchanged (identity and content, through its own checks). Evaluated
  // only for the writer bound to this lease; another writer is already refused by config_writer_not_for_lease.
  const pub = publishedConfigOfLease(l);
  const published = stage !== 'S7' || !configWriterLeaseIs(configWriter, l) ? [] : pub === undefined ? ['config_not_published'] : [
    ...(pub.digest !== view.vmConfigDigest ? ['published_config_digest_mismatch'] : []),
    ...(pub.path !== `${view.configDir}/${pub.vmName}.yaml` ? ['published_config_not_in_bound_dir'] : []),
    ...((configWriter as { publishedDigest(f: string): string | undefined }).publishedDigest(pub.path) !== pub.digest ? ['published_config_changed'] : []),
  ];
  const rules = [...phaseBHostBindingRules(view, backend, stage, configWriter), ...(stage === 'S7' && !configWriterLeaseIs(configWriter, l) ? ['config_writer_not_for_lease'] : []), ...published];
  if (rules.length > 0) return fail(rules);
  if (bound === undefined) {
    LEASE_BACKENDS.set(l, backend as object);
    BACKEND_LEASES.set(backend as object, l);
  }
  return Object.freeze([]);
}
