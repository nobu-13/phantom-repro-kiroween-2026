# Stage 2B WP7: 実行後の acceptance（検証の logic だけ・非実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `2adf77a`（WP4-P1） |
| 決定 | HD-0001 |
| Policy | `24366323…`（変更なし） |
| code の commit | `e155e826eb98acda91559866f9b7911924debd47` |

- WP6 は実装していない。本番の execution record を発行する code はない。本番の入口は REFUSED。
- `AGENT_EXECUTION_ENABLED` は false のまま。B2 の gate、pin した試験、鍵は変えていない。
- 何も実行していない。

## 1. 実装

**`src/runtime-validation-acceptance.ts`（新規、検証だけ）**

record の発行:
- execution record は、発行された object だけを受ける（WeakSet）。発行時にデータを copy して freeze する。grant、admission、guest は参照のまま
  保持し、発行済みかどうかで判定する。
- PRODUCTION の record：この scope に発行する code はない。将来の WP6 の本番の入口が、別の review を受けて発行する。
- TEST の record：`issueTestExecutionRecordForTests` だけが発行する。呼べるのは `src/testing/` だけ（試験で固定）。

`evaluateRuntimeValidationAcceptance` の判定の順序:
1. **record の確認:** 発行されたものでなければ `execution_record_absent`。TEST の record は、TEST を許す経路の外では
   `execution_record_not_production`。
2. **束縛（一つでも失敗すれば全 item が NOT_RUN）:**
   - grant が発行済みで claim 済みであること。
   - admission が発行済みであること（本番の判定では本番の admission）。
   - run id が grant・admission・trial で一致し、nonce も一致すること。
   - audited commit と eim-v2 が署名値と一致すること。repository が与えられれば、eim-v2 を計算し直す（stale の検出）。本番の判定では
     この計算が必須。
   - runtime の identity が一致すること。
   - 署名された workload の digest が、レビューした workload v1 であること。
   - Agent の request をここで作り直し、その digest が一致すること。
   - VM の構成の digest が admission の値と一致すること。
   - VM の名前の形と、ledger と list の名前が一致すること。
3. **guest の観測:**
   - 生の応答の text を、この request に対してここで parse し直し、評価し直す（WP4 / WP4-P1）。
   - guest の status と rules は結果に使わない（WP4-P2）。
   - 本番の判定では、本番の guest の authority がない（HG-WP4-2）。
4. **実行が起きたこと:** 起動されていなければ、全 item が NOT_RUN（`trial_not_started`）。
5. **`POST_EXECUTION_ITEMS` の 5 つの item の判定**（名前と定義は変えていない。§2 の行列）。
6. **決定:** ACCEPTED は、規則の違反がなく、5 item がすべて VERIFIED のときだけ。`productionAcceptance` が true になるのは、
   PRODUCTION の record で ACCEPTED のときだけで、この scope では起こらない。

**`src/runtime-validation-entry.ts`**
- `acceptRuntimeValidation(record, _post, { repositoryRoot })` は、上の判定を TEST の record を許さない形で呼ぶ。
- 以前の空の `EXECUTION_RECORDS` は外した。pin した試験の期待は保っている（`execution_record_absent`、5 item が NOT_RUN、
  `EXECUTION_RECORDS.add(` がないこと）。

**`src/testing/acceptance-for-tests.ts`（新規）**
- 隔離した試験用の検証の経路で、TEST の record を発行し、TEST を許して判定する。
- 結果は ACCEPTED になりえるが、`origin: 'TEST'`、`productionAcceptance: false`。

## 2. acceptance と evidence の依存の行列

| item（`POST_EXECUTION_ITEMS`） | 要る evidence | 独立した検査の源 | NOT_VERIFIED の例 |
|---|---|---|---|
| 前提（全 item） | grant、admission、run id、nonce、commit、eim-v2、runtime、workload、request、VM 構成の digest、VM の identity | grant の束縛値、admission、eim-v2 の再計算、request の再生成、contract | 一つでも違えば全 item が NOT_RUN |
| `resource_enforcement_effective` | run の前と後の全制御の read-back、測った memory の最大値 / pids の最大値 / cpu / oom_kill / pids の max | 観測から Controller が計算し直した状態。測った値は guest の measured の欄からだけ取る（設定値で代わりにしない） | 制御が欠けた・違う、測った値が null、上限を超えた、oom、pids の上限、cpu 0 |
| `network_denial_effective` | run の後の netns.links / lo / routes / nft.ruleset / egress の read-back、測った egress の counter | 同上 | lo 以外の link、route、table が違う、counter が 0 でないか null |
| `vm_lifecycle_and_cleanup` | VM がちょうど 1 台作られたこと、観測した VM の構成、削除の確認、残った VM / unit / process、unit の削除、ledger が cleaned で閉じたこと、registry の run が閉じたこと | `checkInstanceConfig`（観測した構成）、record の cleanup の欄、guest の `unitRemoved` | 削除が未確認、2 台、mount のある構成、残り、ledger や registry が閉じていない |
| `evidence_complete` | 切り詰めがないこと、前と後の制御の report がそろうこと、measured の欄 | 応答の parse（数と byte の一致）、評価 | stdout / stderr の切り詰め、出力の上限、欠けた欄 |
| `runtime_acceptance` | WP3 の outcome が SUCCESS（生の stdout から計算し直す）、runtime と workload の検証、他の 4 item が VERIFIED | `classifyWorkloadOutcome` | TIMEOUT、CANCELLED、FAILURE、INVALID、未検証、他の item が未検証 |

## 3. 試験（合成・非実行）

新しい `test/stage2b-acceptance.test.ts`（9 件。test の鍵、in-memory の消費の記録、core の admission、登録した test の guest、pure の
protocol で作った応答を使う。file は書かない）:

| 要件 | 試験 |
|---|---|
| execution record がない | undefined / null / {} は `execution_record_absent` で、全 item が NOT_RUN |
| 偽の execution record | copy、`origin: 'PRODUCTION'` を付けた copy、`Object.create`、JSON の往復はどの経路でも拒否 |
| TEST の record を本番として出す | 本番の判定は `execution_record_not_production`。本番の record を発行する code がないこと（静的） |
| run / digest / VM の identity の不一致 | 別の grant の admission、claim していない grant、発行されていない grant / admission、他の run の trial、commit、eim-v2、runtime（image、node）、request の digest、VM の構成の digest、list / ledger の名前、名前の形、別の workload の digest で署名した grant、stale の repository |
| guest の応答の改ざん | framing、他の trial、矛盾する status、重複した entry、数の合わない stream、負の measured、1 byte 変えた stdout（INVALID）、登録されていない guest |
| 資源の観測の欠落・矛盾 | 後の pids.max の欠落、前の memory.max の違い |
| timeout / 取り消し / workload の失敗 | TIMEOUT、CANCELLED、FAILURE、runtime や workload が未検証 |
| 測った evidence の欠落 | memory / pids / cpu / oom / pids の max が null、上限の超過、oom、pids の上限、cpu 0、egress が null か 4 |
| cleanup の不完全 | 削除が未確認、作られていない / 2 台、mount のある構成、構成が観測されていない、ledger や registry が閉じていない、unit が消えていない |
| 残った VM と unit | 残った VM、unit、process |
| 切り詰めた evidence | 70000 byte の出力 |
| 実行後の検証がない | 起動されていない trial は全 item が NOT_RUN（`no executed trial`） |
| 任意の入力 | 数、文字列、配列、ACCEPTED を名乗る object、入口の結果、preflight の evidence はどの経路でも ACCEPTED にならない |
| 正の経路 | 試験用の経路でだけ ACCEPTED（`origin: 'TEST'`、`productionAcceptance: false`）。同じ record は本番の判定では拒否。record は freeze されている |

**結果:**
- typecheck exit 0。
- `npm test`: node:test 965 pass（956 + 9）、Vitest 371、generator 55。
- check 95、check.test 136、ci 136、b2-entry 155、test:b1 107 / 2 skipped。fail はすべて 0。
- pin した試験は変更なしで通った（`7183ddaf…`、`0bb18d1a…`）。

**mutation 11 件**（どれも試験が失敗した）:
- TEST の record を本番として受ける、claim の検査を外す、stale の検査を外す、VM の digest の照合を外す。
- egress の検査、残った VM の検査、測った値の欠落の検査、guest の authority の検査を外す。
- outcome の検査を外す、起動の検査を外す、観測した構成の検査を外す。

## 4. fail closed の分析

- **偽造できない:**
  - production の record は WeakSet の発行だけで、発行する code がない。
  - TEST の record は TEST を許す経路だけで判定され、本番の判定では拒否される。
  - copy、JSON、prototype の継承は発行されたものではない。
- **束縛:**
  - 一つでも合わなければ、全 item が NOT_RUN（`VERIFIED` になる item は一つもない）。
  - stale は eim-v2 の再計算で検出する（本番では必須）。
- **guest:**
  - 生の text をここで parse し直し、状態を計算し直す。guest の status、verified、rules は結果に入らない。
  - 偽の status は矛盾として parse の段階で拒否する。
- **設定値と測った値:** 測った値は guest の measured の欄からだけ取り、欠けていれば NOT_VERIFIED。設定値（`RV_GUEST_TRIAL_LIMITS`）は
  比べる上限としてだけ使う。
- **NOT_RUN と NOT_VERIFIED:** 実行の evidence がなければ NOT_RUN。実行はあったが検査が通らなければ NOT_VERIFIED。どちらも ACCEPTED にならない。
- **既存の要件:** `POST_EXECUTION_ITEMS` の名前、定義、順序は変えていない。entry の拒否の挙動は保った。

## 5. 残る制限と Human Gate

| id | 内容 |
|---|---|
| HG-WP7-1 | 本番の execution record の発行（WP6）。発行する code は、本番の入口の中で一度だけ、実際の run の後にだけ呼ばれる必要がある。静的な呼び出し元の制限に頼らない設計（WP2 の P1 と同じ問題）を、WP6 の review で決める |
| HG-WP7-2 | record の欄（観測した VM の構成、残った VM / unit / process、ledger と registry が閉じたこと、作った台数）の独立性。WP7 は一貫性を検査するだけで、値は WP6 が Lima の list、ledger の replay、registry の audit から集める必要がある |
| HG-WP7-3 | 受け入れ基準の値。memory と pids の最大値は上限以下、oom 0、pids の max 0、cpu > 0、egress 0。この値でよいかを Human が決める |
| HG-WP7-4 | 時間の新しさ。acceptance は clock を読まない。stale の検出は、eim-v2 の再計算と run の束縛だけ |
| WP2 の P2 | 実際の VM の構成の検査は、acceptance の要件になった（`vm_observed_config_not_isolated`）。ただし観測した構成を Lima から集めるのは WP6 |
| HG-WP4-2 | 本番の guest の authority がない。本番の acceptance は、そのためにも成り立たない |
| WP4-P2 | guest の rules は独立した evidence ではない。WP7 は使っていない（保持） |
| 他の未決 | HG-WP0-1〜3、WP2 の authority / reconcile / TOCTOU、HG-WP3-1 / HG-WP3-2、HG-WP4-1〜4 |

**正の経路の制限:**
- ACCEPTED を示せるのは、TEST の record と test の guest だけ。
- 本番の ACCEPTED の経路は、本番の record と本番の guest の authority がないので、この scope では試験できない。
- 本番の検査を弱めずに報告する。

## 6. Human Review の要点

- **review の対象:** commit `e155e82`（src 3 file、試験 1 file）。
- **受け入れ基準:**
  - 合成の非実行の試験で、12 の要求の項目と、任意の入力の拒否を確かめた。
  - 本番の execution の authority を作るものはない。
  - Policy、pin、gate、Agent の gate、鍵は変えていない。
- **決めてほしいこと:** HG-WP7-1〜4。
- **次:** WP5（sanitized evidence）か WP6（入口。多数の Human Gate がある）。ここで止めている。
