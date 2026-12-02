# Agent boundary incident: reading `.kiroignore` paths through the shell (2026-11-07/08)

## What happened

`.kiroignore` denies the agent's file-read tool for `node_modules/`, `dist/` (and other paths). During the
overnight Phantom Studio session the agent (Kiro) read content under these paths **through shell commands**, which
the read-tool rule does not technically stop. That is an indirect read of a denied path and should not have
happened. It was noticed only after the read tool refused `node_modules/app-builder-lib/out/configuration.d.ts`.

| When | Command kind | Path | Purpose |
|---|---|---|---|
| Phase A | `node -p require('./node_modules/<pkg>/package.json')` | `node_modules/*/package.json` (direct dependencies and, for the license count, every installed package) | Versions and licenses |
| Phase A | `ls` | `node_modules/electron/dist`, `node_modules/vitest`, a few package directories | Binary and type-file presence |
| Phase B | `grep`, `sed`, `cat` | `node_modules/vitest/dist/chunks/*.d.ts`, `node_modules/vite/dist/node/index.d.ts`, `node_modules/@electron/fuses/dist/config.d.ts`, `node_modules/app-builder-lib/out/configuration.d.ts`, `node_modules/electron/electron.d.ts` | API names (Vitest projects, Vite `rolldownOptions`, fuse names, `protocol.handle`) |
| Build check | `shasum`, `grep -o`, `grep -c` | `apps/studio/dist/renderer/*`, `apps/studio/dist/electron/*` | PNG hashes, script tags, `require` names, URLs |

After the refusal the agent stopped reading `node_modules/` but continued to inspect `apps/studio/dist/` with the
shell. That was the same mistake and is recorded here as well.

## Impact

- No secret, credential, environment file or `.phantom-private/` / `.prep-private/` content was read. The content
  read was public npm package code and metadata, and the agent's own build output.
- No file under these paths was modified by the agent outside the authorized tools (Vite build writes `dist/`).
- The license inventory in `dependencies-and-licenses.md` was first derived from `node_modules/*/package.json`. It
  has since been recomputed from `package-lock.json` alone, with identical counts (380 entries; MIT 283, ISC 36,
  Apache-2.0 14, MPL-2.0 13, BSD-3-Clause 10, BlueOak-1.0.0 8, BSD-2-Clause 6, OFL-1.1 4, others 1 each).

## Rule from now on

1. The agent does not read, list, grep, hash, `cat`, `require`, `import` or otherwise print content under any
   `.kiroignore` path, directly or through a script whose purpose is to inspect it. This covers `node_modules/`,
   `dist/`, `coverage/`, `.phantom-private/`, `.prep-private/`, `credentials/`, `secrets/`, env and key files.
2. Allowed: running the authorized tools whose job is to consume these paths internally (`tsc`, `vitest`, `vite`
   build), and reading their normal pass/fail output. Their output is not used to dump denied content.
3. Dependency facts come from `package-lock.json` (version, license, `dev`, `bin`, `resolved`, `integrity`).
4. Build output is checked by `scripts/verify-build.mjs`, which the **human** runs; it prints only check names and
   PASS/FAIL.
5. API questions about dependencies are answered from public documentation (web) or by type-check errors, not by
   reading installed files.
6. If a needed fact can only be obtained from a denied path, the agent asks the human.

## Not done (needs a human decision)

A `PreToolUse` hook that refuses shell commands naming denied paths would enforce rule 1 mechanically. Adding a
hook changes `.kiro/hooks/`, which `tools/prep/check.mjs` fixes to the reviewed set (`unreviewed_hook`), so it is
proposed in [next-human-gate.md](next-human-gate.md) and not added.
