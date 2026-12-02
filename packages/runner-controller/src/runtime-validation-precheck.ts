// Stage 2B WP6-3 (HD-0005): the non-authorizing host precheck for RUNTIME_VALIDATION_1VM (WP6-0 §5.3).
//
// Purpose: lets the human check the L4 host preparation (Node archive verification, Lima CLI, guest image, Lima home,
// VM limit, network isolation of the configuration that would be rendered) without a grant. A read-only leaf: it
// imports only the shared read-only host checks (lima-host-checks.ts), the pinned artifacts (runtime-guest-artifact.ts),
// the code limits (runtime-validation-authorization.ts) and the designated Lima-home pattern (private-runtime-root.ts).
// It imports no readiness, entry, admission, lease, registry, backend, transport, config writer, OS adapter, testing
// helper or node: module, and does no I/O of its own.
//
// It authorizes nothing:
//   - PRECHECK_PASSED is a host fact, not readiness GO, not evidence, not an admission, a lease or a permit.
//   - The result is a plain frozen object: it is never in the readiness ISSUED_EVIDENCE set, so evaluateReadiness
//     refuses it (evidence_not_issued) and the admission refuses it; no src module consumes it (boundary-checked).
//   - It never runs Lima, never writes, never touches a VM, a guest or the network. Kiro never runs it against a real
//     Lima home, CLI, image or archive: the tests use fresh OS temporary directories and synthetic pins only.
//   - No private data root is given or read here (private_root is not a precheck item).
//
// precheckRuntimeValidationHost uses the approved pins only. No Lima CLI pin exists (HDR-07), so lima_binary is never
// VERIFIED and the result is PRECHECK_FAILED until the human provides a reviewed pin. precheckRuntimeValidationHostCore
// takes an environment; any environment other than the module's approved one is reported as SYNTHETIC.
import { LIMA_BINARY_SHA256_PIN, guestImageRules, limaBinaryRules, precheckLimaHomeRules, renderedInstanceConfigCheck, vmLimitRules } from './lima-host-checks.ts';
import { LIMA_HOME_PATTERN } from './private-runtime-root.ts';
import { GUEST_IMAGE_ARTIFACT, runtimeArchiveReadiness } from './runtime-guest-artifact.ts';
import type { RuntimeVerification } from './runtime-pin.ts';
import { STAGE_2B_APPROVED_LIMITS } from './runtime-validation-authorization.ts';

export const PRECHECK_ITEMS = Object.freeze(['node_archive', 'lima_binary', 'guest_image', 'lima_home', 'vm_limit', 'network_isolation_configured'] as const);
export type PrecheckItem = (typeof PRECHECK_ITEMS)[number];
export type PrecheckItemStatus = 'VERIFIED' | 'NOT_VERIFIED';
export interface PrecheckItemResult { readonly item: PrecheckItem; readonly status: PrecheckItemStatus; readonly basis: string }
export interface HostPrecheckResult {
  readonly kind: 'HOST_PRECHECK';
  readonly status: 'PRECHECK_PASSED' | 'PRECHECK_FAILED';
  readonly environment: 'APPROVED' | 'SYNTHETIC';
  readonly authorizes: 'NOTHING';
  readonly items: readonly PrecheckItemResult[];
}
// Paths given by the operator (not authority). Every one is re-checked on the file system.
export interface HostPrecheckContext {
  readonly repositoryRoot: string;
  readonly limaCliPath: string;
  readonly imagePath: string;
  readonly limaHome: string;
  readonly runtimeVerification: RuntimeVerification | undefined;
  readonly runtimeProfile: unknown;
}
export interface PrecheckEnvironment {
  readonly limaBinarySha256: string | undefined;
  readonly guestImageSha256: string;
  readonly nodeArchive: (verification: RuntimeVerification | undefined, runtimeProfile: unknown) => { readonly ok: boolean; readonly basis: string };
  readonly designatedLimaHome: (dir: string) => boolean;
  readonly limits: { readonly maxVms: number; readonly maxTrials: number };
}

const APPROVED_ENVIRONMENT: PrecheckEnvironment = Object.freeze({
  limaBinarySha256: LIMA_BINARY_SHA256_PIN,
  guestImageSha256: GUEST_IMAGE_ARTIFACT.sha256,
  nodeArchive: (verification: RuntimeVerification | undefined, runtimeProfile: unknown) => {
    const r = runtimeArchiveReadiness(verification, runtimeProfile);
    return r.status === 'MET' ? { ok: true, basis: `archive ${r.sha256} verified offline` } : { ok: false, basis: r.status === 'UNMET_HUMAN_PREREQUISITE' ? r.rule : r.rules.join(',') };
  },
  designatedLimaHome: (dir: string) => LIMA_HOME_PATTERN.test(dir),
  limits: STAGE_2B_APPROVED_LIMITS,
});

const passed = (item: PrecheckItem, basis: string): PrecheckItemResult => Object.freeze({ item, status: 'VERIFIED' as const, basis });
const failed = (item: PrecheckItem, basis: string): PrecheckItemResult => Object.freeze({ item, status: 'NOT_VERIFIED' as const, basis });
const fromRules = (item: PrecheckItem, rules: readonly string[], ok: string): PrecheckItemResult => (rules.length === 0 ? passed(item, ok) : failed(item, rules.join(',')));
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export function precheckRuntimeValidationHostCore(ctx: HostPrecheckContext, env: PrecheckEnvironment): HostPrecheckResult {
  const c = (typeof ctx === 'object' && ctx !== null ? ctx : {}) as Partial<HostPrecheckContext>;
  const guard = (item: PrecheckItem, f: () => PrecheckItemResult): PrecheckItemResult => { try { return f(); } catch { return failed(item, 'precheck_failed'); } };
  const items: PrecheckItemResult[] = [
    guard('node_archive', () => { const r = env.nodeArchive(c.runtimeVerification, c.runtimeProfile); return r.ok === true ? passed('node_archive', r.basis) : failed('node_archive', r.basis); }),
    guard('lima_binary', () => (str(c.limaCliPath) ? fromRules('lima_binary', limaBinaryRules(c.limaCliPath, env.limaBinarySha256), 'Lima CLI equals the pin') : failed('lima_binary', 'lima_cli_path_absent'))),
    guard('guest_image', () => (str(c.imagePath) ? fromRules('guest_image', guestImageRules(c.imagePath, env.guestImageSha256), 'image equals the pin') : failed('guest_image', 'image_path_absent'))),
    guard('lima_home', () => (str(c.limaHome) && str(c.repositoryRoot) ? fromRules('lima_home', precheckLimaHomeRules(c.limaHome, c.repositoryRoot, env.designatedLimaHome(c.limaHome)), 'designated private Lima home without instance') : failed('lima_home', 'lima_home_absent'))),
    guard('vm_limit', () => (str(c.limaHome) ? fromRules('vm_limit', vmLimitRules(env.limits, c.limaHome), 'one VM, one trial; no trial VM in the Lima home') : failed('vm_limit', 'lima_home_absent'))),
    guard('network_isolation_configured', () => {
      if (!str(c.imagePath)) return failed('network_isolation_configured', 'image_path_absent');
      const r = renderedInstanceConfigCheck(c.imagePath);
      return r.rules.length === 0 && r.digest !== undefined ? passed('network_isolation_configured', `rendered instance configuration ${r.digest}`) : failed('network_isolation_configured', r.rules.join(','));
    }),
  ];
  return Object.freeze({
    kind: 'HOST_PRECHECK' as const,
    status: items.every((i) => i.status === 'VERIFIED') ? ('PRECHECK_PASSED' as const) : ('PRECHECK_FAILED' as const),
    environment: env === APPROVED_ENVIRONMENT ? ('APPROVED' as const) : ('SYNTHETIC' as const),
    authorizes: 'NOTHING' as const,
    items: Object.freeze(items),
  });
}

// The precheck with the approved pins only.
export function precheckRuntimeValidationHost(ctx: HostPrecheckContext): HostPrecheckResult {
  return precheckRuntimeValidationHostCore(ctx, APPROVED_ENVIRONMENT);
}
