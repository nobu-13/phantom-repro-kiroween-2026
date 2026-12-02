# Stage 2B Runtime Implementation Roadmap（計画だけ・未実装・未実行）

目的: 人間が許可した、offline の合成の VM 1台の runtime validation（RUNTIME_VALIDATION_1VM）を一度だけ安全に行うために、
最小の実装の順序を決める。この文書は計画だけで、code は変えていない。VM・Lima・network・Candidate・参照の program は実行していない。

## 1. 有効化した Policy と決定の記録の確認（2026-11-10、Kiro、非実行）

| 確認 | 結果 |
|---|---|
| HEAD | `7a1792e894d7d50a8f3436d12e292491e4c9c34c`（有効化の commit、親は `4fa1ffe`）。tracked の作業 tree は clean |
| `prep-policy.json` の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`。`proposed-prep-policy.stage2b.r9.json`（最終版）と同じ byte |
| phase / scope / basis | `core-runner-runtime-validation-one-vm` / `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM` / `{6189dfd…, human, 2026-11-10, HD-0001}` |
| Allowed / Denied / Exceptions | 16 / 114 / 24 |
| 独立の再構成 | 親 commit の r9 artifact（`cb3c5c72…` / `b7746389…`）に三つの置き換えをした結果と、有効化の commit の 5 file と artifact が byte で一致。最終の patch は `7cf8f860…` で、記録の値と一致 |
| commit の内容 | 正確に 7 path（5 file、artifact、`decisions/HD-0001.md`） |
| 決定の記録 `HD-0001.md` | 必須の 9 行がそろう。`Decision: ACTIVATE_STAGE2B_POLICY_R9`、**`Execution-Authorized: NO`**、Final-Policy / Final-Patch の値は上と一致 |
| 検査 | `check.mjs` 95 OK、check.test 136、ci 136、b2-entry 155、`npm test`（node:test 913、Vitest 371、generator 55）、`npm run test:b1`（107 pass、2 skipped）。どれも fail 0 |
| `verifyPolicyIdentity` の純粋な部分 | `checkPolicyIdentityBytes` は VERIFIED（`HD-0001`、`24366323…`） |
| 現在の readiness | `collectPreflightEvidence` は NO-GO で 15 item すべて NOT_VERIFIED（grant、鍵、時計、artifact、backend、writer、workload、evidence writer がない）、`vm_config_digest_absent` |
| 本番 entry | `executeRuntimeValidation` は `REFUSED`（`admission_absent`、`runtime_validation_entry_not_implemented`） |

HD-0001 は実装を許可するが、実行は許可しない。この roadmap の実装も、それだけでは実行を許可しない（§3）。

## 2. 現在の Runner Controller の gap

| 領域 | すでにあるもの（再利用する） | gap |
|---|---|---|
| 認可 | `authorizeRuntimeValidationCore`（署名、nonce の durable な消費、clock の high-water mark、束縛）、`claimRuntimeValidationGrant`、grant の束縛値 | `TRUSTED_OPERATION_KEYS` は空。本番の `authorizeRuntimeValidation` は常に拒否する |
| 時計 | `HostClockAdapter`（読み取り、不確かさ、逆行の検査）、`os-clock-timer.ts`（隔離された monotonic の clock と timer） | OS の clock を adapter に渡す `host-clock-source.ts` がない。`HOST_CLOCK_SOURCE_BOUND` と `TRUSTED_CLOCK_AVAILABLE` は false |
| readiness / admission | 15 個の verifier、`collectPreflightEvidence`、`admitRuntimeValidation`、`checkVmCreationBinding` | **verifier と binding の検査は同期の `LimaBackend` を前提にしている**（`instanceof LimaBackend`、`RealLimaTransport`）。同期の実 transport は廃止済み（`sync_transport_retired`）で、本番の経路は `AsyncLimaBackend` と `AsyncRealLimaTransport`。`AsyncLimaBackend` には `preflightProvenance` も `recheckLimaCli` もない |
| VM 構成 | `bindInstanceConfig`、`createTrialVm` での束縛の検査と read-back（共通の logic なので async でも効く）、`PrivateVmConfigWriter`（隔離、`publishedDigest` あり） | writer は test の directory だけ（`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED=false`）。`APPROVED_CONFIG_WRITERS` は空。隔離された module は本番から import できない（boundary の試験） |
| 実行の基盤 | `AsyncLimaBackend`、`async-execution-orchestrator`、`async-process-supervisor`、`os-process-binding.ts`（隔離）、`execution-gate`、`trusted-capabilities`、private ledger、run registry、ownership journal | B2 の gate は `B2_SMOKE_1VM` だけを知る（`REAL_EXECUTION_ENABLED=false`）。承認済みの OS adapter はない。private store の本番の書き込みは無効 |
| guest | `guest-agent/`（main.ts、protocol.ts、unit-init.sh、join-cgroup.sh、provision-runtime.sh、agent）、`candidate-lima-transfer.ts`（copy-in と agent の command）、`candidate-guest-agent.ts`（`cpuMaxFor`、`checkTrialLimits`）、runtime の artifact と pin | `AGENT_EXECUTION_ENABLED=false`。RV の bundle（Agent と workload）と request を作る module がない。今ある組み立ては Candidate 向けの名前と型 |
| workload | 読み取り関数 `readRuntimeValidationWorkload`（仮の path） | workload がない |
| evidence | B1 / B2 entry の sanitized summary の前例（`docs/evidence/b1`、`b2-entry`） | Stage 2B の summary writer がない（`EVIDENCE_WRITER_AVAILABLE=false`） |
| acceptance | `POST_EXECUTION_ITEMS`、`acceptRuntimeValidation`（常に NOT_ACCEPTED） | execution record を発行する code と、実行後の verifier がない |
| 入口 | `executeRuntimeValidation`（常に REFUSED） | 一連の流れ（admission → 束縛 → VM → bootstrap → Agent → 削除 → record）と、人間が実行する起動の file がない |

## 3. 実装の認可と実行の認可を分ける

| 層 | 何を許すか | 誰が、何で | 状態 |
|---|---|---|---|
| L1 実装の認可 | Policy r9 の例外の範囲の code と非実行の試験 | Human、HD-0001（有効化） | 済み |
| L2 WP ごとの code review | 各 WP の差分を受け入れる | Human、WP ごとの review の決定 | 未 |
| L3 入口を有効にする review | `RUNTIME_VALIDATION_ENTRY_ENABLED`（WP6 で導入、最初は false）を true にする一行の変更 | Human、別の review の決定 | 未 |
| L4 実行の前提 | 鍵の登録、artifact、private root、Lima home の準備 | Human | 未 |
| L5 実行の認可 | VM の実行の GO。その run の RUNTIME_VALIDATION_1VM payload に署名する（eim-v2 が Policy と code の全体を束縛） | Human、GO の決定と署名 | 未 |
| L6 実行 | macOS Terminal で人間が起動する（Kiro は起動しない: `kiro_initiated_execution` は例外なしの Denied） | Human | 未 |

L1〜L4 のどれも、L5 なしには VM を作らない。readiness の GO は L5 の署名済みの grant と L4 の実物がそろうまで成り立たない
（`human_authorization`、`trusted_key`、`node_archive` など）。

## 4. Work Package（この順に、一度に一つずつ）

順序の理由:
- 共通の前提（WP0）を最初に置く。
- 実行の部品（WP2〜WP4）を作ってから、その事実を使う acceptance（WP7）と evidence（WP5）を作る。
- 入口（WP6）は最後で、無効のまま入れる。
- 鍵（WP1b）は有効期間が 7 日以内なので、run の直前に登録する。

各 WP は別の承認済みの作業で、それぞれ完了後に止めて review を受ける。

### WP0 本番の async backend への readiness と binding の対応（前提の修正）

- **目的:** P0-1 と P1 の検査を、本番の経路の `AsyncLimaBackend` / `AsyncRealLimaTransport` で成り立たせる。
- **再利用:** `LimaBackendLogic.preflightProvenance`、`instanceConfigBindingRules`、`READ_ONLY_HOST_CHECKS`。
- **変更:**
  - `AsyncLimaBackend` に `preflightProvenance`（`realTransport` は `AsyncRealLimaTransport` の instance で判定）と `recheckLimaCli` を加える。
  - `realPreflight`、`verifyNetworkIsolationConfig`、`verifyPrivateRoot` の Lima home 部分、`checkVmCreationBinding` が、二つの backend の
    どちらかを受けるようにする。
  - 偽の backend は今と同じく拒否する。
- **依存:** なし。
- **受け入れ基準:**
  - 同期と async のどちらでも、同じ検査が同じ rule で拒否と許可を決める。
  - 同期の実 transport は作れないままで、test 用の async transport は `realTransport=false` になる。
- **非実行の試験:**
  - fake の async transport で preflight の PASS / BLOCKED、束縛の不一致、writer の未認可、read-back の不一致を検査する。
  - `checkVmCreationBinding` を async backend で検査する。
- **Human Gate:** code review（L2）。

### WP1a host-clock の binding（HP-03-a）

- **目的:** macOS の wall clock と monotonic clock を `HostClockAdapter` に渡す。主張は局所の信頼の前提だけで、attestation ではない。
- **再利用:** `HostClockAdapter`（1000 ms の上限、逆行と不連続の検査）、`os-clock-timer.ts` の隔離のやり方。
- **変更（例外の path に限る）:**
  - 隔離された `host-clock-source.ts` を新しく作る（`Date.now()` と `process.hrtime.bigint()` はここだけで使う）。
  - `HOST_CLOCK_SOURCE_BOUND = true`（`host-clock.ts`）、`TRUSTED_CLOCK_AVAILABLE = true`（`runtime-validation-authorization.ts`）。
  - `boundary.test.ts` に、この module の token の許可と、到達できる範囲（RV の経路だけ）を加える。
- **依存:** なし。
- **受け入れ基準:**
  - source を使えるのは RV の認可の経路だけで、B2 Smoke（`TRUSTED_WALL_CLOCK_AVAILABLE`）は変えない。
  - 1000 ms、逆行の検査、署名の発行時刻の検査、registry の high-water mark は変えない。
  - `verifyTrustedClock` は、bind された adapter の reading でだけ VERIFIED になる。
- **非実行の試験:**
  - adapter に台本の sample を与える。
  - source の module を静的に検査する（`process.` と `Date` はこの file だけ。import するのは RV の module だけ）。
  - 本番の `authorizeRuntimeValidation` は、鍵がない間 `operation_keys_absent` で拒否する。
- **Human Gate:** code review（L2）。HP-03-a の前提の再確認。

### WP2 本番の VM 構成 writer

- **目的:** private data root の中の `configs/`（`PRIVATE_ROOT_LAYOUT`）に、束縛した構成だけを書く writer を、RV の経路でだけ `APPROVED` にする。
- **再利用:**
  - `PrivateVmConfigWriter`（O_EXCL、intent / owned の記録、hard link の公開、identity の照合、`publishedDigest`、reconcile、`removeOwned`）。
  - `config-writer-authority.ts`、`checkPrivateRuntimeRoot`、`DIRECTORY_CLASSES`。
- **変更:**
  - writer の directory の検査に、RV の本番 mode を加える。対象は `checkPrivateRuntimeRoot` を通った root の `configs/` だけで、0700、symlink なし。
  - 承認は RV の本番の factory の中でだけ行い、`APPROVED_CONFIG_WRITERS` に登録する。factory は入口（WP6）からだけ呼ばれる。
  - boundary の「隔離 module は本番から届かない」の規則を、RV の入口からの一つの経路だけ許す形に変える。
- **依存:** WP0。
- **受け入れ基準:**
  - test の directory 以外では、RV の factory を通さないと writer は作れない。
  - B2 の factory（`trusted-capabilities`）は writer を参照しないまま。
  - `APPROVED` は factory だけが付ける。
  - 束縛のない構成は書けない。
- **非実行の試験:**
  - test の root での production mode（OS の一時 directory。root の検査は差し替えではなく、許可された test の prefix で行う）。
  - factory の外では `APPROVED` が付かない。
  - B2 の経路では、writer が届かず `APPROVED` も付かない。
  - 静的な import graph（届くのは RV の入口からだけ）。
- **Human Gate:** code review（L2）。boundary の規則の変更は Verifier / 契約の変更なので、別の review を受ける。

### WP3 合成の runtime-validation workload

- **目的:** 決定的で、依存がなく、Candidate の template でも参照の application でもない workload を一つ作る。その振る舞いで、資源の制限と
  network の拒否の効果を示す。
- **再利用:** `readRuntimeValidationWorkload`、`RUNTIME_VALIDATION_WORKLOAD_FILE`（path は review で確定する。今は
  `packages/runner-controller/runtime-validation/workload.mjs`）。
- **内容（案、review で確定）:** 次の段階を、決められた順と量で行う。
  1. 決められた量の CPU loop。
  2. 上限より下の memory の確保。
  3. tmpfs への上限より小さい書き込み。
  4. TEST-NET-1（192.0.2.1）への接続を一度試し、失敗を記録する（network を使うのではなく、拒否を確かめる）。
  5. 決められた stdout。
  - 乱数、時刻、環境変数への依存はない。外部の package も読み込まない。
- **依存:** なし。
- **受け入れ基準:**
  - file の digest が決まり、authorization の `workloadDigest` で束縛できる。
  - Candidate や参照の program の code を含まず、それらを読み込まない（Denied: `candidate_or_reference_execution_in_runtime_validation`）。
- **非実行の試験:** 静的な検査だけ。workload は Kiro が実行しない。
  - import してよいのは node 標準の固定の list だけ。
  - 外へ向かう接続先は TEST-NET の一つだけ。
  - `Math.random`、`Date`、`process.env` を使わない。
  - digest が安定している。
  - `verifyWorkloadIdentity` は、正しい digest の grant でだけ VERIFIED になる。
- **Human Gate:** code review（L2）。workload の内容と path の決定。

### WP4 guest Agent の資源と network の制御（RV の有効化）

- **目的:** guest Agent を、RUNTIME_VALIDATION_1VM の決められた 5 つの操作のためだけに有効にする。
  - 対象の操作: verify-runtime、install-bundle、prepare-unit、run-trial、cleanup-unit。
  - 制御: cgroup v2（cpu.max、memory.max、swap 0、oom.group、pids.max）、tmpfs、loopback と数える drop route だけの netns。それぞれ読み返す。
  - 事実だけを返す。
- **再利用:**
  - `guest-agent/main.ts` と `protocol.ts`（操作の enum、request の検査、stage の list）。
  - `unit-init.sh`、`join-cgroup.sh`、`provision-runtime.sh`。
  - `candidate-guest-agent.ts` の `cpuMaxFor` と `checkTrialLimits`、`candidate-lima-transfer.ts` の command の組み立て。
- **変更:**
  - `AGENT_EXECUTION_ENABLED = true` にする。ただし受ける request は RV の request（workload の digest と `STAGE_2B_APPROVED_LIMITS`）だけ。
  - host 側に新しい `runtime-validation-guest.ts` を作る。bundle（Agent と workload）、request、facts の parse を受け持つ。
    `candidate-*` の module は Candidate の名前のまま再利用し、RV の module から呼ぶ。`candidate-*` は lima-backend を import しないまま。
  - `candidate-guest-execution.test.ts` の「Agent は無効」の assertion は、RV に限った有効化の assertion に変える。
- **依存:** WP3。
- **受け入れ基準:**
  - Agent が受けるのは RV の request だけで、Candidate の request や他の値の limits は拒否する。
  - 設定はすべて読み返し、違えば止める。
  - network の制御は対象の起動の前に確かめる。
  - 道具を install しない。strace は、すでにある場合だけ使う。
  - `verifyResourceControls` は、有効な Agent の digest が署名値と一致するときだけ VERIFIED になる。
- **非実行の試験:**
  - protocol の fixture、request の検査、操作の list が閉じていること。
  - 静的な検査（RV 以外の入口がない、network の設定が起動より前にある）。
  - host 側の facts の parse（欠けた値は NOT_RUN で、PASS にしない）。
  - 既存の bootstrap の試験。
- **Human Gate:** code review（L2）。guest で使う道具の path と前提（cgroup v2、`nft`、`ip`）の確認。

### WP7 実行後の acceptance の検証

- **目的:** `POST_EXECUTION_ITEMS` の 5 item を、発行された execution record（Agent の facts、ledger、registry、VM の削除の確認）から判定する。
- **再利用:**
  - `acceptRuntimeValidation`、`trial-outcome`、`vm-overhead`、`ledger` の replay、registry の audit、`isOwnedCleanupTarget`、
    `resource-invariant`。
- **変更:**
  - execution record の型と発行（WeakSet）を入れる。発行できるのは本番の入口（WP6）だけで、test 用は `src/testing/` から TEST の origin で出す。
  - 5 つの verifier を作る。
    - 制限が効いていた（読み返しと、観測した peak と kill の値）。
    - egress の counter が 0。
    - VM はちょうど 1 台作られて削除され、ledger は cleaned で閉じている。
    - 必須の観測がそろっている。
    - 受け入れ基準を満たす。
- **依存:** WP4（facts の schema）。
- **受け入れ基準:**
  - record がない場合、TEST の record の場合、項目が欠けた場合、値が範囲の外の場合は NOT_ACCEPTED で、欠けた item は NOT_RUN にする。
  - 本番の record がすべてを満たすときだけ ACCEPTED。
  - 判定と共有の承認は分ける。ACCEPTED は共有の許可ではない。
- **非実行の試験:**
  - TEST の record で、各 item の境界値、欠落、改ざん、重複を検査する。
  - 本番の record は、入口が無効な間は作れない。
- **Human Gate:** code review（L2）。受け入れ基準の値の決定（Human が決める）。

### WP5 sanitized evidence の収集

- **目的:** 生の出力を private root に残し、repository には allowlist の項目だけの summary を出す。
- **再利用:** B1 / B2 entry の summary の書式、`canonical-digest`、`DIRECTORY_CLASSES`（raw は private root の `raw/`）。
- **変更:**
  - writer の module を作る（入力は発行された execution record と acceptance の結果だけ）。
  - 出力は JSON と Markdown で、置き場所は Human が決める（案: `docs/evidence/stage2b/`）。
  - `EVIDENCE_WRITER_AVAILABLE = true` にする。
- **依存:** WP7。
- **受け入れ基準:**
  - summary に入れないもの: user 名、home、host 名、絶対 path、鍵、署名、nonce の値、生の log（`raw_private_output_in_repository` は Denied）。
  - 欠けた値は NOT_RUN と書き、PASS にしない。
  - 合成の観測と実測を混ぜない。
  - この summary は Stage 2B の runtime validation の記録で、measured verification の Evidence ではない
    （`measured_evidence_*`、`measured_pass`、`real_os_verified_evidence_*` は例外なしの Denied）。
- **非実行の試験:**
  - TEST の record からの summary の golden 試験。
  - 禁止する項目の検出（path、user 名などを入れた record を拒否する）。
  - 欠落の表示。
  - writer は private root の外の生の file を読まない。
- **Human Gate:** code review（L2）。summary の schema と置き場所の決定。repository に入れる前に、Human が中身を確認する。

### WP6 本番の実行の入口（無効のまま入れる）

- **目的:** RUNTIME_VALIDATION_1VM の一連の流れを一つの入口にする。人間が Terminal で `node` から直接起動する。package.json の script は
  変えない（script と lockfile は check.test で固定）。
- **再利用:** `admitRuntimeValidation`、`checkVmCreationBinding`、`AsyncLimaBackend`、`async-execution-orchestrator` の段階と
  recovery、`async-process-supervisor`、`os-process-binding.ts`、run registry、private ledger、ownership journal、`smoke-one-vm` の
  cleanup の確認。
- **変更:**
  - RV 専用の gate を作り、B2 の定数（`REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、
    `TRUSTED_HUMAN_AUTHORIZATION_KEYS`）は変えない。
  - RV 専用の OS adapter の承認、private store の本番の書き込み（RV の root だけ）、RV の capability factory を作る。
  - 流れ: 認可（grant）→ admission（`collectPreflightEvidence`、VERIFIER だけ）→ claim → `checkVmCreationBinding` → create → start →
    構成の検査 → copy-in → bootstrap → Agent の 5 つの操作 → delete と削除の確認 → execution record → acceptance → evidence。
  - 失敗と中断のときは、記録した VM だけを recovery で削除する。
  - `RUNTIME_VALIDATION_ENTRY_ENABLED = false` を導入し、false の間は admission より前で拒否する。
- **依存:** WP0、WP1a、WP2、WP4、WP5、WP7。
- **受け入れ基準:**
  - 本番の実行は、本番が発行した admission（`isProductionAdmission`）を要求する。
  - VM の作成は、検証した config binding を要求する。
  - VM は 1 台だけで、trial も 1 回だけ（`STAGE_2B_APPROVED_LIMITS`）。
  - Candidate と参照の program の実行、`CANDIDATE_RUN`、B2 Smoke は拒否のまま。
  - false の間は、何も起動せず、何も書かない。
- **非実行の試験:**
  - false での拒否。
  - fake の async transport と test の adapter で、流れの順序、各段階の失敗、recovery、削除の確認を検査する
    （test の root、test の writer、TEST の admission）。
  - 本番の admission でない場合は拒否する。
  - B2 Smoke と CANDIDATE_RUN は拒否のまま（pin した試験はそのまま通す）。
  - 静的な import graph。
- **Human Gate:**
  - code review（L2）。
  - 有効にする一行の変更は、別の review（L3）。

### WP1b 信頼する公開鍵の登録（run の直前）

- **目的:** Human が repository の外で作って保管する Ed25519 の公開鍵（key id `hd-stage2b-runtime-validation-1`）を、
  `TRUSTED_OPERATION_KEYS` に登録する。operations は正確に `[RUNTIME_VALIDATION_1VM]`、有効期間は 7 日以内。
- **再利用:** `OperationScopedTrustAnchor`、`verifyTrustedKey`。
- **変更:** `runtime-validation-authorization.ts` の一つの list だけ（例外の path）。`TRUSTED_HUMAN_AUTHORIZATION_KEYS`（B2）は空のまま。
- **依存:** WP6 と L3 の後（有効期間を run に使える日数に収めるため）。
- **受け入れ基準:**
  - 秘密鍵は repository、workspace、Kiro のどこにも入らない。
  - scope の広い鍵や `CANDIDATE_RUN` を含む鍵は拒否する。
  - grant を検証した anchor が、登録した鍵そのものであること。
- **非実行の試験:** 既存の鍵の scope、期間、anchor の照合の試験。登録した鍵の値の静的な検査（形式、期間、operations）。
- **Human Gate:** 公開鍵の提供（L4）。code review（L2）。

## 5. 実行までの Human の手順（実装の後、L4〜L6）

1. **準備（L4）:**
   - Node archive の取得と `verifyNodeRuntimeAsset` による照合。
   - Lima 2.2.1 と guest image の SHA-256 の照合。
   - private data root の作成（repository、一時 directory、cloud の外。0700）と `/private/tmp/prv2b[-id]` の作成。
   - registry の初期化（`CLOCK_INITIALIZED`）。
2. **GO の決定（L5）:** 新しい決定の記録を作り、その run の payload に署名する。payload の内容は、eim-v2（有効化した Policy と code を含む）、
   Agent と workload の digest、runtime、limits、root、`registryAnchor`、nonce、2 時間以内の期間。
3. **実行（L6）:** Human が Terminal で入口を一度だけ起動する。readiness が NO-GO なら何もしない。
4. **後:** acceptance の結果と sanitized summary を Human が確認する。共有するかどうかは別の判断。

## 6. 守る Denied の境界（どの WP でも例外を作らない）

- `candidate_or_reference_execution_in_runtime_validation`、`generated_candidate_execution`、`reference_fixture_execution`、
  `candidate_run_operation_enablement`、`one_vm_smoke_execution`。
- `runtime_validation_more_than_one_vm`、`stage2b_limit_change`、`clock_high_water_override`、`runtime_validation_authorization_reuse`。
- `kiro_initiated_execution`、`guest_network_enablement`、`guest_image_or_tool_installation`、`network_access`、`node_runtime_download`。
- `raw_private_output_in_repository`、`measured_*`、`real_os_verified_evidence_*`、`sharing`、`git_push`、`pr_merge`。
- `dependency_addition`、`package_lock_change`、`ci_workflow_change`、`apps_studio_change`、`task_a_verifier_or_contract_change`。

## 7. 開いた判断（Human）

1. workload の path と内容（WP3）。
2. evidence の置き場所と schema（WP5）。measured evidence と区別する表示を含む。
3. 受け入れ基準の値（WP7）。
4. boundary の規則の変更（WP1a、WP2、WP6）を、Verifier / 契約の変更として別に review するか。
5. WP0 を最初の WP として承認するか（それがないと、本番の経路で readiness を GO にできない）。

最初の一手（承認されれば）: WP0。
