// The fixed static policy (fixtures/config/candidate-static-policy.v1.json). The bytes are pinned by SHA-256: a
// changed policy is refused instead of silently weakening the checks. The caller passes the bytes; this module does
// no I/O.
import { sha256Hex } from './canonical-json.ts';
import { GeneratorError } from './errors.ts';
import { PACKAGE_NAME, Reader, decodeUtf8, parseJsonObject, pointer } from './schema.ts';

export const STATIC_POLICY_FILE = 'config/candidate-static-policy.v1.json';
export const STATIC_POLICY_SHA256 = 'faf2788774e07ed3e4a4f244ad7b375140dd72cf6f568114457736ebce17006a';

export interface StaticPolicy {
  readonly sha256: string;
  readonly candidateFiles: { readonly allowedExtensions: readonly string[]; readonly maxFiles: number; readonly maxFileBytes: number; readonly maxTotalBytes: number };
  readonly inputTrees: { readonly maxFiles: number; readonly maxFileBytes: number; readonly maxTotalBytes: number; readonly maxDepth: number };
  readonly imports: { readonly allowedBuiltinModules: readonly string[]; readonly allowedImportMetaMembers: readonly string[]; readonly allowedProcessMembers: readonly string[] };
  readonly forbiddenIdentifiers: ReadonlySet<string>;
  readonly sensitivePathSegments: ReadonlySet<string>;
  readonly sensitivePathSegmentPrefixes: readonly string[];
  readonly sensitiveFileSuffixes: readonly string[];
  readonly protectedLiteralFragments: readonly string[];
  readonly referenceLiteralFragments: readonly string[];
  readonly packageJson: { readonly allowedKeys: ReadonlySet<string>; readonly requiredType: string };
  readonly similarity: { readonly literalWindowTokens: number; readonly structuralWindowTokens: number; readonly structuralExtensions: readonly string[] };
}

// Policies returned by loadStaticPolicy with the pinned SHA-256. The Phantom Engine accepts only these.
const PINNED_POLICIES = new WeakSet<object>();
export function isPinnedStaticPolicy(value: unknown): value is StaticPolicy {
  return typeof value === 'object' && value !== null && PINNED_POLICIES.has(value);
}

export function loadStaticPolicy(bytes: Uint8Array, expectedSha256: string = STATIC_POLICY_SHA256): StaticPolicy {
  const sha256 = sha256Hex(bytes);
  if (sha256 !== expectedSha256) throw new GeneratorError('static_policy_mismatch', STATIC_POLICY_FILE);
  const r = new Reader('static_policy_mismatch');
  const root = r.record(parseJsonObject(decodeUtf8(bytes, 'static_policy_mismatch', STATIC_POLICY_FILE), 'static_policy_mismatch', STATIC_POLICY_FILE), '',
    ['policyFormat', 'notice', 'candidateFiles', 'inputTrees', 'imports', 'forbiddenIdentifiers', 'sensitivePathSegments',
      'sensitivePathSegmentPrefixes', 'sensitiveFileSuffixes', 'protectedLiteralFragments', 'referenceLiteralFragments', 'packageJson', 'similarity']);
  r.literal(root.policyFormat, '/policyFormat', 'phantom-repro/candidate-static-policy/v1');
  r.stringList(root.notice, '/notice', 1, 8);
  const limits = (value: unknown, at: string, extra: readonly string[]) => r.record(value, at, ['maxFiles', 'maxFileBytes', 'maxTotalBytes', ...extra]);
  const cf = limits(root.candidateFiles, '/candidateFiles', ['allowedExtensions']);
  const it = limits(root.inputTrees, '/inputTrees', ['maxDepth']);
  const im = r.record(root.imports, '/imports', ['allowedBuiltinModules', 'allowedImportMetaMembers', 'allowedProcessMembers']);
  const pj = r.record(root.packageJson, '/packageJson', ['allowedKeys', 'requiredType']);
  const si = r.record(root.similarity, '/similarity', ['literalWindowTokens', 'structuralWindowTokens', 'structuralExtensions']);
  const int = (rec: Readonly<Record<string, unknown>>, key: string, at: string, min: number, max: number) => r.safeInteger(rec[key], pointer(at, key), min, max);
  const policy: StaticPolicy = Object.freeze({
    sha256,
    candidateFiles: Object.freeze({
      allowedExtensions: r.stringList(cf.allowedExtensions, '/candidateFiles/allowedExtensions', 1, 8, /^\.[a-z]+$/),
      maxFiles: int(cf, 'maxFiles', '/candidateFiles', 1, 1024),
      maxFileBytes: int(cf, 'maxFileBytes', '/candidateFiles', 1, 1 << 24),
      maxTotalBytes: int(cf, 'maxTotalBytes', '/candidateFiles', 1, 1 << 26),
    }),
    inputTrees: Object.freeze({
      maxFiles: int(it, 'maxFiles', '/inputTrees', 1, 4096),
      maxFileBytes: int(it, 'maxFileBytes', '/inputTrees', 1, 1 << 24),
      maxTotalBytes: int(it, 'maxTotalBytes', '/inputTrees', 1, 1 << 26),
      maxDepth: int(it, 'maxDepth', '/inputTrees', 1, 32),
    }),
    imports: Object.freeze({
      allowedBuiltinModules: r.stringList(im.allowedBuiltinModules, '/imports/allowedBuiltinModules', 0, 16, /^node:[a-z_/]+$/),
      allowedImportMetaMembers: r.stringList(im.allowedImportMetaMembers, '/imports/allowedImportMetaMembers', 0, 8),
      allowedProcessMembers: r.stringList(im.allowedProcessMembers, '/imports/allowedProcessMembers', 0, 8),
    }),
    forbiddenIdentifiers: new Set(r.stringList(root.forbiddenIdentifiers, '/forbiddenIdentifiers', 1, 128)),
    sensitivePathSegments: new Set(r.stringList(root.sensitivePathSegments, '/sensitivePathSegments', 1, 64)),
    sensitivePathSegmentPrefixes: r.stringList(root.sensitivePathSegmentPrefixes, '/sensitivePathSegmentPrefixes', 1, 16),
    sensitiveFileSuffixes: r.stringList(root.sensitiveFileSuffixes, '/sensitiveFileSuffixes', 1, 16),
    protectedLiteralFragments: r.stringList(root.protectedLiteralFragments, '/protectedLiteralFragments', 1, 64),
    referenceLiteralFragments: r.stringList(root.referenceLiteralFragments, '/referenceLiteralFragments', 1, 16),
    packageJson: Object.freeze({
      allowedKeys: new Set(r.stringList(pj.allowedKeys, '/packageJson/allowedKeys', 1, 16, PACKAGE_NAME)),
      requiredType: r.string(pj.requiredType, '/packageJson/requiredType'),
    }),
    similarity: Object.freeze({
      literalWindowTokens: int(si, 'literalWindowTokens', '/similarity', 8, 256),
      structuralWindowTokens: int(si, 'structuralWindowTokens', '/similarity', 8, 256),
      structuralExtensions: r.stringList(si.structuralExtensions, '/similarity/structuralExtensions', 1, 8, /^\.[a-z]+$/),
    }),
  });
  if (expectedSha256 === STATIC_POLICY_SHA256) PINNED_POLICIES.add(policy);
  return policy;
}

// True when a relative path names a sensitive location (any segment, segment prefix or file suffix).
export function isSensitivePath(policy: StaticPolicy, relative: string): boolean {
  const segments = relative.split('/');
  const last = segments.at(-1) ?? '';
  return segments.some((s) => policy.sensitivePathSegments.has(s) || policy.sensitivePathSegmentPrefixes.some((p) => s.startsWith(p))) ||
    policy.sensitiveFileSuffixes.some((suffix) => last.endsWith(suffix));
}
