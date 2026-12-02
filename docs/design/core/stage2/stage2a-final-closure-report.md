# Stage 2A Final Closure / Stage 2B Readiness 報告

Policy: `CORE_RUNNER_INTEGRATION_CODE_ONLY`（live、SHA-256 `b05b5b31…`、変更なし）。開始時の HEAD: `e6c45e0`。
承認の範囲: H-13（strace の engagement observer を、実行しない source として実装。`extractor_failed` は不完全な診断の記録だけ）。
H-02 / H-03 / H-04 / H-05 / H-08 は実行にも Policy の有効化にも承認されていない（判断材料だけ: `stage2b-decision-package.md`）。

実行したものは無い。Lima、VM、guest、Runner Agent、Candidate、参照、strace、`limactl` はどれも NOT_RUN。
試験の Agent の応答は全て、Agent の純粋な builder（`guest-agent/protocol.ts`）で試験の値から作った合成の data。

## 1. commit

| commit | 内容 |
|---|---|
| `da41bfb` | guest Agent の source、Candidate executor、strace engagement observer、Controller の parser の拡張、試験 |
| `96839cd` | Agent の書き込み領域を tmpfs 1つ＋bind mount にした（resource-invariant.ts の layout T-B） |
| この文書の commit | 本報告、Stage 2B の判断材料、Stage 2B Policy 案（未適用） |

## 2. guest Agent（WP1）

- `packages/runner-controller/guest-agent/`（src の外。guest に copy する directory として自己完結）:
  - `protocol.ts`: 純粋。request の解析（canonical な JSON＋改行だけ、BOM・空白・重複 key・schema 外の field を拒否、
    request digest）、検証（format、trialId、cell、scenarioId、bundle の path は `/phantom/app` と `/phantom/node_modules` の下だけ、
    mode 0444 / 0555、argv は固定の3要素で SAFE_ARG、環境変数は固定の5つ、cwd、network deny、上限）、応答の builder
    （operation の応答、trial の応答、上限つきの stream、trace の prefix）。import は `node:crypto` だけ。
  - `main.ts`: 実行の経路。`AGENT_EXECUTION_ENABLED = false` で、request を読む前・root の確認の前に
    `agent_execution_not_enabled` を返す。順序（verify-runtime → install-bundle → prepare-unit → run-trial → cleanup-unit）、
    同じ request digest の state だけを使う、run-trial は1回だけ、staged file の SHA-256 と size を照合してから配置、
    read-back で余分な entry を拒否、cgroup v2（memory・swap 0・pids）、netns（loopback と数える drop の route）、tmpfs 1つ、
    wall → TERM → grace → cgroup.kill、stdout / stderr を分けて上限つきで保持、strace は有るときだけ。
  - `agent`、`join-cgroup.sh`、`unit-init.sh`: 固定の命令だけ。`unit-init.sh` は app・依存・scenario を read-only にし、Runner の
    state を隠し、`setpriv` で uid 65534・no-new-privs・capability なしに落としてから固定の invocation を起動する。
- Controller 側（`src/candidate-guest-agent.ts`）: trial の応答に `engagement` を追加（method・available・started・exitClean・
  trace）。trace は prefix の規則（`kept ≤ observed`、`truncated ⇔ observed > kept`）。operation の応答の parser
  `parseAgentOperationResponse` を追加（OK は trial・request digest・operation が一致し rule が無いときだけ。Agent の早い拒否
  `not-read` / `invalid` は拒否のまま）。
- 到達不能: src も test も `guest-agent/main.ts` を import しない（試験で検査）。src は `guest-agent/` を import しない。
- 状態: source は完成。実行は NOT_RUN（Stage 2B）。

## 3. executor（WP2）

- `src/candidate-executor.ts` の `CandidateGuestAgent`: B2 backend の `GuestAgent` の形（verifyRuntime / prepareUnit / runTarget）。
  既存の Controller・Ledger・Admission・`LimaBackend` がそのまま駆動する（backend を import しない。形の一致は試験で
  `LimaBackend` に差し込んで型検査）。
- trial ごとの状態: IDLE → STAGED → RUNTIME_VERIFIED → BUNDLE_INSTALLED → UNIT_READY → RAN → COLLECTED、失敗は FAILED。
  別の順序、2回目の要求、計画に無い VM、計画と違う slot は拒否。run-trial を送った後は、応答がどうでも cleanup-unit を1回だけ送る。
- 起動の前の再照合（`checkExecutorInput`）: eim-v3、plan digest、4つの bundle digest、bundle の側、Candidate digest と manifest
  digest、参照 snapshot digest、依存の targetArtifactDigest と版、staged する全 byte の SHA-256 と size、request の digest・
  canonical な byte・bundle・scenario への結び付き、VM と trial の重複。
- 認可: 本番の factory `createCandidateGuestAgent` は常に refused（trust anchor 無し、trusted clock 無し、operation 無効、
  `candidate_operations_not_enabled`）で、transport に触れない。試験用の factory（`src/testing/`）は、試験の鍵で検証した
  `CANDIDATE_RUN` の認可、未使用の nonce、handoff と上限への binding を要求する。admission（`ADMITTED`）は許可にならない。
- `planCandidateRun` の resource id を Controller の `<runId>-trial-<index>` に揃えた（VM 名が backend と一致する）。

## 4. engagement observer（WP3、H-13）

- `src/candidate-engagement.ts`: `node-external-file-access-trace/v1`。B2 Entry の比較用 parser と同じ規則（全 task に exit の
  記録、`<unfinished ...>` の未解決は失敗、結果の形の閉じた集合、最後の `) = ` で分割）。
- 結果: `NOT_RUN`（observer が無い）、`EXTRACTOR_FAILED`（開始の失敗、不正な終了、truncated・過大・不正な UTF-8・不正な行・
  不完全な trace、正規化されていない path、symlink などで解決先が食い違う path、依存の root の manifest に無い file、target が
  正常に終わっていない）、`ENGAGED_TRUE`（依存の manifest の file の成功した open / exec）、`ENGAGED_FALSE`。
- 上限: 1 MiB、50,000 行、1行 8192 byte。出力は閉じた token と件数だけで、path・trace の文字列・target の出力を含まない。
- RunRecord: Stage 2A では全て合成なので、結果がどうでも engagement は `extractor_failed` / provenance `absent`
  （`engagementRecordForStage2A`）。`extractor_failed` は成功した観測にも、REAL_OS の検証にも、測定した再現にもならない。

## 5. G-01〜G-19

| gap | 状態 | 試験 |
|---|---|---|
| G-01 methodId | CLOSED | generator と Runner の互換性 |
| G-02 extractorId | CLOSED | registry の外を両側で拒否 |
| G-03 stdout の形 | CLOSED | stdout-json/v1 を3つとも読む（実行なし） |
| G-04 起動の仕様 | CLOSED | invocation の契約、Agent 側の同じ拒否（注入、置換、環境変数、cwd） |
| G-05 pin | CLOSED | TargetArtifactManifest digest の一致 |
| G-06 参照の入口 | CLOSED（source）。実行は 2C | — |
| G-07 package.json | CLOSED | loader の検査 |
| G-08 handoff | CLOSED | 再 admission。executor でも `ADMITTED` は許可にならない |
| G-09 依存の tree | CLOSED | — |
| G-10 bundle | CLOSED（4セル、staging と copy-in の計画まで）。転送の実行は 2B | executor の再照合（Candidate / 参照 / 内容のすり替え、集合の不一致） |
| G-11 Lima copy / shell | CLOSED（argv だけ）。`limactl shell` の実際の挙動は NOT_PROVEN | 注入の拒否、Lima v2.2.1 の quote の model で argv と一致 |
| G-12 Runner Agent | CLOSED（source、無効）。実行は NOT_RUN | Controller の全 request を byte 一致で受理、21種の拒否、応答の相互の解析、無効化と到達不能の静的な検査 |
| G-13 run request | CLOSED（readiness は常に false） | — |
| G-14 認可の operation | CLOSED（本番は REFUSED） | executor の factory の fail-closed、replay |
| G-15 integrity | CLOSED（eim-v3） | executor の eim-v2 拒否 |
| G-16 orchestrator | CLOSED（code。fake の transport で端から端まで）。本番の入口は REFUSED | 24 trial の連鎖、状態機械、拒否と敵対的な応答で run が fail-closed で終わり VM が全て削除される |
| G-17 engagement | CLOSED（source、合成の trace）。RunRecord は `extractor_failed` | ENGAGED_TRUE / FALSE、20種の fail-closed、共有可能な出力 |
| G-18 extractor registry | CLOSED | — |
| G-19 RunRecord | CLOSED（合成だけ） | 24件が Task A の検証を通り、engagement は `extractor_failed` |

## 6. 実行しない結合試験（WP5）と負の試験（WP4）

`packages/runner-controller/test/candidate-guest-execution.test.ts`（15件、全て pass）:
- 連鎖: Generator → handoff → 4つの bundle → 24 trial の plan → executor（Controller ＋ memory ledger ＋ `LimaBackend` ＋
  `FakeLimaTransport` ＋ 偽の転送）→ Agent の protocol で作った合成の応答 → `assembleSyntheticTrialRecords` → 24件の RunRecord が
  `validateRunRecord` を通る。VM は24台作られ24台削除、同時に1台。VM ごとの命令は copy-in の後に5つの Agent 操作が1回ずつ。
- 負の試験: 引数の注入（`;`、`$(…)`、`` ` ``、空白、改行）、path traversal、symlink の逃げ（trace の解決先の食い違い）、
  想定外の環境変数（`LD_PRELOAD`、`NODE_OPTIONS`）、Candidate / 参照のすり替え（bundle、snapshot、file の内容）、truncated の
  stdout と trace、古い・再送の request と応答、不正な integrity manifest（eim-v2）、未認可の操作（無効な Agent の応答、別の操作を
  名乗る応答）、後始末の失敗（`unitRemoved: false` → recovery が必要）、staging の失敗、転送の timeout。

全体の実行（作業 tree、2026-11-09、Node v26.8.1）:

| コマンド | 終了コード | 結果 |
|---|---|---|
| `npm run typecheck` | 0 | — |
| `npm test` | 0 | node:test 862 pass、Vitest 371 pass、generator 55 pass |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK`、38.4 s（上限 60 s） |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm run test:b1` | 0 | 107 pass、2 skipped |
| `git diff --check` | 0 | — |

## 7. 無効のままの実行

`REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`TRUSTED_WALL_CLOCK_AVAILABLE`、
`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`、`CANDIDATE_OPERATIONS_ENABLED`、
`AGENT_EXECUTION_ENABLED` は全て `false`、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空。`executeCandidateRun` と
`createCandidateGuestAgent` は常に REFUSED。転送の transport の本物の実装は存在しない。1-VM Smoke（eim-v2）の挙動は変えていない。

## 8. strace の有無

**availability: 受理済みの B2 Entry Evidence による記録あり（AVAILABLE）。binary の path と版: NOT_PROVEN。**
固定の image での EC-02 の結果（`docs/evidence/b2-entry/b2-entry-summary.md`、runId `b2e-20261105T025842Z-84267`）。guest script は
`command -v strace` で調べ、harness の試験は package の導入が無いことを検査する。この batch では再確認していない。
Agent は `/usr/bin/strace` を前提にし、無ければ `available: false` を返す（engagement は NOT_RUN）。strace の導入・image の変更はしていない。

## 9. 残る risk

1. `limactl shell` の実際の quote と guest の login shell の挙動（Lima v2.2.1 の source を読んだ model だけ）: NOT_PROVEN。
2. `limactl copy` で guest の staging directory が無い場合の挙動: NOT_PROVEN。2B で手順を決める。
3. guest への Node.js runtime の provisioning（Agent より前に要る）が未作成。
4. strace の path と版、`-y` の出力の形（B2 Entry では RC-10 の MALFORMED が NOT_PROVEN のまま）。
5. Agent の実行の経路（cgroup、netns、nft、mount、setpriv）は一度も動いていない。型検査と静的な試験だけ。
6. Agent は `cpu.max` を書かない（H-02 の CPU は制限なしの推奨）。
7. `TrustAnchor` に operation の制限が無い。2B では鍵を `RUNTIME_VALIDATION_1VM` に結び付ける変更が要る。
8. 試験用の executor の factory は試験の鍵で動く。本番の経路から到達しないこと（index に出さない、本番の factory は REFUSED、
   本物の転送 transport が無い）が守りで、OS の強制ではない。

## 10. UI-F01 / UI-S01

`docs/design/references/VerificationFail.png`（UI-F01、SHA-256 `2e0effcb…`）と UI-S01 の登録はそのまま。`apps/studio`、画像、
Task A の Verifier と契約は変更していない（`git diff e6c45e0..HEAD` で該当 path の変更なし）。

## 11. 次の Human Gate

`STAGE_2B_RUNTIME_VALIDATION_AUTHORIZATION`: `stage2b-decision-package.md` の H-02 / H-03 / H-04 / H-05 / H-08 の判断と、
Stage 2B Policy 案（`proposed-prep-policy.stage2b.json`、`runtime-validation-one-vm.patch`）の review と承認。承認されても、
Candidate と参照の実行は含まない。実行のたびに人間の署名した認可が要る。
