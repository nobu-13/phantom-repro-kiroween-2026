// SYNTHETIC REFERENCE FIXTURE (PHANTOM REPRO Stage 2A, Human Decision H-12, written by hand on 2026-11-09).
// Entry point of the invented trick-or-treat-tally application. Invocation contract (H-11):
//   node run-scenario.js <scenario.json>
// It prints one stdout-json/v1 document whose keys are the contract observable ids.
// This file is data in this repository: it is never executed, imported, required or evaluated here. Running it is a
// separate Human authorization (Stage 2C, reference_fixture_execution).
import { readFileSync } from 'node:fs';
import { tallyBag } from './trick-or-treat-tally.js';

const [, , scenarioFile, ...extra] = process.argv;
if (scenarioFile === undefined || extra.length > 0) {
  process.exitCode = 64;
} else {
  const bag = JSON.parse(readFileSync(scenarioFile, 'utf8'));
  const result = tallyBag(bag);
  const document = {
    'obs-threw': result.threw,
    'obs-count': result.count,
    'obs-status': result.status,
  };
  process.stdout.write(JSON.stringify(document) + '\n');
}
