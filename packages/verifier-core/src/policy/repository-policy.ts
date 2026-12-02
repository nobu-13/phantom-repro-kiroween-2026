// Current implementation authorization / repository policy, kept separate from artifact validity.
// A RuntimeProfile with measuredPassEnabled=true is structurally valid (see validateRuntimeProfile),
// but under the current repository policy it is not usable: the engagement and change-application acquisition
// methods are not implemented or verified (requirements.md §3.2, TA-REQ-27, design.md §5.6).
// Task B/C may supply a different, human-approved policy after those methods are verified.
import type { RuntimeProfile } from '../contracts/artifacts.ts';

export interface RepositoryPolicy {
  readonly policyId: string;
  readonly measuredPassAllowed: boolean;
}

// Mirrors the current implementation authorization (prep-policy.json scope). It is not part of the
// Verifier policy digest (see verifier-policy.ts): authorization and verification semantics stay separate.
export const CURRENT_REPOSITORY_POLICY: RepositoryPolicy = Object.freeze({
  policyId: 'TASK_A_CORE_2_GATES_ONLY',
  measuredPassAllowed: false,
});

export type RuntimeProfileUsability =
  | { readonly usable: true }
  | { readonly usable: false; readonly rule: 'measured_pass_not_allowed_by_repository_policy' };

// Takes a RuntimeProfile that already passed validateRuntimeProfile. This is not a verdict.
export function checkRuntimeProfileUsability(
  profile: Pick<RuntimeProfile, 'measuredPassEnabled'>,
  policy: RepositoryPolicy = CURRENT_REPOSITORY_POLICY,
): RuntimeProfileUsability {
  if (profile.measuredPassEnabled && !policy.measuredPassAllowed)
    return Object.freeze({ usable: false as const, rule: 'measured_pass_not_allowed_by_repository_policy' as const });
  return Object.freeze({ usable: true as const });
}
