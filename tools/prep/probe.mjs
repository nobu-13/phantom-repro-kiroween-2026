// Metadata-only probe: no commands, daemons, network, or configuration-content reads.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function present(relative) {
  try { return fs.lstatSync(path.join(os.homedir(), relative)).isSymbolicLink() ? 'SYMLINK_REVIEW' : 'PRESENT'; }
  catch { return 'ABSENT_OR_INACCESSIBLE'; }
}
function executablePresent(name) {
  const extensions=process.platform==='win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!folder || !path.isAbsolute(folder)) continue;
    for (const ext of extensions) {
      try {
        const target=path.join(folder, name+ext);
        if (fs.statSync(target).isFile()) { fs.accessSync(target,fs.constants.X_OK); return true; }
      } catch { /* Only report presence, never paths or exception details. */ }
    }
  }
  return false;
}
const result={
  reportKind:'preparation_environment_metadata',
  generatedAt:new Date().toISOString(),
  platform:process.platform, architecture:process.arch,
  ramGiB:Math.round(os.totalmem()/1024**3), node:process.version,
  nodePreparationRequirement:Number(process.versions.node.split('.')[0])>=22?'SATISFIED':'BLOCKED',
  executables:Object.fromEntries(['git','docker','podman','colima','ollama','kiro'].map(x=>[x,executablePresent(x)])),
  userConfigurationPresence:{
    steering:present('.kiro/steering'),skills:present('.kiro/skills'),hooks:present('.kiro/hooks'),
    mcp:present('.kiro/settings/mcp.json'),permissions:present('.kiro/settings/permissions.yaml'),
    powers:present('.kiro/powers'),agents:present('.kiro/agents'),
  },
  workspaceGitMetadataPresent:fs.existsSync(path.join(root,'.git')),
  kiroIdeVersion:'MANUAL_CHECK_REQUIRED',sandboxActive:'MANUAL_CHECK_REQUIRED',
  effectiveMcpInventory:'MANUAL_CHECK_REQUIRED',workspaceTrust:'MANUAL_CHECK_REQUIRED',
  productTests:'NOT_RUN',
  limitations:['No user configuration contents were read.','Executables were not run.','No container daemon was contacted.','Presence is not availability or correct configuration.'],
};
console.log(JSON.stringify(result,null,2));
if(result.nodePreparationRequirement==='BLOCKED') process.exitCode=1;
