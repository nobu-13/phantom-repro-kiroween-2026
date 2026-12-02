# Stage 2B WP0: async backend の safety binding（実装済み・非実行）

基準: 有効化の commit `7a1792e`（HD-0001）、Policy SHA-256 `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（変更なし）。
code の commit: `d3eec6b4492109377983bb50c2811080e8297a05`。WP1 以降は実装していない。VM・Lima・network は実行していない。
本番の入口は REFUSED のまま。

## 1. 変更

**`lima-backend.ts`: sync と async で共有する一つの view**
- `LimaBackend` と `AsyncLimaBackend` の constructor が、自分自身を module 内の `WeakMap`（`BACKEND_VIEWS`）に登録する。登録する値は
  logic、transport、driver（`SYNC` / `ASYNC`）。
- 読み取りの関数を追加した。
  - `limaBackendProvenance`、`limaBackendLastPreflight`、`limaBackendDriver`、`recheckLimaBackendCli`。
  - 登録のない object（look-alike や prototype だけの object）には view がない（`undefined`、`no_lima_backend`）。
- `realTransport` の判定を、transport の class から、記録された transport authority に変えた（`realTransport = authority === 'REAL_GATED'`）。
  provenance には `transportAuthority` も入る。
- `LimaBackend.preflightProvenance` / `recheckLimaCli` は共有の関数に委ねる。`AsyncLimaBackend` にも同じものを加えた。
- 束縛の検査（`instanceConfigBindingRules`、preflight の束縛の規則、`createTrialVm` での digest の照合、書き込み、read-back）は
  もともと共通の `LimaBackendLogic` にあり、複製していない。

**`runtime-validation-readiness.ts`**
- `realPreflight`、`verifyLimaBinary`、`verifyGuestImage`、`verifyVmLimit`、`verifyPrivateRoot`（Lima home）、`verifyNetworkIsolationConfig`、
  `collectPreflightEvidence` の `vmConfigDigest` は、すべて共有の view を通す。
- `instanceof LimaBackend` は使わない。
- `network_isolation_configured` は、`REAL_GATED` の transport を要求するようにした（`APPROVED` の writer の確認より前に検査する）。

**`runtime-validation-entry.ts`**
- `checkVmCreationBinding` は共有の view を通す。
- 本番の admission には `backend_not_real_transport` の規則を加えた（`config_writer_not_approved` と同じ形）。
- `executeRuntimeValidation` は変えていない（REFUSED）。

## 2. 試験

新しい `test/stage2b-async-binding.test.ts`（6 件、file を書かない、memory ledger）:

| 試験 | 内容 |
|---|---|
| 共有の view | async の provenance は共有の関数の結果と同じで、freeze されている。look-alike（`{}`、偽の provenance を持つ object、`Object.create(AsyncLimaBackend.prototype)`）には view がない |
| 正しい合成の async binding | async の run で、create が読む file は束縛の digest どおりに published された file だけで、別の path はない |
| 束縛の欠落と改変、未承認の writer、構成の不一致 | 未登録の writer、`undefined`、copy、digest を変えた copy、別の image / directory の束縛は、preflight の BLOCKED で止まり create は 0 回。書き込み後の改ざんと read-back のない writer は `config_written_not_bound` で止まり create は 0 回 |
| TEST_DOUBLE の拒否 | `TEST_DOUBLE`、real の class を test の adapter に載せたもの（`REAL_WITH_TEST_ADAPTER`）、read-only の host checks を使うもの、同期の fake の、どれも `realTransport=false`。lima_binary / vm_limit / guest_image / network は NOT_VERIFIED。collect は NO-GO で、digest を運ばない |
| admission と作成の束縛 | async backend で admission の digest と照合する（一致すれば空。不一致、束縛なし、未登録、非 backend、偽の admission はそれぞれの規則で拒否）。本番だけの規則を静的に確かめる。`executeRuntimeValidation` は REFUSED |
| 独自の class 検査がないこと | readiness と entry に `instanceof (Async)LimaBackend`、`.preflightProvenance`、`instanceof (Async)RealLimaTransport` がない。`APPROVED` の writer の分岐は、real transport の検査より後にある |

`stage2b-identity-binding.test.ts` は、network の verifier の拒否の理由の順序の変更に合わせて一行だけ変えた。pin した二つの試験は変えていない
（`7183ddaf…`、`0bb18d1a…`）。

**結果:**
- `npm run typecheck` exit 0。
- `npm test`: node:test 919 pass（913 + 6）、Vitest 371、generator 55。fail はすべて 0。
- `check.mjs` 95 OK、check.test 136、ci 136、b2-entry 155、`npm run test:b1` 107 pass / 2 skipped。
- `git diff --check` は問題なし。
- `prep-policy.json` は `24366323…` のまま。

**mutation**（一時的に変えて試験し、元に戻した）。どれも試験が失敗した。

| 変更 | 失敗した試験の数 |
|---|---|
| `REAL_WITH_TEST_ADAPTER` も real とみなす | 1 |
| async の view の登録を外す | 5 |
| network の real transport の検査を外す | 3 |
| `realPreflight` の検査を外す | 1 |
| admission の digest の照合を外す | 2 |
| read-back を外す | 3 |
| writer の認可を外す | 3 |
| 本番の real transport の規則を外す | 1（静的） |

## 3. 安全の境界の分析

**WP0 で直した既存の欠陥:**
- 前の `realTransport` は `instanceof RealLimaTransport` だった。これは real の class を test の adapter に載せたもの（`REAL_WITH_TEST_ADAPTER`）も
  real とみなしていた。
- readiness の `realPreflight` はこれを本番の host と扱いうるので、TEST_DOUBLE を本番と取り違える経路になっていた。
- 今は記録された authority（`REAL_GATED` だけ）で決め、同期と非同期で同じ規則になる。
- 本番への実害はなかった。grant、鍵、artifact がないので、readiness は GO にならない。

**sync と async の違い（安全に関係するもの）:**

| 点 | sync（`LimaBackend`） | async（`AsyncLimaBackend`） | 影響 |
|---|---|---|---|
| 実 transport | `RealLimaTransport.fromExecutionDecision` は廃止（`sync_transport_retired`）。`REAL_GATED` にならない | `AsyncRealLimaTransport.fromExecutionDecision` が唯一の `REAL_GATED`（`REAL_EXECUTION_ENABLED`、AUTHORIZED の decision、承認済み adapter が必要。今はどれもない） | 本番の evidence を出せるのは async だけ。sync は常に NOT_VERIFIED |
| preflight の完了 | 同期で返る | Promise。`lastPreflight` は await の後に入る | collect を preflight の await より前に呼ぶと `RUN preflight not passed`（fail closed）。入口（WP6）は await の後に集める必要がある |
| 取り消し | なし | version / list / create / start は取り消せる。delete と削除の確認の listing は取り消せない | cleanup は最後まで走る。取り消しで create が途中なら、ledger の intent と recovery が扱う（既存の B2 の規則） |
| 未確認の process | `classifications` の理由で数える | `unconfirmedProcesses` | どちらも run を cleaned にしない。WP0 では変更なし |
| guest Agent | 同期 | 同期（B2-P2 の作業） | WP4 で扱う |
| 束縛の検査 | 共通の logic | 共通の logic | 違いなし |

**変わらないもの:**
- 発行された束縛、image と directory の同一性、構成の digest、認可された writer、published の read-back、admission と作成の束縛。
- `TEST_DOUBLE` の writer は `APPROVED` にならない。
- `APPROVED_CONFIG_WRITERS` と `APPROVED_PROCESS_ADAPTERS` は空のまま。
- B1 / B2 の試験と gate（`REAL_EXECUTION_ENABLED=false`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED=false`）は変更なし。

## 4. 残る制限

1. `REAL_GATED` の backend と `APPROVED` の writer は、この scope では作れない。そのため、本番だけの分岐（network の `APPROVED` の確認、
   `backend_not_real_transport`、`config_writer_not_approved`）は静的にしか試験できない。WP2 と WP6 で test 用の authority を使い、
   振る舞いを試験する必要がある。
2. `lastPreflight` には時刻の束縛がない。preflight の後、admission や作成までの間に host の状態が変わることは検出しない
   （`createTrialVm` は preflight の PASS と束縛を再び確かめるが、CLI と image の再検査はしない）。WP6 で、admission の直前に preflight を
   やり直す順序にする必要がある。
3. read-back の後、`limactl` が読むまでの間の置き換えは防げない（同じ user の権限。owned record が後で `REPLACED` として検出する）。

## 5. Policy の例外と実行の要件の照合（Policy は変えていない。Human Gate の問題として報告）

`lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution`、`guest_execution` の例外は、四つとも同じ文言で、
`exceptionAllowed` は `human_terminal_runtime_validation_one_vm`、paths は `packages/runner-controller/**`。

**HG-WP0-1（矛盾）: readiness の GO の前に Lima を呼ぶ必要がある**
- 文言は、Lima の呼び出しを「only after evaluateReadiness returned GO」に限る。
- 一方で readiness の `lima_binary` と `vm_limit` は、実 transport の RUN preflight の PASS を要求する。preflight は `limactl --version` と
  `limactl list` を呼ぶ。
- したがって、GO の前の読み取りの呼び出しが要る。今の文言のままでは、Policy に従った GO は成り立たない。
- 選択肢（Human が決める）:
  - (a) 読み取りだけの preflight の command（version と list）を、GO の前に許すと明記する Policy の変更。
  - (b) readiness の Lima の item を host 側の静的な検査（file の検査と archive の SHA-256）だけにし、version と list を GO の後、
    create の直前に移す設計の変更。

**HG-WP0-2（曖昧）: guest への runtime と Agent の配置は「tool installation」か**
- `guest_image_or_tool_installation` は例外なしの Denied。
- 一方で例外の文言は、archive から取った Node.js runtime（guest でも SHA-256 を検査）と、digest で束縛した Agent を使う前提にしている。
  これらは `provision-runtime.sh` と `install` で `/opt/phantom/node` と `/opt/phantom/agent` に置く。
- Human が解釈を決める必要がある。案は「runtime と Agent の配置は例外の範囲で、apt などで道具を入れることは禁止」。

**HG-WP0-3（曖昧）: 本番の OS process primitive の公開**
- `real_os_primitive_release` は例外なしの Denied。
- 本番の入口は、隔離された `os-process-binding.ts` の primitive を、承認済みの adapter として使う必要がある
  （`approved_os_adapter_registration` と `os_process_binding_execution` には例外がある）。
- 「release」に、RV の入口の中で使うことが含まれるかどうかを Human が決める必要がある。

**HG-WP0-4（設計の制約、矛盾ではない）: 共有の gate 定数**
- `REAL_EXECUTION_ENABLED` と `LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED` は B2 Smoke と共有されている。
- これを true にすると、B2 の経路の拒否は B2 の鍵（空）だけに頼ることになる。
- そのため WP6 は、共有の定数を変えず、RV 専用の authority で `REAL_GATED` の transport を作る設計にする
  （例外の文言「B2_SMOKE_1VM stay refused」に合う）。

## 6. Human Review の要点

- **review の対象:** commit `d3eec6b`（src 3 file、試験 2 file）。
- **WP0 の受け入れ基準:**
  - 既存の試験は通る。新しい試験は通る。B1 / B2 の退行はない。
  - Policy は変えていない。実行していない。本番の実行は無効のまま。
  - 以上をすべて満たした。
- **決めてほしいこと:** HG-WP0-1（矛盾）、HG-WP0-2、HG-WP0-3（曖昧）。いずれも WP6 の前に必要。
- **次の候補:** WP1a（host-clock の bind）。ここで止めている。
