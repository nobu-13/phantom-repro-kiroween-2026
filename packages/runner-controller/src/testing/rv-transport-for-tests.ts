// TEST-ONLY (Stage 2B WP6-4B1, HD-0009 B5): registers a TEST-only RV gate as a TEST_DOUBLE so that a test backend
// accepts it as its transport. Only a gate constructed by runtime-validation-rv-transport.ts (brand-checked; a copy, a
// Proxy, Object.create or a hand-made object is refused), only once. A gate accepts only a TEST_DOUBLE inner transport,
// so this never relabels a real transport; no authority value is added and nothing here can yield REAL_GATED (a real
// class instance is refused by recordTestTransport too). The TEST_DOUBLE label is a registration, not a proof that no
// OS effect exists: the tests drive only injected in-memory fakes. No production module imports src/testing/.
import { isRvLimaTransport } from '../runtime-validation-rv-transport.ts';
import { recordTestTransport } from '../transport-authority-view.ts';

const REGISTERED = new WeakSet<object>();

export function registerRvGateForTests<T extends object>(gate: T): T {
  if (!isRvLimaTransport(gate)) throw new Error('not_an_rv_gate');
  if (REGISTERED.has(gate)) throw new Error('rv_gate_already_registered');
  recordTestTransport(gate);
  REGISTERED.add(gate);
  return gate;
}
