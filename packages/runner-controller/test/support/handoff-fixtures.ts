// HD-0036-B2-P3-B TEST support: synthetic Handoff records (plain data; nothing is read or written).
import { createHash } from 'node:crypto';
import { buildHandoffRecord, type HandoffBinding, type HandoffFile } from '../../src/reference-probe-handoff.ts';

export const d = (s: string): string => `sha256:${createHash('sha256').update(s).digest('hex')}`;
export const BINDING: HandoffBinding = Object.freeze({
  runId: 'rp-ctl-plain-0001', nonceDigest: d('nonce-1'), authorizationDigest: d('authorization-1'), bootSessionId: '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B',
  watchdogSession: 'a'.repeat(32), handoffRootIdentity: { dev: 16777230, ino: 100 }, runDirectoryIdentity: { dev: 16777230, ino: 101 },
});
export const EXPECT = Object.freeze({ runId: BINDING.runId, nonceDigest: BINDING.nonceDigest, authorizationDigest: BINDING.authorizationDigest, bootSessionId: BINDING.bootSessionId });
export const digestOfText = (f: HandoffFile) => JSON.parse(f.text).digest as string;
export function h01(b: HandoffBinding = BINDING): HandoffFile {
  return buildHandoffRecord('WATCH_STARTED', b, { lifecycleIdentity: { dev: 16777230, ino: 200 }, watchStartedDigest: d('ws'), watchStartedReceiptDigest: d('receipt') }, 'GENESIS')!;
}
export function h02grant(prev: HandoffFile, b: HandoffBinding = BINDING): HandoffFile {
  return buildHandoffRecord('START_DECISION', b, { decision: 'START_GRANT', observedRegistration: { source: 'RUNNER_REGISTRY_CLAIM', claimDigest: d('claim'), trust: 'RUNNER_CLAIM_NOT_VERIFIED' },
    grant: 'SINGLE_START', gateReasons: [] }, digestOfText(prev))!;
}
export function h02gate(prev: HandoffFile, b: HandoffBinding = BINDING): HandoffFile {
  return buildHandoffRecord('START_DECISION', b, { decision: 'BEFORE_START_GRANT_GATE', observedRegistration: { source: 'NONE', claimDigest: 'NOT_RECORDED', trust: 'NOT_OBSERVED' },
    grant: 'NONE', gateReasons: ['registration_claim_mismatch:nonce'] }, digestOfText(prev))!;
}
export function h99(prev: HandoffFile, phase: 'BEFORE_START_GRANT' | 'AFTER_START_GRANT', b: HandoffBinding = BINDING): HandoffFile {
  return buildHandoffRecord('HUMAN_GATE', b, { phase, reasons: ['heartbeat_stalled'], lifecycleGateDigest: 'NOT_RECORDED', gatePersistence: 'GATE_PERSIST_FAILED' }, digestOfText(prev))!;
}
