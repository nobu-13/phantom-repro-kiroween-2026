# Stage 2B WP2: 本番の VM 構成 writer（実装済み・非実行）

- 基準の commit: `3b74de6`。決定: HD-0001（例外 `production_vm_config_write`、`runner_controller_integration`）。
- Policy `24366323…` は変更なし。
- code の commit: `4fdd66255fdf54a51d5c2248e14f08b9fd94a839`。
- WP3 以降は実装していない。VM・Lima・network・Candidate・参照の program は実行していない。本番の入口は REFUSED のまま。

## 1. 変更

| file | 変更 |
|---|---|
| `src/runtime-validation-config-writer.ts`（新規） | 審査を受ける唯一の factory。既存の `PrivateVmConfigWriter` と発行済みの `InstanceConfigBinding` を使う（詳細は下） |
| `src/vm-config-writer.ts` | `runtimeValidationConfigs` の mode を追加（下）。`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED=false` と test の directory の mode は変えていない |
| `src/config-writer-authority.ts` | `recordApprovedConfigWriter` を追加。`TEST_DOUBLE` と `APPROVED` は排他（逆の登録は例外） |
| `src/testing/config-writer-for-tests.ts`（新規） | core の writer を `TEST_DOUBLE` として登録する |
| `test/boundary.test.ts` | 下を参照 |

**`src/runtime-validation-config-writer.ts`:**
- `openRuntimeValidationConfigWriter`（本番）が開く前に確かめること:
  - binding が発行済みで、その `configDir` が正確に `<private data root>/configs` であること。
  - root と Lima home の path が安全であること。
  - 実際の `checkPrivateRuntimeRoot` が空であること。
  - reconcile が clean であること。
- 本番の factory は、以上がすべて通った後に、ただ一度だけ `APPROVED` を記録する。
- `openRuntimeValidationConfigWriterCore`（試験用）は、root の検査を差し替えられ、fault を注入できる。返す writer に authority はない。
- wrapper（`RuntimeValidationConfigWriter`、外から構築できない）の `write` が検査すること:
  - 名前は `<configs>/<prc-16 hex>.yaml` だけ。
  - 本文は `renderInstanceConfig(binding.imagePath)` と完全に一致し、digest は binding の値。
  - 隔離の行がある。network、port forward、host の mount、追加の disk の行がない。
  - 書いた後、内側の writer の `publishedDigest` で読み返す。

**`src/vm-config-writer.ts` の `runtimeValidationConfigs` mode:**
- directory の名前は `configs` で、親は所有者だけの 0700 の通常の directory。
- この mode を使えるのは factory だけ（boundary の試験で確かめる）。

**`test/boundary.test.ts`:**
- 隔離された `vm-config-writer.ts` を import できるのは、factory 一つだけ。
- `recordApprovedConfigWriter` を呼べるのは factory だけで、本番の関数の中で実際の root の検査の後に一度だけ。
- src のどこも factory をまだ import しない（入口は WP6）。package の entry からも届かない。
- B2 の factory（`trusted-capabilities.ts`）は、どちらの writer も参照しない。

B2 の共有の gate（`REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`TRUSTED_WALL_CLOCK_AVAILABLE`）は変えていない。

## 2. 試験

新しい `test/stage2b-config-writer.test.ts`（9 件。OS の一時 directory の test root だけを使い、`WRITING_TESTS` に登録した）:

| 要求 | 試験 |
|---|---|
| 隔離した一時の private root への publish | 書いた本文は束縛した文字列そのもの。file は 0600、`publishedDigest` は binding の値、残りの file はない。async backend の run（fake の transport）で、create の引数は published の file だけ |
| 不正な path と他所の path | 他の directory、`..`、下の directory、名前の形の違い、相対 path、root の直下、`//` は FAILED で、何も作られない。factory は copy の binding、他の root の binding、相対の root、root の検査の失敗と例外、configs の欠落、0755 の configs、0755 の root を拒否する |
| symlink と path の置き換え | configs が symlink なら拒否。名前に置いた symlink はたどらない（先の file は変わらない）。開いた後に directory を置き換えると、すべての write が FAILED で recovery が要る |
| 既存の file の上書き | 同じ名前の二回目は FAILED。他人の file は FAILED で中身はそのまま。説明のつかない entry がある directory は、新しい run に開かない（`config_dir_recovery_required`） |
| 構成の digest の不一致 | network、port forward、mount、plain、末尾の改行、他の image、空文字列は FAILED で、file はできない |
| read-back の不一致 | publish の後の変更では `publishedDigest` が undefined。publish の途中の変更（fault）では write が FAILED で、recovery が要る |
| TEST_DOUBLE authority の拒否 | test の writer は `TEST_DOUBLE` で、readiness では `backend is not the real transport`。`recordApprovedConfigWriter(test writer)` は例外 |
| 許可のない APPROVED の構築 | 本番の factory は一時 directory の root を `private_root_shared_or_temporary` で拒否する（何も開かず書かない）。core の writer は authority なし。wrapper は factory の外で構築できない。汎用の writer は test でも RV でもない directory を拒否する |
| publish の途中の失敗 | `owned_write` で失敗すると、published の file は残す（消さない）。`publishedDigest` は undefined、recovery が要り、同じ名前は再び書けない |
| VM と実際の Lima を使わない | backend の transport は in-memory の fake だけで、factory は transport、gate、process の module を import しない |

`stage2b-identity-binding.test.ts` の P1 の静的な試験は、「`APPROVED` を加えるのは authority の module だけで、呼べるのは factory だけ」に
変えた。pin した二つの試験は変更なし（`7183ddaf…`、`0bb18d1a…`）。

**結果:**
- typecheck exit 0。
- `npm test`: node:test 936 pass（926 + 新しい 9 + boundary 1）、Vitest 371、generator 55。
- check 95、check.test 136、ci 136、b2-entry 155、test:b1 107 / 2 skipped。fail はすべて 0。
- 一時 directory の残りはない。

**mutation**（一時的に変えて試験し、元に戻した）:

| 変更 | 結果 |
|---|---|
| authority の排他を外す | 試験が失敗 |
| 本文の検査を外す | 試験が失敗 |
| read-back を外す | 試験が失敗 |
| 親 directory の検査を外す | 試験が失敗 |
| recovery が要る directory の拒否を外す | 試験が失敗 |
| binding の directory の照合を外す | 試験が失敗 |
| 本番の root の検査を外す | 試験が失敗（2 件） |
| wrapper の名前の接頭辞の検査を外す | 試験は通った。後ろの「`inner.directory` + 名前」との一致と、内側の writer の dirname の検査が同じことを確かめるので、二重の防御の一つ |

## 3. authority と path の安全の分析

**authority:**
- `APPROVED` は、本番の factory が実際の `checkPrivateRuntimeRoot` の後にだけ付ける。
- 試験の writer（`TEST_DOUBLE`）とは排他で、どちらからも、もう一方へは移れない。
- readiness（`network_isolation_configured`）と本番の admission（`config_writer_not_approved`）は `APPROVED` を要求する。
- VM を作る backend は、authority のない writer を `config_writer_not_authorized` で拒否する。
- 本番の factory は、src のどこからもまだ呼ばれない。

**TOCTOU（防ぐもの、検出するが防げないもの）:**

| 区間 | 防ぐ | 検出する（防げない） |
|---|---|---|
| directory の検査 → file の作成 | write のたびに directory を検査し直す（`checkDirectory`：通常の directory、realpath が同じ、所有者、0700、repository の外、RV の親が 0700）。open の時の dev / ino と同じであること | path の部品の検査と `openSync` の間に、同じ user の権限で親の directory を差し替えること（Node の fs は path を使い、`openat` ではない）。その後の dev / ino の照合と reconcile が `DIRECTORY_REPLACED` として検出する |
| file の作成 | tmp は `O_CREAT\|O_EXCL\|O_NOFOLLOW` で 0600。名前は hard link で公開し、名前が既にあれば失敗する（上書きしない）。公開した名前の inode が、保持している descriptor の inode と同じことを確かめる | — |
| file の作成 → read-back | read-back は、保持している descriptor の identity と、名前の identity の一致（`LIVE_FD_IDENTITY_VERIFIED`）と、本文の SHA-256 で行う。違えば WRITTEN にならない | — |
| read-back → Lima が読む（WP6 の create） | `createTrialVm` は、create の直前に `publishedDigest` を読み返す | 最後の read-back と、`limactl` が path で file を開くまでの間に、同じ user が file を置き換えること。後で reconcile / `removeOwned` が `REPLACED` として検出する（消さない）。Lima が読んだ中身は、guest の構成の検査（`checkInstanceConfig`、VM の `list`）で確かめる必要がある（WP6） |

前提: private root は所有者だけの 0700 で、repository、一時 directory、cloud の外にある（`checkPrivateRuntimeRoot`）。同じ user の権限を持つ
process（悪意のある software）は、この境界の外の脅威で、防げない。

## 4. 残る制限

1. **path を使う fs:** Node の fs は `openat` / `O_DIRECTORY` の連鎖を使わない。そのため、親の差し替えは防げず、事後に検出するだけ。
2. **Lima が読むまでの間:** read-back の後、Lima が file を読むまでの間の置き換えは防げない。入口（WP6）で、VM の実際の構成を検査する必要がある。
3. **configs の作成:** factory は `configs` を作らない。private root と `configs` を作るのは、人間の前提か WP6。
4. **本番の factory の成功:** 成功する経路（`APPROVED`）は、実際の private root がないと試験できない。この scope では、静的な試験（呼び出しの位置）と
   拒否の試験だけ。
5. **reconcile での削除:** 本番の factory の open は reconcile を行い、自分の残り（tmp、intent）を消すことがある。factory が呼ばれるのは
   WP6 の入口からだけになる予定。

## 5. Human Review の要点

- **review の対象:** commit `4fdd662`（src 5 file、試験 3 file）。
- **受け入れ基準:**
  - 既存の試験と WP2 の試験が通る。
  - Policy と pin した試験は変えていない。本番の入口は REFUSED のまま。
  - 何も実行していない。Studio は変えていない。
  - 以上をすべて満たした。
- **確認してほしい点:**
  - boundary の規則の変更（隔離された module の import を一つ許す、`APPROVED` の記録の位置）。Verifier / 契約の変更にあたる。
  - TOCTOU の残り（親の差し替え、Lima が読むまでの間）を WP6 の構成の検査で受けるという方針。
- **前回からの未決:** HG-WP0-1〜3。
- **次の候補:** WP3（合成の workload）。ここで止めている。
