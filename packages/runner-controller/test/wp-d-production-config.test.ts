// HD-0034 WP-D1: the production readiness of the root layout (reference-probe-production-config.ts). Dynamic tests over
// a fake read-only fact port with declared facts only: nothing is read from the host, written, created or started. A
// READY result means "ready from the port's facts", never "the real host is safe" (osProof NOT_PROVEN_ON_REAL_OS).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMA_LONGEST_SOCKET_LEAF, UNIX_PATH_MAX } from '../src/lima-command.ts';
import { PRIVATE_ROOT_TEST_DIR_PREFIX } from '../src/private-ledger-store.ts';
import {
  PRODUCTION_ROOT_ROLES,
  READINESS_TEST_ROOT_PREFIXES,
  checkProductionConfig,
  isIssuedProductionConfigCheck,
  productionPreconditionHolds,
  type ProductionConfigInput,
  type ReadinessOrigin,
  type RootFact,
} from '../src/reference-probe-production-config.ts';
import { STAGING_ROOT_TEST_DIR_PREFIX } from '../src/reference-probe-staging-writer.ts';
import { fakeConfigFactPortForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';

const UID = 501;
const TMP = '/private/var/tmpx';
const REPO = '/Users/op/src/phantom-repro';
const VM = 'prc-0123456789abcdef';
const dir = (path: string, over: Partial<RootFact> = {}): RootFact => ({ kind: 'DIRECTORY', realPath: path, ownerUid: UID, mode: 0o40700, ancestorHasLink: false, ...over });
const TEST_ROOTS = Object.fromEntries(PRODUCTION_ROOT_ROLES.map((r) => [r, `${TMP}/${READINESS_TEST_ROOT_PREFIXES[r]}a1`])) as ProductionConfigInput['roots'];
const PROD_ROOTS: ProductionConfigInput['roots'] = {
  registry: '/Users/op/.prc-private/registry', staging: '/Users/op/.prc-private/staging', evidence: '/Users/op/.prc-private/evidence', vmConfig: '/Users/op/.prc-private/configs', limaHome: '/Users/op/.prc-lima',
};
function check(origin: ReadinessOrigin, roots: ProductionConfigInput['roots'], factOver: Record<string, Partial<RootFact> | undefined> = {}, portOver: { uid?: number | undefined; tmp?: string | undefined } = {}, vmName = VM) {
  const facts: Record<string, RootFact> = {};
  for (const p of Object.values(roots)) if (!(p in factOver) || factOver[p] !== undefined) facts[p] = dir(p, factOver[p] ?? {});
  const { port, asked } = fakeConfigFactPortForTests({ uid: 'uid' in portOver ? portOver.uid : UID, tmpRoot: 'tmp' in portOver ? portOver.tmp : TMP, facts });
  return { r: checkProductionConfig({ origin, repositoryRoot: REPO, roots, vmName }, port), asked };
}

test('D1: a TEST layout of five owner-only test roots and a PRODUCTION layout outside tmp are READY from the port facts; the result never claims the real host', () => {
  for (const [origin, roots] of [['TEST', TEST_ROOTS], ['PRODUCTION', PROD_ROOTS]] as const) {
    const { r, asked } = check(origin, roots);
    assert.equal(r.status, 'READY_FROM_PORT_FACTS', JSON.stringify(r.rules));
    assert.deepEqual(r.rules, []);
    assert.equal(r.osProof, 'NOT_PROVEN_ON_REAL_OS');
    assert.equal(r.osFactSource, 'PORT_REPORTED');
    assert.match(r.layoutDigest ?? '', /^sha256:[0-9a-f]{64}$/);
    assert.ok(isIssuedProductionConfigCheck(r));
    assert.ok(!isIssuedProductionConfigCheck({ ...r }), 'a copy is not an issued result');
    assert.deepEqual([...asked].sort(), Object.values(roots).sort(), 'each root is described once');
  }
  // TEST does not check the socket length of the FAKE Lima home, and says so.
  assert.deepEqual(check('TEST', TEST_ROOTS).r.notApplicable, ['limaHome:socket_path_length:fake_lima']);
  assert.deepEqual(check('PRODUCTION', PROD_ROOTS).r.notApplicable, []);
});

test('D1: the test prefixes equal the registry and staging writer prefixes (no import; pinned here)', () => {
  assert.equal(READINESS_TEST_ROOT_PREFIXES.registry, PRIVATE_ROOT_TEST_DIR_PREFIX);
  assert.equal(READINESS_TEST_ROOT_PREFIXES.staging, STAGING_ROOT_TEST_DIR_PREFIX);
  assert.equal(new Set(Object.values(READINESS_TEST_ROOT_PREFIXES)).size, 5);
});

test('D1: origin separation: a test root in PRODUCTION and a non-test root in TEST are refused, per role', () => {
  for (const role of PRODUCTION_ROOT_ROLES) {
    const prod = check('PRODUCTION', { ...PROD_ROOTS, [role]: TEST_ROOTS[role] }).r;
    assert.equal(prod.status, 'REFUSED');
    assert.ok(prod.rules.includes(`${role}:test_root_in_production`), JSON.stringify(prod.rules));
    // A test prefix outside tmp is refused in PRODUCTION too (the name alone decides against it).
    const named = check('PRODUCTION', { ...PROD_ROOTS, [role]: `/Users/op/${READINESS_TEST_ROOT_PREFIXES[role]}x` }).r;
    assert.ok(named.rules.includes(`${role}:test_root_in_production`), role);
    const test = check('TEST', { ...TEST_ROOTS, [role]: PROD_ROOTS[role] }).r;
    assert.ok(test.rules.includes(`${role}:test_origin_requires_test_root`), JSON.stringify(test.rules));
    // Another role's prefix is not this role's test root.
    const other = PRODUCTION_ROOT_ROLES.find((x) => x !== role)!;
    const wrong = check('TEST', { ...TEST_ROOTS, [role]: `${TMP}/${READINESS_TEST_ROOT_PREFIXES[other]}zz` }).r;
    assert.ok(wrong.rules.includes(`${role}:test_origin_requires_test_root`), role);
    // A nested test root (not a direct child of tmp) is refused.
    const nested = check('TEST', { ...TEST_ROOTS, [role]: `${TMP}/sub/${READINESS_TEST_ROOT_PREFIXES[role]}a1` }).r;
    assert.ok(nested.rules.includes(`${role}:test_origin_requires_test_root`), role);
  }
  assert.ok(check('TEST', TEST_ROOTS, {}, { tmp: undefined }).r.rules.includes('registry:tmp_root_fact_unavailable'));
  assert.ok(checkProductionConfig({ origin: 'OTHER' as never, repositoryRoot: REPO, roots: TEST_ROOTS, vmName: VM }, fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts: {} }).port).rules.includes('origin_invalid'));
});

test('D1: owner, permission, kind and link facts each refuse; a missing fact is a refusal, never a pass', () => {
  const role = 'staging';
  const p = PROD_ROOTS[role];
  const cases: [Partial<RootFact> | undefined, string][] = [
    [{ ownerUid: 0 }, 'root_not_owned_by_user'],
    [{ ownerUid: undefined }, 'root_not_owned_by_user'],
    [{ mode: 0o40750 }, 'root_not_owner_only'],
    [{ mode: 0o40777 }, 'root_not_owner_only'],
    [{ mode: undefined }, 'root_not_owner_only'],
    [{ kind: 'SYMLINK' }, 'root_is_symlink'],
    [{ kind: 'FILE' }, 'root_not_directory'],
    [{ kind: 'MISSING' }, 'root_missing'],
    [{ realPath: '/Volumes/x/staging' }, 'root_path_has_symlink'],
    [{ ancestorHasLink: true }, 'root_ancestor_link_or_unknown'],
    [{ ancestorHasLink: undefined }, 'root_ancestor_link_or_unknown'],
    [undefined, 'root_fact_unavailable'],
  ];
  for (const [over, rule] of cases) {
    const { r } = check('PRODUCTION', PROD_ROOTS, { [p]: over });
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(`${role}:${rule}`), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  assert.ok(check('PRODUCTION', PROD_ROOTS, {}, { uid: undefined }).r.rules.includes('effective_uid_unavailable'));
  // A port that throws is a missing fact.
  const throwing = { describe: () => { throw new Error('x'); }, effectiveUid: () => UID, tmpRoot: () => TMP };
  assert.ok(checkProductionConfig({ origin: 'PRODUCTION', repositoryRoot: REPO, roots: PROD_ROOTS, vmName: VM }, throwing).rules.includes('registry:root_fact_unavailable'));
  assert.deepEqual(checkProductionConfig({ origin: 'PRODUCTION', repositoryRoot: REPO, roots: PROD_ROOTS, vmName: VM }, undefined).rules, ['fact_port_absent']);
});

test('D1: paths: normalized absolute only, never inside or around the repository, roots distinct and never nested', () => {
  for (const bad of ['relative/dir', '/Users/op/x/', '/Users/op/./x', '/Users/op/../x', '/Users//op', '', '/']) {
    const { r } = check('PRODUCTION', { ...PROD_ROOTS, evidence: bad });
    assert.ok(r.rules.includes('evidence:root_not_normalized_absolute'), bad);
  }
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, evidence: `${REPO}/evidence` }).r.rules.includes('evidence:root_overlaps_repository'));
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, evidence: '/Users/op/src' }).r.rules.includes('evidence:root_overlaps_repository'));
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, evidence: PROD_ROOTS.registry }).r.rules.includes('roots_overlap:registry:evidence'));
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, vmConfig: `${PROD_ROOTS.staging}/configs` }).r.rules.includes('roots_overlap:staging:vmConfig'));
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, limaHome: '/Users/op/.lima' }).r.rules.includes('limaHome:lima_home_is_default'));
  const { registry: _r, ...four } = PROD_ROOTS;
  assert.deepEqual(checkProductionConfig({ origin: 'PRODUCTION', repositoryRoot: REPO, roots: four as never, vmName: VM }, fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts: {} }).port).rules, ['roots_not_closed']);
  assert.ok(check('PRODUCTION', PROD_ROOTS, {}, {}, 'not-a-vm').r.rules.includes('vm_name_invalid'));
});

test('D1: the socket path of the probe VM under LIMA_HOME uses the existing Lima rule (UNIX_PATH_MAX) for PRODUCTION', () => {
  // The longest LIMA_HOME that still fits: <home>/<vm>/<leaf> shorter than UNIX_PATH_MAX bytes.
  const fixed = `/${VM}/${LIMA_LONGEST_SOCKET_LEAF}`.length;
  const fits = `/Users/${'o'.repeat(UNIX_PATH_MAX - 1 - fixed - '/Users/'.length)}`;
  const tooLong = `${fits}p`;
  assert.equal(`${fits}/${VM}/${LIMA_LONGEST_SOCKET_LEAF}`.length, UNIX_PATH_MAX - 1);
  assert.ok(!check('PRODUCTION', { ...PROD_ROOTS, limaHome: fits }).r.rules.includes('limaHome:socket_path_too_long'));
  assert.ok(check('PRODUCTION', { ...PROD_ROOTS, limaHome: tooLong }).r.rules.includes('limaHome:socket_path_too_long'));
});

test('D1: the production precondition is fail-closed: only an empty rule list holds', () => {
  assert.equal(productionPreconditionHolds([]), true);
  for (const v of [undefined, null, ['operation_not_enabled'], [''], 'none', {}, [undefined]]) assert.equal(productionPreconditionHolds(v), false, JSON.stringify(v));
});
