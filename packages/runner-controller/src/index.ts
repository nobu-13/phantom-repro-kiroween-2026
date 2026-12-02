// Task B Runner Controller.
// B2-P1a (pure): Runner Policy, Admission, Run Deadline, trial outcome, Resource Policy invariant, engagement
// methodId preflight, statistics and the closed private vocabularies.
// B2-P1b + P1d: run state machine, write-ahead ledger, Controller over an injected VM backend, crash recovery,
// offline Node.js runtime pin / archive verification.
// B2-P1c (Authorization TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY): production runtime gate fixed to the approved pin,
// hardened private ledger store (opens only test temporary directories in P1c), Lima backend over an injected
// transport (fake only; no real transport, no limactl execution).
// B2 real execution readiness (Authorization TASK_B_B2_REAL_READINESS_CODE_ONLY): real transport logic over an injected
// process adapter (no adapter implementation in src), private ledger session, human-gated execution entry (never
// enabled), 1-VM smoke plan.
// B2 pre-smoke hardening: see the export block after the execution gate. No VM, no network, no child process, no Node.js execution, no timer, no wall clock. Task A
// is used read only. Measured Verification stays DISABLED.
export * from './reasons.ts';
export { canonicalJson, canonicalSha256Digest } from './canonical-digest.ts';
export * from './policy.ts';
export * from './admission.ts';
export * from './deadline.ts';
export * from './trial-outcome.ts';
export * from './resource-invariant.ts';
export * from './method-consistency.ts';
export * from './statistics.ts';
export * from './vm-overhead.ts';
export * from './state-machine.ts';
export * from './ledger.ts';
export { LEDGER_FILE_NAME, LedgerStoreRefused, MAX_LEDGER_BYTES, type LedgerStore } from './ledger-store.ts';
export * from './private-ledger-store.ts';
// Production Controller only (approved pin, private ledger). controller-core.ts and src/testing/ are not exported.
export * from './controller.ts';
export {
  MAX_ARCHIVE_BYTES,
  MAX_SHASUMS_BYTES,
  MAX_UNPACKED_BYTES,
  NODE_RUNTIME_PIN,
  OFFICIAL_NODE_ORIGIN,
  compareShasums,
  elfIdentity,
  isRuntimeVerifiedOffline,
  parseTar,
  validateNodeRuntimePin,
  verifyNodeArchive,
  verifyNodeRuntimeAsset,
  type ArchiveCheck,
  type ElfIdentity,
  type NodeRuntimePin,
  type RuntimeAssetInput,
  type RuntimeRejected,
  type RuntimeVerification,
  type RuntimeVerified,
  type ShasumsComparison,
  type TarEntry,
  type TarParse,
} from './runtime-pin.ts';
export * from './runtime-asset-file.ts';
export * from './lima-command.ts';
export * from './lima-host-checks.ts';
export * from './lima-backend.ts';
// B2 real execution readiness (code only): the real transport is created only from an AUTHORIZED execution decision,
// which cannot exist in this scope. Its test-adapter construction and the authority registry are not exported.
export {
  PROCESS_REASONS,
  STOP_POLICY,
  classifyProcessOutcome,
  type ProcessAdapter,
  type ProcessClassification,
  type ProcessOutcome,
  type ProcessReason,
  type ProcessRunSpec,
} from './process-transport.ts';
export { createRealLimaTransport } from './real-transport-entry.ts';
export {
  EXECUTION_GATE_RULES,
  EXECUTION_OPERATION,
  EXECUTION_SCOPE,
  REAL_EXECUTION_ENABLED,
  SMOKE_MAX_VMS,
  evaluateExecutionGate,
  isExecutionDecisionAuthorized,
  verifyPostRunBinding,
  type ExecutionDecision,
  type ExecutionGateInput,
  type ExecutionGateRule,
  type PostRunBinding,
  type PostRunFacts,
} from './execution-gate.ts';
// B2 pre-smoke hardening (Authorization TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY): signed human authorization (no trust
// anchor and no trusted clock exist, so production verification always REFUSES), HEAD / code integrity, the private
// run registry (test roots only), the smoke orchestrator (always REFUSED) and the process supervision logic (no OS
// binding). The *Core functions with injected trust / capabilities, the test-anchor check and src/testing/ are not
// exported.
export {
  AUTHORIZED_EXECUTION_SCOPE,
  AUTHORIZED_OPERATION,
  HUMAN_AUTHORIZATION_FORMAT,
  HUMAN_AUTHORIZATION_RULES,
  REVOKED_DECISION_IDS,
  REVOKED_KEY_IDS,
  TRUSTED_HUMAN_AUTHORIZATION_KEYS,
  TRUSTED_WALL_CLOCK_AVAILABLE,
  authorizationSigningBytes,
  isProductionVerifiedAuthorization,
  verifyHumanAuthorization,
  type AuthorizationEnvelope,
  type AuthorizationPayload,
  type ExpectedBinding,
  type HumanAuthorizationRule,
  type HumanAuthorizationVerification,
  type TrustAnchor,
} from './human-authorization.ts';
export * from './code-integrity.ts';
export * from './run-registry.ts';
export {
  executeOneVmSmoke,
  type OrchestratorCapabilities,
  type SmokeExecutionReport,
  type SmokeRequest,
  type SmokeStage,
} from './execution-orchestrator.ts';
export { SupervisedProcessAdapter, superviseProcess, type PrimitiveExit, type ProcessPrimitive } from './process-supervisor.ts';
export {
  recoverSessionWithPrivateLedger,
  runSessionWithPrivateLedger,
  type SessionOptions,
  type SessionRecoveryReport,
  type SessionReport,
} from './run-session.ts';
export * from './smoke-one-vm.ts';
// B2 async boundary hardening (Authorization TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY): asynchronous Controller /
// backend / transport / process supervision (interfaces and fakes only, no OS binding), trusted execution capabilities
// (production always refused), Execution Integrity Manifest v2, measured-evidence provenance (never eligible here) and
// the asynchronous smoke orchestrator (always REFUSED). Not exported: the async transport class, the orchestrator core,
// the capability issuing / marking functions and src/testing/.
export {
  DEFAULT_SUPERVISOR_POLICY,
  OWNERSHIP_JOURNAL_EVENTS,
  OWNERSHIP_SLOT_STATES,
  OWNERSHIP_STATES,
  ProcessOwnershipRegistry,
  SUPERVISOR_STATES,
  SupervisedAsyncProcessAdapter,
  superviseProcessAsync,
  type AsyncProcessAdapter,
  type AsyncProcessHandle,
  type AsyncProcessPrimitive,
  type ChildState,
  type ExecutionTimer,
  type GroupProbe,
  type GroupState,
  type HandleState,
  type OwnershipJournal,
  type OwnershipJournalEntry,
  type OwnershipJournalEvent,
  type OwnershipRecord,
  type OwnershipSlotState,
  type OwnershipState,
  type ProcessExit,
  type ReleaseResult,
  type SignalResult,
  type SupervisorOptions,
  type StartOutcome,
  type StartTicket,
  type SupervisedRun,
  type SupervisorCancellation,
  type SupervisorPolicy,
  type SupervisorState,
  type TimerWait,
} from './async-process-supervisor.ts';
export { PROCESS_OWNERSHIP_UNCONFIRMED_REASONS, classifyAsyncReport, type AsyncClassification } from './async-process-transport.ts';
export {
  MEASURED_EVIDENCE_REQUIREMENTS,
  assessMeasuredEvidence,
  isEligibleMeasuredAssessment,
  type MeasuredEvidenceAssessment,
  type MeasuredEvidenceFacts,
  type MeasuredEvidenceRequirement,
} from './measured-evidence.ts';
export { capabilityOrigin, productionExecutionCapabilities, type CapabilityOrigin, type CapabilityResult, type ExecutionCapabilities } from './trusted-capabilities.ts';
export {
  executeOneVmSmokeAsync,
  type AsyncOrchestratorCapabilities,
  type AsyncSmokeReport,
  type AsyncSmokeRequest,
  type AsyncSmokeStage,
} from './async-execution-orchestrator.ts';
