# Stage 1 実装記録: Candidate Generator（CORE_GENERATOR_CODE_ONLY）

状態: 実装・試験済み（code only）。生成した Candidate は一度も実行していない。REAL_OS 検証ではない。
作成: 2026-11-09。Policy: phase `core-generator-code-only`、basis `9203039`（有効化 commit は本 README §0）。
対象: `packages/candidate-generator/**`、root `package.json` の script 2件の追加（Policy の例外どおりの値）。

## 1. 構成と契約

```
request.json ─┐
reference/   ─┼─ prepare ─ GenerationSpec（参照の本文を含まない）─ generate ─ GeneratedSourceSet
static policy ┘    │                                                  │
                   └ reference reads（file・SHA-256・行範囲・目的）     └ assemble ─ manifest + Task A Candidate
                                                                                       │
                                     一時 directory へ write / read ───────────────────┤
                                                                                       └ admit ─ ADMITTED / REJECTED
```

- 入力契約: `phantom-repro/candidate-generation-request/v1`。全 object を閉じた schema で検査し、Task A の
  `validateProjectRequest`・`validateReproContract`・`validateChangeSet` を通す。参照との照合（snapshot digest、
  allowed input、依存 pin、ChangeSet の両側、scenario 入力 digest、observable の束縛）を行う。
- Generator interface: `CandidateGenerator { identity; generate(spec): GeneratedSourceSet }`。
  manifest・静的検査・類似度・admission は `GeneratedSourceSet` だけを受け取る。将来の model 型 generator は
  同じ型を返せば、これらの契約を変えずに足せる。Stage 1 は `model_assisted` を `unsupported_generator_kind` で拒否する。
- 失敗: 閉じた code（54種）、位置（JSON pointer か file:line）、対処の hint。入力の値は出さない。

## 2. 合成参照（D1）

`packages/candidate-generator/fixtures/reference/candy-counter-synthetic/`（詳細は `fixtures/README.md`）。

| 項目 | 値 |
|---|---|
| identity | `candy-counter-synthetic`、inputRef `input-candy-counter-synthetic`、snapshot `sha256:44cefedf…2105ae` |
| 1.0.0 | `createCounter().add(item)` が `item.candies.length` を加える。包み紙だけの candy で TypeError。artifact `sha256:32edce1d…d6736b` |
| 1.1.0 | 包み紙だけの candy を1個と数える。artifact `sha256:aa4d3c9b…08892f` |
| 利用側 | `trick-or-treat-tally` 1.0.0（`tallyBag(bag)` が threw・count・status を返す）。依存は candy-counter 1.0.0 |
| bug scenario | `scenario-wrapper-only-candy`（5＋7、包み紙だけ1個）、`scenario-plain-bag`（3＋4、中立の対照） |
| 期待値（手で導出、未実行・未測定） | 1.0.0: true / 12 / error、1.1.0: false / 13 / ok、plain は両版 false / 7 / ok |
| provenance | `isRealPackage=false`、`isReproducedProductionDefect=false`、`executed=false`（schema で固定値） |

実在の npm package ではなく、実際の不具合の再現でもない。参照は静的 fixture として読むだけで、Candidate に複製しない。

## 3. 生成した Candidate（実測した値。生成器の出力を一時 directory に書いて読み戻した）

| file | origin | bytes | SHA-256 |
|---|---|---|---|
| `files/package.json` | generated | 277 | `792c33e9…6194c0ed` |
| `files/src/phantom-tally.mjs` | generated | 1750 | `4bd65f8a…1357c53b2` |
| `files/scenarios/scenario-wrapper-only-candy.json` | contract_fixture | 406 | `dee42bfa…24164458` |
| `files/scenarios/scenario-plain-bag.json` | contract_fixture | 259 | `d922ba9b…2f13ede4` |
| `phantom-candidate-manifest.json` | — | 7355 | `3868e65d…278a40c2`（manifest digest は canonical JSON の `sha256:c4b098eb…c67e8a`） |
| `candidate.json`（Task A） | — | 1991 | Candidate digest `sha256:900ac0d2…7efc958` |

- generator: `phantom-deterministic-template` 1.0.0、code digest `sha256:aef076f9…cc65c94b`（`src/*.ts` の tree digest）。
- static policy SHA-256 `99b9478c…438b29f`、spec digest `sha256:517f9caa…2c7dc9`。
- 依存: candy-counter 1.0.0（pin は contract、vendored=false、ChangeSet の after は 1.1.0）。built-in は `node:fs`・`node:url`。
- code digest は `src/` を変えるたびに変わる。file の SHA-256 と Candidate digest は template と request だけで決まり、試験で固定している。
- 生成物を書いた一時 directory は確認の後に削除した。

## 4. 独立性の区別と根拠

| 性質 | 結果 | 根拠 |
|---|---|---|
| Artifact integrity | ESTABLISHED | file・manifest・Task A Candidate・identity の digest が一致。改ざん（byte、追加、欠落、改名、manifest、Candidate）は全て拒否 |
| Generation reproducibility | ESTABLISHED | 同じ入力から2回生成して、memory 上でも disk 上でも byte 一致。admission は memory 上で再生成して digest を比べる |
| Structural independence | ESTABLISHED（静的） | 下の静的証拠 |
| Runtime independence | NOT_PROVEN | 隔離 Runner での実行が必要。未実施 |
| Behavioral equivalence | NOT_PROVEN | 測定した RunRecord と Verifier の評価が必要。未実施 |

静的証拠（admission record の `staticEvidence`）:
- import: `node:fs`、`node:url`、`candy-counter` だけ。宣言した依存と import の集合が一致。
- 参照との最長の共有 run: 字句（literal）7 token（公開 factory の import 行）、正規化（識別子・文字列・数値を種別に置換）14 token。
  どちらも窓 24 token 未満。byte 一致の file は無い。
- 生成器へ渡した spec に、参照 source の行は含まれない（試験で確認）。

独立性の限界: token 列の複製は検出するが、同じ意味の書き直しは検出しない。挙動については何も示さない。

## 5. 試験と結果（2026-11-09、Node v26.8.1、macOS arm64）

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node --test "packages/candidate-generator/test/**/*.test.ts"` | 0 | 52 pass / 0 fail |
| `tsc -p packages/candidate-generator/tsconfig.json` | 0 | OK |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK`、124 pass、35.8 s（generator の境界走査が live） |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm test` | 0 | node:test 804 pass、Vitest 371 pass、candidate-generator 52 pass |
| `npm run typecheck` | 0 | OK |
| `npm run test:b1` | 0 | 107 pass、2 skipped（変更前から） |
| `git diff --check` | 0 | OK |
| permission model での generator 試験（下記） | 1 | 49 pass、3 fail（試験が symlink を作る所だけ。理由は下記） |

試験の内訳（7 file）:
- `input-contract`: 正常系、形式・JSON・UTF-8、未知・欠落・型違いの field（13件、pointer を確認）、probe、Task A、参照との照合
  （再 seal した Task A artifact で snapshot・allowed input・pin・ChangeSet を含む）、generator と case shape、hint、値を出さないこと。
- `reference`: 合成の明示、identity と digest、scenario の束縛と期待値、inventory、strict schema、symlink（file・dir・root）、
  sensitive な名前、input root の制限、path の規則。
- `generation`: golden の SHA-256、byte 一致の再現、入力変更で identity が変わり別入力では admission が拒否、provenance、
  依存 inventory と traceability、entry module。
- `static-analysis`: 65件の負の vector（JSON data）と3件の正常 vector、admission で REJECTED になること。
- `similarity`: byte 複製、識別子を変えた複製、部分複製、JSON の字句複製、contract_fixture の偽装の拒否と、生成物の数値。
- `artifact-io`: 改ざん、整合的な書き換え（integrity は通るが再現性で REJECTED）、symlink、path traversal、出力先の拒否、file mode。
- `security-boundary`: `src/`・`test/` の import の許可リスト、data を module として指さないこと、package に `package.json`・
  `node_modules`・symlink・実行 bit が無いこと、resolve hook で pipeline 全体が module を1つも読み込まないこと
  （生成物も参照も import・評価されない）、admission が実行を許さないこと、model 型の拒否。

Permission model での追加確認（補助の証拠）:

```sh
node --permission --allow-fs-read="$PWD" --allow-fs-read=/var --allow-fs-read=/private/var \
  --allow-fs-write="$(node -p "require('fs').realpathSync(require('os').tmpdir())")" --allow-fs-write="$(node -p "require('os').tmpdir()")" \
  --test-isolation=none --test "packages/candidate-generator/test/**/*.test.ts"
```

- child process・network・worker の許可なし、書き込みは一時 directory だけ。49 pass。
- fail の3件は、試験自身が `fs.symlinkSync` で symlink を作る所。Node は symlink 作成に全体の read/write 許可を求めるので
  ERR_ACCESS_DENIED になった。generator の code が拒否されたものではない。
- 他の49件は、process・network・worker を使わずに通った。これは「この試験の実行で使わなかった」ことの確認で、隔離の証明ではない。

## 6. 残る risk

1. 構造的な独立性は token 列の静的な性質にとどまる。同じ意味の書き直しや、別の参照 file からの意味の流用は検出しない。
2. 窓 24 token は、この fixture での測定（最長 7 / 14）を基に決めた。別の case shape では調整が要る。
3. Lexer は保守的な部分集合で、除算・正規表現・template の置換を拒否する。model 型の生成物では拒否が多くなり得る。
4. Artifact は署名していない。整合的な書き換えは integrity を通る。再生成の比較で検出するが、generator の code と入力の両方を信頼する前提がある。
5. Generator code digest は呼び出し側が渡す値で、generator 自身は検証しない。admission も呼び出し側の値と照合するだけ。
6. 入力 root として一時 directory 全体を受け付ける（試験用）。製品で使う場合は、承認済みの入力 root だけに狭める必要がある。
7. 合成の contract approval（`approvalRef`）は fixture の状態で、人間の承認を検証していない。
8. Studio の能力表示（`capabilities.ts`）は旧 scope を指したまま。`apps_studio_change` が denied なので変えていない。
9. `ci.mjs` の60秒上限に対し、この端末で約36秒。CI の Linux runner で余裕があるかは、CI 実行で確かめていない（push は denied）。

## 7. 次の Human Gate: Runner integration

別文書 `stage2-runner-integration-gate-proposal.md` に、必要な判断と正確な権限を書いた。
