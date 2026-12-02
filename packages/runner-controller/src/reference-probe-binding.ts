// HD-0027 WP-B (REFERENCE_PROBE_CORE_CODE_ONLY): the Integrity Binding of the one Reference Probe. Pure data.
// One canonical record, and its digest, that names everything the probe depends on:
//   case             Case Digest (case-digest/v3) and Repro Contract Digest
//   harness          the HD-0026-a limited acceptance and the three accepted harness SHA-256
//   reference        the reference application snapshot (referenceAppSnapshotDigest) and its entry
//   targetArtifact   the TargetArtifactManifest digest of the 4.0.0 dependency
//   r1Bundle         the R1 Reference Bundle digest
//   scenario         ctl-plain: file SHA-256, input digest, size
//   trial / plan     the selected draft trial and the Reference Probe Plan digest (and the draft it came from)
//   runtime          Node.js 26.13.0 (archive SHA-256), Lima 2.2.1, the guest image SHA-256, vz, one fresh VM per trial
//   guestAgentDigest the guest Agent tree digest (guest-agent-tree/v1; the Agent is outside eim-v2, so it is bound alone)
//   integrity        the Execution Integrity Manifest v2 digest (eim-v2 only; eim-v3 and v1 are refused)
// Existing digests keep their meaning: they are copied, never recomputed under another rule. The values that need file
// reads (eim-v2, the Agent tree) are supplied by the caller and only checked for form here; this module reads nothing.
// The binding grants nothing: executionPermission stays NOT_GRANTED.
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { LIMA_VERSION } from './lima-command.ts';
import { HD_0026_A_HARNESS_ACCEPTANCE, REFERENCE_PROBE_PURPOSE, checkReferenceProbePlan, type ReferenceProbePlan } from './reference-probe-plan.ts';
import { GUEST_IMAGE_ARTIFACT } from './runtime-guest-artifact.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const REFERENCE_PROBE_BINDING_FORMAT = 'phantom-repro/reference-probe-binding/v1' as const;
export const REFERENCE_PROBE_OPERATION = 'REFERENCE_PROBE_1TRIAL' as const;

// The runtime the probe is bound to, from the existing pins (runtime-pin.ts, lima-command.ts, runtime-guest-artifact.ts).
export const REFERENCE_PROBE_RUNTIME_PIN = Object.freeze({
  nodeVersion: NODE_RUNTIME_PIN.version,
  nodeArchiveSha256: NODE_RUNTIME_PIN.sha256,
  limaVersion: LIMA_VERSION,
  guestImageSha256: GUEST_IMAGE_ARTIFACT.sha256,
  vmType: 'vz',
  trialModel: 'FRESH_VM_PER_TRIAL',
} as const);

export const REFERENCE_PROBE_BINDING_RULES = Object.freeze([
  'input_invalid',
  'plan_not_issued',
  'plan_digest_mismatch',
  'harness_not_accepted',
  'integrity_digest_malformed',
  'integrity_digest_v1_not_accepted',
  'integrity_manifest_version_confusion',
  'guest_agent_digest_invalid',
  'binding_not_canonical',
  'binding_digest_mismatch',
  'binding_content_mismatch',
] as const);
export type ReferenceProbeBindingRule = (typeof REFERENCE_PROBE_BINDING_RULES)[number];

export interface ReferenceProbeBindingInput {
  readonly plan: ReferenceProbePlan;
  readonly planDigest: string;
  // `eim-v2:sha256:<hex>` of the audited tree (code-integrity.ts snapshotExecutionContext).
  readonly integrityManifestDigest: string;
  // `sha256:<hex>` of the guest Agent tree (code-integrity.ts guestAgentDigestOf / readGuestAgentTree).
  readonly guestAgentDigest: string;
}

export interface ReferenceProbeBinding {
  readonly format: typeof REFERENCE_PROBE_BINDING_FORMAT;
  readonly operation: typeof REFERENCE_PROBE_OPERATION;
  readonly purpose: typeof REFERENCE_PROBE_PURPOSE;
  readonly executionPermission: 'NOT_GRANTED';
  readonly case: ReferenceProbePlan['case'];
  readonly harness: {
    readonly acceptance: { readonly decisionId: string; readonly result: string; readonly authoredBy: string; readonly licenseSpdx: string; readonly scenarios: readonly string[] };
    readonly files: readonly { readonly path: string; readonly sha256: string }[];
  };
  readonly referenceSnapshot: ReferenceProbePlan['reference'];
  readonly targetArtifact: ReferenceProbePlan['targetArtifact'];
  readonly r1Bundle: ReferenceProbePlan['bundle'];
  readonly scenario: ReferenceProbePlan['scenario'];
  readonly trial: ReferenceProbePlan['trial'];
  readonly probePlan: { readonly format: string; readonly planDigest: string; readonly draftPlanDigest: string };
  readonly limits: ReferenceProbePlan['limits'];
  readonly runtime: typeof REFERENCE_PROBE_RUNTIME_PIN;
  readonly guestAgentDigest: string;
  readonly integrityManifestDigest: string;
}

export type ReferenceProbeBindingResult =
  | { readonly ok: true; readonly binding: ReferenceProbeBinding; readonly bindingDigest: string }
  | { readonly ok: false; readonly rules: readonly ReferenceProbeBindingRule[] };

const EIM_V2 = /^eim-v2:sha256:[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const refuse = (rules: Iterable<ReferenceProbeBindingRule>): ReferenceProbeBindingResult => {
  const set = new Set(rules);
  return Object.freeze({ ok: false as const, rules: Object.freeze(REFERENCE_PROBE_BINDING_RULES.filter((r) => set.has(r))) });
};

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

// eim-v2 only. A v1 code digest or a Candidate eim-v3 digest is never accepted in its place.
export type ProbeIntegrityDigestRule = 'integrity_digest_malformed' | 'integrity_digest_v1_not_accepted' | 'integrity_manifest_version_confusion';
export function checkProbeIntegrityDigest(value: unknown): readonly ProbeIntegrityDigestRule[] {
  if (typeof value === 'string' && EIM_V2.test(value)) return [];
  if (typeof value === 'string' && value.startsWith('eim-v3:')) return ['integrity_manifest_version_confusion'];
  if (typeof value === 'string' && DIGEST.test(value)) return ['integrity_digest_v1_not_accepted'];
  return ['integrity_digest_malformed'];
}

export function bindReferenceProbe(input: ReferenceProbeBindingInput): ReferenceProbeBindingResult {
  if (!isPlainDataRecord(input as unknown) || Object.keys(input).sort().join(',') !== 'guestAgentDigest,integrityManifestDigest,plan,planDigest') return refuse(['input_invalid']);
  const rules = new Set<ReferenceProbeBindingRule>();
  for (const r of checkReferenceProbePlan(input.plan, input.planDigest)) rules.add(r as ReferenceProbeBindingRule);
  for (const r of checkProbeIntegrityDigest(input.integrityManifestDigest)) rules.add(r);
  if (typeof input.guestAgentDigest !== 'string' || !DIGEST.test(input.guestAgentDigest)) rules.add('guest_agent_digest_invalid');
  if (rules.size > 0) return refuse(rules);
  const p = input.plan;
  const a = HD_0026_A_HARNESS_ACCEPTANCE;
  if (p.harness.acceptanceDecisionId !== a.decisionId || canonicalJson(p.harness.files) !== canonicalJson(a.files)) return refuse(['harness_not_accepted']);
  const binding: ReferenceProbeBinding = {
    format: REFERENCE_PROBE_BINDING_FORMAT,
    operation: REFERENCE_PROBE_OPERATION,
    purpose: REFERENCE_PROBE_PURPOSE,
    executionPermission: 'NOT_GRANTED',
    case: { ...p.case },
    harness: {
      acceptance: { decisionId: a.decisionId, result: a.result, authoredBy: a.authoredBy, licenseSpdx: a.licenseSpdx, scenarios: [...a.scenarios] },
      files: p.harness.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
    },
    referenceSnapshot: { ...p.reference },
    targetArtifact: { ...p.targetArtifact },
    r1Bundle: { ...p.bundle },
    scenario: { ...p.scenario },
    trial: { ...p.trial },
    probePlan: { format: p.format, planDigest: input.planDigest, draftPlanDigest: p.draft.planDigest },
    limits: { ...p.limits },
    runtime: { ...REFERENCE_PROBE_RUNTIME_PIN },
    guestAgentDigest: input.guestAgentDigest,
    integrityManifestDigest: input.integrityManifestDigest,
  };
  const bindingDigest = canonicalSha256Digest(binding);
  if (bindingDigest === undefined) return refuse(['binding_not_canonical']);
  return Object.freeze({ ok: true as const, binding: deepFreeze(binding), bindingDigest });
}

// Recomputes the binding from the same inputs and compares content and digest. A changed field of the record (or a
// record of another plan, Agent tree or code tree) is refused; nothing in the record is trusted on its own.
export function verifyReferenceProbeBinding(binding: unknown, bindingDigest: unknown, input: ReferenceProbeBindingInput): readonly ReferenceProbeBindingRule[] {
  const again = bindReferenceProbe(input);
  if (!again.ok) return again.rules;
  const rules: ReferenceProbeBindingRule[] = [];
  if (canonicalSha256Digest(binding) !== again.bindingDigest) rules.push('binding_content_mismatch');
  if (bindingDigest !== again.bindingDigest) rules.push('binding_digest_mismatch');
  return Object.freeze(rules);
}
