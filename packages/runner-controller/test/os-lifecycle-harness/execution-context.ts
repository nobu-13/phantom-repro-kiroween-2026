// B2 HS-01 execution entry: the trusted execution context (TEST ONLY). Authorization
// TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY: collection and verification are implemented and tested with synthetic sources;
// nothing here reads the environment, a file or the network.
//
// The old entry (real-entry.ts, validateRealOsHs01Request) checks a request the CALLER writes. Here the context is
// derived from three independent sources a future CI job hands over unchanged (the job glue that reads them is part of
// the next Human Gate and is NOT written here):
//   1. the runner environment, restricted to HS01_CONTEXT_ENV_KEYS (exactly these keys: a whole environment, or any
//      other key, is refused);
//   2. the checkout: the text of .git/HEAD (actions/checkout leaves a detached HEAD = the checked-out commit) and the
//      bytes of the checked-out prep-policy.json (its SHA-256 is the policy digest);
//   3. the GitHub REST responses for the environment (GET /repos/{repo}/environments/{name}: protection_rules) and for
//      the run's deployment reviews (GET /repos/{repo}/actions/runs/{run_id}/approvals). The response items carry no
//      run id, so the glue records the run id of the URL it fetched (approvalsForRunId); it must be this run.
// Human review boundary: the environment must require a reviewer AND prevent self-review; an approval by the actor who
// dispatched the run is refused even if GitHub let it through; only approvals of this environment by another user
// count; missing or malformed approval data is refused.
// The human authorization is not a workflow input: it is the value of an environment-scoped variable
// (PHANTOM_HS01_AUTHORIZATION), which a job of a protected environment receives only after a required reviewer approved.
// Every source is cross-checked: GITHUB_SHA = checked-out HEAD = authorization.reviewedCommitSha, policy digest =
// authorization.policySha256, the environment has a required-reviewer rule AND this run has an approval for it.
// Limits (recorded, not hidden): these are values provided by the runner and the GitHub API, not signed evidence; a
// required reviewer exists only if the repository plan offers it (private repositories on Free / Pro / Team: not
// available), and that can only be proven by the repository settings themselves.
import { createHash } from 'node:crypto';
import { HS01_EXECUTION_CONTRACT } from './real-entry.ts';

export const HS01_AUTHORIZATION_FORMAT = 'phantom-hs01-execution-authorization/v1';
export const HS01_AUTHORIZATION_ENV_KEY = 'PHANTOM_HS01_AUTHORIZATION';
// Exactly the keys the context reads (sorted). The future job glue must pass these and nothing else.
export const HS01_CONTEXT_ENV_KEYS = Object.freeze([
  'GITHUB_ACTIONS',
  'GITHUB_ACTOR',
  'GITHUB_EVENT_NAME',
  'GITHUB_JOB',
  'GITHUB_REPOSITORY',
  'GITHUB_RUN_ATTEMPT',
  'GITHUB_RUN_ID',
  'GITHUB_SHA',
  'GITHUB_WORKFLOW_REF',
  HS01_AUTHORIZATION_ENV_KEY,
  'RUNNER_ENVIRONMENT',
] as const);
export const HS01_CONTEXT_CONTRACT = Object.freeze({ job: 'hs01-real-os', runnerEnvironment: 'github-hosted', runAttempt: 1 });

export interface Hs01ContextSources {
  readonly env: Readonly<Record<string, string>>;
  readonly checkout: { readonly headText: string; readonly policyText: string };
  readonly github: { readonly environment: unknown; readonly approvals: unknown; readonly approvalsForRunId: string };
  readonly runtime: { readonly os: string; readonly kernel: string; readonly image: string; readonly nodeVersion: string };
}

export const HS01_CONTEXT_RULES = Object.freeze([
  'sources_invalid',
  'env_not_allowlisted',
  'env_key_missing',
  'not_github_actions',
  'repository_mismatch',
  'commit_invalid',
  'checkout_head_not_detached_commit',
  'checkout_commit_mismatch',
  'run_identity_invalid',
  'run_attempt_not_first',
  'workflow_identity_mismatch',
  'event_mismatch',
  'job_mismatch',
  'runner_not_github_hosted',
  'runtime_identity_invalid',
  'authorization_missing',
  'authorization_not_plain_data',
  'authorization_format_invalid',
  'authorization_decision_mismatch',
  'authorization_scope_mismatch',
  'authorization_not_human',
  'authorization_decision_id_missing',
  'authorization_commit_mismatch',
  'authorization_scenario_not_hs01_only',
  'authorization_command_not_fixed',
  'authorization_process_limit_not_one',
  'authorization_limits_exceeded',
  'authorization_workflow_mismatch',
  'authorization_environment_mismatch',
  'policy_digest_mismatch',
  'policy_not_json',
  'environment_response_invalid',
  'environment_name_mismatch',
  'environment_required_reviewer_missing',
  'environment_prevent_self_review_disabled',
  'environment_approval_other_run',
  'environment_approval_missing',
  'environment_approval_rejected',
  'environment_self_review_not_prevented',
] as const);
export type Hs01ContextRule = (typeof HS01_CONTEXT_RULES)[number];

export interface Hs01ExecutionContext {
  readonly repository: string;
  readonly commitSha: string;
  readonly checkedOutSha: string;
  readonly runId: string;
  readonly runAttempt: number;
  readonly workflowRef: string;
  readonly workflow: string;
  readonly event: string;
  readonly job: string;
  readonly actor: string;
  readonly runnerEnvironment: string;
  readonly scenarioId: string;
  readonly authorization: { readonly humanDecision: string; readonly decisionId: string; readonly scope: string; readonly reviewedCommitSha: string; readonly authorizedBy: string; readonly policySha256: string };
  readonly environmentProtection: { readonly environment: string; readonly requiredReviewers: readonly string[]; readonly approvedBy: readonly string[]; readonly preventSelfReview: boolean };
  readonly policyDigest: string;
  readonly runtime: { readonly os: string; readonly kernel: string; readonly image: string; readonly nodeVersion: string };
}

export type Hs01ContextVerdict =
  | { readonly ok: true; readonly context: Hs01ExecutionContext; readonly contextDigest: string; readonly livePolicy: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly rules: readonly Hs01ContextRule[]; readonly livePolicy: Readonly<Record<string, unknown>> | null };

const SHA = /^[0-9a-f]{40}$/;
const sha256 = (s: string) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const sameList = (a: unknown, b: readonly unknown[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
// Plain JSON data only (no getters, functions, class instances or cycles).
function plainData(v: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return true;
  if (Array.isArray(v)) return v.every((x) => plainData(x, depth + 1));
  if (!isRecord(v)) return false;
  return Object.keys(v).every((k) => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return d !== undefined && 'value' in d && plainData(d.value, depth + 1);
  });
}
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
};

// Pure: derives the context from the sources and checks it against the HS-01 execution contract. Never throws.
export function verifyHs01ExecutionContext(sources: unknown): Hs01ContextVerdict {
  const rules = new Set<Hs01ContextRule>();
  const s = rec(sources);
  const env0 = s.env;
  const checkout = rec(s.checkout);
  const github = rec(s.github);
  const runtime = rec(s.runtime);
  if (!isRecord(sources) || !isRecord(env0) || !plainData(env0) || !isRecord(s.checkout) || typeof checkout.headText !== 'string' || typeof checkout.policyText !== 'string' || !isRecord(s.github) || !isRecord(s.runtime) || !plainData(runtime))
    return Object.freeze({ ok: false as const, rules: Object.freeze(['sources_invalid'] as Hs01ContextRule[]), livePolicy: null });
  const env = env0 as Record<string, unknown>;
  // 1 the runner environment: exactly the allowlisted keys, all strings.
  const keys = Object.keys(env).sort();
  if (keys.some((k) => !(HS01_CONTEXT_ENV_KEYS as readonly string[]).includes(k))) rules.add('env_not_allowlisted');
  if (HS01_CONTEXT_ENV_KEYS.some((k) => typeof env[k] !== 'string' || env[k] === '')) rules.add('env_key_missing');
  const c = HS01_EXECUTION_CONTRACT;
  if (env.GITHUB_ACTIONS !== 'true') rules.add('not_github_actions');
  if (env.GITHUB_REPOSITORY !== c.repository) rules.add('repository_mismatch');
  const commitSha = str(env.GITHUB_SHA);
  if (!SHA.test(commitSha)) rules.add('commit_invalid');
  // 2 the checkout: a detached HEAD that is exactly the commit of the run.
  const head = str(checkout.headText).match(/^([0-9a-f]{40})\n?$/);
  const checkedOutSha = head?.[1] ?? '';
  if (head === null) rules.add('checkout_head_not_detached_commit');
  else if (checkedOutSha !== commitSha) rules.add('checkout_commit_mismatch');
  const runId = str(env.GITHUB_RUN_ID);
  const attempt = /^[1-9][0-9]{0,4}$/.test(str(env.GITHUB_RUN_ATTEMPT)) ? Number(env.GITHUB_RUN_ATTEMPT) : 0;
  if (!/^[1-9][0-9]{0,19}$/.test(runId) || attempt < 1) rules.add('run_identity_invalid');
  // One run attempt only: a re-run is a new start of the same authorization and is refused.
  else if (attempt !== HS01_CONTEXT_CONTRACT.runAttempt) rules.add('run_attempt_not_first');
  const workflowRef = str(env.GITHUB_WORKFLOW_REF);
  const wfPrefix = `${c.repository}/${c.workflow}@refs/`;
  if (!workflowRef.startsWith(wfPrefix) || workflowRef.length === wfPrefix.length || /\s/.test(workflowRef)) rules.add('workflow_identity_mismatch');
  if (env.GITHUB_EVENT_NAME !== c.event) rules.add('event_mismatch');
  if (env.GITHUB_JOB !== HS01_CONTEXT_CONTRACT.job) rules.add('job_mismatch');
  if (env.RUNNER_ENVIRONMENT !== HS01_CONTEXT_CONTRACT.runnerEnvironment) rules.add('runner_not_github_hosted');
  if (Object.keys(runtime).sort().join(',') !== 'image,kernel,nodeVersion,os' || str(runtime.os) === '' || str(runtime.kernel) === '' || runtime.image !== c.runner || !/^v\d+\.\d+\.\d+$/.test(str(runtime.nodeVersion))) rules.add('runtime_identity_invalid');
  // The human authorization (environment-scoped variable): plain JSON, exactly the HS-01 contract.
  const authText = str(env[HS01_AUTHORIZATION_ENV_KEY]);
  const a0 = authText === '' ? undefined : parse(authText);
  if (authText === '') rules.add('authorization_missing');
  else if (!isRecord(a0) || !plainData(a0)) rules.add('authorization_not_plain_data');
  const a = rec(a0);
  if (a0 !== undefined && (a.format !== HS01_AUTHORIZATION_FORMAT || Object.keys(a).sort().join(',') !== 'authorizedBy,command,decisionId,format,githubEnvironment,humanDecision,limits,maxProcesses,phase,policySha256,reviewedCommitSha,scenarios,scope,workflow')) rules.add('authorization_format_invalid');
  if (a.humanDecision !== c.humanDecision) rules.add('authorization_decision_mismatch');
  if (a.scope !== c.scope || a.phase !== c.phase) rules.add('authorization_scope_mismatch');
  if (a.authorizedBy !== 'human') rules.add('authorization_not_human');
  if (typeof a.decisionId !== 'string' || !/^[A-Z0-9][A-Z0-9_-]{2,63}$/.test(a.decisionId)) rules.add('authorization_decision_id_missing');
  if (typeof a.reviewedCommitSha !== 'string' || !SHA.test(a.reviewedCommitSha) || a.reviewedCommitSha !== commitSha) rules.add('authorization_commit_mismatch');
  if (!sameList(a.scenarios, [c.scenarioId])) rules.add('authorization_scenario_not_hs01_only');
  const cmd = rec(a.command);
  const cmdEnv = rec(cmd.env);
  if (cmd.file !== c.command.file || !sameList(cmd.args, c.command.args) || cmd.shell !== false || Object.keys(cmd).sort().join(',') !== 'args,env,file,shell' || Object.keys(cmdEnv).join(',') !== 'LC_ALL' || cmdEnv.LC_ALL !== 'C')
    rules.add('authorization_command_not_fixed');
  if (a.maxProcesses !== c.maxProcesses) rules.add('authorization_process_limit_not_one');
  const lim = rec(a.limits);
  if (Object.keys(lim).sort().join(',') !== Object.keys(c.limits).sort().join(',')) rules.add('authorization_limits_exceeded');
  for (const [k, max] of Object.entries(c.limits)) if (typeof lim[k] !== 'number' || !Number.isSafeInteger(lim[k]) || (lim[k] as number) < 1 || (lim[k] as number) > max) rules.add('authorization_limits_exceeded');
  if (a.workflow !== c.workflow) rules.add('authorization_workflow_mismatch');
  if (a.githubEnvironment !== c.githubEnvironment) rules.add('authorization_environment_mismatch');
  // The checked-out policy: its digest is bound by the authorization.
  const policyText = str(checkout.policyText);
  const policyDigest = sha256(policyText);
  if (a.policySha256 !== policyDigest) rules.add('policy_digest_mismatch');
  const p0 = parse(policyText);
  const livePolicy = isRecord(p0) && plainData(p0) ? deepFreeze(p0) : null;
  if (livePolicy === null) rules.add('policy_not_json');
  // 3 GitHub: the environment has a required-reviewer rule, and this run was approved for it.
  const envResp = github.environment;
  const er = rec(envResp);
  const protection = Array.isArray(er.protection_rules) ? (er.protection_rules as unknown[]) : undefined;
  if (!isRecord(envResp) || !plainData(envResp) || protection === undefined) rules.add('environment_response_invalid');
  if (er.name !== c.githubEnvironment) rules.add('environment_name_mismatch');
  const reviewRule = rec((protection ?? []).find((r) => rec(r).type === 'required_reviewers'));
  const reviewers = (Array.isArray(reviewRule.reviewers) ? (reviewRule.reviewers as unknown[]) : []).map((r) => str(rec(rec(r).reviewer).login) || str(rec(rec(r).reviewer).slug) || str(rec(rec(r).reviewer).name)).filter((x) => x !== '');
  if (reviewers.length === 0) rules.add('environment_required_reviewer_missing');
  const preventSelfReview = reviewRule.prevent_self_review === true;
  if (!preventSelfReview) rules.add('environment_prevent_self_review_disabled');
  if (typeof github.approvalsForRunId !== 'string' || github.approvalsForRunId !== env.GITHUB_RUN_ID) rules.add('environment_approval_other_run');
  const approvals = github.approvals;
  const mine = (Array.isArray(approvals) && plainData(approvals) ? (approvals as unknown[]) : []).filter((x) => Array.isArray(rec(x).environments) && (rec(x).environments as unknown[]).some((e) => rec(e).name === c.githubEnvironment));
  if (!Array.isArray(approvals) || !plainData(approvals)) rules.add('environment_response_invalid');
  const actor = str(env.GITHUB_ACTOR);
  const approvedBy = mine.filter((x) => rec(x).state === 'approved').map((x) => str(rec(rec(x).user).login)).filter((x) => x !== '' && x !== actor);
  if (approvedBy.length === 0) rules.add('environment_approval_missing');
  if (mine.some((x) => rec(x).state !== 'approved')) rules.add('environment_approval_rejected');
  // A self-approval by the dispatching actor is refused (GitHub enforces prevent_self_review itself; this is a second check).
  if (mine.some((x) => rec(x).state === 'approved' && actor !== '' && str(rec(rec(x).user).login) === actor)) rules.add('environment_self_review_not_prevented');
  if (rules.size > 0) return Object.freeze({ ok: false as const, rules: Object.freeze(HS01_CONTEXT_RULES.filter((x) => rules.has(x))), livePolicy });
  const context: Hs01ExecutionContext = deepFreeze({
    repository: c.repository,
    commitSha,
    checkedOutSha,
    runId,
    runAttempt: attempt,
    workflowRef,
    workflow: c.workflow,
    event: c.event,
    job: HS01_CONTEXT_CONTRACT.job,
    actor: str(env.GITHUB_ACTOR),
    runnerEnvironment: HS01_CONTEXT_CONTRACT.runnerEnvironment,
    scenarioId: c.scenarioId,
    authorization: { humanDecision: str(a.humanDecision), decisionId: str(a.decisionId), scope: str(a.scope), reviewedCommitSha: str(a.reviewedCommitSha), authorizedBy: str(a.authorizedBy), policySha256: str(a.policySha256) },
    environmentProtection: { environment: c.githubEnvironment, requiredReviewers: [...reviewers], approvedBy: [...approvedBy], preventSelfReview },
    policyDigest,
    runtime: { os: str(runtime.os), kernel: str(runtime.kernel), image: str(runtime.image), nodeVersion: str(runtime.nodeVersion) },
  });
  return Object.freeze({ ok: true as const, context, contextDigest: sha256(JSON.stringify(context)), livePolicy: livePolicy as Readonly<Record<string, unknown>> });
}
