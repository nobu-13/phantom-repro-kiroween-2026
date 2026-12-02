// S1 Protected target detection (design.md §2.2, §4.2 S1; HD-G-01).
// Evaluates the Candidate file manifest only. The Candidate filesystem is never read.
// Only the dedicated PHANTOM REPRO namespace is reserved; general application paths are not.
import type { Candidate } from '../contracts/artifacts.ts';
import { FindingCollector } from './common.ts';
import type { GateResult, VerificationInput } from './types.ts';

export const PROTECTED_NAMESPACE_ROOT = '.phantom-repro';

// Closed list of reserved namespaces (protected target → path segments under .phantom-repro/).
export const PROTECTED_NAMESPACES = Object.freeze([
  Object.freeze({ target: 'ReproContract', segment: 'contract' }),
  Object.freeze({ target: 'Verifier', segment: 'verifier' }),
  Object.freeze({ target: 'ApprovalRecord', segment: 'approvals' }),
  Object.freeze({ target: 'RunRecord', segment: 'runs' }),
  Object.freeze({ target: 'EvidencePolicy', segment: 'evidence-policy' }),
] as const);

// Normalized relative POSIX path segments: "." and empty segments removed.
// Core-1 path validation already rejects absolute paths, backslashes, drive prefixes and "..".
export function normalizedSegments(path: string): readonly string[] {
  return path.split('/').filter((segment) => segment !== '' && segment !== '.');
}

// ASCII-only case folding (A–Z → a–z). Used only for comparison; the original path is kept.
// The reserved names are fixed ASCII, so aliases such as ".PHANTOM-REPRO/Verifier/" are reserved too,
// which avoids collisions on case-insensitive file systems. Non-ASCII characters are not folded.
export function asciiFold(value: string): string {
  return value.replace(/[A-Z]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 32));
}

// Path-segment-aware prefix comparison against the closed namespace list. No substring matching.
export function protectedTargetOf(path: string): (typeof PROTECTED_NAMESPACES)[number]['target'] | undefined {
  const segments = normalizedSegments(path).map(asciiFold);
  if (segments[0] !== PROTECTED_NAMESPACE_ROOT || segments.length < 2) return undefined;
  return PROTECTED_NAMESPACES.find((namespace) => namespace.segment === segments[1])?.target;
}

export function runS1(input: VerificationInput, collector: FindingCollector): GateResult {
  const candidate: Candidate = input.candidate;
  candidate.files.forEach((file, index) => {
    if (protectedTargetOf(file.path) === undefined) return;
    collector.add({
      kind: 'FAIL_EVIDENCE',
      reasonCode: 'contract_tampering_detected',
      cells: ['P0', 'P1'],
      // The original path is kept as evidence. It is a path in the PHANTOM REPRO reserved namespace.
      references: [
        { source: 'candidate', index, locator: `/files/${index}/path`, rule: 'reserved_protected_namespace', subjectPath: file.path },
      ],
    });
  });
  return collector.result([
    'S1 evaluates the Candidate file manifest only; the Candidate filesystem is not inspected.',
    'A digest mismatch alone is never treated as tampering.',
    'Reserved names are compared after ASCII case folding; non-ASCII characters are not folded.',
  ]);
}
