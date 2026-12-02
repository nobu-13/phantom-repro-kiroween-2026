// The same preparation checks can be called from an explicitly approved CI job.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const commands=[['tools/prep/check.mjs'],['--test','tools/prep/check.test.mjs']];
let failed=false;
for(const args of commands){
  const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',shell:false,timeout:60000});
  if(r.error || r.signal || r.status!==0){
    console.error('PREP_CI_FAILED');process.exitCode=1;failed=true;break;
  }
}
// Reports only what this entrypoint itself ran (the preparation checker and its self-tests). It does not
// infer whether it runs in remote CI, nor whether product tests were run elsewhere.
if(!failed) console.log('PREP_CI_ENTRY_OK; scope=prep_checks_only');
