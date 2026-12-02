# Phantom Studio integration backlog（保留・未承認）

状態: PENDING。現在の scope `CORE_RUNNER_INTEGRATION_CODE_ONLY` では `apps_studio_change` が denied。
どの項目も、Studio を変更できる次の承認済み Policy stage まで実装しない。作成: 2026-11-09。

| ID | 内容 | 依存 | 状態 |
|---|---|---|---|
| UI-F01 | Verifier FAIL artwork（`ui-f01-verification-fail-artwork.md`）。FAIL verdict のときだけ表示、代替 text、回帰試験、人間の見た目の受入 | Studio の Policy stage | REGISTERED / BLOCKED_BY_POLICY |
| UI-S01 | `capabilities.ts` の文言が退役した scope 名（`PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY`）を指したまま。現在の scope と、Generator（Stage 1 実装済み）・Runner integration（2A、code only）の状態に合わせる | Studio の Policy stage | PENDING（Stage 1 報告の risk 8） |
| UI-S02 | Generator の artifact と admission record（5つの性質、`executionPermission: NOT_GRANTED`）の読み取りだけの表示。admission を「検証済み」や「実行可」と表示しない | Studio の Policy stage | PENDING |
| UI-S03 | Runner の run の表示（RunRecord、`synthetic` と `measured` の区別、`claim` / `runner_recorded`） | Stage 2C 以降の実データ | PENDING |
| UI-S04 | GUI E2E の再実行（人間）。Studio を変えた stage ごとに | 各 Studio stage | PENDING |

順序の案: UI-S01 と UI-F01 は表示だけで実行を伴わないので、同じ Studio stage に入れられる。UI-S02・UI-S03 は Runner 側の契約が固まってから。
