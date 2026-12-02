# UI-F01 Verification FAIL Artwork Integration（REGISTERED・実装は延期）

状態: REGISTERED / `BLOCKED_BY_POLICY`。登録: 2026-11-09、基点 HEAD `a8fa79c`。
人間の判断: `docs/design/references/VerificationFail.png` を Verifier FAIL の状態の承認済み素材とする。
現在の scope `CORE_RUNNER_INTEGRATION_CODE_ONLY` では `apps_studio_change` が denied なので、実装しない。
実装は、Studio を変更できる次の承認済み Policy stage まで延期する。

## 1. 正本の素材（変更禁止）

| file | SHA-256 | 大きさ（px） | bytes | alpha |
|---|---|---|---|---|
| `docs/design/references/VerificationFail.png` | `2e0effcb88f9395a09ff217aeaff323839237d05415dfb87bf4c82c0aa89e53f` | 1024 × 1536（2:3） | 2,523,669 | RGBA（channel あり） |
| `docs/design/references/Verification.png`（PASS、既存） | `58f2924b4327d441d623d9d97481a4ea64907c1d8b35c87a04a179db6f683f83` | 1122 × 1402 | 2,014,065 | RGBA |
| `docs/design/references/Phantom.png`（既存） | `b111af2ef1431a06bae71f05d371e85184882dba5a85a43b0ac6a722655385e2` | 1122 × 1402 | 1,357,392 | RGBA |

- 原本は編集・上書き・再生成・再 encode しない（`PROVENANCE.md` の規則）。
- 縦横比が PASS 素材と違う（2:3 と約 4:5）。同じ枠に置くときは、どちらも切り抜かずに収める。
- 絵の内容（目視、2026-11-09）: 包帯を巻いた紫の髪のフランケンシュタイン風の小さな怪物が、涙を浮かべて頬杖をつき、魔法陣の台に座っている。
  右上に月桂冠に囲まれた割れた紋章の ✕、左に悲しい顔の小さな幽霊、紫の煙。下の紫と金の帯に「FAIL」の文字。
- 未確認（`NOT_VERIFIED`）: 背景の透明度（alpha channel はあるが、縁の alpha 値は測っていない）、C2PA manifest、生成 tool の利用条件。
  Studio に組み込む前に、PASS 素材と同じ読み取りだけの検査（縁の alpha、背景色 `#160B26` との合成の目視）を行う。

## 2. 要件（人間が定めた10項目）

| ID | 要件 |
|---|---|
| UI-F01-R1 | `docs/design/references/VerificationFail.png` を正本とする |
| UI-F01-R2 | 承認された Studio integration の段階で、Verifier の実際の `FAIL` verdict のときだけ表示する |
| UI-F01-R3 | 既存の `Verification.png`（PASS）を残す |
| UI-F01-R4 | `Phantom.png` と、承認済みの全ての character の絵を残す |
| UI-F01-R5 | FAIL 素材の色・構図・透明度を変えない |
| UI-F01-R6 | 縦横比を保ち、切り抜かない |
| UI-F01-R7 | `REJECTED`・`UNVERIFIED`・`NOT_RUN` では FAIL の絵を表示しない |
| UI-F01-R8 | 合成の FAIL と REAL_OS の検証を区別する |
| UI-F01-R9 | 適切な代替 text と GUI の回帰試験を足す |
| UI-F01-R10 | 実装の後、人間が見た目を受け入れる |

## 3. 受入条件（実装の段階で試験にする）

表示の条件:
- AC-01: FAIL の絵を出すのは、Verifier が作り、Reader の digest 検査を通った `VerificationReport` の overall verdict が `FAIL` のときだけ。
  Renderer は verdict を作らない（`renderer_verdict_generation` は denied のまま）。
- AC-02: 次の状態では FAIL の絵を出さない。`PASS`、`UNVERIFIED`、bundle の `REJECTED`（無効・改ざん）、`NOT_RUN`、検証中、読み込み失敗、軸だけの FAIL で overall が FAIL でないとき。
  component の試験で状態ごとに確かめる。
- AC-03: PASS は従来どおり `Verification.png` を出す。Phantom character の表示は変えない。
- AC-04: 合成の bundle では、FAIL の絵と同じ視界に `SYNTHETIC` / `NOT REAL_OS VERIFIED` を出す。絵だけで検証結果を伝えない。
  REAL_OS の表示は、REAL_OS verified の Evidence がある場合だけ（現状は無い）。
- AC-05: FAIL の理由（Verifier の reason code と detail）を text で並べて出す。絵は理由の代わりにならない。

素材の扱い:
- AC-06: Studio の asset は原本の派生物（大きさの変更・再圧縮だけ）とし、派生物の記録に原本の SHA-256 `2e0effcb…89e53f` を書く。
  原本の file は変えない（試験で SHA-256 を照合）。
- AC-07: 色・構図・透明度を変えない。派生物は原本と同じ 1024:1536 の比を保つ（±1 px の丸めだけ許す）。
- AC-08: 表示は切り抜かない（`object-fit: contain` 相当）。狭い幅と広い幅の両方で、絵の全体が見える。
- AC-09: 背景色 `#160B26` との合成で、白い縁や残った背景が見えない（目視、PASS 素材と同じ手順）。

Accessibility:
- AC-10: 代替 text（案。最終の文言は人間の review）:
  - 日本語: 「検証結果 FAIL：涙を浮かべて頬杖をつく包帯の怪物と、✕ の紋章、FAIL の帯」
  - 英語: "Verification result FAIL: a bandaged little monster resting its cheek on its hand in tears, with a cross emblem and a FAIL banner"
- AC-11: 状態の情報は代替 text と、隣の text の両方にある。色だけに頼らない（既存の a11y の規則）。
- AC-12: axe の試験で新しい違反が無い。screen reader で状態の text が読まれる（人間の確認）。
- AC-13: 動きを付ける場合は、既存の state-driven animation の規則と reduced-motion の設定に従う。

回帰試験（実装の段階で足す）:
- AC-14: component 試験: verdict と bundle の状態の全ての組み合わせで、PASS の絵・FAIL の絵・絵なしのどれになるか。
- AC-15: static 試験: FAIL の asset の派生物の記録、原本の SHA-256、PASS・Phantom の asset が変わっていないこと。
- AC-16: GUI E2E（人間が実行）: 合成の FAIL variant（例: synthetic-cli の `behavior-mismatch`）を開き、FAIL の絵・`SYNTHETIC` 表示・理由が出ること。
  `claimed-observations`（UNVERIFIED）と改ざんした bundle（REJECTED）で FAIL の絵が出ないこと。review screenshot を撮る。
- AC-17: 人間の見た目の受け入れ（UI-F01-R10）。受け入れるまで UI-F01 は完了にしない。

## 4. Policy の境界

- 実装に必要な権限（次の Studio を変更できる stage で、人間の承認が要る）: `apps/studio/**` の変更（`apps_studio_change` の例外か、Studio の scope）、
  承認済み asset の追加（`unapproved_or_generated_asset_substitution` は denied のまま。今回の素材は人間が承認済み）、Studio の試験と GUI E2E の人間実行。
- 今の scope では、`apps/studio/**`・Electron の file・`prep-policy.json`・原本の画像を変えない。この登録は文書だけ。

## 5. 登録した場所

| 場所 | 内容 |
|---|---|
| この文書 | 要件・受入条件・境界 |
| `docs/design/references/PROVENANCE.md` | 素材の SHA-256 と役割（既存の行は変えずに追記） |
| `docs/design/core/requirements-traceability-matrix.md` | 行 UI-F01 |
| `docs/design/core/studio-integration-backlog.md` | Studio integration の保留 backlog |
| `docs/design/core/stage2/stage2a-review.md` | roadmap 上の位置（Stage 2A の review） |
