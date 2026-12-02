# B2-P2D 実 Filesystem 試験計画（HD-0036-B2-P2-OVERNIGHT-CODE-ONLY、準備のみ・未実行）

- 状態：**NOT_RUN**。`REAL_FS_TEST_AUTHORIZED=false`（`packages/runner-controller/test/real-fs/real-fs-trial-plan.ts`）。実行には別の Human Decision が必要。この文書は実行を要求しない。
- 二重の施錠：`runRealFsTrial` は定数で最初に REFUSED。仮に通過しても、使う本番 Port は binding 側の `REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED=false` で REFUSED。CLI 引数・環境変数・呼び出し側の値を読む箇所はない（`boundary.test.ts` で静的に固定）。
- 計画ファイルは `.test.ts` ではなく、npm script・CI から実行されない。import するのは Fake 検証の `wp-d-real-fs-trial-plan.test.ts` だけ。

## 1. ケース（19 件）

各ケースは「Fake で示せる契約」と「実 OS でしか示せない性質」を分ける。Fake の結果は Fake の答えで、実 OS の結果ではない。

| ID | ケース | 期待（Fail-closed） | Fake で示せること | 実 OS の性質 | 実 OS での注入 |
|---|---|---|---|---|---|
| RF01 | describe と open の間の Root 置換 | FAILED_ROOT_OPEN_IDENTITY | identity 照合、handle 1 回 close | APFS での競合窓 | 第 2 プロセス（時刻制御不可） |
| RF02 | open 時の Root の symlink 化 | REFUSED_ROOT | O_NOFOLLOW で開かない | macOS の ELOOP | 第 2 プロセス |
| RF03 | ABA 型 Directory 置換 | 検出されない（Receipt に囮の identity） | 検出できないことの固定（NOT_PROVEN） | 実 OS でも同じ | 囮を入れて戻す |
| RF04 | Entry 競合生成 | REFUSED_EXISTS | O_CREAT\|O_EXCL | APFS の EEXIST（dangling link 含む） | 第 2 プロセス |
| RF05 | Partial Write（進まない書き込み） | FAILED_SHORT_WRITE | SHORT_WRITE と residue | 通常 APFS では誘発不可 | なし |
| RF06 | Disk Full | FAILED_DISK_FULL | ENOSPC と書けたバイト数、残骸を残す | 満杯の volume での挙動 | 専用 disk image（別承認） |
| RF07 | Quota 超過 | FAILED_QUOTA_EXCEEDED | EDQUOT | 標準 macOS client では quota なし | なし |
| RF08 | File Sync 失敗 | FAILED_FILE_SYNC | close 前に終わる | libuv の sync 水準（観測不能） | なし |
| RF09 | File Close 不明 | FAILED_FILE_CLOSE | 再試行なし、Receipt なし | close(2) の EIO / EINTR | なし |
| RF10 | Directory Sync 失敗 | FAILED_DIR_SYNC | 失敗で終わる | APFS で directory fd の fsync が成功するか（結果だけ観測可能） | 注入せず実際の答えを記録 |
| RF11 | Readback 途中例外 | FAILED_READBACK | 読み戻し handle の 1 回 close と結果 | readSync の EIO | なし |
| RF12 | Readback Close 失敗 | FAILED_READBACK_CLOSE | Receipt なし | close(2) 失敗 | なし |
| RF13 | Root Close 失敗 | FAILED_ROOT_CLOSE | Receipt なし | close(2) 失敗 | なし |
| RF14 | Digest 不一致 | FAILED_DIGEST_MISMATCH | メモリ上のバイトと照合 | 同一 uid による書き換え | 第 2 プロセス |
| RF15 | Lifecycle Directory 消失 | HUMAN_GATE | 登録済み run の不在は Gate | 操作者による削除後の一覧 | 手動（記録する） |
| RF16 | WATCH_STARTED 未保存 | 登録拒否、次回は Human Gate | 失敗した WATCH_STARTED は登録しない（理由 `watch_started_not_persisted`）、空 Directory は Gate。HD-0036-B2-P2-A2：start に evidenceRoot を明示し、期待 Root と試験 Root の一致を確認。注入なしの対照では REGISTER_TEST_ONLY。HD-0036-B2-P3-A：期待 Root と試験 Root の照合を Writer Port の前に行い、不一致・不正 Root では Port 0 回で `EXPECTED_ROOT_NOT_CONTEXT_ROOT` | 0500 Directory の EACCES | 手動で 0500 |
| RF17 | Human Gate 永続化失敗 | GATE_PERSIST_FAILED、次回は Human Gate | operatorNotice、monitoring STOPPED | 満杯 volume での ENOSPC | RF06 の disk image |
| RF18 | Crash 後の再起動 | HUMAN_GATE | Receipt のない完全な WATCH_STARTED は再起動として Gate | kill や電源断後に残るもの（証明不能） | Signal（別承認） |
| RF19 | TEST Capability の Production 流入 | REFUSED | 本番 Port は拒否 | なし（コードの性質） | なし |

## 2. 実行前 Preflight（`realFsTrialPreflightRules`、純粋）

- 承認：定数 false の間は常に `real_fs_test_not_authorized`、`separate_human_decision_required`。記録だけでは承認にならない（`realFsTrialAuthorizationRules`）。
- Root：正規化した絶対パス、名前は `phantom-rc-realfs-trial-` で始まる専用 Directory、Repository と重ならない、利用者の Desktop / Documents / Downloads や Library・System・`/private/var/db` に置かない。
- 空き容量：記録された値が 64 MiB 以上。ケース ID は既知のものだけ。

## 3. Human Authorization Gate

- 実行には、ケース ID、Root、実施者を明記した別の Human Decision と、Policy の新しい Scope（`real_fs_test_execution` に相当する項目の承認）が必要。Kiro が承認を作ることはない。
- 定数 `REAL_FS_TEST_AUTHORIZED` と `REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED` の変更は、それぞれ別のレビュー対象。

## 4. Evidence 収集（`REAL_FS_TRIAL_EVIDENCE`）

決定 ID とケース ID、正確なコマンド、終了コード、Node.js と libuv の版、macOS の版と volume 形式、Root の path digest と identity、ケースごとの store の状態・rules・handles、残った descriptor 数、各ケース後の Directory の名前とサイズ、Receipt の digest（生のバイトは残さない）、計画からの逸脱。

## 5. 試験後の検証・Cleanup（`REAL_FS_TRIAL_POST`）

ケースごとの期待一覧と照合する。残骸は人間が確認してから扱う。削除は人間が手で行い、確認後に限る。自動 Cleanup はしない。試験 Root は再利用しない。disk image は人間が detach する。

## 6. 未実施

実 Filesystem 試験：NOT_RUN（19 件すべて）。実 OS の性質（上表の「実 OS の性質」列）：すべて NOT_PROVEN。
