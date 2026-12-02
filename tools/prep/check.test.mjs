import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { PC_WP1_V10B_TEST_FILES, PC_WP2_DOC_FILES, PC_WP3_DOC_FILES, PC_WP4_DOC_FILES, PC_WP5_AGENT_COMMANDS, PC_WP5_DELETED_FILES, PC_WP5_NEW_FILES, PC_WP5_PROVENANCE_FILES, PC_WP5_CLOSURE_DOC_FILES, PC_WP5_RELEASE_DOC_FILES, PC_WP5_EVIDENCE_INTEGRITY_DOC_FILES, PC_WP5_STUDIO_CODE_FILES, PC_WP5_STUDIO_DOC_FILES, REQUIRED_DOCS, ROOT, authorizationMatchesPolicy, checkPreparation, retiredAuthorizationMatches } from './check.mjs';

// Copy only tracked kit files, not arbitrary project files, user secrets or the internal-only worklog.
const KIT_ITEMS=['START-HERE.md','prep-policy.json','.kiro','.vscode','.gitignore','.kiroignore','tools/prep','docs/baseline','docs/preparation'];
const kitFilter=p=>!p.endsWith('local-readiness.md')&&!p.endsWith('local-environment.json');
// The same items and filter as before, read once per process instead of once per test: each test still gets its own
// fresh, complete, writable copy (same directories, bytes and file modes). Re-reading ~70 files for every one of the
// ~1200 copies was most of this file's run time (ci.mjs gives it 60 s). A symlink or any other entry type in the kit is
// a hard failure here, exactly as fs.cpSync would have copied it into a tree the checker then rejects.
let kitSnapshot=null;
function snapshotKit(){
  const dirs=[],files=[];
  const walk=rel=>{
    const abs=path.join(ROOT,rel);if(!kitFilter(abs))return;
    const st=fs.lstatSync(abs);
    if(st.isDirectory()){dirs.push(rel);for(const e of fs.readdirSync(abs).sort())walk(path.join(rel,e));}
    else if(st.isFile())files.push([rel,fs.readFileSync(abs),st.mode&0o777]);
    else throw new Error(`unexpected kit entry type: ${rel}`);
  };
  for(const item of KIT_ITEMS)walk(item);
  return {dirs,files};
}
function copy(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phantom-prep-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  kitSnapshot??=snapshotKit();
  for(const rel of kitSnapshot.dirs)fs.mkdirSync(path.join(dir,rel),{recursive:true});
  for(const [rel,bytes,mode] of kitSnapshot.files)fs.writeFileSync(path.join(dir,rel),bytes,{mode});
  return dir;
}
// Reference copy with fs.cpSync, as used before the snapshot. Only for the equivalence test below.
function cpSyncCopy(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phantom-prep-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const item of KIT_ITEMS){
    const dest=path.join(dir,item);fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.cpSync(path.join(ROOT,item),dest,{recursive:true,filter:kitFilter});
  }
  return dir;
}
function treeListing(dir){
  const out=[];
  const walk=rel=>{const abs=path.join(dir,rel);const st=fs.lstatSync(abs);
    if(st.isDirectory()){out.push(['d',rel]);for(const e of fs.readdirSync(abs).sort())walk(rel?path.join(rel,e):e);}
    else out.push([st.isFile()?'f':'other',rel,st.mode&0o777,createHash('sha256').update(fs.readFileSync(abs)).digest('hex')]);};
  walk('');return out;
}
test('the per-test kit copy is identical to an fs.cpSync copy (same entries, bytes and modes) and passes the checker',t=>{
  const a=copy(t),b=cpSyncCopy(t);
  assert.deepEqual(treeListing(a),treeListing(b));
  assert.equal(checkPreparation(a).ok,true);assert.equal(checkPreparation(b).ok,true);
  // Each copy is independent: a mutation in one copy is not visible in the next.
  fs.writeFileSync(path.join(a,'prep-policy.json'),'{broken');
  const c=copy(t);assert.deepEqual(fs.readFileSync(path.join(c,'prep-policy.json')),fs.readFileSync(path.join(ROOT,'prep-policy.json')));
});
function update(dir,relative,fn){
  const p=path.join(dir,relative),obj=JSON.parse(fs.readFileSync(p,'utf8'));fn(obj);fs.writeFileSync(p,JSON.stringify(obj,null,2));
}
function rejects(t,mutate,code){
  const dir=copy(t);mutate(dir);const result=checkPreparation(dir);
  assert.equal(result.ok,false);assert.ok(result.issues.some(x=>x.code===code),`Expected ${code}`);
}
const hooks='.kiro/hooks/preparation-check.json';
// The committed Task A Finalization authorization (closed after the human final review). Tests that probe
// scoped authorization start from this exact state.
// The live policy now carries implementationDeniedExceptions (synthetic CLI CI integration). Builders that turn it into
// an earlier authorization remove that field first: no earlier authorization had a denied-item exception.
const noExceptions=p=>{delete p.implementationDeniedExceptions;};
function finalization(p){
  noExceptions(p);
  p.phase='task-a-finalization';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_A_FINALIZATION_ONLY';
  p.implementationAuthorizationBasis={deltaControlCommit:'ac2e21fec807d9b866bdbd7bf96d4ac1b6e9fa53',authorizedBy:'human',date:'2026-11-02'};
  p.implementationAllowed=['gate_to_axis_propagation','axis_finalization','overall_verdict','verification_report_generation','approval_record_check_version_validation','verification_report_self_consistency','task_a_acceptance_fixtures_tests','adversarial_synthetic_fixtures','traceability_updates','documentation','kiro_development_evidence'];
  p.implementationDenied=['runner','target_code_execution','candidate_generator','automatic_phantom_generation','vm_container_isolation','ui','aws','github_integration','share_package_generation','public_verification_summary_generation','measured_pass','real_world_measured_evidence','networked_product_behavior'];
}
const scoped=fn=>p=>{finalization(p);fn(p);};

test('valid preparation kit passes limited static checks',()=>{
  const r=checkPreparation();assert.equal(r.ok,true,JSON.stringify(r.issues));
  assert.equal(r.productTests,'NOT_RUN');assert.equal(r.ideIntegration,'NOT_RUN');
  assert.ok(r.alwaysSteeringBytes<=6500);
});
test('clean checkout without the internal-only worklog passes (current.md is not required)',t=>{
  const dir=copy(t);
  assert.equal(fs.existsSync(path.join(dir,'docs/worklog/current.md')),false);
  const r=checkPreparation(dir);assert.equal(r.ok,true,JSON.stringify(r.issues));
  assert.ok(!REQUIRED_DOCS.includes('docs/worklog/current.md'));
  assert.ok(REQUIRED_DOCS.every(file=>!file.startsWith('docs/worklog/')));
});
test('frozen source drift is detected',t=>rejects(t,d=>fs.appendFileSync(path.join(d,'docs/baseline/phantom-repro-kiro-handoff-design-v1.1.md'),'\nchanged\n'),'baseline_changed'));
test('missing source is not PASS',t=>rejects(t,d=>fs.unlinkSync(path.join(d,'docs/baseline/phantom-repro-product-quality-baseline-v1.md')),'baseline_unreadable'));
test('legacy when/then hook shape is rejected',t=>rejects(t,d=>update(d,hooks,h=>{h.hooks[0].when={type:'fileEdited'};}),'legacy_hook_shape'));
test('unbounded hook timeout is rejected',t=>rejects(t,d=>update(d,hooks,h=>{h.hooks[0].timeout=0;}),'hook_timeout'));
test('network-executing hook command is rejected',t=>rejects(t,d=>update(d,hooks,h=>{h.hooks[0].action.command='npx unknown-package';}),'hook_command'));
test('invalid hook JSON is detected',t=>rejects(t,d=>fs.writeFileSync(path.join(d,hooks),'{broken'),'hooks_invalid'));
test('overbroad hook matcher is rejected',t=>rejects(t,d=>update(d,hooks,h=>{h.hooks[0].matcher='.*';}),'hook_matcher_too_broad'));
test('unreviewed extra hook is detected',t=>rejects(t,d=>fs.writeFileSync(path.join(d,'.kiro/hooks/extra.json'),'{}'),'unreviewed_hook'));
test('authorized hook enablement still passes static configuration checks',t=>{
  const dir=copy(t);update(dir,hooks,h=>{for(const x of h.hooks)x.enabled=true;});
  assert.equal(checkPreparation(dir).ok,true);
});
test('workspace MCP addition requires review',t=>rejects(t,d=>update(d,'.kiro/settings/mcp.json',m=>{m.mcpServers.extra={command:'unknown'};}),'workspace_mcp_requires_review'));
test('disabled sandbox is detected, not counted as isolation proof',t=>rejects(t,d=>update(d,'.kiro/settings/sandbox.json',s=>{s.enabled=false;}),'sandbox_policy_changed'));
test('ignore must actually be named in workspace settings',t=>rejects(t,d=>update(d,'.vscode/settings.json',s=>{s['kiroAgent.agentIgnoreFiles']=[];}),'ignore_not_configured'));
test('missing private-directory ignore is detected',t=>rejects(t,d=>{const p=path.join(d,'.kiroignore');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('.prep-private/',''));},'ignore_required_rule'));
test('changed skill name is detected',t=>rejects(t,d=>{const p=path.join(d,'.kiro/skills/phantom-quality-workflow/SKILL.md');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('name: phantom-quality-workflow','name: renamed'));},'skill_name'));
test('missing skill reference is detected',t=>rejects(t,d=>fs.unlinkSync(path.join(d,'.kiro/skills/phantom-quality-workflow/references/four-cell.md')),'skill_unreadable'));
test('extra always-on steering requires review',t=>rejects(t,d=>fs.writeFileSync(path.join(d,'.kiro/steering/extra.md'),'---\ninclusion: always\n---\nextra'),'unreviewed_steering'));
test('missing steering frontmatter is detected',t=>rejects(t,d=>fs.writeFileSync(path.join(d,'.kiro/steering/00-product.md'),'No frontmatter'),'steering_unreadable'));
test('product authorization without a scope changes preparation scope',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{delete p.implementationAuthorizationScope;})),'preparation_scope_changed'));
test('widened authorization scope is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationAuthorizationScope='TASK_A_ALL';})),'preparation_scope_changed'));
test('extra allowed implementation item is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationAllowed.push('runner');})),'preparation_scope_changed'));
test('removed denied implementation item is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='measured_pass');})),'preparation_scope_changed'));
test('changed authorization basis commit is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationAuthorizationBasis.deltaControlCommit='0'.repeat(40);})),'preparation_scope_changed'));
test('scope fields without authorization are rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed'));
test('scoped authorization under the preparation phase is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.phase='preparation';})),'preparation_scope_changed'));
test('unknown phase is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.phase='task-a-core-2';})),'preparation_scope_changed'));
test('A1/A2 scope under the Core-1 or gates phase is rejected',t=>{
  rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.phase='task-a-core-1';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.phase='task-a-core-2-gates';})),'preparation_scope_changed');
});
test('allowing Runner, Generator, UI or Public Summary generation under finalization is rejected',t=>{
  for(const item of ['runner','candidate_generator','ui','public_verification_summary_generation','measured_pass'])
    rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationAllowed.push('runner');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.phase='task-a-core-2-delta-control';})),'preparation_scope_changed');
});
test('the committed Task A Finalization authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',finalization);
  assert.equal(checkPreparation(dir).ok,true);
});
const CLOSED=p=>{for(const k of ['implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])delete p[k];p.productImplementationAuthorized=false;};
// The Task B B1 isolation proof authorization (B1 ACCEPTED, 2026-11-04). It stays recognised exactly and
// cannot be widened; tests start from this exact state instead of the current policy.
function b1(p){
  noExceptions(p);
  p.phase='task-b-b1-isolation';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B1_ISOLATION_PROOF_ONLY';
  p.implementationAuthorizationBasis={taskAIntegrityCommit:'632ea35cde4f7a25f058b08d126b3f89ca544db9',taskBDesignCommit:'609094ebe3ec0b21a13919d9af71a7f091d63508',authorizedBy:'human',date:'2026-11-03'};
  p.implementationAllowed=['lima_version_pin','lima_installation','disposable_linux_vm_probe','vz_backend_probe','isolation_configuration','runner_agent_isolation_scaffold','linux_namespace_probe','cgroup_v2_probe','filesystem_isolation_probe','network_isolation_probe','credential_canary_probe','host_socket_isolation_probe','trial_state_independence_probe','resource_limit_probe','lifecycle_cleanup_scaffold','recovery_ledger_scaffold','engagement_tracer_probe','b1_acceptance_tests','task_b_traceability','kiro_development_evidence'];
  p.implementationDenied=['full_runner_execution_engine','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','public_verification_summary_generation','real_world_bug_e2e'];
}
const fromB1=fn=>p=>{b1(p);fn(p);};
test('the Task B B1 isolation proof authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',b1);
  assert.equal(checkPreparation(dir).ok,true);
});
test('B1 authorization cannot be widened to measured PASS, the generator or a full Runner',t=>{
  for(const item of ['measured_pass','measured_verification_enablement','candidate_generator','full_runner_execution_engine','observation_extractor_registry_implementation'])
    rejects(t,d=>update(d,'prep-policy.json',fromB1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB1(p=>{p.implementationAllowed.push('measured_pass');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB1(p=>{p.implementationAuthorizationBasis.taskBDesignCommit='0'.repeat(40);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB1(p=>{p.phase='task-b-design';})),'preparation_scope_changed');
});
// The Task B B2 Entry Closure authorization (Human Decision, 2026-11-04; closed by the B2-P1a migration, 2026-11-05).
// Frozen here: it stays recognised exactly as its own phase and cannot be widened; tests start from this exact state.
const B2_ENTRY_ALLOWED=['node_runtime_pin','engagement_tracer_comparison_probe','resource_policy_measurement','b2_entry_acceptance_tests','task_b_traceability','kiro_development_evidence'];
const B2_ENTRY_DENIED=['runner_agent','full_runner_execution_engine','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','public_verification_summary_generation','real_world_bug_e2e','b2_product_implementation'];
const B2_ENTRY_BASIS={b1MergeCommit:'caf2253175e01b6f984773929f7aeb8e4e5db2a9',b1DocumentationClosureCommit:'ca38c19cdd222dd659d824610ba7c1e364cda54a',authorizedBy:'human',date:'2026-11-04'};
function b2Entry(p){
  noExceptions(p);
  p.phase='task-b-b2-entry-closure';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_ENTRY_CLOSURE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(B2_ENTRY_BASIS);p.implementationAllowed=[...B2_ENTRY_ALLOWED];p.implementationDenied=[...B2_ENTRY_DENIED];
}
const fromB2Entry=fn=>p=>{b2Entry(p);fn(p);};
// The Task B B2-P1a Runner Policy authorization (Human Decision B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT,
// HD_B2P_14A, 2026-11-05). RETIRED by the B2-P1b + P1d offline migration (B2_P1A_ACCEPTED, 2026-11-05): preserved as a
// byte-identical fixture with a fixed SHA-256, recorded exactly by the checker, and never accepted again as a live policy.
const P1A_ALLOWED=['runner_policy_types','admission_estimate','run_deadline_decision','trial_outcome_classification','resource_policy_invariant','engagement_method_consistency_preflight','controller_statistics','b2_p1a_unit_tests','task_b_traceability','kiro_development_evidence'];
const P1A_DENIED=['runner_agent','full_runner_execution_engine','controller_state_machine_io','run_ledger_io','vm_lifecycle_backend','lima_invocation','network_access','child_process_spawn','node_runtime_download','b2_entry_probe_execution','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','public_verification_summary_generation','real_world_bug_e2e','b2_product_implementation_beyond_p1a'];
const P1A_BASIS={b2p0DesignCommit:'7c6cfe31eeb71e2848f183d6ddaf6c36d83d390d',authorizedBy:'human',date:'2026-11-05'};
const FROZEN_P1A_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-p1a-runner-policy-prep-policy.json');
const FROZEN_P1A_POLICY_SHA256='bce41b839301622df69dde09fd7924cfdc244aebed6410cd46642462ec0e4a09';
const frozenP1a=()=>JSON.parse(fs.readFileSync(FROZEN_P1A_POLICY,'utf8'));
function p1a(p){
  noExceptions(p);
  p.phase='task-b-b2-p1a-runner-policy';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_P1A_RUNNER_POLICY_ONLY';
  p.implementationAuthorizationBasis=structuredClone(P1A_BASIS);p.implementationAllowed=[...P1A_ALLOWED];p.implementationDenied=[...P1A_DENIED];
}
const fromP1a=fn=>p=>{p1a(p);fn(p);};
// The Task B B2-P1b + P1d offline authorization (Human Decision B2_P1A_ACCEPTED + B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED,
// 2026-11-05). RETIRED by the B2-P1c offline backend migration (B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS, 2026-11-05):
// byte-identical fixture with a fixed SHA-256, recorded exactly by the checker, never accepted again as a live policy.
const P1BD_ALLOWED=['b2_p1a_code_reuse_and_fixes','controller_state_machine','write_ahead_run_ledger','test_tempdir_ledger_io','fake_vm_backend_interface','node_runtime_asset_offline_verification','b2_p1bd_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const P1BD_DENIED=['runner_agent','full_runner_execution_engine','run_ledger_io_outside_test_tempdir','vm_lifecycle_backend','lima_invocation','network_access','child_process_spawn','node_runtime_download','node_runtime_execution','b2_entry_probe_execution','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','public_verification_summary_generation','real_world_bug_e2e','b2_product_implementation_beyond_p1bd'];
const P1BD_BASIS={b2p1aAcceptedCommit:'dc35f2548875cc962d8f3d7a41541f06895212fa',authorizedBy:'human',date:'2026-11-05'};
const FROZEN_P1BD_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-p1bd-offline-prep-policy.json');
const FROZEN_P1BD_POLICY_SHA256='bd1b2e741555ba2a1487871084d7caf510579b45befecd8200c7e283c0a8ec18';
const frozenP1bd=()=>JSON.parse(fs.readFileSync(FROZEN_P1BD_POLICY,'utf8'));
function p1bd(p){
  noExceptions(p);
  p.phase='task-b-b2-p1bd-offline';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_P1BD_OFFLINE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(P1BD_BASIS);p.implementationAllowed=[...P1BD_ALLOWED];p.implementationDenied=[...P1BD_DENIED];
}
const fromP1bd=fn=>p=>{p1bd(p);fn(p);};
test('B2-P1b + P1d keeps Lima, real VMs, network, Node.js execution, child processes, Runner Agent, P1c+ and Measured Verification denied',()=>{
  for(const item of ['runner_agent','full_runner_execution_engine','run_ledger_io_outside_test_tempdir','vm_lifecycle_backend','lima_invocation','network_access','child_process_spawn','node_runtime_download','node_runtime_execution','b2_entry_probe_execution','production_target_execution','engagement_extractor_implementation','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','b2_product_implementation_beyond_p1bd'])
    assert.ok(P1BD_DENIED.includes(item),item);
  for(const item of P1BD_ALLOWED)assert.ok(!P1BD_DENIED.includes(item),item);
  // Every B2-P1a denied item stays denied, except the state machine / ledger I/O (narrowed to the test temporary
  // directory) and b2_product_implementation_beyond_p1a (narrowed to *_beyond_p1bd).
  const narrowed={controller_state_machine_io:'controller_state_machine',run_ledger_io:'run_ledger_io_outside_test_tempdir',b2_product_implementation_beyond_p1a:'b2_product_implementation_beyond_p1bd'};
  for(const item of P1A_DENIED){
    if(Object.hasOwn(narrowed,item))assert.ok(P1BD_DENIED.includes(narrowed[item])||P1BD_ALLOWED.includes(narrowed[item]),item);
    else assert.ok(P1BD_DENIED.includes(item),item);
  }
  // No B2 Entry probe item and no B2-P1a-only label is allowed.
  for(const item of ['node_runtime_pin','engagement_tracer_comparison_probe','resource_policy_measurement','b2_entry_acceptance_tests',...P1A_ALLOWED.filter(x=>!['task_b_traceability','kiro_development_evidence'].includes(x))])
    assert.ok(!P1BD_ALLOWED.includes(item),item);
});
// The Task B B2-P1c offline backend authorization (Human Decision B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS +
// HD_B2P_17_APPROVED + B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED, 2026-11-05). RETIRED by the B2 real execution
// readiness migration (B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS, 2026-11-05): byte-identical fixture, fixed SHA-256.
const P1C_ALLOWED=['b2_p1abd_code_reuse_and_fixes','runtime_pin_trust_boundary','private_ledger_store_implementation','test_tempdir_ledger_io','lima_backend_implementation','lima_command_builder','fake_lima_transport','vm_overhead_segment_recording','real_runtime_archive_offline_read','b2_p1c_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const P1C_DENIED=['runner_agent','full_runner_execution_engine','production_private_ledger_write','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','child_process_spawn','node_runtime_download','node_runtime_execution','b2_entry_probe_execution','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','public_verification_summary_generation','real_world_bug_e2e','b2_product_implementation_beyond_p1c'];
const P1C_BASIS={b2p1bdReviewedCommit:'2853fffc51eb62469c902dd82cd4952a9cc6a137',authorizedBy:'human',date:'2026-11-05'};
const FROZEN_P1C_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-p1c-offline-backend-prep-policy.json');
const FROZEN_P1C_POLICY_SHA256='25752e26e73acdf07634eb85174d35f33fc074508062c5a3f9c0c313bdb21900';
const frozenP1c=()=>JSON.parse(fs.readFileSync(FROZEN_P1C_POLICY,'utf8'));
function p1c(p){
  noExceptions(p);
  p.phase='task-b-b2-p1c-offline-backend';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY';
  p.implementationAuthorizationBasis=structuredClone(P1C_BASIS);p.implementationAllowed=[...P1C_ALLOWED];p.implementationDenied=[...P1C_DENIED];
}
const fromP1c=fn=>p=>{p1c(p);fn(p);};
// The Task B B2 real execution readiness authorization, code only (Human Decision B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS +
// B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED, 2026-11-05). RETIRED by the B2 pre-smoke hardening migration
// (B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED, 2026-11-05): byte-identical fixture with a fixed SHA-256.
const RR_ALLOWED=['b2_p1abcd_code_reuse_and_fixes','real_lima_transport_code','fake_process_adapter_tests','private_ledger_controller_integration','human_gated_execution_entry_code','one_vm_smoke_plan','test_tempdir_ledger_io','real_runtime_archive_offline_read','b2_real_readiness_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const RR_DENIED=['runner_agent','full_runner_execution_engine','production_private_ledger_write','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','child_process_spawn','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','guest_execution','network_access','node_runtime_download','node_runtime_execution','b2_entry_probe_execution','production_target_execution','real_user_project_execution','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','aws','github_integration_product_feature','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','public_verification_summary_generation','real_world_bug_e2e','b2_product_implementation_beyond_real_readiness'];
const RR_BASIS={b2p1cReviewedCommit:'e34e28258dcd0473037c3b1b9b819fe01225c4a2',authorizedBy:'human',date:'2026-11-05'};
test('B2-P1c keeps limactl / VM execution, real transport, network, Node.js execution, child processes, production ledger writes, P2+ and Measured Verification denied',()=>{
  for(const item of ['runner_agent','full_runner_execution_engine','production_private_ledger_write','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','child_process_spawn','node_runtime_download','node_runtime_execution','b2_entry_probe_execution','production_target_execution','engagement_extractor_implementation','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','b2_product_implementation_beyond_p1c'])
    assert.ok(P1C_DENIED.includes(item),item);
  for(const item of P1C_ALLOWED)assert.ok(!P1C_DENIED.includes(item),item);
  // Every B2-P1b + P1d denied item stays denied, except three that are narrowed: the ledger outside a test temporary
  // directory (implementation allowed, production write denied), the VM lifecycle backend (code allowed, execution
  // denied) and *_beyond_p1bd (narrowed to *_beyond_p1c).
  const narrowed={run_ledger_io_outside_test_tempdir:'production_private_ledger_write',vm_lifecycle_backend:'vm_lifecycle_execution',b2_product_implementation_beyond_p1bd:'b2_product_implementation_beyond_p1c'};
  for(const item of P1BD_DENIED){
    if(Object.hasOwn(narrowed,item))assert.ok(P1C_DENIED.includes(narrowed[item]),item);
    else assert.ok(P1C_DENIED.includes(item),item);
  }
  // No earlier phase-only label is allowed.
  for(const item of [...P1A_ALLOWED,...P1BD_ALLOWED].filter(x=>!['task_b_traceability','kiro_development_evidence','task_b_design_alignment','test_tempdir_ledger_io'].includes(x)))
    assert.ok(!P1C_ALLOWED.includes(item),item);
});
const FROZEN_RR_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-real-readiness-prep-policy.json');
const FROZEN_RR_POLICY_SHA256='15fc54631f5f4c6c2103da7939fa277612f0404308dc8d64fd9ab35a34451168';
const frozenRr=()=>JSON.parse(fs.readFileSync(FROZEN_RR_POLICY,'utf8'));
function rr(p){
  noExceptions(p);
  p.phase='task-b-b2-real-readiness';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_REAL_READINESS_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(RR_BASIS);p.implementationAllowed=[...RR_ALLOWED];p.implementationDenied=[...RR_DENIED];
}
const fromRr=fn=>p=>{rr(p);fn(p);};
// The Task B B2 pre-smoke hardening authorization, code only (Human Decision B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED,
// 2026-11-05, basis = reviewed readiness commit 3d4ba3d). Retired: see FROZEN_PS_POLICY below.
const PS_ALLOWED=['authorization_policy_migration','previous_policy_freezing','human_authorization_verification_code','trusted_execution_context_design','head_integrity_verification_code','private_run_registry_implementation','ledger_recovery_hardening','human_gate_integration_code','one_vm_execution_orchestration_code','real_process_adapter_source_only_preparation','fake_process_adapter_tests','evidence_provenance_hardening','test_tempdir_ledger_io','b2_pre_smoke_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const PS_DENIED=['runner_agent','full_runner_execution_engine','child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_download','node_runtime_execution','production_target_execution','real_user_project_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','b2_entry_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','github_integration_product_feature','public_verification_summary_generation','real_world_bug_e2e','b2_p2_and_later_execution_features'];
const PS_BASIS={b2RealReadinessReviewedCommit:'3d4ba3d84e11b8873ad97c55691dedf9bb658a3d',authorizedBy:'human',date:'2026-11-05'};
// The B2 pre-smoke hardening authorization was RETIRED by the B2 async boundary hardening migration
// (B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED, 2026-11-05): byte-identical fixture with a fixed SHA-256.
const FROZEN_PS_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-pre-smoke-hardening-prep-policy.json');
const FROZEN_PS_POLICY_SHA256='d5f410c80d332139a7358cac04af3b7f74d4293e1b121bde7b08fa9a735bed08';
const frozenPs=()=>JSON.parse(fs.readFileSync(FROZEN_PS_POLICY,'utf8'));
function ps(p){
  noExceptions(p);
  p.phase='task-b-b2-pre-smoke-hardening';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(PS_BASIS);p.implementationAllowed=[...PS_ALLOWED];p.implementationDenied=[...PS_DENIED];
}
const fromPs=fn=>p=>{ps(p);fn(p);};
// The Task B B2 async execution boundary & trusted adapter hardening authorization, code only (Human Decision
// B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed pre-smoke commit 09f8655). Retired: see
// FROZEN_AB_POLICY below.
const AB_ALLOWED=['authorization_policy_migration','previous_policy_freezing','async_controller_implementation','async_transport_backend_implementation','async_process_supervisor','process_primitive_interface_and_fakes','trusted_adapter_hardening','production_execution_path_restriction','code_integrity_scope_expansion','evidence_provenance_hardening','registry_correctness_fixes','test_tempdir_ledger_io','b2_async_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const AB_DENIED=['runner_agent','full_runner_execution_engine','child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_download','node_runtime_execution','production_target_execution','real_user_project_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','b2_entry_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','github_integration_product_feature','public_verification_summary_generation','real_world_bug_e2e','b2_p2_and_later_execution_features','os_process_binding_implementation','trust_anchor_or_signing_key_generation'];
const AB_BASIS={b2PreSmokeHardeningReviewedCommit:'09f86557297dc10e0f4ccdfce2074585ecfc27d5',authorizedBy:'human',date:'2026-11-05'};
// The B2 async boundary hardening authorization was RETIRED by the B2 OS binding safety closure migration
// (B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05): byte-identical fixture with a fixed SHA-256.
const FROZEN_AB_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-async-boundary-hardening-prep-policy.json');
const FROZEN_AB_POLICY_SHA256='2d1a08c702a7f14436ed7f94b6e1dd9867aa7b61e922ab167aef6d84c2ef6694';
const frozenAb=()=>JSON.parse(fs.readFileSync(FROZEN_AB_POLICY,'utf8'));
function ab(p){
  noExceptions(p);
  p.phase='task-b-b2-async-boundary-hardening';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(AB_BASIS);p.implementationAllowed=[...AB_ALLOWED];p.implementationDenied=[...AB_DENIED];
}
const fromAb=fn=>p=>{ab(p);fn(p);};
// The Task B B2 OS binding & execution safety closure authorization, code only (Human Decision
// B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed async boundary commit f4a1ecf). Retired:
// see FROZEN_OS_POLICY below.
const OS_ALLOWED=['authorization_policy_migration','previous_policy_freezing','execution_boundary_hardening','async_supervisor_hardening','os_process_binding_source_implementation','isolated_child_process_source_import','timer_monotonic_clock_source_implementation','config_writer_source_implementation','trusted_capability_factory_design','fake_os_primitive_tests','test_tempdir_ledger_io','b2_os_binding_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const OS_DENIED=['runner_agent','full_runner_execution_engine','child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_download','node_runtime_execution','production_target_execution','real_user_project_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','b2_entry_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','github_integration_product_feature','public_verification_summary_generation','real_world_bug_e2e','b2_p2_and_later_execution_features','os_process_binding_execution','trust_anchor_or_signing_key_generation','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement'];
const OS_BASIS={b2AsyncBoundaryHardeningReviewedCommit:'f4a1ecf3f0e90e3c764c8bf69401e4947f199627',authorizedBy:'human',date:'2026-11-05'};
// The B2 OS binding safety closure authorization was RETIRED by the B2 process ownership closure migration
// (B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05): byte-identical fixture with a fixed SHA-256.
const FROZEN_OS_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-os-binding-safety-closure-prep-policy.json');
const FROZEN_OS_POLICY_SHA256='78dc9a5c0f1f339ba6739a04b4596702b8b4fc7faafb0aa4a52edee84cd447bc';
const frozenOs=()=>JSON.parse(fs.readFileSync(FROZEN_OS_POLICY,'utf8'));
function osb(p){
  noExceptions(p);
  p.phase='task-b-b2-os-binding-safety-closure';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(OS_BASIS);p.implementationAllowed=[...OS_ALLOWED];p.implementationDenied=[...OS_DENIED];
}
const fromOs=fn=>p=>{osb(p);fn(p);};
// The Task B B2 process ownership & recovery safety closure authorization, code only (Human Decision
// B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed OS binding safety closure commit c192b5a).
// Retired: see FROZEN_PO_POLICY below.
const PO_ALLOWED=['authorization_policy_migration','previous_policy_freezing','process_ownership_state_machine','process_group_signal_safety','late_start_ownership_hardening','handle_lifecycle_hardening','config_writer_crash_consistency','orphan_detection_reconciliation_design','recovery_invariant_hardening','fake_os_primitive_tests','test_tempdir_ledger_io','b2_process_ownership_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const PO_DENIED=['runner_agent','full_runner_execution_engine','child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_download','node_runtime_execution','production_target_execution','real_user_project_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','b2_entry_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','github_integration_product_feature','public_verification_summary_generation','real_world_bug_e2e','b2_p2_and_later_execution_features','os_process_binding_execution','trust_anchor_or_signing_key_generation','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','production_vm_config_write','trusted_wall_clock_enablement'];
const PO_BASIS={b2OsBindingSafetyClosureReviewedCommit:'c192b5a9c8dbb1baff4d638ee1076befe38801d9',authorizedBy:'human',date:'2026-11-05'};
// The B2 process ownership closure authorization was RETIRED by the B2 durable ownership final safety migration
// (B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED, 2026-11-05): byte-identical fixture with a fixed SHA-256.
const FROZEN_PO_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-process-ownership-closure-prep-policy.json');
const FROZEN_PO_POLICY_SHA256='da70aba5f6c28fdcf9d287463af94e42db76f672202bd116ae5d643f49853948';
const frozenPo=()=>JSON.parse(fs.readFileSync(FROZEN_PO_POLICY,'utf8'));
function pob(p){
  noExceptions(p);
  p.phase='task-b-b2-process-ownership-closure';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(PO_BASIS);p.implementationAllowed=[...PO_ALLOWED];p.implementationDenied=[...PO_DENIED];
}
const fromPo=fn=>p=>{pob(p);fn(p);};
// The Task B B2 durable ownership & final safety closure authorization, code only (Human Decision
// B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed process ownership closure commit 55ed4e8).
// Retired: see FROZEN_DO_POLICY below.
const DO_ALLOWED=['authorization_policy_migration','previous_policy_freezing','async_ownership_watcher_fix','durable_ownership_journal','private_registry_recovery_audit_integration','crash_consistency_design','file_identity_fail_closed','concurrent_ownership_reservation','synthetic_fault_injection','fake_os_primitive_tests','test_tempdir_ledger_io','b2_durable_ownership_synthetic_tests','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const DO_DENIED=['runner_agent','full_runner_execution_engine','child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_download','node_runtime_execution','production_target_execution','real_user_project_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','b2_entry_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','candidate_generator','automatic_phantom_generation','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','sharing','ui','github_integration_product_feature','public_verification_summary_generation','real_world_bug_e2e','b2_p2_and_later_execution_features','os_process_binding_execution','trust_anchor_or_signing_key_generation','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','production_vm_config_write','trusted_wall_clock_enablement','production_ownership_journal_write'];
const DO_BASIS={b2ProcessOwnershipClosureReviewedCommit:'55ed4e8edbc6f8a0fd96aa7ec629f760dc1a36dd',authorizedBy:'human',date:'2026-11-05'};
// The B2 durable ownership final safety authorization was RETIRED by the B2 limited OS harness preparation migration
// (B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_DO_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-durable-ownership-final-safety-prep-policy.json');
const FROZEN_DO_POLICY_SHA256='57a695f06e0b3ea429fa23b457eeae30cd89bcc24e5c859a5d9aeb5d7781dcd0';
const frozenDo=()=>JSON.parse(fs.readFileSync(FROZEN_DO_POLICY,'utf8'));
function dob(p){
  noExceptions(p);
  p.phase='task-b-b2-durable-ownership-final-safety';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(DO_BASIS);p.implementationAllowed=[...DO_ALLOWED];p.implementationDenied=[...DO_DENIED];
}
const fromDo=fn=>p=>{dob(p);fn(p);};
// The Task B B2 limited OS process lifecycle harness preparation authorization, code only (Human Decision
// B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed durable ownership final safety commit a9a6f17).
const LH_ALLOWED=['authorization_policy_migration','previous_policy_freezing','isolated_os_lifecycle_test_harness','harness_safety_gate_and_allowlist','durable_ownership_journal_test_integration','harness_evidence_schema','synthetic_process_lifecycle_tests','synthetic_fault_injection','fake_os_primitive_tests','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const LH_DENIED=[...DO_DENIED,'os_lifecycle_harness_execution_enablement','real_os_verified_evidence_generation'];
const LH_BASIS={b2DurableOwnershipFinalSafetyReviewedCommit:'a9a6f17e7f7bf0b9f7b1e975a1cf03731ccba45d',authorizedBy:'human',date:'2026-11-06'};
// The B2 limited OS harness preparation authorization was RETIRED by the B2 limited OS execution preparation migration
// (B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_LH_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-limited-os-harness-preparation-prep-policy.json');
const FROZEN_LH_POLICY_SHA256='3eeef29b85fc399a02507ad9fa44f8d98ada98de58dc578a8afe9719e71c03e1';
const frozenLh=()=>JSON.parse(fs.readFileSync(FROZEN_LH_POLICY,'utf8'));
function lhb(p){
  noExceptions(p);
  p.phase='task-b-b2-limited-os-harness-preparation';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(LH_BASIS);p.implementationAllowed=[...LH_ALLOWED];p.implementationDenied=[...LH_DENIED];
}
const fromLh=fn=>p=>{lhb(p);fn(p);};
// The Task B B2 limited OS execution preparation authorization, code only (Human Decision
// B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed limited OS harness preparation commit 5e89b5c).
const EP_ALLOWED=['authorization_policy_migration','previous_policy_freezing','harness_entry_interface_preparation','execution_precondition_design','dedicated_inert_ci_workflow','evidence_eligibility_rules','fake_os_primitive_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const EP_DENIED=[...LH_DENIED,'real_os_binding_wiring','real_os_verified_evidence_issuance','ci_real_os_job_execution','trusted_human_key_enablement'];
const EP_BASIS={b2LimitedOsHarnessPreparationReviewedCommit:'5e89b5cba9b419a6085f4741726480d53b76c084',authorizedBy:'human',date:'2026-11-06'};
// The B2 limited OS execution preparation authorization was RETIRED by the B2 HS-01 real OS safety closure migration
// (B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_EP_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-limited-os-execution-preparation-prep-policy.json');
const FROZEN_EP_POLICY_SHA256='dff602b85b7ee96d4557653142a792b08e7d568a32fc38ed607feaeffbc31fc1';
const frozenEp=()=>JSON.parse(fs.readFileSync(FROZEN_EP_POLICY,'utf8'));
function epb(p){
  noExceptions(p);
  p.phase='task-b-b2-limited-os-execution-preparation';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(EP_BASIS);p.implementationAllowed=[...EP_ALLOWED];p.implementationDenied=[...EP_DENIED];
}
const fromEp=fn=>p=>{epb(p);fn(p);};
// The Task B B2 HS-01 real OS safety closure authorization, code only (Human Decision
// B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed limited OS execution preparation commit 4bea0f4).
const SC_ALLOWED=['authorization_policy_migration','previous_policy_freezing','narrow_os_binding_source_change','child_working_directory_contract','binding_provenance_design','observation_event_trace','real_os_evidence_eligibility_hardening','fake_os_primitive_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const SC_DENIED=[...EP_DENIED,'actual_signal_zero_probe','real_os_binding_execution_enablement'];
const SC_BASIS={b2LimitedOsExecutionPreparationReviewedCommit:'4bea0f4585994fe4f5d64019398c3290ccb1369d',authorizedBy:'human',date:'2026-11-06'};
// The B2 HS-01 real OS safety closure authorization was RETIRED by the B2 HS-01 real OS wiring source-only migration
// (B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_SC_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-hs01-real-os-safety-closure-prep-policy.json');
const FROZEN_SC_POLICY_SHA256='275f520996b124e84f2a71ab023315e6b65badfd388331dd2a92a98398f261a3';
const frozenSc=()=>JSON.parse(fs.readFileSync(FROZEN_SC_POLICY,'utf8'));
function scb(p){
  noExceptions(p);
  p.phase='task-b-b2-hs01-real-os-safety-closure';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(SC_BASIS);p.implementationAllowed=[...SC_ALLOWED];p.implementationDenied=[...SC_DENIED];
}
const fromSc=fn=>p=>{scb(p);fn(p);};
// The Task B B2 HS-01 real OS wiring SOURCE ONLY authorization (Human Decision
// B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED, AUTHORIZED_WITH_CONDITIONS, 2026-11-06, basis = reviewed commit 5296bc6).
const SW_ALLOWED=['authorization_policy_migration','previous_policy_freezing','trusted_intent_journal_identity_fix','closed_journal_fix','real_os_binding_wiring_source_only','fake_os_primitive_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const SW_DENIED=[...SC_DENIED.filter(x=>x!=='real_os_binding_wiring'),'real_os_primitive_release'];
const SW_BASIS={b2Hs01WiringPreparationReviewedCommit:'5296bc6cc4f3c4ecb3a0ffe4eb8e4325c856c1a3',authorizedBy:'human',date:'2026-11-06'};
// The B2 HS-01 real OS wiring source-only authorization was RETIRED by the B2 HS-01 execution entry code-only migration
// (B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_SW_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-hs01-real-os-wiring-source-only-prep-policy.json');
const FROZEN_SW_POLICY_SHA256='0fffdf982c71c191800990d1ae5e2d302ade8f3621716c5908cd446a2943e903';
const frozenSw=()=>JSON.parse(fs.readFileSync(FROZEN_SW_POLICY,'utf8'));
function swb(p){
  noExceptions(p);
  p.phase='task-b-b2-hs01-real-os-wiring-source-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(SW_BASIS);p.implementationAllowed=[...SW_ALLOWED];p.implementationDenied=[...SW_DENIED];
}
const fromSw=fn=>p=>{swb(p);fn(p);};
// The Task B B2 HS-01 execution entry CODE ONLY authorization (Human Decision
// B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed Gate A commit 74d1636, CI 42194032600).
const EE_ALLOWED=['authorization_policy_migration','previous_policy_freezing','hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only','fake_os_primitive_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const EE_DENIED=[...SW_DENIED,'repository_settings_change'];
const EE_BASIS={b2Hs01RealOsWiringSourceOnlyReviewedCommit:'74d1636d3cfedf6ea0ca9469e4c5db0ac7461ff8',authorizedBy:'human',date:'2026-11-06'};
// The B2 HS-01 execution entry code-only authorization was RETIRED by the B2 HS-01 CWD preflight code-only migration
// (B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZED, 2026-11-06): byte-identical fixture with a fixed SHA-256.
const FROZEN_EE_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-hs01-execution-entry-code-only-prep-policy.json');
const FROZEN_EE_POLICY_SHA256='f9700b76ac74a2d659573e63982a834794e03b6d77b8836f78bbac50eb4a83b4';
const frozenEe=()=>JSON.parse(fs.readFileSync(FROZEN_EE_POLICY,'utf8'));
function eeb(p){
  noExceptions(p);
  p.phase='task-b-b2-hs01-execution-entry-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(EE_BASIS);p.implementationAllowed=[...EE_ALLOWED];p.implementationDenied=[...EE_DENIED];
}
const fromEe=fn=>p=>{eeb(p);fn(p);};
// The Task B B2 HS-01 CWD preflight CODE ONLY authorization (Human Decision
// B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed commit 9be4aaf, CI 42208938025).
const CP_ALLOWED=['authorization_policy_migration','previous_policy_freezing','hs01_binding_cwd_contract_attestation_source_change','hs01_primitive_trace_pairing_preflight','hs01_event_chain_cwd_contract_update','fake_os_primitive_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'];
const CP_DENIED=[...EE_DENIED];
const CP_BASIS={b2Hs01ExecutionEntryReviewedCommit:'9be4aaff1bfb90464d1af9c49197b070263b8b72',authorizedBy:'human',date:'2026-11-06'};
// The B2 HS-01 CWD preflight code-only authorization was RETIRED by the synthetic product E2E CLI code-only migration
// (ACCEPTED_WITH_CONDITIONS, 2026-11-06 JST): byte-identical fixture with a fixed SHA-256.
const FROZEN_CP_POLICY=path.join(ROOT,'tools/prep/fixtures/b2-hs01-cwd-preflight-code-only-prep-policy.json');
const FROZEN_CP_POLICY_SHA256='d84c8d96f10909cdbf90156eec567c5faba0f1083721c5acd3a90e5548078641';
const frozenCp=()=>JSON.parse(fs.readFileSync(FROZEN_CP_POLICY,'utf8'));
function cpb(p){
  noExceptions(p);
  p.phase='task-b-b2-hs01-cwd-preflight-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(CP_BASIS);p.implementationAllowed=[...CP_ALLOWED];p.implementationDenied=[...CP_DENIED];
}
const fromCp=fn=>p=>{cpb(p);fn(p);};
// The synthetic product E2E CLI CODE ONLY authorization (Human Decision ACCEPTED_WITH_CONDITIONS,
// 2026-11-06 JST, basis = reviewed commit 9e473d5). A synthetic verification demo CLI; not a product E2E run.
const SP_ALLOWED=['authorization_policy_migration','previous_policy_freezing','synthetic_cli_entry_code_only','synthetic_four_cell_fixture_authoring','synthetic_evidence_bundle_write_and_reload','verifier_core_public_api_consumption','synthetic_invalid_candidate_rejection','synthetic_bundle_tamper_rejection','synthetic_result_labelling','synthetic_cli_tests','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','synthetic_cli_traceability','kiro_development_evidence'];
const SP_ADDED_DENIED=['cli_runner_recorded_minting','in_process_candidate_or_target_execution','task_a_verifier_or_contract_change','synthetic_evidence_promotion_to_measured','runner_controller_integration','ci_workflow_or_root_test_script_integration'];
const SP_DENIED=[...CP_DENIED,...SP_ADDED_DENIED];
const SP_BASIS={b2Hs01CwdPreflightReviewedCommit:'9e473d5a579f031d32b36f045225fcc470ca5407',authorizedBy:'human',date:'2026-11-06'};
// The synthetic product E2E CLI code-only authorization was RETIRED by the synthetic CLI CI integration code-only
// migration (ACCEPTED_WITH_CONDITIONS, 2026-11-07 JST): byte-identical fixture with a fixed SHA-256.
const FROZEN_SP_POLICY=path.join(ROOT,'tools/prep/fixtures/synthetic-product-e2e-cli-code-only-prep-policy.json');
const FROZEN_SP_POLICY_SHA256='d5513979dd4a14dd75e7b5c954f9c5edd270ace20f0ca976a92caae97703e9d0';
const frozenSp=()=>JSON.parse(fs.readFileSync(FROZEN_SP_POLICY,'utf8'));
function spb(p){
  noExceptions(p);
  p.phase='synthetic-product-e2e-cli-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(SP_BASIS);p.implementationAllowed=[...SP_ALLOWED];p.implementationDenied=[...SP_DENIED];
}
const fromSp=fn=>p=>{spb(p);fn(p);};
// Current state: the synthetic CLI CI integration CODE ONLY authorization (Human Decision ACCEPTED_WITH_CONDITIONS,
// 2026-11-07 JST, basis = reviewed commit e44d1bd). The 59 earlier denied items are kept in order, including
// ci_workflow_or_root_test_script_integration. Its single exception (two exact package.json script values) is recorded
// in implementationDeniedExceptions; six appended denied items name what the denied item still covers.
const CI_ALLOWED=['authorization_policy_migration','previous_policy_freezing','root_npm_test_script_synthetic_cli_inclusion','root_typecheck_script_synthetic_cli_inclusion','readme_verification_state_correction','synthetic_cli_tests','test_tempdir_ledger_io','next_human_gate_proposal_documentation','kiro_development_evidence'];
const CI_ADDED_DENIED=['ci_workflow_change','root_npm_script_set_change','root_npm_script_change_beyond_synthetic_cli_inclusion','package_json_non_script_change','dependency_addition','package_lock_change'];
const CI_DENIED=[...SP_DENIED,...CI_ADDED_DENIED];
const CI_BASIS={syntheticCliReadmeReviewedCommit:'e44d1bd11d7b93c1bc322bd554922d11e237da63',authorizedBy:'human',date:'2026-11-07'};
const CI_TEST_BEFORE='node --test "packages/verifier-core/test/**/*.test.ts" "packages/runner-controller/test/**/*.test.ts"';
const CI_TEST_AFTER='node --test "packages/verifier-core/test/**/*.test.ts" "packages/runner-controller/test/**/*.test.ts" "packages/synthetic-cli/test/**/*.test.ts"';
const CI_TYPECHECK_BEFORE='tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json';
const CI_TYPECHECK_AFTER='tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json';
const CI_EXCEPTIONS=[{
  denied:'ci_workflow_or_root_test_script_integration',
  deniedScope:'Any CI workflow change and any root npm script change that adds tests or type checks to CI.',
  exceptionAllowed:['root_npm_test_script_synthetic_cli_inclusion','root_typecheck_script_synthetic_cli_inclusion'],
  exceptionScope:'Only these two value changes in package.json. Every other part of the denied item stays denied.',
  file:'package.json',
  scriptChanges:[{script:'test',before:CI_TEST_BEFORE,after:CI_TEST_AFTER},{script:'typecheck',before:CI_TYPECHECK_BEFORE,after:CI_TYPECHECK_AFTER}],
  stillDenied:[...CI_ADDED_DENIED],
}];
// Frozen while this scope is live: the parts of the repository the exception does not cover.
const CI_PACKAGE_JSON_NON_SCRIPT={name:'phantom-repro',version:'0.0.0',private:true,type:'module',license:'Apache-2.0',engines:{node:'>=22.18.0'},workspaces:['packages/verifier-core','packages/runner-controller'],devDependencies:{'@types/node':'26.6.6',typescript:'5.9.3'}};
const CI_OTHER_SCRIPTS={'test:b1':'node --test tools/b1/test/','test:b2-entry':'node --test tools/b2-entry/test/'};
const CI_PACKAGE_LOCK_SHA256='3f23426732fce109893949a58f91dba843d3784e4198db211033d59be470a0cf';
const CI_VERIFY_WORKFLOW_SHA256='162c1d5aa28c498515e65b1ed867af18f89a46be314af363852884cf7c8be9c9';
// The synthetic CLI CI integration code-only authorization was RETIRED by the Phantom Studio client UI code-only
// migration (Policy v2, ACCEPTED_WITH_CONDITIONS, 2026-11-07 JST): byte-identical fixture with a fixed SHA-256.
// Its exception stays only in this frozen record; it is never carried into the new scope.
const FROZEN_CI_POLICY=path.join(ROOT,'tools/prep/fixtures/synthetic-cli-ci-integration-code-only-prep-policy.json');
const FROZEN_CI_POLICY_SHA256='423416f84e2ce7528fdbb43168dfc4479724c79445c81a9e43f9c4502fc72177';
const frozenCi=()=>JSON.parse(fs.readFileSync(FROZEN_CI_POLICY,'utf8'));
function cib(p){
  p.phase='synthetic-cli-ci-integration-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(CI_BASIS);p.implementationAllowed=[...CI_ALLOWED];p.implementationDenied=[...CI_DENIED];p.implementationDeniedExceptions=structuredClone(CI_EXCEPTIONS);
}
const fromCi=fn=>p=>{cib(p);fn(p);};
// Current state: the Phantom Studio client UI CODE ONLY authorization (Policy v2, Human Decision
// ACCEPTED_WITH_CONDITIONS, 2026-11-07 JST, basis = CI-verified commit f52cad0). 26 Allowed, 65 + 16 Denied,
// 7 phase-bound exceptions. REAL_OS, VM, Runner, generator, measured PASS, network, sharing, push and merge stay denied.
const UI_ALLOWED=["authorization_policy_migration","previous_policy_freezing","studio_electron_main_process","studio_preload_typed_ipc","studio_react_renderer","studio_design_system","studio_screens","studio_approved_assets","studio_state_driven_animation","studio_local_settings_persistence","synthetic_bundle_read_adapter","runner_adapter_interface_only","studio_unit_component_ipc_tests","studio_accessibility_tests","studio_electron_launch_tests","studio_visual_review_screenshots","studio_macos_packaging_local","root_workspace_registration_apps_studio","approved_dependency_installation_by_human","root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion","studio_documentation","next_human_gate_proposal_documentation","kiro_development_evidence","test_tempdir_ledger_io","studio_target_conditions_explicit_save"];
const UI_ADDED_DENIED=["renderer_verdict_generation","renderer_evidence_mutation","renderer_node_integration","renderer_arbitrary_command_execution","ipc_unlisted_or_unvalidated_channel","external_navigation_or_remote_content","file_access_outside_user_selected_bundle_settings_or_saved_draft","runner_adapter_execution","ui_backend_operation_simulation","unapproved_or_generated_asset_substitution","auto_update","telemetry_or_crash_report_upload","developer_id_signing_or_notarization","installer_publication_or_release_upload","dependency_outside_approved_list","studio_ci_electron_e2e_without_workflow_gate"];
const UI_DENIED=[...CI_DENIED,...UI_ADDED_DENIED];
const UI_BASIS={"syntheticCliCiVerifiedCommit":"f52cad0dfe863fa520cb6dd9b0e60703529ffb31","authorizedBy":"human","date":"2026-11-07"};
const UI_DEPENDENCIES={"react":"19.3.1","react-dom":"19.3.1","@fontsource/cinzel-decorative":"5.3.0","@fontsource/cormorant-garamond":"5.3.0","@fontsource/inter":"5.3.0","@fontsource/jetbrains-mono":"5.3.0"};
const UI_DEV_DEPENDENCIES={"electron":"45.2.3","@types/react":"19.3.0","@types/react-dom":"19.3.0","vite":"8.3.6","@vitejs/plugin-react":"6.2.1","vitest":"5.1.0","happy-dom":"21.0.4","@testing-library/react":"16.3.3","@testing-library/dom":"10.4.2","@testing-library/user-event":"14.6.8","@playwright/test":"1.65.0","axe-core":"4.14.0","electron-builder":"26.18.0"};
const UI_SCRIPT_CHANGES=[{"script":"test","before":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\"","after":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\" && vitest run --root apps/studio"},{"script":"typecheck","before":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json","after":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json"}];
const UI_WORKSPACES_BEFORE=["packages/verifier-core","packages/runner-controller"];
const UI_WORKSPACES_AFTER=["packages/verifier-core","packages/runner-controller","apps/studio"];
const UI_EXCEPTIONS=[{"denied":"ui","deniedScope":"Any user interface.","exceptionAllowed":["studio_electron_main_process","studio_preload_typed_ipc","studio_react_renderer","studio_design_system","studio_screens","studio_approved_assets","studio_state_driven_animation","studio_local_settings_persistence","studio_visual_review_screenshots","studio_macos_packaging_local","studio_target_conditions_explicit_save"],"exceptionScope":"The Phantom Studio Electron client under apps/studio only. The renderer never decides a verdict; unavailable backend operations stay disabled with their reason.","paths":["apps/studio/**"]},{"denied":"dependency_addition","deniedScope":"Any new dependency.","exceptionAllowed":["approved_dependency_installation_by_human"],"exceptionScope":"Only these exact direct dependencies of apps/studio, installed by the human. Root dependencies are unchanged.","file":"apps/studio/package.json","dependencies":{"react":"19.3.1","react-dom":"19.3.1","@fontsource/cinzel-decorative":"5.3.0","@fontsource/cormorant-garamond":"5.3.0","@fontsource/inter":"5.3.0","@fontsource/jetbrains-mono":"5.3.0"},"devDependencies":{"electron":"45.2.3","@types/react":"19.3.0","@types/react-dom":"19.3.0","vite":"8.3.6","@vitejs/plugin-react":"6.2.1","vitest":"5.1.0","happy-dom":"21.0.4","@testing-library/react":"16.3.3","@testing-library/dom":"10.4.2","@testing-library/user-event":"14.6.8","@playwright/test":"1.65.0","axe-core":"4.14.0","electron-builder":"26.18.0"}},{"denied":"package_lock_change","deniedScope":"Any change to package-lock.json.","exceptionAllowed":["approved_dependency_installation_by_human"],"exceptionScope":"Only the change produced by installing the approved apps/studio dependencies. Every installed entry is resolved from the registry with an integrity hash.","file":"package-lock.json","registry":"https://registry.npmjs.org/"},{"denied":"package_json_non_script_change","deniedScope":"Any change to root package.json outside its scripts.","exceptionAllowed":["root_workspace_registration_apps_studio"],"exceptionScope":"Only appending apps/studio to the root workspaces.","file":"package.json","field":"workspaces","before":["packages/verifier-core","packages/runner-controller"],"after":["packages/verifier-core","packages/runner-controller","apps/studio"]},{"denied":"ci_workflow_or_root_test_script_integration","deniedScope":"Any CI workflow change and any root npm script change that adds tests or type checks to CI.","exceptionAllowed":["root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion"],"exceptionScope":"Only these two script value changes in package.json. Workflows stay unchanged.","file":"package.json","scriptChanges":[{"script":"test","before":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\"","after":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\" && vitest run --root apps/studio"},{"script":"typecheck","before":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json","after":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json"}]},{"denied":"root_npm_script_change_beyond_synthetic_cli_inclusion","deniedScope":"Any root npm script change other than the synthetic CLI inclusion.","exceptionAllowed":["root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion"],"exceptionScope":"Only these two script value changes in package.json. The script set is unchanged.","file":"package.json","scriptChanges":[{"script":"test","before":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\"","after":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\" && vitest run --root apps/studio"},{"script":"typecheck","before":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json","after":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json"}]},{"denied":"child_process_spawn","deniedScope":"Starting any child process.","exceptionAllowed":["studio_electron_launch_tests"],"exceptionScope":"Only Playwright under apps/studio/test/e2e launching Phantom Studio (unpackaged Electron or the locally packaged app), run by the human. Product code never starts a process.","paths":["apps/studio/test/e2e/**"]}];
const UI_EXCEPTION_DENIED=['ui','dependency_addition','package_lock_change','package_json_non_script_change','ci_workflow_or_root_test_script_integration','root_npm_script_change_beyond_synthetic_cli_inclusion','child_process_spawn'];
// The Phantom Studio client UI code-only authorization was RETIRED by the Core Generator code-only migration
// (Stage 1, 2026-11-09): byte-identical fixture with a fixed SHA-256. Its seven exceptions stay only in this frozen record.
const FROZEN_UI_POLICY=path.join(ROOT,'tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json');
const FROZEN_UI_POLICY_SHA256='ac73b5386675c997fe46aca38f5e0d56784b8b433ce028b9b1a87a33f35ab98c';
const frozenUi=()=>JSON.parse(fs.readFileSync(FROZEN_UI_POLICY,'utf8'));
function uib(p){
  p.phase='phantom-studio-client-ui-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(UI_BASIS);p.implementationAllowed=[...UI_ALLOWED];p.implementationDenied=[...UI_DENIED];p.implementationDeniedExceptions=structuredClone(UI_EXCEPTIONS);
}
const fromUi=fn=>p=>{uib(p);fn(p);};
// In-memory probe with the checker's own matchers: a policy is accepted only if it is the live scope exactly
// (authorizationMatchesPolicy). retiredAuthorizationMatches only recognises frozen records and never grants anything.
const asPolicy=fn=>{const p=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));fn(p);return p;};
const matchesAny=p=>authorizationMatchesPolicy(p)||retiredAuthorizationMatches(p);
// Current state: CORE_GENERATOR_CODE_ONLY (Stage 1, basis = Stage 1 migration proposal commit 9203039, human, 2026-11-09). 18 Allowed, 81 + 13 Denied,
// 3 phase-bound exceptions. Generated code is data only: never executed, imported or evaluated.
const CG_EXCEPTION_ITEMS=['candidate_generator_interface','candidate_generator_input_validation','candidate_generator_deterministic_transformation','candidate_generator_artifact_manifest','candidate_generator_provenance','candidate_generator_independence_checks','candidate_generator_admission_decision','candidate_reference_fixture_authoring','candidate_generator_unit_tests','generator_test_tempdir_io'];
const CG_ALLOWED=['authorization_policy_migration','previous_policy_freezing',...CG_EXCEPTION_ITEMS.slice(0,8),'verifier_core_public_api_consumption',...CG_EXCEPTION_ITEMS.slice(8),'root_test_script_generator_inclusion','root_typecheck_script_generator_inclusion','candidate_generator_documentation','next_human_gate_proposal_documentation','kiro_development_evidence'];
const CG_ADDED_DENIED=['generated_candidate_execution','generated_candidate_import_or_evaluation','reference_fixture_execution','generator_model_or_api_connectivity','reference_source_copy_as_generated_candidate','independence_claim_from_digest_only','generator_input_outside_declared_fixtures','generator_write_outside_test_tempdir','candidate_admission_as_execution_permission','generated_candidate_promotion_to_verified_or_shareable','apps_studio_change','packaging_or_distribution','protected_or_ignored_path_access'];
const CG_DENIED=[...UI_DENIED,...CG_ADDED_DENIED];
const CG_BASIS={coreDesignProposalCommit:'9203039087e3af975669b3b23200adbd72d7feea',authorizedBy:'human',date:'2026-11-09'};
// The unapproved first proposal of this scope (basis 568fb59, 2026-11-08) is not accepted.
const CG_PROPOSAL_BASIS={coreDesignProposalCommit:'568fb59957d94d6686fcb1e757d6bffbbea9cdb0',authorizedBy:'human',date:'2026-11-08'};
const CG_TEST_BEFORE=UI_SCRIPT_CHANGES[0].after,CG_TYPECHECK_BEFORE=UI_SCRIPT_CHANGES[1].after;
const CG_SCRIPT_CHANGES=[
  {script:'test',before:CG_TEST_BEFORE,after:CG_TEST_BEFORE+' && node --test "packages/candidate-generator/test/**/*.test.ts"'},
  {script:'typecheck',before:CG_TYPECHECK_BEFORE,after:CG_TYPECHECK_BEFORE+' && tsc -p packages/candidate-generator/tsconfig.json'},
];
const CG_EXCEPTIONS=[
  {denied:'candidate_generator',deniedScope:'Any Candidate Generator.',exceptionAllowed:CG_EXCEPTION_ITEMS,
    exceptionScope:'Deterministic Candidate Generator code under packages/candidate-generator only. Inputs are the hand-written synthetic fixtures under packages/candidate-generator/fixtures; outputs are written only to test temporary directories. Generated files and reference fixtures are data: never executed, imported, required or evaluated. No model, network, process, Runner, Lima or VM. Admission is a data decision and never a permission to execute.',
    paths:['packages/candidate-generator/**']},
  {denied:'ci_workflow_or_root_test_script_integration',deniedScope:'Any CI workflow change and any root npm script change that adds tests or type checks to CI.',
    exceptionAllowed:['root_test_script_generator_inclusion','root_typecheck_script_generator_inclusion'],
    exceptionScope:'Only these two script value changes in package.json (append only). Workflows stay unchanged.',file:'package.json',scriptChanges:CG_SCRIPT_CHANGES},
  {denied:'root_npm_script_change_beyond_synthetic_cli_inclusion',deniedScope:'Any root npm script change other than the synthetic CLI inclusion.',
    exceptionAllowed:['root_test_script_generator_inclusion','root_typecheck_script_generator_inclusion'],
    exceptionScope:'Only these two script value changes in package.json (append only). The script set is unchanged.',file:'package.json',scriptChanges:CG_SCRIPT_CHANGES},
];
// The Core Generator code-only authorization was RETIRED by the Runner Integration code-only migration (Stage 2A):
// byte-identical fixture with a fixed SHA-256. Its three exceptions stay only in this frozen record.
const FROZEN_CG_POLICY=path.join(ROOT,'tools/prep/fixtures/core-generator-code-only-prep-policy.json');
const FROZEN_CG_POLICY_SHA256='597508ec87cd64985ee02699b0ad444432ba0782fc6da191b09ebdf8a465b3bf';
const frozenCg=()=>JSON.parse(fs.readFileSync(FROZEN_CG_POLICY,'utf8'));
function cgb(p){
  p.phase='core-generator-code-only';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='CORE_GENERATOR_CODE_ONLY';
  p.implementationAuthorizationBasis=structuredClone(CG_BASIS);p.implementationAllowed=[...CG_ALLOWED];p.implementationDenied=[...CG_DENIED];p.implementationDeniedExceptions=structuredClone(CG_EXCEPTIONS);
}
const fromCg=fn=>p=>{cgb(p);fn(p);};
const asCg=fn=>asPolicy(fromCg(fn));
// Retired: CORE_RUNNER_INTEGRATION_CODE_ONLY (Stage 2A). 20 Allowed, 94 + 10 Denied, 7 phase-bound exceptions.
// Code and non-executing tests only: every execution gate and execution constant of the B2 Runner stays as it is.
const RI_RC_PATHS=['packages/runner-controller/**'];
const RI_CONTROLLER_ITEMS=['runner_integration_contract_types','candidate_artifact_handoff','candidate_runtime_bundle_assembly','lima_copy_shell_command_construction','candidate_run_authorization_schema','runner_integration_unit_tests','test_tempdir_ledger_io'];
const RI_ALLOWED=['authorization_policy_migration','previous_policy_freezing','runner_integration_contract_types','candidate_artifact_handoff','candidate_runtime_bundle_assembly','fixture_dependency_materialization_code','lima_copy_shell_command_construction','guest_runner_agent_source','engagement_observer_source','observation_extraction_code','runrecord_assembly_code','candidate_run_authorization_schema','generator_runner_contract_alignment','candidate_reference_fixture_authoring','runner_integration_unit_tests','generator_test_tempdir_io','test_tempdir_ledger_io','runner_integration_documentation','next_human_gate_proposal_documentation','kiro_development_evidence'];
const RI_ADDED_DENIED=['runner_integration_execution_constant_change','guest_agent_execution','registry_dependency_materialization','measured_runrecord_emission','expected_observation_substitution','reference_snapshot_in_candidate_vm','candidate_run_authorization_enablement','isolated_runtime_validation_execution','real_candidate_execution','measured_evidence_issuance'];
const RI_BASIS={stage2ProposalCommit:'a47ec50f7fea20e3a00c570c37ca898fade7c548',authorizedBy:'human',date:'2026-11-09'};
// The first proposal of this scope (basis 3c445ad) was not approved (H-16 moved the basis to a47ec50).
const RI_PROPOSAL_BASIS={stage1ImplementationCommit:'3c445adc493040c6f8163eeeec1dfab800b50aef',authorizedBy:'human',date:'2026-11-09'};
const RI_PROPOSED_POLICY=path.join(ROOT,'docs/design/core/stage2/proposed-prep-policy.r2.json');
// Retired by the Runner Runtime Validation one-VM migration (Stage 2B): frozen byte for byte.
const FROZEN_RI_POLICY=path.join(ROOT,'tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json');
const FROZEN_RI_POLICY_SHA256='b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b';
const frozenRi=()=>JSON.parse(fs.readFileSync(FROZEN_RI_POLICY,'utf8'));
const RI_EXCEPTIONS=()=>frozenRi().implementationDeniedExceptions;
const rib=p=>{const f=frozenRi();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromRi=fn=>p=>{rib(p);fn(p);};
const asRi=fn=>asPolicy(fromRi(fn));
// The B2 execution constants that Stage 2A must not touch (runner_integration_execution_constant_change is denied).
const RI_EXECUTION_CONSTANTS=[
  ['packages/runner-controller/src/execution-gate.ts','export const REAL_EXECUTION_ENABLED = false as const;'],
  ['packages/runner-controller/src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
  ['packages/runner-controller/src/human-authorization.ts','export const TRUSTED_WALL_CLOCK_AVAILABLE = false as const;'],
  ['packages/runner-controller/src/human-authorization.ts','export const TRUSTED_HUMAN_AUTHORIZATION_KEYS: readonly TrustAnchor[] = Object.freeze([]);'],
  ['packages/runner-controller/src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
  ['packages/runner-controller/src/vm-config-writer.ts','export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;'],
];
const CG_PACKAGE_LOCK_SHA256='1a7a0066a19f5701aa89e779ef7444a9cb8e956579762d5132799932682f0795';
// Static boundary for the newly opened path: generator source and tests may not start processes, open the network, load
// or evaluate code at run time, read the environment or the home directory, or name protected / ignored locations.
const CG_FORBIDDEN=[/\bchild_process\b/,/node:(net|http|https|http2|dgram|dns|tls|vm|worker_threads|cluster|inspector)\b/,/\bfetch\s*\(/,/\bXMLHttpRequest\b/,/\bWebSocket\b/,/\beval\s*\(/,/\bnew\s+Function\b/,/\bimport\s*\(/,/\brequire\s*\(/,/\bprocess\.(env|binding|dlopen|kill)\b/,/\bhomedir\s*\(/,/\.phantom-private|\.prep-private|candy-bundle|\.ssh\b|\.aws\b/,/\blimactl\b/];
function generatorBoundaryViolations(source){return CG_FORBIDDEN.filter(r=>r.test(source)).map(String);}
function generatorFiles(dir){
  const out=[];if(!fs.existsSync(dir))return out;
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name);
    assert.ok(!e.isSymbolicLink(),`symlink under packages/candidate-generator: ${e.name}`);
    if(e.isDirectory())out.push(...generatorFiles(p));else out.push(p);
  }
  return out;
}
test('B2 real readiness keeps every spawn, limactl / VM / smoke execution, gate enablement, guest execution, network, production ledger writes, P2+ and Measured Verification denied',()=>{
  for(const item of ['child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','guest_execution','network_access','production_private_ledger_write','node_runtime_execution','node_runtime_download','runner_agent','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','b2_product_implementation_beyond_real_readiness'])
    assert.ok(RR_DENIED.includes(item),item);
  for(const item of RR_ALLOWED)assert.ok(!RR_DENIED.includes(item),item);
  // Every B2-P1c denied item stays denied (only *_beyond_p1c is narrowed to *_beyond_real_readiness).
  for(const item of P1C_DENIED)assert.ok(RR_DENIED.includes(item==='b2_product_implementation_beyond_p1c'?'b2_product_implementation_beyond_real_readiness':item),item);
  for(const item of [...P1A_ALLOWED,...P1BD_ALLOWED,...P1C_ALLOWED].filter(x=>!['task_b_traceability','kiro_development_evidence','task_b_design_alignment','test_tempdir_ledger_io','real_runtime_archive_offline_read'].includes(x)))
    assert.ok(!RR_ALLOWED.includes(item),item);
});
test('current state: the Product Refinement WP-5 Studio UI code-only authorization (WP-5 Phase 0A Human Decision) is recognised exactly',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  assert.equal(policy.phase,'product-refinement-wp5-studio-ui-code-only');assert.equal(policy.productImplementationAuthorized,true);
  assert.equal(policy.implementationAuthorizationScope,'PRODUCT_REFINEMENT_WP5_STUDIO_UI_CODE_ONLY');
  assert.deepEqual(policy.implementationAuthorizationBasis,PC5_BASIS);
  assert.deepEqual(policy.implementationAllowed,PC5_ALLOWED);
  assert.deepEqual(policy.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,...C5C6_ADDED_DENIED,...C6H_ADDED_DENIED,...HA1_ADDED_DENIED,...UR_ADDED_DENIED]);
  assert.equal(policy.implementationDeniedExceptions.length,4);
  for(const k of ['schemaVersion','minimumNodeMajor','newWorkspaceMcpServersAllowed','baselineSha256'])assert.deepEqual(policy[k],frozenRv()[k],k);
  assert.equal(policy.schemaVersion,1);assert.equal(policy.minimumNodeMajor,22);assert.equal(policy.newWorkspaceMcpServersAllowed,false);
  assert.deepEqual(policy.baselineSha256,{'docs/baseline/phantom-repro-kiro-handoff-design-v1.1.md':'8a93f7a6b8ff426c56303a0e721ab498e8329407e9618151ea72957af3a0fb05','docs/baseline/phantom-repro-product-quality-baseline-v1.md':'ffa5b0206675835a642f104fd16fcc743d512c658e8b1da24ff0170801f9c605'});
  for(const f of [frozenP1a(),frozenP1bd(),frozenP1c(),frozenRr(),frozenPs(),frozenAb(),frozenOs(),frozenPo(),frozenDo(),frozenLh(),frozenEp(),frozenSc(),frozenSw(),frozenEe(),frozenCp(),frozenSp(),frozenCi(),frozenUi(),frozenCg(),frozenRi(),frozenMvp(),frozenRp(),frozenRpA1(),frozenC2(),frozenC3C4(),frozenC5C6(),frozenC6H(),frozenHA1(),frozenUR(),frozenETB(),frozenPRC(),frozenPB1(),frozenPB2P1(),frozenPB2P2(),frozenPB2P3B(),frozenPB2P3C1(),frozenM1L1(),frozenM1L2(),frozenM1S2A(),frozenM1S2B(),frozenM1S2P(),frozenPC1(),frozenPC2(),frozenPC3(),frozenPC4()])for(const k of ['schemaVersion','minimumNodeMajor','newWorkspaceMcpServersAllowed','baselineSha256'])assert.deepEqual(policy[k],f[k],k);
  assert.equal(checkPreparation().ok,true);
});
test('synthetic CLI CI integration: the 59 earlier denied items are kept in order; the single exception is exact and leaves no Allowed / Denied contradiction',()=>{
  assert.equal(SP_DENIED.length,59);
  assert.equal(CI_DENIED.length,65);
  assert.deepEqual(CI_DENIED.slice(0,59),SP_DENIED);
  assert.deepEqual(CI_DENIED.slice(59),CI_ADDED_DENIED);
  assert.equal(new Set(CI_DENIED).size,CI_DENIED.length);
  assert.equal(CI_ALLOWED.length,9);
  for(const item of CI_ALLOWED)assert.ok(!CI_DENIED.includes(item),item);
  // Every Allowed item that touches a denied area is named by an exception for exactly that denied item.
  const [exception]=CI_EXCEPTIONS;
  assert.equal(CI_EXCEPTIONS.length,1);
  assert.ok(CI_DENIED.includes(exception.denied));
  for(const item of exception.exceptionAllowed)assert.ok(CI_ALLOWED.includes(item),item);
  assert.deepEqual(CI_ALLOWED.filter(x=>/npm|script|ci_|workflow|package|dependency|lock/.test(x)),exception.exceptionAllowed);
  for(const item of exception.stillDenied)assert.ok(CI_DENIED.includes(item),item);
  assert.deepEqual(exception.stillDenied,CI_ADDED_DENIED);
  // The exception is the minimal append to the two existing script values; nothing in them is removed.
  for(const change of exception.scriptChanges){
    assert.ok(change.after.startsWith(change.before),change.script);
    assert.ok(/synthetic-cli/.test(change.after.slice(change.before.length))&&!/synthetic-cli/.test(change.before),change.script);
  }
  assert.equal(CI_TEST_AFTER.slice(CI_TEST_BEFORE.length),' "packages/synthetic-cli/test/**/*.test.ts"');
  assert.equal(CI_TYPECHECK_AFTER.slice(CI_TYPECHECK_BEFORE.length),' && tsc -p packages/synthetic-cli/tsconfig.json');
  // No execution, Runner, network or measured permission is granted.
  for(const item of CI_ALLOWED)assert.ok(!/_spawn|enablement|delivery|signal|probe|release|issuance|_execution$|ci_real|production|real_os|network|invocation|measured|runner|hs01|workflow/.test(item),item);
  for(const item of ['child_process_spawn','network_access','runner_agent','runner_controller_integration','measured_pass','real_os_verified_evidence_generation','git_push','pr_merge','repository_settings_change','cli_runner_recorded_minting','ci_workflow_or_root_test_script_integration'])
    assert.ok(CI_DENIED.includes(item),item);
});
test('synthetic CLI CI integration: package.json may differ from the basis only by the two recorded script values; the lockfile and verify.yml are unchanged',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(policy.phase!=='synthetic-cli-ci-integration-code-only')return; // only while this scope is live
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  const {scripts,...rest}=pkg;
  assert.deepEqual(rest,CI_PACKAGE_JSON_NON_SCRIPT);
  assert.deepEqual(Object.keys(scripts).sort(),['test','test:b1','test:b2-entry','typecheck']);
  assert.ok([CI_TEST_BEFORE,CI_TEST_AFTER].includes(scripts.test),'test script');
  assert.ok([CI_TYPECHECK_BEFORE,CI_TYPECHECK_AFTER].includes(scripts.typecheck),'typecheck script');
  for(const [name,value] of Object.entries(CI_OTHER_SCRIPTS))assert.equal(scripts[name],value,name);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CI_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
});
test('synthetic CLI CI integration authorization (retired) stays rejected with every injection, including its exception (no widening, no extra exception, no fallback)',t=>{
  for(const item of ['ci_workflow_change','ci_workflow_or_root_test_script_integration','dependency_addition','package_lock_change','root_npm_script_set_change','child_process_spawn','network_access','runner_agent','runner_controller_integration','synthetic_cli_entry_code_only','measured_pass'])
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  for(const item of CI_DENIED)
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  for(const item of CI_ALLOWED)
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),'preparation_scope_changed');
  // The exception: removed, emptied, widened, re-targeted or duplicated is never accepted.
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{delete p.implementationDeniedExceptions;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions=[];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[0]));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].denied='ci_workflow_change';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].exceptionAllowed.push('ci_workflow_change');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].stillDenied.pop();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].file='.github/workflows/verify.yml';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].scriptChanges[0].after+=' "tools/**/*.test.mjs"';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].scriptChanges.push({script:'test:b1',before:'node --test tools/b1/test/',after:'node --test tools/'});})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions[0].scriptChanges=p.implementationDeniedExceptions[0].scriptChanges.slice(0,1);})),'preparation_scope_changed');
  // An exception cannot be carried into, or added to, any other authorization.
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{const e=p.implementationDeniedExceptions;spb(p);p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{const e=p.implementationDeniedExceptions;cpb(p);p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{const e=p.implementationDeniedExceptions;finalization(p);p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{const e=p.implementationDeniedExceptions;CLOSED(p);p.phase='task-b-design';p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  for(const scope of ['SYNTHETIC_CLI_CI_INTEGRATION','SYNTHETIC_CLI_LOCAL_COMMIT_ONLY','SYNTHETIC_CLI_README_INTEGRATION_ONLY','SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY'])
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationScope=scope;})),'preparation_scope_changed');
  for(const phase of ['synthetic-cli-ci-integration','synthetic-product-e2e-cli-code-only','task-b-unknown'])
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.phase=phase;})),'preparation_scope_changed');
  for(const basis of [SP_BASIS,CP_BASIS,{...CI_BASIS,...SP_BASIS}])
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationBasis={...basis};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationBasis.syntheticCliReadmeReviewedCommit='a8465450bdb3eb4c120480f2f2ae446005d72d6a';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationBasis.date='2026-11-06';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDenied.push('extra_denied_item');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
});
test('Phantom Studio client UI: 65 earlier denied items kept in order, 16 appended; 26 allowed; 7 exact exceptions; no execution, network, Runner or measured permission',()=>{
  assert.equal(CI_DENIED.length,65);
  assert.equal(UI_DENIED.length,81);
  assert.deepEqual(UI_DENIED.slice(0,65),CI_DENIED);
  assert.deepEqual(UI_DENIED.slice(65),UI_ADDED_DENIED);
  assert.equal(new Set(UI_DENIED).size,81);
  assert.equal(UI_ALLOWED.length,26);
  assert.equal(new Set(UI_ALLOWED).size,26);
  for(const item of UI_ALLOWED)assert.ok(!UI_DENIED.includes(item),item);
  // Exactly seven exceptions, one per denied item, each naming only allowed items.
  assert.deepEqual(UI_EXCEPTIONS.map(e=>e.denied),UI_EXCEPTION_DENIED);
  for(const e of UI_EXCEPTIONS){
    assert.ok(UI_DENIED.includes(e.denied),e.denied);
    assert.ok(e.exceptionAllowed.length>0,e.denied);
    for(const a of e.exceptionAllowed)assert.ok(UI_ALLOWED.includes(a),a);
  }
  // The old CI exception is not carried over (different allowed names, different script values).
  for(const a of CI_EXCEPTIONS[0].exceptionAllowed)assert.ok(!UI_ALLOWED.includes(a),a);
  // Script changes: the minimal append to the current values; the script set is unchanged.
  const script=Object.fromEntries(UI_SCRIPT_CHANGES.map(c=>[c.script,c]));
  assert.deepEqual(Object.keys(script),['test','typecheck']);
  assert.equal(script.test.before,CI_TEST_AFTER);assert.equal(script.typecheck.before,CI_TYPECHECK_AFTER);
  assert.equal(script.test.after.slice(script.test.before.length),' && vitest run --root apps/studio');
  assert.equal(script.typecheck.after.slice(script.typecheck.before.length),' && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json');
  assert.deepEqual(UI_WORKSPACES_AFTER,[...UI_WORKSPACES_BEFORE,'apps/studio']);
  assert.deepEqual(UI_WORKSPACES_BEFORE,CI_PACKAGE_JSON_NON_SCRIPT.workspaces);
  // The child process exception is limited to the e2e tests; no other exception names a process, a VM or the network.
  const spawn=UI_EXCEPTIONS.find(e=>e.denied==='child_process_spawn');
  assert.deepEqual(spawn.exceptionAllowed,['studio_electron_launch_tests']);assert.deepEqual(spawn.paths,['apps/studio/test/e2e/**']);
  for(const e of UI_EXCEPTIONS)for(const a of e.exceptionAllowed)assert.ok(!/network|runner_adapter_execution|real_os|vm|lima|generator|measured|push|merge|share|sharing/.test(a),a);
  for(const item of ['child_process_spawn','network_access','runner_agent','runner_controller_integration','candidate_generator','automatic_phantom_generation','measured_pass','measured_verification_enablement','lima_invocation','vm_lifecycle_execution','real_os_verified_evidence_generation','sharing','public_verification_summary_generation','git_push','pr_merge','repository_settings_change','ci_workflow_change','renderer_verdict_generation','runner_adapter_execution','ui_backend_operation_simulation','auto_update','telemetry_or_crash_report_upload','developer_id_signing_or_notarization','installer_publication_or_release_upload','dependency_outside_approved_list'])
    assert.ok(UI_DENIED.includes(item),item);
  for(const name of ['network_access','vm_lifecycle_execution','lima_invocation','runner_agent','candidate_generator','measured_pass','sharing','git_push','pr_merge','ci_workflow_change'])
    assert.ok(!UI_EXCEPTIONS.some(e=>e.denied===name),name);
  // Only the reviewed direct dependencies; Electron 45.x; no root dependency change.
  assert.equal(Object.keys(UI_DEPENDENCIES).length,6);assert.equal(Object.keys(UI_DEV_DEPENDENCIES).length,13);
  assert.match(UI_DEV_DEPENDENCIES.electron,/^45\.\d+\.\d+$/);
  for(const v of [...Object.values(UI_DEPENDENCIES),...Object.values(UI_DEV_DEPENDENCIES)])assert.match(v,/^\d+\.\d+\.\d+$/,v);
  assert.equal(Object.hasOwn(UI_DEV_DEPENDENCIES,'jsdom'),false);
});
test('Phantom Studio client UI: package.json, apps/studio/package.json, the lockfile and verify.yml stay within the recorded exceptions',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(policy.phase!=='phantom-studio-client-ui-code-only')return; // only while this scope is live
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  const {scripts,workspaces,...rest}=pkg;
  const {workspaces:_w,...baseRest}=CI_PACKAGE_JSON_NON_SCRIPT;
  assert.deepEqual(rest,baseRest);
  assert.ok([JSON.stringify(UI_WORKSPACES_BEFORE),JSON.stringify(UI_WORKSPACES_AFTER)].includes(JSON.stringify(workspaces)),'workspaces');
  assert.deepEqual(Object.keys(scripts).sort(),['test','test:b1','test:b2-entry','typecheck']);
  for(const c of UI_SCRIPT_CHANGES)assert.ok([c.before,c.after].includes(scripts[c.script]),c.script);
  for(const [name,value] of Object.entries(CI_OTHER_SCRIPTS))assert.equal(scripts[name],value,name);
  const studio=path.join(ROOT,'apps/studio/package.json');
  if(fs.existsSync(studio)){
    const sp=JSON.parse(fs.readFileSync(studio,'utf8'));
    assert.deepEqual(sp.dependencies,UI_DEPENDENCIES);assert.deepEqual(sp.devDependencies,UI_DEV_DEPENDENCIES);
    for(const k of ['optionalDependencies','peerDependencies','bundleDependencies','bundledDependencies','overrides'])assert.equal(Object.hasOwn(sp,k),false,k);
  }
  const lock=JSON.parse(fs.readFileSync(path.join(ROOT,'package-lock.json'),'utf8'));
  for(const [key,entry] of Object.entries(lock.packages)){
    if(!key.startsWith('node_modules/')||entry.link)continue;
    assert.ok(typeof entry.resolved==='string'&&entry.resolved.startsWith('https://registry.npmjs.org/'),key);
    assert.ok(typeof entry.integrity==='string'&&/^sha512-/.test(entry.integrity),key);
  }
  if(lock.packages['apps/studio']){
    assert.deepEqual(lock.packages['apps/studio'].dependencies,UI_DEPENDENCIES);assert.deepEqual(lock.packages['apps/studio'].devDependencies,UI_DEV_DEPENDENCIES);
  }
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
});
test('Phantom Studio client UI authorization (retired) stays rejected with every injection, including its seven exceptions (no widening, no carry-over, no fallback)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',uib),'preparation_scope_changed');
  for(const item of ['network_access','child_process_spawn','runner_agent','runner_adapter_execution','candidate_generator','measured_pass','sharing','git_push','ci_workflow_change','dependency_outside_approved_list','synthetic_cli_tests','root_npm_test_script_synthetic_cli_inclusion'])
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  for(const item of UI_DENIED)assert.equal(matchesAny(asPolicy(fromUi(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);}))),false,item);
  for(const item of UI_ALLOWED)assert.equal(matchesAny(asPolicy(fromUi(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);}))),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='network_access');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!=='studio_react_renderer');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{delete p.implementationDeniedExceptions;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions=[];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions=structuredClone(CI_EXCEPTIONS);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions.push(...structuredClone(CI_EXCEPTIONS));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions.reverse();})),'preparation_scope_changed');
  // Each of the seven exceptions: removed, duplicated, re-targeted, widened.
  for(let i=0;i<UI_EXCEPTIONS.length;i++){
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions.splice(i,1);})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[i]));})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[i].denied='network_access';})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('runner_adapter_execution');})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),'preparation_scope_changed');
  }
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[0].paths=['**'];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[1].devDependencies.jsdom='31.0.0';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[1].devDependencies.electron='46.0.0';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[2].registry='https://example.invalid/';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[3].after.push('tools/anything');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[4].scriptChanges[0].after+=' && node tools/anything.mjs';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[5].scriptChanges.push({script:'test:b1',before:'node --test tools/b1/test/',after:'node --test tools/'});})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions[6].paths=['apps/studio/**'];})),'preparation_scope_changed');
  // The exceptions cannot be carried into, or added to, any other authorization.
  for(const build of [cib,spb,cpb,finalization])
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{const e=p.implementationDeniedExceptions;build(p);p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{const e=p.implementationDeniedExceptions;CLOSED(p);p.phase='task-b-design';p.implementationDeniedExceptions=e;})),'preparation_scope_changed');
  for(const scope of ['PHANTOM_STUDIO_CLIENT_UI','PHANTOM_STUDIO_CLIENT_UI_ONLY','SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY','WORKING_APPLICATION_INTEGRATION_PLANNING_ONLY'])
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationScope=scope;})),'preparation_scope_changed');
  for(const phase of ['phantom-studio-client-ui','synthetic-cli-ci-integration-code-only','task-b-unknown'])
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.phase=phase;})),'preparation_scope_changed');
  for(const basis of [CI_BASIS,SP_BASIS,{...UI_BASIS,...CI_BASIS}])
    rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationBasis={...basis};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationBasis.syntheticCliCiVerifiedCommit='545097c490f54d5f56b3a82a7cd7b08e429663fb';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationBasis.date='2026-11-08';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDenied.push('extra_denied_item');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
  // Union with the previous scope is rejected.
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAllowed=[...new Set([...UI_ALLOWED,...CI_ALLOWED])];})),'preparation_scope_changed');
});
test('the synthetic CLI CI integration code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own exception only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_CI_POLICY)).digest('hex'),FROZEN_CI_POLICY_SHA256);
  const f=frozenCi();
  assert.equal(f.phase,'synthetic-cli-ci-integration-code-only');assert.equal(f.implementationAuthorizationScope,'SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,CI_BASIS);assert.deepEqual(f.implementationAllowed,CI_ALLOWED);assert.deepEqual(f.implementationDenied,CI_DENIED);
  assert.deepEqual(f.implementationDeniedExceptions,CI_EXCEPTIONS);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:UI_EXCEPTIONS}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;
  assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the synthetic CLI CI integration code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',cib),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_CI_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of UI_ALLOWED.filter(x=>!CI_ALLOWED.includes(x)))
    rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAllowed=[...new Set([...CI_ALLOWED,...UI_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationAuthorizationScope='PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCi(p=>{p.implementationDeniedExceptions=structuredClone(UI_EXCEPTIONS);})),'preparation_scope_changed');
  for(const from of [fromCi,fromSp,fromCp])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...UI_ALLOWED];p.implementationDenied=[...UI_DENIED];p.implementationDeniedExceptions=structuredClone(UI_EXCEPTIONS);})),'preparation_scope_changed');
});
test('the synthetic product E2E CLI code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_SP_POLICY)).digest('hex'),FROZEN_SP_POLICY_SHA256);
  const f=frozenSp();
  assert.equal(f.phase,'synthetic-product-e2e-cli-code-only');assert.equal(f.implementationAuthorizationScope,'SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,SP_BASIS);assert.deepEqual(f.implementationAllowed,SP_ALLOWED);assert.deepEqual(f.implementationDenied,SP_DENIED);
  assert.equal(Object.hasOwn(f,'implementationDeniedExceptions'),false);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:CI_EXCEPTIONS}),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'root_npm_test_script_synthetic_cli_inclusion']}),false);
});
test('re-enabling the synthetic product E2E CLI code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',spb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_SP_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of CI_ALLOWED.filter(x=>!SP_ALLOWED.includes(x)))
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed=[...new Set([...SP_ALLOWED,...CI_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...CI_ALLOWED,...SP_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationScope='SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed=[...CI_ALLOWED];p.implementationDenied=[...CI_DENIED];})),'preparation_scope_changed');
  for(const from of [fromSp,fromCp,fromEe])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...CI_ALLOWED];p.implementationDenied=[...CI_DENIED];p.implementationDeniedExceptions=structuredClone(CI_EXCEPTIONS);})),'preparation_scope_changed');
});
test('B2 pre-smoke hardening grants no execution: spawn, limactl / VM / guest / Node.js / target, network, production ledger, gate, smoke, full probe, measured, AWS, push / merge and B2-P2+ stay denied',()=>{
  for(const item of ['child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_execution','node_runtime_download','production_target_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','aws','git_push','pr_merge','b2_p2_and_later_execution_features','runner_agent'])
    assert.ok(PS_DENIED.includes(item),item);
  for(const item of PS_ALLOWED)assert.ok(!PS_DENIED.includes(item),item);
  // Every readiness denied item stays denied (only *_beyond_real_readiness is narrowed to b2_p2_and_later_execution_features).
  for(const item of RR_DENIED)assert.ok(PS_DENIED.includes(item==='b2_product_implementation_beyond_real_readiness'?'b2_p2_and_later_execution_features':item),item);
  // No allowed item names an execution capability.
  for(const item of PS_ALLOWED)assert.ok(!/execution$|_spawn|invocation|enablement|_write$|network|measured_pass/.test(item)||item==='one_vm_execution_orchestration_code',item);
  for(const item of [...RR_ALLOWED,...P1C_ALLOWED].filter(x=>!['task_b_traceability','kiro_development_evidence','task_b_design_alignment','test_tempdir_ledger_io','fake_process_adapter_tests'].includes(x)))
    assert.ok(!PS_ALLOWED.includes(item),item);
});
test('B2 async boundary hardening grants no execution: spawn, OS process binding, limactl / VM / guest / Node.js / target, network, production ledger, gate, smoke, full probe, measured, trust anchors / signing keys, AWS, push / merge and B2-P2+ stay denied',()=>{
  for(const item of ['child_process_spawn','os_process_binding_implementation','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','node_runtime_execution','node_runtime_download','production_target_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','trust_anchor_or_signing_key_generation','aws','git_push','pr_merge','b2_p2_and_later_execution_features','runner_agent'])
    assert.ok(AB_DENIED.includes(item),item);
  for(const item of AB_ALLOWED)assert.ok(!AB_DENIED.includes(item),item);
  // Every pre-smoke denied item stays denied, in the same order; only two items are added at the end.
  assert.deepEqual(AB_DENIED.slice(0,PS_DENIED.length),PS_DENIED);
  assert.deepEqual(AB_DENIED.slice(PS_DENIED.length),['os_process_binding_implementation','trust_anchor_or_signing_key_generation']);
  // No allowed item names an execution capability, an OS binding or a key / anchor.
  for(const item of AB_ALLOWED)assert.ok(!/execution$|_spawn|invocation|enablement|_write$|network|measured|binding|anchor|signing|smoke/.test(item),item);
  // The pre-smoke-only labels are not carried over (no silent widening).
  for(const item of PS_ALLOWED.filter(x=>!['authorization_policy_migration','previous_policy_freezing','evidence_provenance_hardening','test_tempdir_ledger_io','task_b_design_alignment','task_b_traceability','kiro_development_evidence'].includes(x)))
    assert.ok(!AB_ALLOWED.includes(item),item);
});
test('B2 OS binding safety closure grants source only: spawn, signals, OS lifecycle tests, adapter registration, production capabilities, limactl / VM / guest, network, ledger, gate, smoke, measured, keys, AWS, push and B2-P2+ stay denied',()=>{
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','network_access','guest_execution','production_private_ledger_write','real_execution_gate_enablement','one_vm_smoke_execution','full_probe_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','trust_anchor_or_signing_key_generation','aws','git_push','pr_merge','b2_p2_and_later_execution_features'])
    assert.ok(OS_DENIED.includes(item),item);
  for(const item of OS_ALLOWED)assert.ok(!OS_DENIED.includes(item),item);
  // Every async-boundary denied item stays denied in the same position; only the source implementation of the OS binding
  // is narrowed (os_process_binding_implementation -> os_process_binding_execution); four items are added at the end.
  assert.deepEqual(OS_DENIED.slice(0,AB_DENIED.length),AB_DENIED.map(x=>x==='os_process_binding_implementation'?'os_process_binding_execution':x));
  assert.deepEqual(OS_DENIED.slice(AB_DENIED.length),['actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement']);
  // The only allowed items that mention the binding / child process are source-only.
  for(const item of OS_ALLOWED)assert.ok(!/execution$|_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery/.test(item),item);
  for(const item of OS_ALLOWED.filter(x=>/binding|child_process|timer|clock|config_writer/.test(x)))assert.ok(/source|_tests$/.test(item),item);
});
test('B2 process ownership closure grants no execution: every earlier denied item stays denied, production config writes and a trusted wall clock are denied too',()=>{
  assert.deepEqual(PO_DENIED.slice(0,OS_DENIED.length),OS_DENIED);
  assert.deepEqual(PO_DENIED.slice(OS_DENIED.length),['production_vm_config_write','trusted_wall_clock_enablement']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','lima_invocation','vm_lifecycle_execution','network_access','guest_execution','production_private_ledger_write','production_vm_config_write','real_execution_gate_enablement','trusted_wall_clock_enablement','trust_anchor_or_signing_key_generation','measured_evidence_generation_or_change','one_vm_smoke_execution','aws','git_push','pr_merge'])
    assert.ok(PO_DENIED.includes(item),item);
  for(const item of PO_ALLOWED)assert.ok(!PO_DENIED.includes(item),item);
  for(const item of PO_ALLOWED)assert.ok(!/execution$|_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|source_implementation|child_process/.test(item),item);
  // The OS binding source labels of the previous scope are not carried over (nothing new may be implemented there).
  for(const item of ['os_process_binding_source_implementation','isolated_child_process_source_import','timer_monotonic_clock_source_implementation','config_writer_source_implementation'])assert.ok(!PO_ALLOWED.includes(item),item);
});
test('B2 durable ownership final safety grants no execution: every earlier denied item stays denied, production ownership journal writes are denied too',()=>{
  assert.deepEqual(DO_DENIED.slice(0,PO_DENIED.length),PO_DENIED);
  assert.deepEqual(DO_DENIED.slice(PO_DENIED.length),['production_ownership_journal_write']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','lima_invocation','vm_lifecycle_execution','network_access','guest_execution','production_private_ledger_write','production_ownership_journal_write','production_vm_config_write','real_execution_gate_enablement','trusted_wall_clock_enablement','trust_anchor_or_signing_key_generation','measured_evidence_generation_or_change','one_vm_smoke_execution','aws','git_push','pr_merge'])
    assert.ok(DO_DENIED.includes(item),item);
  for(const item of DO_ALLOWED)assert.ok(!DO_DENIED.includes(item),item);
  for(const item of DO_ALLOWED)assert.ok(!/execution$|_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|source_implementation|child_process|production/.test(item),item);
  // The process ownership closure labels are not carried over (only the listed closure work is allowed).
  for(const item of PO_ALLOWED.filter(x=>!['authorization_policy_migration','previous_policy_freezing','fake_os_primitive_tests','test_tempdir_ledger_io','task_b_design_alignment','task_b_traceability','kiro_development_evidence'].includes(x)))
    assert.ok(!DO_ALLOWED.includes(item),item);
});
test('B2 limited OS harness preparation grants no execution: every earlier denied item stays denied in order, harness execution and REAL_OS_VERIFIED evidence are denied too',()=>{
  assert.deepEqual(LH_DENIED.slice(0,DO_DENIED.length),DO_DENIED);
  assert.deepEqual(LH_DENIED.slice(DO_DENIED.length),['os_lifecycle_harness_execution_enablement','real_os_verified_evidence_generation']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_process_signal_delivery','actual_os_process_lifecycle_testing','approved_os_adapter_registration','production_capability_enablement','lima_invocation','vm_lifecycle_execution','network_access','guest_execution','production_private_ledger_write','production_ownership_journal_write','production_vm_config_write','real_execution_gate_enablement','trust_anchor_or_signing_key_generation','measured_evidence_generation_or_change','one_vm_smoke_execution','aws','git_push','pr_merge','os_lifecycle_harness_execution_enablement','real_os_verified_evidence_generation'])
    assert.ok(LH_DENIED.includes(item),item);
  for(const item of LH_ALLOWED)assert.ok(!LH_DENIED.includes(item),item);
  for(const item of LH_ALLOWED)assert.ok(!/execution|_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|source_implementation|child_process|production|real_os|binding/.test(item),item);
  // The durable ownership labels are not carried over (only the listed harness preparation work is allowed).
  for(const item of DO_ALLOWED.filter(x=>!['authorization_policy_migration','previous_policy_freezing','synthetic_fault_injection','fake_os_primitive_tests','test_tempdir_ledger_io','task_b_design_alignment','task_b_traceability','kiro_development_evidence'].includes(x)))
    assert.ok(!LH_ALLOWED.includes(item),item);
});
test('B2 limited OS execution preparation grants no execution: every earlier denied item stays denied in order; binding, REAL_OS_VERIFIED issuance, CI real-OS jobs and human keys are denied too',()=>{
  assert.deepEqual(EP_DENIED.slice(0,LH_DENIED.length),LH_DENIED);
  assert.deepEqual(EP_DENIED.slice(LH_DENIED.length),['real_os_binding_wiring','real_os_verified_evidence_issuance','ci_real_os_job_execution','trusted_human_key_enablement']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_process_signal_delivery','actual_os_process_lifecycle_testing','os_lifecycle_harness_execution_enablement','real_os_verified_evidence_generation','real_os_binding_wiring','real_os_verified_evidence_issuance','ci_real_os_job_execution','trusted_human_key_enablement','trusted_wall_clock_enablement','trust_anchor_or_signing_key_generation','production_capability_enablement','production_private_ledger_write','production_ownership_journal_write','lima_invocation','vm_lifecycle_execution','guest_execution','network_access','aws','measured_evidence_generation_or_change','git_push','pr_merge'])
    assert.ok(EP_DENIED.includes(item),item);
  for(const item of EP_ALLOWED)assert.ok(!EP_DENIED.includes(item),item);
  for(const item of EP_ALLOWED)assert.ok(!/_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|source_implementation|child_process|production|real_os|binding|issuance|_execution$|execution_enablement|ci_real/.test(item),item);
  // The harness preparation labels are not carried over.
  for(const item of LH_ALLOWED.filter(x=>!['authorization_policy_migration','previous_policy_freezing','synthetic_fault_injection','fake_os_primitive_tests','test_tempdir_ledger_io','next_human_gate_proposal_documentation','task_b_design_alignment','task_b_traceability','kiro_development_evidence'].includes(x)))
    assert.ok(!EP_ALLOWED.includes(item),item);
});
test('B2 HS-01 real OS safety closure grants no execution: every earlier denied item stays denied in order; a signal 0 probe and real binding execution are denied too',()=>{
  assert.deepEqual(SC_DENIED.slice(0,EP_DENIED.length),EP_DENIED);
  assert.deepEqual(SC_DENIED.slice(EP_DENIED.length),['actual_signal_zero_probe','real_os_binding_execution_enablement']);
  for(const item of ['child_process_spawn','actual_process_signal_delivery','actual_signal_zero_probe','actual_os_process_lifecycle_testing','os_lifecycle_harness_execution_enablement','real_os_binding_execution_enablement','real_os_binding_wiring','os_process_binding_execution','ci_real_os_job_execution','real_os_verified_evidence_issuance','real_os_verified_evidence_generation','production_private_ledger_write','production_ownership_journal_write','production_capability_enablement','trusted_human_key_enablement','trusted_wall_clock_enablement','lima_invocation','vm_lifecycle_execution','guest_execution','network_access','aws','git_push','pr_merge'])
    assert.ok(SC_DENIED.includes(item),item);
  for(const item of SC_ALLOWED)assert.ok(!SC_DENIED.includes(item),item);
  for(const item of SC_ALLOWED)assert.ok(!/_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|child_process|production|real_os_binding|real_os_verified|issuance|_execution$|wiring|ci_real|signal|probe/.test(item),item);
});
test('B2 HS-01 wiring source-only: only real_os_binding_wiring is narrowed (to a source-only allowed item); every other denied item stays denied in order; releasing a real primitive is denied',()=>{
  assert.equal(SC_DENIED.length,52);
  assert.deepEqual(SW_DENIED.slice(0,51),SC_DENIED.filter(x=>x!=='real_os_binding_wiring'));
  assert.deepEqual(SW_DENIED.slice(51),['real_os_primitive_release']);
  assert.ok(!SW_DENIED.includes('real_os_binding_wiring') && SW_ALLOWED.includes('real_os_binding_wiring_source_only'));
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_os_process_lifecycle_testing','actual_process_signal_delivery','actual_signal_zero_probe','real_os_binding_execution_enablement','ci_real_os_job_execution','real_os_verified_evidence_issuance','os_lifecycle_harness_execution_enablement','production_capability_enablement','production_private_ledger_write','production_ownership_journal_write','trusted_human_key_enablement','trusted_wall_clock_enablement','lima_invocation','vm_lifecycle_execution','guest_execution','network_access','aws','git_push','pr_merge','real_os_primitive_release'])
    assert.ok(SW_DENIED.includes(item),item);
  for(const item of SW_ALLOWED)assert.ok(!SW_DENIED.includes(item),item);
  for(const item of SW_ALLOWED.filter(x=>x!=='real_os_binding_wiring_source_only'))assert.ok(!/_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|child_process|production|real_os|issuance|_execution$|wiring|ci_real|signal|probe|release/.test(item),item);
});
test('B2 HS-01 execution entry code-only: every one of the 52 earlier denied items stays denied in order; changing the repository settings is denied; nothing executes',()=>{
  assert.equal(SW_DENIED.length,52);
  assert.equal(EE_DENIED.length,53);
  assert.deepEqual(EE_DENIED.slice(0,52),SW_DENIED);
  assert.deepEqual(EE_DENIED.slice(52),['repository_settings_change']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_os_process_lifecycle_testing','actual_process_signal_delivery','actual_signal_zero_probe','real_os_binding_execution_enablement','ci_real_os_job_execution','os_lifecycle_harness_execution_enablement','production_target_execution','real_os_verified_evidence_generation','real_os_verified_evidence_issuance','real_os_primitive_release','production_capability_enablement','trusted_human_key_enablement','network_access','vm_lifecycle_execution','aws','git_push','pr_merge','repository_settings_change'])
    assert.ok(EE_DENIED.includes(item),item);
  assert.ok(!EE_DENIED.includes('real_os_binding_wiring') && !EE_ALLOWED.includes('real_os_binding_wiring') && !EE_ALLOWED.includes('real_os_binding_wiring_source_only'));
  for(const item of EE_ALLOWED)assert.ok(!EE_DENIED.includes(item),item);
  // The three new items are code-only / verification labels; nothing else allowed names an execution.
  assert.deepEqual(EE_ALLOWED.filter(x=>!SW_ALLOWED.includes(x)),['hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only']);
  for(const item of EE_ALLOWED.filter(x=>!['hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only'].includes(x)))assert.ok(!/_spawn|invocation|enablement|_write$|network|measured|anchor|signing|smoke|registration|delivery|child_process|production|real_os|issuance|_execution$|wiring|ci_real|signal|probe|release|execution/.test(item),item);
  for(const item of EE_ALLOWED)assert.ok(!/_spawn|enablement|delivery|signal|probe|release|issuance|_execution$|ci_real|production/.test(item),item);
});
test('B2 HS-01 CWD preflight code-only: every one of the 53 earlier denied items stays denied in order; only the two named source changes and the event chain update are new',()=>{
  assert.equal(CP_DENIED.length,53);
  assert.deepEqual(CP_DENIED,EE_DENIED);
  assert.deepEqual(CP_ALLOWED.filter(x=>!EE_ALLOWED.includes(x)),['hs01_binding_cwd_contract_attestation_source_change','hs01_primitive_trace_pairing_preflight','hs01_event_chain_cwd_contract_update']);
  assert.deepEqual(EE_ALLOWED.filter(x=>!CP_ALLOWED.includes(x)),['hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only']);
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_os_process_lifecycle_testing','actual_process_signal_delivery','actual_signal_zero_probe','real_os_binding_execution_enablement','ci_real_os_job_execution','os_lifecycle_harness_execution_enablement','vm_lifecycle_execution','network_access','production_target_execution','real_os_verified_evidence_issuance','real_os_primitive_release','production_capability_enablement','trusted_human_key_enablement','repository_settings_change','git_push','pr_merge'])
    assert.ok(CP_DENIED.includes(item),item);
  for(const item of CP_ALLOWED)assert.ok(!CP_DENIED.includes(item),item);
  for(const item of CP_ALLOWED)assert.ok(!/_spawn|enablement|delivery|signal|probe|release|issuance|_execution$|ci_real|production|real_os|network|invocation/.test(item),item);
});
test('B2 HS-01 CWD preflight code-only authorization (retired) stays rejected with every injection (no revival, no union, no execution permission injection)',t=>{
  for(const item of ['hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only','hs01_binding_source_change','os_lifecycle_harness_workflow_enablement'])
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed=p.implementationAllowed.map(x=>x==='hs01_binding_cwd_contract_attestation_source_change'?'hs01_binding_source_change':x);})),'preparation_scope_changed');
  for(const item of CP_DENIED)
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  for(const item of CP_ALLOWED)
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),'preparation_scope_changed');
  for(const scope of ['TASK_B_B2_HS01_CWD_PREFLIGHT','TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY','TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY'])
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAuthorizationScope=scope;})),'preparation_scope_changed');
  for(const phase of ['task-b-b2-hs01-cwd-preflight','task-b-b2-hs01-execution-entry-code-only','task-b-b2-limited-os-hs01-execution'])
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.phase=phase;})),'preparation_scope_changed');
  for(const basis of [EE_BASIS,SW_BASIS,{...CP_BASIS,...EE_BASIS}])
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAuthorizationBasis={...basis};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAuthorizationBasis.b2Hs01ExecutionEntryReviewedCommit='cc2839ccbce4f163d73043289ea5e7d7dfa0b88e';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationDenied.push('extra_denied_item');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
});
test('the B2 HS-01 CWD preflight code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_CP_POLICY)).digest('hex'),FROZEN_CP_POLICY_SHA256);
  const f=frozenCp();
  assert.equal(f.phase,'task-b-b2-hs01-cwd-preflight-code-only');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,CP_BASIS);assert.deepEqual(f.implementationAllowed,CP_ALLOWED);assert.deepEqual(f.implementationDenied,CP_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'synthetic_cli_entry_code_only']}),false);
});
test('re-enabling the B2 HS-01 CWD preflight code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',cpb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_CP_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of SP_ALLOWED.filter(x=>!CP_ALLOWED.includes(x)))
    rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed=[...new Set([...CP_ALLOWED,...SP_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...SP_ALLOWED,...CP_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAuthorizationScope='SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCp(p=>{p.implementationAllowed=[...SP_ALLOWED];p.implementationDenied=[...SP_DENIED];})),'preparation_scope_changed');
  for(const from of [fromCp,fromEe,fromSw,fromSc,fromEp])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...SP_ALLOWED];p.implementationDenied=[...SP_DENIED];})),'preparation_scope_changed');
});
test('synthetic product E2E CLI code-only: the 53 earlier denied items stay denied in order and exactly six are appended; no execution, network, Runner or Verifier permission is granted',()=>{
  assert.equal(CP_DENIED.length,53);
  assert.equal(SP_DENIED.length,59);
  assert.deepEqual(SP_DENIED.slice(0,53),CP_DENIED);
  assert.deepEqual(SP_DENIED.slice(53),SP_ADDED_DENIED);
  assert.equal(SP_ALLOWED.length,15);
  assert.deepEqual(SP_ALLOWED.filter(x=>CP_ALLOWED.includes(x)),['authorization_policy_migration','previous_policy_freezing','synthetic_fault_injection','test_tempdir_ledger_io','next_human_gate_proposal_documentation','kiro_development_evidence']);
  assert.deepEqual(CP_ALLOWED.filter(x=>!SP_ALLOWED.includes(x)),['hs01_binding_cwd_contract_attestation_source_change','hs01_primitive_trace_pairing_preflight','hs01_event_chain_cwd_contract_update','fake_os_primitive_tests','task_b_design_alignment','task_b_traceability']);
  for(const item of ['child_process_spawn','network_access','runner_agent','candidate_generator','measured_pass','measured_verification_enablement','real_os_verified_evidence_generation','vm_lifecycle_execution','lima_invocation','ui','public_verification_summary_generation','real_world_bug_e2e','git_push','pr_merge','repository_settings_change',...SP_ADDED_DENIED])
    assert.ok(SP_DENIED.includes(item),item);
  for(const item of SP_ALLOWED)assert.ok(!SP_DENIED.includes(item),item);
  for(const item of SP_ALLOWED)assert.ok(!/_spawn|enablement|delivery|signal|probe|release|issuance|_execution$|ci_real|production|real_os|network|invocation|measured|runner_recorded|runner_agent|hs01/.test(item),item);
});
test('synthetic product E2E CLI code-only authorization (retired) stays rejected with every injection (no widening, no union, no execution or Runner permission injection)',t=>{
  for(const item of ['child_process_spawn','network_access','runner_agent','runner_controller_integration','cli_runner_recorded_minting','in_process_candidate_or_target_execution','task_a_verifier_or_contract_change','synthetic_evidence_promotion_to_measured','ci_workflow_or_root_test_script_integration','measured_pass','candidate_generator','fake_os_primitive_tests','task_b_traceability','hs01_primitive_trace_pairing_preflight'])
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  for(const item of SP_DENIED)
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  for(const item of SP_ALLOWED)
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed=p.implementationAllowed.map(x=>x==='synthetic_cli_entry_code_only'?'synthetic_cli_entry':x);})),'preparation_scope_changed');
  for(const scope of ['SYNTHETIC_PRODUCT_E2E_CLI','SYNTHETIC_PRODUCT_E2E','PRODUCT_E2E_CLI_CODE_ONLY','TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY'])
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationScope=scope;})),'preparation_scope_changed');
  for(const phase of ['synthetic-product-e2e-cli','product-e2e-cli-code-only','task-b-b2-hs01-cwd-preflight-code-only','task-b-unknown'])
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.phase=phase;})),'preparation_scope_changed');
  for(const basis of [CP_BASIS,EE_BASIS,{...SP_BASIS,...CP_BASIS}])
    rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationBasis={...basis};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationBasis.b2Hs01CwdPreflightReviewedCommit='c276a5688f78c5fd5c3143bac310a649fdc209ba';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationBasis.date='2026-11-07';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.implementationDenied.push('extra_denied_item');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSp(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
});
test('the B2 HS-01 execution entry code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_EE_POLICY)).digest('hex'),FROZEN_EE_POLICY_SHA256);
  const f=frozenEe();
  assert.equal(f.phase,'task-b-b2-hs01-execution-entry-code-only');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,EE_BASIS);assert.deepEqual(f.implementationAllowed,EE_ALLOWED);assert.deepEqual(f.implementationDenied,EE_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'hs01_primitive_trace_pairing_preflight']}),false);
});
test('re-enabling the B2 HS-01 execution entry code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',eeb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_EE_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['hs01_binding_cwd_contract_attestation_source_change','hs01_primitive_trace_pairing_preflight','hs01_event_chain_cwd_contract_update'])
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed=[...new Set([...EE_ALLOWED,...CP_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...CP_ALLOWED,...EE_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationScope='TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed=[...CP_ALLOWED];p.implementationDenied=[...CP_DENIED];})),'preparation_scope_changed');
  for(const from of [fromEe,fromSw,fromSc,fromEp])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...CP_ALLOWED];p.implementationDenied=[...CP_DENIED];})),'preparation_scope_changed');
});
test('B2 HS-01 execution entry code-only authorization (retired) stays rejected with every injection (no revival with execution permission)',t=>{
  for(const item of ['child_process_spawn','os_process_binding_execution','actual_os_process_lifecycle_testing','actual_process_signal_delivery','actual_signal_zero_probe','real_os_binding_execution_enablement','ci_real_os_job_execution','real_os_verified_evidence_issuance','os_lifecycle_harness_execution_enablement','real_os_binding_wiring','real_os_binding_wiring_source_only','real_os_primitive_release','repository_settings_change','production_capability_enablement','production_target_execution','trusted_human_key_enablement','git_push','hs01_real_os_execution','hs01_execution_entry'])
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  for(const item of EE_DENIED)
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  for(const item of EE_ALLOWED)
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationDenied.push('extra_denied_item');})),'preparation_scope_changed');
  // A broader entry label cannot be swapped in for the code-only one.
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAllowed=p.implementationAllowed.map(x=>x==='hs01_execution_entry_code_only'?'hs01_execution_entry':x);})),'preparation_scope_changed');
  for(const scope of ['TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY','TASK_B_B2_HS01_EXECUTION_ENTRY','TASK_B_B2_HS01_EXECUTION_ENTRY_ONLY','TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY','TASK_B_B2_HS01_REAL_OS_EXECUTION']){
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationScope=scope;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationScope=scope;p.phase='task-b-b2-limited-os-hs01-execution';p.implementationDenied=p.implementationDenied.filter(x=>!['child_process_spawn','real_os_binding_execution_enablement','ci_real_os_job_execution','real_os_primitive_release'].includes(x));})),'preparation_scope_changed');
  }
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationBasis.b2Hs01RealOsWiringSourceOnlyReviewedCommit='f02a89cff991edcd47e65fde820259ae792cda6b';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationBasis.date='2026-11-07';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';})),'preparation_scope_changed');
  for(const basis of [SW_BASIS,SC_BASIS,{...EE_BASIS,...SW_BASIS}])
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.implementationAuthorizationBasis={...basis};})),'preparation_scope_changed');
  for(const phase of ['task-b-b2-hs01-execution-entry','task-b-b2-limited-os-hs01-execution','task-b-b2-hs01-real-os-wiring-source-only','task-b-unknown'])
    rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.phase=phase;})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEe(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
});
test('the B2 HS-01 real OS wiring source-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_SW_POLICY)).digest('hex'),FROZEN_SW_POLICY_SHA256);
  const f=frozenSw();
  assert.equal(f.phase,'task-b-b2-hs01-real-os-wiring-source-only');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,SW_BASIS);assert.deepEqual(f.implementationAllowed,SW_ALLOWED);assert.deepEqual(f.implementationDenied,SW_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'hs01_execution_entry_code_only']}),false);
});
test('re-enabling the B2 HS-01 real OS wiring source-only authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',swb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_SW_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['hs01_execution_entry_code_only','trusted_execution_context_verification','real_os_evidence_pipeline_code_only'])
    rejects(t,d=>update(d,'prep-policy.json',fromSw(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSw(p=>{p.implementationAuthorizationScope='TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSw(p=>{p.implementationAllowed=[...EE_ALLOWED];p.implementationDenied=[...EE_DENIED];})),'preparation_scope_changed');
});
test('the B2 HS-01 real OS safety closure authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_SC_POLICY)).digest('hex'),FROZEN_SC_POLICY_SHA256);
  const f=frozenSc();
  assert.equal(f.phase,'task-b-b2-hs01-real-os-safety-closure');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,SC_BASIS);assert.deepEqual(f.implementationAllowed,SC_ALLOWED);assert.deepEqual(f.implementationDenied,SC_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'real_os_binding_wiring_source_only']}),false);
});
test('re-enabling the B2 HS-01 real OS safety closure authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',scb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_SC_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['real_os_binding_wiring_source_only','trusted_intent_journal_identity_fix','closed_journal_fix'])
    rejects(t,d=>update(d,'prep-policy.json',fromSc(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSc(p=>{p.implementationAuthorizationScope='TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromSc(p=>{p.implementationAllowed=[...SW_ALLOWED];p.implementationDenied=[...SW_DENIED];})),'preparation_scope_changed');
});
test('the B2 limited OS execution preparation authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_EP_POLICY)).digest('hex'),FROZEN_EP_POLICY_SHA256);
  const f=frozenEp();
  assert.equal(f.phase,'task-b-b2-limited-os-execution-preparation');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,EP_BASIS);assert.deepEqual(f.implementationAllowed,EP_ALLOWED);assert.deepEqual(f.implementationDenied,EP_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'child_working_directory_contract']}),false);
});
test('re-enabling the B2 limited OS execution preparation authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',epb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_EP_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['narrow_os_binding_source_change','child_working_directory_contract','observation_event_trace'])
    rejects(t,d=>update(d,'prep-policy.json',fromEp(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEp(p=>{p.implementationAuthorizationScope='TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromEp(p=>{p.implementationAllowed=[...SC_ALLOWED];p.implementationDenied=[...SC_DENIED];})),'preparation_scope_changed');
});
test('the B2 limited OS harness preparation authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_LH_POLICY)).digest('hex'),FROZEN_LH_POLICY_SHA256);
  const f=frozenLh();
  assert.equal(f.phase,'task-b-b2-limited-os-harness-preparation');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,LH_BASIS);assert.deepEqual(f.implementationAllowed,LH_ALLOWED);assert.deepEqual(f.implementationDenied,LH_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'harness_entry_interface_preparation']}),false);
});
test('re-enabling the B2 limited OS harness preparation authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',lhb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_LH_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['harness_entry_interface_preparation','dedicated_inert_ci_workflow','evidence_eligibility_rules'])
    rejects(t,d=>update(d,'prep-policy.json',fromLh(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromLh(p=>{p.implementationAuthorizationScope='TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromLh(p=>{p.implementationAllowed=[...EP_ALLOWED];p.implementationDenied=[...EP_DENIED];})),'preparation_scope_changed');
});
test('the B2 durable ownership final safety authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_DO_POLICY)).digest('hex'),FROZEN_DO_POLICY_SHA256);
  const f=frozenDo();
  assert.equal(f.phase,'task-b-b2-durable-ownership-final-safety');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,DO_BASIS);assert.deepEqual(f.implementationAllowed,DO_ALLOWED);assert.deepEqual(f.implementationDenied,DO_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'isolated_os_lifecycle_test_harness']}),false);
});
test('re-enabling the B2 durable ownership final safety authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',dob),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_DO_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['isolated_os_lifecycle_test_harness','harness_safety_gate_and_allowlist','synthetic_process_lifecycle_tests'])
    rejects(t,d=>update(d,'prep-policy.json',fromDo(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromDo(p=>{p.implementationAuthorizationScope='TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromDo(p=>{p.implementationAllowed=[...LH_ALLOWED];p.implementationDenied=[...LH_DENIED];})),'preparation_scope_changed');
});
test('the B2 process ownership closure authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PO_POLICY)).digest('hex'),FROZEN_PO_POLICY_SHA256);
  const f=frozenPo();
  assert.equal(f.phase,'task-b-b2-process-ownership-closure');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PO_BASIS);assert.deepEqual(f.implementationAllowed,PO_ALLOWED);assert.deepEqual(f.implementationDenied,PO_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'durable_ownership_journal']}),false);
});
test('re-enabling the B2 process ownership closure authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pob),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PO_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['durable_ownership_journal','concurrent_ownership_reservation'])
    rejects(t,d=>update(d,'prep-policy.json',fromPo(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPo(p=>{p.implementationAuthorizationScope='TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPo(p=>{p.implementationAllowed=[...DO_ALLOWED];p.implementationDenied=[...DO_DENIED];})),'preparation_scope_changed');
});
test('the B2 OS binding safety closure authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_OS_POLICY)).digest('hex'),FROZEN_OS_POLICY_SHA256);
  const f=frozenOs();
  assert.equal(f.phase,'task-b-b2-os-binding-safety-closure');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,OS_BASIS);assert.deepEqual(f.implementationAllowed,OS_ALLOWED);assert.deepEqual(f.implementationDenied,OS_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'process_group_signal_safety']}),false);
});
test('re-enabling the B2 OS binding safety closure authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',osb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_OS_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['process_group_signal_safety','config_writer_crash_consistency'])
    rejects(t,d=>update(d,'prep-policy.json',fromOs(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromOs(p=>{p.implementationAuthorizationScope='TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromOs(p=>{p.implementationAllowed=[...PO_ALLOWED];p.implementationDenied=[...PO_DENIED];})),'preparation_scope_changed');
});
test('the B2 async boundary hardening authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_AB_POLICY)).digest('hex'),FROZEN_AB_POLICY_SHA256);
  const f=frozenAb();
  assert.equal(f.phase,'task-b-b2-async-boundary-hardening');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,AB_BASIS);assert.deepEqual(f.implementationAllowed,AB_ALLOWED);assert.deepEqual(f.implementationDenied,AB_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'os_process_binding_source_implementation']}),false);
  assert.equal(retiredAuthorizationMatches({...f,phase:'task-b-b2-os-binding-safety-closure'}),false);
});
test('re-enabling the B2 async boundary hardening authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',ab),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_AB_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['os_process_binding_source_implementation','isolated_child_process_source_import','config_writer_source_implementation'])
    rejects(t,d=>update(d,'prep-policy.json',fromAb(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromAb(p=>{p.implementationAuthorizationScope='TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromAb(p=>{p.implementationAllowed=[...OS_ALLOWED];p.implementationDenied=[...OS_DENIED];})),'preparation_scope_changed');
});
test('the B2 pre-smoke hardening authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PS_POLICY)).digest('hex'),FROZEN_PS_POLICY_SHA256);
  const f=frozenPs();
  assert.equal(f.phase,'task-b-b2-pre-smoke-hardening');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PS_BASIS);assert.deepEqual(f.implementationAllowed,PS_ALLOWED);assert.deepEqual(f.implementationDenied,PS_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'async_controller_implementation']}),false);
  assert.equal(retiredAuthorizationMatches({...f,phase:'task-b-b2-async-boundary-hardening'}),false);
});
test('re-enabling the B2 pre-smoke hardening authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',ps),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PS_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['async_controller_implementation','trusted_adapter_hardening','code_integrity_scope_expansion'])
    rejects(t,d=>update(d,'prep-policy.json',fromPs(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPs(p=>{p.implementationAuthorizationScope='TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPs(p=>{p.implementationAllowed=[...AB_ALLOWED];p.implementationDenied=[...AB_DENIED];})),'preparation_scope_changed');
});
test('the B2 real readiness authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_RR_POLICY)).digest('hex'),FROZEN_RR_POLICY_SHA256);
  const f=frozenRr();
  assert.equal(f.phase,'task-b-b2-real-readiness');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_REAL_READINESS_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,RR_BASIS);assert.deepEqual(f.implementationAllowed,RR_ALLOWED);assert.deepEqual(f.implementationDenied,RR_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'private_run_registry_implementation']}),false);
});
test('re-enabling the B2 real readiness authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',rr),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_RR_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['human_authorization_verification_code','private_run_registry_implementation','one_vm_execution_orchestration_code'])
    rejects(t,d=>update(d,'prep-policy.json',fromRr(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRr(p=>{p.implementationAuthorizationScope='TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRr(p=>{p.implementationAllowed=[...PS_ALLOWED];p.implementationDenied=[...PS_DENIED];})),'preparation_scope_changed');
});
test('the B2-P1c authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_P1C_POLICY)).digest('hex'),FROZEN_P1C_POLICY_SHA256);
  const f=frozenP1c();
  assert.equal(f.phase,'task-b-b2-p1c-offline-backend');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,P1C_BASIS);assert.deepEqual(f.implementationAllowed,P1C_ALLOWED);assert.deepEqual(f.implementationDenied,P1C_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'real_lima_transport_code']}),false);
});
test('re-enabling the B2-P1c authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',p1c),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_P1C_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['real_lima_transport_code','human_gated_execution_entry_code','one_vm_smoke_plan'])
    rejects(t,d=>update(d,'prep-policy.json',fromP1c(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1c(p=>{p.implementationAuthorizationScope='TASK_B_B2_REAL_READINESS_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1c(p=>{p.implementationAllowed=[...RR_ALLOWED];p.implementationDenied=[...RR_DENIED];})),'preparation_scope_changed');
});
test('the B2-P1b + P1d authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_P1BD_POLICY)).digest('hex'),FROZEN_P1BD_POLICY_SHA256);
  const f=frozenP1bd();
  assert.equal(f.phase,'task-b-b2-p1bd-offline');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_P1BD_OFFLINE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,P1BD_BASIS);assert.deepEqual(f.implementationAllowed,P1BD_ALLOWED);assert.deepEqual(f.implementationDenied,P1BD_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'lima_backend_implementation']}),false);
  assert.equal(retiredAuthorizationMatches({...f,phase:'task-b-b2-p1c-offline-backend'}),false);
});
test('re-enabling the B2-P1b + P1d authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',p1bd),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_P1BD_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of ['lima_backend_implementation','private_ledger_store_implementation','runtime_pin_trust_boundary'])
    rejects(t,d=>update(d,'prep-policy.json',fromP1bd(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1bd(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='lima_invocation');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1bd(p=>{p.implementationAuthorizationScope='TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1bd(p=>{p.implementationAllowed=[...P1C_ALLOWED];p.implementationDenied=[...P1C_DENIED];})),'preparation_scope_changed');
});
test('the B2-P1a authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_P1A_POLICY)).digest('hex'),FROZEN_P1A_POLICY_SHA256);
  const f=frozenP1a();
  assert.equal(f.phase,'task-b-b2-p1a-runner-policy');assert.equal(f.implementationAuthorizationScope,'TASK_B_B2_P1A_RUNNER_POLICY_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,P1A_BASIS);assert.deepEqual(f.implementationAllowed,P1A_ALLOWED);assert.deepEqual(f.implementationDenied,P1A_DENIED);
  assert.equal(retiredAuthorizationMatches(f),true);
  // A retired record grants nothing: the exact frozen B2-P1a policy is not an accepted live authorization.
  assert.equal(authorizationMatchesPolicy(f),false);
  // Any change to the frozen record no longer matches the retired record either.
  assert.equal(retiredAuthorizationMatches({...f,implementationAllowed:[...f.implementationAllowed,'controller_state_machine']}),false);
  assert.equal(retiredAuthorizationMatches({...f,phase:'task-b-b2-p1bd-offline'}),false);
  // The live policy is not a retired one.
  assert.equal(retiredAuthorizationMatches(JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'))),false);
});
test('re-enabling the B2-P1a authorization is rejected (exact copy, byte-identical fixture, or widened)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',p1a),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_P1A_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1a(p=>{p.implementationAllowed.push('controller_state_machine');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromP1a(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='run_ledger_io');})),'preparation_scope_changed');
});
test('no fallback to and no union with the HS-01 wiring source-only, HS-01 safety closure, limited OS execution preparation, limited OS harness preparation, durable ownership, process ownership, OS binding, async boundary, pre-smoke, readiness, B2-P1c, B2-P1bd, B2-P1a or B2 Entry Closure authorizations',t=>{
  // Unions of the allowed lists match no phase.
  for(const other of [SW_ALLOWED,SC_ALLOWED,EP_ALLOWED,LH_ALLOWED,DO_ALLOWED,PO_ALLOWED,OS_ALLOWED,AB_ALLOWED,PS_ALLOWED,RR_ALLOWED,P1C_ALLOWED,P1BD_ALLOWED,P1A_ALLOWED,B2_ENTRY_ALLOWED]){
    const union=[...new Set([...EE_ALLOWED,...other])];
    rejects(t,d=>update(d,'prep-policy.json',fromSw(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromSc(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromEp(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromLh(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromDo(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromPo(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromOs(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromAb(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromPs(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=union;}),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromRr(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromP1c(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromP1bd(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromP1a(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAllowed=union;})),'preparation_scope_changed');
  }
  // The live phase with another scope's lists, and another phase with the live lists, are rejected.
  for(const [allowed,denied] of [[SW_ALLOWED,SW_DENIED],[SC_ALLOWED,SC_DENIED],[EP_ALLOWED,EP_DENIED],[LH_ALLOWED,LH_DENIED],[DO_ALLOWED,DO_DENIED],[PO_ALLOWED,PO_DENIED],[OS_ALLOWED,OS_DENIED],[AB_ALLOWED,AB_DENIED],[PS_ALLOWED,PS_DENIED],[RR_ALLOWED,RR_DENIED],[P1C_ALLOWED,P1C_DENIED],[P1BD_ALLOWED,P1BD_DENIED],[P1A_ALLOWED,P1A_DENIED],[B2_ENTRY_ALLOWED,B2_ENTRY_DENIED]])
    rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...allowed];p.implementationDenied=[...denied];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDenied=[...new Set([...EE_DENIED,...SW_DENIED,...SC_DENIED])].filter(x=>!EE_ALLOWED.includes(x)).reverse();}),'preparation_scope_changed');
  for(const from of [fromSw,fromSc,fromEp,fromLh,fromDo,fromPo,fromOs,fromAb,fromPs,fromRr,fromP1c,fromP1bd,fromP1a,fromB2Entry]){
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...EE_ALLOWED];p.implementationDenied=[...EE_DENIED];})),'preparation_scope_changed');
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAuthorizationScope='TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY';})),'preparation_scope_changed');
  }
});
test('the frozen B2 Entry Closure authorization is still recognised exactly as its own phase',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',b2Entry);
  assert.equal(checkPreparation(dir).ok,true);
});
test('B2 Entry Closure keeps every B1 denied item denied',t=>{
  const dir=copy(t);let denied;update(dir,'prep-policy.json',p=>{b1(p);denied=p.implementationDenied;});
  for(const item of denied)assert.ok(B2_ENTRY_DENIED.includes(item),item);
  for(const item of ['runner_agent','engagement_extractor_implementation','b2_product_implementation'])assert.ok(B2_ENTRY_DENIED.includes(item),item);
});
test('B2 Entry Closure allows only the runtime pin, tracer comparison and resource measurement work',()=>{
  assert.deepEqual(B2_ENTRY_ALLOWED,['node_runtime_pin','engagement_tracer_comparison_probe','resource_policy_measurement','b2_entry_acceptance_tests','task_b_traceability','kiro_development_evidence']);
  for(const item of B2_ENTRY_ALLOWED)assert.ok(!B2_ENTRY_DENIED.includes(item),item);
});
test('B2 Entry Closure authorization cannot be widened',t=>{
  for(const item of ['runner_agent','engagement_extractor_implementation','b2_product_implementation','full_runner_execution_engine','dependency_materialization_pipeline'])
    rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAllowed.push(item);})),'preparation_scope_changed');
  for(const item of ['measured_pass','measured_verification_enablement','runner_agent','engagement_extractor_implementation','b2_product_implementation'])
    rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAuthorizationScope='TASK_B_B2';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAuthorizationScope='TASK_B_B1_ISOLATION_PROOF_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAuthorizationBasis.b1MergeCommit='0'.repeat(40);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAuthorizationBasis.b1DocumentationClosureCommit='0'.repeat(40);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.phase='task-b-b2';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.phase='task-b-b1-isolation';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.implementationAllowed=[...p.implementationAllowed,'engagement_tracer_probe'];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromB2Entry(p=>{p.productImplementationAuthorized=false;})),'preparation_scope_changed');
});
test('Task B design: closed state with authorization false and no scope fields passes',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{p.phase='task-b-design';CLOSED(p);});
  assert.equal(checkPreparation(dir).ok,true);
});
test('Task A complete: closed state is still recognised',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{p.phase='task-a-complete';CLOSED(p);});
  assert.equal(checkPreparation(dir).ok,true);
});
for(const phase of ['task-a-complete','task-b-design']){
  test(`${phase} with implementation authorized is rejected`,t=>rejects(t,d=>update(d,'prep-policy.json',p=>{CLOSED(p);p.phase=phase;p.productImplementationAuthorized=true;}),'preparation_scope_changed'));
  test(`${phase} with any scope field is rejected`,t=>{
    for(const [k,v] of [['implementationAuthorizationScope','TASK_B_ONLY'],['implementationAuthorizationBasis',{authorizedBy:'human'}],['implementationAllowed',['runner']],['implementationDenied',[]]])
      rejects(t,d=>update(d,'prep-policy.json',p=>{CLOSED(p);p.phase=phase;p[k]=v;}),'preparation_scope_changed');
  });
}
test('an unknown closed phase is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',p=>{CLOSED(p);p.phase='task-b-complete';}),'preparation_scope_changed'));
test('the committed Task A 0.5.0 integrity amendment authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{noExceptions(p);p.phase='task-a-integrity-amendment';p.productImplementationAuthorized=true;
    p.implementationAuthorizationScope='TASK_A_INTEGRITY_AMENDMENT_ONLY';
    p.implementationAuthorizationBasis={githubReviewCommit:'609094ebe3ec0b21a13919d9af71a7f091d63508',authorizedBy:'human',date:'2026-11-03'};
    p.implementationAllowed=['verifier_initial_state_recreation_gate','verifier_unique_identity_validation','verifier_report_internal_consistency','verifier_version_0_5','task_a_acceptance_46_48','regression_tests','specs_traceability','kiro_development_evidence','github_actions_verification_workflow'];
    p.implementationDenied=['runner','target_code_execution','vm_container_isolation','lima_install','vm_image_download','dependency_materialization_runtime','candidate_generator','automatic_phantom_generation','ui','public_verification_summary_generation','sharing','aws','measured_pass','real_world_measured_evidence','networked_product_behavior'];});
  assert.equal(checkPreparation(dir).ok,true);
  // Widening the integrity amendment scope is rejected.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.phase='task-a-integrity-amendment';p.productImplementationAuthorized=true;
    p.implementationAuthorizationScope='TASK_A_INTEGRITY_AMENDMENT_ONLY';
    p.implementationAuthorizationBasis={githubReviewCommit:'609094ebe3ec0b21a13919d9af71a7f091d63508',authorizedBy:'human',date:'2026-11-03'};
    p.implementationAllowed=['runner'];p.implementationDenied=[];}),'preparation_scope_changed');
});
test('the committed A3/A4 authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{noExceptions(p);p.phase='task-a-core-2-delta-control';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_A_CORE_2_A3_A4_ONLY';
    p.implementationAuthorizationBasis={correspondenceCommit:'280272c28c63b4411462eb88680afaa9586f8b87',authorizedBy:'human',date:'2026-11-02'};
    p.implementationAllowed=['stage_2_enum_correction','a3_delta_correspondence','delta_classification','delta_policy_evaluation','a4_control_counterfactual','engagement_evaluation','a3_a4_axis_local_aggregation','synthetic_fixture_helpers','unit_tests','traceability_updates','kiro_development_evidence'];
    p.implementationDenied=['overall_verdict_algorithm','verification_report_generation','candidate_generator','runner','target_code_execution','vm_container_isolation','ui','public_verification_summary_generation','sharing','aws','github_integration','measured_pass','networked_product_behavior'];});
  assert.equal(checkPreparation(dir).ok,true);
});
test('the committed A1/A2 authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{noExceptions(p);p.phase='task-a-core-2-correspondence';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_A_CORE_2_A1_A2_ONLY';
    p.implementationAuthorizationBasis={gateLayerCommit:'68186fe66ca39842ca357c9f23f71d381b164a1d',authorizedBy:'human',date:'2026-11-02'};
    p.implementationAllowed=['correspondence_relation_evaluation','a1_evaluation','a2_evaluation','all_pairs_trial_comparison','observable_level_results','axis_local_aggregation','reference_stability_for_a1_a2','synthetic_fixture_helpers','unit_tests','traceability_updates','kiro_development_evidence'];
    p.implementationDenied=['a3_delta_correspondence','delta_classification','delta_policy_evaluation','a4_control_counterfactual_evaluation','overall_verdict_algorithm','verification_report_generation','candidate_generator','runner','target_code_execution','vm_container_isolation','ui','public_verification_summary_generation','sharing','aws','github_integration','measured_pass','networked_product_behavior'];});
  assert.equal(checkPreparation(dir).ok,true);
});
test('the committed Gate Layer authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{noExceptions(p);p.phase='task-a-core-2-gates';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_A_CORE_2_GATES_ONLY';
    p.implementationAuthorizationBasis={core1Commit:'b087c055f15c10752cbb22ae52ffd11aa61d6f02',authorizedBy:'human',date:'2026-11-02'};
    p.implementationAllowed=['s0_input_validation_orchestration','s1_protected_target_detection','s2_verifier_policy_integrity','s3_artifact_binding_checks','s4_contract_lint_orchestration','s5_runtime_changeset_support_gates','s6_completeness_provenance_checks','s7_reference_target_establishment','gate_result_types','gate_reason_detail_assignment','schema_changes_from_core_2_gate_human_decisions','synthetic_fixture_helpers','unit_tests','traceability_updates','kiro_development_evidence'];
    p.implementationDenied=['a1_before_correspondence','a2_after_correspondence','a3_delta_correspondence','a4_control_counterfactual_evaluation','overall_verdict_algorithm','verification_report_generation','candidate_generator','runner','target_code_execution','vm_container_isolation','ui','public_verification_summary_generation','sharing','aws','github_integration','measured_pass','networked_product_behavior'];});
  assert.equal(checkPreparation(dir).ok,true);
});
test('allowing overall verdict under the current scope is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationAllowed.push('overall_verdict_algorithm');})),'preparation_scope_changed'));
test('dropping a Core-1 denied item under the current scope is rejected',t=>rejects(t,d=>update(d,'prep-policy.json',scoped(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='runner');})),'preparation_scope_changed'));
test('the committed Core-1 authorization is still recognised exactly',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{noExceptions(p);p.phase='task-a-core-1';p.productImplementationAuthorized=true;p.implementationAuthorizationScope='TASK_A_CORE_1_ONLY';
    p.implementationAuthorizationBasis={designClosureCommit:'41405774d6fc72c9c4d9acc3eae2083aace80863',authorizedBy:'human',date:'2026-11-02'};
    p.implementationAllowed=['package_toolchain_scaffold','domain_contract_typescript_definitions','pure_runtime_validation','reason_code_detail_registry','artifact_digest_jcs_canonicalization','core_1_unit_tests','synthetic_fixture_helpers','task_a_design_commit_record','kiro_development_evidence'];
    p.implementationDenied=['a1_a4_correspondence_verifier','overall_verdict_algorithm','candidate_generator','runner','target_code_execution','vm_container_isolation','ui','public_verification_summary_generation','sharing','aws','github_integration','measured_pass','networked_product_behavior'];});
  assert.equal(checkPreparation(dir).ok,true);
});
test('preparation-only policy without scope fields still passes',t=>{
  const dir=copy(t);update(dir,'prep-policy.json',p=>{p.phase='preparation';p.productImplementationAuthorized=false;
    for(const k of ['implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])delete p[k];});
  assert.equal(checkPreparation(dir).ok,true);
});
test('synthetic fixture cannot become actual evidence',t=>rejects(t,d=>update(d,'.kiro/skills/phantom-quality-workflow/assets/synthetic-review.json',p=>{p.isActualProductEvidence=true;}),'synthetic_fixture_changed'));
test('invalid smoke probe generates actionable failure',t=>rejects(t,d=>fs.writeFileSync(path.join(d,'docs/preparation/smoke/probe.json'),'{invalid'),'smoke_probe_invalid'));
test('symlinked settings are rejected',t=>{
  if(process.platform==='win32'){t.skip('Symlink privilege is platform-specific; no claim of Windows validation.');return;}
  rejects(t,d=>{const p=path.join(d,'.kiro/settings/mcp.json');fs.unlinkSync(p);fs.symlinkSync(path.join(d,'prep-policy.json'),p);},'mcp_invalid');
});
test('hook command fails nonzero without echoing malformed input',t=>{
  const dir=copy(t),canary='SYNTHETIC_SECRET_DO_NOT_ECHO';
  fs.writeFileSync(path.join(dir,'.kiro/settings/mcp.json'),`{invalid:${canary}`);
  const r=spawnSync(process.execPath,['tools/prep/check.mjs','--hook'],{cwd:dir,encoding:'utf8',timeout:15000,shell:false});
  assert.equal(r.status,1);assert.ok(r.stderr.includes('mcp_invalid'));
  assert.ok(!(r.stderr+r.stdout).includes(canary));
});
test('concurrent checks are read-only and repeatable',async t=>{
  const dir=copy(t),target=path.join(dir,'docs/preparation/smoke/probe.json'),before=fs.readFileSync(target);
  const results=await Promise.all(Array.from({length:4},()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['tools/prep/check.mjs','--hook'],{cwd:dir,shell:false,stdio:'ignore'});
    const timer=setTimeout(()=>{child.kill();reject(new Error('timeout'));},15000);
    child.on('error',err=>{clearTimeout(timer);reject(err);});
    child.on('close',code=>{clearTimeout(timer);resolve(code);});
  })));
  assert.deepEqual(results,[0,0,0,0]);assert.deepEqual(fs.readFileSync(target),before);
});

test('Core Generator: 81 earlier denied items kept in order, 13 appended; 18 allowed; 3 exact exceptions; no execution, model, network, Runner, Studio or measured permission',()=>{
  assert.equal(UI_DENIED.length,81);assert.equal(CG_DENIED.length,94);
  assert.deepEqual(CG_DENIED.slice(0,81),UI_DENIED);assert.deepEqual(CG_DENIED.slice(81),CG_ADDED_DENIED);
  assert.equal(new Set(CG_DENIED).size,94);
  assert.equal(CG_ALLOWED.length,18);assert.equal(new Set(CG_ALLOWED).size,18);
  for(const item of CG_ALLOWED)assert.ok(!CG_DENIED.includes(item),item);
  // Only three exceptions; candidate_generator stays denied outside packages/candidate-generator/**.
  assert.deepEqual(CG_EXCEPTIONS.map(e=>e.denied),['candidate_generator','ci_workflow_or_root_test_script_integration','root_npm_script_change_beyond_synthetic_cli_inclusion']);
  for(const e of CG_EXCEPTIONS){assert.ok(CG_DENIED.includes(e.denied),e.denied);for(const a of e.exceptionAllowed)assert.ok(CG_ALLOWED.includes(a),a);}
  assert.deepEqual(CG_EXCEPTIONS[0].paths,['packages/candidate-generator/**']);
  // Every allowed item that touches a denied area is named by exactly one exception group.
  assert.deepEqual(CG_ALLOWED.filter(x=>/generator|reference|script/.test(x)&&x!=='candidate_generator_documentation').sort(),[...CG_EXCEPTION_ITEMS,'root_test_script_generator_inclusion','root_typecheck_script_generator_inclusion'].sort());
  // No Studio exception is carried over.
  for(const e of UI_EXCEPTIONS)for(const a of e.exceptionAllowed)assert.ok(!CG_ALLOWED.includes(a),a);
  for(const name of ['ui','dependency_addition','package_lock_change','package_json_non_script_change','child_process_spawn'])assert.ok(!CG_EXCEPTIONS.some(e=>e.denied===name),name);
  // Script changes: one append each to the current values; nothing removed, no other script.
  assert.deepEqual(CG_SCRIPT_CHANGES.map(c=>c.script),['test','typecheck']);
  assert.equal(CG_SCRIPT_CHANGES[0].after.slice(CG_TEST_BEFORE.length),' && node --test "packages/candidate-generator/test/**/*.test.ts"');
  assert.equal(CG_SCRIPT_CHANGES[1].after.slice(CG_TYPECHECK_BEFORE.length),' && tsc -p packages/candidate-generator/tsconfig.json');
  for(const c of CG_SCRIPT_CHANGES)assert.ok(c.after.startsWith(c.before),c.script);
  // No allowed item names an execution, process, network, model, Runner, VM, measured, share, packaging or push capability.
  for(const item of CG_ALLOWED)assert.ok(!/execution|_spawn|process|invocation|enablement|network|model|api_conn|runner|lima|vm_|measured|shar|publish|packag|push|merge|studio|ui_/.test(item),item);
  for(const item of ['candidate_generator','automatic_phantom_generation','generated_candidate_execution','generated_candidate_import_or_evaluation','reference_fixture_execution','generator_model_or_api_connectivity','reference_source_copy_as_generated_candidate','independence_claim_from_digest_only','child_process_spawn','network_access','runner_agent','runner_controller_integration','runner_adapter_execution','in_process_candidate_or_target_execution','lima_invocation','vm_lifecycle_execution','measured_pass','real_os_verified_evidence_generation','task_a_verifier_or_contract_change','sharing','dependency_addition','package_lock_change','ui','apps_studio_change','packaging_or_distribution','git_push','pr_merge','protected_or_ignored_path_access','ci_workflow_change'])
    assert.ok(CG_DENIED.includes(item),item);
});
test('Core Generator: package.json, the lockfile, verify.yml and apps/studio/package.json stay unchanged except the two recorded script appends; the generator has no package.json',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(!['core-generator-code-only','core-runner-integration-code-only','core-runner-runtime-validation-one-vm','mvp-node-local-four-cell-code-only','reference-probe-core-code-only','reference-probe-core-code-only-a1','reference-probe-c2-transfer-supervision-code-only','reference-probe-c3c4-guest-path-authorization-v2-code-only','reference-probe-c5c6-gate-permit-boundary-code-only','reference-probe-c6-final-hardening-code-only','wp-d-p1-p2-safety-closure-code-only','wp-d-unified-readiness-code-only','wp-d-evidence-trust-boundary-closure-code-only','wp-d-production-readiness-core-code-only','wp-d-production-binding-b1-code-only','wp-d-production-binding-b2-p1-code-only','wp-d-production-binding-b2-p2-code-only','wp-d-production-binding-b2-p3b-code-only','wp-d-production-binding-b2-p3c1-code-only','mvp-local-synthetic-execution-candy-counter-code-only','mvp-local-synthetic-execution-candy-counter-real-port-code-only','mvp-local-synthetic-execution-candy-counter-stage2a-code-only','mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only','mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only'].includes(policy.phase))return; // only while these scopes are live
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  const {scripts,workspaces,...rest}=pkg;const {workspaces:_w,...baseRest}=CI_PACKAGE_JSON_NON_SCRIPT;
  assert.deepEqual(rest,baseRest);assert.deepEqual(workspaces,UI_WORKSPACES_AFTER);
  assert.deepEqual(Object.keys(scripts).sort(),['test','test:b1','test:b2-entry','typecheck']);
  for(const c of CG_SCRIPT_CHANGES)assert.ok((policy.phase==='core-generator-code-only'?[c.before,c.after]:[c.after]).includes(scripts[c.script]),c.script);
  for(const [name,value] of Object.entries(CI_OTHER_SCRIPTS))assert.equal(scripts[name],value,name);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  const sp=JSON.parse(fs.readFileSync(path.join(ROOT,'apps/studio/package.json'),'utf8'));
  assert.deepEqual(sp.dependencies,UI_DEPENDENCIES);assert.deepEqual(sp.devDependencies,UI_DEV_DEPENDENCIES);
  assert.equal(fs.existsSync(path.join(ROOT,'packages/candidate-generator/package.json')),false);
  assert.equal(fs.existsSync(path.join(ROOT,'packages/candidate-generator/node_modules')),false);
});
test('Core Generator: the static boundary scanner rejects processes, network, run-time code loading, environment, home and protected paths',()=>{
  for(const bad of ["import { spawn } from 'node:child_process';","import net from 'node:net';","await fetch('https://example.invalid/');",
    "eval(code);","const f=new Function('return 1');","await import(candidatePath);","const m=require('./generated.js');",
    "const k=process.env.SECRET;","os.homedir()","fs.readFileSync('.phantom-private/x')","fs.readdirSync('candy-bundle')",
    "path.join(home,'.ssh','id_ed25519')","run('limactl')","import vm from 'node:vm';","new Worker(x); import 'node:worker_threads';"])
    assert.ok(generatorBoundaryViolations(bad).length>0,bad);
  for(const ok of ["import { createHash } from 'node:crypto';","import fs from 'node:fs';","import { validateCandidate } from '../../verifier-core/src/index.ts';",
    "fs.mkdtempSync(path.join(os.tmpdir(),'phantom-generator-test-'));","const text=JSON.stringify(manifest);"])
    assert.deepEqual(generatorBoundaryViolations(ok),[],ok);
});
test('Core Generator: every file under packages/candidate-generator passes the static boundary and no symlink exists there',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(!['core-generator-code-only','core-runner-integration-code-only','core-runner-runtime-validation-one-vm','mvp-node-local-four-cell-code-only','reference-probe-core-code-only','reference-probe-core-code-only-a1','reference-probe-c2-transfer-supervision-code-only','reference-probe-c3c4-guest-path-authorization-v2-code-only','reference-probe-c5c6-gate-permit-boundary-code-only','reference-probe-c6-final-hardening-code-only','wp-d-p1-p2-safety-closure-code-only','wp-d-unified-readiness-code-only','wp-d-evidence-trust-boundary-closure-code-only','wp-d-production-readiness-core-code-only','wp-d-production-binding-b1-code-only','wp-d-production-binding-b2-p1-code-only','wp-d-production-binding-b2-p2-code-only','wp-d-production-binding-b2-p3b-code-only','wp-d-production-binding-b2-p3c1-code-only','mvp-local-synthetic-execution-candy-counter-code-only','mvp-local-synthetic-execution-candy-counter-real-port-code-only','mvp-local-synthetic-execution-candy-counter-stage2a-code-only','mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only','mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only'].includes(policy.phase))return; // only while these scopes are live
  for(const file of generatorFiles(path.join(ROOT,'packages/candidate-generator'))){
    const rel=path.relative(ROOT,file);
    if(!/\.(ts|mts|cts|js|mjs|cjs)$/.test(file))continue;
    assert.deepEqual(generatorBoundaryViolations(fs.readFileSync(file,'utf8')),[],rel);
  }
});
test('Core Generator authorization (retired) stays rejected with every injection: every exception removed, widened, re-targeted, duplicated or moved',t=>{
  rejects(t,d=>update(d,'prep-policy.json',cgb),'preparation_scope_changed');
  for(const item of ['generated_candidate_execution','child_process_spawn','network_access','runner_agent','runner_adapter_execution','automatic_phantom_generation','generator_model_or_api_connectivity','measured_pass','sharing','git_push','dependency_addition','studio_react_renderer','studio_electron_launch_tests','studio_macos_packaging_local','ui'])
    assert.equal(matchesAny(asCg(p=>{p.implementationAllowed.push(item);})),false);
  // Every single removal, checked in memory with the checker's own matcher (CI gives this file 60 s).
  for(const item of CG_DENIED)assert.equal(matchesAny(asCg(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of CG_ALLOWED)assert.equal(matchesAny(asCg(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  // Representative removals through the full file-based check.
  for(const item of ['candidate_generator','generated_candidate_execution','child_process_spawn','network_access','apps_studio_change','protected_or_ignored_path_access'])
    assert.equal(matchesAny(asCg(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false);
  for(const item of ['candidate_generator_independence_checks','generator_test_tempdir_io'])
    assert.equal(matchesAny(asCg(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false);
  assert.equal(matchesAny(asCg(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions=[];})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions=structuredClone(UI_EXCEPTIONS);})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions.push(...structuredClone(UI_EXCEPTIONS));})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions.push(structuredClone(UI_EXCEPTIONS.find(e=>e.denied==='child_process_spawn')));})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(let i=0;i<CG_EXCEPTIONS.length;i++){
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions.splice(i,1);})),false);
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[i]));})),false);
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[i].denied='child_process_spawn';})),false);
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('generated_candidate_execution');})),false);
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false);
  }
  for(const paths of [['**'],['packages/**'],['packages/candidate-generator/**','apps/studio/**'],['packages/verifier-core/**'],['packages/candidate-generator/../runner-controller/**']])
    assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[0].paths=paths;})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[0].exceptionAllowed.push('automatic_phantom_generation');})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[1].scriptChanges[0].after+=' && node tools/anything.mjs';})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[2].scriptChanges.push({script:'test:b1',before:'node --test tools/b1/test/',after:'node --test tools/'});})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions[1].file='.github/workflows/verify.yml';})),false);
  for(const build of [uib,cib,spb,cpb,finalization])
    assert.equal(matchesAny(asCg(p=>{const e=p.implementationDeniedExceptions;build(p);p.implementationDeniedExceptions=e;})),false);
  assert.equal(matchesAny(asCg(p=>{const e=p.implementationDeniedExceptions;CLOSED(p);p.phase='task-b-design';p.implementationDeniedExceptions=e;})),false);
  for(const scope of ['CORE_GENERATOR','CORE_GENERATOR_ONLY','CORE_GENERATOR_EXECUTION','CORE_SHARE_RECEIVE_CODE_ONLY','PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY'])
    assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationScope=scope;})),false);
  for(const phase of ['core-generator','core-share-receive-code-only','phantom-studio-client-ui-code-only'])
    assert.equal(matchesAny(asCg(p=>{p.phase=phase;})),false);
  for(const basis of [UI_BASIS,CI_BASIS,{...CG_BASIS,...UI_BASIS},CG_PROPOSAL_BASIS])
    assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis.coreDesignProposalCommit='9cb9a77000000000000000000000000000000000';})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis.coreDesignProposalCommit=CG_PROPOSAL_BASIS.coreDesignProposalCommit;})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis.date='2026-11-08';})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAuthorizationBasis.date='2026-11-10';})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDenied=[...p.implementationDenied].reverse();})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asCg(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationAllowed=[...new Set([...CG_ALLOWED,...UI_ALLOWED])];})),false);
  assert.equal(matchesAny(asCg(p=>{p.implementationDeniedExceptions=[...p.implementationDeniedExceptions,...structuredClone(UI_EXCEPTIONS)];p.implementationAllowed=[...new Set([...CG_ALLOWED,...UI_ALLOWED])];})),false);
  // Representative cases through the full file-based check.
  for(const fn of [p=>{p.implementationAllowed.push('generated_candidate_execution');},p=>{p.implementationAllowed.push('studio_electron_launch_tests');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths=['**'];},
    p=>{p.implementationDeniedExceptions[0].exceptionAllowed.push('automatic_phantom_generation');},
    p=>{p.implementationDeniedExceptions.push(structuredClone(UI_EXCEPTIONS.find(e=>e.denied==='child_process_spawn')));},
    p=>{p.implementationDeniedExceptions[1].scriptChanges[0].after+=' && node tools/anything.mjs';},
    p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},p=>{p.productImplementationAuthorized=false;},
    p=>{const e=p.implementationDeniedExceptions;uib(p);p.implementationDeniedExceptions=e;}])
    rejects(t,d=>update(d,'prep-policy.json',fromCg(fn)),'preparation_scope_changed');
});
test('the Phantom Studio client UI code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own exceptions only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_UI_POLICY)).digest('hex'),FROZEN_UI_POLICY_SHA256);
  const f=frozenUi();
  assert.equal(f.phase,'phantom-studio-client-ui-code-only');assert.equal(f.implementationAuthorizationScope,'PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,UI_BASIS);assert.deepEqual(f.implementationAllowed,UI_ALLOWED);assert.deepEqual(f.implementationDenied,UI_DENIED);
  assert.deepEqual(f.implementationDeniedExceptions,UI_EXCEPTIONS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:CG_EXCEPTIONS}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the Phantom Studio client UI code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',uib),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_UI_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of CG_ALLOWED.filter(x=>!UI_ALLOWED.includes(x)))assert.equal(matchesAny(asPolicy(fromUi(p=>{p.implementationAllowed.push(item);}))),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAllowed.push('candidate_generator_interface');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationAuthorizationScope='CORE_GENERATOR_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions=structuredClone(CG_EXCEPTIONS);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUi(p=>{p.implementationDeniedExceptions.push(...structuredClone(CG_EXCEPTIONS));})),'preparation_scope_changed');
  for(const from of [fromUi,fromCi,fromSp])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...CG_ALLOWED];p.implementationDenied=[...CG_DENIED];p.implementationDeniedExceptions=structuredClone(CG_EXCEPTIONS);})),'preparation_scope_changed');
});

test('Runner Integration: 94 earlier denied items kept in order, 10 appended; 20 allowed; 7 exact exceptions; nothing executes',()=>{
  const RI_DENIED=[...CG_DENIED,...RI_ADDED_DENIED];
  assert.equal(RI_DENIED.length,104);assert.equal(new Set(RI_DENIED).size,104);assert.deepEqual(RI_DENIED.slice(0,94),CG_DENIED);
  assert.equal(RI_ALLOWED.length,20);assert.equal(new Set(RI_ALLOWED).size,20);
  for(const item of RI_ALLOWED)assert.ok(!RI_DENIED.includes(item),item);
  const ex=RI_EXCEPTIONS();
  assert.deepEqual(ex.map(e=>e.denied),['candidate_generator','runner_agent','engagement_extractor_implementation','observation_extractor_registry_implementation','runrecord_full_acquisition','dependency_materialization_pipeline','runner_controller_integration']);
  assert.deepEqual(ex[0].paths,['packages/candidate-generator/**']);
  for(const e of ex.slice(1))assert.deepEqual(e.paths,RI_RC_PATHS,e.denied);
  assert.deepEqual(ex[6].exceptionAllowed,RI_CONTROLLER_ITEMS);
  for(const e of ex){assert.ok(RI_DENIED.includes(e.denied),e.denied);for(const a of e.exceptionAllowed)assert.ok(RI_ALLOWED.includes(a),a);assert.ok(!Object.hasOwn(e,'scriptChanges')&&!Object.hasOwn(e,'file'),e.denied);}
  // Every exception item is in exactly one exception; the only allowed items outside exceptions are migration and documentation.
  const exItems=ex.flatMap(e=>e.exceptionAllowed);assert.equal(new Set(exItems).size,exItems.length);
  assert.deepEqual(RI_ALLOWED.filter(x=>!exItems.includes(x)),['authorization_policy_migration','previous_policy_freezing','runner_integration_documentation','next_human_gate_proposal_documentation','kiro_development_evidence']);
  // No allowed item names an execution, process start, invocation, enablement, network, model, measured, sharing, packaging, push or Studio capability.
  for(const item of RI_ALLOWED)assert.ok(!/execution|_spawn|invocation|enablement|network|model|measured|shar|publish|packag|push|merge|studio|issuance/.test(item),item);
  // Execution, process, VM, network, measured, sharing and contract items get no exception.
  for(const name of ['child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','guest_execution','network_access','node_runtime_execution','node_runtime_download','one_vm_smoke_execution','real_execution_gate_enablement','generated_candidate_execution','reference_fixture_execution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','production_private_ledger_write','trusted_human_key_enablement','trusted_wall_clock_enablement','real_os_verified_evidence_issuance','task_a_verifier_or_contract_change','sharing','git_push','pr_merge','dependency_addition','package_lock_change','apps_studio_change','ci_workflow_change','ci_workflow_or_root_test_script_integration','root_npm_script_change_beyond_synthetic_cli_inclusion',...RI_ADDED_DENIED])
    assert.ok(RI_DENIED.includes(name)&&!ex.some(e=>e.denied===name),name);
  // No Stage 1 exception is carried over (no script change in this scope).
  for(const e of CG_EXCEPTIONS.slice(1))assert.ok(!ex.some(x=>x.denied===e.denied),e.denied);
});
test('Runner Integration: the B2 execution constants and the empty trusted key list are unchanged; scripts, lockfile and workflows unchanged',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(policy.phase!=='core-runner-integration-code-only')return; // only while this scope is live
  for(const [file,line] of RI_EXECUTION_CONSTANTS){
    const text=fs.readFileSync(path.join(ROOT,file),'utf8');
    assert.equal(text.split(line).length,2,`${file}: ${line}`);
  }
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
});
test('Runner Integration: the live policy equals the reviewed proposal artifact byte for byte',()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
  if(policy.phase!=='core-runner-integration-code-only'||!fs.existsSync(RI_PROPOSED_POLICY))return;
  assert.deepEqual(fs.readFileSync(path.join(ROOT,'prep-policy.json')),fs.readFileSync(RI_PROPOSED_POLICY));
});
test('Runner Integration authorization is accepted only as an exact match: every exception removed, widened, re-targeted, duplicated or carried over is rejected',t=>{
  for(const item of ['real_candidate_execution','isolated_runtime_validation_execution','measured_evidence_issuance','child_process_spawn','lima_invocation','guest_execution','network_access','generated_candidate_execution','reference_fixture_execution','measured_pass','one_vm_smoke_execution','candidate_run_authorization_enablement','sharing','git_push','root_test_script_generator_inclusion','candidate_generator_interface'])
    assert.equal(matchesAny(asRi(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of [...CG_DENIED,...RI_ADDED_DENIED])assert.equal(matchesAny(asRi(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of RI_ALLOWED)assert.equal(matchesAny(asRi(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asRi(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions=[];})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions=structuredClone(CG_EXCEPTIONS);})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions.push(...structuredClone(CG_EXCEPTIONS.slice(1)));})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions.push(structuredClone(UI_EXCEPTIONS.find(e=>e.denied==='child_process_spawn')));})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(let i=0;i<7;i++){
    assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,i);
    assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[i]));})),false,i);
    assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions[i].denied='child_process_spawn';})),false,i);
    assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('real_candidate_execution');})),false,i);
    assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,i);
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**','packages/verifier-core/**'],['tools/**'],['packages/runner-controller/../verifier-core/**']])
      assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,i);
  }
  assert.equal(matchesAny(asRi(p=>{p.implementationDeniedExceptions[6].file='package.json';})),false);
  for(const build of [cgb,uib,cib,spb,cpb,finalization])
    assert.equal(matchesAny(asRi(p=>{const e=p.implementationDeniedExceptions;build(p);p.implementationDeniedExceptions=e;})),false);
  for(const scope of ['CORE_RUNNER_INTEGRATION','CORE_RUNNER_INTEGRATION_ONE_VM_ONLY','CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM','CORE_CANDIDATE_EXECUTION_ONE_VM','CORE_GENERATOR_CODE_ONLY'])
    assert.equal(matchesAny(asRi(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['core-runner-integration','core-runner-runtime-validation-one-vm','core-candidate-execution-one-vm','core-generator-code-only'])
    assert.equal(matchesAny(asRi(p=>{p.phase=phase;})),false,phase);
  for(const basis of [CG_BASIS,{...RI_BASIS,...CG_BASIS},{...RI_BASIS,date:'2026-11-10'},{...RI_BASIS,authorizedBy:'kiro'},{...RI_BASIS,stage2ProposalCommit:'b01270c000000000000000000000000000000000'},RI_PROPOSAL_BASIS,{...RI_PROPOSAL_BASIS,...RI_BASIS},{stage2ProposalCommit:'3c445adc493040c6f8163eeeec1dfab800b50aef',authorizedBy:'human',date:'2026-11-09'}])
    assert.equal(matchesAny(asRi(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationAllowed=[...p.implementationAllowed].reverse();})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asRi(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asRi(p=>{p.implementationAllowed=[...new Set([...RI_ALLOWED,...CG_ALLOWED])];})),false);
  // Representative cases through the full file-based check.
  for(const fn of [p=>{p.implementationAllowed.push('real_candidate_execution');},p=>{p.implementationAllowed.push('isolated_runtime_validation_execution');},
    p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='measured_evidence_issuance');},p=>{delete p.implementationDeniedExceptions;},
    p=>{p.implementationDeniedExceptions[6].paths=['**'];},p=>{p.implementationDeniedExceptions[1].exceptionAllowed.push('guest_agent_execution');},
    p=>{p.implementationDeniedExceptions.push(structuredClone(UI_EXCEPTIONS.find(e=>e.denied==='child_process_spawn')));},
    p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},p=>{const e=p.implementationDeniedExceptions;cgb(p);p.implementationDeniedExceptions=e;}])
    rejects(t,d=>update(d,'prep-policy.json',fromRi(fn)),'preparation_scope_changed');
});
test('the Core Generator code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own exceptions only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_CG_POLICY)).digest('hex'),FROZEN_CG_POLICY_SHA256);
  const f=frozenCg();
  assert.equal(f.phase,'core-generator-code-only');assert.equal(f.implementationAuthorizationScope,'CORE_GENERATOR_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,CG_BASIS);assert.deepEqual(f.implementationAllowed,CG_ALLOWED);assert.deepEqual(f.implementationDenied,CG_DENIED);
  assert.deepEqual(f.implementationDeniedExceptions,CG_EXCEPTIONS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:RI_EXCEPTIONS()}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the Core Generator code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',cgb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_CG_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of RI_ALLOWED.filter(x=>!CG_ALLOWED.includes(x)))assert.equal(matchesAny(asCg(p=>{p.implementationAllowed.push(item);})),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromCg(p=>{p.implementationAuthorizationScope='CORE_RUNNER_INTEGRATION_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCg(p=>{p.implementationDeniedExceptions=RI_EXCEPTIONS();})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromCg(p=>{p.implementationDeniedExceptions.push(...RI_EXCEPTIONS());})),'preparation_scope_changed');
  for(const from of [fromCg,fromUi])
    rejects(t,d=>update(d,'prep-policy.json',from(p=>{p.implementationAllowed=[...RI_ALLOWED];p.implementationDenied=[...CG_DENIED,...RI_ADDED_DENIED];p.implementationDeniedExceptions=RI_EXCEPTIONS();})),'preparation_scope_changed');
});

// Current state: CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM (Stage 2B). 16 Allowed, 104 + 10 Denied, 24 phase-bound exceptions,
// one per execution-related denied item, in denied-list order. Controlled isolation validation of one VM with a
// deterministic synthetic workload, run by a human; Candidate / reference execution and CANDIDATE_RUN keep no exception.
const RV_ALLOWED=['authorization_policy_migration','previous_policy_freezing','runtime_validation_entry_code','runtime_validation_workload_authoring','runtime_validation_gate_wiring','guest_agent_runtime_validation_enablement','trusted_public_key_registration','host_clock_adapter_binding','private_data_root_configuration','runtime_validation_unit_tests','test_tempdir_ledger_io','human_terminal_runtime_validation_one_vm','sanitized_runtime_validation_evidence','runtime_validation_documentation','next_human_gate_proposal_documentation','kiro_development_evidence'];
const RV_ADDED_DENIED=['candidate_or_reference_execution_in_runtime_validation','runtime_validation_more_than_one_vm','kiro_initiated_execution','guest_image_or_tool_installation','guest_network_enablement','raw_private_output_in_repository','runtime_validation_authorization_reuse','candidate_run_operation_enablement','stage2b_limit_change','clock_high_water_override'];
const RV_BASIS={stage2bAuditClosureCommit:'6189dfdc22d1ec61edc036237e7050df61ba9a8b',authorizedBy:'human',date:'2026-11-10',approvalRecord:'HD-0001'};
// Built from parts so that the approval substitution never turns it into the recorded value.
const PENDING_BY=['PENDING','HUMAN','APPROVAL','BY'].join('_');
// r4 audit item 2: the behavior refusal tests (Candidate run, B2 Smoke, single-use grant) are pinned while Stage 2B is live.
const RV_REFUSAL_BOUNDARY_TEST=['packages/runner-controller/test/stage2b-refusal-boundary.test.ts','0bb18d1aef90a59de20dcba1385dba945584a4d33f1629e66d5c0df5597a7a88'];
// STAGE2B-R5-DESIGN-20261110-01 + r6 audit P0-1 / P0-2: the mandatory entry admission (readiness GO over verifier-issued
// preflight evidence only, private root, single grant claim, no post-execution acceptance before execution) is pinned too.
const RV_ENTRY_ADMISSION_TEST=['packages/runner-controller/test/stage2b-entry-admission.test.ts','7183ddaff9cf27b96b3cc38ec73b1fa8e79f2ee7b15c3916e2254a3257a6a1c3'];
const RV_PROPOSED_POLICY=path.join(ROOT,'docs/design/core/stage2/proposed-prep-policy.stage2b.r9.json');
const RV_RUN_DENIED=['child_process_spawn','lima_invocation','real_lima_transport_execution','vm_lifecycle_execution','guest_execution','node_runtime_execution','b2_p2_and_later_execution_features','os_process_binding_execution','actual_process_signal_delivery','production_vm_config_write','production_ownership_journal_write','actual_signal_zero_probe','guest_agent_execution','isolated_runtime_validation_execution'];
const RV_GATE_DENIED=['real_execution_gate_enablement','approved_os_adapter_registration','production_capability_enablement','real_os_binding_execution_enablement','runner_integration_execution_constant_change'];
const RV_NO_EXCEPTION=['generated_candidate_execution','generated_candidate_import_or_evaluation','reference_fixture_execution','real_candidate_execution','in_process_candidate_or_target_execution','production_target_execution','real_user_project_execution','full_runner_execution_engine','network_access','node_runtime_download','one_vm_smoke_execution','candidate_run_authorization_enablement','registry_dependency_materialization','dependency_materialization_pipeline','reference_snapshot_in_candidate_vm','expected_observation_substitution','measured_pass','measured_verification_enablement','measured_evidence_generation_or_change','measured_runrecord_emission','measured_evidence_issuance','synthetic_evidence_promotion_to_measured','real_os_verified_evidence_generation','real_os_verified_evidence_issuance','cli_runner_recorded_minting','trust_anchor_or_signing_key_generation','os_lifecycle_harness_execution_enablement','ci_real_os_job_execution','candidate_generator','task_a_verifier_or_contract_change','sharing','git_push','pr_merge','dependency_addition','package_lock_change','apps_studio_change','ci_workflow_change','aws','full_probe_execution','b2_entry_probe_execution','packaging_or_distribution','installer_publication_or_release_upload','auto_update','telemetry_or_crash_report_upload','repository_settings_change','protected_or_ignored_path_access','ui'];
const livePolicy=()=>JSON.parse(fs.readFileSync(path.join(ROOT,'prep-policy.json'),'utf8'));
const asRv=fn=>{const p=livePolicy();fn(p);return p;};

test('Runner Runtime Validation: 104 earlier denied items kept in order, 10 appended; 16 allowed; 24 exceptions in denied-list order; no Candidate or reference execution',()=>{
  const p=livePolicy();
  if(p.phase!=='core-runner-runtime-validation-one-vm')return; // only while this scope is live
  const RV_DENIED=[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED];
  assert.equal(RV_DENIED.length,114);assert.equal(new Set(RV_DENIED).size,114);assert.deepEqual(p.implementationDenied,RV_DENIED);
  assert.deepEqual(p.implementationAllowed,RV_ALLOWED);for(const a of RV_ALLOWED)assert.ok(!RV_DENIED.includes(a),a);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),RV_DENIED.filter(d=>[...RV_RUN_DENIED,...RV_GATE_DENIED,'runner_agent','production_private_ledger_write','trusted_wall_clock_enablement','trusted_human_key_enablement','runner_controller_integration'].includes(d)));
  for(const e of ex){
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths'],e.denied);
    for(const a of e.exceptionAllowed)assert.ok(RV_ALLOWED.includes(a),a);
    for(const q of e.paths)assert.ok(['packages/runner-controller/**','packages/runner-controller/guest-agent/**','packages/runner-controller/src/human-authorization.ts','packages/runner-controller/src/runtime-validation-authorization.ts','packages/runner-controller/src/host-clock.ts','packages/runner-controller/src/host-clock-source.ts','packages/runner-controller/test/boundary.test.ts','packages/runner-controller/src/private-ledger-store.ts','packages/runner-controller/src/run-registry.ts','packages/runner-controller/src/ownership-journal.ts'].includes(q),`${e.denied}: ${q}`);
  }
  for(const d of RV_RUN_DENIED)assert.deepEqual(ex.find(e=>e.denied===d).exceptionAllowed,['human_terminal_runtime_validation_one_vm'],d);
  for(const d of RV_GATE_DENIED)assert.deepEqual(ex.find(e=>e.denied===d).exceptionAllowed,['runtime_validation_gate_wiring'],d);
  for(const e of ex.filter(e=>e.exceptionAllowed.includes('human_terminal_runtime_validation_one_vm')))assert.match(e.exceptionScope,/RUNTIME_VALIDATION_1VM.*human in a macOS Terminal.*STAGE_2B_APPROVED_LIMITS, CPU included.*evaluateReadiness returned GO.*\/private\/tmp\/prv2b\[-id\]\. Never a generated Candidate, never the reference application, never more than one VM, never network inside the unit, never by Kiro\./,e.denied);
  assert.deepEqual(ex.find(e=>e.denied==='trusted_human_key_enablement').paths,['packages/runner-controller/src/runtime-validation-authorization.ts']);
  assert.match(ex.find(e=>e.denied==='trusted_human_key_enablement').exceptionScope,/TRUSTED_OPERATION_KEYS with operations exactly \[RUNTIME_VALIDATION_1VM\]\. TRUSTED_HUMAN_AUTHORIZATION_KEYS \(B2_SMOKE_1VM\) stays empty\./);
  assert.match(ex.find(e=>e.denied==='trusted_wall_clock_enablement').exceptionScope,/local host \/ operator trust assumption \(HP-03-a\)\. It is never claimed as an independent trusted-time attestation\. The 1000 ms uncertainty bound/);
  assert.deepEqual(ex.find(e=>e.denied==='runner_agent').paths,['packages/runner-controller/guest-agent/**']);
  // The private data root exception is limited to the three store modules (no wider write path), append-only.
  assert.deepEqual(ex.find(e=>e.denied==='production_private_ledger_write').paths,['packages/runner-controller/src/private-ledger-store.ts','packages/runner-controller/src/run-registry.ts','packages/runner-controller/src/ownership-journal.ts']);
  assert.match(ex.find(e=>e.denied==='production_private_ledger_write').exceptionScope,/explicit one-time CLOCK_INITIALIZED, forward-only clock records.*append-only, never deleted or rewritten by the Runner\./);
  // Allowed items outside every exception: migration, documentation, sanitized evidence and development evidence only.
  const exItems=new Set(ex.flatMap(e=>e.exceptionAllowed));
  assert.deepEqual(RV_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','sanitized_runtime_validation_evidence','runtime_validation_documentation','next_human_gate_proposal_documentation','kiro_development_evidence']);
  // Candidate / reference execution, CANDIDATE_RUN, network, downloads, measured, sharing and the contract get no exception.
  for(const name of [...RV_NO_EXCEPTION,...RV_ADDED_DENIED])assert.ok(RV_DENIED.includes(name)&&!ex.some(e=>e.denied===name),name);
  for(const item of RV_ALLOWED)assert.ok(!/candidate_execution|candidate_run|reference_fixture|network|download|measured|shar|publish|packag|push|merge|studio|issuance/.test(item),item);
});
test('Runner Runtime Validation: the Candidate run stays refused in code; scripts, lockfile and workflows unchanged',()=>{
  if(livePolicy().phase!=='core-runner-runtime-validation-one-vm')return; // only while this scope is live
  const orchestrator=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-orchestrator.ts'),'utf8');
  assert.ok(orchestrator.includes("rules.push('candidate_run_executor_not_implemented');"));
  // The live basis is a recorded Human approval, never a placeholder.
  const basis=livePolicy().implementationAuthorizationBasis;
  assert.equal(basis.authorizedBy,'human');assert.match(basis.date,/^\d{4}-\d{2}-\d{2}$/);assert.match(basis.approvalRecord,/^HD-[A-Z0-9-]{4,64}$/);
  // The refusal boundary tests are unchanged and listed in the package test run.
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  // H-02: the approved Stage 2B limits stay exactly as reviewed (stage2b_limit_change is denied without exception).
  const rv=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-authorization.ts'),'utf8');
  assert.ok(rv.includes("  trialWallMs: 5000, graceMs: 1000, memoryMiB: 512, diskMiB: 64, pids: 128, stdoutBytes: 65536, stderrBytes: 65536, cpuPercent: 100,\n  maxVms: 1, maxTrials: 1, runBudgetMs: 900000,\n"));
  const executor=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-executor.ts'),'utf8');
  assert.ok(executor.includes("const v = verifyCandidateAuthorization(authorization, 'CANDIDATE_RUN');")&&executor.includes("return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
});
test('Runner Runtime Validation: the live policy equals the reviewed proposal artifact byte for byte',()=>{
  if(livePolicy().phase!=='core-runner-runtime-validation-one-vm'||!fs.existsSync(RV_PROPOSED_POLICY))return;
  assert.deepEqual(fs.readFileSync(path.join(ROOT,'prep-policy.json')),fs.readFileSync(RV_PROPOSED_POLICY));
});
test('Runner Runtime Validation authorization is accepted only as an exact match: no Candidate / reference execution, no widening, no carry-over',t=>{
  if(livePolicy().phase!=='core-runner-runtime-validation-one-vm')return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);
  for(const item of ['generated_candidate_execution','reference_fixture_execution','real_candidate_execution','network_access','node_runtime_download','one_vm_smoke_execution','candidate_run_authorization_enablement','measured_evidence_issuance','sharing','git_push','runner_integration_documentation','guest_runner_agent_source'])
    assert.equal(matchesAny(asRv(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of [...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED])assert.equal(matchesAny(asRv(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of RV_ALLOWED)assert.equal(matchesAny(asRv(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asRv(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions=RI_EXCEPTIONS();})),false);
  assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions.push(...RI_EXCEPTIONS());})),false);
  for(const name of RV_NO_EXCEPTION)
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['human_terminal_runtime_validation_one_vm'],exceptionScope:'x',paths:['packages/runner-controller/**']});})),false,name);
  for(let i=0;i<24;i++){
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,i);
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[i]));})),false,i);
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions[i].denied='generated_candidate_execution';})),false,i);
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('real_candidate_execution');})),false,i);
    assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,i);
    if(livePolicy().implementationDeniedExceptions[i].exceptionAllowed.includes('human_terminal_runtime_validation_one_vm'))
      assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace('never more than one VM','up to 24 VMs');})),false,i);
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**','packages/candidate-generator/**'],['tools/**']])
      assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,i);
  }
  assert.equal(matchesAny(asRv(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const scope of ['CORE_RUNNER_INTEGRATION_CODE_ONLY','CORE_CANDIDATE_EXECUTION_ONE_VM','CORE_RUNNER_RUNTIME_VALIDATION'])
    assert.equal(matchesAny(asRv(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['core-runner-integration-code-only','core-candidate-execution-one-vm','core-runner-runtime-validation'])
    assert.equal(matchesAny(asRv(p=>{p.phase=phase;})),false,phase);
  for(const basis of [RI_BASIS,{...RV_BASIS,authorizedBy:'kiro'},{...RV_BASIS,date:'1999-01-01'},{...RV_BASIS,stage2bAuditClosureCommit:'951ea9b000000000000000000000000000000000'},{...RV_BASIS,stage2bAuditClosureCommit:'9672e99abcd36d34418314721a74089a95d7a87f'},{stage2bClockRegistryCommit:'6279301e4443e2d0cf782737166a8dd468d7eb9a',authorizedBy:'human',date:'2026-11-09'},{...RV_BASIS,authorizedBy:PENDING_BY},{stage2bFinalGateCommit:'d2f823df1e765c25f70191126fce46eb9a5a5d6f',authorizedBy:'human',date:'2026-11-09'},{stage2bReadinessCommit:'9358f8eb0369a54bd9eac8c4e15044ce25f3d0f2',authorizedBy:'human',date:'2026-11-09'},{stage2aFinalClosureCommit:'96839cd64cffbb6a19fcdbdf0ab09e812e8a3bc8',authorizedBy:'human',date:'2026-11-09'},{...RV_BASIS,...RI_BASIS}])
    assert.equal(matchesAny(asRv(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asRv(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asRv(p=>{p.implementationAllowed=[...new Set([...RV_ALLOWED,...RI_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('real_candidate_execution');},p=>{p.implementationAllowed.push('generated_candidate_execution');},
    p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='reference_fixture_execution');},p=>{delete p.implementationDeniedExceptions;},
    p=>{p.implementationDeniedExceptions[1].paths=['**'];},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'network_access',deniedScope:'x',exceptionAllowed:['human_terminal_runtime_validation_one_vm'],exceptionScope:'x',paths:['packages/runner-controller/**']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});
test('the Runner Integration code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own exceptions only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_RI_POLICY)).digest('hex'),FROZEN_RI_POLICY_SHA256);
  const f=frozenRi();
  assert.equal(f.phase,'core-runner-integration-code-only');assert.equal(f.implementationAuthorizationScope,'CORE_RUNNER_INTEGRATION_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,RI_BASIS);assert.deepEqual(f.implementationAllowed,RI_ALLOWED);assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED]);
  assert.equal(f.implementationDeniedExceptions.length,7);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the Runner Integration code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',rib),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_RI_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of RV_ALLOWED.filter(x=>!RI_ALLOWED.includes(x)))assert.equal(matchesAny(asRi(p=>{p.implementationAllowed.push(item);})),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromRi(p=>{p.implementationAuthorizationScope='CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRi(p=>{p.implementationDeniedExceptions.push(...structuredClone(livePolicy().implementationDeniedExceptions));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRi(p=>{p.implementationAllowed=[...new Set([...RI_ALLOWED,...RV_ALLOWED])];})),'preparation_scope_changed');
});

// Current state: MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY (HD-0023, decided by the human on 2026-11-17 at audited baseline
// ea0cce6). 11 Allowed, the 114 Runtime Validation denied items unchanged and in order, 5 path-bound code exceptions in
// denied-list order. MVP product code, synthetic tests and static checks only; every execution keeps no exception.
// HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY, 2026-11-17, baseline fd29605) extends it in place: phase, scope, basis and the
// 114 denied items are unchanged; offline_public_case_code is added (12 Allowed) and bound only to the candidate_generator
// and runner_controller_integration exceptions; the runner paths gain candidate-dependency-tree.ts and its unit test.
const MVP_ALLOWED=['authorization_policy_migration','previous_policy_freezing','mvp_case_intake_code','mvp_four_cell_plan_code','mvp_engine_code','mvp_cli_code','mvp_studio_code','offline_public_case_code','real_oss_offline_case_code','mvp_unit_tests','mvp_test_tempdir_io','mvp_documentation','kiro_development_evidence'];
// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY, 2026-11-17, baseline fbedae6): real_oss_offline_case_code (13 Allowed), bound
// only to the same two exceptions, its scope text appended after the HD-0024 text; nothing else changes.
const MVP_REAL_OSS_SCOPE=" HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): also the dependency-pure-function/v1 relation, Case Package v3 with an authored harness and classified attachments, over caller-supplied real public source bytes with declared, not verified, provenance. No network, no fetch, no registry dependency materialization, no execution.";
const MVP_OFFLINE_PUBLIC_SCOPE=' HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY): also offline public-source case data handling of caller-supplied bytes with declared, not verified, provenance. No network, no fetch, no registry dependency materialization, no execution.';
const MVP_BASIS={mvpAuditedBaselineCommit:'ea0cce638e05edf24be01420ac33005e595a649b',authorizedBy:'human',date:'2026-11-17',approvalRecord:'HD-0023'};
const MVP_CASE_INTAKE_PATHS=['packages/runner-controller/src/case-intake.ts','packages/runner-controller/src/four-cell-plan.ts','packages/runner-controller/src/candidate-dependency-tree.ts','packages/runner-controller/test/case-intake.test.ts','packages/runner-controller/test/four-cell-plan.test.ts','packages/runner-controller/test/candidate-dependency-tree.test.ts','packages/runner-controller/test/fixtures/case-intake/**'];
const MVP_EXPECTED_EXCEPTIONS=[
  ['candidate_generator',['mvp_engine_code','offline_public_case_code','real_oss_offline_case_code','mvp_unit_tests'],['packages/candidate-generator/**']],
  ['automatic_phantom_generation',['mvp_engine_code'],['packages/candidate-generator/**']],
  ['ui',['mvp_studio_code'],['apps/studio/src/**','apps/studio/test/**']],
  ['runner_controller_integration',['mvp_case_intake_code','mvp_four_cell_plan_code','offline_public_case_code','real_oss_offline_case_code','mvp_unit_tests'],MVP_CASE_INTAKE_PATHS],
  ['apps_studio_change',['mvp_studio_code'],['apps/studio/src/**','apps/studio/test/**']],
];
// Retired by the MVP migration (HD-0023): frozen byte for byte (the reviewed HEAD ea0cce6 policy).
const FROZEN_RV_POLICY=path.join(ROOT,'tools/prep/fixtures/core-runner-runtime-validation-one-vm-prep-policy.json');
const FROZEN_RV_POLICY_SHA256='24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755';
const frozenRv=()=>JSON.parse(fs.readFileSync(FROZEN_RV_POLICY,'utf8'));
const rvb=p=>{const f=frozenRv();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromRv=fn=>p=>{rvb(p);fn(p);};
const asFrozenRv=fn=>asPolicy(fromRv(fn));
const FROZEN_MVP_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-node-local-four-cell-code-only-prep-policy.json');
const FROZEN_MVP_POLICY_SHA256='9cdb445ae484cc97c6a1ee302c4065ece5a550100761f5c190854ce42b7c35e0';
const frozenMvp=()=>JSON.parse(fs.readFileSync(FROZEN_MVP_POLICY,'utf8'));
const mvpb=p=>{const f=frozenMvp();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromMvp=fn=>p=>{mvpb(p);fn(p);};
const asMvp=fn=>{const p=frozenMvp();fn(p);return p;};
// Denied items that must keep no exception under the MVP scope: execution, gates and flags, measured, network, sharing,
// downloads, the Task A contract, dependencies, CI, packaging and protected paths.
const MVP_NO_EXCEPTION=[...new Set([...RV_RUN_DENIED,...RV_GATE_DENIED,...RV_NO_EXCEPTION.filter(x=>!['candidate_generator','apps_studio_change','ui'].includes(x)),...RV_ADDED_DENIED,
  'runner_agent','production_private_ledger_write','trusted_wall_clock_enablement','trusted_human_key_enablement','generator_model_or_api_connectivity','package_json_non_script_change','root_npm_script_set_change','root_npm_script_change_beyond_synthetic_cli_inclusion','raw_private_output_in_repository','task_a_verifier_or_contract_change'])];
// HD-0027: the MVP authorization is retired. These checks now run on its frozen fixture (never on the live policy):
// the frozen record keeps exactly its own content and is never accepted as a live authorization.

test('MVP (retired, frozen record): the 114 denied items are kept unchanged and in order; 13 allowed; exactly 5 path-bound exceptions; no execution exception',()=>{
  const p=frozenMvp();
  assert.deepEqual(p.implementationDenied,frozenRv().implementationDenied);assert.equal(p.implementationDenied.length,114);
  assert.deepEqual(p.implementationAllowed,MVP_ALLOWED);for(const a of MVP_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),MVP_EXPECTED_EXCEPTIONS.map(e=>e[0]));
  assert.deepEqual(ex.map(e=>e.denied),p.implementationDenied.filter(d=>ex.some(e=>e.denied===d)),'denied-list order');
  for(const [i,[d,allowed,paths]] of MVP_EXPECTED_EXCEPTIONS.entries()){
    const e=ex[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths'],d);
    assert.equal(e.denied,d);assert.equal(e.deniedScope,`The denied item ${d} outside this exception.`);
    assert.deepEqual(e.exceptionAllowed,allowed,d);assert.deepEqual(e.paths,paths,d);
    for(const a of e.exceptionAllowed)assert.ok(MVP_ALLOWED.includes(a),a);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed/i.test(e.exceptionScope),d);
  }
  assert.match(ex[3].exceptionScope,/existing static boundary test rules are unchanged; every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\./);
  for(const i of [0,1])assert.match(ex[i].exceptionScope,/No model, no external API, no execution of a Candidate or of the reference\./);
  for(const i of [2,4])assert.match(ex[i].exceptionScope,/Nothing that has not run is shown as a success\. No dependency addition, no Electron launch or packaging by Kiro\./);
  // HD-0024: the offline public-source text is appended only to the two exceptions that carry offline_public_case_code.
  for(const [i,e] of ex.entries())assert.equal(e.exceptionScope.includes(MVP_OFFLINE_PUBLIC_SCOPE),[0,3].includes(i),e.denied);
  // HD-0025: its text follows the HD-0024 text on the same two exceptions only, and it carries real_oss_offline_case_code.
  for(const [i,e] of ex.entries())assert.equal(e.exceptionScope.endsWith(MVP_OFFLINE_PUBLIC_SCOPE+MVP_REAL_OSS_SCOPE),[0,3].includes(i),e.denied);
  for(const [i,e] of ex.entries())assert.equal(e.exceptionAllowed.includes('real_oss_offline_case_code'),[0,3].includes(i),e.denied);
  for(const [i,e] of ex.entries())assert.equal(e.exceptionAllowed.includes('offline_public_case_code'),[0,3].includes(i),e.denied);
  const exItems=new Set(ex.flatMap(e=>e.exceptionAllowed));
  assert.deepEqual(MVP_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','mvp_cli_code','mvp_test_tempdir_io','mvp_documentation','kiro_development_evidence']);
  for(const name of MVP_NO_EXCEPTION)assert.ok(p.implementationDenied.includes(name)&&!ex.some(e=>e.denied===name),name);
  for(const item of MVP_ALLOWED)assert.ok(!/execution|_run|spawn|lima|vm_|guest|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|gate/.test(item),item);
});
test('MVP (retired, frozen record) and the live tree: execution gates, flags, refusal tests, Stage 2B limits, readiness constant, scripts, lockfile and workflow stay unchanged',()=>{
  const basis=frozenMvp().implementationAuthorizationBasis;
  assert.deepEqual(basis,MVP_BASIS);assert.equal(basis.authorizedBy,'human');
  for(const [f,line] of RI_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,f),'utf8').includes(line),`${f}: ${line}`);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-authorization.ts'),'utf8').includes('export const CANDIDATE_OPERATIONS_ENABLED = false as const;'));
  const orchestrator=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-orchestrator.ts'),'utf8');
  assert.ok(orchestrator.includes("rules.push('candidate_run_executor_not_implemented');"));
  const executor=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-executor.ts'),'utf8');
  assert.ok(executor.includes("const v = verifyCandidateAuthorization(authorization, 'CANDIDATE_RUN');")&&executor.includes("return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });"));
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  const rv=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-authorization.ts'),'utf8');
  assert.ok(rv.includes("  trialWallMs: 5000, graceMs: 1000, memoryMiB: 512, diskMiB: 64, pids: 128, stdoutBytes: 65536, stderrBytes: 65536, cpuPercent: 100,\n  maxVms: 1, maxTrials: 1, runBudgetMs: 900000,\n"));
  // The Stage 2B readiness stays bound to the retired Runtime Validation policy content, so it cannot become GO here.
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
});
test('MVP (retired, frozen record) is recognised only as an exact retired copy: no execution, no widening, no Runtime Validation carry-over',t=>{
  assert.equal(authorizationMatchesPolicy(frozenMvp()),false);assert.equal(retiredAuthorizationMatches(frozenMvp()),true);
  for(const item of ['real_candidate_execution','generated_candidate_execution','reference_fixture_execution','lima_invocation','vm_lifecycle_execution','guest_execution','network_access','measured_pass','sharing','git_push','aws','human_terminal_runtime_validation_one_vm','runtime_validation_gate_wiring','trusted_public_key_registration','host_clock_adapter_binding'])
    assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenRv().implementationDenied)assert.equal(matchesAny(asMvp(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of MVP_ALLOWED)assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asMvp(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asMvp(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions=frozenRv().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.push(...frozenRv().implementationDeniedExceptions);})),false);
  for(const name of MVP_NO_EXCEPTION)
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['mvp_engine_code'],exceptionScope:'x',paths:['packages/candidate-generator/**']});})),false,name);
  for(let i=0;i<5;i++){
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,i);
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.push(structuredClone(p.implementationDeniedExceptions[i]));})),false,i);
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].denied='real_candidate_execution';})),false,i);
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('human_terminal_runtime_validation_one_vm');})),false,i);
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,i);
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['apps/studio/**'],['tools/**'],['packages/verifier-core/**']])
      assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,i);
  }
  assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const scope of ['MVP_NODE_LOCAL_FOUR_CELL','MVP_NODE_LOCAL_FOUR_CELL_EXECUTION','CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM'])
    assert.equal(matchesAny(asMvp(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['mvp-node-local-four-cell','mvp-node-local-four-cell-execution','core-runner-runtime-validation-one-vm'])
    assert.equal(matchesAny(asMvp(p=>{p.phase=phase;})),false,phase);
  for(const basis of [RV_BASIS,{...MVP_BASIS,authorizedBy:'kiro'},{...MVP_BASIS,date:'2026-11-12'},{...MVP_BASIS,approvalRecord:'HD-0019'},{...MVP_BASIS,mvpAuditedBaselineCommit:'533fa00e48faa2a6e9b4d9a5d36d0c2c7edcd54d'},{...MVP_BASIS,authorizedBy:PENDING_BY},{...RV_BASIS,...MVP_BASIS}])
    assert.equal(matchesAny(asMvp(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asMvp(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed=[...new Set([...MVP_ALLOWED,...RV_ALLOWED])];})),false);
  // Representative cases through the full file-based check.
  for(const fn of [p=>{p.implementationAllowed.push('real_candidate_execution');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='lima_invocation');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[3].paths=['packages/runner-controller/**'];},
    p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'network_access',deniedScope:'x',exceptionAllowed:['mvp_engine_code'],exceptionScope:'x',paths:['packages/candidate-generator/**']});}])
    rejects(t,d=>update(d,'prep-policy.json',fromMvp(fn)),'preparation_scope_changed');
});
test('HD-0024 (frozen MVP record): offline public case support adds no execution, network, fetch or registry materialization permission',t=>{
  const p=frozenMvp();
  assert.equal(p.phase,'mvp-node-local-four-cell-code-only');assert.equal(p.implementationAuthorizationScope,'MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY');
  assert.deepEqual(p.implementationAuthorizationBasis,MVP_BASIS);
  for(const d of ['registry_dependency_materialization','network_access','real_candidate_execution','reference_fixture_execution','vm_lifecycle_execution','guest_execution','measured_pass'])
    assert.ok(p.implementationDenied.includes(d)&&!p.implementationDeniedExceptions.some(e=>e.denied===d),d);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0024.md')));
  const rc=p.implementationDeniedExceptions.find(e=>e.denied==='runner_controller_integration');
  assert.deepEqual(rc.paths,MVP_CASE_INTAKE_PATHS);
  for(const f of rc.paths)assert.ok(!/candidate-(run|executor|invocation|runtime)|runtime-validation|guest|lima|vm|\*\*$/.test(f)||f==='packages/runner-controller/test/fixtures/case-intake/**',f);
  // Removing the added item, unbinding it, or widening it to another exception or path is never accepted.
  assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!=='offline_public_case_code');})),false);
  for(const i of [0,3])assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionAllowed=p.implementationDeniedExceptions[i].exceptionAllowed.filter(x=>x!=='offline_public_case_code');})),false,i);
  for(const i of [1,2,4])assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('offline_public_case_code');})),false,i);
  for(const extra of ['packages/runner-controller/src/candidate-invocation.ts','packages/runner-controller/src/candidate-executor.ts','packages/runner-controller/test/candidate-integration.test.ts'])
    assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[3].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.push({denied:'registry_dependency_materialization',deniedScope:'x',exceptionAllowed:['offline_public_case_code'],exceptionScope:'x',paths:['packages/runner-controller/src/candidate-dependency-tree.ts']});})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationAuthorizationScope='OFFLINE_PUBLIC_CASE_CODE_ONLY';})),false);
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.implementationDeniedExceptions[3].exceptionScope=p.implementationDeniedExceptions[3].exceptionScope.replace(MVP_OFFLINE_PUBLIC_SCOPE,'');})),'preparation_scope_changed');
});
test('HD-0025 (frozen MVP record): the real OSS offline case adds no execution, network, fetch or registry materialization permission and is distinct from HD-0024',t=>{
  const p=frozenMvp();
  assert.equal(p.phase,'mvp-node-local-four-cell-code-only');assert.equal(p.implementationAuthorizationScope,'MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY');
  assert.deepEqual(p.implementationAuthorizationBasis,MVP_BASIS);assert.equal(p.implementationDenied.length,114);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0025.md')));
  for(const d of ['registry_dependency_materialization','network_access','real_candidate_execution','reference_fixture_execution','vm_lifecycle_execution','guest_execution','measured_pass'])
    assert.ok(p.implementationDenied.includes(d)&&!p.implementationDeniedExceptions.some(e=>e.denied===d),d);
  // Removing the item, unbinding it, binding it elsewhere, merging it into the HD-0024 item or dropping its text is refused.
  assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!=='real_oss_offline_case_code');})),false);
  for(const i of [0,3])assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionAllowed=p.implementationDeniedExceptions[i].exceptionAllowed.filter(x=>x!=='real_oss_offline_case_code');})),false,i);
  for(const i of [1,2,4])assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('real_oss_offline_case_code');})),false,i);
  for(const i of [0,3])assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace(MVP_REAL_OSS_SCOPE,'');})),false,i);
  assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!=='offline_public_case_code');})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationAuthorizationScope='REAL_OSS_OFFLINE_CASE_CODE_ONLY';})),false);
  assert.equal(matchesAny(asMvp(p=>{p.implementationDeniedExceptions.push({denied:'network_access',deniedScope:'x',exceptionAllowed:['real_oss_offline_case_code'],exceptionScope:'x',paths:['packages/candidate-generator/**']});})),false);
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.implementationDeniedExceptions[0].exceptionAllowed=p.implementationDeniedExceptions[0].exceptionAllowed.filter(x=>x!=='real_oss_offline_case_code');})),'preparation_scope_changed');
});
test('the Runner Runtime Validation one-VM authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own exceptions only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_RV_POLICY)).digest('hex'),FROZEN_RV_POLICY_SHA256);
  const f=frozenRv();
  assert.equal(f.phase,'core-runner-runtime-validation-one-vm');assert.equal(f.implementationAuthorizationScope,'CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM');
  assert.deepEqual(f.implementationAuthorizationBasis,RV_BASIS);assert.deepEqual(f.implementationAllowed,RV_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED]);
  assert.equal(f.implementationDeniedExceptions.length,24);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the Runner Runtime Validation one-VM authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',rvb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_RV_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of MVP_ALLOWED.filter(x=>!RV_ALLOWED.includes(x)))assert.equal(matchesAny(asFrozenRv(p=>{p.implementationAllowed.push(item);})),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromRv(p=>{p.implementationAuthorizationScope='MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRv(p=>{p.phase='mvp-node-local-four-cell-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRv(p=>{p.implementationDeniedExceptions.push(...structuredClone(livePolicy().implementationDeniedExceptions));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRv(p=>{p.implementationAllowed=[...new Set([...RV_ALLOWED,...MVP_ALLOWED])];})),'preparation_scope_changed');
});

// Current state: REFERENCE_PROBE_CORE_CODE_ONLY (HD-0027, decided by the human on 2026-11-18 at approved baseline
// ee7df15). 9 Allowed; the 114 earlier denied items unchanged and in order, 5 appended; exactly one path-bound code
// exception (runner_controller_integration) for the three pure Reference Probe modules and their tests. None of the five
// MVP exceptions is carried over. Every execution, flag, gate, permit, the Controller and the Guest Agent keep no exception.
const RP_ALLOWED=['authorization_policy_migration','previous_policy_freezing','reference_probe_plan_code','reference_probe_integrity_binding_code','reference_probe_authorization_schema_code','reference_probe_unit_tests','reference_probe_static_boundary_tests','reference_probe_documentation','kiro_development_evidence'];
const RP_ADDED_DENIED=['reference_probe_execution','reference_probe_operation_enablement','reference_probe_gate_or_permit_wiring','guest_reference_request_acceptance','controller_trial_slot_source_change'];
const RP_BASIS={referenceProbeBaselineCommit:'ee7df153b08e7d8541f3c6ef693ec3211602948e',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0027'};
const RP_PATHS=['packages/runner-controller/src/reference-probe-plan.ts','packages/runner-controller/src/reference-probe-binding.ts','packages/runner-controller/src/reference-probe-authorization.ts','packages/runner-controller/test/reference-probe-*.test.ts'];
const RP_EXCEPTION_ALLOWED=['reference_probe_plan_code','reference_probe_integrity_binding_code','reference_probe_authorization_schema_code','reference_probe_unit_tests','reference_probe_static_boundary_tests'];
// HD-0027-A1: the Phase 1 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_RP_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-core-code-only-prep-policy.json');
const FROZEN_RP_POLICY_SHA256='a8973beb8f6f13203f3b3e21dd90d928899da158d547ac70d557a4efc8d9faca';
const frozenRp=()=>JSON.parse(fs.readFileSync(FROZEN_RP_POLICY,'utf8'));
const rpb=p=>{const f=frozenRp();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromRp=fn=>p=>{rpb(p);fn(p);};
const asRp=fn=>{const p=frozenRp();fn(p);return p;};
// The guest Agent, Candidate operation and smoke constants that keep every Reference / Candidate / VM execution refused.
const RP_EXECUTION_CONSTANTS=[...RI_EXECUTION_CONSTANTS,
  ['packages/runner-controller/guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;'],
  ['packages/runner-controller/guest-agent/main.ts','export const CANDIDATE_REQUESTS_ACCEPTED = false;'],
  ['packages/runner-controller/src/candidate-run-authorization.ts','export const CANDIDATE_OPERATIONS_ENABLED = false as const;'],
  ['packages/runner-controller/src/human-authorization.ts',"export const AUTHORIZED_OPERATION = 'B2_SMOKE_1VM' as const;"],
  ['packages/runner-controller/src/execution-gate.ts',"export const EXECUTION_OPERATION = 'B2_SMOKE_1VM' as const;"]];

test('Reference Probe core (HD-0027 Phase 1, retired, frozen record): the 114 earlier denied items kept in order and 5 appended; 9 allowed; exactly one path-bound exception; no MVP or execution exception',()=>{
  const p=frozenRp();
  assert.deepEqual(p.implementationDenied,[...frozenMvp().implementationDenied,...RP_ADDED_DENIED]);assert.equal(p.implementationDenied.length,119);
  assert.equal(new Set(p.implementationDenied).size,119);
  for(const d of RP_ADDED_DENIED)assert.ok(!frozenMvp().implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,RP_ALLOWED);for(const a of RP_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,RP_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,RP_EXCEPTION_ALLOWED);assert.deepEqual(e.paths,RP_PATHS);
  assert.match(e.exceptionScope,/^HD-0027 \(REFERENCE_PROBE_CORE_CODE_ONLY\): /);
  assert.match(e.exceptionScope,/cell R1, scenario ctl-plain, trial 1, ENVIRONMENT_PROBE_ONLY/);
  assert.match(e.exceptionScope,/No executor, no Guest Agent, Controller, Run Permit or Gate change, no transport, no export from the package entry, no trust anchor, no clock\. The production verifier is always REFUSED; every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed/i.test(e.exceptionScope));
  // No MVP exception is carried over (generator, Studio and the MVP case-intake paths are not opened by this scope).
  for(const m of frozenMvp().implementationDeniedExceptions)assert.ok(!ex.some(x=>JSON.stringify(x)===JSON.stringify(m)),m.denied);
  for(const d of ['candidate_generator','automatic_phantom_generation','ui','apps_studio_change'])assert.ok(!ex.some(x=>x.denied===d),d);
  for(const q of e.paths)assert.ok(/^packages\/runner-controller\/(src\/reference-probe-(plan|binding|authorization)\.ts|test\/reference-probe-\*\.test\.ts)$/.test(q),q);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(RP_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','reference_probe_documentation','kiro_development_evidence']);
  for(const name of [...MVP_NO_EXCEPTION,...RP_ADDED_DENIED,'candidate_generator','ui','apps_studio_change','automatic_phantom_generation'])assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of RP_ALLOWED)assert.ok(!/execution|_run|spawn|lima|vm_|guest|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|gate|permit|controller|executor/.test(item),item);
});
test('Reference Probe core (HD-0027 Phase 1 record) and the live tree: execution constants, refusal tests, Stage 2B limits, readiness constant, scripts, lockfile and workflow stay unchanged; the package entry exports no probe module',()=>{
  for(const [f,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,f),'utf8').includes(line),`${f}: ${line}`);
  const orchestrator=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-orchestrator.ts'),'utf8');
  assert.ok(orchestrator.includes("rules.push('candidate_run_executor_not_implemented');"));
  const executor=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-executor.ts'),'utf8');
  assert.ok(executor.includes("const v = verifyCandidateAuthorization(authorization, 'CANDIDATE_RUN');")&&executor.includes("return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });"));
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  const rv=fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-authorization.ts'),'utf8');
  assert.ok(rv.includes("  trialWallMs: 5000, graceMs: 1000, memoryMiB: 512, diskMiB: 64, pids: 128, stdoutBytes: 65536, stderrBytes: 65536, cpuPercent: 100,\n  maxVms: 1, maxTrials: 1, runBudgetMs: 900000,\n"));
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  assert.ok(!/reference-probe/.test(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/index.ts'),'utf8')),'index.ts exports no probe module');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0027.md')));
});
test('Reference Probe core (HD-0027 Phase 1, retired, frozen record) is recognised only as an exact retired copy: no execution, no widening, no MVP carry-over',t=>{
  assert.equal(authorizationMatchesPolicy(frozenRp()),false);assert.equal(retiredAuthorizationMatches(frozenRp()),true);
  for(const item of ['reference_probe_execution','reference_fixture_execution','real_candidate_execution','generated_candidate_execution','guest_agent_execution','guest_execution','lima_invocation','vm_lifecycle_execution','network_access','measured_pass','one_vm_smoke_execution','human_terminal_runtime_validation_one_vm','runtime_validation_gate_wiring','trusted_public_key_registration','mvp_engine_code','mvp_studio_code','mvp_case_intake_code','sharing','git_push'])
    assert.equal(matchesAny(asRp(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenRp().implementationDenied)assert.equal(matchesAny(asRp(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of RP_ALLOWED)assert.equal(matchesAny(asRp(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asRp(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asRp(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions=frozenMvp().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions.push(...frozenMvp().implementationDeniedExceptions);})),false);
  for(const name of [...MVP_NO_EXCEPTION,...RP_ADDED_DENIED])
    assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['reference_probe_plan_code'],exceptionScope:'x',paths:RP_PATHS});})),false,name);
  assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions[0].exceptionAllowed.push('reference_probe_execution');})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions[0].exceptionScope+=' And anything else.';})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions[0].denied='reference_fixture_execution';})),false);
  for(const extra of ['packages/runner-controller/src/candidate-executor.ts','packages/runner-controller/src/controller.ts','packages/runner-controller/src/run-permit.ts','packages/runner-controller/src/execution-gate.ts','packages/runner-controller/src/index.ts','packages/runner-controller/guest-agent/main.ts','packages/runner-controller/src/testing/reference-probe-for-tests.ts'])
    assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**'],['packages/runner-controller/test/**']])
    assert.equal(matchesAny(asRp(p=>{p.implementationDeniedExceptions[0].paths=paths;})),false,String(paths));
  for(const scope of ['REFERENCE_PROBE_CORE','REFERENCE_PROBE_EXECUTION','REFERENCE_PROBE_1TRIAL','MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY'])
    assert.equal(matchesAny(asRp(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-core','reference-probe-execution','mvp-node-local-four-cell-code-only'])
    assert.equal(matchesAny(asRp(p=>{p.phase=phase;})),false,phase);
  for(const basis of [MVP_BASIS,{...RP_BASIS,authorizedBy:'kiro'},{...RP_BASIS,date:'2026-11-17'},{...RP_BASIS,approvalRecord:'HD-0026-a'},{...RP_BASIS,referenceProbeBaselineCommit:'24560d7985edc8098d9ffa3ce62b15023860d76e'},{...RP_BASIS,authorizedBy:PENDING_BY},{...MVP_BASIS,...RP_BASIS}])
    assert.equal(matchesAny(asRp(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asRp(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asRp(p=>{p.implementationAllowed=[...new Set([...RP_ALLOWED,...MVP_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('reference_probe_execution');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='guest_reference_request_acceptance');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths=['packages/runner-controller/**'];},
    p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'reference_fixture_execution',deniedScope:'x',exceptionAllowed:['reference_probe_plan_code'],exceptionScope:'x',paths:RP_PATHS});}])
    rejects(t,d=>update(d,'prep-policy.json',fromRp(fn)),'preparation_scope_changed');
});
test('the MVP node-local four-cell code-only authorization is frozen with a fixed SHA-256 and recorded exactly as retired (with its own five exceptions only)',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_MVP_POLICY)).digest('hex'),FROZEN_MVP_POLICY_SHA256);
  const f=frozenMvp();
  assert.equal(f.phase,'mvp-node-local-four-cell-code-only');assert.equal(f.implementationAuthorizationScope,'MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,MVP_BASIS);assert.deepEqual(f.implementationAllowed,MVP_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED]);
  assert.equal(f.implementationDeniedExceptions.length,5);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the MVP node-local four-cell code-only authorization is rejected (exact copy, byte-identical fixture, widened or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',mvpb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_MVP_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  for(const item of RP_ALLOWED.filter(x=>!MVP_ALLOWED.includes(x)))assert.equal(matchesAny(asMvp(p=>{p.implementationAllowed.push(item);})),false,item);
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.implementationAuthorizationScope='REFERENCE_PROBE_CORE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.phase='reference-probe-core-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.implementationDeniedExceptions.push(...structuredClone(livePolicy().implementationDeniedExceptions));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromMvp(p=>{p.implementationAllowed=[...new Set([...MVP_ALLOWED,...RP_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with the MVP exceptions carried over, or with the MVP phase label, is never accepted either.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions=[...frozenMvp().implementationDeniedExceptions,...p.implementationDeniedExceptions];}),'preparation_scope_changed');
});

// Current state: REFERENCE_PROBE_CORE_CODE_ONLY with the HD-0027-A1 T1 boundary addendum (decided by the human on
// 2026-11-18 at Phase 1 commit b5240f0). The same scope and the same 119 denied items in order; one allowed item
// (reference_probe_t1_boundary_amendment) bound only to the single runner_controller_integration exception, whose paths
// gain exactly packages/runner-controller/test/four-cell-plan.test.ts. No execution exception.
const RP_A1_ALLOWED=[...RP_ALLOWED.slice(0,7),'reference_probe_t1_boundary_amendment',...RP_ALLOWED.slice(7)];
const RP_A1_BASIS={referenceProbeBaselineCommit:'b5240f01fc0a3afffa996e7b6d077832ccdaae80',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0027-A1',parentApprovalRecord:'HD-0027'};
const RP_A1_PATHS=[...RP_PATHS,'packages/runner-controller/test/four-cell-plan.test.ts'];
const RP_A1_SCOPE=' HD-0027-A1: also the limited T1 safety boundary change in packages/runner-controller/test/four-cell-plan.test.ts: reference-probe-plan.ts is the only module that may import case-intake.ts and four-cell-plan.ts, and only for the issued Case Intake check and the Four-Cell Plan Draft; every other module and the package entry stay refused, and the change is tested in both directions. No execution.';
// HD-0028: the HD-0027-A1 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_RP_A1_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-core-code-only-a1-prep-policy.json');
const FROZEN_RP_A1_POLICY_SHA256='06369aae5f22d7c46234d4c34135f0518773f965eec48a1e172494afca169b30';
const frozenRpA1=()=>JSON.parse(fs.readFileSync(FROZEN_RP_A1_POLICY,'utf8'));
const rpa1b=p=>{const f=frozenRpA1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromRpA1=fn=>p=>{rpa1b(p);fn(p);};
const asRpA1=fn=>{const p=frozenRpA1();fn(p);return p;};

test('HD-0027-A1 (retired, frozen record): the 119 denied items unchanged and in order; 10 allowed; the one exception gains exactly the T1 boundary test path and item; no execution exception',()=>{
  const p=frozenRpA1();const f=frozenRp();
  assert.equal(p.implementationAuthorizationScope,'REFERENCE_PROBE_CORE_CODE_ONLY');assert.equal(p.implementationAuthorizationScope,f.implementationAuthorizationScope);
  assert.deepEqual(p.implementationDenied,f.implementationDenied);assert.equal(p.implementationDenied.length,119);
  assert.deepEqual(p.implementationAllowed,RP_A1_ALLOWED);assert.equal(p.implementationAllowed.length,10);
  assert.deepEqual(p.implementationAllowed.filter(x=>!f.implementationAllowed.includes(x)),['reference_probe_t1_boundary_amendment']);
  assert.deepEqual(p.implementationAuthorizationBasis,RP_A1_BASIS);
  const ex=p.implementationDeniedExceptions;const fx=f.implementationDeniedExceptions;
  assert.equal(ex.length,1);assert.equal(fx.length,1);
  assert.equal(ex[0].denied,'runner_controller_integration');assert.equal(ex[0].deniedScope,fx[0].deniedScope);
  assert.deepEqual(ex[0].exceptionAllowed,[...RP_EXCEPTION_ALLOWED,'reference_probe_t1_boundary_amendment']);
  assert.deepEqual(ex[0].paths,RP_A1_PATHS);
  assert.equal(ex[0].exceptionScope,fx[0].exceptionScope+RP_A1_SCOPE);
  assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed/i.test(ex[0].exceptionScope));
  for(const name of [...MVP_NO_EXCEPTION,...RP_ADDED_DENIED,'candidate_generator','ui','apps_studio_change','automatic_phantom_generation'])assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of RP_A1_ALLOWED)assert.ok(!/execution|_run|spawn|lima|vm_|guest|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|gate|permit|controller|executor/.test(item),item);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0027-A1.md')));
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
});
test('HD-0027-A1 (retired, frozen record) is recognised only as an exact retired copy: no widening of the added path or item, no Phase 1 or MVP fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenRpA1()),false);assert.equal(retiredAuthorizationMatches(frozenRpA1()),true);
  for(const item of ['reference_probe_execution','reference_fixture_execution','guest_agent_execution','real_candidate_execution','controller_trial_slot_source_change','mvp_four_cell_plan_code','mvp_case_intake_code'])
    assert.equal(matchesAny(asRpA1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenRpA1().implementationDenied)assert.equal(matchesAny(asRpA1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asRpA1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!=='reference_probe_t1_boundary_amendment');})),false);
  assert.equal(matchesAny(asRpA1(p=>{p.implementationDeniedExceptions[0].exceptionAllowed=p.implementationDeniedExceptions[0].exceptionAllowed.filter(x=>x!=='reference_probe_t1_boundary_amendment');})),false);
  assert.equal(matchesAny(asRpA1(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>!x.endsWith('four-cell-plan.test.ts'));})),false);
  for(const extra of ['packages/runner-controller/test/case-intake.test.ts','packages/runner-controller/src/four-cell-plan.ts','packages/runner-controller/src/case-intake.ts','packages/runner-controller/test/boundary.test.ts','packages/runner-controller/test/*.test.ts','packages/runner-controller/test/**'])
    assert.equal(matchesAny(asRpA1(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asRpA1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(RP_A1_SCOPE,'');})),false);
  for(const basis of [RP_BASIS,{...RP_A1_BASIS,parentApprovalRecord:'HD-0026-a'},{...RP_A1_BASIS,approvalRecord:'HD-0027'},{...RP_A1_BASIS,authorizedBy:'kiro'},{...RP_A1_BASIS,referenceProbeBaselineCommit:'ee7df153b08e7d8541f3c6ef693ec3211602948e'}])
    assert.equal(matchesAny(asRpA1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  for(const phase of ['reference-probe-core-code-only','reference-probe-core-code-only-a2','mvp-node-local-four-cell-code-only'])assert.equal(matchesAny(asRpA1(p=>{p.phase=phase;})),false,phase);
  for(const fn of [p=>{p.implementationDeniedExceptions[0].paths.push('packages/runner-controller/test/case-intake.test.ts');},p=>{p.implementationAllowed.push('reference_probe_execution');},
    p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='controller_trial_slot_source_change');},p=>{p.implementationAuthorizationBasis.approvalRecord='HD-0027';}])
    rejects(t,d=>update(d,'prep-policy.json',fromRpA1(fn)),'preparation_scope_changed');
});
test('the HD-0027 Phase 1 authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_RP_POLICY)).digest('hex'),FROZEN_RP_POLICY_SHA256);
  const f=frozenRp();
  assert.equal(f.phase,'reference-probe-core-code-only');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_CORE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,RP_BASIS);assert.deepEqual(f.implementationAllowed,RP_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED]);
  assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,RP_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
});
test('re-enabling the HD-0027 Phase 1 authorization is rejected (exact copy, byte-identical fixture, widened or relabelled)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',rpb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_RP_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRp(p=>{p.phase='reference-probe-core-code-only-a1';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRp(p=>{p.implementationDeniedExceptions[0].paths.push('packages/runner-controller/test/four-cell-plan.test.ts');})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRp(p=>{p.implementationAllowed=[...RP_A1_ALLOWED];})),'preparation_scope_changed');
});

// Current state: REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY (HD-0028, decided by the human on 2026-11-18 at
// baseline 8742711). 8 Allowed; the 119 earlier denied items unchanged and in order, 5 appended; exactly one path-bound
// code exception (runner_controller_integration) for the C2 transfer supervision files. No WP-B path and no MVP
// exception is carried over. Every execution, flag, gate, permit, the Controller and the guest Agent keep no exception.
const C2_ALLOWED=['authorization_policy_migration','previous_policy_freezing','transfer_scope_code','stepped_guest_backend_code','transfer_supervision_unit_tests','transfer_supervision_static_boundary_tests','transfer_supervision_documentation','kiro_development_evidence'];
const C2_ADDED_DENIED=['reference_probe_production_transport_factory','transfer_command_free_form','stepped_guest_production_issuance','candidate_executor_refactor','gate_permit_or_controller_change'];
const C2_BASIS={referenceProbeC2BaselineCommit:'8742711c845e5684b7896d9418d1710221957607',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0028'};
const C2_EXCEPTION_ALLOWED=['transfer_scope_code','stepped_guest_backend_code','transfer_supervision_unit_tests','transfer_supervision_static_boundary_tests'];
const C2_PATHS=['packages/runner-controller/src/lima-backend.ts','packages/runner-controller/src/async-process-transport.ts','packages/runner-controller/src/transfer-scope.ts',
  'packages/runner-controller/src/stepped-guest-agent.ts','packages/runner-controller/src/testing/transfer-scope-for-tests.ts','packages/runner-controller/src/testing/stepped-guest-for-tests.ts',
  'packages/runner-controller/test/transfer-scope.test.ts','packages/runner-controller/test/transfer-supervision.test.ts','packages/runner-controller/test/stepped-guest-backend.test.ts',
  'packages/runner-controller/test/transfer-scope-mutation.test.ts'];
// HD-0030: the HD-0028 C2 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_C2_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-c2-transfer-supervision-code-only-prep-policy.json');
const FROZEN_C2_POLICY_SHA256='312306ae429a23f14f9fc596426033bc9b33283f3e9d0cae3cf0605a79f8c97c';
const frozenC2=()=>JSON.parse(fs.readFileSync(FROZEN_C2_POLICY,'utf8'));
const c2b=p=>{const f=frozenC2();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromC2=fn=>p=>{c2b(p);fn(p);};
const asC2=fn=>{const p=frozenC2();fn(p);return p;};

test('HD-0028 C2 (retired, frozen record): the 119 earlier denied items kept in order and 5 appended; 8 allowed; exactly one path-bound exception for the C2 files; no WP-B, MVP or execution exception',()=>{
  const p=frozenC2();const a1=frozenRpA1();
  assert.deepEqual(p.implementationDenied,[...a1.implementationDenied,...C2_ADDED_DENIED]);assert.equal(p.implementationDenied.length,124);assert.equal(new Set(p.implementationDenied).size,124);
  for(const d of C2_ADDED_DENIED)assert.ok(!a1.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,C2_ALLOWED);for(const a of C2_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,C2_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  assert.deepEqual(Object.keys(ex[0]),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(ex[0].denied,'runner_controller_integration');assert.equal(ex[0].deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(ex[0].exceptionAllowed,C2_EXCEPTION_ALLOWED);assert.deepEqual(ex[0].paths,C2_PATHS);
  assert.match(ex[0].exceptionScope,/^HD-0028 \(REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY\): /);
  assert.match(ex[0].exceptionScope,/A transfer scope attaches only to a transport over a registered test process adapter; REAL_GATED never accepts a transfer\./);
  assert.match(ex[0].exceptionScope,/Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed/i.test(ex[0].exceptionScope));
  // Nothing of WP-B is carried over: no reference-probe module, no T1 boundary test, no WP-B item.
  for(const q of ex[0].paths){assert.ok(q.startsWith('packages/runner-controller/'),q);assert.ok(!/reference-probe|four-cell-plan|case-intake|guest-agent\/|candidate-executor|(^|\/)controller(-core)?\.ts$|run-permit|execution-gate|index\.ts|\*/.test(q.slice('packages/runner-controller/'.length)),q);}
  for(const item of [...RP_A1_ALLOWED].filter(x=>!['authorization_policy_migration','previous_policy_freezing','kiro_development_evidence'].includes(x)))assert.ok(!p.implementationAllowed.includes(item),item);
  for(const name of [...MVP_NO_EXCEPTION,...RP_ADDED_DENIED,...C2_ADDED_DENIED,'candidate_generator','ui','apps_studio_change','automatic_phantom_generation','runner_agent'])assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of C2_ALLOWED)assert.ok(!/execution|_run|spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|gate|permit|controller|executor|production|probe_run|reference/.test(item),item);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(C2_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','transfer_supervision_documentation','kiro_development_evidence']);
});
test('HD-0028 C2 (retired): execution constants, refusal tests, Stage 2B limits, readiness constant, scripts, lockfile and workflow stay unchanged; the decision record exists',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/reference-probe-authorization.ts'),'utf8').includes('export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'));
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-orchestrator.ts'),'utf8').includes("rules.push('candidate_run_executor_not_implemented');"));
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0028.md')));
});
test('HD-0028 C2 (retired, frozen record) is recognised only as an exact retired copy: no execution, no widening, no WP-B / A1 / MVP fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenC2()),false);assert.equal(retiredAuthorizationMatches(frozenC2()),true);
  for(const item of ['reference_probe_execution','reference_probe_production_transport_factory','stepped_guest_production_issuance','transfer_command_free_form','candidate_executor_refactor','gate_permit_or_controller_change','guest_agent_execution','real_lima_transport_execution','vm_lifecycle_execution','network_access','reference_probe_plan_code','reference_probe_t1_boundary_amendment','mvp_engine_code','git_push'])
    assert.equal(matchesAny(asC2(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenC2().implementationDenied)assert.equal(matchesAny(asC2(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of C2_ALLOWED)assert.equal(matchesAny(asC2(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asC2(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asC2(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions=frozenRpA1().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions.push(...frozenRpA1().implementationDeniedExceptions);})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions.push(...frozenMvp().implementationDeniedExceptions);})),false);
  for(const name of [...MVP_NO_EXCEPTION,...C2_ADDED_DENIED,'runner_agent'])
    assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['transfer_scope_code'],exceptionScope:'x',paths:C2_PATHS});})),false,name);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].exceptionAllowed.push('stepped_guest_production_issuance');})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].exceptionScope+=' And anything else.';})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].denied='real_lima_transport_execution';})),false);
  for(const extra of ['packages/runner-controller/src/reference-probe-plan.ts','packages/runner-controller/test/reference-probe-plan.test.ts','packages/runner-controller/test/four-cell-plan.test.ts',
    'packages/runner-controller/src/candidate-executor.ts','packages/runner-controller/src/smoke-one-vm.ts','packages/runner-controller/src/candidate-lima-transfer.ts','packages/runner-controller/src/process-transport.ts',
    'packages/runner-controller/src/controller-core.ts','packages/runner-controller/src/run-permit.ts','packages/runner-controller/src/execution-gate.ts','packages/runner-controller/src/index.ts',
    'packages/runner-controller/guest-agent/main.ts','packages/runner-controller/test/boundary.test.ts','packages/runner-controller/test/smoke-one-vm.test.ts'])
    assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**'],['packages/runner-controller/test/**'],['packages/runner-controller/src/testing/**']])
    assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].paths=paths;})),false,String(paths));
  assert.equal(matchesAny(asC2(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.slice(1);})),false);
  for(const scope of ['REFERENCE_PROBE_CORE_CODE_ONLY','REFERENCE_PROBE_C2_TRANSFER_SUPERVISION','REFERENCE_PROBE_C2_EXECUTION'])assert.equal(matchesAny(asC2(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-core-code-only-a1','reference-probe-c2-transfer-supervision','reference-probe-c3-guest-code-only'])assert.equal(matchesAny(asC2(p=>{p.phase=phase;})),false,phase);
  for(const basis of [RP_A1_BASIS,{...C2_BASIS,authorizedBy:'kiro'},{...C2_BASIS,approvalRecord:'HD-0027-A1'},{...C2_BASIS,date:'2026-11-17'},{...C2_BASIS,referenceProbeC2BaselineCommit:'b5240f01fc0a3afffa996e7b6d077832ccdaae80'},{...C2_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asC2(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asC2(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asC2(p=>{p.implementationAllowed=[...new Set([...C2_ALLOWED,...RP_A1_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('reference_probe_production_transport_factory');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='transfer_command_free_form');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths.push('packages/runner-controller/src/reference-probe-plan.ts');},
    p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'real_lima_transport_execution',deniedScope:'x',exceptionAllowed:['transfer_scope_code'],exceptionScope:'x',paths:C2_PATHS});}])
    rejects(t,d=>update(d,'prep-policy.json',fromC2(fn)),'preparation_scope_changed');
});
test('the HD-0027-A1 authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_RP_A1_POLICY)).digest('hex'),FROZEN_RP_A1_POLICY_SHA256);
  const f=frozenRpA1();
  assert.equal(f.phase,'reference-probe-core-code-only-a1');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_CORE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,RP_A1_BASIS);assert.deepEqual(f.implementationAllowed,RP_A1_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED]);assert.equal(f.implementationDenied.length,119);
  assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,RP_A1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0027-A1 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',rpa1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_RP_A1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRpA1(p=>{p.phase='reference-probe-c2-transfer-supervision-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRpA1(p=>{p.implementationAuthorizationScope='REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRpA1(p=>{p.implementationDeniedExceptions[0].paths.push(...C2_PATHS);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromRpA1(p=>{p.implementationAllowed=[...new Set([...RP_A1_ALLOWED,...C2_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with the A1 paths carried over is never accepted either.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push(...RP_A1_PATHS);}),'preparation_scope_changed');
});

// Current state: REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY (HD-0030, decided by the human on 2026-11-18
// at baseline 7f39d22). 15 Allowed; the 124 earlier denied items unchanged and in order, 7 appended; exactly two
// path-bound exceptions: runner_controller_integration (the five new modules, their tests, the test support file and the
// WP-B boundary test) and runner_agent (exactly guest-agent/main.ts and guest-agent/protocol.ts). No C2 path, WP-B module
// path, MVP exception or execution exception is carried over.
const C3C4_ALLOWED=['authorization_policy_migration','previous_policy_freezing','reference_probe_guest_path_code','reference_probe_request_protocol_code','reference_probe_execution_binding_code','reference_probe_authorization_v2_code','reference_probe_integrity_observation_code','reference_probe_c3c4_unit_tests','reference_probe_c3c4_static_boundary_tests','reference_probe_c3c4_mutation_tests','wp_b_boundary_test_amendment','guest_agent_reference_probe_path_source','guest_agent_per_operation_acceptance_source','reference_probe_c3c4_documentation','kiro_development_evidence'];
const C3C4_ADDED_DENIED=['reference_probe_trust_anchor_registration','reference_probe_trusted_clock_binding','reference_probe_nonce_consumption_wiring','reference_probe_production_staging_writer','guest_agent_operation_acceptance_enablement','guest_agent_candidate_path_change','wp_b_golden_or_v1_contract_change'];
const C3C4_BASIS={referenceProbeC3C4BaselineCommit:'7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0030'};
const C3C4_CODE_EXCEPTION_ALLOWED=['reference_probe_guest_path_code','reference_probe_request_protocol_code','reference_probe_execution_binding_code','reference_probe_authorization_v2_code','reference_probe_integrity_observation_code','reference_probe_c3c4_unit_tests','reference_probe_c3c4_static_boundary_tests','reference_probe_c3c4_mutation_tests','wp_b_boundary_test_amendment'];
const C3C4_AGENT_EXCEPTION_ALLOWED=['guest_agent_reference_probe_path_source','guest_agent_per_operation_acceptance_source'];
const C3C4_PATHS=['packages/runner-controller/src/reference-probe-request.ts','packages/runner-controller/src/reference-probe-guest.ts','packages/runner-controller/src/reference-probe-execution-binding.ts',
  'packages/runner-controller/src/reference-probe-integrity-observation.ts','packages/runner-controller/src/reference-probe-authorization-v2.ts',
  'packages/runner-controller/test/reference-probe-request.test.ts','packages/runner-controller/test/reference-probe-guest.test.ts','packages/runner-controller/test/reference-probe-guest-acceptance.test.ts',
  'packages/runner-controller/test/reference-probe-authorization-v2.test.ts','packages/runner-controller/test/reference-probe-c3c4-boundary.test.ts','packages/runner-controller/test/reference-probe-c3c4-mutation.test.ts',
  'packages/runner-controller/test/support/reference-probe-c3c4-fixtures.ts','packages/runner-controller/test/reference-probe-boundary.test.ts'];
const C3C4_GUEST_PATHS=['packages/runner-controller/guest-agent/main.ts','packages/runner-controller/guest-agent/protocol.ts'];
// HD-0031: the HD-0030 C3+C4 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_C3C4_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-c3c4-guest-path-authorization-v2-code-only-prep-policy.json');
const FROZEN_C3C4_POLICY_SHA256='d07d018384e3c750e002d06ace81605d4607ca1a697ac36f03c4515bc698b644';
const frozenC3C4=()=>JSON.parse(fs.readFileSync(FROZEN_C3C4_POLICY,'utf8'));
const c3c4b=p=>{const f=frozenC3C4();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromC3C4=fn=>p=>{c3c4b(p);fn(p);};
const asC3C4=fn=>{const p=frozenC3C4();fn(p);return p;};

test('HD-0030 C3+C4 (retired, frozen record): the 124 earlier denied items kept in order and 7 appended; 15 allowed; exactly two path-bound exceptions; no C2, WP-B module, MVP or execution exception',()=>{
  const p=frozenC3C4();const c2=frozenC2();
  assert.deepEqual(p.implementationDenied,[...c2.implementationDenied,...C3C4_ADDED_DENIED]);assert.equal(p.implementationDenied.length,131);assert.equal(new Set(p.implementationDenied).size,131);
  for(const d of C3C4_ADDED_DENIED)assert.ok(!c2.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,C3C4_ALLOWED);assert.equal(p.implementationAllowed.length,15);for(const a of C3C4_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,C3C4_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,2);
  for(const e of ex)assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(ex[0].denied,'runner_controller_integration');assert.equal(ex[0].deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(ex[0].exceptionAllowed,C3C4_CODE_EXCEPTION_ALLOWED);assert.deepEqual(ex[0].paths,C3C4_PATHS);
  assert.equal(ex[1].denied,'runner_agent');assert.equal(ex[1].deniedScope,'The denied item runner_agent outside this exception.');
  assert.deepEqual(ex[1].exceptionAllowed,C3C4_AGENT_EXCEPTION_ALLOWED);assert.deepEqual(ex[1].paths,C3C4_GUEST_PATHS);
  for(const e of ex){
    assert.match(e.exceptionScope,/^HD-0030 \(REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY\): /);
    assert.match(e.exceptionScope,/Nothing is executed\.$/);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed|(?<!no )requests? (is|are) accepted/i.test(e.exceptionScope));
    for(const q of e.paths){assert.ok(q.startsWith('packages/runner-controller/'),q);assert.ok(!q.includes('*'),q);}
  }
  assert.match(ex[0].exceptionScope,/The production verifier is always REFUSED\./);
  assert.match(ex[0].exceptionScope,/Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  assert.match(ex[1].exceptionScope,/AGENT_EXECUTION_ENABLED and CANDIDATE_REQUESTS_ACCEPTED stay false; the RUNTIME_VALIDATION_1VM and Candidate bodies, the launcher and the shell scripts are unchanged; no request is accepted\./);
  // The code exception names no C2 file, no v1 probe module, no guest file, no executor / controller / gate / permit / entry.
  for(const q of ex[0].paths){const r=q.slice('packages/runner-controller/'.length);
    assert.ok(!/^src\/reference-probe-(plan|binding|authorization)\.ts$|transfer-scope|stepped-guest|lima-backend|async-process-transport|candidate-|four-cell-plan|case-intake|guest-agent\/|(^|\/)controller(-core)?\.ts$|run-permit|execution-gate|index\.ts|src\/testing\//.test(r),q);}
  for(const q of C2_PATHS)assert.ok(!ex.some(e=>e.paths.includes(q)),q);
  // The agent exception names exactly the two source files; never the launcher, a shell script or the whole tree.
  for(const q of ['packages/runner-controller/guest-agent/agent','packages/runner-controller/guest-agent/unit-init.sh','packages/runner-controller/guest-agent/join-cgroup.sh','packages/runner-controller/guest-agent/provision-runtime.sh','packages/runner-controller/guest-agent/**'])assert.ok(!ex[1].paths.includes(q),q);
  for(const item of [...C2_ALLOWED,...RP_A1_ALLOWED].filter(x=>!['authorization_policy_migration','previous_policy_freezing','kiro_development_evidence'].includes(x)))assert.ok(!p.implementationAllowed.includes(item),item);
  // Only runner_controller_integration and runner_agent carry an exception; every other no-exception item keeps none.
  assert.ok(MVP_NO_EXCEPTION.includes('runner_agent'));
  for(const name of [...MVP_NO_EXCEPTION.filter(x=>!['runner_agent','runner_controller_integration'].includes(x)),...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,'candidate_generator','ui','apps_studio_change','automatic_phantom_generation','guest_agent_execution','guest_execution','guest_reference_request_acceptance'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of C3C4_ALLOWED)assert.ok(!/(^|_)execution(?!_binding_code)|_run|spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|gate|permit|controller|executor|production|enable|(^|_)accept(?!ance_source)|nonce|anchor|golden/.test(item),item);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(C3C4_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','reference_probe_c3c4_documentation','kiro_development_evidence']);
});
test('HD-0030 C3+C4 (retired): execution constants, refusal tests, Stage 2B limits, readiness constant, scripts, lockfile and workflow stay unchanged; the decision record exists',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/reference-probe-authorization.ts'),'utf8').includes('export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'));
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/candidate-run-orchestrator.ts'),'utf8').includes("rules.push('candidate_run_executor_not_implemented');"));
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0030.md')));
});
test('HD-0030 C3+C4 (retired, frozen record) is recognised only as an exact retired copy: no execution, no acceptance, no widening, no C2 / WP-B / MVP fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenC3C4()),false);assert.equal(retiredAuthorizationMatches(frozenC3C4()),true);
  for(const item of ['reference_probe_execution','guest_reference_request_acceptance','guest_agent_execution','guest_agent_operation_acceptance_enablement','reference_probe_trust_anchor_registration','reference_probe_trusted_clock_binding','reference_probe_nonce_consumption_wiring','reference_probe_production_staging_writer','stepped_guest_production_issuance','reference_probe_production_transport_factory','gate_permit_or_controller_change','wp_b_golden_or_v1_contract_change','transfer_scope_code','stepped_guest_backend_code','real_lima_transport_execution','network_access','git_push'])
    assert.equal(matchesAny(asC3C4(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenC3C4().implementationDenied)assert.equal(matchesAny(asC3C4(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of C3C4_ALLOWED)assert.equal(matchesAny(asC3C4(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asC3C4(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const i of [0,1])assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,String(i));
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions=frozenC2().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions.push(...frozenC2().implementationDeniedExceptions);})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions.push(...frozenRpA1().implementationDeniedExceptions);})),false);
  for(const name of [...MVP_NO_EXCEPTION,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,'guest_reference_request_acceptance'])
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['reference_probe_guest_path_code'],exceptionScope:'x',paths:C3C4_PATHS});})),false,name);
  for(const i of [0,1]){
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('guest_reference_request_acceptance');})),false);
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false);
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[i].paths=p.implementationDeniedExceptions[i].paths.slice(1);})),false);
  }
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[0].denied='real_lima_transport_execution';})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[1].denied='guest_agent_execution';})),false);
  for(const extra of ['packages/runner-controller/src/reference-probe-plan.ts','packages/runner-controller/src/reference-probe-binding.ts','packages/runner-controller/src/reference-probe-authorization.ts',
    'packages/runner-controller/src/transfer-scope.ts','packages/runner-controller/src/stepped-guest-agent.ts','packages/runner-controller/src/lima-backend.ts','packages/runner-controller/src/async-process-transport.ts',
    'packages/runner-controller/src/candidate-executor.ts','packages/runner-controller/src/candidate-lima-transfer.ts','packages/runner-controller/src/code-integrity.ts','packages/runner-controller/src/controller-core.ts',
    'packages/runner-controller/src/run-permit.ts','packages/runner-controller/src/execution-gate.ts','packages/runner-controller/src/index.ts','packages/runner-controller/src/testing/stepped-guest-for-tests.ts',
    'packages/runner-controller/test/transfer-scope.test.ts','packages/runner-controller/test/boundary.test.ts','packages/runner-controller/test/stage2b-guest-controls.test.ts','packages/runner-controller/test/reference-probe-plan.test.ts',
    'packages/runner-controller/guest-agent/main.ts','packages/runner-controller/guest-agent/unit-init.sh'])
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const extra of ['packages/runner-controller/guest-agent/agent','packages/runner-controller/guest-agent/unit-init.sh','packages/runner-controller/guest-agent/provision-runtime.sh','packages/runner-controller/src/reference-probe-guest.ts'])
    assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[1].paths.push(extra);})),false,extra);
  for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**'],['packages/runner-controller/test/**'],['packages/runner-controller/guest-agent/**']])
    for(const i of [0,1])assert.equal(matchesAny(asC3C4(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,String(paths));
  for(const scope of ['REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY','REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2','REFERENCE_PROBE_C3C4_EXECUTION'])assert.equal(matchesAny(asC3C4(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-c2-transfer-supervision-code-only','reference-probe-c3c4-guest-path-authorization-v2','reference-probe-c5-gate-code-only'])assert.equal(matchesAny(asC3C4(p=>{p.phase=phase;})),false,phase);
  for(const basis of [C2_BASIS,{...C3C4_BASIS,authorizedBy:'kiro'},{...C3C4_BASIS,approvalRecord:'HD-0028'},{...C3C4_BASIS,approvalRecord:'HD-0029'},{...C3C4_BASIS,date:'2026-11-17'},{...C3C4_BASIS,referenceProbeC3C4BaselineCommit:'8742711c845e5684b7896d9418d1710221957607'},{...C3C4_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asC3C4(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asC3C4(p=>{p.implementationAllowed=[...new Set([...C3C4_ALLOWED,...C2_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('guest_reference_request_acceptance');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='guest_agent_operation_acceptance_enablement');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[1].paths.push('packages/runner-controller/guest-agent/agent');},
    p=>{p.implementationDeniedExceptions[0].paths.push('packages/runner-controller/src/transfer-scope.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'guest_agent_execution',deniedScope:'x',exceptionAllowed:['guest_agent_reference_probe_path_source'],exceptionScope:'x',paths:C3C4_GUEST_PATHS});}])
    rejects(t,d=>update(d,'prep-policy.json',fromC3C4(fn)),'preparation_scope_changed');
});
test('the HD-0028 C2 authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_C2_POLICY)).digest('hex'),FROZEN_C2_POLICY_SHA256);
  const f=frozenC2();
  assert.equal(f.phase,'reference-probe-c2-transfer-supervision-code-only');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,C2_BASIS);assert.deepEqual(f.implementationAllowed,C2_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED]);assert.equal(f.implementationDenied.length,124);
  assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,C2_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0028 C2 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',c2b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_C2_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC2(p=>{p.phase='reference-probe-c3c4-guest-path-authorization-v2-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC2(p=>{p.implementationAuthorizationScope='REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC2(p=>{p.implementationDeniedExceptions[0].paths.push(...C3C4_PATHS);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC2(p=>{p.implementationAllowed=[...new Set([...C2_ALLOWED,...C3C4_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with the C2 paths carried over is never accepted either.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push(...C2_PATHS);}),'preparation_scope_changed');
});
test('the HD-0030 C3+C4 authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_C3C4_POLICY)).digest('hex'),FROZEN_C3C4_POLICY_SHA256);
  const f=frozenC3C4();
  assert.equal(f.phase,'reference-probe-c3c4-guest-path-authorization-v2-code-only');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,C3C4_BASIS);assert.deepEqual(f.implementationAllowed,C3C4_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED]);assert.equal(f.implementationDenied.length,131);
  assert.equal(f.implementationDeniedExceptions.length,2);assert.deepEqual(f.implementationDeniedExceptions[0].paths,C3C4_PATHS);assert.deepEqual(f.implementationDeniedExceptions[1].paths,C3C4_GUEST_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0030 C3+C4 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',c3c4b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_C3C4_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC3C4(p=>{p.phase='reference-probe-c5c6-gate-permit-boundary-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC3C4(p=>{p.implementationAuthorizationScope='REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC3C4(p=>{p.implementationDeniedExceptions[0].paths.push(...C5C6_PATHS);})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC3C4(p=>{p.implementationAllowed=[...new Set([...C3C4_ALLOWED,...C5C6_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with the C3+C4 exceptions or paths carried over is never accepted either.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push(...C3C4_PATHS.filter(x=>!p.implementationDeniedExceptions[0].paths.includes(x)));}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenC3C4().implementationDeniedExceptions[1]);}),'preparation_scope_changed');
});

// Current state: REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY (HD-0031 with its addendum HD-0031-A1, decided by the
// human on 2026-11-18 at baseline e41f0f5). 19 Allowed; the 131 earlier denied items unchanged and in order, 4 appended;
// eight path-bound exceptions (8 of the 9 design section 5 candidates, in its order; reference_probe_trusted_clock_binding
// is not used): runner_controller_integration (exactly the changed and new files), and one narrow exception each for
// controller_trial_slot_source_change, gate_permit_or_controller_change, reference_probe_gate_or_permit_wiring,
// stepped_guest_production_issuance, reference_probe_production_transport_factory, reference_probe_production_staging_writer
// and reference_probe_nonce_consumption_wiring. No guest Agent path, no
// controller.ts / transport-authority.ts / run-permit.ts / execution-gate.ts / index.ts path, no execution exception.
const C5C6_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_trial_slot_source_code','probe_admission_code','probe_gate_code','probe_permit_code','probe_orchestrator_code','probe_transport_authority_code','production_transfer_scope_issuer_code','production_stepped_guest_issuer_code','production_staging_writer_code','probe_recovery_code','c5c6_unit_tests','c5c6_static_boundary_tests','c5c6_mutation_tests','existing_boundary_rule_amendment','hd_0029_retroactive_record','c5c6_documentation','kiro_development_evidence'];
const C5C6_ADDED_DENIED=['reference_probe_operation_flag_change','probe_staging_write_authorization_change','probe_transport_authority_enablement','existing_controller_path_behavior_change'];
const C5C6_BASIS={referenceProbeC5C6BaselineCommit:'e41f0f5c6f74e29a8a86bb1c3248b1f1347498e5',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0031',addendumRecord:'HD-0031-A1'};
const RC='packages/runner-controller/';
const C5C6_PATHS=['src/reference-probe-admission.ts','src/reference-probe-gate.ts','src/reference-probe-permit.ts','src/reference-probe-orchestrator.ts','src/reference-probe-staging-writer.ts',
  'src/testing/reference-probe-orchestrator-for-tests.ts','src/controller-core.ts','src/async-process-transport.ts','src/transfer-scope.ts','src/stepped-guest-agent.ts',
  'test/reference-probe-admission.test.ts','test/reference-probe-gate-permit.test.ts','test/reference-probe-controller.test.ts','test/reference-probe-orchestrator.test.ts',
  'test/reference-probe-staging-writer.test.ts','test/reference-probe-production-refusal.test.ts','test/reference-probe-c5c6-boundary.test.ts','test/reference-probe-c5c6-mutation.test.ts',
  'test/support/reference-probe-c5c6-fixtures.ts','test/boundary.test.ts','test/transfer-scope.test.ts','test/reference-probe-boundary.test.ts','test/reference-probe-c3c4-boundary.test.ts',
  'test/stage2b-authority-closure.test.ts','test/transfer-supervision.test.ts'].map(p=>RC+p);
const C5C6_EXCEPTIONS=[
  ['runner_controller_integration',['probe_trial_slot_source_code','probe_admission_code','probe_gate_code','probe_permit_code','probe_orchestrator_code','probe_transport_authority_code','production_transfer_scope_issuer_code','production_stepped_guest_issuer_code','production_staging_writer_code','probe_recovery_code','c5c6_unit_tests','c5c6_static_boundary_tests','c5c6_mutation_tests','existing_boundary_rule_amendment'],C5C6_PATHS],
  ['controller_trial_slot_source_change',['probe_trial_slot_source_code'],['src/controller-core.ts','src/reference-probe-admission.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
  ['gate_permit_or_controller_change',['probe_trial_slot_source_code','probe_gate_code','probe_permit_code','probe_orchestrator_code'],['src/controller-core.ts','src/reference-probe-gate.ts','src/reference-probe-permit.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
  ['reference_probe_gate_or_permit_wiring',['probe_gate_code','probe_permit_code','probe_orchestrator_code'],['src/reference-probe-gate.ts','src/reference-probe-permit.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
  ['stepped_guest_production_issuance',['production_transfer_scope_issuer_code','production_stepped_guest_issuer_code'],['src/transfer-scope.ts','src/stepped-guest-agent.ts'].map(p=>RC+p)],
  ['reference_probe_production_transport_factory',['probe_transport_authority_code'],[RC+'src/async-process-transport.ts']],
  ['reference_probe_production_staging_writer',['production_staging_writer_code'],[RC+'src/reference-probe-staging-writer.ts']],
  ['reference_probe_nonce_consumption_wiring',['probe_gate_code','probe_orchestrator_code','probe_recovery_code'],['src/reference-probe-gate.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
];
// The design section 5 candidates (WP-C5C6 design, section 5). Exactly one is not used: no trusted clock is bound.
const C5C6_DESIGN_CANDIDATES=['runner_controller_integration','controller_trial_slot_source_change','gate_permit_or_controller_change','reference_probe_gate_or_permit_wiring','stepped_guest_production_issuance','reference_probe_production_transport_factory','reference_probe_production_staging_writer','reference_probe_nonce_consumption_wiring','reference_probe_trusted_clock_binding'];
// HD-0032: the HD-0031 C5+C6 authorization (with HD-0031-A1 and HD-0031-A2) is retired; these checks run on its frozen
// fixture (never on the live policy).
const FROZEN_C5C6_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-c5c6-gate-permit-boundary-code-only-prep-policy.json');
const FROZEN_C5C6_POLICY_SHA256='1224f81a98fc7ff005d61468f786597a611a2b3c72f5544ba3f7bcbeedecf78e';
const frozenC5C6=()=>JSON.parse(fs.readFileSync(FROZEN_C5C6_POLICY,'utf8'));
const c5c6b=p=>{const f=frozenC5C6();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromC5C6=fn=>p=>{c5c6b(p);fn(p);};
const asC5C6=fn=>{const p=frozenC5C6();fn(p);return p;};
const NEVER_IN_C5C6_PATHS=/(^|\/)controller\.ts$|transport-authority(-view)?\.ts$|run-permit\.ts$|execution-gate\.ts$|(^|\/)index\.ts$|reference-probe-guest\.ts$|reference-probe-(plan|binding|authorization|authorization-v2|request|execution-binding|integrity-observation)\.ts$|run-registry\.ts$|lima-backend\.ts$|candidate-|guest-agent\/|\*/;

test('HD-0031 C5+C6: the 131 earlier denied items kept in order and 4 appended; 19 allowed; exactly eight path-bound exceptions from the design section 5 (retired, frozen record); no guest Agent, Controller file, entry or execution exception',()=>{
  const p=frozenC5C6();const c3c4=frozenC3C4();
  assert.deepEqual(p.implementationDenied,[...c3c4.implementationDenied,...C5C6_ADDED_DENIED]);assert.equal(p.implementationDenied.length,135);assert.equal(new Set(p.implementationDenied).size,135);
  for(const d of C5C6_ADDED_DENIED)assert.ok(!c3c4.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,C5C6_ALLOWED);assert.equal(p.implementationAllowed.length,19);for(const a of C5C6_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,C5C6_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,8);
  assert.deepEqual(ex.map(e=>e.denied),C5C6_DESIGN_CANDIDATES.filter(x=>x!=='reference_probe_trusted_clock_binding'));
  ex.forEach((e,i)=>{
    const [denied,allowed,paths]=C5C6_EXCEPTIONS[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.denied,denied);assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);
    assert.ok(p.implementationDenied.includes(denied),denied);
    assert.deepEqual(e.exceptionAllowed,allowed);for(const a of allowed)assert.ok(C5C6_ALLOWED.includes(a),a);
    assert.deepEqual(e.paths,paths);
    assert.match(e.exceptionScope,/^HD-0031 \(REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY\): /);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed|(?<!no )requests? (is|are) accepted|enabled\b(?! \(false\))/i.test(e.exceptionScope.replace('REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false)','').replace('REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED is false','').replace('REFERENCE_PROBE_OPERATION_ENABLED is false','')),denied);
    for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(!NEVER_IN_C5C6_PATHS.test(q.slice(RC.length)),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
    if(i>0)for(const q of e.paths)assert.ok(ex[0].paths.includes(q),q);
  });
  assert.match(ex[0].exceptionScope,/The production entry is always REFUSED; no production permit, transport, scope, guest or staging root can exist\./);
  assert.match(ex[1].exceptionScope,/existing_controller_path_behavior_change stays denied\./);
  assert.match(ex[2].exceptionScope,/existing_controller_path_behavior_change stays denied\./);
  assert.match(ex[3].exceptionScope,/no production Permit can be issued; reference_probe_operation_flag_change stays denied\./);
  assert.match(ex[5].exceptionScope,/probe_transport_authority_enablement stays denied\./);
  assert.match(ex[6].exceptionScope,/PRODUCTION_STAGING_WRITE_AUTHORIZED stays false.*probe_staging_write_authorization_change stays denied\./);
  assert.match(ex[7].exceptionScope,/exercised only on test registry roots\./);
  // The one design candidate not used carries no exception: no trusted clock is bound.
  assert.ok(p.implementationDenied.includes('reference_probe_trusted_clock_binding')&&!ex.some(x=>x.denied==='reference_probe_trusted_clock_binding'));
  // No guest Agent, C3+C4 module or execution item carries an exception; the four new denied items carry none.
  for(const name of [...MVP_NO_EXCEPTION.filter(x=>x!=='runner_controller_integration'),...RP_ADDED_DENIED.filter(x=>!['controller_trial_slot_source_change','reference_probe_gate_or_permit_wiring'].includes(x)),...C2_ADDED_DENIED.filter(x=>!['gate_permit_or_controller_change','reference_probe_production_transport_factory','stepped_guest_production_issuance'].includes(x)),
    ...C3C4_ADDED_DENIED.filter(x=>!['reference_probe_nonce_consumption_wiring','reference_probe_production_staging_writer'].includes(x)),...C5C6_ADDED_DENIED,'runner_agent','candidate_generator','ui','apps_studio_change','guest_agent_execution','guest_execution','real_lima_transport_execution','network_access','git_push'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const q of [...C3C4_PATHS.filter(x=>!x.endsWith('reference-probe-boundary.test.ts')&&!x.endsWith('reference-probe-c3c4-boundary.test.ts')),...C3C4_GUEST_PATHS])assert.ok(!ex.some(e=>e.paths.includes(q)),q);
  for(const item of C5C6_ALLOWED)assert.ok(!/(^|_)execution|_run(?!_)|spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|enable|anchor|golden|accept/.test(item),item);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(C5C6_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','hd_0029_retroactive_record','c5c6_documentation','kiro_development_evidence']);
});
test('HD-0031 C5+C6 (retired): the production switches, execution constants, refusal tests, readiness constant, scripts, lockfile and workflow stay unchanged; the decision records exist',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/candidate-run-orchestrator.ts',"rules.push('candidate_run_executor_not_implemented');"]])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0031.md','HD-0029.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
});
test('HD-0031 C5+C6 (retired, frozen record) is recognised only as an exact retired copy: no execution, no enablement, no widening, no C3+C4 / C2 / WP-B / MVP fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenC5C6()),false);assert.equal(retiredAuthorizationMatches(frozenC5C6()),true);
  for(const item of [...C5C6_ADDED_DENIED,'reference_probe_execution','guest_agent_execution','reference_probe_trust_anchor_registration','reference_probe_trusted_clock_binding','guest_agent_operation_acceptance_enablement','wp_b_golden_or_v1_contract_change','real_lima_transport_execution','vm_lifecycle_execution','network_access','git_push','reference_probe_guest_path_code','guest_agent_reference_probe_path_source'])
    assert.equal(matchesAny(asC5C6(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenC5C6().implementationDenied)assert.equal(matchesAny(asC5C6(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of C5C6_ALLOWED)assert.equal(matchesAny(asC5C6(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asC5C6(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const i of [0,1,2,3,4,5,6,7])assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,String(i));
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions=frozenC3C4().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions.push(...frozenC3C4().implementationDeniedExceptions);})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions.push(...frozenC2().implementationDeniedExceptions);})),false);
  for(const name of [...C5C6_ADDED_DENIED,'runner_agent','wp_b_golden_or_v1_contract_change','reference_probe_execution','reference_probe_operation_enablement','guest_reference_request_acceptance','reference_probe_trust_anchor_registration','reference_probe_trusted_clock_binding','guest_agent_operation_acceptance_enablement','real_lima_transport_execution','vm_lifecycle_execution','network_access'])
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_gate_code'],exceptionScope:'x',paths:C5C6_PATHS});})),false,name);
  for(const i of [0,1,2,3,4,5,6,7]){
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('probe_transport_authority_enablement');})),false,String(i));
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,String(i));
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[i].paths=p.implementationDeniedExceptions[i].paths.slice(1);})),false,String(i));
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[i].denied='real_lima_transport_execution';})),false,String(i));
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**'],['packages/runner-controller/test/**']])
      assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,String(paths));
  }
  for(const extra of ['src/controller.ts','src/transport-authority.ts','src/transport-authority-view.ts','src/run-permit.ts','src/execution-gate.ts','src/index.ts','src/reference-probe-guest.ts',
    'src/reference-probe-authorization-v2.ts','src/run-registry.ts','src/lima-backend.ts','src/candidate-executor.ts','guest-agent/main.ts','guest-agent/protocol.ts',
    'test/reference-probe-guest.test.ts','test/stage2b-rv-transport.test.ts','test/stage2b-phase-b-driver.test.ts','test/smoke-one-vm.test.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asC5C6(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const scope of ['REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY','REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY','REFERENCE_PROBE_C5C6_EXECUTION'])assert.equal(matchesAny(asC5C6(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-c3c4-guest-path-authorization-v2-code-only','reference-probe-c5c6-gate-permit-boundary','reference-probe-wp-d-execution'])assert.equal(matchesAny(asC5C6(p=>{p.phase=phase;})),false,phase);
  for(const basis of [C3C4_BASIS,{...C5C6_BASIS,authorizedBy:'kiro'},{...C5C6_BASIS,approvalRecord:'HD-0030'},{...C5C6_BASIS,approvalRecord:'HD-0029'},(({addendumRecord:_a,...b})=>b)(C5C6_BASIS),{...C5C6_BASIS,addendumRecord:'HD-0031-A2'},
    {...C5C6_BASIS,date:'2026-11-17'},{...C5C6_BASIS,referenceProbeC5C6BaselineCommit:'7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d'},{...C5C6_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asC5C6(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asC5C6(p=>{p.implementationAllowed=[...new Set([...C5C6_ALLOWED,...C3C4_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('probe_transport_authority_enablement');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='existing_controller_path_behavior_change');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/controller.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'reference_probe_operation_flag_change',deniedScope:'x',exceptionAllowed:['probe_gate_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-authorization.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fromC5C6(fn)),'preparation_scope_changed');
});
test('the HD-0031 C5+C6 authorization is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_C5C6_POLICY)).digest('hex'),FROZEN_C5C6_POLICY_SHA256);
  const f=frozenC5C6();
  assert.equal(f.phase,'reference-probe-c5c6-gate-permit-boundary-code-only');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,C5C6_BASIS);assert.deepEqual(f.implementationAllowed,C5C6_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,...C5C6_ADDED_DENIED]);assert.equal(f.implementationDenied.length,135);
  assert.equal(f.implementationDeniedExceptions.length,8);assert.deepEqual(f.implementationDeniedExceptions[0].paths,C5C6_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0031 C5+C6 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',c5c6b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_C5C6_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC5C6(p=>{p.phase='reference-probe-c6-final-hardening-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC5C6(p=>{p.implementationAuthorizationScope='REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC5C6(p=>{p.implementationDeniedExceptions[0].paths.push(...C6H_PATHS.filter(x=>!p.implementationDeniedExceptions[0].paths.includes(x)));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC5C6(p=>{p.implementationAllowed=[...new Set([...C5C6_ALLOWED,...C6H_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with the C5+C6 exceptions carried over is never accepted either.
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenC5C6().implementationDeniedExceptions[1]);}),'preparation_scope_changed');
});

// Retired by HD-0033 (frozen fixture tools/prep/fixtures/reference-probe-c6-final-hardening-code-only-prep-policy.json):
// REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY (HD-0032, decided by the human on 2026-11-18 at baseline
// e5becfa). 14 Allowed; the 135 earlier denied items unchanged and in order, 3 appended; exactly the design's five
// path-bound exceptions (code only, in production always REFUSED) and the sixth appended by HD-0032-A1. No guest Agent, registry, Controller, controller-core,
// transport-authority, entry or execution exception.
const C6H_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_production_precondition_code','probe_backend_transport_rule_code','probe_ownership_hold_code','probe_staging_origin_binding_code','probe_run_watchdog_code','c6_hardening_unit_tests','c6_hardening_static_boundary_tests','c6_hardening_mutation_tests','c5c6_test_amendment','hd_0031_a2_record','c6_hardening_documentation','kiro_development_evidence'];
const C6H_ADDED_DENIED=['existing_backend_transport_rule_change','production_run_timer_binding','registry_test_root_rule_change'];
const C6H_BASIS={referenceProbeC6HardeningBaselineCommit:'e5becfa32a2919e15a1ba6fd2742d1c3004a132d',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0032'};
const C6H_PATHS=['src/reference-probe-orchestrator.ts','src/reference-probe-gate.ts','src/reference-probe-staging-writer.ts','src/async-process-transport.ts','src/lima-backend.ts',
  'src/testing/reference-probe-orchestrator-for-tests.ts','test/reference-probe-c6-hardening.test.ts','test/reference-probe-orchestrator.test.ts','test/reference-probe-production-refusal.test.ts',
  'test/reference-probe-staging-writer.test.ts','test/reference-probe-c5c6-boundary.test.ts','test/support/reference-probe-c5c6-fixtures.ts'].map(p=>RC+p);
const C6H_EXCEPTIONS=[
  ['runner_controller_integration',['probe_production_precondition_code','probe_backend_transport_rule_code','probe_ownership_hold_code','probe_staging_origin_binding_code','probe_run_watchdog_code','c6_hardening_unit_tests','c6_hardening_static_boundary_tests','c6_hardening_mutation_tests','c5c6_test_amendment'],C6H_PATHS],
  ['reference_probe_gate_or_permit_wiring',['probe_production_precondition_code','probe_run_watchdog_code'],['src/reference-probe-gate.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
  ['reference_probe_production_transport_factory',['probe_backend_transport_rule_code','probe_ownership_hold_code','probe_run_watchdog_code'],['src/async-process-transport.ts','src/lima-backend.ts'].map(p=>RC+p)],
  ['reference_probe_production_staging_writer',['probe_staging_origin_binding_code','probe_ownership_hold_code'],['src/reference-probe-staging-writer.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
  ['reference_probe_nonce_consumption_wiring',['probe_ownership_hold_code','probe_run_watchdog_code'],[RC+'src/reference-probe-orchestrator.ts']],
  // HD-0032-A1 (after the implementation commit a862498): the sixth, appended; the five above are unchanged.
  ['gate_permit_or_controller_change',['probe_production_precondition_code','probe_ownership_hold_code','probe_run_watchdog_code'],['src/reference-probe-gate.ts','src/reference-probe-orchestrator.ts'].map(p=>RC+p)],
];
// The five exceptions of HD-0032 itself, frozen as they were at a862498 (HD-0032-A1 must not change them).
const C6H_FIRST_FIVE_SHA256='7b9aa51393707a1dc83d70c763f3d21efaaa3b9775e54da4a369ff9c5d78508c';
// HD-0033: the HD-0032 C6 hardening authorization (with HD-0032-A1) is retired; these checks run on its frozen fixture
// (never on the live policy).
const FROZEN_C6H_POLICY=path.join(ROOT,'tools/prep/fixtures/reference-probe-c6-final-hardening-code-only-prep-policy.json');
const FROZEN_C6H_POLICY_SHA256='bb4278cd00617fd20f8bd505f006b05f0b58277e8494df61e338811dc61af933';
const frozenC6H=()=>JSON.parse(fs.readFileSync(FROZEN_C6H_POLICY,'utf8'));
const c6hb=p=>{const f=frozenC6H();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromC6H=fn=>p=>{c6hb(p);fn(p);};
const asC6H=fn=>{const p=frozenC6H();fn(p);return p;};
const NEVER_IN_C6H_PATHS=/(^|\/)controller(-core)?\.ts$|transport-authority(-view)?\.ts$|run-permit\.ts$|execution-gate\.ts$|(^|\/)index\.ts$|reference-probe-guest\.ts$|reference-probe-(plan|binding|authorization|authorization-v2|request|execution-binding|integrity-observation|permit|admission)\.ts$|run-registry\.ts$|private-ledger-store\.ts$|stepped-guest-agent\.ts$|transfer-scope\.ts$|smoke-one-vm\.ts$|candidate-|guest-agent\/|\*/;

test('HD-0032 C6 hardening: the 135 earlier denied items kept in order and 3 appended; 14 allowed; exactly the five path-bound exceptions and the HD-0032-A1 sixth (retired, frozen record); no registry, Controller file, guest or execution exception',()=>{
  const p=frozenC6H();const c5c6=frozenC5C6();
  assert.deepEqual(p.implementationDenied,[...c5c6.implementationDenied,...C6H_ADDED_DENIED]);assert.equal(p.implementationDenied.length,138);assert.equal(new Set(p.implementationDenied).size,138);
  for(const d of C6H_ADDED_DENIED)assert.ok(!c5c6.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,C6H_ALLOWED);assert.equal(p.implementationAllowed.length,14);for(const a of C6H_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,C6H_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,6);
  assert.equal(createHash('sha256').update(JSON.stringify(ex.slice(0,5))).digest('hex'),C6H_FIRST_FIVE_SHA256,'the five HD-0032 exceptions are unchanged');
  ex.forEach((e,i)=>{
    const [denied,allowed,paths]=C6H_EXCEPTIONS[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.denied,denied);assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);
    assert.ok(p.implementationDenied.includes(denied),denied);
    assert.deepEqual(e.exceptionAllowed,allowed);for(const a of allowed)assert.ok(C6H_ALLOWED.includes(a),a);
    assert.deepEqual(e.paths,paths);
    assert.match(e.exceptionScope,i<5?/^HD-0032 \(REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY\): /:/^HD-0032-A1 \(REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY\): only three changes: /);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed|(?<!no )requests? (is|are) accepted/i.test(e.exceptionScope),denied);
    for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(!NEVER_IN_C6H_PATHS.test(q.slice(RC.length)),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
    if(i>0)for(const q of e.paths)assert.ok(ex[0].paths.includes(q),q);
  });
  assert.match(ex[0].exceptionScope,/backendTransportRule, REAL_GATED, the TEST path, the Smoke provenance, the registry and its test-root rule, controller\.ts, controller-core\.ts, transport-authority\.ts, the guest path and the package entry are unchanged\./);
  assert.match(ex[2].exceptionScope,/REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED \(false\)/);
  assert.match(ex[3].exceptionScope,/PRODUCTION_STAGING_WRITE_AUTHORIZED \(false\).*probe_staging_write_authorization_change stays denied\./);
  assert.match(ex[4].exceptionScope,/exercised only on test registry roots\./);
  // HD-0032-A1: the three changes in exactly the two files; the five Controller / permit / gate files stay unchanged.
  assert.match(ex[5].exceptionScope,/the pure production precondition before any execution \(referenceProbeProductionGateRules in reference-probe-gate\.ts\), the Execution Fence check of ProbeSlotGuardBackend, and the execution control of the ownership hold and the run watchdog in reference-probe-orchestrator\.ts\./);
  assert.match(ex[5].exceptionScope,/controller\.ts, controller-core\.ts, reference-probe-permit\.ts, run-permit\.ts and execution-gate\.ts are not changed;/);
  assert.match(ex[5].exceptionScope,/Added after the HD-0032 implementation commit a862498; it was not approved in advance\./);
  for(const f of ['controller.ts','controller-core.ts','reference-probe-permit.ts','run-permit.ts','execution-gate.ts'])assert.ok(!ex.some(e=>e.paths.includes(RC+'src/'+f)),f);
  for(const name of [...C6H_ADDED_DENIED,...C5C6_ADDED_DENIED,'runner_agent','controller_trial_slot_source_change','stepped_guest_production_issuance','reference_probe_trusted_clock_binding',
    'reference_probe_trust_anchor_registration','wp_b_golden_or_v1_contract_change','guest_agent_execution','guest_execution','real_lima_transport_execution','vm_lifecycle_execution','network_access','git_push'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(C6H_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','hd_0031_a2_record','c6_hardening_documentation','kiro_development_evidence']);
  for(const item of C6H_ALLOWED)assert.ok(!/(^|_)execution|spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|enable|anchor|golden|accept/.test(item),item);
});
test('HD-0032 C6 hardening (retired): the production switches, execution constants, refusal tests, readiness constant, scripts, lockfile and workflow stay unchanged; the decision records exist',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/candidate-run-orchestrator.ts',"rules.push('candidate_run_executor_not_implemented');"]])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0032.md','HD-0032-A1.md','HD-0031-A2.md','HD-0031.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
});
test('HD-0032 C6 hardening (retired, frozen record) is recognised only as an exact retired copy: no execution, no enablement, no widening, no C5+C6 / C3+C4 fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenC6H()),false);assert.equal(retiredAuthorizationMatches(frozenC6H()),true);
  for(const item of [...C6H_ADDED_DENIED,...C5C6_ADDED_DENIED,'reference_probe_execution','guest_agent_execution','reference_probe_trusted_clock_binding','real_lima_transport_execution','network_access','git_push','probe_gate_code','probe_permit_code'])
    assert.equal(matchesAny(asC6H(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenC6H().implementationDenied)assert.equal(matchesAny(asC6H(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of C6H_ALLOWED)assert.equal(matchesAny(asC6H(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asC6H(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const i of [0,1,2,3,4,5])assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,String(i));
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions=frozenC5C6().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.push(...frozenC5C6().implementationDeniedExceptions);})),false);
  for(const name of [...C6H_ADDED_DENIED,'controller_trial_slot_source_change','stepped_guest_production_issuance','runner_agent','reference_probe_trusted_clock_binding','real_lima_transport_execution','network_access'])
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_run_watchdog_code'],exceptionScope:'x',paths:C6H_PATHS});})),false,name);
  for(const i of [0,1,2,3,4,5]){
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('probe_transport_authority_enablement');})),false,String(i));
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,String(i));
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[i].paths=p.implementationDeniedExceptions[i].paths.slice(1);})),false,String(i));
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[i].denied='real_lima_transport_execution';})),false,String(i));
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**']])
      assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,String(paths));
  }
  for(const extra of ['src/controller.ts','src/controller-core.ts','src/transport-authority.ts','src/run-registry.ts','src/private-ledger-store.ts','src/reference-probe-permit.ts','src/index.ts',
    'src/reference-probe-guest.ts','guest-agent/main.ts','test/stage2b-authority-closure.test.ts','test/transfer-supervision.test.ts','test/boundary.test.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  // HD-0032-A1: the sixth exception admits no further file, allowed item or wider wording, and moving it changes nothing.
  for(const extra of ['src/controller.ts','src/controller-core.ts','src/reference-probe-permit.ts','src/run-permit.ts','src/execution-gate.ts','src/reference-probe-admission.ts','src/async-process-transport.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[5].paths.push(extra);})),false,extra);
  for(const item of ['probe_gate_code','probe_permit_code','probe_trial_slot_source_code','probe_backend_transport_rule_code','probe_staging_origin_binding_code','c5c6_test_amendment'])
    assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[5].exceptionAllowed.push(item);})),false,item);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions[5].exceptionScope=p.implementationDeniedExceptions[5].exceptionScope.replace(' Added after the HD-0032 implementation commit a862498; it was not approved in advance.','');})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.unshift(p.implementationDeniedExceptions.pop());})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationDeniedExceptions.pop();})),false,'the HD-0032 Policy without the sixth is not the recorded one');
  for(const scope of ['REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY','REFERENCE_PROBE_C6_FINAL_HARDENING','REFERENCE_PROBE_WP_D_EXECUTION'])assert.equal(matchesAny(asC6H(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-c5c6-gate-permit-boundary-code-only','reference-probe-c6-final-hardening','reference-probe-wp-d-execution'])assert.equal(matchesAny(asC6H(p=>{p.phase=phase;})),false,phase);
  for(const basis of [C5C6_BASIS,{...C6H_BASIS,authorizedBy:'kiro'},{...C6H_BASIS,approvalRecord:'HD-0031'},{...C6H_BASIS,approvalRecord:'HD-0031-A2'},{...C6H_BASIS,date:'2026-11-17'},
    {...C6H_BASIS,referenceProbeC6HardeningBaselineCommit:'29be5c2c461d4f98a091dc3043964e6fd7d29b13'},{...C6H_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asC6H(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asC6H(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asC6H(p=>{p.implementationAllowed=[...new Set([...C6H_ALLOWED,...C5C6_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_run_timer_binding');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='registry_test_root_rule_change');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/run-registry.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'existing_backend_transport_rule_change',deniedScope:'x',exceptionAllowed:['probe_backend_transport_rule_code'],exceptionScope:'x',paths:[RC+'src/lima-backend.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fromC6H(fn)),'preparation_scope_changed');
});
test('the HD-0032 C6 hardening authorization (with HD-0032-A1) is frozen with a fixed SHA-256 and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_C6H_POLICY)).digest('hex'),FROZEN_C6H_POLICY_SHA256);
  const f=frozenC6H();
  assert.equal(f.phase,'reference-probe-c6-final-hardening-code-only');assert.equal(f.implementationAuthorizationScope,'REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,C6H_BASIS);assert.deepEqual(f.implementationAllowed,C6H_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,...C5C6_ADDED_DENIED,...C6H_ADDED_DENIED]);assert.equal(f.implementationDenied.length,138);
  assert.equal(f.implementationDeniedExceptions.length,6);assert.deepEqual(f.implementationDeniedExceptions[0].paths,C6H_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0032 C6 hardening authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',c6hb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_C6H_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC6H(p=>{p.phase='wp-d-p1-p2-safety-closure-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC6H(p=>{p.implementationAuthorizationScope='WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC6H(p=>{p.implementationDeniedExceptions[0].paths.push(...HA1_PATHS.filter(x=>!p.implementationDeniedExceptions[0].paths.includes(x)));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromC6H(p=>{p.implementationAllowed=[...new Set([...C6H_ALLOWED,...HA1_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with an HD-0032 exception carried over is never accepted either.
  for(const i of [0,1,2,3,4,5])rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenC6H().implementationDeniedExceptions[i]);}),'preparation_scope_changed');
});

// Retired by HD-0034 (frozen fixture tools/prep/fixtures/wp-d-p1-p2-safety-closure-code-only-prep-policy.json):
// WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY (HD-0033, decided by the human on 2026-11-18 at baseline 3cc1f0d).
// 13 Allowed; the 138 earlier denied items unchanged and in order, 2 appended; exactly three path-bound exceptions (code
// only, in production always REFUSED). No registry, ownership journal, Controller, controller-core, transport-authority,
// permit, lima-backend, guest, entry or execution exception.
const HA1_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_ledger_write_seal_code','probe_journal_close_code','probe_fence_attachment_code','probe_fence_identity_code','ha1_unit_tests','ha1_static_boundary_tests','ha1_mutation_tests','ha1_test_amendment','hd_0033_record','ha1_documentation','kiro_development_evidence'];
const HA1_ADDED_DENIED=['ownership_journal_format_or_rule_change','private_ledger_store_change_outside_write_seal'];
const HA1_BASIS={wpDP1P2SafetyClosureBaselineCommit:'3cc1f0d6718570927d49d0641297615c8ef62188',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0033'};
const HA1_PATHS=['src/private-ledger-store.ts','src/reference-probe-orchestrator.ts','src/async-process-transport.ts','test/wp-d-ha1-safety-closure.test.ts','test/reference-probe-c6-hardening.test.ts'].map(p=>RC+p);
const HA1_EXCEPTIONS=[
  ['runner_controller_integration',['probe_ledger_write_seal_code','probe_journal_close_code','probe_fence_attachment_code','probe_fence_identity_code','ha1_unit_tests','ha1_static_boundary_tests','ha1_mutation_tests','ha1_test_amendment'],HA1_PATHS],
  ['reference_probe_production_transport_factory',['probe_fence_attachment_code','probe_fence_identity_code'],[RC+'src/async-process-transport.ts']],
  ['gate_permit_or_controller_change',['probe_ledger_write_seal_code','probe_journal_close_code','probe_fence_identity_code'],[RC+'src/reference-probe-orchestrator.ts']],
];
// HD-0034: the HD-0033 HA-1 authorization (with HD-0033-A1) is retired; these checks run on its frozen fixture (never on
// the live policy).
const FROZEN_HA1_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-p1-p2-safety-closure-code-only-prep-policy.json');
const FROZEN_HA1_POLICY_SHA256='b48228799dad7ec4196efb7a6794947fd245cbba86cfe41e0814d142869cf6c6';
const frozenHA1=()=>JSON.parse(fs.readFileSync(FROZEN_HA1_POLICY,'utf8'));
const ha1b=p=>{const f=frozenHA1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromHA1=fn=>p=>{ha1b(p);fn(p);};
const asHA1=fn=>{const p=frozenHA1();fn(p);return p;};
const NEVER_IN_HA1_PATHS=/(^|\/)controller(-core)?\.ts$|transport-authority(-view)?\.ts$|run-permit\.ts$|execution-gate\.ts$|(^|\/)index\.ts$|reference-probe-guest\.ts$|reference-probe-(plan|binding|authorization|authorization-v2|request|execution-binding|integrity-observation|permit|admission|gate|staging-writer)\.ts$|run-registry\.ts$|ownership-journal\.ts$|lima-backend\.ts$|stepped-guest-agent\.ts$|transfer-scope\.ts$|async-process-supervisor\.ts$|os-process-binding\.ts$|smoke-one|guest-agent\/|candidate-|(^|\/)boundary\.test\.ts$|transfer-supervision\.test\.ts$/;

test('HD-0033 HA-1: the 138 earlier denied items kept in order and 2 appended; 13 allowed; exactly three path-bound exceptions (retired, frozen record); no registry, journal, Controller, permit, backend, guest or execution exception',()=>{
  const p=frozenHA1();const c6h=frozenC6H();
  assert.deepEqual(p.implementationDenied,[...c6h.implementationDenied,...HA1_ADDED_DENIED]);assert.equal(p.implementationDenied.length,140);assert.equal(new Set(p.implementationDenied).size,140);
  for(const d of HA1_ADDED_DENIED)assert.ok(!c6h.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,HA1_ALLOWED);assert.equal(p.implementationAllowed.length,13);for(const a of HA1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,HA1_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,3);
  ex.forEach((e,i)=>{
    const [denied,allowed,paths]=HA1_EXCEPTIONS[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.denied,denied);assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);
    assert.ok(p.implementationDenied.includes(denied),denied);
    assert.deepEqual(e.exceptionAllowed,allowed);for(const a of allowed)assert.ok(HA1_ALLOWED.includes(a),a);
    assert.deepEqual(e.paths,paths);
    assert.match(e.exceptionScope,/^HD-0033 \(WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY\): only /);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed|(?<!no )requests? (is|are) accepted/i.test(e.exceptionScope),denied);
    for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(!NEVER_IN_HA1_PATHS.test(q.slice(RC.length)),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
    if(i>0)for(const q of e.paths)assert.ok(ex[0].paths.includes(q),q);
  });
  assert.match(ex[0].exceptionScope,/The ownership journal, its format and rules, the registry, controller\.ts, controller-core\.ts, transport-authority\.ts, reference-probe-permit\.ts, lima-backend\.ts, backendTransportRule, REAL_GATED, the TEST path and the Smoke provenance are unchanged\. The seal is an in-process control, never a cross-process exclusion\./);
  assert.match(ex[1].exceptionScope,/REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED \(false\) and probe_transport_authority_enablement stay as they are\./);
  assert.match(ex[2].exceptionScope,/the Execution Fence, the staging writer, the run ledger store and the run ownership journal \(closed\), then requests the cancellation and spends an unused permit;/);
  assert.match(ex[2].exceptionScope,/controller\.ts, controller-core\.ts, reference-probe-permit\.ts, run-permit\.ts, execution-gate\.ts, the gate decision, the permit issuance and startProbeRunAsync are unchanged\./);
  for(const f of ['controller.ts','controller-core.ts','reference-probe-permit.ts','run-permit.ts','execution-gate.ts','run-registry.ts','ownership-journal.ts','lima-backend.ts','transport-authority.ts'])assert.ok(!ex.some(e=>e.paths.includes(RC+'src/'+f)),f);
  for(const name of [...HA1_ADDED_DENIED,...C6H_ADDED_DENIED,...C5C6_ADDED_DENIED,'runner_agent','reference_probe_gate_or_permit_wiring','reference_probe_production_staging_writer','reference_probe_nonce_consumption_wiring','controller_trial_slot_source_change',
    'stepped_guest_production_issuance','reference_probe_trusted_clock_binding','reference_probe_trust_anchor_registration','production_private_ledger_write','approved_os_adapter_registration','production_run_timer_binding',
    'wp_b_golden_or_v1_contract_change','guest_agent_execution','guest_execution','real_lima_transport_execution','vm_lifecycle_execution','network_access','git_push'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(HA1_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','hd_0033_record','ha1_documentation','kiro_development_evidence']);
  for(const item of HA1_ALLOWED)assert.ok(!/(^|_)execution|spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|enable|anchor|golden|accept|timer|adapter/.test(item),item);
});
test('HD-0033 HA-1 (retired): the production switches, execution constants, refusal tests, readiness constant, scripts, lockfile and workflow stay unchanged; the decision records exist',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],
    ['src/reference-probe-orchestrator.ts','const NO_APPROVED_ADAPTER = Object.freeze({}) as unknown as AsyncProcessAdapter;'],
    ['src/candidate-run-orchestrator.ts',"rules.push('candidate_run_executor_not_implemented');"]])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0033.md','HD-0032.md','HD-0032-A1.md','HD-0031-A2.md','HD-0031.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
});
test('HD-0033 HA-1 (retired, frozen record) is recognised only as an exact retired copy: no execution, no enablement, no widening, no HD-0032 / C5+C6 fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenHA1()),false);assert.equal(retiredAuthorizationMatches(frozenHA1()),true);
  for(const item of [...HA1_ADDED_DENIED,...C6H_ADDED_DENIED,'reference_probe_execution','guest_agent_execution','reference_probe_trusted_clock_binding','reference_probe_trust_anchor_registration','approved_os_adapter_registration',
    'production_private_ledger_write','real_lima_transport_execution','network_access','git_push','probe_run_watchdog_code','probe_backend_transport_rule_code'])
    assert.equal(matchesAny(asHA1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenHA1().implementationDenied)assert.equal(matchesAny(asHA1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of HA1_ALLOWED)assert.equal(matchesAny(asHA1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asHA1(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asHA1(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asHA1(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const i of [0,1,2])assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,String(i));
  assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions=frozenC6H().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions.push(...frozenC6H().implementationDeniedExceptions);})),false);
  for(const name of [...HA1_ADDED_DENIED,'reference_probe_gate_or_permit_wiring','reference_probe_nonce_consumption_wiring','production_private_ledger_write','runner_agent','reference_probe_trusted_clock_binding','real_lima_transport_execution','network_access'])
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_ledger_write_seal_code'],exceptionScope:'x',paths:HA1_PATHS});})),false,name);
  for(const i of [0,1,2]){
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('probe_transport_authority_enablement');})),false,String(i));
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,String(i));
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace(' Code only: in production this is always REFUSED.','');})),false,String(i));
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].paths=[];})),false,String(i));
    assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].denied='real_lima_transport_execution';})),false,String(i));
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**']])
      assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,String(paths));
  }
  for(const extra of ['src/controller.ts','src/controller-core.ts','src/transport-authority.ts','src/run-registry.ts','src/ownership-journal.ts','src/reference-probe-permit.ts','src/lima-backend.ts','src/index.ts',
    'src/reference-probe-guest.ts','guest-agent/main.ts','test/stage2b-authority-closure.test.ts','test/transfer-supervision.test.ts','test/boundary.test.ts','test/support/reference-probe-c5c6-fixtures.ts'].map(p=>RC+p))
    for(const i of [0,1,2])assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  assert.equal(matchesAny(asHA1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' The seal is an in-process control, never a cross-process exclusion.','');})),false);
  for(const scope of ['REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY','WP_D_P1_P2_SAFETY_CLOSURE','REFERENCE_PROBE_WP_D_EXECUTION'])assert.equal(matchesAny(asHA1(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['reference-probe-c6-final-hardening-code-only','wp-d-p1-p2-safety-closure','reference-probe-wp-d-execution'])assert.equal(matchesAny(asHA1(p=>{p.phase=phase;})),false,phase);
  for(const basis of [C6H_BASIS,{...HA1_BASIS,authorizedBy:'kiro'},{...HA1_BASIS,approvalRecord:'HD-0032'},{...HA1_BASIS,approvalRecord:'HD-0032-A1'},{...HA1_BASIS,date:'2026-11-17'},
    {...HA1_BASIS,wpDP1P2SafetyClosureBaselineCommit:'a862498ef6703cc7e37c079f233d048bbcf3d71f'},{...HA1_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asHA1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asHA1(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asHA1(p=>{p.implementationAllowed=[...new Set([...HA1_ALLOWED,...C6H_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_run_timer_binding');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='ownership_journal_format_or_rule_change');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/ownership-journal.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'production_private_ledger_write',deniedScope:'x',exceptionAllowed:['probe_ledger_write_seal_code'],exceptionScope:'x',paths:[RC+'src/private-ledger-store.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fromHA1(fn)),'preparation_scope_changed');
});
test('the HD-0033 HA-1 authorization (with HD-0033-A1) is frozen with a fixed SHA-256 (the exact bytes of the HD-0033 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_HA1_POLICY)).digest('hex'),FROZEN_HA1_POLICY_SHA256);
  const f=frozenHA1();
  assert.equal(f.phase,'wp-d-p1-p2-safety-closure-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,HA1_BASIS);assert.deepEqual(f.implementationAllowed,HA1_ALLOWED);
  assert.deepEqual(f.implementationDenied,[...CG_DENIED,...RI_ADDED_DENIED,...RV_ADDED_DENIED,...RP_ADDED_DENIED,...C2_ADDED_DENIED,...C3C4_ADDED_DENIED,...C5C6_ADDED_DENIED,...C6H_ADDED_DENIED,...HA1_ADDED_DENIED]);assert.equal(f.implementationDenied.length,140);
  assert.equal(f.implementationDeniedExceptions.length,3);assert.deepEqual(f.implementationDeniedExceptions[0].paths,HA1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0033 HA-1 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',ha1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_HA1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromHA1(p=>{p.phase='wp-d-unified-readiness-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromHA1(p=>{p.implementationAuthorizationScope='WP_D_UNIFIED_READINESS_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromHA1(p=>{p.implementationDeniedExceptions[0].paths.push(...UR_PATHS.filter(x=>!p.implementationDeniedExceptions[0].paths.includes(x)));})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromHA1(p=>{p.implementationAllowed=[...new Set([...HA1_ALLOWED,...UR_ALLOWED])];})),'preparation_scope_changed');
  // The live scope with an HD-0033 exception carried over is never accepted either.
  for(const i of [0,1,2])rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenHA1().implementationDeniedExceptions[i]);}),'preparation_scope_changed');
});

// Retired by HD-0035 (frozen fixture tools/prep/fixtures/wp-d-unified-readiness-code-only-prep-policy.json):
// WP_D_UNIFIED_READINESS_CODE_ONLY (HD-0034, decided by the human on 2026-11-18 at baseline a79bbbb).
// 17 Allowed; the 140 earlier denied items unchanged and in order, 8 appended; exactly two path-bound exceptions
// (runner_controller_integration and gate_permit_or_controller_change; code only, in production always REFUSED). No
// clock, timer, staging, adapter, trust anchor, registry, journal, Controller, permit, gate, guest, entry or execution
// exception.
const UR_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_production_config_code','probe_runtime_archive_offline_check_code','probe_trust_anchor_validation_code',
  'probe_execution_harness_core_code','probe_evidence_manifest_code','probe_evidence_audit_code','probe_recovery_state_machine_code','probe_watchdog_decision_code','readiness_unit_tests',
  'readiness_static_boundary_tests','readiness_mutation_tests','readiness_test_amendment','hd_0034_record','readiness_documentation','kiro_development_evidence'];
const UR_ADDED_DENIED=['production_binding_last_mile','isolated_module_rule_change','execution_harness_cli','external_watchdog_os_binding','automatic_recovery_with_unverified_ownership',
  'reference_probe_evidence_promotion_to_measured','evidence_publication','guest_reference_probe_flag_change'];
const UR_BASIS={wpDUnifiedReadinessBaselineCommit:'a79bbbbff2ae264790c9ac85b1e10760a6af81c4',authorizedBy:'human',date:'2026-11-18',approvalRecord:'HD-0034'};
const UR_PATHS=[...['production-config','runtime-archive','trust-anchor','execution-harness','evidence-manifest','evidence-audit','recovery','watchdog'].map(m=>`src/reference-probe-${m}.ts`),
  'src/testing/reference-probe-readiness-for-tests.ts','src/reference-probe-orchestrator.ts',
  ...['production-config','runtime-archive','trust-anchor','execution-harness','evidence-manifest','evidence-audit','recovery-watchdog','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts','test/reference-probe-c3c4-boundary.test.ts','test/reference-probe-c5c6-boundary.test.ts'].map(p=>RC+p);
const UR_CODE_ITEMS=['probe_production_config_code','probe_runtime_archive_offline_check_code','probe_trust_anchor_validation_code','probe_execution_harness_core_code','probe_evidence_manifest_code',
  'probe_evidence_audit_code','probe_recovery_state_machine_code','probe_watchdog_decision_code'];
const UR_EXCEPTIONS=[
  ['runner_controller_integration',[...UR_CODE_ITEMS,'readiness_unit_tests','readiness_static_boundary_tests','readiness_mutation_tests','readiness_test_amendment'],UR_PATHS],
  ['gate_permit_or_controller_change',['probe_production_config_code','probe_execution_harness_core_code'],[RC+'src/reference-probe-orchestrator.ts']],
];
// HD-0035: the HD-0034 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_UR_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-unified-readiness-code-only-prep-policy.json');
const FROZEN_UR_POLICY_SHA256='882d515314b98bc68269317f29d6277efc7aaa0b2fe3901c91a8e7128e375553';
const frozenUR=()=>JSON.parse(fs.readFileSync(FROZEN_UR_POLICY,'utf8'));
const urb=p=>{const f=frozenUR();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromUR=fn=>p=>{urb(p);fn(p);};
const asUR=fn=>{const p=frozenUR();fn(p);return p;};
const NEVER_IN_UR_PATHS=/(^|\/)controller(-core)?\.ts$|transport-authority(-view)?\.ts$|run-permit\.ts$|execution-gate\.ts$|(^|\/)index\.ts$|reference-probe-guest\.ts$|reference-probe-(plan|binding|authorization|authorization-v2|request|execution-binding|integrity-observation|permit|admission|gate|staging-writer)\.ts$|run-registry\.ts$|ownership-journal\.ts$|private-ledger-store\.ts$|lima-backend\.ts$|async-process-transport\.ts$|async-process-supervisor\.ts$|stepped-guest-agent\.ts$|transfer-scope\.ts$|os-process-binding\.ts$|os-clock-timer\.ts$|host-clock(-source)?\.ts$|vm-config-writer\.ts$|smoke-one|guest-agent\/|candidate-|(^|\/)boundary\.test\.ts$|transfer-supervision\.test\.ts$|reference-probe-orchestrator-for-tests\.ts$/;

test('HD-0034 Unified Readiness (retired, frozen record): the 140 earlier denied items kept in order and 8 appended; 17 allowed; exactly two path-bound exceptions; no clock, timer, staging, adapter, anchor, registry, Controller, permit, gate, guest or execution exception',()=>{
  const p=frozenUR();const ha1=frozenHA1();
  assert.deepEqual(p.implementationDenied,[...ha1.implementationDenied,...UR_ADDED_DENIED]);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  for(const d of UR_ADDED_DENIED)assert.ok(!ha1.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,UR_ALLOWED);assert.equal(p.implementationAllowed.length,17);for(const a of UR_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,UR_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,2);
  ex.forEach((e,i)=>{
    const [denied,allowed,paths]=UR_EXCEPTIONS[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.denied,denied);assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);
    assert.ok(p.implementationDenied.includes(denied),denied);
    assert.deepEqual(e.exceptionAllowed,allowed);for(const a of allowed)assert.ok(UR_ALLOWED.includes(a),a);
    assert.deepEqual(e.paths,paths);
    assert.match(e.exceptionScope,/^HD-0034 \(WP_D_UNIFIED_READINESS_CODE_ONLY\): only /);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
    assert.ok(!/execut(e|ion) (is|are) (allowed|authorized)|network access is allowed|(?<!no )requests? (is|are) accepted/i.test(e.exceptionScope),denied);
    for(const q of e.paths){assert.ok(q.startsWith(RC),q);const rel=q.slice(RC.length);assert.ok(!NEVER_IN_UR_PATHS.test(rel),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
    if(i>0)for(const q of e.paths)assert.ok(ex[0].paths.includes(q),q);
  });
  assert.match(ex[0].exceptionScope,/No real clock, timer, adapter, VM config writer, fact port, staging write, signal, kill, VM deletion, lock release, trust anchor or key is bound, registered or generated;/);
  assert.match(ex[0].exceptionScope,/boundary\.test\.ts and the package entry are unchanged\. Evidence of a TEST run is SYNTHETIC_PIPELINE, never Measured; the Human Final Review is never completed by code\./);
  assert.match(ex[1].exceptionScope,/only the read-only export referenceProbeProductionPreconditionRules in reference-probe-orchestrator\.ts/);
  assert.match(ex[1].exceptionScope,/runReferenceProbeCore, executeReferenceProbe, the production capabilities, the gate decision, the permit issuance, startProbeRunAsync, controller\.ts, controller-core\.ts, reference-probe-gate\.ts, reference-probe-permit\.ts, run-permit\.ts and execution-gate\.ts are unchanged\./);
  for(const f of ['controller.ts','controller-core.ts','reference-probe-permit.ts','reference-probe-gate.ts','run-permit.ts','execution-gate.ts','run-registry.ts','ownership-journal.ts','private-ledger-store.ts','lima-backend.ts',
    'transport-authority.ts','async-process-transport.ts','os-process-binding.ts','os-clock-timer.ts','host-clock-source.ts','vm-config-writer.ts','reference-probe-authorization-v2.ts','reference-probe-staging-writer.ts','index.ts'])
    assert.ok(!ex.some(e=>e.paths.includes(RC+'src/'+f)),f);
  assert.ok(!ex.some(e=>e.paths.includes(RC+'test/boundary.test.ts')),'boundary.test.ts');
  // The clock, timer, staging write and every other execution item stay denied without an exception.
  for(const name of [...UR_ADDED_DENIED,...HA1_ADDED_DENIED,...C6H_ADDED_DENIED,...C5C6_ADDED_DENIED,'reference_probe_trusted_clock_binding','production_run_timer_binding','reference_probe_production_staging_writer',
    'probe_staging_write_authorization_change','reference_probe_production_transport_factory','reference_probe_gate_or_permit_wiring','reference_probe_nonce_consumption_wiring','reference_probe_trust_anchor_registration',
    'approved_os_adapter_registration','production_private_ledger_write','production_vm_config_write','trusted_wall_clock_enablement','trust_anchor_or_signing_key_generation','actual_process_signal_delivery',
    'real_os_binding_execution_enablement','os_lifecycle_harness_execution_enablement','measured_evidence_generation_or_change','synthetic_evidence_promotion_to_measured','public_verification_summary_generation',
    'sharing','reference_probe_execution','reference_probe_operation_enablement','guest_reference_request_acceptance','guest_agent_execution','guest_execution','real_lima_transport_execution','vm_lifecycle_execution',
    'network_access','node_runtime_download','kiro_initiated_execution','git_push','pr_merge','wp_b_golden_or_v1_contract_change','registry_test_root_rule_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  const exItems=new Set(ex.flatMap(x=>x.exceptionAllowed));
  assert.deepEqual(UR_ALLOWED.filter(x=>!exItems.has(x)),['authorization_policy_migration','previous_policy_freezing','hd_0034_record','readiness_documentation','kiro_development_evidence']);
  for(const item of UR_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|enable|golden|accept|timer|adapter|binding|registration|signal|kill|permission|grant|cli/.test(item),item);
});
test('HD-0034 Unified Readiness (retired): the production switches, execution constants, trust anchors, production wiring, refusal tests, readiness constant, scripts, lockfile and workflow stay unchanged; the decision records exist',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],
    ['src/reference-probe-orchestrator.ts','const NO_APPROVED_ADAPTER = Object.freeze({}) as unknown as AsyncProcessAdapter;'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-recovery.ts','export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;'],
    ['src/candidate-run-orchestrator.ts',"rules.push('candidate_run_executor_not_implemented');"]])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [f,h] of [RV_REFUSAL_BOUNDARY_TEST,RV_ENTRY_ADMISSION_TEST])assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex'),h,f);
  assert.ok(fs.readFileSync(path.join(ROOT,'packages/runner-controller/src/runtime-validation-readiness.ts'),'utf8').includes("export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;"));
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0034.md','HD-0033.md','HD-0033-A1.md','HD-0032.md','HD-0032-A1.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-d-unified-readiness-implementation.md')));
});
test('HD-0034 Unified Readiness (retired, frozen record) is recognised only as an exact retired copy: no execution, no binding, no widening, no HD-0033 fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenUR()),false);assert.equal(retiredAuthorizationMatches(frozenUR()),true);
  for(const item of [...UR_ADDED_DENIED,...HA1_ADDED_DENIED,'reference_probe_execution','guest_agent_execution','reference_probe_trusted_clock_binding','production_run_timer_binding','reference_probe_production_staging_writer',
    'reference_probe_trust_anchor_registration','approved_os_adapter_registration','production_private_ledger_write','real_lima_transport_execution','network_access','git_push','probe_ledger_write_seal_code','probe_fence_identity_code'])
    assert.equal(matchesAny(asUR(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenUR().implementationDenied)assert.equal(matchesAny(asUR(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of UR_ALLOWED)assert.equal(matchesAny(asUR(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asUR(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asUR(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asUR(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const i of [0,1])assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,String(i));
  assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions=frozenHA1().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions.push(...frozenHA1().implementationDeniedExceptions);})),false);
  for(const name of [...UR_ADDED_DENIED,'reference_probe_trusted_clock_binding','production_run_timer_binding','reference_probe_production_staging_writer','reference_probe_gate_or_permit_wiring',
    'reference_probe_nonce_consumption_wiring','reference_probe_production_transport_factory','production_private_ledger_write','real_lima_transport_execution','network_access'])
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_production_config_code'],exceptionScope:'x',paths:UR_PATHS});})),false,name);
  for(const i of [0,1]){
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('probe_transport_authority_enablement');})),false,String(i));
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].exceptionScope+=' And anything else.';})),false,String(i));
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace(' Code only: in production this is always REFUSED.','');})),false,String(i));
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].paths=[];})),false,String(i));
    assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].denied='real_lima_transport_execution';})),false,String(i));
    for(const paths of [['**'],['packages/**'],['packages/runner-controller/**'],['packages/runner-controller/src/**']])
      assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].paths=paths;})),false,String(paths));
  }
  for(const extra of ['src/controller.ts','src/controller-core.ts','src/transport-authority.ts','src/run-registry.ts','src/ownership-journal.ts','src/reference-probe-permit.ts','src/reference-probe-gate.ts','src/lima-backend.ts',
    'src/index.ts','src/os-clock-timer.ts','src/host-clock-source.ts','src/vm-config-writer.ts','src/reference-probe-authorization-v2.ts','guest-agent/main.ts','test/boundary.test.ts','test/support/reference-probe-c5c6-fixtures.ts'].map(p=>RC+p))
    for(const i of [0,1])assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  assert.equal(matchesAny(asUR(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' Evidence of a TEST run is SYNTHETIC_PIPELINE, never Measured; the Human Final Review is never completed by code.','');})),false);
  for(const scope of ['WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY','WP_D_UNIFIED_READINESS','REFERENCE_PROBE_WP_D_EXECUTION'])assert.equal(matchesAny(asUR(p=>{p.implementationAuthorizationScope=scope;})),false,scope);
  for(const phase of ['wp-d-p1-p2-safety-closure-code-only','wp-d-unified-readiness','reference-probe-wp-d-execution'])assert.equal(matchesAny(asUR(p=>{p.phase=phase;})),false,phase);
  for(const basis of [HA1_BASIS,{...UR_BASIS,authorizedBy:'kiro'},{...UR_BASIS,approvalRecord:'HD-0033'},{...UR_BASIS,approvalRecord:'HD-0033-A1'},{...UR_BASIS,date:'2026-11-17'},
    {...UR_BASIS,wpDUnifiedReadinessBaselineCommit:'3cc1f0d6718570927d49d0641297615c8ef62188'},{...UR_BASIS,authorizedBy:PENDING_BY}])
    assert.equal(matchesAny(asUR(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asUR(p=>{p.productImplementationAuthorized=false;})),false);
  assert.equal(matchesAny(asUR(p=>{p.implementationAllowed=[...new Set([...UR_ALLOWED,...HA1_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('reference_probe_trusted_clock_binding');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{delete p.implementationDeniedExceptions;},p=>{p.implementationDeniedExceptions[0].paths.push(RC+'test/boundary.test.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'production_run_timer_binding',deniedScope:'x',exceptionAllowed:['probe_production_config_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-orchestrator.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fromUR(fn)),'preparation_scope_changed');
});
test('the HD-0034 Unified Readiness authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0034 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_UR_POLICY)).digest('hex'),FROZEN_UR_POLICY_SHA256);
  const f=frozenUR();
  assert.equal(f.phase,'wp-d-unified-readiness-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_UNIFIED_READINESS_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,UR_BASIS);assert.deepEqual(f.implementationAllowed,UR_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,2);assert.deepEqual(f.implementationDeniedExceptions[0].paths,UR_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0034 Unified Readiness authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',urb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_UR_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUR(p=>{p.phase='wp-d-evidence-trust-boundary-closure-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUR(p=>{p.implementationAuthorizationScope='WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromUR(p=>{p.implementationAllowed=[...new Set([...UR_ALLOWED,...ETB_ALLOWED])];})),'preparation_scope_changed');
  for(const i of [0,1])rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenUR().implementationDeniedExceptions[i]);}),'preparation_scope_changed');
});

// Retired by HD-0036-A (frozen fixture tools/prep/fixtures/wp-d-evidence-trust-boundary-closure-code-only-prep-policy.json):
// WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY (HD-0035, decided by the human on 2026-11-19 at baseline
// f153f8e; HD-0035-A1 decided after the stop, not in advance). 11 Allowed; the 148 earlier denied items unchanged and in
// order, none appended; exactly one path-bound exception (runner_controller_integration; code only, in production always
// REFUSED) over the four fixed files and their five tests.
const ETB_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_execution_error_evidence_code','probe_vm_identity_audit_code','probe_trust_anchor_validity_code',
  'probe_trust_anchor_candidate_binding_code','evidence_trust_closure_tests','evidence_trust_closure_mutation_tests','evidence_trust_closure_test_amendment','hd_0035_record','kiro_development_evidence'];
const ETB_BASIS={wpDEvidenceTrustBoundaryClosureBaselineCommit:'f153f8e4461db51908a53e27e0a378648361ee01',authorizedBy:'human',date:'2026-11-19',approvalRecord:'HD-0035'};
const ETB_PATHS=[...['execution-harness','evidence-manifest','evidence-audit','trust-anchor'].map(m=>`src/reference-probe-${m}.ts`),
  ...['execution-harness','evidence-manifest','evidence-audit','trust-anchor','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`)].map(p=>RC+p);
// HD-0036-A: the HD-0035 authorization is retired; these checks run on its frozen fixture (never on the live policy).
const FROZEN_ETB_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-evidence-trust-boundary-closure-code-only-prep-policy.json');
const FROZEN_ETB_POLICY_SHA256='74aed213954fe783fc887aabacf9639c1f5c6b984fc7aa949b7b115f9901c688';
const frozenETB=()=>JSON.parse(fs.readFileSync(FROZEN_ETB_POLICY,'utf8'));
const etbb=p=>{const f=frozenETB();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromETB=fn=>p=>{etbb(p);fn(p);};
const asETB=fn=>{const p=frozenETB();fn(p);return p;};

test('HD-0035 Evidence & Trust Boundary Closure (retired, frozen record): the 148 denied items unchanged and in order (none appended); 11 allowed; exactly one path-bound exception over the four files and five tests; no other exception',()=>{
  const p=frozenETB();const ur=frozenUR();
  assert.deepEqual(p.implementationDenied,ur.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,ETB_ALLOWED);for(const a of ETB_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,ETB_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,['probe_execution_error_evidence_code','probe_vm_identity_audit_code','probe_trust_anchor_validity_code','probe_trust_anchor_candidate_binding_code',
    'evidence_trust_closure_tests','evidence_trust_closure_mutation_tests','evidence_trust_closure_test_amendment']);
  assert.deepEqual(e.paths,ETB_PATHS);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(!NEVER_IN_UR_PATHS.test(q.slice(RC.length)),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  assert.ok(!e.paths.some(q=>/lima-command\.ts$|reference-probe-orchestrator\.ts$|production-config|runtime-archive|recovery|watchdog/.test(q)),'only the four fixed files');
  assert.match(e.exceptionScope,/^HD-0035 \(WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY\): only the four audit fixes: /);
  assert.match(e.exceptionScope,/HD-0035-A1 \(decided after the stop, not in advance\) added the manifest file, the harness test expectation for an exception and the one import entry of the boundary test\./);
  assert.match(e.exceptionScope,/lima-command\.ts, the orchestrator, the registry, the ownership journal, the ledger store, the gate, the permit, the Controller, boundary\.test\.ts and the package entry are unchanged; no trust anchor is registered and no key is generated\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of ['gate_permit_or_controller_change','reference_probe_trusted_clock_binding','production_run_timer_binding','reference_probe_production_staging_writer','reference_probe_trust_anchor_registration',
    'trust_anchor_or_signing_key_generation','automatic_recovery_with_unverified_ownership','reference_probe_evidence_promotion_to_measured','evidence_publication','isolated_module_rule_change',
    'production_binding_last_mile','real_lima_transport_execution','vm_lifecycle_execution','guest_execution','network_access','git_push','measured_evidence_generation_or_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  // vm_identity_audit is a comparison of evidence only; any VM operation name stays refused.
  for(const item of ETB_ALLOWED)assert.ok(!/spawn|lima|vm_(lifecycle|creat|start|delet|exec|config)|network|download|measured|shar|publish|packag|push|merge|key|clock|flag|enable|golden|accept|timer|adapter|binding_last|registration|signal|kill|permission|grant|cli/.test(item),item);
});
test('HD-0035 (retired): the production switches, execution constants, trust anchors, production wiring, scripts, lockfile and workflow stay unchanged; the decision records exist',()=>{
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-recovery.ts','export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0035.md','HD-0035-A1.md','HD-0034.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
});
test('HD-0035 (retired, frozen record) is recognised only as an exact retired copy: no execution, no widening, no new denied item, no HD-0034 fallback',t=>{
  assert.equal(authorizationMatchesPolicy(frozenETB()),false);assert.equal(retiredAuthorizationMatches(frozenETB()),true);
  for(const item of ['reference_probe_execution','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','gate_permit_or_controller_change','probe_production_config_code','network_access','git_push'])
    assert.equal(matchesAny(asETB(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of frozenETB().implementationDenied)assert.equal(matchesAny(asETB(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of ETB_ALLOWED)assert.equal(matchesAny(asETB(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asETB(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asETB(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asETB(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asETB(p=>{p.implementationDeniedExceptions=frozenUR().implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asETB(p=>{p.implementationDeniedExceptions.push(frozenUR().implementationDeniedExceptions[1]);})),false);
  for(const extra of ['src/lima-command.ts','src/reference-probe-orchestrator.ts','src/reference-probe-production-config.ts','src/reference-probe-recovery.ts','src/run-registry.ts','test/boundary.test.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asETB(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asETB(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' HD-0035-A1 (decided after the stop, not in advance) added the manifest file, the harness test expectation for an exception and the one import entry of the boundary test.','');})),false);
  for(const phase of ['wp-d-unified-readiness-code-only','wp-d-evidence-trust-boundary-closure'])assert.equal(matchesAny(asETB(p=>{p.phase=phase;})),false,phase);
  for(const basis of [UR_BASIS,{...ETB_BASIS,authorizedBy:'kiro'},{...ETB_BASIS,approvalRecord:'HD-0035-A1'},{...ETB_BASIS,approvalRecord:'HD-0034'},{...ETB_BASIS,wpDEvidenceTrustBoundaryClosureBaselineCommit:'a79bbbbff2ae264790c9ac85b1e10760a6af81c4'}])
    assert.equal(matchesAny(asETB(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asETB(p=>{p.implementationAllowed=[...new Set([...ETB_ALLOWED,...UR_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('reference_probe_trust_anchor_registration');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='evidence_publication');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/lima-command.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';}])
    rejects(t,d=>update(d,'prep-policy.json',fromETB(fn)),'preparation_scope_changed');
});
test('the HD-0035 Evidence & Trust Boundary Closure authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0035 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_ETB_POLICY)).digest('hex'),FROZEN_ETB_POLICY_SHA256);
  const f=frozenETB();
  assert.equal(f.phase,'wp-d-evidence-trust-boundary-closure-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,ETB_BASIS);assert.deepEqual(f.implementationAllowed,ETB_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,ETB_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0035 Evidence & Trust Boundary Closure authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',etbb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_ETB_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromETB(p=>{p.phase='wp-d-production-readiness-core-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromETB(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromETB(p=>{p.implementationAllowed=[...new Set([...ETB_ALLOWED,...PRC_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenETB().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PRC_ALLOWED,...ETB_ALLOWED])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY (HD-0036-A with HD-0036-A1, decided by the human on 2026-11-19
// at baseline 3db4dd4). 18 Allowed; the 148 earlier denied items unchanged and in order, none appended; exactly one
// path-bound exception (runner_controller_integration; code only, in production always REFUSED) over the 14 decision
// modules, the 8 new tests, the readiness import allowlist and the WP-B boundary test module names. WP-2 (production
// bindings) is HD-0036-B: none of its items has an exception.
const PRC_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_evidence_boundary_closure_code','probe_time_guard_core_code','probe_heartbeat_core_code',
  'probe_evidence_store_core_code','probe_root_rule_deduplication_code','probe_runtime_attestation_code','probe_trust_anchor_preparation_code','probe_authorization_inspect_code',
  'probe_os_identity_decision_code','probe_watchdog_driver_decision_code','production_readiness_core_tests','production_readiness_core_mutation_tests',
  'production_readiness_core_test_amendment','hd_0036_a_record','production_readiness_core_documentation','kiro_development_evidence'];
const PRC_EXCEPTION_ALLOWED=['probe_evidence_boundary_closure_code','probe_time_guard_core_code','probe_heartbeat_core_code','probe_evidence_store_core_code','probe_root_rule_deduplication_code',
  'probe_runtime_attestation_code','probe_trust_anchor_preparation_code','probe_authorization_inspect_code','probe_os_identity_decision_code','probe_watchdog_driver_decision_code',
  'production_readiness_core_tests','production_readiness_core_mutation_tests','production_readiness_core_test_amendment'];
const PRC_BASIS={wpDProductionReadinessCoreBaselineCommit:'3db4dd498b9d1b5d3ce0a7353eadfc50961c8dbd',authorizedBy:'human',date:'2026-11-19',approvalRecord:'HD-0036-A'};
const PRC_NEW_MODULES=['time-guard','heartbeat','evidence-store','runtime-attestation','authorization-inspect','process-identity','watchdog-driver'];
const PRC_PATHS=[...['evidence-audit','execution-harness','production-config','runtime-archive','trust-anchor','recovery','watchdog',...PRC_NEW_MODULES].map(m=>`src/reference-probe-${m}.ts`),
  ...['p2-closure','time-guard','heartbeat','evidence-store','runtime-attestation','authorization-inspect','process-identity','watchdog-driver','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts',
  // HD-0036-A3 (after the HD-0036-A2 stop): two existing tests, paths only.
  'test/wp-d-evidence-audit.test.ts','test/wp-d-execution-harness.test.ts'].map(p=>RC+p);
// The HD-0036-B items (WP-2) and every other forbidden exception of HD-0036-A section 5.
const PRC_FORBIDDEN_EXCEPTIONS=['production_binding_last_mile','isolated_module_rule_change','reference_probe_trusted_clock_binding','production_run_timer_binding','external_watchdog_os_binding',
  'gate_permit_or_controller_change'];
const isPRCLive=()=>livePolicy().phase==='wp-d-production-readiness-core-code-only';
const asPRC=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-A Production Readiness Core: the 148 denied items unchanged and in order (none appended); 18 allowed; exactly one path-bound exception; none of the six forbidden exceptions',()=>{
  if(!isPRCLive())return; // only while this scope is live
  const p=livePolicy();const etb=frozenETB();
  assert.deepEqual(p.implementationDenied,etb.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationDenied,frozenUR().implementationDenied);
  assert.deepEqual(p.implementationAllowed,PRC_ALLOWED);assert.equal(p.implementationAllowed.length,18);for(const a of PRC_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PRC_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PRC_EXCEPTION_ALLOWED);for(const a of e.exceptionAllowed)assert.ok(PRC_ALLOWED.includes(a),a);
  assert.deepEqual(PRC_ALLOWED.filter(x=>!e.exceptionAllowed.includes(x)),['authorization_policy_migration','previous_policy_freezing','hd_0036_a_record','production_readiness_core_documentation','kiro_development_evidence']);
  assert.deepEqual(e.paths,PRC_PATHS);assert.equal(e.paths.length,26);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(!NEVER_IN_UR_PATHS.test(q.slice(RC.length)),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  assert.ok(!e.paths.some(q=>/lima-command\.ts$|reference-probe-orchestrator\.ts$|reference-probe-evidence-manifest\.ts$|production-bindings|(^|\/)boundary\.test\.ts$|index\.ts$|testing\//.test(q)),'no WP-2, orchestrator, lima-command, entry or ISOLATED rule file');
  assert.match(e.exceptionScope,/^HD-0036-A with HD-0036-A1 \(WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY\): pure decision code over injected ports and fakes only: /);
  assert.match(e.exceptionScope,/a VM stop is NOT_IMPLEMENTED and goes to the Human Gate/);
  assert.match(e.exceptionScope,/lima-command\.ts, the orchestrator, the registry, the ownership journal, the ledger store, the gate, the permit, the Controller, boundary\.test\.ts and the package entry are unchanged; no production binding, no file system writer, no clock or timer binding, no OS operation, no trust anchor registration and no key generation; WP-2 is HD-0036-B\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PRC_FORBIDDEN_EXCEPTIONS,'reference_probe_production_staging_writer','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_process_signal_delivery',
    'actual_os_process_lifecycle_testing','os_process_binding_execution','automatic_recovery_with_unverified_ownership','reference_probe_evidence_promotion_to_measured','evidence_publication',
    'real_lima_transport_execution','vm_lifecycle_execution','lima_invocation','child_process_spawn','guest_execution','network_access','node_runtime_download','git_push','pr_merge',
    'measured_evidence_generation_or_change','production_capability_enablement','trusted_wall_clock_enablement','real_os_binding_execution_enablement'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PRC_ALLOWED)assert.ok(!/spawn|lima|vm_(lifecycle|creat|start|stop|delet|exec|config)|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|accept|adapter|binding|registration|signal|kill|permission|grant|cli/.test(item),item);
});
test('HD-0036-A: the production switches, execution constants, trust anchors, production wiring, scripts, lockfile and workflow stay unchanged; the decision records and the design exist',()=>{
  if(!isPRCLive())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-recovery.ts','export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/lima-command.ts',"export const LIMA_OPERATIONS = Object.freeze(['version', 'list', 'create', 'start', 'delete'] as const);"],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  assert.ok(!fs.existsSync(path.join(ROOT,RC,'src/reference-probe-production-bindings.ts')),'WP-2 (HD-0036-B) is not implemented');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0036-A.md','HD-0035.md','HD-0035-A1.md','HD-0035-A2.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-d-production-readiness-core-implementation.md')));
});
test('HD-0036-A authorization is accepted only as an exact match: no WP-2, no execution, no widening, no new denied item, no HD-0035 fallback',t=>{
  if(!isPRCLive())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','production_binding_last_mile','reference_probe_trusted_clock_binding',
    'production_run_timer_binding','external_watchdog_os_binding','isolated_module_rule_change','gate_permit_or_controller_change','network_access','git_push','probe_production_bindings_code'])
    assert.equal(matchesAny(asPRC(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPRC(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PRC_ALLOWED)assert.equal(matchesAny(asPRC(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPRC(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPRC(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPRC(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPRC(p=>{p.implementationDeniedExceptions=frozenETB().implementationDeniedExceptions;})),false);
  for(const name of PRC_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPRC(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_evidence_boundary_closure_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-orchestrator.ts']});})),false,name);
  for(const extra of ['src/lima-command.ts','src/reference-probe-orchestrator.ts','src/reference-probe-production-bindings.ts','src/reference-probe-evidence-manifest.ts','src/run-registry.ts','src/index.ts',
    'test/boundary.test.ts','src/testing/reference-probe-readiness-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPRC(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asPRC(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' WP-2 is HD-0036-B.','');})),false);
  for(const phase of ['wp-d-evidence-trust-boundary-closure-code-only','wp-d-production-readiness-core','wp-d-production-readiness-core-b'])assert.equal(matchesAny(asPRC(p=>{p.phase=phase;})),false,phase);
  for(const basis of [ETB_BASIS,{...PRC_BASIS,authorizedBy:'kiro'},{...PRC_BASIS,approvalRecord:'HD-0036-A1'},{...PRC_BASIS,approvalRecord:'HD-0036-B'},{...PRC_BASIS,approvalRecord:'HD-0035'},
    {...PRC_BASIS,wpDProductionReadinessCoreBaselineCommit:'f153f8e4461db51908a53e27e0a378648361ee01'}])
    assert.equal(matchesAny(asPRC(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPRC(p=>{p.implementationAllowed=[...new Set([...PRC_ALLOWED,...ETB_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'test/boundary.test.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'external_watchdog_os_binding',deniedScope:'x',exceptionAllowed:['probe_watchdog_driver_decision_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-watchdog-driver.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by HD-0036-B1: the HD-0036-A Production Readiness Core authorization, frozen byte-identical to prep-policy.json
// at 54d1f82 (the accepted HEAD of HD-0036-A3).
const FROZEN_PRC_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-readiness-core-code-only-prep-policy.json');
const FROZEN_PRC_POLICY_SHA256='33b11e1d595e411d0255159e63ba8fc6049e290f096d1f92857942284dd8ebf3';
const frozenPRC=()=>JSON.parse(fs.readFileSync(FROZEN_PRC_POLICY,'utf8'));
const prcb=p=>{const f=frozenPRC();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPRC=fn=>p=>{prcb(p);fn(p);};
test('the HD-0036-A Production Readiness Core authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0036-A3 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PRC_POLICY)).digest('hex'),FROZEN_PRC_POLICY_SHA256);
  const f=frozenPRC();
  assert.equal(f.phase,'wp-d-production-readiness-core-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PRC_BASIS);assert.deepEqual(f.implementationAllowed,PRC_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PRC_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-A Production Readiness Core authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',prcb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PRC_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPRC(p=>{p.phase='wp-d-production-binding-b1-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPRC(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B1_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPRC(p=>{p.implementationAllowed=[...new Set([...PRC_ALLOWED,...PB1_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPRC().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PB1_ALLOWED,...PRC_ALLOWED])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_BINDING_B1_CODE_ONLY (HD-0036-B1 with HD-0036-B1-A1, decided by the human on 2026-11-19
// at baseline 54d1f82). 16 Allowed; the 148 earlier denied items unchanged and in order, none appended; exactly one
// path-bound exception (runner_controller_integration; code only, in production always REFUSED) over the 9 B1 src files,
// the 9 B1 tests, the WP-B boundary test module names and (HD-0036-B1-A1) the C5 / C6 boundary test. B2 to B4 have none.
const PB1_ALLOWED=['authorization_policy_migration','previous_policy_freezing','probe_production_preflight_unification_code','probe_executable_identity_core_code',
  'probe_evidence_store_port_v2_code','probe_watchdog_capability_separation_code','probe_watchdog_verified_ownership_code','probe_process_identity_record_core_code',
  'probe_audit_executable_identity_code','probe_audit_minimum_command_code','production_binding_b1_tests','production_binding_b1_mutation_tests','production_binding_b1_test_amendment',
  'hd_0036_b1_record','production_binding_b1_documentation','kiro_development_evidence'];
const PB1_EXCEPTION_ALLOWED=PB1_ALLOWED.filter(x=>!['authorization_policy_migration','previous_policy_freezing','hd_0036_b1_record','production_binding_b1_documentation','kiro_development_evidence'].includes(x));
const PB1_BASIS={wpDProductionBindingB1BaselineCommit:'54d1f8289986b7f1a77381a0b256dd859c79a89d',authorizedBy:'human',date:'2026-11-19',approvalRecord:'HD-0036-B1'};
const PB1_NEW=['production-preflight','executable-identity','watchdog-ownership','process-identity-record'];
const PB1_PATHS=[...[...PB1_NEW,'orchestrator','execution-harness','evidence-audit','evidence-store','watchdog-driver'].map(m=>`src/reference-probe-${m}.ts`),
  ...[...PB1_NEW,'evidence-audit','evidence-store','watchdog-driver','execution-harness','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts','test/reference-probe-c5c6-boundary.test.ts'].map(p=>RC+p);
// B2 (production binding last mile) and every other execution-side exception stay forbidden.
const PB1_FORBIDDEN_EXCEPTIONS=['production_binding_last_mile','isolated_module_rule_change','reference_probe_trusted_clock_binding','production_run_timer_binding','external_watchdog_os_binding',
  'gate_permit_or_controller_change','reference_probe_production_staging_writer','production_capability_enablement','actual_process_signal_delivery','reference_probe_execution'];
const isPB1Live=()=>livePolicy().phase==='wp-d-production-binding-b1-code-only';
const asPB1=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-B1 Production Binding B1: the 148 denied items unchanged and in order (none appended); 16 allowed; exactly one path-bound exception of 20 paths; no B2 exception',()=>{
  if(!isPB1Live())return; // only while this scope is live
  const p=livePolicy();const prc=frozenPRC();
  assert.deepEqual(p.implementationDenied,prc.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,PB1_ALLOWED);assert.equal(p.implementationAllowed.length,16);for(const a of PB1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PB1_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PB1_EXCEPTION_ALLOWED);assert.equal(e.exceptionAllowed.length,11);
  assert.deepEqual(e.paths,PB1_PATHS);assert.equal(e.paths.length,20);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  assert.ok(!e.paths.some(q=>/lima-command\.ts$|reference-probe-evidence-manifest\.ts$|production-bindings|(^|\/)boundary\.test\.ts$|index\.ts$|testing\/|run-registry|ownership-journal|ledger|gate|permit|controller/.test(q.slice(RC.length))),'no B2, manifest, lima-command, entry, ISOLATED rule, registry, journal, ledger, gate, permit or Controller file');
  assert.match(e.exceptionScope,/^HD-0036-B1 with HD-0036-B1-A1 \(WP_D_PRODUCTION_BINDING_B1_CODE_ONLY\): code-only Production Binding preparation over pure decision code, injected ports and plain-data fakes only: /);
  assert.match(e.exceptionScope,/no production binding, no adapter, no file system writer, no clock or timer binding, no OS operation, no ISOLATED rule or IO allowance change, no trust anchor registration and no key generation; B2 to B4 are not authorized\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PB1_FORBIDDEN_EXCEPTIONS,'reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_os_process_lifecycle_testing','os_process_binding_execution',
    'automatic_recovery_with_unverified_ownership','reference_probe_evidence_promotion_to_measured','evidence_publication','real_lima_transport_execution','vm_lifecycle_execution','lima_invocation',
    'child_process_spawn','guest_execution','network_access','node_runtime_download','git_push','pr_merge','measured_evidence_generation_or_change','trusted_wall_clock_enablement',
    'real_os_binding_execution_enablement','ownership_journal_format_or_rule_change','reference_probe_operation_flag_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PB1_ALLOWED)assert.ok(!/spawn|lima|vm_(lifecycle|creat|start|stop|delet|exec|config)|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|accept|adapter|registration|signal|kill|permission|grant|cli|writer|last_mile|isolated/.test(item),item);
});
test('HD-0036-B1: the production switches, execution constants, trust anchors, production wiring, scripts, lockfile and workflow stay unchanged; no production binding module; the records exist',()=>{
  if(!isPB1Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-recovery.ts','export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/reference-probe-executable-identity.ts','export const LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null;'],
    ['src/reference-probe-executable-identity.ts','export const TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE = false as const;'],
    ['src/lima-command.ts',"export const LIMA_OPERATIONS = Object.freeze(['version', 'list', 'create', 'start', 'delete'] as const);"],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  assert.ok(!fs.existsSync(path.join(ROOT,RC,'src/reference-probe-production-bindings.ts')),'B2 (production bindings) is not implemented');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0036-B1.md','HD-0036-A.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-d-production-binding-b1-implementation.md')));
});
test('HD-0036-B1 authorization is accepted only as an exact match: no B2, no execution, no widening, no new denied item, no HD-0036-A fallback',t=>{
  if(!isPB1Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','production_binding_last_mile','reference_probe_trusted_clock_binding',
    'production_run_timer_binding','external_watchdog_os_binding','isolated_module_rule_change','gate_permit_or_controller_change','network_access','git_push','probe_production_bindings_code'])
    assert.equal(matchesAny(asPB1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPB1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PB1_ALLOWED)assert.equal(matchesAny(asPB1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPB1(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPB1(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPB1(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPB1(p=>{p.implementationDeniedExceptions=frozenPRC().implementationDeniedExceptions;})),false);
  for(const name of PB1_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPB1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_production_preflight_unification_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-orchestrator.ts']});})),false,name);
  for(const extra of ['src/lima-command.ts','src/reference-probe-production-bindings.ts','src/reference-probe-evidence-manifest.ts','src/run-registry.ts','src/ownership-journal.ts','src/index.ts',
    'src/reference-probe-gate.ts','src/reference-probe-permit.ts','test/boundary.test.ts','test/reference-probe-production-refusal.test.ts','test/wp-d-p2-closure.test.ts',
    'src/testing/reference-probe-readiness-for-tests.ts','src/testing/reference-probe-orchestrator-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPB1(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asPB1(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>!x.endsWith('reference-probe-c5c6-boundary.test.ts'));})),false);
  assert.equal(matchesAny(asPB1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' B2 to B4 are not authorized.','');})),false);
  for(const phase of ['wp-d-production-readiness-core-code-only','wp-d-production-binding-b1','wp-d-production-binding-b2-code-only'])assert.equal(matchesAny(asPB1(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PRC_BASIS,{...PB1_BASIS,authorizedBy:'kiro'},{...PB1_BASIS,approvalRecord:'HD-0036-B1-A1'},{...PB1_BASIS,approvalRecord:'HD-0036-B0'},{...PB1_BASIS,approvalRecord:'HD-0036-B2'},
    {...PB1_BASIS,wpDProductionBindingB1BaselineCommit:'3db4dd498b9d1b5d3ce0a7353eadfc50961c8dbd'}])
    assert.equal(matchesAny(asPB1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPB1(p=>{p.implementationAllowed=[...new Set([...PB1_ALLOWED,...PRC_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'test/boundary.test.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'external_watchdog_os_binding',deniedScope:'x',exceptionAllowed:['probe_watchdog_capability_separation_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-watchdog-driver.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by HD-0036-B2-P1: the HD-0036-B1 Production Binding B1 authorization, frozen byte-identical to prep-policy.json
// at 3e3d4a4 (the accepted HEAD of HD-0036-B1-A3).
const FROZEN_PB1_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-binding-b1-code-only-prep-policy.json');
const FROZEN_PB1_POLICY_SHA256='1d42cefe658e9677a1f9117ac7085c0bf334eef0229ff5f4f3d2fed2a2498dfa';
const frozenPB1=()=>JSON.parse(fs.readFileSync(FROZEN_PB1_POLICY,'utf8'));
const pb1b=p=>{const f=frozenPB1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPB1=fn=>p=>{pb1b(p);fn(p);};
test('the HD-0036-B1 Production Binding B1 authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0036-B1-A3 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PB1_POLICY)).digest('hex'),FROZEN_PB1_POLICY_SHA256);
  const f=frozenPB1();
  assert.equal(f.phase,'wp-d-production-binding-b1-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_BINDING_B1_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PB1_BASIS);assert.deepEqual(f.implementationAllowed,PB1_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PB1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-B1 Production Binding B1 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pb1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PB1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB1(p=>{p.phase='wp-d-production-binding-b2-p1-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB1(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB1(p=>{p.implementationAllowed=[...new Set([...PB1_ALLOWED,...PB2P1_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPB1().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PB2P1_ALLOWED,...PB1_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...PB1_PATHS])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY (HD-0036-B2-P1, decided by the human at baseline 3e3d4a4 after
// the HD-0036-B2-D0 design answer). Allowed: exactly the 11 P1 candidates of HD-0036-B2-D0 section 13; the 148 earlier
// denied items unchanged and in order, none appended; exactly one path-bound exception (runner_controller_integration; code
// only, in production always REFUSED) over the 5 product files and the 8 test files of HD-0036-B2-P1 section 8. B2-P2,
// B2-P3, B3 and B4 have none.
const PB2P1_EXCEPTION_ALLOWED=['probe_lifecycle_provenance_core_code','probe_runner_identity_decision_core_code','probe_watchdog_lifecycle_derivation_code','probe_evidence_store_port_v3_code',
  'probe_executable_identity_root_placement_code','production_binding_b2_p1_tests','production_binding_b2_p1_mutation_tests','production_binding_b2_p1_test_amendment'];
const PB2P1_ALLOWED=[...PB2P1_EXCEPTION_ALLOWED,'hd_0036_b2_record','production_binding_b2_documentation','kiro_development_evidence'];
const PB2P1_BASIS={wpDProductionBindingB2P1BaselineCommit:'3e3d4a4ba8ce00767decaaffc6f34ddd837a80bc',authorizedBy:'human',date:'2026-11-20',approvalRecord:'HD-0036-B2-P1'};
const PB2P1_PATHS=[...['lifecycle','runner-identity','watchdog-driver','evidence-store','executable-identity'].map(m=>`src/reference-probe-${m}.ts`),
  ...['lifecycle','runner-identity','watchdog-driver','watchdog-ownership','evidence-store','executable-identity','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts'].map(p=>RC+p);
// B2-P2 / B2-P3 (writer, facts adapter, production bindings) and every execution-side exception stay forbidden.
const PB2P1_FORBIDDEN_EXCEPTIONS=['production_binding_last_mile','isolated_module_rule_change','reference_probe_trusted_clock_binding','production_run_timer_binding','external_watchdog_os_binding',
  'gate_permit_or_controller_change','reference_probe_production_staging_writer','production_capability_enablement','actual_process_signal_delivery','reference_probe_execution',
  'production_ownership_journal_write','automatic_recovery_with_unverified_ownership','actual_signal_zero_probe','b2_p2_and_later_execution_features'];
const isPB2P1Live=()=>livePolicy().phase==='wp-d-production-binding-b2-p1-code-only';
const asPB2P1=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-B2-P1: the 148 denied items unchanged and in order (none appended); exactly the 11 P1 candidates allowed; one path-bound exception of 13 paths; no B2-P2 / B2-P3 exception',()=>{
  if(!isPB2P1Live())return; // only while this scope is live
  const p=livePolicy();const pb1=frozenPB1();
  assert.deepEqual(p.implementationDenied,pb1.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,PB2P1_ALLOWED);assert.equal(p.implementationAllowed.length,11);for(const a of PB2P1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.ok(!PB2P1_ALLOWED.some(a=>a.startsWith('b2_p2')),'no item named after the old B2-P2');
  assert.deepEqual(p.implementationAuthorizationBasis,PB2P1_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PB2P1_EXCEPTION_ALLOWED);assert.equal(e.exceptionAllowed.length,8);
  assert.deepEqual(e.paths,PB2P1_PATHS);assert.equal(e.paths.length,13);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  assert.ok(!e.paths.some(q=>/lima-command\.ts$|lima-host-checks|heartbeat|reference-probe-evidence-(manifest|audit)|production-(bindings|preflight|facts)|evidence-writer|orchestrator|execution-harness|(^|\/)boundary\.test\.ts$|index\.ts$|testing\/|run-registry|ownership-journal|ledger|gate|permit|controller|c5c6/.test(q.slice(RC.length))),
    'no writer, facts adapter, production bindings, manifest, audit, preflight, orchestrator, harness, lima-command, host check, heartbeat, entry, ISOLATED rule, registry, journal, ledger, gate, permit or Controller file');
  assert.match(e.exceptionScope,/^HD-0036-B2-P1 \(WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY\): code-only Lifecycle \/ Identity decision core of Architecture C \(Human Gate centred\) over pure decision code, injected ports and plain-data fakes only: /);
  assert.match(e.exceptionScope,/no production binding, no adapter, no file system writer, no clock or timer binding, no OS operation, no signal, no ISOLATED rule or IO allowance change, no trust anchor registration and no key generation; B2-P2, B2-P3, B3 and B4 are not authorized\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PB2P1_FORBIDDEN_EXCEPTIONS,'reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_os_process_lifecycle_testing','os_process_binding_execution',
    'reference_probe_evidence_promotion_to_measured','evidence_publication','real_lima_transport_execution','vm_lifecycle_execution','lima_invocation','child_process_spawn','guest_execution',
    'network_access','node_runtime_download','git_push','pr_merge','measured_evidence_generation_or_change','trusted_wall_clock_enablement','real_os_binding_execution_enablement',
    'ownership_journal_format_or_rule_change','reference_probe_operation_flag_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PB2P1_ALLOWED)assert.ok(!/spawn|lima|vm_(lifecycle|creat|start|stop|delet|exec|config)|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|accept|adapter|registration|signal|kill|permission|grant|cli|writer|last_mile|isolated|binding_code|facts|native/.test(item),item);
});
test('HD-0036-B2-P1: the production switches, execution constants, trust anchors, production wiring, scripts, lockfile and workflow stay unchanged; no writer, facts adapter or production binding module; the records exist',()=>{
  if(!isPB2P1Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  readClock: () => undefined,'],['src/reference-probe-orchestrator.ts','  timer: undefined,'],['src/reference-probe-orchestrator.ts','  preflightFacts: undefined,'],
    ['src/reference-probe-production-preflight.ts','export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-recovery.ts','export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const APPROVED_MONITORING_LIMITS = null;'],
    ['src/reference-probe-watchdog-ownership.ts','export const RUNNER_IDENTITY_SOURCE_AVAILABLE = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const LIFECYCLE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const RUNNER_END_DECLARATION_AVAILABLE = false as const;'],
    ['src/reference-probe-runner-identity.ts',"export const RUNNER_SIGNAL_AUTHORITY = 'NONE' as const;"],
    ['src/reference-probe-executable-identity.ts','export const LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null;'],
    ['src/reference-probe-executable-identity.ts','export const TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE = false as const;'],
    ['src/lima-host-checks.ts',"    if (s.uid !== uid()) rules.push('limactl_not_owned_by_user');"],
    ['src/lima-command.ts',"export const LIMA_OPERATIONS = Object.freeze(['version', 'list', 'create', 'start', 'delete'] as const);"],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const m of ['reference-probe-production-bindings.ts','reference-probe-evidence-writer.ts','reference-probe-production-facts.ts'])assert.ok(!fs.existsSync(path.join(ROOT,RC,'src',m)),`${m}: B2-P2 / B2-P3 not implemented`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  for(const d of ['HD-0036-B2.md','HD-0036-B1.md','HD-0036-A.md'])assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions',d)),d);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-d-production-binding-b2-implementation.md')));
});
test('HD-0036-B2-P1 authorization is accepted only as an exact match: no B2-P2 / B2-P3, no execution, no widening, no new denied item, no HD-0036-B1 fallback',t=>{
  if(!isPB2P1Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','production_binding_last_mile','reference_probe_trusted_clock_binding',
    'production_run_timer_binding','external_watchdog_os_binding','isolated_module_rule_change','gate_permit_or_controller_change','network_access','git_push','probe_production_bindings_code',
    'probe_evidence_writer_code','probe_production_facts_adapter_code','authorization_policy_migration','previous_policy_freezing','production_binding_b1_tests'])
    assert.equal(matchesAny(asPB2P1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPB2P1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PB2P1_ALLOWED)assert.equal(matchesAny(asPB2P1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPB2P1(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPB2P1(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPB2P1(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPB2P1(p=>{p.implementationDeniedExceptions=frozenPB1().implementationDeniedExceptions;})),false);
  for(const name of PB2P1_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPB2P1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_lifecycle_provenance_core_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-lifecycle.ts']});})),false,name);
  for(const extra of ['src/lima-command.ts','src/lima-host-checks.ts','src/reference-probe-heartbeat.ts','src/reference-probe-production-bindings.ts','src/reference-probe-evidence-writer.ts',
    'src/reference-probe-production-facts.ts','src/reference-probe-production-preflight.ts','src/reference-probe-orchestrator.ts','src/reference-probe-execution-harness.ts',
    'src/reference-probe-evidence-manifest.ts','src/reference-probe-evidence-audit.ts','src/reference-probe-watchdog-ownership.ts','src/run-registry.ts','src/ownership-journal.ts','src/index.ts',
    'src/reference-probe-gate.ts','src/reference-probe-permit.ts','test/boundary.test.ts','test/reference-probe-c5c6-boundary.test.ts','test/reference-probe-production-refusal.test.ts',
    'src/testing/reference-probe-readiness-for-tests.ts','src/testing/reference-probe-orchestrator-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPB2P1(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const drop of PB2P1_PATHS)assert.equal(matchesAny(asPB2P1(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  assert.equal(matchesAny(asPB2P1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' B2-P2, B2-P3, B3 and B4 are not authorized.','');})),false);
  for(const phase of ['wp-d-production-binding-b1-code-only','wp-d-production-binding-b2-code-only','wp-d-production-binding-b2-p2-code-only','wp-d-production-binding-b2-p1'])assert.equal(matchesAny(asPB2P1(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PB1_BASIS,{...PB2P1_BASIS,authorizedBy:'kiro'},{...PB2P1_BASIS,approvalRecord:'HD-0036-B2-D0'},{...PB2P1_BASIS,approvalRecord:'HD-0036-B2'},{...PB2P1_BASIS,approvalRecord:'HD-0036-B2-P2'},
    {...PB2P1_BASIS,wpDProductionBindingB2P1BaselineCommit:'54d1f8289986b7f1a77381a0b256dd859c79a89d'}])
    assert.equal(matchesAny(asPB2P1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPB2P1(p=>{p.implementationAllowed=[...new Set([...PB2P1_ALLOWED,...PB1_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'test/boundary.test.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'external_watchdog_os_binding',deniedScope:'x',exceptionAllowed:['probe_watchdog_lifecycle_derivation_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-watchdog-driver.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by HD-0036-B2-P2-OVERNIGHT-CODE-ONLY: the HD-0036-B2-P1 Production Binding B2-P1 authorization, frozen
// byte-identical to prep-policy.json at d61f34c (the accepted HEAD of HD-0036-B2-P1-A1).
const FROZEN_PB2P1_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-binding-b2-p1-code-only-prep-policy.json');
const FROZEN_PB2P1_POLICY_SHA256='dd33bcabfe49f2d1650ba8b11ecf50e3a82e141ce5150a43e519ea87ded7d837';
const frozenPB2P1=()=>JSON.parse(fs.readFileSync(FROZEN_PB2P1_POLICY,'utf8'));
const pb2p1b=p=>{const f=frozenPB2P1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPB2P1=fn=>p=>{pb2p1b(p);fn(p);};
test('the HD-0036-B2-P1 Production Binding B2-P1 authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0036-B2-P1-A1 policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PB2P1_POLICY)).digest('hex'),FROZEN_PB2P1_POLICY_SHA256);
  const f=frozenPB2P1();
  assert.equal(f.phase,'wp-d-production-binding-b2-p1-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PB2P1_BASIS);assert.deepEqual(f.implementationAllowed,PB2P1_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PB2P1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-B2-P1 Production Binding B2-P1 authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pb2p1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PB2P1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P1(p=>{p.phase='wp-d-production-binding-b2-p2-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P1(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P1(p=>{p.implementationAllowed=[...new Set([...PB2P1_ALLOWED,...PB2P2_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPB2P1().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PB2P2_ALLOWED,...PB2P1_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...PB2P1_PATHS])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY (HD-0036-B2-P2-OVERNIGHT-CODE-ONLY, decided by the human at
// baseline d61f34c after the HD-0036-B2-P2-D0 design answer). Allowed: the 11 P2A to P2D code / test items and the three
// record items; the 148 earlier denied items unchanged and in order, none appended; exactly one path-bound exception
// (runner_controller_integration; code only, in production always REFUSED) over the 7 product and 13 test files.
const PB2P2_EXCEPTION_ALLOWED=['probe_evidence_store_port_v3_1_code','probe_lifecycle_writer_decision_core_code','probe_heartbeat_writer_decision_core_code',
  'probe_production_facts_schema_code','probe_evidence_fs_binding_isolated_code','probe_production_facts_adapter_code','real_fs_trial_preparation_code_not_executed',
  'production_binding_b2_p2_tests','production_binding_b2_p2_mutation_tests','production_binding_b2_p2_test_amendment','production_binding_b2_p2_fs_binding_io_allowance'];
const PB2P2_ALLOWED=[...PB2P2_EXCEPTION_ALLOWED,'hd_0036_b2_record','production_binding_b2_documentation','kiro_development_evidence'];
const PB2P2_BASIS={wpDProductionBindingB2P2BaselineCommit:'d61f34cb92eb9f7e6f9462bcb5281d940efb0056',authorizedBy:'human',date:'2026-11-21',approvalRecord:'HD-0036-B2-P2-OVERNIGHT-CODE-ONLY'};
const PB2P2_PATHS=[...['evidence-store','lifecycle','lifecycle-writer','heartbeat-writer','production-facts','evidence-fs-binding','production-facts-adapter'].map(m=>`src/reference-probe-${m}.ts`),
  ...['evidence-store','lifecycle-writer','heartbeat-writer','production-facts','evidence-fs-binding','production-facts-adapter','real-fs-trial-plan','readiness-boundary'].map(m=>`test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts','test/boundary.test.ts','test/support/evidence-store-v31-fake.ts','test/support/evidence-fs-fake.ts','test/real-fs/real-fs-trial-plan.ts'].map(p=>RC+p);
// The files of the later work packages of the same decision (P2B to P2D) while they were open; empty since P2D: every
// path of the exception exists.
const PB2P2_LATER_WP_FILES=new Set([]);
// B2-P3 (production binding), execution and every OS-side exception stay forbidden.
const PB2P2_FORBIDDEN_EXCEPTIONS=['production_binding_last_mile','isolated_module_rule_change','reference_probe_trusted_clock_binding','production_run_timer_binding','external_watchdog_os_binding',
  'gate_permit_or_controller_change','reference_probe_production_staging_writer','production_capability_enablement','actual_process_signal_delivery','reference_probe_execution',
  'production_ownership_journal_write','automatic_recovery_with_unverified_ownership','actual_signal_zero_probe','b2_p2_and_later_execution_features','real_os_binding_execution_enablement',
  'approved_os_adapter_registration','os_process_binding_execution','child_process_spawn','real_os_verified_evidence_generation'];
const isPB2P2Live=()=>livePolicy().phase==='wp-d-production-binding-b2-p2-code-only';
const asPB2P2=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-B2-P2: the 148 denied items unchanged and in order (none appended); exactly the 14 P2 items allowed; one path-bound exception of 20 paths; no B2-P3 or execution exception',()=>{
  if(!isPB2P2Live())return; // only while this scope is live
  const p=livePolicy();const pb2p1=frozenPB2P1();
  assert.deepEqual(p.implementationDenied,pb2p1.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,PB2P2_ALLOWED);assert.equal(p.implementationAllowed.length,14);for(const a of PB2P2_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PB2P2_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PB2P2_EXCEPTION_ALLOWED);assert.equal(e.exceptionAllowed.length,11);
  assert.deepEqual(e.paths,PB2P2_PATHS);assert.equal(e.paths.length,20);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q))||PB2P2_LATER_WP_FILES.has(q),q);}
  for(const q of PB2P2_PATHS.filter(x=>!PB2P2_LATER_WP_FILES.has(x)))assert.ok(fs.existsSync(path.join(ROOT,q)),q);
  assert.ok(!e.paths.some(q=>/lima-command\.ts$|lima-host-checks|reference-probe-heartbeat\.ts$|reference-probe-evidence-(manifest|audit)|production-(bindings|preflight)|orchestrator|execution-harness|index\.ts$|src\/testing\/|run-registry|ownership-journal|ledger|gate|permit|controller|c5c6|watchdog/.test(q.slice(RC.length))),
    'no production bindings, manifest, audit, preflight, orchestrator, harness, lima-command, host check, heartbeat v1, entry, src/testing, registry, journal, ledger, gate, permit, Controller or Watchdog file');
  assert.match(e.exceptionScope,/^HD-0036-B2-P2-OVERNIGHT \(WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY\): code-only B2-P2A to B2-P2D of Architecture C \(Human Gate centred\): /);
  assert.match(e.exceptionScope,/the handle-relative contract item NOT_MET; path re-resolution TOCTOU, ABA replacement and same-user tampering NOT_PROVEN; REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED false/);
  assert.match(e.exceptionScope,/REAL_FS_TEST_AUTHORIZED false, never executed, no CLI or environment switch/);
  assert.match(e.exceptionScope,/no ISOLATED rule change, no trust anchor registration and no key generation; B2-P3, B3 and B4 are not authorized\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PB2P2_FORBIDDEN_EXCEPTIONS,'reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_os_process_lifecycle_testing',
    'reference_probe_evidence_promotion_to_measured','evidence_publication','real_lima_transport_execution','vm_lifecycle_execution','lima_invocation','guest_execution',
    'network_access','node_runtime_download','git_push','pr_merge','measured_evidence_generation_or_change','trusted_wall_clock_enablement','ci_real_os_job_execution',
    'ownership_journal_format_or_rule_change','reference_probe_operation_flag_change','dependency_addition','package_json_non_script_change','root_npm_script_set_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PB2P2_ALLOWED)assert.ok(!/spawn|lima|vm_(lifecycle|creat|start|stop|delet|exec|config)|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|accept|registration|signal|kill|permission|grant|cli|last_mile|native|execution|production_binding_code|issuer|trusted/.test(item),item);
});
test('HD-0036-B2-P2: the production switches and execution constants stay unchanged; the P2 constants are false; no production bindings or issuer module; scripts, lockfile and workflow unchanged; the records exist',()=>{
  if(!isPB2P2Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  const lines=[['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/reference-probe-staging-writer.ts','export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/lima-backend.ts','export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-orchestrator.ts','  preflightFacts: undefined,'],
    ['src/reference-probe-production-preflight.ts','export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;'],
    ['src/reference-probe-execution-harness.ts','export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/reference-probe-watchdog-ownership.ts','export const RUNNER_IDENTITY_SOURCE_AVAILABLE = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const LIFECYCLE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE = false as const;'],
    ['src/reference-probe-heartbeat-writer.ts','export const HEARTBEAT_WRITER_BOUND = false as const;'],
    ['src/reference-probe-production-facts.ts','export const PRODUCTION_FACTS_ISSUER_BOUND = false as const;'],
    ['src/reference-probe-executable-identity.ts','export const LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null;'],
    ['guest-agent/main.ts','export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']];
  const later=[['src/reference-probe-evidence-fs-binding.ts','export const REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-production-facts-adapter.ts','export const BOOT_SESSION_SOURCE_AVAILABLE = false as const;'],
    ['test/real-fs/real-fs-trial-plan.ts','export const REAL_FS_TEST_AUTHORIZED = false as const;']];
  for(const [file,line] of [...lines,...later.filter(([f])=>fs.existsSync(path.join(ROOT,RC,f))||!PB2P2_LATER_WP_FILES.has(RC+f))])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const m of ['reference-probe-production-bindings.ts','reference-probe-production-facts-issuer.ts','reference-probe-boot-session-source.ts'])assert.ok(!fs.existsSync(path.join(ROOT,RC,'src',m)),`${m}: B2-P3 not implemented`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0036-B2.md')));
});
test('HD-0036-B2-P2 authorization is accepted only as an exact match: no B2-P3, no execution, no widening, no new denied item, no HD-0036-B2-P1 fallback',t=>{
  if(!isPB2P2Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','production_binding_last_mile','real_fs_test_execution',
    'real_evidence_fs_execution','production_facts_issuer_code','boot_session_source_code','native_helper_code','isolated_module_rule_change','network_access','git_push','probe_production_bindings_code',
    'authorization_policy_migration','previous_policy_freezing','production_binding_b2_p1_tests'])
    assert.equal(matchesAny(asPB2P2(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPB2P2(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PB2P2_ALLOWED)assert.equal(matchesAny(asPB2P2(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPB2P2(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions=frozenPB2P1().implementationDeniedExceptions;})),false);
  for(const name of PB2P2_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_evidence_fs_binding_isolated_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-evidence-fs-binding.ts']});})),false,name);
  for(const extra of ['src/lima-command.ts','src/reference-probe-heartbeat.ts','src/reference-probe-production-bindings.ts','src/reference-probe-production-preflight.ts','src/reference-probe-orchestrator.ts',
    'src/reference-probe-execution-harness.ts','src/reference-probe-watchdog-driver.ts','src/reference-probe-watchdog-ownership.ts','src/run-registry.ts','src/ownership-journal.ts','src/index.ts',
    'src/reference-probe-gate.ts','src/reference-probe-permit.ts','src/os-process-binding.ts','test/reference-probe-production-refusal.test.ts','src/testing/reference-probe-readiness-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const drop of PB2P2_PATHS)assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' B2-P3, B3 and B4 are not authorized.','');})),false);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace('the handle-relative contract item NOT_MET','the handle-relative contract item MET');})),false);
  for(const phase of ['wp-d-production-binding-b2-p1-code-only','wp-d-production-binding-b2-p3-code-only','wp-d-production-binding-b2-p2','wp-d-production-binding-b2-p2a-code-only'])assert.equal(matchesAny(asPB2P2(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PB2P1_BASIS,{...PB2P2_BASIS,authorizedBy:'kiro'},{...PB2P2_BASIS,approvalRecord:'HD-0036-B2-P2-D0'},{...PB2P2_BASIS,approvalRecord:'HD-0036-B2-P2A'},
    {...PB2P2_BASIS,wpDProductionBindingB2P2BaselineCommit:'3e3d4a4ba8ce00767decaaffc6f34ddd837a80bc'}])
    assert.equal(matchesAny(asPB2P2(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPB2P2(p=>{p.implementationAllowed=[...new Set([...PB2P2_ALLOWED,...PB2P1_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/os-process-binding.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'real_os_binding_execution_enablement',deniedScope:'x',exceptionAllowed:['probe_evidence_fs_binding_isolated_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-evidence-fs-binding.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by HD-0036-B2-P3-B-CODE-ONLY: the HD-0036-B2-P2-OVERNIGHT authorization, frozen byte-identical to prep-policy.json
// at 1506f0c (the accepted HEAD of HD-0036-B2-P3-A).
const FROZEN_PB2P2_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-binding-b2-p2-code-only-prep-policy.json');
const FROZEN_PB2P2_POLICY_SHA256='0b48d360671335766d9d8bb4b5dfa2fbf867ae58785c8812091604ae2efc9e94';
const frozenPB2P2=()=>JSON.parse(fs.readFileSync(FROZEN_PB2P2_POLICY,'utf8'));
const pb2p2b=p=>{const f=frozenPB2P2();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPB2P2=fn=>p=>{pb2p2b(p);fn(p);};
test('the HD-0036-B2-P2-OVERNIGHT authorization is frozen with a fixed SHA-256 (the exact bytes of the HD-0036-B2-P3-A policy) and recorded exactly as retired',()=>{
  assert.equal(createHash('sha256').update(fs.readFileSync(FROZEN_PB2P2_POLICY)).digest('hex'),FROZEN_PB2P2_POLICY_SHA256);
  const f=frozenPB2P2();
  assert.equal(f.phase,'wp-d-production-binding-b2-p2-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PB2P2_BASIS);assert.deepEqual(f.implementationAllowed,PB2P2_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PB2P2_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-B2-P2-OVERNIGHT authorization is rejected (exact copy, byte-identical fixture, widened, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pb2p2b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PB2P2_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P2(p=>{p.phase='wp-d-production-binding-b2-p3b-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P2(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P2(p=>{p.implementationAllowed=[...new Set([...PB2P2_ALLOWED,...PB2P3B_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPB2P2().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PB2P3B_ALLOWED,...PB2P2_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...PB2P2_PATHS])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY (HD-0036-B2-P3-B-CODE-ONLY, decided by the human at baseline
// 1506f0c). Allowed: the 5 code / test items and the three record items; the 148 earlier denied items unchanged and in
// order, none appended; exactly one path-bound exception (runner_controller_integration; code only, in production always
// REFUSED) over the 2 product and 5 test files.
const PB2P3B_EXCEPTION_ALLOWED=['probe_handoff_contract_code','probe_start_decision_protocol_code','production_binding_b2_p3b_tests','production_binding_b2_p3b_mutation_tests','production_binding_b2_p3b_test_amendment'];
const PB2P3B_ALLOWED=[...PB2P3B_EXCEPTION_ALLOWED,'hd_0036_b2_record','production_binding_b2_documentation','kiro_development_evidence'];
const PB2P3B_BASIS={wpDProductionBindingB2P3BBaselineCommit:'1506f0c340890733e3c12a138b416b5a2297728f',authorizedBy:'human',date:'2026-11-23',approvalRecord:'HD-0036-B2-P3-B-CODE-ONLY'};
const PB2P3B_PATHS=['src/reference-probe-handoff.ts','src/reference-probe-start-protocol.ts','test/wp-d-handoff.test.ts','test/wp-d-start-protocol.test.ts',
  'test/support/handoff-fixtures.ts','test/wp-d-readiness-boundary.test.ts','test/reference-probe-boundary.test.ts'].map(p=>RC+p);
const PB2P3B_FORBIDDEN_EXCEPTIONS=['production_binding_last_mile','isolated_module_rule_change','reference_probe_trusted_clock_binding','production_run_timer_binding','external_watchdog_os_binding',
  'gate_permit_or_controller_change','production_capability_enablement','actual_process_signal_delivery','reference_probe_execution','real_os_binding_execution_enablement',
  'approved_os_adapter_registration','os_process_binding_execution','child_process_spawn','b2_p2_and_later_execution_features','dependency_addition'];
const isPB2P3BLive=()=>livePolicy().phase==='wp-d-production-binding-b2-p3b-code-only';
const asPB2P3B=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-B2-P3-B: the 148 denied items unchanged and in order (none appended); exactly the 8 items allowed; one path-bound exception of 7 paths; no execution exception',()=>{
  if(!isPB2P3BLive())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPB2P2();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,PB2P3B_ALLOWED);assert.equal(p.implementationAllowed.length,8);for(const a of PB2P3B_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PB2P3B_BASIS);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PB2P3B_EXCEPTION_ALLOWED);assert.deepEqual(e.paths,PB2P3B_PATHS);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  assert.ok(!e.paths.some(q=>/evidence-(store|fs-binding)|lifecycle|heartbeat|production-(facts|preflight|bindings)|orchestrator|harness|watchdog|boundary\.test\.ts$(?<!reference-probe-boundary\.test\.ts)(?<!readiness-boundary\.test\.ts)|index\.ts$|src\/testing\/|run-registry|ledger|journal|gate|permit|controller|os-process|real-fs/.test(q.slice(RC.length))),
    'no evidence store, binding, lifecycle, heartbeat, facts, preflight, orchestrator, harness, watchdog, entry, src/testing, registry, ledger, journal, gate, permit, Controller, OS binding or real file system trial file');
  assert.match(e.exceptionScope,/^HD-0036-B2-P3-B \(WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY\): code-only Handoff contract and Start Decision Protocol of Architecture C \(Human Gate centred\) over pure decision code and plain-data fakes only: /);
  assert.match(e.exceptionScope,/the run's one exclusive decision slot: START_GRANT or BEFORE_START_GRANT_GATE, never both, never changed/);
  assert.match(e.exceptionScope,/Architecture D is not adopted; B2-P3-C and later, B3 and B4 are not authorized\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PB2P3B_FORBIDDEN_EXCEPTIONS,'reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_os_process_lifecycle_testing',
    'reference_probe_evidence_promotion_to_measured','evidence_publication','real_lima_transport_execution','vm_lifecycle_execution','lima_invocation','guest_execution',
    'network_access','node_runtime_download','git_push','pr_merge','measured_evidence_generation_or_change','trusted_wall_clock_enablement','ci_real_os_job_execution',
    'package_json_non_script_change','root_npm_script_set_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PB2P3B_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|registration|signal|kill|permission|grant|cli|last_mile|native|helper|execution|binding_code|bound|issuer|trusted|real_fs/.test(item),item);
});
test('HD-0036-B2-P3-B: the production switches and execution constants stay unchanged; the P3-B constants are false; no driver, issuer or helper module; scripts, lockfile and workflow unchanged; the records exist',()=>{
  if(!isPB2P3BLive())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-production-preflight.ts','export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-evidence-fs-binding.ts','export const REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-production-facts-adapter.ts','export const BOOT_SESSION_SOURCE_AVAILABLE = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const LIFECYCLE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/reference-probe-handoff.ts','export const HANDOFF_ISSUER_BOUND = false as const;'],
    ['src/reference-probe-handoff.ts','export const HANDOFF_ROOT_BINDING_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_PROTOCOL_DRIVER_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_GRANT_AUTHORITY_BOUND = false as const;'],
    ['test/real-fs/real-fs-trial-plan.ts','export const REAL_FS_TEST_AUTHORIZED = false as const;'],
    ['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const m of ['reference-probe-production-bindings.ts','reference-probe-production-facts-issuer.ts','reference-probe-boot-session-source.ts','reference-probe-evidence-helper-client.ts','reference-probe-start-protocol-driver.ts'])
    assert.ok(!fs.existsSync(path.join(ROOT,RC,'src',m)),`${m}: not implemented`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0036-B2.md')));
});
test('HD-0036-B2-P3-B authorization is accepted only as an exact match: no execution, no widening, no new denied item, no HD-0036-B2-P2 fallback',t=>{
  if(!isPB2P3BLive())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','native_helper_code','evidence_helper_client_code','start_protocol_driver_code','production_facts_issuer_code','real_fs_test_execution',
    'isolated_module_rule_change','network_access','git_push','probe_evidence_fs_binding_isolated_code','production_binding_b2_p2_tests'])
    assert.equal(matchesAny(asPB2P3B(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PB2P3B_ALLOWED)assert.equal(matchesAny(asPB2P3B(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPB2P3B(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDeniedExceptions=frozenPB2P2().implementationDeniedExceptions;})),false);
  for(const name of PB2P3B_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_start_decision_protocol_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-start-protocol.ts']});})),false,name);
  for(const extra of ['src/reference-probe-evidence-store.ts','src/reference-probe-evidence-fs-binding.ts','src/reference-probe-lifecycle.ts','src/reference-probe-lifecycle-writer.ts',
    'src/reference-probe-production-preflight.ts','src/reference-probe-orchestrator.ts','src/reference-probe-watchdog-driver.ts','src/run-registry.ts','src/index.ts','src/os-process-binding.ts',
    'test/boundary.test.ts','test/real-fs/real-fs-trial-plan.ts','src/testing/reference-probe-readiness-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const drop of PB2P3B_PATHS)assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  assert.equal(matchesAny(asPB2P3B(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' Architecture D is not adopted;','');})),false);
  for(const phase of ['wp-d-production-binding-b2-p2-code-only','wp-d-production-binding-b2-p3-code-only','wp-d-production-binding-b2-p3c-code-only','wp-d-production-binding-b2-p3b'])assert.equal(matchesAny(asPB2P3B(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PB2P2_BASIS,{...PB2P3B_BASIS,authorizedBy:'kiro'},{...PB2P3B_BASIS,approvalRecord:'HD-0036-B2-P3-D1'},{...PB2P3B_BASIS,approvalRecord:'HD-0036-B2-P3-B'},
    {...PB2P3B_BASIS,wpDProductionBindingB2P3BBaselineCommit:'ce9419cded69e8f5ec35c4f2e87e84b9f33a0adf'}])
    assert.equal(matchesAny(asPB2P3B(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPB2P3B(p=>{p.implementationAllowed=[...new Set([...PB2P3B_ALLOWED,...PB2P2_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/os-process-binding.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'child_process_spawn',deniedScope:'x',exceptionAllowed:['probe_start_decision_protocol_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-start-protocol.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by HD-0036-B2-P3-C1-CODE-ONLY: the HD-0036-B2-P3-B authorization, frozen byte-identical to prep-policy.json at
// 71a7cbe (the accepted HEAD of HD-0036-B2-P3-B-A2).
const FROZEN_PB2P3B_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-binding-b2-p3b-code-only-prep-policy.json');
const FROZEN_PB2P3B_POLICY_SHA256='a8caff26f27c2662e1e61951b2393ddc063c71addf69eb37cdea06393d66a620';
const frozenPB2P3B=()=>JSON.parse(fs.readFileSync(FROZEN_PB2P3B_POLICY,'utf8'));
const pb2p3bb=p=>{const f=frozenPB2P3B();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPB2P3B=fn=>p=>{pb2p3bb(p);fn(p);};
test('the HD-0036-B2-P3-B authorization is frozen with a fixed SHA-256 and size (the exact bytes of the HD-0036-B2-P3-B-A2 policy) and recorded exactly as retired',()=>{
  const bytes=fs.readFileSync(FROZEN_PB2P3B_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),FROZEN_PB2P3B_POLICY_SHA256);assert.equal(bytes.length,9333);
  const f=frozenPB2P3B();
  assert.equal(f.phase,'wp-d-production-binding-b2-p3b-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PB2P3B_BASIS);assert.deepEqual(f.implementationAllowed,PB2P3B_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PB2P3B_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-B2-P3-B authorization is rejected (exact copy, byte-identical fixture, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pb2p3bb),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PB2P3B_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3B(p=>{p.phase='wp-d-production-binding-b2-p3c1-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3B(p=>{p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3B(p=>{p.phase='wp-d-production-binding-b2-p3c1-code-only';p.implementationAuthorizationScope='WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY';p.implementationAuthorizationBasis={...PB2P3C1_BASIS};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3B(p=>{p.implementationAllowed=[...new Set([...PB2P3B_ALLOWED,...PB2P3C1_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPB2P3B().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...PB2P3C1_ALLOWED,...PB2P3B_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...PB2P3B_PATHS])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].exceptionAllowed=[...new Set([...p.implementationDeniedExceptions[0].exceptionAllowed,...PB2P3B_EXCEPTION_ALLOWED])];}),'preparation_scope_changed');
});

// Current state: WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY (HD-0036-B2-P3-C1-CODE-ONLY, decided by the human at baseline
// 71a7cbe on 2026-11-24). Allowed: the 4 code / test items and the three record items; the 148 earlier denied items
// unchanged and in order, none appended; exactly one path-bound exception (runner_controller_integration; code only, in
// production always REFUSED) over the new Start Authority module, its new test and the 2 static boundary tests.
const PB2P3C1_EXCEPTION_ALLOWED=['probe_start_authority_contract_code','production_binding_b2_p3c1_tests','production_binding_b2_p3c1_mutation_tests','production_binding_b2_p3c1_test_amendment'];
const PB2P3C1_ALLOWED=[...PB2P3C1_EXCEPTION_ALLOWED,'hd_0036_b2_record','production_binding_b2_documentation','kiro_development_evidence'];
const PB2P3C1_BASIS={wpDProductionBindingB2P3C1BaselineCommit:'71a7cbec2fb24b6bee8af8865ca61a2f88838d12',authorizedBy:'human',date:'2026-11-24',approvalRecord:'HD-0036-B2-P3-C1-CODE-ONLY'};
const PB2P3C1_PATHS=['src/reference-probe-start-authority.ts','test/wp-d-start-authority.test.ts','test/wp-d-readiness-boundary.test.ts','test/reference-probe-boundary.test.ts'].map(p=>RC+p);
const isPB2P3C1Live=()=>livePolicy().phase==='wp-d-production-binding-b2-p3c1-code-only';
const asPB2P3C1=fn=>{const p=livePolicy();fn(p);return p;};

test('HD-0036-B2-P3-C1: the 148 denied items unchanged and in order (none appended); exactly the 7 items allowed; one path-bound exception of 4 paths; no execution exception; the other policy keys unchanged',()=>{
  if(!isPB2P3C1Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPB2P3B();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,PB2P3C1_ALLOWED);assert.equal(p.implementationAllowed.length,7);for(const a of PB2P3C1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PB2P3C1_BASIS);
  assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,PB2P3C1_EXCEPTION_ALLOWED);assert.deepEqual(e.paths,PB2P3C1_PATHS);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  for(const q of ['src/reference-probe-start-protocol.ts','src/reference-probe-handoff.ts','test/support/handoff-fixtures.ts','test/boundary.test.ts','src/index.ts','src/os-process-binding.ts'].map(x=>RC+x))
    assert.ok(!e.paths.includes(q),q);
  assert.match(e.exceptionScope,/^HD-0036-B2-P3-C1 \(WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY\): code-only Start Authority Safety Contract of Architecture A\+F \(one Start Authority serialises the Human Gate and the start; a fencing epoch per Authority incarnation\) over pure decision code and plain-data fakes only: /);
  assert.match(e.exceptionScope,/a GO is a message, not an OS enforcement \(Runner GO bypass prevention NOT_PROVEN; the start capability holder AUTHORITY_UID_ONLY is a requirement, not bound\)/);
  assert.match(e.exceptionScope,/the P3-B product code is unchanged; Architecture A\+F is not adopted for production; B2-P3-C2 and later, B3 and B4 are not authorized\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const name of [...PB2P3B_FORBIDDEN_EXCEPTIONS,'reference_probe_trust_anchor_registration','trust_anchor_or_signing_key_generation','actual_os_process_lifecycle_testing',
    'reference_probe_evidence_promotion_to_measured','evidence_publication','real_lima_transport_execution','vm_lifecycle_execution','lima_invocation','guest_execution',
    'network_access','node_runtime_download','git_push','pr_merge','measured_evidence_generation_or_change','trusted_wall_clock_enablement','ci_real_os_job_execution',
    'package_json_non_script_change','root_npm_script_set_change'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const item of PB2P3C1_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|shar|publish|packag|push|merge|key|clock|timer|flag|enable|golden|registration|signal|kill|permission|grant|cli|last_mile|native|helper|execution|binding_code|bound|issuer|trusted|real_fs|launchd|uid|capability/.test(item),item);
});
test('HD-0036-B2-P3-C1: the production switches and execution constants stay unchanged; the P3-B and P3-C1 constants are false; no driver, helper or capability module; scripts, lockfile and workflow unchanged; the records exist',()=>{
  if(!isPB2P3C1Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/reference-probe-permit.ts','export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/reference-probe-authorization-v2.ts','export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['src/reference-probe-production-preflight.ts','export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;'],
    ['src/reference-probe-evidence-store.ts','export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-evidence-fs-binding.ts','export const REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED = false as const;'],
    ['src/reference-probe-production-facts-adapter.ts','export const BOOT_SESSION_SOURCE_AVAILABLE = false as const;'],
    ['src/reference-probe-lifecycle.ts','export const LIFECYCLE_WRITER_BOUND = false as const;'],
    ['src/reference-probe-watchdog-driver.ts','export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;'],
    ['src/reference-probe-handoff.ts','export const HANDOFF_ISSUER_BOUND = false as const;'],
    ['src/reference-probe-handoff.ts','export const HANDOFF_ROOT_BINDING_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_PROTOCOL_DRIVER_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_GRANT_AUTHORITY_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_AUTHORITY_OR_GATE_FENCE_BOUND = false as const;'],
    ['src/reference-probe-start-authority.ts','export const START_AUTHORITY_DRIVER_BOUND = false as const;'],
    ['src/reference-probe-start-authority.ts','export const START_CAPABILITY_HOLDER_BOUND = false as const;'],
    ['src/reference-probe-start-authority.ts',"export const RUNNER_GO_BYPASS_PREVENTION = 'NOT_PROVEN' as const;"],
    ['src/reference-probe-start-authority.ts',"export const START_CAPABILITY_HOLDER_REQUIRED = 'AUTHORITY_UID_ONLY' as const;"],
    ['src/reference-probe-start-authority.ts','export const GO_IS_MESSAGE_NOT_OS_ENFORCEMENT = true as const;'],
    ['test/real-fs/real-fs-trial-plan.ts','export const REAL_FS_TEST_AUTHORIZED = false as const;'],
    ['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const m of ['reference-probe-production-bindings.ts','reference-probe-production-facts-issuer.ts','reference-probe-boot-session-source.ts','reference-probe-evidence-helper-client.ts','reference-probe-start-protocol-driver.ts',
    'reference-probe-start-authority-driver.ts','reference-probe-native-helper-client.ts','reference-probe-start-capability.ts'])
    assert.ok(!fs.existsSync(path.join(ROOT,RC,'src',m)),`${m}: not implemented`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/decisions/HD-0036-B2.md')));
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-d-production-binding-b2-p3c1-implementation.md')));
});
test('HD-0036-B2-P3-C1 authorization is accepted only as an exact match: no execution, no widening, no new denied item, no HD-0036-B2-P3-B fallback',t=>{
  if(!isPB2P3C1Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['reference_probe_execution','native_helper_code','start_authority_driver_code','start_capability_binding_code','launchd_configuration','os_user_creation',
    'isolated_module_rule_change','network_access','git_push','probe_start_decision_protocol_code','probe_handoff_contract_code','production_binding_b2_p3b_tests'])
    assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of PB2P3C1_ALLOWED)assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asPB2P3C1(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDeniedExceptions=frozenPB2P3B().implementationDeniedExceptions;})),false);
  for(const name of PB2P3B_FORBIDDEN_EXCEPTIONS)
    assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['probe_start_authority_contract_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-start-authority.ts']});})),false,name);
  for(const extra of ['src/reference-probe-start-protocol.ts','src/reference-probe-handoff.ts','test/support/handoff-fixtures.ts','src/reference-probe-orchestrator.ts','src/reference-probe-watchdog-driver.ts',
    'src/run-registry.ts','src/index.ts','src/os-process-binding.ts','test/boundary.test.ts','test/real-fs/real-fs-trial-plan.ts','src/testing/reference-probe-readiness-for-tests.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const drop of PB2P3C1_PATHS)assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' Architecture A+F is not adopted for production;','');})),false);
  for(const phase of ['wp-d-production-binding-b2-p3b-code-only','wp-d-production-binding-b2-p3c-code-only','wp-d-production-binding-b2-p3c2-code-only','wp-d-production-binding-b2-p3c1'])assert.equal(matchesAny(asPB2P3C1(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PB2P3B_BASIS,{...PB2P3C1_BASIS,authorizedBy:'kiro'},{...PB2P3C1_BASIS,approvalRecord:'HD-0036-B2-P3-C0'},{...PB2P3C1_BASIS,date:'2026-11-23'},
    {...PB2P3C1_BASIS,wpDProductionBindingB2P3C1BaselineCommit:'7d0d2bd360e166d5367ad84c060781f3a572bdc8'}])
    assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPB2P3C1(p=>{p.implementationAllowed=[...new Set([...PB2P3C1_ALLOWED,...PB2P3B_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='isolated_module_rule_change');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/os-process-binding.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'child_process_spawn',deniedScope:'x',exceptionAllowed:['probe_start_authority_contract_code'],exceptionScope:'x',paths:[RC+'src/reference-probe-start-authority.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by WP-M1-L1-CODE-ONLY: the HD-0036-B2-P3-C1 authorization, frozen byte-identical to prep-policy.json at 023ef26
// (the accepted HEAD of HD-0036-B2-P3-C1-A1).
const FROZEN_PB2P3C1_POLICY=path.join(ROOT,'tools/prep/fixtures/wp-d-production-binding-b2-p3c1-code-only-prep-policy.json');
const FROZEN_PB2P3C1_POLICY_SHA256='4f54177fa60d4a1df985650fe759e5693ec1781da9ba778708d96708811d478b';
const frozenPB2P3C1=()=>JSON.parse(fs.readFileSync(FROZEN_PB2P3C1_POLICY,'utf8'));
const pb2p3c1b=p=>{const f=frozenPB2P3C1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromPB2P3C1=fn=>p=>{pb2p3c1b(p);fn(p);};
test('the HD-0036-B2-P3-C1 authorization is frozen with a fixed SHA-256 and size (the exact bytes of the HD-0036-B2-P3-C1-A1 policy) and recorded exactly as retired',()=>{
  const bytes=fs.readFileSync(FROZEN_PB2P3C1_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),FROZEN_PB2P3C1_POLICY_SHA256);assert.equal(bytes.length,9343);
  const f=frozenPB2P3C1();
  assert.equal(f.phase,'wp-d-production-binding-b2-p3c1-code-only');assert.equal(f.implementationAuthorizationScope,'WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PB2P3C1_BASIS);assert.deepEqual(f.implementationAllowed,PB2P3C1_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PB2P3C1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the HD-0036-B2-P3-C1 authorization is rejected (exact copy, byte-identical fixture, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',pb2p3c1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_PB2P3C1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3C1(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3C1(p=>{p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3C1(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-code-only';p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY';p.implementationAuthorizationBasis={...M1L1_BASIS};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromPB2P3C1(p=>{p.implementationAllowed=[...new Set([...PB2P3C1_ALLOWED,...M1L1_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPB2P3C1().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...M1L1_ALLOWED,...PB2P3C1_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...PB2P3C1_PATHS])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].exceptionAllowed=[...new Set([...p.implementationDeniedExceptions[0].exceptionAllowed,...PB2P3C1_EXCEPTION_ALLOWED])];}),'preparation_scope_changed');
});

// Current state: MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY (WP-M1-L1-CODE-ONLY, decided by the human at baseline
// 023ef26). Allowed: the 4 exception items, the CLI flow and its boundary amendment, the record and the Kiro evidence; the
// 148 earlier denied items unchanged and in order (every execution denial stays), none appended; exactly one path-bound
// exception (runner_controller_integration; code only, in production always REFUSED) over the adapter, the RunRecord
// assembler and the adapter test.
const M1L1_EXCEPTION_ALLOWED=['local_synthetic_adapter_code','local_synthetic_run_record_origin_code','local_synthetic_tests','local_synthetic_mutation_tests'];
const M1L1_ALLOWED=[...M1L1_EXCEPTION_ALLOWED,'local_synthetic_cli_flow_code','local_synthetic_boundary_test_amendment','wp_m1_record','kiro_development_evidence'];
const M1L1_BASIS={mvpLocalSyntheticExecutionBaselineCommit:'023ef2682e2c239451d1f938230b421cfd1aba74',authorizedBy:'human',date:'2026-11-24',approvalRecord:'WP-M1-L1-CODE-ONLY'};
const M1L1_PATHS=['src/local-synthetic-execution.ts','src/candidate-run-record.ts','test/wp-m1-local-synthetic-execution.test.ts'].map(p=>RC+p);
// The execution denials the WP-M1 Preflight named: none of them is excepted or removed in this scope.
const M1L1_KEPT_EXECUTION_DENIALS=['child_process_spawn','node_runtime_execution','generated_candidate_execution','reference_fixture_execution','real_candidate_execution',
  'os_process_binding_execution','actual_os_process_lifecycle_testing','kiro_initiated_execution','in_process_candidate_or_target_execution','measured_runrecord_emission',
  'cli_runner_recorded_minting','task_a_verifier_or_contract_change','synthetic_evidence_promotion_to_measured','real_user_project_execution','production_target_execution','execution_harness_cli'];
const isM1L1Live=()=>livePolicy().phase==='mvp-local-synthetic-execution-candy-counter-code-only';
const asM1L1=fn=>{const p=livePolicy();fn(p);return p;};

test('WP-M1-L1: the 148 denied items unchanged and in order (none appended); exactly the 8 items allowed; one path-bound exception of 3 paths; every execution denial kept; the other policy keys unchanged',()=>{
  if(!isM1L1Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPB2P3C1();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,M1L1_ALLOWED);assert.equal(p.implementationAllowed.length,8);for(const a of M1L1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,M1L1_BASIS);
  assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.equal(ex.length,1);
  const e=ex[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'runner_controller_integration');assert.equal(e.deniedScope,'The denied item runner_controller_integration outside this exception.');
  assert.deepEqual(e.exceptionAllowed,M1L1_EXCEPTION_ALLOWED);assert.deepEqual(e.paths,M1L1_PATHS);
  for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
  for(const name of M1L1_KEPT_EXECUTION_DENIALS)assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const q of ['src/os-process-binding.ts','src/candidate-executor.ts','src/async-process-supervisor.ts','src/index.ts','src/reference-probe-start-authority.ts','test/boundary.test.ts'].map(x=>RC+x))assert.ok(!e.paths.includes(q),q);
  assert.match(e.exceptionScope,/^WP-M1-L1 \(MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY\): code-only LOCAL_SYNTHETIC_EXECUTION adapter of the bundled candy-counter case over pure decision code and an in-memory FAKE port only: /);
  assert.match(e.exceptionScope,/its verdict over these records is UNVERIFIED\. No real execution port, factory or binding: no child process is started and no generated or reference code is loaded or run \(real execution NOT_RUN\); a local run would not be isolated\./);
  assert.match(e.exceptionScope,/the execution denials stay in force\./);
  assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  for(const item of M1L1_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('WP-M1-L1: the execution switches and constants stay unchanged; no real local port; the adapter is code only; scripts, lockfile and workflow unchanged; the record exists',()=>{
  if(!isM1L1Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_GRANT_AUTHORITY_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_AUTHORITY_OR_GATE_FENCE_BOUND = false as const;'],
    ['src/reference-probe-start-authority.ts','export const START_CAPABILITY_HOLDER_BOUND = false as const;'],
    ['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND = false as const;'],
    ['src/local-synthetic-execution.ts',"export const LOCAL_SYNTHETIC_ISOLATION = 'NONE_NOT_ISOLATED' as const;"],
    ['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  const adapter=fs.readFileSync(path.join(ROOT,RC,'src/local-synthetic-execution.ts'),'utf8');
  for(const s of ["'node:fs'","'node:child_process'","'./os-process-binding.ts'","'./async-process-supervisor.ts'","'./candidate-executor.ts'"])assert.ok(!adapter.includes(s),s);
  for(const m of ['local-synthetic-execution-port.ts','local-synthetic-real-port.ts','reference-probe-native-helper-client.ts'])assert.ok(!fs.existsSync(path.join(ROOT,RC,'src',m)),`${m}: not implemented`);
  assert.ok(!/local-synthetic-execution/.test(fs.readFileSync(path.join(ROOT,RC,'src/index.ts'),'utf8')),'not exported from the package entry');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  assert.ok(fs.existsSync(path.join(ROOT,'docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md')));
});
test('WP-M1-L1 authorization is accepted only as an exact match: no execution exception, no widening, no new denied item, no HD-0036-B2-P3-C1 fallback',t=>{
  if(!isM1L1Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_real_port_code','reference_probe_execution','native_helper_code','child_process_spawn','generated_candidate_execution','reference_fixture_execution',
    'kiro_initiated_execution','network_access','git_push','probe_start_authority_contract_code','production_binding_b2_p3c1_tests'])
    assert.equal(matchesAny(asM1L1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asM1L1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of M1L1_ALLOWED)assert.equal(matchesAny(asM1L1(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asM1L1(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asM1L1(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asM1L1(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asM1L1(p=>{p.implementationDeniedExceptions=frozenPB2P3C1().implementationDeniedExceptions;})),false);
  for(const name of M1L1_KEPT_EXECUTION_DENIALS)
    assert.equal(matchesAny(asM1L1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['local_synthetic_adapter_code'],exceptionScope:'x',paths:[RC+'src/local-synthetic-execution.ts']});})),false,name);
  for(const extra of ['src/os-process-binding.ts','src/async-process-supervisor.ts','src/candidate-executor.ts','src/index.ts','src/reference-probe-start-authority.ts','src/case-intake.ts',
    'src/four-cell-plan.ts','test/boundary.test.ts','guest-agent/main.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asM1L1(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const drop of M1L1_PATHS)assert.equal(matchesAny(asM1L1(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  assert.equal(matchesAny(asM1L1(p=>{p.implementationDeniedExceptions[0].exceptionScope=p.implementationDeniedExceptions[0].exceptionScope.replace(' the execution denials stay in force.','');})),false);
  for(const phase of ['wp-d-production-binding-b2-p3c1-code-only','mvp-local-synthetic-execution-code-only','mvp-local-synthetic-execution-candy-counter','mvp-node-local-four-cell-code-only'])assert.equal(matchesAny(asM1L1(p=>{p.phase=phase;})),false,phase);
  for(const basis of [PB2P3C1_BASIS,{...M1L1_BASIS,authorizedBy:'kiro'},{...M1L1_BASIS,approvalRecord:'WP-M1-PREFLIGHT'},{...M1L1_BASIS,date:'2026-11-23'},
    {...M1L1_BASIS,mvpLocalSyntheticExecutionBaselineCommit:'d10e5ccd78e66e2c3e3449586d5d1be37c570f49'}])
    assert.equal(matchesAny(asM1L1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asM1L1(p=>{p.implementationAllowed=[...new Set([...M1L1_ALLOWED,...PB2P3C1_ALLOWED])];})),false);
  for(const fn of [p=>{p.implementationAllowed.push('production_binding_last_mile');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='child_process_spawn');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/os-process-binding.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'child_process_spawn',deniedScope:'x',exceptionAllowed:['local_synthetic_adapter_code'],exceptionScope:'x',paths:[RC+'src/local-synthetic-execution.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by WP-M1-L2-STAGE1-CODE-ONLY: the WP-M1-L1 authorization, frozen byte-identical to prep-policy.json at 1053632
// (the accepted HEAD of WP-M1-L1).
const FROZEN_M1L1_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-code-only-prep-policy.json');
const FROZEN_M1L1_POLICY_SHA256='32a6be2a4fb8475324ffb4c5dbfcaa59b0edc09ab7d7dd48b09568cc0bf6fb91';
const frozenM1L1=()=>JSON.parse(fs.readFileSync(FROZEN_M1L1_POLICY,'utf8'));
const m1l1b=p=>{const f=frozenM1L1();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromM1L1=fn=>p=>{m1l1b(p);fn(p);};
test('the WP-M1-L1 authorization is frozen with a fixed SHA-256 and size (the exact bytes of the WP-M1-L1 policy) and recorded exactly as retired',()=>{
  const bytes=fs.readFileSync(FROZEN_M1L1_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),FROZEN_M1L1_POLICY_SHA256);assert.equal(bytes.length,9099);
  const f=frozenM1L1();
  assert.equal(f.phase,'mvp-local-synthetic-execution-candy-counter-code-only');assert.equal(f.implementationAuthorizationScope,'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,M1L1_BASIS);assert.deepEqual(f.implementationAllowed,M1L1_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.equal(f.implementationDeniedExceptions.length,1);assert.deepEqual(f.implementationDeniedExceptions[0].paths,M1L1_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the WP-M1-L1 authorization is rejected (exact copy, byte-identical fixture, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',m1l1b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_M1L1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L1(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-real-port-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L1(p=>{p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L1(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-real-port-code-only';p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY';p.implementationAuthorizationBasis={...M1L2_BASIS};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L1(p=>{p.implementationAllowed=[...new Set([...M1L1_ALLOWED,...M1L2_ALLOWED])];})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenM1L1().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...M1L2_ALLOWED,...M1L1_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...M1L1_PATHS])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].exceptionAllowed=[...new Set([...p.implementationDeniedExceptions[0].exceptionAllowed,...M1L1_EXCEPTION_ALLOWED])];}),'preparation_scope_changed');
});

// Current state: MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY (WP-M1-L2-STAGE1-CODE-ONLY, decided by the
// human at baseline 1053632). Allowed: the 5 runner_controller_integration exception items, the boundary amendment, the CLI
// flow, the record and the Kiro evidence; the 148 earlier denied items unchanged and in order, none appended; four path-bound
// exceptions: runner_controller_integration over the 7 changed runner-controller files, and code-only exceptions (code
// reference, import and static contract; no real OS operation) of os_process_binding_execution, isolated_module_rule_change
// and real_os_primitive_release. Every child process, node runtime, generated Candidate and reference fixture execution
// denial and kiro_initiated_execution stay in force.
const M1L2_EXCEPTION_ALLOWED=['local_synthetic_adapter_code','local_synthetic_process_port_code','local_run_root_cwd_code','local_synthetic_tests','local_synthetic_mutation_tests'];
const M1L2_ALLOWED=[...M1L2_EXCEPTION_ALLOWED,'local_synthetic_boundary_test_amendment','local_synthetic_cli_flow_code','wp_m1_record','kiro_development_evidence'];
const M1L2_BASIS={mvpLocalSyntheticRealPortBaselineCommit:'105363292c04e0a4656bed3862e2379f37bb61a4',authorizedBy:'human',date:'2026-11-24',approvalRecord:'WP-M1-L2-STAGE1-CODE-ONLY'};
const M1L2_RC_PATHS=['src/local-synthetic-execution.ts','src/local-synthetic-real-port.ts','src/os-process-binding.ts','test/wp-m1-local-synthetic-execution.test.ts','test/wp-m1-local-real-port.test.ts',
  'test/os-process-binding.test.ts','test/boundary.test.ts'].map(p=>RC+p);
const M1L2_CODE_ONLY_EXCEPTIONS=[['os_process_binding_execution',['local_run_root_cwd_code'],['src/os-process-binding.ts','test/os-process-binding.test.ts'].map(p=>RC+p)],
  ['isolated_module_rule_change',['local_synthetic_boundary_test_amendment'],[RC+'test/boundary.test.ts']],
  ['real_os_primitive_release',['local_synthetic_process_port_code'],[RC+'src/local-synthetic-real-port.ts']]];
// Every execution denial of the WP-M1 / WP-M1-L2 Preflight that must stay: none of them is excepted or removed.
const M1L2_KEPT_EXECUTION_DENIALS=['child_process_spawn','node_runtime_execution','node_runtime_download','generated_candidate_execution','generated_candidate_import_or_evaluation',
  'reference_fixture_execution','real_candidate_execution','actual_os_process_lifecycle_testing','actual_process_signal_delivery','kiro_initiated_execution','in_process_candidate_or_target_execution',
  'measured_runrecord_emission','cli_runner_recorded_minting','task_a_verifier_or_contract_change','synthetic_evidence_promotion_to_measured','real_user_project_execution','production_target_execution',
  'execution_harness_cli','real_os_binding_execution_enablement','os_lifecycle_harness_execution_enablement','runner_integration_execution_constant_change','guest_execution','vm_lifecycle_execution'];
const M1L2_EXCEPTED=['runner_controller_integration','os_process_binding_execution','isolated_module_rule_change','real_os_primitive_release'];
const isM1L2Live=()=>livePolicy().phase==='mvp-local-synthetic-execution-candy-counter-real-port-code-only';
const asM1L2=fn=>{const p=livePolicy();fn(p);return p;};

test('WP-M1-L2 Stage 1: the 148 denied items unchanged and in order (none appended); exactly the 9 items allowed; four path-bound exceptions (7 + 2 + 1 + 1 paths); every execution denial kept; the other policy keys unchanged',()=>{
  if(!isM1L2Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenM1L1();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,M1L2_ALLOWED);assert.equal(p.implementationAllowed.length,9);for(const a of M1L2_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,M1L2_BASIS);
  assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),M1L2_EXCEPTED);
  for(const e of ex){
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.deniedScope,`The denied item ${e.denied} outside this exception.`);assert.ok(p.implementationDenied.includes(e.denied),e.denied);
    for(const q of e.paths){assert.ok(q.startsWith(RC),q);assert.ok(fs.existsSync(path.join(ROOT,q)),q);}
    for(const a of e.exceptionAllowed)assert.ok(M1L2_ALLOWED.includes(a),a);
    assert.match(e.exceptionScope,/^WP-M1-L2 Stage 1/);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  }
  assert.deepEqual(ex[0].exceptionAllowed,M1L2_EXCEPTION_ALLOWED);assert.deepEqual(ex[0].paths,M1L2_RC_PATHS);
  assert.match(ex[0].exceptionScope,/A REAL_LOCAL port is refused while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false and always for PRODUCTION; tests use fake file system, process and clock dependencies only;/);
  assert.match(ex[0].exceptionScope,/the network is not blocked and a local run is not isolated; TOCTOU NOT_PROVEN\./);
  assert.match(ex[0].exceptionScope,/The Task A Verifier is unchanged and its verdict stays UNVERIFIED; the real 24 trials stay NOT_RUN\./);
  for(const [i,[denied,allowed,paths]] of M1L2_CODE_ONLY_EXCEPTIONS.entries()){
    const e=ex[i+1];
    assert.equal(e.denied,denied);assert.deepEqual(e.exceptionAllowed,allowed);assert.deepEqual(e.paths,paths);
    // Code only: the exception text excludes every real OS operation.
    assert.ok(e.exceptionScope.includes(' Code only: a code reference, an import and a static contract; no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED false).'),denied);
    for(const q of e.paths)assert.ok(M1L2_RC_PATHS.includes(q),q);
  }
  for(const name of M1L2_KEPT_EXECUTION_DENIALS)assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const q of ['src/candidate-executor.ts','src/async-process-supervisor.ts','src/os-clock-timer.ts','src/index.ts','src/reference-probe-start-authority.ts','src/candidate-run-record.ts','src/trusted-capabilities.ts'].map(x=>RC+x))
    assert.ok(!ex.some(e=>e.paths.includes(q)),q);
  for(const item of M1L2_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('WP-M1-L2 Stage 1: the execution permission and every execution constant stay false; the real port is refused and unreachable; scripts, lockfile and workflow unchanged; the record exists',()=>{
  if(!isM1L2Live())return; // only while this scope is live
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of [['src/reference-probe-authorization.ts','export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['src/private-ledger-store.ts','export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_GRANT_AUTHORITY_BOUND = false as const;'],
    ['src/reference-probe-start-protocol.ts','export const START_AUTHORITY_OR_GATE_FENCE_BOUND = false as const;'],
    ['src/reference-probe-start-authority.ts','export const START_CAPABILITY_HOLDER_BOUND = false as const;'],
    ['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND = false as const;'],
    ['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],
    ['src/local-synthetic-execution.ts',"export const LOCAL_REQUIRED_NODE_VERSION = 'v22.18.0' as const;"],
    ['src/local-synthetic-execution.ts',"export const LOCAL_SYNTHETIC_ISOLATION = 'NONE_NOT_ISOLATED' as const;"],
    ['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  const adapter=fs.readFileSync(path.join(ROOT,RC,'src/local-synthetic-execution.ts'),'utf8');
  for(const s of ["'node:fs'","'node:child_process'","'./os-process-binding.ts'","'./async-process-supervisor.ts'","'./candidate-executor.ts'","'./local-synthetic-real-port.ts'"])assert.ok(!adapter.includes(s),s);
  const port=fs.readFileSync(path.join(ROOT,RC,'src/local-synthetic-real-port.ts'),'utf8');
  const issue=port.slice(port.indexOf('export function issueLocalRealPort'));
  assert.ok(issue.indexOf('if (!(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean))')>0&&issue.indexOf('if (!(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean))')<issue.indexOf('const deps = realLocalDeps();'));
  for(const s of ["'node:child_process'",'process.chdir','process.env','spawn('])assert.ok(!port.includes(s),s);
  assert.ok(!fs.existsSync(path.join(ROOT,RC,'src/reference-probe-native-helper-client.ts')),'no native helper');
  for(const f of ['src/index.ts','src/trusted-capabilities.ts'])assert.ok(!/local-synthetic-real-port|local-synthetic-execution/.test(fs.readFileSync(path.join(ROOT,RC,f),'utf8')),`not reachable from ${f}`);
  for(const f of fs.readdirSync(path.join(ROOT,'packages/synthetic-cli/src')))assert.ok(!fs.readFileSync(path.join(ROOT,'packages/synthetic-cli/src',f),'utf8').includes('local-synthetic-real-port'),`synthetic-cli/${f}`);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  const record=fs.readFileSync(path.join(ROOT,'docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md'),'utf8');
  assert.ok(record.includes('WP-M1-L2 Stage 1')&&record.includes('WP-M1-L2-STAGE1-CODE-ONLY'));
});
test('WP-M1-L2 Stage 1 authorization is accepted only as an exact match: no execution exception, no widening, no new denied item, no WP-M1-L1 fallback',t=>{
  if(!isM1L2Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_real_execution','reference_probe_execution','native_helper_code','child_process_spawn','generated_candidate_execution','reference_fixture_execution',
    'kiro_initiated_execution','network_access','git_push','node_runtime_download','local_synthetic_run_record_origin_code'])
    assert.equal(matchesAny(asM1L2(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asM1L2(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of M1L2_ALLOWED)assert.equal(matchesAny(asM1L2(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asM1L2(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asM1L2(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asM1L2(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions=frozenM1L1().implementationDeniedExceptions;})),false);
  for(const i of [0,1,2,3])assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`drop exception ${i}`);
  assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions.reverse();})),false);
  for(const name of M1L2_KEPT_EXECUTION_DENIALS)
    assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['local_synthetic_process_port_code'],exceptionScope:'x',paths:[RC+'src/local-synthetic-real-port.ts']});})),false,name);
  for(const i of [0,1,2,3])for(const extra of ['src/async-process-supervisor.ts','src/candidate-executor.ts','src/index.ts','src/os-clock-timer.ts','src/trusted-capabilities.ts','src/case-intake.ts','guest-agent/main.ts'].map(p=>RC+p))
    assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  for(const drop of M1L2_RC_PATHS)assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions[0].paths=p.implementationDeniedExceptions[0].paths.filter(x=>x!==drop);})),false,drop);
  for(const i of [1,2,3]){
    assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace(' no real OS operation:',' real OS operations allowed:');})),false,i);
    assert.equal(matchesAny(asM1L2(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push('local_synthetic_tests');})),false,i);
  }
  for(const phase of ['mvp-local-synthetic-execution-candy-counter-code-only','mvp-local-synthetic-execution-candy-counter-real-port','mvp-local-synthetic-execution-candy-counter-real-port-execution'])assert.equal(matchesAny(asM1L2(p=>{p.phase=phase;})),false,phase);
  for(const basis of [M1L1_BASIS,{...M1L2_BASIS,authorizedBy:'kiro'},{...M1L2_BASIS,approvalRecord:'WP-M1-L2-PREFLIGHT'},{...M1L2_BASIS,date:'2026-11-23'},
    {...M1L2_BASIS,mvpLocalSyntheticRealPortBaselineCommit:'023ef2682e2c239451d1f938230b421cfd1aba74'}])
    assert.equal(matchesAny(asM1L2(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  for(const fn of [p=>{p.implementationAllowed.push('local_synthetic_real_execution');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='child_process_spawn');},
    p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/async-process-supervisor.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'node_runtime_execution',deniedScope:'x',exceptionAllowed:['local_synthetic_process_port_code'],exceptionScope:'x',paths:[RC+'src/local-synthetic-real-port.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by STAGE2A_CODE_ONLY_GO: the WP-M1-L2 Stage 1 authorization, frozen byte-identical to prep-policy.json at 79570da
// (the accepted HEAD of WP-M1-L2-A1, which did not change the policy).
const FROZEN_M1L2_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-real-port-code-only-prep-policy.json');
const FROZEN_M1L2_POLICY_SHA256='2cb2e0a4abb858452623b1d4683d8a44f19aa6ae3effbcdaa0d4fcd4c9c862a9';
const frozenM1L2=()=>JSON.parse(fs.readFileSync(FROZEN_M1L2_POLICY,'utf8'));
const m1l2b=p=>{const f=frozenM1L2();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromM1L2=fn=>p=>{m1l2b(p);fn(p);};
test('the WP-M1-L2 Stage 1 authorization is frozen with a fixed SHA-256 and size (the exact bytes of the WP-M1-L2-A1 policy) and recorded exactly as retired',()=>{
  const bytes=fs.readFileSync(FROZEN_M1L2_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),FROZEN_M1L2_POLICY_SHA256);assert.equal(bytes.length,13296);
  const f=frozenM1L2();
  assert.equal(f.phase,'mvp-local-synthetic-execution-candy-counter-real-port-code-only');assert.equal(f.implementationAuthorizationScope,'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,M1L2_BASIS);assert.deepEqual(f.implementationAllowed,M1L2_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),M1L2_EXCEPTED);assert.deepEqual(f.implementationDeniedExceptions[0].paths,M1L2_RC_PATHS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
  const {implementationDeniedExceptions:_e,...noException}=f;assert.equal(retiredAuthorizationMatches(noException),false);
});
test('re-enabling the WP-M1-L2 Stage 1 authorization is rejected (exact copy, byte-identical fixture, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',m1l2b),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_M1L2_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L2(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-stage2a-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L2(p=>{p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1L2(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-stage2a-code-only';p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY';p.implementationAuthorizationBasis={...M1S2A_BASIS};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenM1L2().implementationDeniedExceptions[1]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...M1S2A_ALLOWED,...M1L2_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths=[...new Set([...p.implementationDeniedExceptions[0].paths,...M1L2_RC_PATHS])];}),'preparation_scope_changed');
});

// Current state: MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY (STAGE2A_CODE_ONLY_GO, decided by the human at
// baseline 79570da). Code approval only: both execution permissions stay false. Allowed: the 4 runner_controller_integration
// items, the CLI flow, the bundle, the boundary amendment, the record and the Kiro evidence; the 148 earlier denied items
// unchanged and in order, none appended; four path-bound code-only exceptions.
const M1S2A_RC_ALLOWED=['local_synthetic_result_origin_code','local_synthetic_process_port_code','local_synthetic_tests','local_synthetic_mutation_tests'];
const M1S2A_ALLOWED=[...M1S2A_RC_ALLOWED,'local_synthetic_cli_flow_code','local_synthetic_bundle_code','local_synthetic_boundary_test_amendment','wp_m1_record','kiro_development_evidence'];
const M1S2A_BASIS={mvpLocalSyntheticStage2aBaselineCommit:'79570da1872efef7d75e740b5dc93fa0818fb4fe',authorizedBy:'human',date:'2026-11-25',approvalRecord:'STAGE2A_CODE_ONLY_GO'};
const SC='packages/synthetic-cli/';
const M1S2A_EXCEPTIONS=[['runner_controller_integration',M1S2A_RC_ALLOWED,['src/local-synthetic-execution.ts','src/local-synthetic-real-port.ts','test/wp-m1-local-synthetic-execution.test.ts','test/wp-m1-local-real-port.test.ts'].map(p=>RC+p)],
  ['execution_harness_cli',['local_synthetic_cli_flow_code'],['src/cli.ts','src/bin.ts','src/local-flow.ts','test/cli.test.ts','test/local-flow.test.ts','test/local-real-flow.test.ts','test/support.ts'].map(p=>SC+p)],
  ['real_os_primitive_release',['local_synthetic_cli_flow_code'],[SC+'src/local-flow.ts']],
  ['isolated_module_rule_change',['local_synthetic_boundary_test_amendment'],[SC+'test/static-boundary.test.ts']]];
const M1S2A_KEPT_EXECUTION_DENIALS=[...M1L2_KEPT_EXECUTION_DENIALS.filter(x=>x!=='execution_harness_cli'),'os_process_binding_execution','apps_studio_change','evidence_publication'];
const isM1S2ALive=()=>livePolicy().phase==='mvp-local-synthetic-execution-candy-counter-stage2a-code-only';
const asM1S2A=fn=>{const p=livePolicy();fn(p);return p;};

test('WP-M1-L2 Stage 2A: the 148 denied items unchanged and in order (none appended); exactly the 9 items allowed; four path-bound code-only exceptions; every execution denial kept; the other policy keys unchanged',()=>{
  if(!isM1S2ALive())return; // only while this scope is live
  const p=livePolicy();const prev=frozenM1L2();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);assert.equal(new Set(p.implementationDenied).size,148);
  assert.deepEqual(p.implementationAllowed,M1S2A_ALLOWED);assert.equal(p.implementationAllowed.length,9);for(const a of M1S2A_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,M1S2A_BASIS);
  assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),M1S2A_EXCEPTIONS.map(x=>x[0]));
  for(const [i,[denied,allowed,paths]] of M1S2A_EXCEPTIONS.entries()){
    const e=ex[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.denied,denied);assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);assert.deepEqual(e.exceptionAllowed,allowed);assert.deepEqual(e.paths,paths);
    for(const q of e.paths)assert.ok(fs.existsSync(path.join(ROOT,q)),q);
    assert.match(e.exceptionScope,/^WP-M1-L2 Stage 2A: /);
    // Code approval only: the text excludes every real OS operation and every execution permission.
    assert.ok(e.exceptionScope.includes(' Code only: a code connection and a static contract; no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false).'),denied);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  }
  // The recorded correction of the Stage 1 text: the sixth REAL_OPERATIONS reference is the gated real run-root factory.
  assert.ok(ex[0].exceptionScope.includes('the sixth REAL_OPERATIONS reference of os-process-binding.ts is the gated real run-root factory createRealRunRootProcessPrimitive'));
  for(const name of M1S2A_KEPT_EXECUTION_DENIALS)assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const q of ['src/os-process-binding.ts','src/async-process-supervisor.ts','src/candidate-run-record.ts','src/index.ts','test/boundary.test.ts'].map(x=>RC+x))assert.ok(!ex.some(e=>e.paths.includes(q)),q);
  assert.ok(!ex.some(e=>e.paths.some(q=>q.startsWith('apps/'))));
  for(const item of M1S2A_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('WP-M1-L2 Stage 2A: both execution permissions stay false; local-run is refused; the real port is named by local-flow.ts only; Studio, scripts, lockfile and workflow unchanged; the record exists',()=>{
  if(!isM1S2ALive())return; // only while this scope is live
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;'],
    ['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND = false as const;'],['src/local-synthetic-execution.ts',"export const LOCAL_REQUIRED_NODE_VERSION = 'v22.18.0' as const;"],
    ['src/reference-probe-start-authority.ts','export const START_CAPABILITY_HOLDER_BOUND = false as const;'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  const port=fs.readFileSync(path.join(ROOT,RC,'src/local-synthetic-real-port.ts'),'utf8');
  const issue=port.slice(port.indexOf('export function issueLocalRealPort'));
  assert.ok(issue.indexOf("if (!(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED as boolean)) denied.push('local_run_root_real_start_not_authorized');")>0&&issue.indexOf('if (denied.length > 0) return')<issue.indexOf('const deps = realLocalDeps();'));
  for(const f of fs.readdirSync(path.join(ROOT,SC,'src')))assert.equal(fs.readFileSync(path.join(ROOT,SC,'src',f),'utf8').includes('local-synthetic-real-port'),f==='local-flow.ts',f);
  const cli=fs.readFileSync(path.join(ROOT,SC,'src/cli.ts'),'utf8');
  assert.ok(cli.includes("io.err('local-run is asynchronous: run it through the command-line entry (bin.ts).');"));
  assert.ok(!fs.existsSync(path.join(ROOT,RC,'src/reference-probe-native-helper-client.ts')),'no native helper');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  const record=fs.readFileSync(path.join(ROOT,'docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md'),'utf8');
  assert.ok(record.includes('WP-M1-L2 Stage 2A')&&record.includes('STAGE2A_CODE_ONLY_GO'));
});
test('WP-M1-L2 Stage 2A authorization is accepted only as an exact match: no execution exception, no widening, no new denied item, no Stage 1 fallback',t=>{
  if(!isM1S2ALive())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_real_execution','child_process_spawn','node_runtime_execution','kiro_initiated_execution','network_access','git_push','studio_screens','local_synthetic_process_port_tests'])
    assert.equal(matchesAny(asM1S2A(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asM1S2A(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of M1S2A_ALLOWED)assert.equal(matchesAny(asM1S2A(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asM1S2A(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asM1S2A(p=>{p.implementationDenied.reverse();})),false);
  assert.equal(matchesAny(asM1S2A(p=>{delete p.implementationDeniedExceptions;})),false);
  assert.equal(matchesAny(asM1S2A(p=>{p.implementationDeniedExceptions=frozenM1L2().implementationDeniedExceptions;})),false);
  for(const i of [0,1,2,3])assert.equal(matchesAny(asM1S2A(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`drop exception ${i}`);
  for(const name of M1S2A_KEPT_EXECUTION_DENIALS)
    assert.equal(matchesAny(asM1S2A(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['local_synthetic_cli_flow_code'],exceptionScope:'x',paths:[SC+'src/local-flow.ts']});})),false,name);
  for(const i of [0,1,2,3])for(const extra of [RC+'src/os-process-binding.ts',RC+'test/boundary.test.ts',SC+'src/case-flow.ts','apps/studio/src/main/bundle-adapter.ts',RC+'src/async-process-supervisor.ts'])
    assert.equal(matchesAny(asM1S2A(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  for(const i of [0,1,2,3])assert.equal(matchesAny(asM1S2A(p=>{p.implementationDeniedExceptions[i].exceptionScope=p.implementationDeniedExceptions[i].exceptionScope.replace(' no execution permission is given',' the execution permission is given');})),false,i);
  for(const phase of ['mvp-local-synthetic-execution-candy-counter-real-port-code-only','mvp-local-synthetic-execution-candy-counter-stage2b','mvp-local-synthetic-execution-candy-counter-stage2a'])assert.equal(matchesAny(asM1S2A(p=>{p.phase=phase;})),false,phase);
  for(const basis of [M1L2_BASIS,{...M1S2A_BASIS,authorizedBy:'kiro'},{...M1S2A_BASIS,approvalRecord:'STAGE2B_GO'},{...M1S2A_BASIS,date:'2026-11-24'},{...M1S2A_BASIS,mvpLocalSyntheticStage2aBaselineCommit:'32fe1e680d04243f516a7f9b24e7471b783e63e2'}])
    assert.equal(matchesAny(asM1S2A(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  for(const fn of [p=>{p.implementationAllowed.push('local_synthetic_real_execution');},p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='child_process_spawn');},
    p=>{p.implementationDeniedExceptions[1].paths.push(SC+'src/case-flow.ts');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'node_runtime_execution',deniedScope:'x',exceptionAllowed:['local_synthetic_cli_flow_code'],exceptionScope:'x',paths:[SC+'src/local-flow.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by WP-M1-L2-STAGE2B-PREP: the WP-M1-L2 Stage 2A authorization, frozen byte-identical to prep-policy.json at 35d6fd3
// (the accepted HEAD of Stage 2A-A1, which did not change the policy).
const FROZEN_M1S2A_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2a-code-only-prep-policy.json');
const FROZEN_M1S2A_POLICY_SHA256='d63917443b43998768ea7cded136b5f8466e47448b8058cd23337b908186b594';
const frozenM1S2A=()=>JSON.parse(fs.readFileSync(FROZEN_M1S2A_POLICY,'utf8'));
const m1s2ab=p=>{const f=frozenM1S2A();for(const k of ['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDenied','implementationDeniedExceptions'])p[k]=structuredClone(f[k]);};
const fromM1S2A=fn=>p=>{m1s2ab(p);fn(p);};
test('the WP-M1-L2 Stage 2A authorization is frozen with a fixed SHA-256 and size (the exact bytes of the Stage 2A-A1 policy) and recorded exactly as retired',()=>{
  const bytes=fs.readFileSync(FROZEN_M1S2A_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),FROZEN_M1S2A_POLICY_SHA256);assert.equal(bytes.length,13172);
  const f=frozenM1S2A();
  assert.equal(f.phase,'mvp-local-synthetic-execution-candy-counter-stage2a-code-only');assert.deepEqual(f.implementationAuthorizationBasis,M1S2A_BASIS);assert.deepEqual(f.implementationAllowed,M1S2A_ALLOWED);
  assert.equal(f.implementationDenied.length,148);assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),M1S2A_EXCEPTIONS.map(x=>x[0]));
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  assert.equal(retiredAuthorizationMatches({...f,implementationDeniedExceptions:livePolicy().implementationDeniedExceptions}),false);
});
test('re-enabling the WP-M1-L2 Stage 2A authorization is rejected (exact copy, byte-identical fixture, relabelled or unioned)',t=>{
  rejects(t,d=>update(d,'prep-policy.json',m1s2ab),'preparation_scope_changed');
  rejects(t,d=>fs.copyFileSync(FROZEN_M1S2A_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1S2A(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only';})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',fromM1S2A(p=>{p.phase='mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only';p.implementationAuthorizationScope='MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY';p.implementationAuthorizationBasis={...M1S2B_BASIS};})),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed=[...new Set([...M1S2B_ALLOWED,...M1S2A_ALLOWED])];}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenM1S2A().implementationDeniedExceptions[2]);}),'preparation_scope_changed');
});

// Current state: MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY (WP-M1-L2-STAGE2B-PREP, decided by the human
// at baseline 35d6fd3). Code, policy and test preparation only: both execution permissions stay false; the execution scope
// is an unapplied proposal. Five path-bound code-only exceptions; every execution denial kept.
const M1S2B_RC_ALLOWED=['local_synthetic_process_port_code','local_synthetic_tests','local_synthetic_mutation_tests'];
const M1S2B_ALLOWED=[...M1S2B_RC_ALLOWED,'local_synthetic_cli_flow_code','local_synthetic_human_entry_code','local_synthetic_boundary_test_amendment','wp_m1_record','kiro_development_evidence'];
const M1S2B_BASIS={mvpLocalSyntheticStage2bPrepBaselineCommit:'35d6fd340dabecc6083b0bbcddc5e1f8023e31b0',authorizedBy:'human',date:'2026-11-25',approvalRecord:'WP-M1-L2-STAGE2B-PREP'};
const M1S2B_EXCEPTIONS=[['runner_controller_integration',M1S2B_RC_ALLOWED,['src/local-synthetic-execution.ts','src/local-synthetic-real-port.ts','test/wp-m1-local-synthetic-execution.test.ts','test/wp-m1-local-real-port.test.ts','test/os-process-binding.test.ts','test/boundary.test.ts'].map(p=>RC+p)],
  ['os_process_binding_execution',['local_synthetic_tests'],[RC+'test/os-process-binding.test.ts']],
  ['isolated_module_rule_change',['local_synthetic_boundary_test_amendment'],[RC+'test/boundary.test.ts',SC+'test/static-boundary.test.ts']],
  ['execution_harness_cli',['local_synthetic_cli_flow_code','local_synthetic_human_entry_code'],['src/cli.ts','src/local-flow.ts','src/local-real-run.ts','test/cli.test.ts','test/local-real-flow.test.ts'].map(p=>SC+p)],
  ['real_os_primitive_release',['local_synthetic_human_entry_code'],[SC+'src/local-real-run.ts']]];
// Every execution denial that the unapplied execution scope would need: none of them is excepted in this preparation scope.
const M1S2B_EXECUTION_DENIALS=['child_process_spawn','node_runtime_execution','generated_candidate_execution','generated_candidate_import_or_evaluation','reference_fixture_execution','real_candidate_execution',
  'runner_integration_execution_constant_change','actual_process_signal_delivery','actual_signal_zero_probe','actual_os_process_lifecycle_testing','real_os_binding_execution_enablement'];
const M1S2B_KEPT=[...M1S2B_EXECUTION_DENIALS,'kiro_initiated_execution','production_target_execution','production_capability_enablement','production_binding_last_mile','measured_pass','measured_runrecord_emission',
  'measured_evidence_issuance','synthetic_evidence_promotion_to_measured','real_os_verified_evidence_generation','real_os_verified_evidence_issuance','network_access','node_runtime_download','real_user_project_execution',
  'task_a_verifier_or_contract_change','apps_studio_change','evidence_publication','automatic_recovery_with_unverified_ownership','git_push','pr_merge'];
const isM1S2BLive=()=>livePolicy().phase==='mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only';
const asM1S2B=fn=>{const p=livePolicy();fn(p);return p;};

test('WP-M1-L2 Stage 2B prep: the 148 denied items unchanged and in order (none appended); exactly the 8 items allowed; five path-bound code-only exceptions; no execution denial excepted; the other policy keys unchanged',()=>{
  if(!isM1S2BLive())return; // only while this scope is live
  const p=livePolicy();const prev=frozenM1S2A();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,M1S2B_ALLOWED);assert.equal(p.implementationAllowed.length,8);for(const a of M1S2B_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,M1S2B_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),M1S2B_EXCEPTIONS.map(x=>x[0]));
  for(const [i,[denied,allowed,paths]] of M1S2B_EXCEPTIONS.entries()){
    const e=ex[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
    assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);assert.deepEqual(e.exceptionAllowed,allowed);assert.deepEqual(e.paths,paths);
    for(const q of e.paths)assert.ok(fs.existsSync(path.join(ROOT,q)),q);
    assert.match(e.exceptionScope,/^WP-M1-L2 Stage 2B prep: /);
    assert.ok(e.exceptionScope.includes(' Code only: no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false); the human entry is not run.'),denied);
    assert.match(e.exceptionScope,/ Code only: in production this is always REFUSED\. Every execution gate, execution constant and the Candidate run entry stay as they are \(REFUSED\)\. Nothing is executed\.$/);
  }
  for(const name of M1S2B_KEPT)assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  assert.ok(!ex.some(e=>e.paths.some(q=>q.startsWith('apps/')||q===RC+'src/os-process-binding.ts'||q===RC+'src/async-process-supervisor.ts')));
  for(const item of M1S2B_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('WP-M1-L2 Stage 2B prep: both execution permissions stay false; the real issuer refuses under a test runner; REAL_LOCAL only from the claimed issuer; the real port is named by the human entry only; scripts, lockfile, workflow unchanged; the record exists',()=>{
  if(!isM1S2BLive())return; // only while this scope is live
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;'],
    ['src/local-synthetic-execution.ts',"export const LOCAL_REQUIRED_NODE_VERSION = 'v22.18.0' as const;"],['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND = false as const;'],
    ['src/local-synthetic-real-port.ts',"if (process.env.NODE_TEST_CONTEXT !== undefined || process.env.VITEST !== undefined) denied.push('test_runner_detected');"],
    ['src/local-synthetic-real-port.ts','const REAL_LOCAL_ISSUER = claimRealLocalPortIssuer();'],['guest-agent/main.ts','export const AGENT_EXECUTION_ENABLED = false;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const [file,line] of RP_EXECUTION_CONSTANTS)assert.ok(fs.readFileSync(path.join(ROOT,file),'utf8').includes(line),`${file}: ${line}`);
  for(const f of fs.readdirSync(path.join(ROOT,SC,'src')))assert.equal(fs.readFileSync(path.join(ROOT,SC,'src',f),'utf8').split('\n').filter(l=>!/^\s*\/\//.test(l)).join('\n').includes('local-synthetic-real-port'),f==='local-real-run.ts',f);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));
  for(const c of CG_SCRIPT_CHANGES)assert.equal(pkg.scripts[c.script],c.after,c.script);
  assert.ok(!Object.values(pkg.scripts).some(v=>v.includes('local-real-run')));
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'package-lock.json'))).digest('hex'),CG_PACKAGE_LOCK_SHA256);
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,'.github/workflows/verify.yml'))).digest('hex'),CI_VERIFY_WORKFLOW_SHA256);
  const record=fs.readFileSync(path.join(ROOT,'docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md'),'utf8');
  assert.ok(record.includes('WP-M1-L2 Stage 2B prep')&&record.includes('WP-M1-L2-STAGE2B-PREP'));
});
test('WP-M1-L2 Stage 2B prep authorization is accepted only as an exact match: no execution exception, no widening, no new denied item, no Stage 2A fallback',t=>{
  if(!isM1S2BLive())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_real_execution','child_process_spawn','node_runtime_execution','kiro_initiated_execution','network_access','git_push','local_synthetic_result_origin_code'])
    assert.equal(matchesAny(asM1S2B(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asM1S2B(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const item of M1S2B_ALLOWED)assert.equal(matchesAny(asM1S2B(p=>{p.implementationAllowed=p.implementationAllowed.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asM1S2B(p=>{p.implementationDenied.push('extra_denied_item');})),false);
  assert.equal(matchesAny(asM1S2B(p=>{delete p.implementationDeniedExceptions;})),false);
  for(const i of [0,1,2,3,4])assert.equal(matchesAny(asM1S2B(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`drop exception ${i}`);
  // The execution exceptions of the unapplied proposal are not accepted in this scope.
  for(const name of M1S2B_EXECUTION_DENIALS)
    assert.equal(matchesAny(asM1S2B(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:`The denied item ${name} outside this exception.`,exceptionAllowed:['local_synthetic_human_entry_code'],exceptionScope:'x',paths:[SC+'src/local-real-run.ts']});})),false,name);
  for(const i of [0,1,2,3,4])for(const extra of [RC+'src/os-process-binding.ts',RC+'src/async-process-supervisor.ts',SC+'src/case-flow.ts','apps/studio/src/main/bundle-adapter.ts'])
    assert.equal(matchesAny(asM1S2B(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  for(const basis of [M1S2A_BASIS,{...M1S2B_BASIS,authorizedBy:'kiro'},{...M1S2B_BASIS,approvalRecord:'WP-M1-L2-STAGE2B-RUN'}])assert.equal(matchesAny(asM1S2B(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  for(const fn of [p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!=='child_process_spawn');},p=>{p.implementationAuthorizationBasis.authorizedBy='kiro';},
    p=>{p.implementationDeniedExceptions.push({denied:'node_runtime_execution',deniedScope:'x',exceptionAllowed:['local_synthetic_human_entry_code'],exceptionScope:'x',paths:[SC+'src/local-real-run.ts']});}])
    rejects(t,d=>update(d,'prep-policy.json',fn),'preparation_scope_changed');
});

// Retired by STAGE2B-PLACEMENT-READBACK-FIX: the Stage 2B prep authorization, frozen byte-identical to prep-policy.json at 2ca67f4.
const FROZEN_M1S2B_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only-prep-policy.json');
const frozenM1S2B=()=>JSON.parse(fs.readFileSync(FROZEN_M1S2B_POLICY,'utf8'));
test('the Stage 2B prep authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_M1S2B_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'04f296ed9a4be9590e7c71a12c1c943e74a746d87b33bc8dfee0b331477080a0');assert.equal(bytes.length,13840);
  const f=frozenM1S2B();
  assert.equal(f.phase,'mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only');assert.deepEqual(f.implementationAuthorizationBasis,M1S2B_BASIS);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_M1S2B_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenM1S2B().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
});

// Current state: MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PLACEMENT_FIX_CODE_ONLY (decided by the human at baseline 2ca67f4
// after the first RUN-ONCE). Code only; both execution permissions stay false; two path-bound code-only exceptions.
const M1S2P_RC_ALLOWED=['local_synthetic_process_port_code','local_synthetic_tests','local_synthetic_mutation_tests'];
const M1S2P_ALLOWED=[...M1S2P_RC_ALLOWED,'local_synthetic_cli_flow_code','wp_m1_record','kiro_development_evidence'];
const M1S2P_BASIS={mvpLocalSyntheticStage2bPlacementFixBaselineCommit:'2ca67f43c61cfc26b1333b942ec36f61af89f1ac',authorizedBy:'human',date:'2026-11-26',approvalRecord:'STAGE2B-PLACEMENT-READBACK-FIX'};
const M1S2P_EXCEPTIONS=[['runner_controller_integration',M1S2P_RC_ALLOWED,['src/local-synthetic-real-port.ts','test/wp-m1-local-real-port.test.ts'].map(p=>RC+p)],
  ['execution_harness_cli',['local_synthetic_cli_flow_code'],['src/cli.ts','test/local-real-flow.test.ts'].map(p=>SC+p)]];
const isM1S2PLive=()=>livePolicy().phase==='mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only';
const asM1S2P=fn=>{const p=livePolicy();fn(p);return p;};
test('Stage 2B placement fix: the 148 denied items unchanged (none appended); exactly the 6 items allowed; two path-bound code-only exceptions; every execution denial kept; both permissions false',()=>{
  if(!isM1S2PLive())return; // only while this scope is live
  const p=livePolicy();const prev=frozenM1S2B();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,M1S2P_ALLOWED);for(const a of M1S2P_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,M1S2P_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),M1S2P_EXCEPTIONS.map(x=>x[0]));
  for(const [i,[denied,allowed,paths]] of M1S2P_EXCEPTIONS.entries()){
    const e=ex[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);assert.deepEqual(e.exceptionAllowed,allowed);assert.deepEqual(e.paths,paths);
    assert.match(e.exceptionScope,/^WP-M1-L2 Stage 2B placement read-back fix: /);
    assert.ok(e.exceptionScope.includes('no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false)'),denied);
  }
  for(const name of M1S2B_KEPT)assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  const port=fs.readFileSync(path.join(ROOT,RC,'src/local-synthetic-real-port.ts'),'utf8');
  assert.ok(port.includes('writeExclusive: (p, bytes, mode) => writeExclusiveExact(REAL_FILE_SYS, p, bytes, mode),')&&port.includes('(st.mode & 0o777) !== w.mode'),'fchmod placement; exact read-back kept');
  const record=fs.readFileSync(path.join(ROOT,'docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md'),'utf8');
  assert.ok(record.includes('Stage 2B placement read-back fix')&&record.includes('STAGE2B-PLACEMENT-READBACK-FIX'));
  for(const item of M1S2P_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('Stage 2B placement fix authorization is accepted only as an exact match: no execution exception, no widening, no prep fallback',t=>{
  if(!isM1S2PLive())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_human_entry_code','child_process_spawn','local_synthetic_boundary_test_amendment'])assert.equal(matchesAny(asM1S2P(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asM1S2P(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const i of [0,1])assert.equal(matchesAny(asM1S2P(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`drop ${i}`);
  for(const i of [0,1])for(const extra of [RC+'src/os-process-binding.ts',RC+'test/boundary.test.ts',SC+'src/local-real-run.ts',SC+'src/local-flow.ts'])assert.equal(matchesAny(asM1S2P(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  for(const name of M1S2B_EXECUTION_DENIALS)assert.equal(matchesAny(asM1S2P(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['local_synthetic_process_port_code'],exceptionScope:'x',paths:[RC+'src/local-synthetic-real-port.ts']});})),false,name);
  for(const basis of [M1S2B_BASIS,{...M1S2P_BASIS,authorizedBy:'kiro'},{...M1S2P_BASIS,date:'2026-11-25'}])assert.equal(matchesAny(asM1S2P(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push(RC+'src/os-process-binding.ts');}),'preparation_scope_changed');
});

// Retired by PRODUCT-COMPLETION-WP1-20261126: the Stage 2B placement read-back fix authorization, frozen byte-identical to
// prep-policy.json at bba37fb.
const FROZEN_M1S2P_POLICY=path.join(ROOT,'tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only-prep-policy.json');
const frozenM1S2P=()=>JSON.parse(fs.readFileSync(FROZEN_M1S2P_POLICY,'utf8'));
test('the Stage 2B placement fix authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_M1S2P_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'476235dba723f8014da41cff73fd233b81f4687fdc90afe296c46bdfa136f8dd');assert.equal(bytes.length,9401);
  const f=frozenM1S2P();
  assert.equal(f.phase,'mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only');assert.deepEqual(f.implementationAuthorizationBasis,M1S2P_BASIS);
  assert.deepEqual(f.implementationAllowed,M1S2P_ALLOWED);assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),M1S2P_EXCEPTIONS.map(x=>x[0]));
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_M1S2P_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenM1S2P().implementationDeniedExceptions[0]);}),'preparation_scope_changed');
});

// Current state: PRODUCT_COMPLETION_WP1_EVIDENCE_DISPLAY_ACCURACY_CODE_ONLY (decided by the human at baseline bba37fb after
// the Stage 2B RUN-ONCE). Display only; both execution permissions stay false; three path-bound display-only exceptions.
// WP1-V10B-TEST-CONFINEMENT-20261126: probe_harness_test_confinement appended (7 allowed items).
const PC1_ALLOWED=['evidence_display_cli_code','evidence_display_studio_code','evidence_display_tests','authorization_policy_migration','previous_policy_freezing','kiro_development_evidence','probe_harness_test_confinement'];
const PC1_BASIS={productCompletionWp1BaselineCommit:'bba37fb6c9591527e020644793850396eceff624',authorizedBy:'human',date:'2026-11-26',approvalRecord:'PRODUCT-COMPLETION-WP1-20261126'};
const PC1_STUDIO_ALLOWED=['evidence_display_studio_code','evidence_display_tests'];
const PC1_STUDIO_PATHS=['src/main/bundle-adapter.ts','src/shared/bundle-view.ts','src/shared/status.ts','src/renderer/components/evidence/EvidenceViews.tsx','src/renderer/components/evidence/EvidencePanel.tsx',
  'src/renderer/components/evidence/ReferencePanel.tsx','src/renderer/screens/EvidenceScreen.tsx','src/renderer/styles/screens.css','test/main/bundle-adapter.test.ts','test/renderer/studio.test.tsx',
  'test/renderer/screens.test.tsx','test/renderer/a11y.test.tsx','test/shared/status.test.ts','test/support/bundles.ts',
  // WP1-TEST-CLOSEOUT-20261126: the one added path.
  'test/renderer/layout-components.test.tsx'].map(p=>'apps/studio/'+p);
const PC1_EXCEPTIONS=[['ui',PC1_STUDIO_ALLOWED,PC1_STUDIO_PATHS],['apps_studio_change',PC1_STUDIO_ALLOWED,PC1_STUDIO_PATHS],
  ['execution_harness_cli',['evidence_display_cli_code','evidence_display_tests'],['src/cli.ts','test/cli.test.ts','test/local-real-flow.test.ts'].map(p=>SC+p)]];
// Never reachable through any WP-1 exception: the Verifier, the bundle format, the execution code and the entries.
const PC1_FORBIDDEN_PATHS=['packages/verifier-core/src/index.ts',SC+'src/bundle.ts',SC+'src/labels.ts',SC+'src/local-flow.ts',SC+'src/local-real-run.ts',SC+'test/static-boundary.test.ts',
  RC+'src/local-synthetic-execution.ts',RC+'src/local-synthetic-real-port.ts',RC+'src/os-process-binding.ts','apps/studio/src/main/ipc-handlers.ts','apps/studio/src/main/security.ts',
  'apps/studio/src/preload/api.ts','apps/studio/src/shared/ipc.ts','apps/studio/test/static/boundary.test.ts','apps/studio/test/e2e/studio.e2e.ts','package.json','package-lock.json','.github/workflows/verify.yml',
  // WP1-TEST-CLOSEOUT-20261126: the shared test data stays unchanged; the B2 Entry migration test needs no exception.
  'apps/studio/test/support/view.ts','apps/studio/test/renderer/harness.tsx','tools/b2-entry/test/authorization-migration.test.mjs','tools/b2-entry/lib/authorization.mjs'];
const isPC1Live=()=>livePolicy().phase==='product-completion-wp1-evidence-display-accuracy-code-only';
const asPC1=fn=>{const p=livePolicy();fn(p);return p;};
test('Product Completion WP-1: the 148 denied items unchanged (none appended); exactly the 7 items allowed; three path-bound display-only exceptions; every execution denial kept; both permissions false',()=>{
  if(!isPC1Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenM1S2P();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,PC1_ALLOWED);for(const a of PC1_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  assert.deepEqual(p.implementationAuthorizationBasis,PC1_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  const ex=p.implementationDeniedExceptions;
  assert.deepEqual(ex.map(e=>e.denied),PC1_EXCEPTIONS.map(x=>x[0]));
  for(const [i,[denied,allowed,paths]] of PC1_EXCEPTIONS.entries()){
    const e=ex[i];
    assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);assert.deepEqual(e.exceptionAllowed,allowed);assert.deepEqual(e.paths,paths);
    assert.equal(e.deniedScope,`The denied item ${denied} outside this exception.`);
    assert.match(e.exceptionScope,/^Product Completion WP-1 Evidence display accuracy: /);
    if(denied!=='execution_harness_cli')assert.ok(e.exceptionScope.includes('WP1-TEST-CLOSEOUT-20261126: also test/renderer/layout-components.test.tsx, only to state the FIXTURE origin its fixture expectations assume.'),denied);
    assert.ok(e.exceptionScope.includes('no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false)'),denied);
    assert.ok(e.exceptionScope.includes('the Evidence Bundle format (packages/synthetic-cli/src/bundle.ts and labels.ts)'),denied);
    for(const f of PC1_FORBIDDEN_PATHS)assert.ok(!e.paths.includes(f),`${denied} ${f}`);
    for(const f of e.paths)assert.ok(!f.includes('*'),`${denied} ${f}: no glob`);
  }
  // The three excepted items stay denied outside their exception; every other kept denial has no exception at all.
  for(const name of M1S2B_KEPT)assert.ok(p.implementationDenied.includes(name)&&(PC1_EXCEPTIONS.some(x=>x[0]===name)||!ex.some(x=>x.denied===name)),name);
  for(const name of ['task_a_verifier_or_contract_change','renderer_verdict_generation','renderer_evidence_mutation','synthetic_evidence_promotion_to_measured','evidence_publication','ipc_unlisted_or_unvalidated_channel','dependency_addition','packaging_or_distribution','git_push'])
    assert.ok(p.implementationDenied.includes(name)&&!ex.some(x=>x.denied===name),name);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const item of PC1_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('Product Completion WP-1 authorization is accepted only as an exact match: no execution exception, no widening, no fallback to the retired scope',t=>{
  if(!isPC1Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['local_synthetic_cli_flow_code','local_synthetic_process_port_code','child_process_spawn','mvp_studio_code','studio_macos_packaging_local'])assert.equal(matchesAny(asPC1(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPC1(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const i of [0,1,2])assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`drop ${i}`);
  for(const i of [0,1,2])for(const extra of PC1_FORBIDDEN_PATHS)assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} ${extra}`);
  for(const i of [0,1])assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions[i].paths=['apps/studio/src/**','apps/studio/test/**'];})),false,`glob ${i}`);
  for(const name of M1S2B_EXECUTION_DENIALS)assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['evidence_display_cli_code'],exceptionScope:'x',paths:[SC+'src/cli.ts']});})),false,name);
  for(const name of ['task_a_verifier_or_contract_change','renderer_verdict_generation','evidence_publication'])assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['evidence_display_studio_code'],exceptionScope:'x',paths:['apps/studio/src/main/bundle-adapter.ts']});})),false,name);
  for(const basis of [M1S2P_BASIS,{...PC1_BASIS,authorizedBy:'kiro'},{...PC1_BASIS,date:'2026-11-25'},{...PC1_BASIS,productCompletionWp1BaselineCommit:'2ca67f43c61cfc26b1333b942ec36f61af89f1ac'},{...PC1_BASIS,approvalRecord:'PENDING_HUMAN_APPROVAL'}])
    assert.equal(matchesAny(asPC1(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  // The retired scope's own exceptions or allowed items are never carried into this one.
  assert.equal(matchesAny(asPC1(p=>{p.implementationDeniedExceptions.push(frozenM1S2P().implementationDeniedExceptions[0]);})),false);
  assert.equal(matchesAny(asPC1(p=>{p.phase=frozenM1S2P().phase;})),false);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[2].paths.push(SC+'src/labels.ts');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push('apps/studio/src/main/ipc-handlers.ts');}),'preparation_scope_changed');
});

// WP1-V10B-TEST-CONFINEMENT-20261126: the one appended allowed item names exactly six B1 / B2 Entry test files; it adds
// no exception and reaches no production script, guest fixture, harness library, configuration or product code.
const PC1_V10B_FILES=['tools/b1/test/harness.test.mjs','tools/b2-entry/test/engagement.test.mjs','tools/b2-entry/test/root-cause.test.mjs',
  'tools/b2-entry/test/resource.test.mjs','tools/b2-entry/test/write-guard.mjs','tools/b2-entry/test/write-confinement.test.mjs'];
test('WP-1 V10-B test confinement: one allowed item, six test files, no exception or other widening; phase, scope and basis unchanged',t=>{
  if(!isPC1Live())return; // only while this scope is live
  const p=livePolicy();
  assert.equal(p.phase,'product-completion-wp1-evidence-display-accuracy-code-only');assert.equal(p.implementationAuthorizationScope,'PRODUCT_COMPLETION_WP1_EVIDENCE_DISPLAY_ACCURACY_CODE_ONLY');
  assert.deepEqual(p.implementationAuthorizationBasis,PC1_BASIS);
  assert.equal(p.implementationAllowed.length,7);assert.equal(p.implementationAllowed.at(-1),'probe_harness_test_confinement');
  assert.deepEqual(p.implementationAllowed.slice(0,6),PC1_ALLOWED.slice(0,6));
  assert.equal(p.implementationDenied.length,148);assert.deepEqual(p.implementationDenied,frozenM1S2P().implementationDenied);
  assert.equal(p.implementationDeniedExceptions.length,3);
  assert.deepEqual([...PC_WP1_V10B_TEST_FILES],PC1_V10B_FILES);
  for(const f of PC1_V10B_FILES){
    assert.match(f,/^tools\/(b1|b2-entry)\/test\/[a-z0-9-]+(\.test)?\.mjs$/,f);
    assert.ok(fs.existsSync(path.join(ROOT,f)),f);
    assert.ok(!p.implementationDeniedExceptions.some(e=>e.paths.includes(f)),`${f}: no exception path`);
  }
  for(const f of ['tools/b1/bootstrap-assets.sh','tools/b1/run-b1-probes.sh','tools/b1/lib/host.sh','tools/b2-entry/guest/fixtures/engagement-fixture.mjs','tools/b2-entry/guest/fixtures/resource-workload.mjs',
    'tools/b2-entry/guest/entry-guest.sh','tools/b2-entry/bootstrap-node.sh','tools/b2-entry/run-entry-probes.sh','tools/b2-entry/test/support.mjs','tools/b2-entry/test/authorization-migration.test.mjs','tools/b2-entry/test/fixtures/b2-entry-closure-prep-policy.json'])
    assert.ok(!PC1_V10B_FILES.includes(f),f);
  // The item is accepted only appended exactly once; any other position, a duplicate or a second new item is refused.
  assert.equal(authorizationMatchesPolicy(p),true);
  assert.equal(matchesAny(asPC1(q=>{q.implementationAllowed=q.implementationAllowed.filter(x=>x!=='probe_harness_test_confinement');})),false);
  assert.equal(matchesAny(asPC1(q=>{q.implementationAllowed.push('probe_harness_test_confinement');})),false);
  assert.equal(matchesAny(asPC1(q=>{q.implementationAllowed.unshift(q.implementationAllowed.pop());})),false);
  for(const item of ['probe_harness_script_change','guest_fixture_change','b2_entry_probe_execution_test'])assert.equal(matchesAny(asPC1(q=>{q.implementationAllowed.push(item);})),false,item);
  assert.equal(matchesAny(asPC1(q=>{q.implementationDeniedExceptions.push({denied:'b2_entry_probe_execution',deniedScope:'x',exceptionAllowed:['probe_harness_test_confinement'],exceptionScope:'x',paths:PC1_V10B_FILES});})),false);
  rejects(t,d=>update(d,'prep-policy.json',q=>{q.implementationAllowed.push('probe_harness_script_change');}),'preparation_scope_changed');
});

// Retired by WP2-DOCUMENTATION-ALIGNMENT-20261126: the Product Completion WP-1 authorization (with its V10-B appended
// allowed item), frozen byte-identical to prep-policy.json at a3384e2.
const FROZEN_PC1_POLICY=path.join(ROOT,'tools/prep/fixtures/product-completion-wp1-evidence-display-accuracy-code-only-prep-policy.json');
const frozenPC1=()=>JSON.parse(fs.readFileSync(FROZEN_PC1_POLICY,'utf8'));
test('the Product Completion WP-1 authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_PC1_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'5d61bcd785fefcbdd730aee883450bb9991c2925015c661326705110770b967a');assert.equal(bytes.length,13230);
  const f=frozenPC1();
  assert.equal(f.phase,'product-completion-wp1-evidence-display-accuracy-code-only');assert.deepEqual(f.implementationAuthorizationBasis,PC1_BASIS);
  assert.deepEqual(f.implementationAllowed,PC1_ALLOWED);assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),PC1_EXCEPTIONS.map(x=>x[0]));
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_PC1_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions.push(frozenPC1().implementationDeniedExceptions[2]);}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('probe_harness_test_confinement');}),'preparation_scope_changed');
});

// Current state: PRODUCT_COMPLETION_WP2_DOCUMENTATION_ALIGNMENT_CODE_ONLY (decided by the human at baseline a3384e2).
// Documents only: three allowed items, the 148 WP-1 denied items unchanged, one exception (the seven Studio documents).
const PC2_ALLOWED=['documentation_alignment','authorization_policy_migration','previous_policy_freezing'];
const PC2_BASIS={productCompletionWp2BaselineCommit:'a3384e220cb33ce88f7fd3d0f76e8925d66686b5',authorizedBy:'human',date:'2026-11-26',approvalRecord:'WP2-DOCUMENTATION-ALIGNMENT-20261126'};
const PC2_DOCS=['README.md','START-HERE.md','SECURITY.md','packages/synthetic-cli/README.md','apps/studio/README.md','apps/studio/docs/known-limitations.md',
  'apps/studio/docs/architecture.md','apps/studio/docs/gui-acceptance.md','apps/studio/docs/review-checklists.md','apps/studio/docs/requirements-traceability.md',
  'apps/studio/docs/next-human-gate.md','docs/compliance/kiroween-2026-compliance.md','docs/compliance/development-provenance.md'];
const PC2_STUDIO_DOCS=PC2_DOCS.filter(f=>f.startsWith('apps/studio/'));
// Never reachable through WP-2: code, tests, configuration, CI, the frozen baseline, Evidence and design records.
const PC2_FORBIDDEN=['apps/studio/src/main/bundle-adapter.ts','apps/studio/src/renderer/App.tsx','apps/studio/test/static/assets-package.test.ts','apps/studio/package.json',
  'apps/studio/electron-builder.json','apps/studio/scripts/build.mjs','packages/synthetic-cli/src/cli.ts','packages/verifier-core/src/index.ts','packages/runner-controller/src/local-synthetic-execution.ts',
  'packages/candidate-generator/README.md','packages/runner-controller/README.md','package.json','package-lock.json','.github/workflows/verify.yml','.kiro/steering/00-product.md',
  'docs/baseline/phantom-repro-product-quality-baseline-v1.md','docs/evidence/b1/README.md','docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md','tools/b1/test/harness.test.mjs','LICENSE'];
const isPC2Live=()=>livePolicy().phase==='product-completion-wp2-documentation-alignment-code-only';
const asPC2=fn=>{const p=livePolicy();fn(p);return p;};
test('Product Completion WP-2: the 148 WP-1 denied items unchanged (none appended); exactly 3 allowed items; one documents-only exception for the seven Studio documents; both permissions false',()=>{
  if(!isPC2Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPC1();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,PC2_ALLOWED);for(const a of PC2_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  for(const a of ['evidence_display_cli_code','evidence_display_studio_code','evidence_display_tests','probe_harness_test_confinement','kiro_development_evidence'])assert.ok(!p.implementationAllowed.includes(a),`${a} not carried over`);
  assert.deepEqual(p.implementationAuthorizationBasis,PC2_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  assert.equal(p.implementationDeniedExceptions.length,1);
  const e=p.implementationDeniedExceptions[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'apps_studio_change');assert.equal(e.deniedScope,'The denied item apps_studio_change outside this exception.');
  assert.deepEqual(e.exceptionAllowed,['documentation_alignment']);assert.deepEqual(e.paths,PC2_STUDIO_DOCS);
  assert.match(e.exceptionScope,/^Product Completion WP-2 Documentation Alignment: /);assert.ok(e.exceptionScope.includes('Documents only: no source, test, configuration, build script, asset or dependency change'));
  for(const f of e.paths)assert.ok(f.endsWith('.md')&&!f.includes('*'),f);
  assert.deepEqual([...PC_WP2_DOC_FILES],PC2_DOCS);
  for(const f of PC2_DOCS){assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);}
  for(const f of PC2_FORBIDDEN)assert.ok(!PC2_DOCS.includes(f)&&!e.paths.includes(f),f);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const item of PC2_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('Product Completion WP-2 authorization is accepted only as an exact match: no code, test, execution or Evidence widening; no fallback to WP-1',t=>{
  if(!isPC2Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['kiro_development_evidence','evidence_display_studio_code','probe_harness_test_confinement','child_process_spawn','evidence_publication'])assert.equal(matchesAny(asPC2(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPC2(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPC2(p=>{p.implementationDeniedExceptions=[];})),false);
  for(const extra of [...PC2_FORBIDDEN,'apps/studio/docs/*.md','apps/studio/**'])assert.equal(matchesAny(asPC2(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  for(const name of [...M1S2B_EXECUTION_DENIALS,'ui','execution_harness_cli','evidence_publication','task_a_verifier_or_contract_change'])
    assert.equal(matchesAny(asPC2(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['documentation_alignment'],exceptionScope:'x',paths:['README.md']});})),false,name);
  for(const basis of [PC1_BASIS,{...PC2_BASIS,authorizedBy:'kiro'},{...PC2_BASIS,date:'2026-11-25'},{...PC2_BASIS,productCompletionWp2BaselineCommit:'bba37fb6c9591527e020644793850396eceff624'},{...PC2_BASIS,approvalRecord:'PENDING_HUMAN_APPROVAL'}])
    assert.equal(matchesAny(asPC2(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPC2(p=>{p.phase=frozenPC1().phase;})),false);
  for(const ex of frozenPC1().implementationDeniedExceptions)assert.equal(matchesAny(asPC2(p=>{p.implementationDeniedExceptions.push(ex);})),false,ex.denied);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push('apps/studio/src/main/bundle-adapter.ts');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('kiro_development_evidence');}),'preparation_scope_changed');
});

// Retired by WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127: the Product Completion WP-2 Documentation Alignment authorization,
// frozen byte-identical to prep-policy.json at 4af1a9b.
const FROZEN_PC2_POLICY=path.join(ROOT,'tools/prep/fixtures/product-completion-wp2-documentation-alignment-code-only-prep-policy.json');
const frozenPC2=()=>JSON.parse(fs.readFileSync(FROZEN_PC2_POLICY,'utf8'));
test('the Product Completion WP-2 authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_PC2_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'e2baa5671188765d966e79c6f9ff28acb77315bfce8a536ff3c71b08ae8bea38');assert.equal(bytes.length,7933);
  const f=frozenPC2();
  assert.equal(f.phase,'product-completion-wp2-documentation-alignment-code-only');assert.equal(f.implementationAuthorizationScope,'PRODUCT_COMPLETION_WP2_DOCUMENTATION_ALIGNMENT_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PC2_BASIS);assert.deepEqual(f.implementationAllowed,PC2_ALLOWED);
  assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),['apps_studio_change']);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PC2_STUDIO_DOCS);
  assert.deepEqual(f.implementationDenied,frozenPC1().implementationDenied);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_PC2_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('documentation_alignment');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push('apps/studio/docs/gui-acceptance.md');}),'preparation_scope_changed');
});

// Current state: PRODUCT_COMPLETION_WP3_SAFE_DEMO_PATH_CODE_ONLY (decided by the human at baseline 4af1a9b).
// Documents only: three allowed items, the 148 WP-2 denied items unchanged, one exception (two Studio documents).
const PC3_ALLOWED=['safe_demo_path_documentation','authorization_policy_migration','previous_policy_freezing'];
const PC3_BASIS={productCompletionWp3BaselineCommit:'4af1a9b6f2095acb65268b0d2db848cb4e1a0c21',authorizedBy:'human',date:'2026-11-27',approvalRecord:'WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127'};
const PC3_DOCS=['docs/safe-demo-path.md','README.md','START-HERE.md','packages/synthetic-cli/README.md','apps/studio/README.md','apps/studio/docs/review-checklists.md','docs/compliance/development-provenance.md'];
const PC3_STUDIO_DOCS=['apps/studio/README.md','apps/studio/docs/review-checklists.md'];
// Never reachable through WP-3: code, tests, the test harness, GUI, configuration, CI, the WP-4 runbook, the other
// WP-2 documents, the frozen baseline, Evidence and design records.
const PC3_FORBIDDEN=[...PC2_FORBIDDEN,'apps/studio/docs/gui-acceptance.md','apps/studio/docs/known-limitations.md','apps/studio/docs/architecture.md',
  'apps/studio/docs/requirements-traceability.md','apps/studio/docs/next-human-gate.md','SECURITY.md','docs/compliance/kiroween-2026-compliance.md',
  'apps/studio/test/e2e/workspace.ts','apps/studio/test/e2e/prepare-workspace.ts','apps/studio/test/e2e/studio.e2e.ts','apps/studio/src/main/test-user-data.ts',
  'packages/synthetic-cli/src/local-real-run.ts','packages/synthetic-cli/fixtures/candy-counter.fixture.json','docs/evidence/README.md'];
const isPC3Live=()=>livePolicy().phase==='product-completion-wp3-safe-demo-path-code-only';
const asPC3=fn=>{const p=livePolicy();fn(p);return p;};
test('Product Completion WP-3: the 148 WP-2 denied items unchanged (none appended); exactly 3 allowed items; one documents-only exception for two Studio documents; both permissions false',()=>{
  if(!isPC3Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPC2();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  assert.deepEqual(p.implementationAllowed,PC3_ALLOWED);for(const a of PC3_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  for(const a of ['documentation_alignment','evidence_display_cli_code','evidence_display_studio_code','evidence_display_tests','probe_harness_test_confinement','kiro_development_evidence'])assert.ok(!p.implementationAllowed.includes(a),`${a} not carried over`);
  assert.deepEqual(p.implementationAuthorizationBasis,PC3_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  assert.equal(p.implementationDeniedExceptions.length,1);
  const e=p.implementationDeniedExceptions[0];
  assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);
  assert.equal(e.denied,'apps_studio_change');assert.equal(e.deniedScope,'The denied item apps_studio_change outside this exception.');
  assert.deepEqual(e.exceptionAllowed,['safe_demo_path_documentation']);assert.deepEqual(e.paths,PC3_STUDIO_DOCS);
  assert.match(e.exceptionScope,/^Product Completion WP-3 Safe Demo Path: /);assert.ok(e.exceptionScope.includes('Documents only: no source, test, configuration, build script, asset or dependency change'));
  assert.deepEqual([...PC_WP3_DOC_FILES],PC3_DOCS);assert.deepEqual(PC3_DOCS.filter(f=>f.startsWith('apps/studio/')),PC3_STUDIO_DOCS);
  for(const f of PC3_DOCS){assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);assert.ok(!f.startsWith('docs/evidence/')&&!f.startsWith('docs/baseline/')&&!f.startsWith('docs/design/'),f);}
  for(const f of PC3_FORBIDDEN)assert.ok(!PC3_DOCS.includes(f)&&!e.paths.includes(f),f);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
  for(const item of PC3_ALLOWED)assert.ok(!/spawn|lima|vm_|network|download|measured|publish|push|merge|key|clock|timer|signal|kill|permission|grant|native|helper|execution|binding|_bound$|issuer|trusted|real_|launchd|uid|capability|production|runner_recorded/.test(item),item);
});
test('Product Completion WP-3 authorization is accepted only as an exact match: no code, test, harness, GUI, execution or Evidence widening; no fallback to WP-2',t=>{
  if(!isPC3Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  for(const item of ['documentation_alignment','kiro_development_evidence','evidence_display_studio_code','probe_harness_test_confinement','child_process_spawn','evidence_publication'])assert.equal(matchesAny(asPC3(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPC3(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  assert.equal(matchesAny(asPC3(p=>{p.implementationDeniedExceptions=[];})),false);
  for(const extra of [...PC3_FORBIDDEN,'apps/studio/docs/*.md','apps/studio/**'])assert.equal(matchesAny(asPC3(p=>{p.implementationDeniedExceptions[0].paths.push(extra);})),false,extra);
  assert.equal(matchesAny(asPC3(p=>{p.implementationDeniedExceptions[0].exceptionAllowed=['documentation_alignment'];})),false);
  for(const name of [...M1S2B_EXECUTION_DENIALS,'ui','execution_harness_cli','evidence_publication','task_a_verifier_or_contract_change'])
    assert.equal(matchesAny(asPC3(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['safe_demo_path_documentation'],exceptionScope:'x',paths:['README.md']});})),false,name);
  for(const basis of [PC2_BASIS,{...PC3_BASIS,authorizedBy:'kiro'},{...PC3_BASIS,date:'2026-11-26'},{...PC3_BASIS,productCompletionWp3BaselineCommit:'a3384e220cb33ce88f7fd3d0f76e8925d66686b5'},{...PC3_BASIS,approvalRecord:'PENDING_HUMAN_APPROVAL'}])
    assert.equal(matchesAny(asPC3(p=>{p.implementationAuthorizationBasis={...basis};})),false);
  assert.equal(matchesAny(asPC3(p=>{p.phase=frozenPC2().phase;})),false);
  assert.equal(matchesAny(asPC3(p=>{p.implementationDeniedExceptions=frozenPC2().implementationDeniedExceptions;})),false);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[0].paths.push('apps/studio/test/e2e/workspace.ts');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('documentation_alignment');}),'preparation_scope_changed');
});
test('Product Completion WP-3: the safe demo guide states its limits and every shell example writes bundles outside the repository',()=>{
  if(!isPC3Live())return; // only while this scope is live
  const guide=fs.readFileSync(path.join(ROOT,'docs/safe-demo-path.md'),'utf8');
  for(const s of ['**Status: NOT_RUN.**','is not proof that any real application works','Generate does not run the four cells','is a record, not an independent proof',
    'is not a Verifier verdict','`UNVERIFIED` is never a PASS','Generate is disabled in a packaged app','Sharing, re-running trials and running the four cells are disabled',
    '--phantom-studio-test-user-data="$DEMO/user-data"','intentional verification cases'])assert.ok(guide.includes(s),s);
  const headings=[...guide.matchAll(/^## (\d+)\. (.+)$/gm)].map(m=>m[2]);
  assert.deepEqual(headings,['Overview','What this demo proves — and does not prove','Prerequisites','Safe workspace preparation','CLI demonstration','Studio demonstration','Expected results','Security boundaries','Success criteria','Stop conditions','Known limitations']);
  for(const f of PC3_DOCS.filter(f=>f!=='docs/compliance/development-provenance.md')){
    const blocks=[...fs.readFileSync(path.join(ROOT,f),'utf8').matchAll(/```sh\n([\s\S]*?)```/g)].map(m=>m[1]);
    for(const b of blocks){assert.ok(!/--out \.?\.?\//.test(b),`${f}: --out inside the repository`);assert.ok(!/\blocal-run\b|local-real-run/.test(b),`${f}: local-run in a shell example`);}
  }
});

// Retired by WP4-GUI-E2E-VALIDATION-20261127: the Product Completion WP-3 Safe Demo Path authorization, frozen
// byte-identical to prep-policy.json at ea78b24.
const FROZEN_PC3_POLICY=path.join(ROOT,'tools/prep/fixtures/product-completion-wp3-safe-demo-path-code-only-prep-policy.json');
const frozenPC3=()=>JSON.parse(fs.readFileSync(FROZEN_PC3_POLICY,'utf8'));
test('the Product Completion WP-3 authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_PC3_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'6c97ad27cde487f578c3163bf92cc07fe2e75908ab858a4d72316b602850efdf');assert.equal(bytes.length,7703);
  const f=frozenPC3();
  assert.equal(f.phase,'product-completion-wp3-safe-demo-path-code-only');assert.equal(f.implementationAuthorizationScope,'PRODUCT_COMPLETION_WP3_SAFE_DEMO_PATH_CODE_ONLY');
  assert.deepEqual(f.implementationAuthorizationBasis,PC3_BASIS);assert.deepEqual(f.implementationAllowed,PC3_ALLOWED);
  assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),['apps_studio_change']);assert.deepEqual(f.implementationDeniedExceptions[0].paths,PC3_STUDIO_DOCS);
  assert.deepEqual(f.implementationDenied,frozenPC2().implementationDenied);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_PC3_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('safe_demo_path_documentation');}),'preparation_scope_changed');
});

// Current state: PRODUCT_COMPLETION_WP4_GUI_E2E_DEMO_VALIDATION (decided by the human at baseline ea78b24). Five allowed
// items, the 148 WP-3 denied items unchanged, three exceptions: child_process_spawn (human-run entry commands),
// network_access (limited loopback, human-run Playwright only) and apps_studio_change (two Studio documents).
const PC4_ALLOWED=['gui_e2e_human_execution','safe_demo_rehearsal_human_execution','gui_acceptance_documentation','authorization_policy_migration','previous_policy_freezing'];
const PC4_BASIS={productCompletionWp4BaselineCommit:'ea78b242f85ce2106922a0e2e3030c04eeb3323e',authorizedBy:'human',date:'2026-11-27',approvalRecord:'WP4-GUI-E2E-VALIDATION-20261127',networkExceptionApprovalRecord:'WP4-LOOPBACK-EXCEPTION-20261127'};
const PC4_DOCS=['docs/safe-demo-path.md','apps/studio/docs/gui-acceptance.md','README.md','apps/studio/README.md','docs/compliance/development-provenance.md'];
const PC4_STUDIO_DOCS=['apps/studio/docs/gui-acceptance.md','apps/studio/README.md'];
const PC4_SPAWN_PATHS=['apps/studio/test/e2e/**','apps/studio/scripts/build.mjs','apps/studio/scripts/verify-build.mjs'];
const PC4_NETWORK_PATHS=['apps/studio/test/e2e/**'];
const PC4_FORBIDDEN=[...PC3_FORBIDDEN.filter(f=>f!=='apps/studio/docs/gui-acceptance.md'),'apps/studio/docs/review-checklists.md','START-HERE.md','packages/synthetic-cli/README.md',
  'apps/studio/src/main/main.ts','apps/studio/src/main/security.ts','apps/studio/test/e2e/fixtures.ts','apps/studio/test/e2e/lifecycle.ts','apps/studio/test/e2e/playwright.config.ts'];
const isPC4Live=()=>livePolicy().phase==='product-completion-wp4-gui-e2e-demo-validation';
const asPC4=fn=>{const p=livePolicy();fn(p);return p;};
const pc4Ex=(p,name)=>p.implementationDeniedExceptions.find(e=>e.denied===name);
test('Product Completion WP-4: the 148 WP-3 denied items unchanged (none appended); exactly 5 allowed items; three human-run exceptions; both permissions false',()=>{
  if(!isPC4Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPC3();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  for(const d of ['child_process_spawn','network_access','apps_studio_change','studio_ci_electron_e2e_without_workflow_gate','packaging_or_distribution','evidence_publication'])assert.ok(p.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,PC4_ALLOWED);for(const a of PC4_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  for(const a of ['safe_demo_path_documentation','documentation_alignment','studio_electron_launch_tests','kiro_development_evidence'])assert.ok(!p.implementationAllowed.includes(a),`${a} not carried over`);
  assert.deepEqual(p.implementationAuthorizationBasis,PC4_BASIS);assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  assert.deepEqual(p.implementationDeniedExceptions.map(e=>e.denied),['child_process_spawn','network_access','apps_studio_change']);
  for(const e of p.implementationDeniedExceptions){assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);assert.equal(e.deniedScope,`The denied item ${e.denied} outside this exception.`);}
  const spawn=pc4Ex(p,'child_process_spawn'),net=pc4Ex(p,'network_access'),docs=pc4Ex(p,'apps_studio_change');
  assert.deepEqual(spawn.exceptionAllowed,['gui_e2e_human_execution','safe_demo_rehearsal_human_execution']);assert.deepEqual(spawn.paths,PC4_SPAWN_PATHS);
  for(const s of ['run by the human only, never by the agent','node scripts/build.mjs','node scripts/verify-build.mjs','node test/e2e/prepare-workspace.ts','npx --no-install playwright test -c test/e2e/playwright.config.ts','npx --no-install electron . --phantom-studio-test-user-data=','Product code, the CLI and the Runner never start a process','no packaged app','no local-run','every execution constant stays false'])
    assert.ok(spawn.exceptionScope.includes(s),s);
  assert.deepEqual(net.exceptionAllowed,['gui_e2e_human_execution']);assert.deepEqual(net.paths,PC4_NETWORK_PATHS);
  for(const s of ['WP4-LOOPBACK-EXCEPTION-20261127','run by the human only','only during the approved Playwright GUI E2E command','the Electron process it launched itself','on 127.0.0.1 or ::1 only','ports assigned at run time','for the duration of that run only',
    'any external IP address','external DNS lookup','download or upload','listening on 0.0.0.0 or any non-loopback address','network access by the agent','product code, the CLI or the manual demo rehearsal','must be checked during the run','not an OS-level network control'])
    assert.ok(net.exceptionScope.includes(s),s);
  assert.deepEqual(docs.exceptionAllowed,['gui_acceptance_documentation']);assert.deepEqual(docs.paths,PC4_STUDIO_DOCS);
  assert.ok(docs.exceptionScope.includes('Documents only: no source, test, E2E harness, configuration, build script, asset or dependency change'));
  assert.deepEqual([...PC_WP4_DOC_FILES],PC4_DOCS);assert.deepEqual(PC4_DOCS.filter(f=>f.startsWith('apps/studio/')),PC4_STUDIO_DOCS);
  for(const f of PC4_DOCS){assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);}
  for(const f of PC4_FORBIDDEN)assert.ok(!PC4_DOCS.includes(f)&&!docs.paths.includes(f),f);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
});
test('Product Completion WP-4 authorization is accepted only as an exact match; the loopback exception cannot be widened; no fallback to WP-3',t=>{
  if(!isPC4Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  const idx=name=>livePolicy().implementationDeniedExceptions.findIndex(e=>e.denied===name);
  const N=idx('network_access'),S=idx('child_process_spawn'),D=idx('apps_studio_change');
  // network_access: every widening is refused.
  for(const extra of ['apps/studio/src/**','apps/studio/scripts/build.mjs','packages/synthetic-cli/**','packages/runner-controller/**','tools/**','**','docs/safe-demo-path.md'])
    assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions[N].paths.push(extra);})),false,`network path ${extra}`);
  assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions[N].paths=['apps/studio/**'];})),false);
  for(const a of ['safe_demo_rehearsal_human_execution','gui_acceptance_documentation','authorization_policy_migration','network_access'])
    assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions[N].exceptionAllowed.push(a);})),false,`network allowed ${a}`);
  for(const [from,to] of [['127.0.0.1 or ::1 only','127.0.0.1, ::1 or 0.0.0.0'],['run by the human only','run by the human or the agent'],['Forbidden: any external IP address, ','Forbidden: '],
    ['listening on 0.0.0.0 or any non-loopback address, ',''],['network access by the agent, ',''],['the manual demo rehearsal','other tools'],['for the duration of that run only','at any time'],['not an OS-level network control','an OS-level network control']])
    assert.equal(matchesAny(asPC4(p=>{const e=p.implementationDeniedExceptions[N];assert.ok(e.exceptionScope.includes(from),from);e.exceptionScope=e.exceptionScope.replace(from,to);})),false,`network scope ${from}`);
  assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions.push({...p.implementationDeniedExceptions[N],exceptionAllowed:['safe_demo_rehearsal_human_execution']});})),false);
  assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions.splice(N,1);})),false);
  // child_process_spawn and apps_studio_change: no widening either.
  for(const extra of ['apps/studio/src/**','packages/synthetic-cli/src/bin.ts','packages/runner-controller/**','tools/b1/**','apps/studio/**'])
    assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions[S].paths.push(extra);})),false,`spawn path ${extra}`);
  assert.equal(matchesAny(asPC4(p=>{const e=p.implementationDeniedExceptions[S];e.exceptionScope=e.exceptionScope.replace('run by the human only, never by the agent','run by the human or the agent');})),false);
  for(const extra of [...PC4_FORBIDDEN,'apps/studio/docs/*.md','apps/studio/**'])assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions[D].paths.push(extra);})),false,`docs path ${extra}`);
  // Allowed, Denied and Basis are exact.
  for(const item of ['studio_electron_launch_tests','safe_demo_path_documentation','child_process_spawn','network_access','evidence_publication','packaging_or_distribution'])assert.equal(matchesAny(asPC4(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPC4(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const name of [...M1S2B_EXECUTION_DENIALS,'ui','execution_harness_cli','evidence_publication','studio_ci_electron_e2e_without_workflow_gate','packaging_or_distribution'])
    assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['gui_e2e_human_execution'],exceptionScope:'x',paths:['apps/studio/test/e2e/**']});})),false,name);
  for(const basis of [PC3_BASIS,{...PC4_BASIS,authorizedBy:'kiro'},{...PC4_BASIS,networkExceptionApprovalRecord:undefined},{...PC4_BASIS,productCompletionWp4BaselineCommit:'4af1a9b6f2095acb65268b0d2db848cb4e1a0c21'},{...PC4_BASIS,approvalRecord:'PENDING_HUMAN_APPROVAL'}])
    assert.equal(matchesAny(asPC4(p=>{p.implementationAuthorizationBasis=JSON.parse(JSON.stringify(basis));})),false);
  assert.equal(matchesAny(asPC4(p=>{p.phase=frozenPC3().phase;})),false);
  assert.equal(matchesAny(asPC4(p=>{p.implementationDeniedExceptions=frozenPC3().implementationDeniedExceptions;})),false);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[N].paths.push('apps/studio/src/**');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('studio_electron_launch_tests');}),'preparation_scope_changed');
});
test('Product Completion WP-4: the safe demo guide uses zsh-safe blocks, requires a fresh rebuild and keeps its limits',()=>{
  if(!isPC4Live()&&!isPC5Live())return; // while WP-4 or WP-5 is live: WP-5 does not change the guide
  const guide=fs.readFileSync(path.join(ROOT,'docs/safe-demo-path.md'),'utf8');
  for(const s of ['**Status: NOT_RUN.**','is not proof that any real application works','Generate does not run the four cells','is a record, not an independent proof',
    'is not a Verifier verdict','`UNVERIFIED` is never a PASS','Generate is disabled in a packaged app','Sharing, re-running trials and running the four cells are disabled',
    'intentional verification cases','STEP_4A_OK','STEP_4B_BUILD_FRESH','it does **not** check that the build is recent','BUILD NOT_RUN',"grep -rqF 'Fixture (hand-written synthetic RunRecords)' dist/renderer",
    'Use **one** terminal window','STEP_6_NO_STUDIO_PROCESS','STEP_6_GIT_STATUS_UNCHANGED','has not been verified','not OS-level isolation','does not use the loopback exception'])assert.ok(guide.includes(s),s);
  const headings=[...guide.matchAll(/^## (\d+)\. (.+)$/gm)].map(m=>m[2]);
  assert.deepEqual(headings,['Overview','What this demo proves — and does not prove','Prerequisites','Safe workspace preparation','CLI demonstration','Studio demonstration','Expected results','Security boundaries','Success criteria','Stop conditions','Known limitations']);
  const blocks=[...guide.matchAll(/```sh\n([\s\S]*?)```/g)].map(m=>m[1]);assert.ok(blocks.length>=10);
  for(const b of blocks){
    assert.ok(!/\$CLI\b|^\s*[A-Z_]+="node /m.test(b),'no command stored in a variable');
    assert.ok(!/(^|\s)#/m.test(b),'no comments in an interactive zsh block');
    assert.ok(!/!/.test(b),'no history expansion character');
    assert.ok(/^cd "\$REPO|^REPO="\$\(git rev-parse --show-toplevel\)"/.test(b.trimStart()),'each block starts from a known directory');
    assert.ok(/(STEP_[0-9A-Z_]+|exit=\$\?)/.test(b),'each block prints a marker or its exit code');
    assert.ok(!/--out \.?\.?\//.test(b)&&!/\blocal-run\b|local-real-run/.test(b));
  }
  for(const f of PC4_DOCS.filter(f=>f!=='docs/compliance/development-provenance.md'&&f!=='docs/safe-demo-path.md')){
    for(const b of [...fs.readFileSync(path.join(ROOT,f),'utf8').matchAll(/```sh\n([\s\S]*?)```/g)].map(m=>m[1]))assert.ok(!/--out \.?\.?\//.test(b)&&!/\blocal-run\b|local-real-run/.test(b),f);
  }
});

// Retired by the WP-5 Phase 0A Human Decision: the Product Completion WP-4 GUI E2E & demo validation authorization,
// frozen byte-identical to prep-policy.json at 1ce865a.
const FROZEN_PC4_POLICY=path.join(ROOT,'tools/prep/fixtures/product-completion-wp4-gui-e2e-demo-validation-prep-policy.json');
const frozenPC4=()=>JSON.parse(fs.readFileSync(FROZEN_PC4_POLICY,'utf8'));
test('the Product Completion WP-4 authorization is frozen with a fixed SHA-256 and size and recorded exactly as retired; re-enabling it is rejected',t=>{
  const bytes=fs.readFileSync(FROZEN_PC4_POLICY);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'2d9b6a62dd257eeff01be905845c2935be3edfee006c7a4554056942523e1212');assert.equal(bytes.length,10405);
  const f=frozenPC4();
  assert.equal(f.phase,'product-completion-wp4-gui-e2e-demo-validation');assert.equal(f.implementationAuthorizationScope,'PRODUCT_COMPLETION_WP4_GUI_E2E_DEMO_VALIDATION');
  assert.deepEqual(f.implementationAuthorizationBasis,PC4_BASIS);assert.deepEqual(f.implementationAllowed,PC4_ALLOWED);
  assert.deepEqual(f.implementationDeniedExceptions.map(e=>e.denied),['child_process_spawn','network_access','apps_studio_change']);
  assert.deepEqual(f.implementationDeniedExceptions[0].paths,PC4_SPAWN_PATHS);assert.deepEqual(f.implementationDeniedExceptions[1].paths,PC4_NETWORK_PATHS);assert.deepEqual(f.implementationDeniedExceptions[2].paths,PC4_STUDIO_DOCS);
  assert.deepEqual(f.implementationDenied,frozenPC3().implementationDenied);
  assert.equal(retiredAuthorizationMatches(f),true);assert.equal(authorizationMatchesPolicy(f),false);
  rejects(t,d=>fs.copyFileSync(FROZEN_PC4_POLICY,path.join(d,'prep-policy.json')),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('gui_acceptance_documentation');}),'preparation_scope_changed');
});

// Current state: PRODUCT_REFINEMENT_WP5_STUDIO_UI_CODE_ONLY (WP-5 Phase 0A Human Decision at baseline 1ce865a; the decision
// supplies no date or identifier, so the basis records none; WP5-CLOSURE-AMENDMENT-20261201 adds wp5_closure_documentation,
// ReferencePanel.tsx and its record; WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 adds
// wp5_release_compliance_documentation and its record; WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202 adds
// wp5_evidence_integrity_documentation and its record). Twelve allowed items, the 148 WP-4 denied items unchanged, four
// path-bound exceptions: ui and apps_studio_change (listed renderer, display mapping, asset copy, build check, test and Studio
// document files), child_process_spawn (human-run WP-4 entry commands; agent commands that start no child process) and
// network_access (the WP-4 loopback scope, human-run Playwright only).
const PC5_ALLOWED=['wp5_studio_renderer_code','wp5_studio_tests','wp5_character_asset_identical_copy','wp5_asset_provenance_record','wp5_studio_documentation','wp5_agent_static_verification','gui_e2e_human_execution','authorization_policy_migration','previous_policy_freezing','wp5_closure_documentation','wp5_release_compliance_documentation','wp5_evidence_integrity_documentation'];
const PC5_BASIS={productRefinementWp5BaselineCommit:'1ce865abcaec8bfbc9465c2ee9ecc41f30f14fcb',authorizedBy:'human',approvalRecord:'WP-5 Phase 0A Authorization Migration (Human Decision; no date or identifier supplied)',networkExceptionApprovalRecord:'WP-5 Phase 0A Authorization Migration (Human Decision): loopback scope identical to WP4-LOOPBACK-EXCEPTION-20261127',closureAmendmentApprovalRecord:'WP5-CLOSURE-AMENDMENT-20261201 (Human Decision: ReferencePanel ERROR display, root README and personal-path replacement in seven stage2 documents)',releaseComplianceAmendmentApprovalRecord:'WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 (Human Decision: Kiroween compliance ledger, development provenance supplement, Devpost submission draft and English demo script under docs/release; release baseline 0a502ec)',evidenceIntegrityAmendmentApprovalRecord:'WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202 (Human Decision: incident record of the 2026-12-01 .kiroignore boundary violation, Kiro usage evidence from 2026-11-07, README evidence-source correction; release candidate 837c838)'};
const PC5_AGENT_COMMANDS=["node tools/prep/check.mjs",
  "node --test --test-isolation=none --test-skip-pattern='hook command fails nonzero|concurrent checks are read-only' tools/prep/check.test.mjs",
  "node --test --test-isolation=none --test-name-pattern='frozen B2 Entry Closure authorization|the live policy is' tools/b2-entry/test/authorization-migration.test.mjs",
  'node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.electron.json','node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.renderer.json','node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.e2e.json'];
const PC5_SPAWN_PATHS=[...PC4_SPAWN_PATHS,'tools/prep/check.mjs','tools/prep/check.test.mjs','tools/b2-entry/test/authorization-migration.test.mjs','apps/studio/tsconfig.electron.json','apps/studio/tsconfig.renderer.json','apps/studio/tsconfig.e2e.json'];
const PC5_NETWORK_PATHS=['apps/studio/test/e2e/**'];
// WP5-CLOSURE-AMENDMENT-20261201: the root README and exactly the seven stage2 documents that held a personal home path.
// WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201: the two compliance records and the two release documents.
const PC5_RELEASE_DOCS=['docs/compliance/kiroween-2026-compliance.md','docs/compliance/development-provenance.md','docs/release/devpost-submission.md','docs/release/demo-script.md'];
// WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202: the new incident record, the Kiro usage evidence and the root README.
const PC5_EVIDENCE_DOCS=['docs/development/agent-boundary-incident-2026-12-01.md','docs/development/kiro-usage-evidence.md','README.md'];
const PC5_CLOSURE_DOCS=['README.md','docs/design/core/stage2/decisions/HD-0023.md','docs/design/core/stage2/decisions/HD-0025.md','docs/design/core/stage2/stage2b-final-authorization-package.md',
  'docs/design/core/stage2/stage2b-policy-final-package.md','docs/design/core/stage2/stage2b-r9-human-approval-procedure.md','docs/design/core/stage2/stage2b-readiness-closure.md','docs/design/core/stage2/stage2b-wp6-0-r4-final-human-review.md'];
// Never reachable through WP-5: main, preload, IPC and the other shared contracts, the unavailable-reason texts, configuration,
// dependencies, the E2E harness, the other main-process tests (the Studio boundary test is listed since Phase 0C), the existing character copies, the original images, packages, CI,
// Evidence and the policy itself.
const PC5_FORBIDDEN=['apps/studio/src/main/main.ts','apps/studio/src/main/security.ts','apps/studio/src/main/bundle-adapter.ts','apps/studio/src/main/capabilities.ts',
  'apps/studio/src/main/ipc-handlers.ts','apps/studio/src/main/case-flow-adapter.ts','apps/studio/src/main/settings-store.ts','apps/studio/src/preload/preload.ts','apps/studio/src/preload/api.ts',
  'apps/studio/src/shared/ipc.ts','apps/studio/src/shared/bundle-view.ts','apps/studio/src/shared/case-flow-view.ts','apps/studio/src/shared/draft.ts','apps/studio/src/shared/settings.ts',
  'apps/studio/src/shared/reasons.ts','apps/studio/src/renderer/screens/unavailable.ts','apps/studio/package.json','apps/studio/electron-builder.json','apps/studio/vite.config.ts',
  'apps/studio/vitest.config.ts','apps/studio/test/e2e/playwright.config.ts','apps/studio/test/e2e/prepare-workspace.ts','apps/studio/test/e2e/workspace.ts','apps/studio/test/e2e/lifecycle.ts',
  'apps/studio/test/main/bundle-adapter.test.ts','apps/studio/test/main/e2e-lifecycle.test.ts','apps/studio/test/main/security.test.ts','apps/studio/test/main/ipc-handlers.test.ts',
  'packages/runner-controller/test/boundary.test.ts','apps/studio/src/renderer/assets/characters/phantom.png','apps/studio/src/renderer/assets/characters/verification-pass.png',
  'docs/design/references/Phantom.png','docs/design/references/Verification.png','docs/design/references/VerificationFail.png','docs/design/references/VerificationNotrun.png',
  'docs/design/references/VerificationUNVERIFIED.png','docs/design/references/VerificationRejected.png','docs/design/references/PROVENANCE.md',
  'package.json','package-lock.json','prep-policy.json','docs/evidence/README.md','packages/runner-controller/src/execution-gate.ts','packages/synthetic-cli/src/cli.ts','.github/workflows/ci.yml'];
const isPC5Live=()=>livePolicy().phase==='product-refinement-wp5-studio-ui-code-only';
const asPC5=fn=>{const p=livePolicy();fn(p);return p;};
const pc5Ex=(p,name)=>p.implementationDeniedExceptions.find(e=>e.denied===name);
test('Product Refinement WP-5: the 148 WP-4 denied items unchanged (none appended); exactly 10 allowed items; four path-bound exceptions; both permissions false',()=>{
  if(!isPC5Live())return; // only while this scope is live
  const p=livePolicy();const prev=frozenPC4();
  assert.deepEqual(p.implementationDenied,prev.implementationDenied);assert.equal(p.implementationDenied.length,148);
  for(const d of ['ui','apps_studio_change','child_process_spawn','network_access','renderer_verdict_generation','renderer_evidence_mutation','renderer_node_integration','ipc_unlisted_or_unvalidated_channel',
    'external_navigation_or_remote_content','unapproved_or_generated_asset_substitution','dependency_addition','package_json_non_script_change','package_lock_change','packaging_or_distribution',
    'git_push','pr_merge','candidate_generator','automatic_phantom_generation','measured_verification_enablement','real_candidate_execution','runner_integration_execution_constant_change','evidence_publication'])
    assert.ok(p.implementationDenied.includes(d),d);
  assert.deepEqual(p.implementationAllowed,PC5_ALLOWED);for(const a of PC5_ALLOWED)assert.ok(!p.implementationDenied.includes(a),a);
  for(const a of ['gui_acceptance_documentation','safe_demo_rehearsal_human_execution','safe_demo_path_documentation','documentation_alignment','studio_electron_launch_tests','kiro_development_evidence','evidence_display_studio_code'])
    assert.ok(!p.implementationAllowed.includes(a),`${a} not carried over`);
  assert.deepEqual(p.implementationAuthorizationBasis,PC5_BASIS);assert.ok(!Object.hasOwn(p.implementationAuthorizationBasis,'date'),'no date was supplied by the human');
  assert.deepEqual(Object.keys(p),Object.keys(prev));
  for(const k of Object.keys(prev).filter(k=>!['phase','implementationAuthorizationScope','implementationAuthorizationBasis','implementationAllowed','implementationDeniedExceptions'].includes(k)))assert.deepEqual(p[k],prev[k],k);
  assert.deepEqual(p.implementationDeniedExceptions.map(e=>e.denied),['ui','apps_studio_change','child_process_spawn','network_access']);
  for(const e of p.implementationDeniedExceptions){assert.deepEqual(Object.keys(e),['denied','deniedScope','exceptionAllowed','exceptionScope','paths']);assert.equal(e.deniedScope,`The denied item ${e.denied} outside this exception.`);}
  const ui=pc5Ex(p,'ui'),asc=pc5Ex(p,'apps_studio_change'),spawn=pc5Ex(p,'child_process_spawn'),net=pc5Ex(p,'network_access');
  assert.deepEqual(ui.exceptionAllowed,['wp5_studio_renderer_code','wp5_studio_tests','wp5_character_asset_identical_copy']);assert.deepEqual(ui.paths,[...PC_WP5_STUDIO_CODE_FILES]);
  assert.deepEqual(asc.exceptionAllowed,['wp5_studio_renderer_code','wp5_studio_tests','wp5_character_asset_identical_copy','wp5_studio_documentation']);assert.deepEqual(asc.paths,[...PC_WP5_STUDIO_CODE_FILES,...PC_WP5_STUDIO_DOC_FILES]);
  for(const e of [ui,asc])for(const s of ['The renderer never decides or changes a verdict or Evidence','REJECTED only for a bundle the reader refused','an unknown refusal code stays REJECTED','bundle_read_failed and IPC failures are ERROR',
    'an unknown verdict or a non-synthetic class is UNKNOWN','the PASS artwork only for a Verifier PASS','The Verifier, the reader and every Integrity check, safety control and approval gate are unchanged',
    'No change to src/main, src/preload, src/shared/ipc.ts or any other shared contract, packages, package.json, package-lock.json','no new IPC channel, dependency, remote content, packaging or Electron launch by the agent',
    'only byte-identical copies (same SHA-256) of the five originals','only after the separately approved Phase 0B provenance record','never edited, overwritten, re-encoded or resized, and no derivative or substitute image is made',
    'No commit or push is authorized by this policy','LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false','Gate3 stays NO-GO, Production Binding and Measured verification stay disabled',
    'no trial, REAL_LOCAL run or Runner operation','Code only: in production this is always REFUSED'])assert.ok(e.exceptionScope.includes(s),s);
  // Every Studio path is a single named file under apps/studio, outside main, preload and the shared contracts.
  const neu=new Set(PC_WP5_NEW_FILES),del=new Set(PC_WP5_DELETED_FILES);
  assert.equal(PC_WP5_STUDIO_CODE_FILES.length,48);assert.equal(new Set(PC_WP5_STUDIO_CODE_FILES).size,48);
  // WP5-CLOSURE-AMENDMENT-20261201: ReferencePanel.tsx is the one file added, as a changed file (neither new nor deleted).
  const rp='apps/studio/src/renderer/components/evidence/ReferencePanel.tsx';
  assert.equal(PC_WP5_STUDIO_CODE_FILES.at(-1),rp);assert.ok(!PC_WP5_NEW_FILES.includes(rp)&&!PC_WP5_DELETED_FILES.includes(rp));
  // WP-5 Phase 1 correction: the ErrorBoundary button text only (the file is listed once, as a changed file).
  assert.ok(PC_WP5_STUDIO_CODE_FILES.includes('apps/studio/src/renderer/components/ErrorBoundary.tsx'));assert.ok(!PC_WP5_NEW_FILES.includes('apps/studio/src/renderer/components/ErrorBoundary.tsx')&&!PC_WP5_DELETED_FILES.includes('apps/studio/src/renderer/components/ErrorBoundary.tsx'));
  // WP-5 Phase 0C (HD-C1, HD-C2): exactly these two static tests were added; no other test, harness or configuration file.
  for(const f of ['apps/studio/test/main/e2e-workspace.test.ts','apps/studio/test/static/boundary.test.ts'])assert.ok(PC_WP5_STUDIO_CODE_FILES.includes(f),f);
  assert.deepEqual(PC_WP5_STUDIO_CODE_FILES.filter(f=>/^apps\/studio\/test\/(main|static|preload|support|shared)\//.test(f)),['apps/studio/test/shared/status.test.ts','apps/studio/test/static/assets-package.test.ts','apps/studio/test/main/e2e-workspace.test.ts','apps/studio/test/static/boundary.test.ts']);assert.equal(neu.size,10);assert.equal(del.size,5);
  for(const f of [...neu,...del])assert.ok(PC_WP5_STUDIO_CODE_FILES.includes(f),f);for(const f of neu)assert.ok(!del.has(f),f);
  for(const f of PC_WP5_STUDIO_CODE_FILES){
    assert.ok(f.startsWith('apps/studio/')&&!f.includes('*')&&!f.includes('..'),f);
    assert.ok(!f.startsWith('apps/studio/src/main/')&&!f.startsWith('apps/studio/src/preload/'),f);
    if(f.startsWith('apps/studio/src/shared/'))assert.equal(f,'apps/studio/src/shared/status.ts');
    if(f.startsWith('apps/studio/src/renderer/assets/'))assert.ok(/^apps\/studio\/src\/renderer\/assets\/characters\/(verification-(fail|not-run|unverified|rejected)\.png|PROVENANCE\.json)$/.test(f),f);
    // A file that is changed (neither new nor deleted) exists in every WP-5 phase.
    if(!neu.has(f)&&!del.has(f))assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);
  }
  assert.deepEqual([...PC_WP5_STUDIO_DOC_FILES],['apps/studio/README.md','apps/studio/docs/gui-acceptance.md','apps/studio/docs/visual-review.md','apps/studio/docs/requirements-traceability.md','apps/studio/docs/known-limitations.md','apps/studio/docs/architecture.md']);
  for(const f of PC_WP5_STUDIO_DOC_FILES){assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);}
  assert.deepEqual([...PC_WP5_PROVENANCE_FILES],['docs/design/references/PROVENANCE.md']);
  // WP5-CLOSURE-AMENDMENT-20261201: the closure documents are named, exist, are never exception paths (no denied item
  // covers them, so they cannot widen ui or apps_studio_change), hold no personal home path, and the two HD records note the edit.
  assert.deepEqual([...PC_WP5_CLOSURE_DOC_FILES],PC5_CLOSURE_DOCS);
  for(const f of PC_WP5_CLOSURE_DOC_FILES){
    assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);
    for(const e of p.implementationDeniedExceptions)assert.ok(!e.paths.includes(f),`${e.denied}: ${f}`);
    // A macOS user home (/Users/<name>); the shared folder /Users/Shared is a fixed system path, not a personal one.
    assert.ok(!/\/Users\/(?!Shared[/`\s,、])[^/\s`]+/.test(fs.readFileSync(path.join(ROOT,f),'utf8')),`${f}: no personal home path`);
  }
  for(const f of PC5_CLOSURE_DOCS.slice(1,3))assert.ok(fs.readFileSync(path.join(ROOT,f),'utf8').includes('WP5-CLOSURE-AMENDMENT-20261201'),`${f}: editorial note`);
  // WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201: the release documents are named, exist, are never exception paths, hold no
  // personal home path, and the two compliance records carry the decision identifier.
  assert.deepEqual([...PC_WP5_RELEASE_DOC_FILES],PC5_RELEASE_DOCS);
  for(const f of PC_WP5_RELEASE_DOC_FILES){
    assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);
    for(const e of p.implementationDeniedExceptions)assert.ok(!e.paths.includes(f),`${e.denied}: ${f}`);
    assert.ok(!/\/Users\/(?!Shared[/`\s,、])[^/\s`]+/.test(fs.readFileSync(path.join(ROOT,f),'utf8')),`${f}: no personal home path`);
  }
  for(const f of PC5_RELEASE_DOCS.slice(0,2))assert.ok(fs.readFileSync(path.join(ROOT,f),'utf8').includes('WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201'),`${f}: decision record`);
  // WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202: the evidence documents are named, exist, are never exception paths, hold no
  // personal home path; the incident record and the usage evidence carry the decision identifier; the earlier incident
  // record under apps/studio/docs stays outside every exception (apps_studio_change remains denied for it).
  assert.deepEqual([...PC_WP5_EVIDENCE_INTEGRITY_DOC_FILES],PC5_EVIDENCE_DOCS);
  for(const f of PC_WP5_EVIDENCE_INTEGRITY_DOC_FILES){
    assert.ok(f.endsWith('.md')&&!f.includes('*'),f);assert.ok(fs.statSync(path.join(ROOT,f)).isFile(),f);
    for(const e of p.implementationDeniedExceptions)assert.ok(!e.paths.includes(f),`${e.denied}: ${f}`);
    assert.ok(!/\/Users\/(?!Shared[/`\s,、])[^/\s`]+/.test(fs.readFileSync(path.join(ROOT,f),'utf8')),`${f}: no personal home path`);
  }
  for(const f of PC5_EVIDENCE_DOCS.slice(0,2))assert.ok(fs.readFileSync(path.join(ROOT,f),'utf8').includes('WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202'),`${f}: decision record`);
  for(const e of p.implementationDeniedExceptions)assert.ok(!e.paths.includes('apps/studio/docs/agent-boundary-incident-2026-11-07.md'),`${e.denied}: earlier incident record`);
  for(const f of PC5_FORBIDDEN)for(const e of p.implementationDeniedExceptions)assert.ok(!e.paths.includes(f),`${e.denied}: ${f}`);
  // Test execution: the WP-4 human-only entry commands, and agent commands that start no child process.
  assert.deepEqual(spawn.exceptionAllowed,['gui_e2e_human_execution','wp5_agent_static_verification']);assert.deepEqual(spawn.paths,PC5_SPAWN_PATHS);
  assert.deepEqual([...PC_WP5_AGENT_COMMANDS],PC5_AGENT_COMMANDS);
  for(const s of ['Human only, never the agent','node scripts/build.mjs','node scripts/verify-build.mjs','node test/e2e/prepare-workspace.ts','npx --no-install playwright test -c test/e2e/playwright.config.ts','npx --no-install electron . --phantom-studio-test-user-data=',
    'each statically checked to start no child process','including vitest, npm or npx scripts, node --test with process isolation, the build, Playwright and Electron, is not run by the agent (NOT_RUN) until the human decides',
    'Product code, the CLI and the Runner never start a process','no packaged app','no local-run','every execution constant stays false',...PC5_AGENT_COMMANDS])assert.ok(spawn.exceptionScope.includes(s),s);
  for(const c of PC5_AGENT_COMMANDS){
    // One node process: no shell operator, and no npm, npx, vitest, Playwright or Electron token (tsconfig file names aside).
    assert.ok(c.startsWith('node ')&&!/[;&|`$<>]|(^|\s)(npx|npm|vitest|playwright|electron)(\s|$)|--watch/.test(c.replace(/'[^']*'/g,'')),c);
    if(c.includes('--test '))assert.ok(c.includes('--test-isolation=none'),c);
  }
  // network_access: the WP-4 loopback scope, unchanged except for its record.
  assert.deepEqual(net.exceptionAllowed,['gui_e2e_human_execution']);assert.deepEqual(net.paths,PC5_NETWORK_PATHS);
  assert.equal(net.exceptionScope.split('run by the human only: ')[1],pc4Ex(prev,'network_access').exceptionScope.split('run by the human only: ')[1]);
  for(const s of ['WP4-LOOPBACK-EXCEPTION-20261127','run by the human only','only during the approved Playwright GUI E2E command','the Electron process it launched itself','on 127.0.0.1 or ::1 only','ports assigned at run time','for the duration of that run only',
    'any external IP address','external DNS lookup','download or upload','listening on 0.0.0.0 or any non-loopback address','network access by the agent','product code, the CLI or the manual demo rehearsal','must be checked during the run','not an OS-level network control'])
    assert.ok(net.exceptionScope.includes(s),s);
  for(const [file,line] of [['src/local-synthetic-execution.ts','export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;'],['src/os-process-binding.ts','export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;']])
    assert.ok(fs.readFileSync(path.join(ROOT,RC,file),'utf8').includes(line),`${file}: ${line}`);
});
test('Product Refinement WP-5 authorization is accepted only as an exact match; no main, preload, IPC, package, original-image or execution widening; no fallback to WP-4',t=>{
  if(!isPC5Live())return; // only while this scope is live
  assert.equal(authorizationMatchesPolicy(livePolicy()),true);assert.equal(retiredAuthorizationMatches(livePolicy()),false);
  const idx=name=>livePolicy().implementationDeniedExceptions.findIndex(e=>e.denied===name);
  const U=idx('ui'),A=idx('apps_studio_change'),S=idx('child_process_spawn'),N=idx('network_access');
  for(const i of [U,A])for(const extra of [...PC5_FORBIDDEN,'apps/studio/src/**','apps/studio/src/renderer/**','apps/studio/**','**','apps/studio/test/**'])
    assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions[i].paths.push(extra);})),false,`${i} path ${extra}`);
  for(const extra of ['apps/studio/src/**','apps/studio/vitest.config.ts','packages/runner-controller/**','tools/b1/**','apps/studio/**'])
    assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions[S].paths.push(extra);})),false,`spawn path ${extra}`);
  for(const extra of ['apps/studio/src/**','tools/**','packages/**','**'])
    assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions[N].paths.push(extra);})),false,`network path ${extra}`);
  for(const [i,from,to] of [[U,'REJECTED only for a bundle the reader refused','REJECTED for any failure'],[U,'No commit or push is authorized by this policy','Commit and push are authorized'],
    [U,'never edited, overwritten, re-encoded or resized','edited when needed'],[U,'Gate3 stays NO-GO','Gate3 may be opened'],[A,'bundle_read_failed and IPC failures are ERROR','bundle_read_failed is REJECTED'],
    [S,'Human only, never the agent','Human or agent'],[S,'is not run by the agent (NOT_RUN) until the human decides','may be run by the agent'],[S,'tsconfig.e2e.json. ','tsconfig.e2e.json; npx --no-install vitest run. '],
    [N,'127.0.0.1 or ::1 only','127.0.0.1, ::1 or 0.0.0.0'],[N,'run by the human only','run by the human or the agent'],[N,'network access by the agent, ','']])
    assert.equal(matchesAny(asPC5(p=>{const e=p.implementationDeniedExceptions[i];assert.ok(e.exceptionScope.includes(from),from);e.exceptionScope=e.exceptionScope.replace(from,to);})),false,`scope ${from}`);
  for(const [i,a] of [[U,'gui_e2e_human_execution'],[U,'wp5_studio_documentation'],[N,'wp5_agent_static_verification'],[S,'wp5_studio_renderer_code'],[A,'authorization_policy_migration']])
    assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions[i].exceptionAllowed.push(a);})),false,`exception allowed ${a}`);
  for(const i of [U,A,S,N])assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions.splice(i,1);})),false,`exception ${i} removed`);
  for(const item of ['gui_acceptance_documentation','studio_electron_launch_tests','kiro_development_evidence','child_process_spawn','network_access','packaging_or_distribution','dependency_addition','git_push'])
    assert.equal(matchesAny(asPC5(p=>{p.implementationAllowed.push(item);})),false,item);
  for(const item of livePolicy().implementationDenied)assert.equal(matchesAny(asPC5(p=>{p.implementationDenied=p.implementationDenied.filter(x=>x!==item);})),false,item);
  for(const name of [...M1S2B_EXECUTION_DENIALS,'renderer_verdict_generation','unapproved_or_generated_asset_substitution','dependency_addition','package_lock_change','git_push','evidence_publication','ipc_unlisted_or_unvalidated_channel'])
    assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions.push({denied:name,deniedScope:'x',exceptionAllowed:['wp5_studio_renderer_code'],exceptionScope:'x',paths:['apps/studio/src/renderer/App.tsx']});})),false,name);
  for(const basis of [PC4_BASIS,{...PC5_BASIS,authorizedBy:'kiro'},{...PC5_BASIS,date:'2026-12-01'},{...PC5_BASIS,productRefinementWp5BaselineCommit:'ea78b242f85ce2106922a0e2e3030c04eeb3323e'},{...PC5_BASIS,approvalRecord:'PENDING_HUMAN_APPROVAL'}])
    assert.equal(matchesAny(asPC5(p=>{p.implementationAuthorizationBasis=JSON.parse(JSON.stringify(basis));})),false);
  assert.equal(matchesAny(asPC5(p=>{p.phase=frozenPC4().phase;})),false);
  assert.equal(matchesAny(asPC5(p=>{p.implementationDeniedExceptions=frozenPC4().implementationDeniedExceptions;})),false);
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationDeniedExceptions[U].paths.push('apps/studio/src/main/main.ts');}),'preparation_scope_changed');
  rejects(t,d=>update(d,'prep-policy.json',p=>{p.implementationAllowed.push('gui_acceptance_documentation');}),'preparation_scope_changed');
});
