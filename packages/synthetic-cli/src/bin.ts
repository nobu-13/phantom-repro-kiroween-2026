// Command-line entry: node packages/synthetic-cli/src/bin.ts <command> [options]
import { mainAsync } from './cli.ts';

// WP-M1-L2 Stage 2A: local-run is asynchronous; mainAsync runs every other command through main unchanged.
// Stage 2A-A1: no promise rejection is left unhandled; an error that still escapes is INTERNAL_ERROR (70), never 0.
import { EXIT } from './labels.ts';

void mainAsync(process.argv.slice(2), {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
}).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const name = error instanceof Error ? error.name : typeof error;
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
    process.stderr.write(`INTERNAL ERROR: ${name}: ${message}\nno verdict was produced; if local-run had started, its process residue is UNKNOWN.\n`);
    process.exitCode = EXIT.INTERNAL_ERROR;
  },
);
