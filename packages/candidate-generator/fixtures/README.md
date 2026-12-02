# Candidate Generator fixtures (synthetic, static data)

Everything here was written by hand for PHANTOM REPRO Stage 1 under Human Decision D1 (2026-11-09). It is data. Nothing
here is executed, imported, required or evaluated by the generator, its tests or admission.

| Path | Content |
|---|---|
| `reference/candy-counter-synthetic/reference.json` | Reference definition: identity, provenance, package versions, consumer, dependency declarations, bug scenario, expected observations, file inventory with SHA-256 |
| `reference/candy-counter-synthetic/lib/candy-counter-1.0.0/index.js` | Invented library version with the defect |
| `reference/candy-counter-synthetic/lib/candy-counter-1.1.0/index.js` | Invented library version with the fix |
| `reference/candy-counter-synthetic/consumer/trick-or-treat-tally.js` | Invented consumer of the library |
| `requests/candy-counter-phantom.request.json` | Exact generation request (v1) for this reference |
| `config/candidate-static-policy.v1.json` | Pinned static policy (SHA-256 fixed in `src/static-policy.ts`) |

## The synthetic case

- `candy-counter` and `trick-or-treat-tally` are not real npm packages. The defect is invented and is not a reproduced
  production defect.
- 1.0.0: `createCounter().add(item)` adds `item.candies.length`. A wrapper-only candy (an item without a `candies` list)
  makes it throw a TypeError; the count keeps the value it had before that item.
- 1.1.0: a wrapper-only candy counts as one candy.
- `scenario-wrapper-only-candy`: 5 + 7 candies, then one wrapper-only candy. Expected (hand-derived, not measured):
  1.0.0 threw / 12 / error, 1.1.0 no throw / 13 / ok.
- `scenario-plain-bag`: 3 + 4 candies. Expected 7 / ok on both versions (neutral control).

## Changing a fixture

A changed byte changes the reference snapshot digest, the package digests and the golden values in the tests. Recompute
digests with the package functions (`packageArtifactDigest`, `scenarioInputDigest`, `referenceSnapshotDigest`, Task A
`computeArtifactDigest`) and review the change. The static policy is code-reviewed data: changing it requires changing
`STATIC_POLICY_SHA256` in `src/static-policy.ts`.
