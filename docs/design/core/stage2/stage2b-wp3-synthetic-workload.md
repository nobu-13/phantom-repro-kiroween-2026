# Stage 2B WP3: 合成の runtime-validation workload（実装済み・非実行）

基準の commit `b187dc7`、決定 HD-0001（`runtime_validation_workload_authoring`）、Policy `24366323…`（変更なし）。
code の commit: `714bc1da572d2edf63bc0cb8a2aefccba43f9ddd`。

- workload は、VM、guest、本番の runtime、host のどこでも一度も実行していない。
- WP4 以降は実装していない。本番の入口は REFUSED のまま。

## 1. workload と contract

| file | 内容 |
|---|---|
| `packages/runner-controller/runtime-validation-workload/workload-v1.mjs` | workload の本体。SHA-256 `fe7702172dec028a6a449f591eabf85dfb5fd7fd86fe4c104465484fc34f705d` |
| `src/runtime-validation-workload.ts` | contract（pure。workload を import しない） |
| `src/code-integrity.ts` | `readRuntimeValidationWorkloadSource`（読み取りだけ）。既存の読み取りと共通の helper を使う |

**workload の本体:**
- 依存は Node.js の組み込み（`node:crypto`、`node:fs`、`node:os`）だけ。
- 入力はない（引数、環境変数、stdin、clock、乱数を使わない）。
- 四つの決まった段階を行う。

| 段階 | 内容 | 期待する SHA-256 |
|---|---|---|
| compute | 固定の seed から SHA-256 を 100000 回連鎖 | `1343f725…` |
| memory | 64 MiB の buffer を固定の 256 byte の pattern で満たす（全 page に触れる） | `32536dd2…` |
| disk | その先頭 8 MiB を `/tmp/phantom-rv-workload-v1.bin`（unit の tmpfs）に排他で一度だけ書き、fsync、読み返し、hash、削除 | `ff52dbbe…` |
| network | process から見える network interface が loopback（`lo`）だけであること。packet は一つも送らない | — |

**contract:**

| 項目 | 定義 |
|---|---|
| 識別 | `phantom-repro/runtime-validation-workload/v1`、version 1、path、SHA-256（`sha256:fe77…`）。署名する `workloadDigest` で束縛する |
| 入力 | `argv []`、`env {}`、`stdin none` |
| 成功 | exit 0。stdout は 1 行の JSON で byte まで一致（505 byte、SHA-256 `ee30a6b9…`）。stderr は空 |
| 失敗 | exit 1。`status: 'FAIL'` と、決まった失敗の token（`compute_digest_mismatch`、`memory_digest_mismatch`、`disk_digest_mismatch`、`network_interfaces_not_loopback_only`） |
| 異常 | exit 2。`status: 'ERROR'`。出すのは上限つきの error code だけで、message、path、stack は出さない |
| timeout | 外から強制する。trial の上限 5000 ms と grace 1000 ms（`STAGE_2B_APPROVED_LIMITS`）。`timedOut` なら出力にかかわらず TIMEOUT |
| budget | memory 256 MiB（buffer 64 MiB と runtime の余裕）≦ 512、disk 8 ≦ 64 MiB、thread 32 ≦ pids 128、stdout 505 ≦ 65536、stderr 0。limit を上げるものはない（`checkWorkloadBudget`） |
| 判定 | `classifyWorkloadOutcome(facts)` は SUCCESS / FAILURE / ERROR / TIMEOUT / INVALID を返す。SUCCESS には、byte まで一致する PASS の行、exit 0、signal なし、timeout なし、stderr が空、切り詰めなしがすべて要る。想定外は INVALID で、SUCCESS にならない。WP4（facts）と WP7（acceptance）で再利用する |
| 内容の検査 | `checkRuntimeValidationWorkloadBytes`：レビューした byte と完全に一致すること |

## 2. 試験（静的・非実行）

新しい `test/stage2b-workload.test.ts`（7 件。workload は読むだけで、import も評価も起動もしない）:

| 要件 | 試験 |
|---|---|
| 内容と digest | file の SHA-256 は contract の値と同じ。id と path が一致する。通常の file で link ではない |
| 入出力の決定性 | 入力に関わる token、clock、乱数がない。期待値（compute / memory / disk）は試験の側のコードで独立に計算し直し、contract と workload に埋め込んだ値と一致する。PASS の行の SHA-256、1 行であること、key の順序。失敗の token は、workload が出せるものと一致する |
| network と外部依存がないこと | import は三つの組み込みだけ（名前つき、dynamic import と require なし）。network、process、Candidate、参照、AWS の token がない。file は排他で作る一つだけ。出力は stdout だけ |
| 資源と timeout | budget は承認値に収まる。厳しい limit を与えると、それぞれ報告される |
| 変更や想定外の内容の拒否 | 1 bit の反転、改行の追加、先頭の欠け、回数の変更、空、文字列、id だけの look-alike は拒否する |
| 意図しない実行がないこと | src、guest-agent、試験のどこも workload を import しない。名前を出すのは `code-integrity.ts` と contract だけ。readiness の path（`RUNTIME_VALIDATION_WORKLOAD_FILE`）にはまだ file がない（HG-WP3-1）。`executeRuntimeValidation` は REFUSED |

判定の試験も入れた: SUCCESS、FAILURE、ERROR、TIMEOUT（出力があっても TIMEOUT）、signal、INVALID（stdout の 1 文字の違い、2 行、stderr、切り詰め、
未知の token、空の failures、exit 1 で PASS の行、exit 3、不正な型）。

**結果:**
- typecheck exit 0。
- `npm test`: node:test 943 pass（936 + 7）、Vitest 371、generator 55。
- check 95、check.test 136、ci 136、b2-entry 155、test:b1 107 / 2 skipped。fail はすべて 0。
- `git diff --check` は問題なし。
- pin した二つの試験は変更なし（`7183ddaf…`、`0bb18d1a…`）。
- commit した blob の SHA-256 は `fe7702…` で、`.gitattributes` の `eol=lf` でも変わらない。

**mutation**（どれも試験が失敗した）:
- workload の回数の変更。
- `node:net` の import の追加。
- 判定の timeout の規則と stderr の規則を外す。
- budget の memory の検査を外す。
- byte の照合を外す。

## 3. digest と識別の確認

- 識別は、file の byte の SHA-256（`fe7702…`）と contract の id / version / path の組で決まる。
- Human が署名する RUNTIME_VALIDATION_1VM の `workloadDigest` には `sha256:fe7702…` を入れる。
- 期待する出力の値は、workload を実行せず、試験の独立した計算で確かめた。

## 4. Human Gate と既知の制限

**HG-WP3-1（readiness への束縛と pin した試験の衝突）**
- readiness（`verifyWorkloadIdentity`）は `RUNTIME_VALIDATION_WORKLOAD_FILE`（`runtime-validation/workload.mjs`）を読む。
- Policy で pin した `stage2b-entry-admission.test.ts` の 133 行は、その file がないこと（`workload_absent_or_linked`）を前提にしている。
- その path に workload を置くか、readiness が workload を読むように変えると、pin した試験が失敗する。
- そのため、この WP では workload を `runtime-validation-workload/workload-v1.mjs` に置き、readiness は変えていない。今の readiness の
  `workload_identity` は NOT_VERIFIED のまま（fail closed）。
- 束縛には、pin した試験の一行の変更と、`check.test.mjs` の pin の更新（Policy の tooling の変更で、Human の承認が要る）が必要になる。
- 束縛のときには、readiness に「file の digest が contract の値と、署名された値の両方に一致すること」を加える予定。

**HG-WP3-2（network の拒否の検証の仕方）**
- workload は packet を一つも送らず、見える interface が loopback だけであることだけを確かめる（「外部の network を使わない」に従った）。
- 拒否の「効果」（`network_denial_effective`）は、Agent の netns の検査と drop の counter（WP4 / WP7）で示す。
- TEST-NET（192.0.2.0/24）への能動的な接続の試み（拒否の probe）を入れるかどうかは、Human が判断する。入れる場合は workload の digest が変わる。

**その他の制限:**
- memory の余裕（256 MiB）と thread の数（32）は、設計の上限で、実測していない。効果は run で確かめる（WP7）。
- disk の段階は、unit の `/tmp` が tmpfs であることを前提にする（WP4 の Agent が用意する）。容量が足りなければ ERROR（exit 2）になる。
- Node.js の組み込みの module（crypto、fs、os）は、guest の pinned runtime の挙動に依る。runtime は authorization の
  `STAGE_2B_RUNTIME_IDENTITY` で束縛する。

## 5. WP2 の follow-up の登録（WP2 は変えていない。WP6 で有効にする前に解決し、review を受ける）

| 優先度 | 問題 | 現状 | 解決の方向（案） |
|---|---|---|---|
| P1 | `APPROVED` の config writer の authority が、静的な呼び出し元の制限（boundary の試験）だけに頼っている | `recordApprovedConfigWriter` は export されていて、呼び出しの位置を試験で固定しているだけ | `APPROVED` の記録を factory の module の中に閉じ込める（module 内の WeakSet と、factory だけが持つ証明）。または、本番の admission と run の id に束縛して、一度だけ発行する |
| P1 | reconcile が、必要な recovery の証拠を残さず、検証できない所有の記録を消すおそれ | factory の open で reconcile が自分の残り（tmp、intent）を消すことがある | 本番の mode では削除しない（隔離する、または recovery が要るとして止める）。消す前に、証拠（record と identity）を private root の raw に残す |
| P2 | runtime-validation の結果を受け入れる前に、実際の VM の構成を確かめていない | read-back から Lima が読むまでの間の置き換えは、事後に検出するだけ | WP6 / WP7 で、作った VM の構成（`limactl list` の config）を `checkInstanceConfig` で照合し、一致しなければ acceptance を拒否する |

## 6. Human Review の要点

- **review の対象:** commit `714bc1d`（workload 1 file、src 2 file、試験 1 file）。
- **受け入れ基準:**
  - 試験は静的で非実行。
  - 内容と digest、入出力の contract、network と依存がないこと、limit と timeout、変更の拒否、意図しない実行がないことを確かめた。
  - Policy と pin した試験は変えていない。
- **決めてほしいこと:**
  - HG-WP3-1（readiness への束縛のために、pin した試験を更新するかどうか）。
  - HG-WP3-2（能動的な network の probe を入れるかどうか）。
  - workload の内容（段階、量、path）の承認。
- **前回からの未決:** HG-WP0-1〜3、WP2 の follow-up（P1 ×2、P2）。
- **次の候補:** WP4（guest Agent の制御）。ここで止めている。
