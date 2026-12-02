// Stage 2A (G-01, G-02): whether a ReproContract can be run by this Runner at all, decided before any VM exists.
//   - engagement methodId: the existing preflight (method-consistency.ts, HD-B2P-02) is reused unchanged;
//   - every observable names an extractor of the closed registry (design.md §9.1).
// A contract that fails is refused; it is never adjusted to fit. Task A semantics are not changed: the contract still
// has to pass validateReproContract first.
import { isExtractorId } from './candidate-extractors.ts';
import { checkEngagementMethodConsistency } from './method-consistency.ts';

export type ContractCompatibility = { readonly ok: true } | { readonly ok: false; readonly rules: readonly string[] };

export function checkRunnerContractCompatibility(runtimeProfile: unknown, reproContract: unknown): ContractCompatibility {
  const method = checkEngagementMethodConsistency(runtimeProfile, reproContract);
  const rules: string[] = [];
  if (!method.ok) rules.push(...method.rules);
  const contract = method.ok ? method.reproContract : method.reproContract;
  if (contract !== undefined) {
    if (contract.observables.length === 0) rules.push('contract_without_observables');
    for (const observable of contract.observables)
      if (!isExtractorId(observable.extractorId)) rules.push(`extractor_not_in_registry:${observable.observableId}`);
  }
  return rules.length === 0 ? Object.freeze({ ok: true as const }) : Object.freeze({ ok: false as const, rules: Object.freeze(rules) });
}
