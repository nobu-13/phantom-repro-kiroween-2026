#!/usr/bin/env node
// Bounded 10-trial Smoke Probe plan (EC-ACC-37). The trials are SELECTED BY ID from the canonical full plan
// (lib/trial-plan.mjs trialPlan(), FRESH_VM_PER_TRIAL); no trial definition is copied or re-implemented here.
// The smoke checks only that the corrected harness can execute (target path, cgroup write/readback, completion
// digest, strace / fanotify positive controls, memory / CPU completion, memory limit, wall timeout, grace TERM and
// KILL, verified VM deletion). It never selects a method, adopts a default or decides anything: HUMAN_REVIEW_REQUIRED.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlan, planViolations } from './resource.mjs';
import { toLine, trialPlan } from './trial-plan.mjs';

// The exact Human-reviewed smoke trial IDs, in execution order.
export const SMOKE_TRIAL_IDS = Object.freeze(['st_baseline_r1', 'st_positive', 'fa_availability', 'fa_positive', 'rs_memory_l512_below',
  'rs_memory_l512_above', 'rs_cpu_q100_r1', 'rs_wall_w2', 'rs_grace_g1_d0', 'rs_grace_g1_d4000']);
export const SMOKE_TRIAL_COUNT = 10;
export const FULL_TRIAL_COUNT = 94;

// Selects `ids` from `full` in the order of `ids`. Fail closed: a duplicated or unknown requested ID, an ID that occurs
// more than once in the full plan, or a selection whose size differs from the request throws.
export function selectTrials(full, ids) {
  if (!Array.isArray(full) || !Array.isArray(ids)) throw new Error('smoke_selection_input');
  if (new Set(ids).size !== ids.length) throw new Error('smoke_duplicate_id');
  const out = ids.map((id) => {
    const hits = full.filter((t) => t.trialId === id);
    if (hits.length === 0) throw new Error(`smoke_unknown_id:${id}`);
    if (hits.length !== 1) throw new Error(`smoke_id_not_unique:${id}`);
    return hits[0];
  });
  if (out.length !== ids.length) throw new Error('smoke_selection_size');
  return out;
}

// The selection must be exactly SMOKE_TRIAL_IDS: same count, same IDs, same order, nothing added.
export function smokeViolations(trials) {
  const v = [];
  const ids = Array.isArray(trials) ? trials.map((t) => t?.trialId) : [];
  if (ids.length !== SMOKE_TRIAL_COUNT) v.push(`count_${ids.length}`);
  if (new Set(ids).size !== ids.length) v.push('duplicate');
  for (const id of ids) if (!SMOKE_TRIAL_IDS.includes(id)) v.push(`unknown:${id}`);
  if (JSON.stringify(ids) !== JSON.stringify(SMOKE_TRIAL_IDS)) v.push('order_or_membership');
  return v;
}

export function smokePlan(plan = loadPlan()) {
  if (SMOKE_TRIAL_IDS.length !== SMOKE_TRIAL_COUNT) throw new Error('smoke_id_list_size');
  const full = trialPlan(plan);
  if (full.length !== FULL_TRIAL_COUNT) throw new Error(`full_plan_count_${full.length}`);
  const sel = selectTrials(full, SMOKE_TRIAL_IDS);
  const v = smokeViolations(sel);
  if (v.length) throw new Error(`smoke_plan_invalid:${v.join(',')}`);
  return sel;
}

// Main-module detection through realpath.   <resource-plan.json> -> the 10 smoke trial lines (same format as the
// full plan CLI), or exit 1 with B2E_SMOKE_PLAN_INVALID on stderr.
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--ids') { console.log(SMOKE_TRIAL_IDS.join(' ')); process.exit(0); }   // for the host cross-check
  try {
    const plan = loadPlan(process.argv[2]);
    const pv = planViolations(plan);
    if (pv.length) throw new Error(`plan_unbounded:${pv.join(',')}`);
    for (const t of smokePlan(plan)) console.log(toLine(t));
  } catch (err) { console.error(`B2E_SMOKE_PLAN_INVALID: ${err.message}`); process.exit(1); }
}
