# Phantom Studio architecture

Status labels used here: **Implemented** (code exists), **Tested** (covered by the Vitest suite that passed
locally), **Not tested**, **Not run**, **Not authorized**, **Not implemented**.

## Processes

```mermaid
flowchart LR
  subgraph Renderer["Renderer (Chromium, sandbox, contextIsolation, no Node.js)"]
    UI[React screens] --> Store[Store: route, session, draft, settings]
    Store --> API["window.phantomStudio (9 functions)"]
  end
  subgraph Preload["Preload (sandboxed, CommonJS)"]
    API --> Invoke["ipcRenderer.invoke(fixed channel, declared args)"]
  end
  subgraph Main["Main process"]
    Invoke --> Guard["Sender check: top frame + app://studio"]
    Guard --> Handlers["Closed handler map + argument validation"]
    Handlers --> Dialogs["Native dialogs (folder / save / open)"]
    Handlers --> Adapter["bundle-adapter.ts"]
    Handlers --> Settings["settings-store.ts (userData)"]
    Adapter --> Reader["packages/synthetic-cli readBundle"]
    Reader --> Verifier["packages/verifier-core generateVerificationReport"]
    Proto["app:// protocol (dist/renderer only, CSP headers)"]
  end
  Proto -. serves .-> Renderer
```

- The renderer never receives a host path, never imports Node.js, Electron, the bundle reader or the Verifier
  engine (static test `test/static/boundary.test.ts`). **Tested.**
- The preload exposes one frozen object; each function forwards only its declared arguments to one fixed channel.
  **Tested** (`test/preload/api.test.ts`).
- Verdicts are produced only by `generateVerificationReport` inside `readBundle`, in the main process.
  The adapter copies them into a `BundleView`. **Tested** with real CLI bundles (`test/main/bundle-adapter.test.ts`).

## Data flow: opening a bundle

```mermaid
sequenceDiagram
  participant U as User
  participant R as Renderer
  participant M as Main
  participant D as Native dialog
  participant B as readBundle + Verifier
  U->>R: Open synthetic bundle
  R->>M: studio:bundle-open ()
  M->>D: showOpenDialog(openDirectory)
  D-->>M: folder or cancel
  alt cancelled
    M-->>R: {kind: cancelled}  (previous session kept)
  else folder chosen
    M->>B: readBundle(folder)
    B-->>M: LoadedBundle or BundleError
    M->>M: re-read input, SHA-256 must equal verified manifest (time-of-check guard)
    M-->>R: {kind: loaded, view} or {kind: rejected, code}
  end
  R->>R: display status = copy of view.overallVerdict (or REJECTED / NOT_RUN)
```

The main process keeps the folder path; the renderer gets a random session id (`bundle-<32 hex>`). Re-verify
sends only that id. A refused bundle never replaces the open one; a refused re-verification forgets the session.

## Status contract

| Display status | Source | PASS artwork |
|---|---|---|
| PASS | Verifier `overallVerdict` | Shown (with SYNTHETIC / NOT REAL_OS VERIFIED) |
| FAIL | Verifier `overallVerdict` | Never |
| UNVERIFIED | Verifier `overallVerdict` | Never |
| REJECTED | Bundle reader refusal, IPC error, or an unknown verdict value in a view | Never |
| NOT_RUN | No bundle in this session | Never |

While a bundle is being re-verified the PASS artwork is withdrawn until the Verifier answers again. Workflow
steps: Prepare (done when a bundle is loaded) · Materialize · Execute · Observe (always **not run** in Studio; the
note follows the bundle's Evidence origin) · Verify (done, with the Verifier result).

Evidence origin (Product Completion WP-1): the main process classifies every bundle the reader accepted as `FIXTURE`,
`LOCAL_SYNTHETIC_FAKE`, `LOCAL_PROCESS_FAKE_DEPS` or `REAL_LOCAL` from the verified manifest fields (closed values;
anything else is refused as REJECTED) and puts it into the `BundleView` (`evidenceOrigin`, with the verified
`localExecution` summary for the local process ports). The renderer selects its texts from the closed
`ORIGIN_PRESENTATION` vocabulary (`src/shared/bundle-view.ts`); a view without a recognised origin is shown as
`UNKNOWN` and nothing is inferred. Trials are shown as planned (contract) and recorded (RunRecords in the bundle);
for `FIXTURE` and the fake ports "executed" is 0, for `REAL_LOCAL` the recorded local run is shown at claim level
("Local run: N observed (claim, not a verdict)"). The local comparison is a separate table, never a verdict.

## IPC security model

| Channel | Arguments | File system | Notes |
|---|---|---|---|
| `studio:app-info` | none | none | Versions and fixed capability states |
| `studio:bundle-open` | none | read: user-chosen folder | Dialog `openDirectory` |
| `studio:bundle-reverify` | session id | read: same folder | Unknown id → `bundle_session_unknown` |
| `studio:bundle-close` | session id | none | Forgets the folder |
| `studio:draft-save` | draft object | write: user-chosen `.json` | Validated before any dialog; refuses symlink / non-regular / non-`.json` targets |
| `studio:draft-open` | none | read: user-chosen file ≤ 256 KiB | Schema-validated |
| `studio:settings-get` / `-set` / `-reset` | none / settings / none | read/write: `userData/phantom-studio-settings.json` | Atomic write, mode 0600, symlink refused |

Every handler rejects a sender that is not the top-level frame at `app://studio` and any wrong argument count.
**Tested** (`test/main/ipc-handlers.test.ts`, including non-app URLs, subframes, path arguments, malformed ids).

Window and session hardening (`src/main/security.ts`, `src/main/main.ts`):

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` (also in workers / subframes),
  `webSecurity: true`, `webviewTag: false`, `allowRunningInsecureContent: false`, `navigateOnDragDrop: false`,
  DevTools only in unpackaged runs, `app.enableSandbox()`.
- CSP (header and meta): `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self';
  connect-src 'none'; … frame-ancestors 'none'`. No inline script, no eval, no remote origin, no data: URLs
  (`assetsInlineLimit: 0`).
- `will-navigate`, `will-redirect`, `will-frame-navigate` allow only `app://studio`; `setWindowOpenHandler` denies;
  `<webview>` attach is prevented; downloads are cancelled; all permission requests and checks are denied;
  `webRequest.onBeforeRequest` cancels every non-`app://` request (devtools only when unpackaged).
- The `app://` handler serves only files inside `dist/renderer` with a known MIME type; traversal, encoded
  traversal, backslashes and NUL are refused. **Tested** (pure functions). **Not run** inside real Electron.

## Screen inventory

| Screen | Purpose | States handled | Status |
|---|---|---|---|
| Home | Product intro, session facts, entry points, backend readiness | backend available / unavailable; bundle none / loaded | Implemented, Tested |
| Target & Conditions | Draft of purpose, usage, dependency, scenarios, observables, read scope, notes | pristine, dirty, validation errors (summary + linked field errors), saved, imported, cancelled, refused | Implemented, Tested |
| Phantom Studio | Approved layout: reference copy, phantom + steps, Verifier judgement, Evidence tabs | NOT_RUN, loading, PASS, FAIL, UNVERIFIED, REJECTED, error, closed | Implemented, Tested |
| Evidence | Summary, axes and reasons, missing evidence, trials matrix, comparisons, RunRecords, integrity, digests, provenance, limitations | empty, loading, loaded, rejected (with issues), error | Implemented, Tested |
| Share Review | Files, completeness, sharing prerequisites (absent / not run) | empty, loaded | Implemented, Tested; sharing Not authorized |
| Import / Re-run | Import bundle / draft, provenance, re-verify | empty, loaded, rejected | Implemented, Tested; trial re-runs Not integrated |
| Settings | Motion, ambient float, text size, density, contrast, scenery, reset, About | defaults, persisted, refused, read error | Implemented, Tested |

## Components

Design system (`src/renderer/components/ui`): Icon, Button (with visible disabled reason), Panel (gothic gold
frame) and Card, Badge / StatusBadge / VerdictChip / EvidenceLabels, Tabs (WAI-ARIA, arrow keys), Modal and
ConfirmDialog (focus trap, Escape, focus return), ToastRegion, Spinner (indeterminate, no percentage), EmptyState,
ErrorState, Notice, TextField / TextArea / NumberField / SelectField / Toggle (switch) / RadioGroup, MetaList,
DataTable, Digest. Characters: PhantomCharacter, VerificationPassCharacter (renders only for PASS), VerdictSeal.
Scenery: Backdrop (static SVG). Shell: Sidebar, top bar labels, ErrorBoundary.

## Build

`scripts/build.mjs` runs Vite in process: `dist/electron/main.cjs` (CommonJS, so scheme registration, sandbox
enablement and the user-data switch run before `ready`; Verifier and reader bundled),
`dist/electron/preload.cjs` (CommonJS, only `electron` external), `dist/renderer/` (React, fonts and the two
character PNGs as local files; the PNG copies keep their SHA-256). `scripts/verify-build.mjs` (human-run) checks
the output without printing it. Runtime paths come from `app.getAppPath()` (`apps/studio` unpackaged, `app.asar`
packaged): `dist/renderer` and `dist/electron/preload.cjs`.

## GUI acceptance support

`--phantom-studio-test-user-data=<dir>` (unpackaged only) moves `userData` and `sessionData` into a prepared
temporary directory (`src/main/test-user-data.ts`: absolute, inside the OS temp dir, not a symlink, marker file
present). Anything else exits with code 2; packaged builds refuse it. **Tested** (unit). The GUI suite launches a
fresh app per test with one prepared directory per test group. Runbook:
[gui-acceptance.md](gui-acceptance.md).
