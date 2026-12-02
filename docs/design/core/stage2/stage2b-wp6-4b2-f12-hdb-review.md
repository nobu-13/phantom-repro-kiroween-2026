# Stage 2B WP6-4B2 — F-64B-12 最終設計と HD-B Production Authority Architecture Review

- 状態: **設計だけ・未承認・未実装・未実行**。HD-0015 が認めた「F-64B-12 の補正設計」と「HD-B の Architecture Review」の成果物。
- Implementation-Authorized: NO。Execution-Authorized: NO。
- 基準: HEAD `7b8e86c11b189b32a31c12394d18b28652b5ea89`（HD-0015 の記録、親は監査済みの `9eacd6f`）。Policy の SHA-256 `24366323…701755`。
- この文書のために、Source・Test・Policy は変更していない。Test と Mutation も実行していない。
- 前の設計書（`stage2b-wp6-4b2-design.md`、`stage2b-wp6-4b2-beta-readiness-design.md`）は変更していない。本文書がそれらの §2.4（F-64B-12）と §3・§8 の HD-B を詳しくし、次の 2 点を訂正する。
  - 前の設計書の Decision の番号の案（HD-0014〜HD-0018）は、HD-0014 と HD-0015 が使われたので無効。本文書の番号の案は §8。
- **番号の訂正（2026-11-12、`dde46a7` の後）:** HD-0017 は F-64B-12 の TEST-only Closure の記録（`decisions/HD-0017.md`）に使われた。人間の指示により、本文書の未承認の Draft の番号を 1 つずつ繰り下げた: Architecture HD-0017 → **HD-0018**、Policy HD-0018 → **HD-0019**、β1・β2 の実装 HD-0019 → **HD-0020**、有効化 HD-0020 → **HD-0021**、Production Execution HD-0021 → **HD-0022**。HD-0016 の案は記録 `decisions/HD-0016.md` になったので変えない。過去の Decision Record は変更していない。内容は番号のほかは変えていない。最終の Review は `stage2b-wp6-4b2-production-authority-final-review.md`。
  - 前の設計書は「REAL_GATED を使うと B2 の検査と混同する」とだけ書いた。source を関数単位で読み直し、**REAL_GATED を流用すると、B2 の flag を有効にしない限り backend が transport を拒否する**ことを確かめた（§4.1）。
- 根拠の区分:
  - VERIFIED BY SOURCE（`path` の関数を読んだ）
  - VERIFIED BY PREVIOUS TEST EVIDENCE（HD-0009〜HD-0014 の synthetic な試験。production の Evidence ではない）
  - NOT_TESTED
  - NOT_PROVEN
  - OPEN

## 0. 要約

1. **F-64B-12:** VM の effect のない run を閉じる経路を、TEST の driver の `closePhaseBForTests` に 1 つ足す設計にした。
   - 閉じてよい条件は、6 条件を詰めた **8 条件**（§2.2）。cleanup target がないことだけでは effect がないことの証明にしない。lease の permit の記録、gate の slot と観測、ledger の資源の 4 つを独立に照合する。
   - 順序は「RUN_CLOSED の permit → ledger の `cancelling → cancelled → cleaning → cleaned` → 完了」。途中の失敗はすべて RECOVERY_REQUIRED。
   - 「effect がない」は **VM の effect（create・start・delete）がない**ことに限る。S6 で公開した構成の file は effect だが、今の正常系の close でも消していないので、この補正の範囲の外（§2.6）。
2. **HD-B の 9 項目:** 項目ごとに推奨と承認の単位を §3 にまとめた。
   - **REAL_GATED_RV（別の authority の値）の採用を推奨**する。REAL_GATED を流用すると、`lima-backend.ts` の `backendTransportRule` が B2 の flag（`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`REAL_EXECUTION_ENABLED`）を要るので、RV の実行に B2 の有効化が必要になる。B2_SMOKE_1VM を拒否のままにする Policy の条件と両立しない。
   - 別の値にすると B2 の module の 2 つの関数（`backendTransportRule`、`AsyncRealLimaTransport` の `#executionPermitted`）に RV の分岐が要る。§4.1 に関数単位で示した。
3. Decision は 6 つに分ける（§8）。今すぐ判断できるのは HD-0016（F-64B-12 の TEST-only 実装）と HD-0018（HD-B の Architecture の決定）。Policy の変更（HD-0019）は人間だけが行う。

## 1. HD-0015 の確認

| 確認 | 結果 |
| --- | --- |
| 記録 | `docs/design/core/stage2/decisions/HD-0015.md`、commit `7b8e86c`、親は監査済みの `9eacd6f`。差分はこの 1 file だけ（VERIFIED BY SOURCE: `git log --format='%h %P'`、`git diff --name-only 9eacd6f 7b8e86c`） |
| 前回の手順の誤り | HD-0015 の記録で、file の作成と commit を並列に出した。事後の確認で内容は意図どおり。今回は §7 の順序で行った |
| F-64B-12 | HD-0015 で P2。production authority の実装の前に補正の可否を判断する |
| Decision の番号 | 既存は HD-0001〜HD-0015 と `STAGE2B-R5-DESIGN-20261110-01`。**HD-0016 以降は空いている**（VERIFIED BY SOURCE: `docs/design/core/stage2/decisions/` の一覧） |

## 2. A. F-64B-12 Final Correction Specification

### 2.1 Root Cause（VERIFIED BY SOURCE）

- `closePhaseBForTests`（`src/runtime-validation-phase-b-driver.ts`）は、常に `d.deletedReceipt`（S10 の SUCCEEDED の receipt）と ledger の `outstanding` が空であることを要る。
  - S7 の permit の前で止まった run（S3〜S6 の失敗、`not_published`、Gate 1〜4 の拒否、S7 の permit の拒否）は、S10 を通らない。S10 は `no_resource_intent` で拒否する。
  - そのため、`deletedReceipt` は永遠に未設定のままになる。
- lease の側には正当な経路がある。`requestLeaseStep` の `RUN_CLOSED` は、`cleanupTarget === undefined` のときは前の receipt を要らない（`required` が undefined で、previous を渡せば違反）。`RUN_CLOSED` の effect の計画は空。
- 結果として、effect のない run は lease の規則では閉じられるのに、driver が閉じない。production なら、registry の audit が閉じていない run として次の run を拒否する（fail closed）。毎回の早い失敗に operator の回収が要る。

### 2.2 No-effect Closure の条件（必要十分の検討）

HD-0015 の指示の 6 条件を 1 つずつ確かめ、足りない点を加えて 8 条件にした。

| # | 条件 | 判定に使う既存の API | なぜ要るか | 根拠 |
| --- | --- | --- | --- | --- |
| C1 | lease が CLEANUP_ONLY（RECOVERY_REQUIRED でも CLOSED でもない） | `leaseView(lease).state` | RECOVERY_REQUIRED は人間の回収の対象。EXECUTION のままの lease は、閉じる前に縮める理由（失敗）がない | VERIFIED BY SOURCE: `requestLeaseStep`（RECOVERY_REQUIRED は `lease_recovery_required`、CLOSED は `lease_closed`） |
| C2 | cleanup target がない | `leaseView(lease).cleanupTarget === undefined` | `cleanupTarget` は、VM_CREATED の permit を出すときにだけ記録される。ないなら S7 の permit は一度も出ていない | VERIFIED BY SOURCE: `requestLeaseStep`（`if (step === 'VM_CREATED') r.cleanupTarget = ctx.target;` は permit の発行と同じ分岐） |
| C3 | pending の permit がない | `RUN_CLOSED` の要求そのもの（`permits_outstanding`） | 実行中の step があれば閉じない | VERIFIED BY SOURCE: `requestLeaseStep`。driver の `serial` で、同じ driver の step は同時に走らない |
| C4 | ledger に資源がなく、outstanding が 0 | `ledgerView(d.ledger).resources.length === 0`、`outstanding.length === 0` | ledger の write-ahead の記録がないこと。HD-0014 の後は、RESOURCE_INTENT があれば S7 の permit がある（C2 と独立に確かめる） | VERIFIED BY SOURCE: `ledger.ts` の `LedgerView`。HD-0014 の T-B0-1〜T-B0-3（VERIFIED BY PREVIOUS TEST EVIDENCE） |
| C5 | gate の観測に UNCONFIRMED がない | `rvTransportObservations(d.gate)` | S3〜S6 の command（`version`、`list`）が timeout で残っているかもしれない。process が残っている run は閉じない | VERIFIED BY SOURCE: `runtime-validation-rv-transport.ts` の `run`（UNCONFIRMED の記録） |
| C6 | ledger の状態が承認された cancellation の経路の上 | `ledgerView(d.ledger).state ∈ {preflight, materializing, ready}`（この close が書き始める前の状態） | 他の状態（`starting`、`failed`、`cleaning` ほか）は S7 か S10 を通った run で、この経路の対象ではない | VERIFIED BY SOURCE: `state-machine.ts` の `ALLOWED_TRANSITIONS` |
| **C7（追加）** | gate の観測に、VM の effect の command（`create`、`start`、`delete`）が 1 件もない | `rvTransportObservations(d.gate)` の `op` | C2 は lease の記録、C4 は ledger の記録で、どちらも「command が発行されなかった」ことの直接の観測ではない。gate は slot を消費した command を必ず記録する（HD-0010 の M-UL2 / UL3 で固定）ので、3 つ目の独立した証拠になる | VERIFIED BY SOURCE: `run`（slot の消費の後に記録）。VERIFIED BY PREVIOUS TEST EVIDENCE: UL3 |
| **C8（追加）** | driver の状態に S7 以降の receipt がない（`d.createdReceipt` と `d.deletedReceipt` が undefined） | driver の内部の状態 | 4 つ目の独立した確認。S7 の SUCCEEDED を通った run は、どの条件が欠けても閉じない | VERIFIED BY SOURCE: `createVmPhaseBForTests`（SUCCEEDED のときだけ `createdReceipt`） |

**十分性の検討:**

| 問い | 結論 |
| --- | --- |
| C2 だけで VM の effect がないと言えるか | **言えない**（HD-0015 の指示のとおり）。C2 は lease の記録だけで、command の発行を観測していない。C4・C7・C8 を合わせて、4 つの独立した記録が一致することを求める |
| 4 つの記録が一致すれば、VM の effect は発行されていないか | TEST の範囲では十分（下の理由）。VM の effect の command を発行できるのは gate だけで、gate は VM_CREATED / VM_DELETED / VM_VERIFIED の permit の slot を消費しないと command を通さない。それらの permit はどれも C2・C8 のどちらかに痕跡を残す | VERIFIED BY SOURCE: `run`（`no_step_permit`、`consumeLeaseEffect`）、`LEASE_EFFECT_PLAN`、C-BK（backend の transport は gate、`limaBackendTransportIs`） |
| backend が gate を通らずに command を出す経路はあるか | TEST の driver では、backend は S4 で gate の上にあることを確かめた backend だけ（C-BK）。backend の transport は構築の後に変わらない | VERIFIED BY SOURCE: `inspectPhaseBForTests`、`limaBackendTransportIs` |
| VM_VERIFIED（`start`）の permit は C2 を残さないのでは | S8 の permit は S7 の receipt を要る（`EXECUTION_PREDECESSOR`）ので、S7 の permit がなければ出ない。TEST の driver は S8 を要求しない | VERIFIED BY SOURCE: `requestLeaseStep` |
| production でも十分か | **NOT_PROVEN**。production の transport（β2）は別の object で、slot と command の 1 対 1 を β2 で作り直す。同じ process の中の任意の code が backend の外で `limactl` を起こせるか（N-P1-12）は、この条件では判定できない |

**状態の照合の条件（6 条件の 6 の詳細）:**

- 書き始める前の ledger の状態は `preflight`・`materializing`・`ready` のどれか。どれも `cancelling` に進める（`ALLOWED_TRANSITIONS`）。
- ledger が空（RUN_OPENED がない。S4 の前に止まった run）は、**この経路の対象にしない**。ledger の最初の記録は RUN_OPENED でなければならず（`checkAppend` の `first_record_not_run_opened`）、閉じるために RUN_OPENED を書くのは、開かれていない run を後から作ることになる。この場合は今のまま閉じられない（§2.7 の残存リスク）。
- 途中まで進んだ `cancelling`・`cancelled`・`cleaning` から再開する経路は**作らない**。途中の失敗は RECOVERY_REQUIRED（§2.3）にするので、その状態から閉じる正当な場面がない。

### 2.3 Corrected State Machine

```mermaid
stateDiagram-v2
  [*] --> CHECK: closePhaseBForTests（deletedReceipt なし）
  CHECK --> REFUSE: C1〜C8 のどれかが欠ける
  REFUSE --> [*]: 拒否（lease・ledger を変えない。理由を返す）
  CHECK --> PERMIT: C1〜C8 がすべて成り立つ
  PERMIT --> REFUSE2: RUN_CLOSED の permit の拒否
  REFUSE2 --> [*]: lease の規則のとおり（ledger は変えない）
  PERMIT --> L1: permit（前の receipt なし）
  L1 --> FAIL: TRANSITION（→ cancelling, CANCEL_REQUESTED）の失敗
  L1 --> L2: cancelling
  L2 --> FAIL: TRANSITION（→ cancelled, CANCEL_DONE）の失敗
  L2 --> L3: cancelled
  L3 --> FAIL: TRANSITION（→ cleaning, CLEANUP_START）の失敗
  L3 --> L4: cleaning
  L4 --> FAIL: TRANSITION（→ cleaned, CLEANUP_VERIFIED）の失敗
  L4 --> DONE: cleaned
  FAIL --> RR: permit を FAILED で完了（RUN_CLOSED の FAILED は RECOVERY_REQUIRED）+ markLeaseRecoveryRequired
  DONE --> COMPLETE: completeLeaseStep(SUCCEEDED)
  COMPLETE --> CLOSED: lease CLOSED
  COMPLETE --> RR2: 完了の拒否（registry の sensor ほか）→ RECOVERY_REQUIRED
```

| 確認 | 結果 | 根拠 |
| --- | --- | --- |
| `ALLOWED_TRANSITIONS` | `preflight → cancelling`、`materializing → cancelling`、`ready → cancelling`、`cancelling → cancelled`、`cancelled → cleaning`、`cleaning → cleaned` はすべて許される | VERIFIED BY SOURCE: `state-machine.ts` |
| `TRANSITION_CAUSES` | `CANCEL_REQUESTED`、`CANCEL_DONE`、`CLEANUP_START`、`CLEANUP_VERIFIED` がある | VERIFIED BY SOURCE: `ledger.ts` |
| `checkAppend` の受理 | cause が集合にある、`from` が今の状態、遷移が許される、`cleaned` には outstanding 0、`ADMISSION_REJECTED` の特別の規則（当たらない）、`cleaned` の後は何も書けない（`record_after_cleaned`） | VERIFIED BY SOURCE: `ledger.ts` の `checkAppend`。この組を実際に受けるかは **NOT_TESTED**（実装の試験で確かめる） |
| ledger の書き込みの順序 | permit → 4 つの TRANSITION → 完了。どの TRANSITION も effect の前の記録ではない（effect がない）ので、write-ahead の要件はない。permit を先に取るのは、lease が閉じることを許したときだけ ledger を終わりの状態に進めるため | 設計 |
| `RUN_CLOSED` の permit の条件 | RECOVERY_REQUIRED でない、CLOSED でない、`RUN_CLOSED` を要求していない（一度だけ）、pending がない、registry の sensor が OK、clock が正しく逆行していない。`cleanupTarget` がないので前の receipt は要らず、渡すと違反 | VERIFIED BY SOURCE: `requestLeaseStep` |
| receipt の要否 | 前の receipt は要らない（渡してはならない）。完了の SUCCEEDED は `RUN_CLOSED` の receipt を返し、`EVIDENCE_COLLECTED` の前の receipt になる | VERIFIED BY SOURCE: `requestLeaseStep`、`completeLeaseStep` |
| CLOSED の後の不変条件 | lease は `EVIDENCE_COLLECTED` 以外を拒否（`lease_closed`）、遅れた permit の完了は状態を変えない。ledger は `cleaned` の後に何も書けない | VERIFIED BY SOURCE: `requestLeaseStep`、`completeLeaseStep`、`checkAppend` |
| 途中の失敗で誤って CLOSED に進まないか | どの TRANSITION の失敗も、permit を FAILED で完了する（`RUN_CLOSED` の FAILED は lease の R3 で RECOVERY_REQUIRED）。その後で `markLeaseRecoveryRequired`。SUCCEEDED の完了は 4 つの TRANSITION がすべて書けた後だけ | VERIFIED BY SOURCE: `completeLeaseStep` の R3。設計 |
| 完了だけが拒否された場合 | ledger は `cleaned`、lease は RECOVERY_REQUIRED（registry の sensor の失敗など）。**既存の正常系の close（`cleaning → cleaned` の後の完了）と同じ形の食い違い**で、安全側（lease が保守的）。registry の audit が回収の対象にする | VERIFIED BY SOURCE: `closePhaseBForTests`（既存）。残存リスク §2.7 |

### 2.4 Proposed Source Changes（未実装）

- 対象は `src/runtime-validation-phase-b-driver.ts` の `closePhaseBForTests` だけ。新しい export、authority、Policy の変更なし。
- 既存の `ledgerRefused`（HD-0014）を使う。

```ts
// 案（実装は HD-0016 の承認の後）
export function closePhaseBForTests(gate: unknown): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    if (d.deletedReceipt === undefined) return closeWithoutVmEffect(d);   // F-64B-12（新）
    // 既存の経路（変更なし）
    if (ledgerView(d.ledger)?.outstanding.length !== 0) return no('RUN_CLOSED', 'deletion_not_verified');
    …
  });
}

function closeWithoutVmEffect(d: DriverState): DriverStepResult {
  const v = leaseView(d.lease);
  const seen = rvTransportObservations(d.gate);
  const ledger = ledgerView(d.ledger);
  // C1-C8: どれか一つでも欠ければ、何も変えずに拒否する（理由は閉じた値）。
  const rule =
    v?.state !== 'CLEANUP_ONLY' ? 'no_effect_close_lease_not_cleanup_only'
    : v.cleanupTarget !== undefined || d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'
    : seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED') ? 'no_effect_close_unconfirmed'
    : seen.some((o) => o.op === 'create' || o.op === 'start' || o.op === 'delete') ? 'no_effect_close_vm_effect_observed'
    : ledger === undefined ? 'no_effect_close_ledger_not_opened'
    : ledger.resources.length > 0 || ledger.outstanding.length > 0 ? 'no_effect_close_ledger_not_empty'
    : !['preflight', 'materializing', 'ready'].includes(ledger.state) ? 'no_effect_close_ledger_state'
    : undefined;
  if (rule !== undefined) return no('RUN_CLOSED', rule);
  const p11 = permit(d, 'RUN_CLOSED', undefined);           // C3（pending）は lease が確かめる
  if (isResult(p11)) return p11;
  const from = ledger.state;
  if (!transition(d, from, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')
    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))
    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');
  return finish(d, p11, 'RUN_CLOSED', 'SUCCEEDED');
}
```

- `finish` は既存の helper で、完了の拒否は `no(step, rule)` を返す。完了が registry の sensor で拒否されたときは、lease の中で RECOVERY_REQUIRED になる（`completeLeaseStep` の `registrySense`）。
- 既存の `deleteVmPhaseBForTests` と `createVmPhaseBForTests` は変えない。

### 2.5 Test Cases（`test/stage2b-phase-b-driver.test.ts`、NOT_TESTED）

| Test | 状況 | 期待 |
| --- | --- | --- |
| T-F12-1 | S6 の writer の失敗の後（T-G3b-3 の形） | S11 が SUCCEEDED、lease CLOSED、ledger `cleaned`、fake の command に create・delete なし |
| T-F12-2 | S7 の permit の拒否の後（T-B0-1 の形） | 同上 |
| T-F12-3 | Gate 1 の拒否の後（T-F7-4 の形） | 同上 |
| T-F12-4 | `not_published` の後（T-B0-4 の形） | 同上 |
| T-F12-5（否定） | S7 SUCCEEDED（create 発行済み） | 既存の経路（S10 が先）。S10 の前の S11 は `deletion_not_verified` |
| T-F12-6（否定） | create が UNKNOWN（UL1 の形） | `no_effect_close_vm_creation_permitted`（cleanup target あり）、閉じない |
| T-F12-7（否定） | UNCONFIRMED の観測（S4 の listing の timeout） | `no_effect_close_unconfirmed`、閉じない |
| T-F12-8（否定） | lease が EXECUTION のまま（失敗なし） | `no_effect_close_lease_not_cleanup_only` |
| T-F12-9（否定） | lease が RECOVERY_REQUIRED（T-B0-2 の形） | `no_effect_close_lease_not_cleanup_only`、ledger 不変 |
| T-F12-10（否定） | ledger に資源あり（cleanup target を持たない資源は、HD-0014 の後は作れない。不在を確かめるため、`ledgerView` の結果を見る静的な検査と組み合わせる） | `no_effect_close_ledger_not_empty`（到達は mutation で確かめる） |
| T-F12-11（否定） | ledger の各 TRANSITION の書き込みの失敗（4 箇所、`refusingText`） | 閉じない、RECOVERY_REQUIRED、`recovery = 'RUN_CLOSED_failed'`（permit の FAILED の完了）、二度目の S11 も拒否 |
| T-F12-12（否定） | 二重の close | 二度目は `lease_closed`、ledger は `cleaned` のまま |
| T-F12-13（否定） | S11 の実行中の S11 / S10 / S7 | `driver_busy` |
| T-F12-14（否定） | S4 の前に止まった run（ledger が空） | `no_effect_close_ledger_not_opened` で拒否、閉じない、ledger は空のまま |
| T-F12-15（static） | `closeWithoutVmEffect` の中で、条件の検査 → permit → 4 つの TRANSITION → 完了の順序 | 文字列の順序 |
| 既存 | positive（S3〜S11）、S7-2 / S10-2、S10-3、UL1〜UL3、T-F7-*、T-B0-* | 変わらない |

- registry の lock の消失と clock の逆行は、lease の既存の試験（LT12〜LT17、LM9、LM10 ほか）が `requestLeaseStep` の規則として固定している（VERIFIED BY PREVIOUS TEST EVIDENCE）。driver の S11 の試験として加えるかは実装時に決める（clock の逆行は driver の clock を戻すことで作れる。registry の lock の消失は registry の file の操作が要り、test の fixture の範囲で作れるかは NOT_TESTED）。
- crash の後: lease と driver の状態は memory にしかないので、crash の後に S11 は呼べない。ledger は書いたところまで残り、`cleaned` でなければ registry の audit が次の run を拒否する（既存）。合成の試験では示さない（NOT_TESTED）。

### 2.6 範囲の外（明記）

- S6 で公開した構成の file は、effect のない run でも残る。今の正常系の S10・S11 も消していない（`removeOwned` は driver から呼ばれない。VERIFIED BY SOURCE: driver に `removeOwned` の呼び出しがない）。構成の file の後始末は F-64B-12 と別の問題として記録する（**F-64B-14、新規、OPEN**）。
- registry の `closeRun` は driver の外（TEST の driver は registry を閉じない）。

### 2.7 Mutation Plan（NOT_TESTED）

| ID | 種類 | 変更 | 期待（検出する test） |
| --- | --- | --- | --- |
| M-F12-1 | 単独 | C1 を外す | T-F12-8・T-F12-9 |
| M-F12-2 | 単独 | C2 を外す | T-F12-6 |
| M-F12-3 | 単独 | C5 を外す | T-F12-7 |
| M-F12-4 | 単独 | C7 を外す | 単独では等価の見込み（C2・C8 が同じ状態を拒否）。到達の確認は M-F12-4+2+8 |
| M-F12-4+2+8 | 複合 | C2・C7・C8 を外す | T-F12-6（create が発行済みの run を閉じる） |
| M-F12-5 | 単独 | C4 を外す | 単独では等価の見込み（C2 が同じ状態を拒否）。到達の確認は M-F12-5+2 |
| M-F12-5+2 | 複合 | C2・C4 を外す | T-F12-6 |
| M-F12-6 | 単独 | C6 の状態の集合を広げる（例: `starting` を加える） | 単独では等価の見込み（`starting` の run は C2 か C4 で拒否される）。到達の確認は M-F12-6+5+2 |
| M-F12-6+5+2 | 複合 | C6・C4・C2 を外す | T-F12-6 |
| M-F12-11 | 単独 | ledger の view がない場合の拒否を外す | T-F12-14（`ledger` が undefined のまま `ledger.resources` を読むので、S11 の呼び出しが TypeError で reject する。期待の閉じた拒否と違う） |
| M-F12-7 | 単独 | ledger の失敗を CLEANUP_ONLY にする | T-F12-11 |
| M-F12-8 | 単独 | ledger の失敗で permit を完了しない | T-F12-11（`recovery` の理由） |
| M-F12-9 | 単独 | 4 つの TRANSITION の一部を飛ばす（`cleaning → cleaned` だけ） | T-F12-1（ledger の `checkAppend` が `transition_from_mismatch` で拒否 → RECOVERY_REQUIRED） |
| M-F12-10 | 単独 | permit を ledger の後に移す | T-F12-15、T-F12-9（ledger が変わる） |
| HD-0014 の 45 件 | 再実行 | 変更なし | HD-0014 と同じ判定 |

判定の基準は HD-0010〜HD-0014 と同じ。等価は、到達できる状態と独立した拒否規則で示す。

### 2.8 Acceptance Criteria

1. C1〜C8 がすべて成り立つときだけ、effect のない run が CLOSED になる。1 つでも欠ければ、lease と ledger を変えずに閉じた値の理由で拒否する。
2. ledger の途中の失敗は、RECOVERY_REQUIRED で、permit は FAILED で完了している。CLOSED には進まない。
3. 既存の正常系の close と S10 の 4 条件は変わらない。
4. Source は driver だけ、Test は driver の test だけ。新しい export・authority・Policy の変更なし。boundary の R-D2 の目印は保つ。
5. 回帰の 7 command がすべて PASS。flaky（F-64-1）は原因を記録して再実行。

### 2.9 Residual Risk（F-64B-12）

| 項目 | 区分 |
| --- | --- |
| ledger が空（S4 の前に止まった run）は閉じられないまま | OPEN（registry の回収の範囲） |
| 完了だけが拒否されると、ledger `cleaned` と lease RECOVERY_REQUIRED が食い違う（既存の正常系と同じ形） | 受容（安全側） |
| 構成の file の後始末（F-64B-14） | OPEN |
| production の transport での C7 の再現 | NOT_PROVEN（β2） |
| `checkAppend` が 4 つの遷移と cause を受けること | NOT_TESTED |

### 2.10 Stop Conditions（実装の時）

- `ledger.ts`・`state-machine.ts`・`runtime-validation-lease.ts` の変更が要る（例: cause の組が `checkAppend` に拒否される）。
- 条件の判定に、driver の外の新しい export が要る。
- 既存の試験の期待値を弱める必要がある。

## 3. B. HD-B Production Authority Decision Matrix（9 項目）

### 3.1 HDR-02 案 A（RV 専用の authority）

| 観点 | 内容 |
| --- | --- |
| Current Status | 案 A は未決。WP6-4A・WP6-4B1 は案 B（HD-0006〜HD-0008）。Policy の `runtime_validation_gate_wiring` は「既存の B2 の gate、OS の adapter、capability の配線」だけを書く |
| Existing Evidence | VERIFIED BY SOURCE: `prep-policy.json` の例外の範囲。§4.1 の関数単位の影響 |
| Recommended Decision | **案 A を採用し、`REAL_GATED_RV` という別の authority の値で行う**（§4.1）。Policy の文言の明確化（§5.1）を前提にする |
| Alternatives | (a) REAL_GATED を流用する（不採用: backend が B2 の flag を要る、B2 の orchestrator と measured の分岐に RV の transport が入る）。(b) 案 B を続ける（production の実装をしない） |
| Compatibility Risk | B2 の型の値が 1 つ増える。値を網羅する分岐（`backendTransportRule`、`smokeEvidenceClassFor`）の扱いが変わる（§4.1） |
| Remaining Risks | 新しい値を足しただけでは production authority は成り立たない。鎖の他の段（HDR-33-P、HDR-35、WP6-5R、HDR-03、HDR-07）が揃うまで、どの production の object も作れないことを試験で固定する |
| Required Source Changes | `transport-authority.ts`（型）、`async-process-transport.ts`（`fromRunLease`、`#executionPermitted`、`authorityOf` の戻り値の型）、`lima-backend.ts`（`backendTransportRule` の RV の分岐）、`runtime-validation-entry.ts`（Gate 2 の `backend_not_real_transport`） |
| Required Policy Changes | §5.1 |
| Acceptance Criteria | RV の flag が false の間、`fromRunLease` は必ず拒否。B2 の REAL_GATED の分岐の結果は変わらない。CANDIDATE_RUN と B2_SMOKE_1VM は拒否のまま |
| Human Approval Required | HD-0018（Architecture）と HD-0019（Policy） |

### 3.2 HDR-03（`real_os_primitive_release` の例外）

| 観点 | 内容 |
| --- | --- |
| Current Status | 例外なしの Denied |
| Existing Evidence | VERIFIED BY SOURCE: `os-process-binding.ts`（node の `child_process` を使う唯一の module。どの src も import しない）、`transport-authority.ts`（`APPROVED_PROCESS_ADAPTERS`、`APPROVED_PROCESS_PRIMITIVES` は空）、`async-process-supervisor.ts`（signal の authority、開始の所有権）、`ownership-journal.ts`（START_INTENT の後でだけ開始、PID は診断用） |
| Recommended Decision | RV の run の中だけの例外を足す（§5.2）。adapter の module は `runtime-validation-os-adapter.ts` の 1 つ（R-A4）で、package の entry から export しない |
| Alternatives | Denied のまま（production は実装できない） |
| Compatibility Risk | boundary の「どの src も `os-process-binding.ts` を import しない」の規則を、importer 1 つの許可に変える（boundary の test の変更） |
| Remaining Risks | OS・libuv の exit・reap・signal の意味（NOT_PROVEN、`os-process-binding.ts` の Limits）、PID・PGID の再利用（supervisor は exit を観測した後に signal の authority を失う） |
| Required Source Changes | `runtime-validation-os-adapter.ts`（新規）、boundary の test |
| Required Policy Changes | §5.2 |
| Acceptance Criteria | 承認の集合が空の間、adapter は使えない。adapter の module 以外が binding を import しない（static） |
| Human Approval Required | HD-0018、HD-0019 |

### 3.3 HDR-33-P（production lease の発行）

| 観点 | 内容 |
| --- | --- |
| Current Status | HD-0004 で未承認。`PRODUCTION_LEASES` は書かれない。entry は `production_lease_not_implemented` |
| Existing Evidence | VERIFIED BY SOURCE: `beginRuntimeValidationRun`（admission の消費が先、TEST の発行は 1 か所）、`issueTestRuntimeValidationLease`、`claimRuntimeValidationGrant`（process ごとに一度）、`LEASED_ADMISSIONS` |
| Recommended Decision | production の発行の条件（前の設計書 §5.2）を採用する。admission・grant・registry・host binding・期限のすべてを lease の record に結び、発行は一度だけ |
| Alternatives | 実行を別 process に分ける（launcher の設計が大きい） |
| 偽造への防御 | admission・grant・lease は module の private な WeakSet / WeakMap の brand（copy・Proxy・`Object.create` は通らない。VERIFIED BY PREVIOUS TEST EVIDENCE: LT・RG の試験） |
| 再利用への防御 | nonce の durable な消費、grant の claim は一度、admission は一度だけ lease を出す、permit は一度だけ |
| Authority の混同への防御 | `TEST_LEASES` と `PRODUCTION_LEASES` は排他。TEST の lease は trusted key の grant を拒否（I8）。production の lease は TEST の admission を拒否する（設計） |
| Remaining Risks | N-P1-12（同じ process の任意の code、§3.8） |
| Required Source Changes | `runtime-validation-entry.ts`、`runtime-validation-lease.ts` |
| Human Approval Required | HD-0018 |

### 3.4 HDR-35（grant の期限と lease の期限）

| 観点 | 内容 |
| --- | --- |
| Current Status | grant の bindings に `notAfterEpochMs` がない。lease の期限は `clock.epochMs + runBudgetMs` |
| Existing Evidence | VERIFIED BY SOURCE: `authorizeRuntimeValidationCore`（`validity_window_outside_clock_bounds`: `clock.epochMs - uncertainty < notBefore` か `clock.epochMs + uncertainty >= notAfter` なら拒否）、`RuntimeValidationGrantBindings`（`expected`、`anchor`、`clock` だけ）、`issueTestRuntimeValidationLease`（`deadlineEpochMs`）、`requestLeaseStep` / `consumeLeaseEffect`（`reading.epochMs + reading.uncertaintyMs >= deadline` で `lease_expired`、clock の逆行は `lease_clock_regressed`） |
| Recommended Decision | grant の bindings に署名済みの `notAfterEpochMs` を記録し、lease の期限を `min(notAfter, clock.epochMs + runBudgetMs)` にする。判定は既存の `reading.epochMs + reading.uncertaintyMs >= deadline`（不確かさを期限の側に寄せる）をそのまま使う |
| Clock の扱い | 不確かさ: 判定で足す（既存）。逆行: lease は `lastReading` との比較で violation（既存）。registry の durable な high-water mark が、authorization の時の逆行を拒否する（`clock_rollback_detected`、既存）。期限の境界: `>=` で、境界の時刻ちょうどは期限切れ（既存の規則） |
| Alternatives | 期限を run の予算だけにする（今）: 署名された期限を超えて実行しうる |
| Remaining Risks | host の clock が最初から誤っている場合（run-registry の Limits、NOT_PROVEN） |
| Required Source Changes | `runtime-validation-authorization.ts`、`runtime-validation-lease.ts` |
| Human Approval Required | HD-0018 |

### 3.5 WP6-5R / HDR-22 / HDR-28（production の registry）

| 観点 | 内容 |
| --- | --- |
| Current Status | `authorizeRuntimeValidationCore` は `NonceConsumptionRecord` の形の object を受ける（duck typing）。`PrivateRunRegistry.open` は test root だけ（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`） |
| Existing Evidence | VERIFIED BY SOURCE: `authorizeRuntimeValidationCore`（`ctx.record.beginRun`、`consumedNonces`、`clockState`。消費の後に nonce を読み直して確かめる）、`run-registry.ts`（lock の file、chain、clock の head、audit、`beginRun` が ledger と ownership journal を durable に作る） |
| Recommended Decision | production の registry は `run-registry.ts` の中の WeakSet の brand を持ち、`openForRuntimeValidation`（新規）だけが作る。production の authorization は brand のない record を拒否する。registry の anchor（CLOCK_INITIALIZED の digest）と署名の照合は既存のまま |
| Concurrent Access | registry の lock は O_EXCL、一度に 1 session、自動では壊さない（既存）。lease は registry の sensor で lock の消失を RECOVERY_REQUIRED にする（既存） |
| Crash Recovery | 閉じていない run、未解決の所有権、lock の残りは、audit が次の run を拒否する。回収は人間（既存） |
| Evidence Integrity | SHA-256 の chain と clock の head。同じ user による協調した書き換えは防げない（NOT_PROVEN、既存の Limits） |
| Alternatives | `instanceof PrivateRunRegistry`（N-P1-11 で不十分。prototype の look-alike を防げない） |
| Required Source Changes | `run-registry.ts`、`runtime-validation-authorization.ts`。`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` は HD-0021 まで false |
| Required Policy Changes | なし（`production_private_ledger_write` の例外 `private_data_root_configuration` の範囲。範囲に入るかは HD-0018 で確かめる、OPEN） |
| Human Approval Required | HD-0018 |

### 3.6 HDR-07（Lima の pin）

| 観点 | 内容 |
| --- | --- |
| Current Status | RV の Lima の binary の pin はない。VERIFIER の host binding は発行されない（`lima_binary_pin_absent`） |
| Existing Evidence | VERIFIED BY SOURCE: `runtime-validation-readiness.ts`（item 7 は pin がないので VERIFIED にならない）、`lima-command.ts`（`LIMA_VERSION = '2.2.1'`、`LIMA_VERSION_LINE`）、`tools/b1/lib/pins.sh`（B1 の harness が Lima の archive の版・URL・SHA-256 の pin を持つ。値は読んでいない） |
| Recommended Decision | RV の pin は、B1 の pin の archive（人間が既に検証したもの）から展開した `limactl` の file の SHA-256 にする |
| 人間による検証が要る項目 | (1) archive の SHA-256 を公式の配布物と照合、(2) 展開した `limactl` の SHA-256 の計算、(3) `limactl --version` の 1 行が `LIMA_VERSION_LINE` と一致すること、(4) `limactl list --json` の出力の形（parse の規則）、(5) instance の directory の配置。すべて Kiro は実行しない |
| Remaining Risks | Lima の状態が instance の directory だけにあること（N-B9、NOT_PROVEN） |
| Required Source Changes | pin の値を入れる場所（readiness）。値の追加は HD-0021 |
| Human Approval Required | HD-0018（要件）、HD-0021（値） |

### 3.7 REAL_GATED_RV / W-2（B2 と共有する module の変更範囲）

§4.1 と §4.2 の表を参照。HD-0018 で、関数の一覧と boundary の test の変更の一覧をそのまま承認の単位にする。

### 3.8 N-P1-12（同じ process の中の任意の code）

| 案 | 防げること | 防げないこと | 実装量 |
| --- | --- | --- | --- |
| (A) 受容し、静的な boundary と module の brand で狭める（今の方式） | `src/testing/` からの production の object の作成、偽造（copy・Proxy・prototype）、他の module からの leaf の発行関数の呼び出し（static） | 同じ process に読み込まれた任意の code（例: 依存の package の中の悪意のある code）が module を import して呼ぶこと | 小 |
| (B) 実行を別 process に分ける（launcher が子 process で RV の run だけを行う） | (A) に加え、Kiro や開発の process の code が production の object に触れること | launcher の process に読み込まれた code | 大（launcher、process 間の受け渡し、終了の確認） |
| (C) (A) + 起動の条件の固定（人間の Terminal、Policy の `human_terminal_runtime_validation_one_vm`、launcher の import graph の固定） | 開発の process（Kiro）から production を起こすこと（Policy と boundary の両方） | launcher の import graph の中の code | 中（WP6-9 の launcher に含める） |

- **推奨: (C)**。Policy は既に「人間が macOS の Terminal から、Kiro は実行しない」を定めている。launcher の import graph を static に固定し、package の依存を最小にする。残る危険は launcher の import graph の中の code で、受容を HD-0018 に明記する（NOT_PROVEN）。

### 3.9 W-4（TEST と production の driver の gate の順序の一致）

| 案 | 安全性 | 再現性 | 変更量 |
| --- | --- | --- | --- |
| (A) driver を分け、static な boundary で順序を固定する | 高い（production の driver は TEST の object を受け付けない。順序の目印を両方の driver に対して R-D2 と同じ形で検査する） | 中（文字列の検査。制御の流れは見ない、HD-0010 §11.5 の限界） | 小 |
| (B) 共通の gate の module | 中（共通の module が TEST の object と production の object の両方を受ける口になる） | 高い | 中 |
| (C) 共通の規則の表（gate の名前と順序の定数の配列）を両方の driver が import し、static と synthetic の試験で、両方の driver がこの順序で gate を呼ぶことを確かめる | 高い（表は値だけで、authority を持たない） | 高い | 小〜中 |

- **推奨: (A) + (C) の値の表**。gate の関数そのものは共有しない。順序の表（例: `['host_binding', 'vm_creation_binding', 'published_config', 'lease_gate']`）を TEST と production の driver の両方が持ち、boundary で同一であることと、本文の目印の順序を確かめる。抽象化を増やさない。

## 4. D. Source / Policy Compatibility Matrix

### 4.1 REAL_GATED_RV の B2 への影響（関数単位、VERIFIED BY SOURCE）

| File | 関数・箇所 | 今の動作 | REAL_GATED を流用した場合 | REAL_GATED_RV を足した場合 | 必要な変更 |
| --- | --- | --- | --- | --- | --- |
| `transport-authority.ts` | `TransportAuthority` 型 | 3 つの値 | 変更なし | 4 つ目の値 | 型の追加 |
| `async-process-transport.ts` | `AsyncRealLimaTransport.#authority`、constructor、`authorityOf` | REAL_GATED か REAL_WITH_TEST_ADAPTER | `fromRunLease` が REAL_GATED を作る | `fromRunLease` が REAL_GATED_RV を作る | factory の追加、型の追加 |
| 同 | `#executionPermitted` | REAL_GATED: `REAL_EXECUTION_ENABLED && isExecutionDecisionAuthorized(decision) && isApprovedProcessAdapter(adapter)` | **B2 の decision と B2 の flag を要る → RV では常に拒否**（B2 の有効化が必要になる） | RV の分岐: RV の flag、production lease、approved adapter | RV の分岐の追加 |
| 同 | `run` | 認可の後に spec を作り adapter に渡す | 変わらない | 最初に permit の slot を消費（N-B7、O-2） | slot の消費の追加 |
| `transport-authority-view.ts` | `transportAuthorityOf` | 本物の class を先に読む | 変わらない | 変わらない（`authorityOf` が新しい値を返す） | なし |
| `lima-backend.ts` | `backendTransportRule` | `undefined` → 拒否、REAL_GATED は `LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED && REAL_EXECUTION_ENABLED` が要る、他は受ける | **B2 の flag が false の間、backend の構築が `real_transport_not_authorized` で拒否される** | 何もしなければ **REAL_GATED_RV を無条件に受ける**（危険）。RV の flag を要る分岐を足す | RV の分岐の追加（B2 の分岐は変えない） |
| 同 | `limaBackendProvenance` | `realTransport: authority === 'REAL_GATED'` | RV の transport が `realTransport: true` になる | `realTransport: false`、`transportAuthority: 'REAL_GATED_RV'` | なし（entry の側で読む） |
| 同 | `AsyncLimaBackend` の constructor（`unconfirmedProcesses`） | `t instanceof AsyncRealLimaTransport` のときだけ数える | 数える | 数える（同じ class） | なし（N-B7 が閉じる） |
| `runtime-validation-entry.ts` | `checkVmCreationBinding` の `backend_not_real_transport` | production の admission で `!p.realTransport` なら拒否 | 通る（REAL_GATED） | 通らない → `transportAuthority === 'REAL_GATED_RV'` を受ける分岐が要る | 分岐の変更（production の admission の場合だけ） |
| `execution-orchestrator.ts` | 実行の後の binding（239 行） | REAL_GATED かつ B2 の decision のときだけ `verifyPostRunBinding` | RV の transport が B2 の binding の分岐に入りうる（decision がなければ synthetic になるが、分岐の意味が混ざる） | 入らない（synthetic の分岐） | なし |
| `async-execution-orchestrator.ts` | 同（277 行） | PRODUCTION かつ REAL_GATED かつ B2 の decision | 同上 | 入らない | なし |
| `measured-evidence.ts` | `approved_os_process_adapter`（93 行） | REAL_GATED でなければ missing | RV の transport が B2 の measured の評価に使われうる | missing（B2 の measured にならない）。RV の measured は WP6-7 の別の経路 | なし |
| `smoke-one-vm.ts` | `smokeEvidenceClassFor` | REAL_GATED → measured / unverified、TEST 系 → synthetic、他 → unverified | RV の transport が B2 の smoke の measured になりうる | unverified（fail closed） | なし |
| `process-transport.ts` | `RealLimaTransport.authorityOf` | REAL_WITH_TEST_ADAPTER だけ | 変わらない | 変わらない | なし |

**結論:** REAL_GATED を流用すると、RV の実行に B2 の flag の有効化が要る。さらに B2 の 4 つの分岐（2 つの orchestrator、`measured-evidence.ts`、`smoke-one-vm.ts`）が RV の transport を B2 の production の transport として扱いうる。REAL_GATED_RV なら、B2 の分岐は今の動作のまま fail closed になる。RV のための変更は次の 4 か所に限られる。

- `#executionPermitted` の RV の分岐
- `run` の slot の消費
- `backendTransportRule` の RV の分岐
- `checkVmCreationBinding` の production の分岐

ただし、`backendTransportRule` は値を網羅していないので、**分岐を足さないと REAL_GATED_RV を無条件に受ける**。HD-0020 の受入れ条件で、この分岐を必須にする。

### 4.2 既存の試験と boundary への影響（REAL_GATED_RV を足す場合）

| Test | 箇所 | 影響 |
| --- | --- | --- |
| `boundary.test.ts` | R-D7（1097 行）、R-B 系（1136 行） | `TransportAuthority` の型の文字列の完全一致の検査。値を足すと失敗するので、新しい文字列に更新する（boundary の変更） |
| `boundary.test.ts` | 413〜415 行（smoke の measured は REAL_GATED の分岐だけ） | 変わらない（REAL_GATED_RV は measured にならない） |
| `boundary.test.ts` | 436〜437 行（同期の transport に REAL_GATED がない） | 変わらない |
| `boundary.test.ts` | 1081 行ほか（禁止語の一覧） | `fromRunLease` などの新しい名前の扱いを決める |
| `boundary.test.ts`、R-L2 | lease の importer（4 file） | `async-process-transport.ts` が lease の brand を確かめるなら、importer が 5 になる |
| `stage2b-authority-closure.test.ts`、`stage2b-async-binding.test.ts`、`async-orchestrator.test.ts`、`measured-evidence.test.ts`、`stage2b-rv-transport.test.ts`、`stage2b-phase-b-driver.test.ts` | REAL_GATED の参照 | 期待値が型の 3 つの値を前提にしているかを実装の時に確かめる（NOT_TESTED） |
| pin 済みの試験 | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts` | `checkVmCreationBinding` は pin 済みの試験の範囲では**ない**（VERIFIED BY SOURCE: `stage2b-entry-admission.test.ts` 170 行の slice は `admitRuntimeValidation(ctx: PreflightContext)` から `isAdmittedRuntimeValidation` まで）。ただし WP6-4B1 の監査（`/tmp/wp64/slice.mjs`）は、`checkVmCreationBinding` の本文を変えないことを確かめてきた。変更は HD-0018 で明示的に承認する |

### 4.3 Policy の Compatibility

| 項目 | Policy の今 | 要る変更 |
| --- | --- | --- |
| RV 専用の authority | `runtime_validation_gate_wiring` は既存の B2 の配線だけ | §5.1 の文言の明確化 |
| OS の primitive | `real_os_primitive_release` は例外なし | §5.2 の例外 |
| production の registry の書き込み | `production_private_ledger_write` の例外 `private_data_root_configuration` | 範囲の確認（OPEN）。文言の変更は要らない見込み |
| 鍵 | `trusted_human_key_enablement` の例外 `trusted_public_key_registration` | 変更なし（HD-0021 で使う） |
| 実行 | `human_terminal_runtime_validation_one_vm` | 変更なし（HD-0022 で使う） |

## 5. Policy の変更案（Policy は変更しない）

### 5.1 HDR-02 案 A

`real_execution_gate_enablement` ほか 5 つの denied の項目の例外 `runtime_validation_gate_wiring` の `exceptionScope` を、次のように明確にする案。

> Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, including one runtime-validation-specific transport authority value (REAL_GATED_RV) that is constructed only from an EXECUTION or CLEANUP_ONLY production run lease derived from a consumed RUNTIME_VALIDATION_1VM authorization, consumes the lease's effect slot inside the transport before every command, is refused by every B2 production branch, and leaves the B2 gates, REAL_EXECUTION_ENABLED, LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, B2 constants and TRUSTED_HUMAN_AUTHORIZATION_KEYS unchanged, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused.

### 5.2 HDR-03

`real_os_primitive_release` に、次の例外を加える案。

> exceptionAllowed: runtime_validation_gate_wiring. exceptionScope: Only registering the isolated OS process binding (src/os-process-binding.ts) as the single approved process adapter, imported by src/runtime-validation-os-adapter.ts only, used only under the supervised adapter with a durable ownership journal, inside the RUNTIME_VALIDATION_1VM run started by a human in a macOS Terminal; never exported from the package entry, never reachable from CANDIDATE_RUN or B2_SMOKE_1VM, and never enabled without a separate human enablement decision.

- どちらも Denied-by-default を維持する（denied の項目は増減しない）。
- Policy の変更は人間が行う。Kiro は `prep-policy.json` を変更しない。

## 6. C. Updated WP6-4B2-β Dependency Graph

```mermaid
flowchart TD
  F12[HD-0016: F-64B-12 の TEST-only 実装] --> B19
  A17[HD-0018: HD-B の Architecture の決定<br/>9 項目を個別に YES / NO] --> P18[HD-0019: Policy の変更<br/>HDR-02 案A, HDR-03（人間が Policy を変える）]
  A17 --> B19
  P18 --> B19[HD-0020: β1 / β2 の実装<br/>到達できない code]
  PIN[HDR-07 の値<br/>人間が取得・検証] --> E20
  B19 --> E20[HD-0021: 有効化<br/>鍵, RV の flag, ledger の書き込みの flag, adapter, Lima の pin]
  E20 --> X21[HD-0022: 人間による実行 1 回]
  PIN2[checkVmCreationBinding の本文の変更の承認<br/>（HD-0018 の 10）] --> B19
```

- β1（authority の鎖）と β2（transport と監督）は、同じ HD-0020 で承認してよい。実装と監査は別の commit の組にする（前の設計書 §5.1）。
- 前の設計書の HD-A〜HD-E の番号の案は、本文書の HD-0016 と HD-0018〜HD-0022 で置き換える。

## 7. E. Verification and Mutation Plan

| 区分 | F-64B-12（HD-0016） | β1 / β2（HD-0020） |
| --- | --- | --- |
| Static | T-F12-15（順序）、boundary の R-D 系 | 型の値、`backendTransportRule` の RV の分岐の存在、B2 の 4 つの分岐が REAL_GATED_RV を受けないこと、importer の固定、gate の順序の表（W-4） |
| Synthetic | §2.5 の T-F12-1〜T-F12-14 | authority の鎖の各段の欠落・偽造・二重の消費・期限・混同 |
| Integration | — | fake の adapter の上の本物の transport の class（REAL_WITH_TEST_ADAPTER）: slot と command の 1 対 1、UNCONFIRMED、`unconfirmedProcesses` が backend に見えること |
| Mutation | §2.7 | 各 authority の検査の削除、`backendTransportRule` の RV の分岐の削除（REAL_GATED_RV を無条件に受ける）、slot の消費の位置の移動、B2 の分岐への RV の値の混入 |
| Failure Injection | ledger の 4 箇所の失敗 | adapter の throw、journal の失敗、出力の切り捨て、`list` の parse の失敗 |
| 示せないこと | production の transport での C7 | 本物の OS・Lima・file system の振る舞い（NOT_PROVEN）。HD-0022 の 1 回の実測で一部を確かめる |

## 8. F. Human Decision Drafts（すべて DRAFT — NOT APPROVED）

番号は案。HD-0016 以降は空いていることを確かめた（§1）。記録の時点で人間が確定する。1 つの包括的な承認に混ぜない。

### HD-0016（案）— F-64B-12 の TEST-only 実装

```
Decision-Id: HD-0016 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: F-64B-12 no-effect closure, TEST-only
Baseline-Commit: (the commit of this document)
Implementation-Authorized: (YES / NO — human)
Execution-Authorized: NO
- 承認する設計: stage2b-wp6-4b2-f12-hdb-review.md §2（C1〜C8、§2.3 の順序、§2.4 の変更案）。
- Source: packages/runner-controller/src/runtime-validation-phase-b-driver.ts の closePhaseBForTests と、その helper だけ。
- Test: packages/runner-controller/test/stage2b-phase-b-driver.test.ts だけ。
- 受入れ条件: §2.8。Test: §2.5。Mutation: §2.7。回帰の 7 command。
- 停止の条件: §2.10。
- 範囲の外: F-64B-14（構成の file の後始末）、ledger が空の run、registry の closeRun。
- 禁止: production の authority、Policy、pin 済みの試験、boundary.test.ts、他の src・test の変更、実行。
- GO / NO-GO の推奨: GO。
```

### HD-0018（案）— HD-B の Architecture の決定（実装なし）

```
Decision-Id: HD-0018 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: WP6-4B2-β architecture decisions (no implementation, no Policy change)
Implementation-Authorized: NO
Execution-Authorized: NO
人間は項目ごとに YES / NO を記す。
1. HDR-02 案A を REAL_GATED_RV（別の authority の値）で行う（§3.1、§4.1）。         YES / NO
2. HDR-03 の例外の方針（§3.2）。                                                     YES / NO
3. HDR-33-P の production lease の発行の条件（§3.3）。                               YES / NO
4. HDR-35 の期限（min(notAfter, clock + runBudgetMs)、既存の判定の式）（§3.4）。       YES / NO
5. WP6-5R の production の registry の brand と openForRuntimeValidation（§3.5）。      YES / NO
6. HDR-07 の pin の要件と、人間による検証の手順（§3.6）。                            YES / NO
7. B2 と共有する module の変更の一覧（§4.1 の 4 か所、§4.2 の試験の変更）。          YES / NO
8. N-P1-12 の (C) と、launcher の import graph の中の code に対する危険の受容（§3.8）。 YES / NO
9. W-4 の (A) + 順序の値の表（§3.9）。                                               YES / NO
10. checkVmCreationBinding の本文の変更（production の admission の backend_not_real_transport の分岐だけ。pin 済みの試験の範囲ではない）（§4.2）。 YES / NO
- GO / NO-GO の推奨: review として GO。実装は含まない。
```

### HD-0019（案）— Policy の変更

```
Decision-Id: HD-0019 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: prep-policy.json change for HDR-02 option A and HDR-03
Precondition: HD-0018 の 1・2 が YES
- §5.1 と §5.2 の文言（または人間の文言）。Policy の変更は人間が行い、変更後の SHA-256 を記録する。
- Kiro は prep-policy.json を変更しない。
- GO / NO-GO の推奨: HD-0018 の後に人間が判断。
```

### HD-0020（案）— β1 / β2 の実装（到達できない code）

```
Decision-Id: HD-0020 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: WP6-4B2-β1 (authority chain) and β2 (RV production transport, supervision), unreachable
Precondition: HD-0016 の完了、HD-0018 の 1〜10、HD-0019 の記録
Implementation-Authorized: (YES / NO — human)
Execution-Authorized: NO
- Source / Test: HD-0018 の 7 で承認した file と関数だけ。boundary.test.ts の承認した変更を含む。
- 受入れ条件: 今の状態（鍵が空、RV の flag false、ledger の書き込みの flag false、承認された adapter なし）で production の object が 1 つも作れない（static + synthetic）。backendTransportRule が RV の flag なしで REAL_GATED_RV を拒否する。B2 の 4 つの分岐が REAL_GATED_RV を B2 の production として扱わない。CANDIDATE_RUN と B2_SMOKE_1VM は拒否のまま。lima-backend.ts の B2 の分岐は変わらない。
- 禁止: 鍵・flag・adapter・pin の値の変更、実行、production private root への access。
- GO / NO-GO の推奨: 今は NO-GO（前提が揃っていない）。
```

### HD-0021（案）— Production Authority の有効化

```
Decision-Id: HD-0021 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: enablement (WP6-10): trusted public key, RV flag, PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, approved adapter, Lima pin values
Precondition: HD-0020 の完了と独立監査、HDR-07 の値の人間による検証
- GO / NO-GO の推奨: NO-GO。
```

### HD-0022（案）— Production Execution

```
Decision-Id: HD-0022 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: one human-started RUNTIME_VALIDATION_1VM run in a macOS Terminal (Kiro never executes)
Precondition: HD-0021 の完了と独立監査、readiness GO
- 受入れ条件: N-B9（不在の 2 つの情報源の一致）、W-3（limactl create が group の外に作業を残さない）の実測。
- GO / NO-GO の推奨: NO-GO。
```

## 9. 残存リスク

| 項目 | 区分 |
| --- | --- |
| ledger が空の run は閉じられない（F-64B-12 の範囲の外） | OPEN |
| 構成の file の後始末（F-64B-14、新規） | OPEN |
| `checkAppend` が F-64B-12 の遷移と cause を受けること | NOT_TESTED |
| `backendTransportRule` は値を網羅しないので、分岐を足し忘れると REAL_GATED_RV を無条件に受ける | OPEN（HD-0020 の受入れ条件と mutation で固定） |
| `checkVmCreationBinding` の本文の変更（pin 済みの試験の範囲ではないが、WP6-4B1 から本文を変えない方針で監査してきた） | OPEN（HD-0018 の 10） |
| N-P1-12（launcher の import graph の中の code） | NOT_PROVEN（受容が要る） |
| OS・libuv・Lima・fsync の振る舞い | NOT_PROVEN |
| 同じ user による registry・ledger・journal の協調した書き換え、TOCTOU（O-1） | 防げない |

## 10. GO / NO-GO の推奨

| 対象 | 推奨 |
| --- | --- |
| HD-0016（F-64B-12 の TEST-only 実装） | **GO**（独立監査の後） |
| HD-0018（HD-B の Architecture の決定） | **GO**（review として。項目ごとに判断） |
| HD-0019（Policy の変更） | HD-0018 の後に人間が判断 |
| HD-0020（β1 / β2 の実装） | **NO-GO**（HD-0016 の完了、HD-0018、HD-0019 の後） |
| HD-0021（有効化）、HD-0022（実行） | **NO-GO** |
