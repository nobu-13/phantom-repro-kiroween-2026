# strip-final-newline: real OSS offline case input (HD-0025, T5-B3)

- `before/` and `after/` hold files of the public repository https://github.com/sindresorhus/strip-final-newline at
  commit `5383387eec921ba4e201879dd03d278c2a43c2f1` (v3.0.0) and `a20b4f27fdbc96d7418a723269905340e3605276` (v4.0.0),
  copied without change from the human-supplied, Kiro-audited input (T5-B2). Every copy is byte-identical to the
  audited file and to the commit object (`git show <commit>:<path>`).
- These files are Copyright (c) Sindre Sorhus and licensed under the MIT License; the licence text is kept in each
  side's `license` file, unchanged. They are data in this repository: never executed, imported or evaluated.
- `after/index.d.ts` is stored as `after/index.d.ts.data` (bytes unchanged) so that no tool treats the third-party
  declaration text as a TypeScript source module of this repository; the case uses the logical path `index.d.ts`.
- `evidence.json` is the declared input record (file SHA-256, Git blob ids, classes, licence, the content difference,
  the authored harness and the predicted observations). It is not a measured result.
- The harness (`real-oss-case.ts` `harnessFiles`) is authored for PHANTOM REPRO by Kiro under the human HD-0025
  instruction; its author stays `authoredBy: 'agent'`. Its human review was accepted under HD-0026-a, limited to this
  strip-final-newline 3.0.0 -> 4.0.0 case and its four fixed scenarios (bug-cr, ctl-lf, ctl-crlf, ctl-plain) and to the
  three harness files with the SHA-256 recorded in `evidence.json`. The review is not an execution authorization. The
  harness is not code of the public repository: it declares its own Apache-2.0 licence and is not covered by the
  dependency's MIT licence.
- Product assurance stays `DECLARED_NOT_VERIFIED_OFFLINE`. `LOCAL_GIT_OBJECT_MATCH` (9/9) is recorded separately; commit
  signatures, publisher authenticity and equality with the npm package are not verified.
