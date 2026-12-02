// WP-M1-L2 Stage 2B prep (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY): the one human entry of the real
// local run of the bundled candy-counter case (24 trials: R0 / R1 / P0 / P1 x 2 scenarios x 3 trials).
//
//   node packages/synthetic-cli/src/local-real-run.ts --case candy-counter --out <new directory> --confirm LOCAL_PROCESS_NOT_ISOLATED
//
// It runs only when this file is the process's own entry (run directly by a human, never imported by a test or by another
// module), and only past issueLocalRealPort, which refuses PRODUCTION, either execution permission that is false
// (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, LOCAL_RUN_ROOT_REAL_START_AUTHORIZED; both false in this build) and any test
// runner (NODE_TEST_CONTEXT / VITEST). The case is fixed (no path, URL, repository or code from the command line); each trial
// is started at most once; nothing is retried or recovered. What it prints is the run log the human keeps with the bundle:
// the node runtime, the start and end time, every trial, the Verifier verdict (UNVERIFIED), the local comparison (not a
// verdict), the bundle, the input hashes before / after and the run roots left in the OS tmpdir.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { issueLocalRealPort } from '../../runner-controller/src/local-synthetic-real-port.ts';
import { localRunWithIssuer, type Io } from './cli.ts';
import { EXIT } from './labels.ts';

// The rules that keep this file from running: it must be the process's entry (argv[1] is this file).
export function localRealRunEntryRules(entryArg: string | undefined, self: string): readonly string[] {
  return entryArg !== undefined && path.resolve(entryArg) === self ? [] : ['local_real_run_not_the_process_entry'];
}

// The run roots of the local process port left in the OS tmpdir (names only; nothing is opened or removed).
function leftRunRoots(): readonly string[] {
  try {
    return fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('phantom-local-synthetic-')).sort();
  } catch {
    return ['UNREADABLE'];
  }
}

async function runAsHumanEntry(argv: readonly string[], io: Io): Promise<number> {
  io.out(`local-real-run start ${new Date().toISOString()} node ${process.version} ${process.execPath}`);
  const before = leftRunRoots();
  io.out(`run roots in the OS tmpdir before: ${before.length}${before.length === 0 ? '' : ` (${before.join(', ')})`}`);
  const code = await localRunWithIssuer(argv, io, () => issueLocalRealPort('LOCAL'), 'REAL_LOCAL');
  const after = leftRunRoots();
  io.out(`run roots in the OS tmpdir after: ${after.length}${after.length === 0 ? '' : ` (${after.join(', ')})`}`);
  io.out('process residue: check it yourself (ps -axo pid,pgid,command | grep phantom-local-synthetic); this entry does not inspect or end processes.');
  io.out(`local-real-run end ${new Date().toISOString()} exit ${code}`);
  return code;
}

const self = path.resolve(decodeURIComponent(new URL(import.meta.url).pathname));
if (localRealRunEntryRules(process.argv[1], self).length === 0) {
  const io: Io = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
  void runAsHumanEntry(process.argv.slice(2), io).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      const name = error instanceof Error ? error.name : typeof error;
      const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
      process.stderr.write(`INTERNAL ERROR: ${name}: ${message}\nprocess residue: UNKNOWN; check for remaining processes and run roots before anything else.\n`);
      process.exitCode = EXIT.INTERNAL_ERROR;
    },
  );
}
