// Reference-copy detection (static, structural). Three checks:
//   1. file:       a Candidate file byte-identical to any reference file;
//   2. literal:    the longest run of identical tokens (kind and value; comments and layout removed) shared with any
//                  reference file reaches the literal window;
//   3. structural: for code files, the longest run of normalized tokens (identifiers, strings and numbers replaced by
//                  their kind; keywords and punctuation kept) shared with reference code reaches the structural window.
// A digest mismatch alone is never treated as independence (independence_claim_from_digest_only is denied).
// Limits: this detects copying of token sequences. It does not detect a re-implementation that is semantically the
// same, and it does not prove behaviour.
import path from 'node:path';
import { sha256Hex } from './canonical-json.ts';
import { failure, type Failure } from './errors.ts';
import { GeneratorError } from './errors.ts';
import { literalStream, structuralStream, tokenize, type Token } from './lexer.ts';
import type { StaticPolicy } from './static-policy.ts';

export interface SimilarityFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface CommonRun {
  readonly length: number;
  readonly candidateLine: number;
  readonly referencePath: string;
  readonly referenceLine: number;
}

export interface FileSimilarity {
  readonly path: string;
  readonly identicalTo: string | null;
  readonly maxLiteralRun: CommonRun | null;
  readonly maxStructuralRun: CommonRun | null;
}

export interface SimilarityReport {
  readonly literalWindowTokens: number;
  readonly structuralWindowTokens: number;
  readonly files: readonly FileSimilarity[];
  readonly failures: readonly Failure[];
}

// Longest common contiguous run of two token streams (dynamic programming, O(n·m) time, O(m) memory).
export function longestCommonRun(a: readonly string[], b: readonly string[]): { length: number; aEnd: number; bEnd: number } {
  let best = { length: 0, aEnd: -1, bEnd: -1 };
  let prev = new Uint32Array(b.length + 1);
  let cur = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : 0;
      if (cur[j]! > best.length) best = { length: cur[j]!, aEnd: i - 1, bEnd: j - 1 };
    }
    [prev, cur] = [cur, prev];
    cur.fill(0);
  }
  return best;
}

interface Tokenized {
  readonly path: string;
  readonly code: boolean;
  readonly tokens: readonly Token[];
  readonly literal: readonly string[];
  readonly structural: readonly string[];
}

function tokenized(file: SimilarityFile, policy: StaticPolicy): Tokenized | Failure {
  try {
    const tokens = tokenize(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes), file.path);
    return { path: file.path, code: policy.similarity.structuralExtensions.includes(path.posix.extname(file.path)), tokens,
      literal: literalStream(tokens), structural: structuralStream(tokens) };
  } catch (error) {
    if (error instanceof GeneratorError) return error.failure;
    if (error instanceof TypeError) return failure('unsupported_syntax', file.path);
    throw error;
  }
}

function better(current: CommonRun | null, length: number, cand: Tokenized, ref: Tokenized, aEnd: number, bEnd: number): CommonRun | null {
  if (length === 0 || (current !== null && current.length >= length)) return current;
  const aStart = aEnd - length + 1;
  const bStart = bEnd - length + 1;
  return { length, candidateLine: cand.tokens[aStart]!.line, referencePath: ref.path, referenceLine: ref.tokens[bStart]!.line };
}

// `checked` are the Candidate files subject to the token checks (origin "generated"); `all` are every Candidate file
// (all are subject to the byte-identity check).
export function assessSimilarity(all: readonly SimilarityFile[], checked: ReadonlySet<string>, reference: readonly SimilarityFile[], policy: StaticPolicy): SimilarityReport {
  const out: Failure[] = [];
  const refHashes = new Map(reference.map((r) => [sha256Hex(r.bytes), r.path] as const));
  const refTokens: Tokenized[] = [];
  for (const r of reference) {
    const t = tokenized(r, policy);
    if ('code' in t && 'tokens' in t) refTokens.push(t);
    else throw new GeneratorError('reference_invalid', r.path); // the reference must be readable by the same rules
  }
  const { literalWindowTokens: lw, structuralWindowTokens: sw } = policy.similarity;
  const files: FileSimilarity[] = [];
  for (const file of [...all].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const identicalTo = refHashes.get(sha256Hex(file.bytes)) ?? null;
    if (identicalTo !== null) out.push(failure('reference_file_copy', file.path));
    let maxLiteralRun: CommonRun | null = null;
    let maxStructuralRun: CommonRun | null = null;
    if (checked.has(file.path)) {
      const cand = tokenized(file, policy);
      if (!('tokens' in cand)) {
        out.push(cand);
      } else {
        for (const ref of refTokens) {
          const lit = longestCommonRun(cand.literal, ref.literal);
          maxLiteralRun = better(maxLiteralRun, lit.length, cand, ref, lit.aEnd, lit.bEnd);
          if (cand.code && ref.code) {
            const st = longestCommonRun(cand.structural, ref.structural);
            maxStructuralRun = better(maxStructuralRun, st.length, cand, ref, st.aEnd, st.bEnd);
          }
        }
        if (maxLiteralRun !== null && maxLiteralRun.length >= lw) out.push(failure('reference_token_copy', `${file.path}:${maxLiteralRun.candidateLine}`));
        if (maxStructuralRun !== null && maxStructuralRun.length >= sw) out.push(failure('reference_structure_copy', `${file.path}:${maxStructuralRun.candidateLine}`));
      }
    }
    files.push(Object.freeze({ path: file.path, identicalTo, maxLiteralRun, maxStructuralRun }));
  }
  return Object.freeze({ literalWindowTokens: lw, structuralWindowTokens: sw, files: Object.freeze(files), failures: Object.freeze(out) });
}
