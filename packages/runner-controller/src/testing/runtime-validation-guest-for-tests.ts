// TEST-ONLY (Stage 2B WP4): registers a guest test double (TEST_DOUBLE authority). Its assessments are never
// production evidence; no src module approves a production guest.
import { recordTestRuntimeValidationGuest } from '../runtime-validation-guest.ts';

export function registerTestRuntimeValidationGuest<T extends object>(guest: T): T {
  recordTestRuntimeValidationGuest(guest);
  return guest;
}
