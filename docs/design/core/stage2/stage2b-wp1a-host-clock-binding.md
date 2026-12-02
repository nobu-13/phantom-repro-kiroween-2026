# Stage 2B WP1a: host-clock の binding（実装済み・非実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `6588628` |
| 決定 | HD-0001（例外 `trusted_wall_clock_enablement` → `host_clock_adapter_binding`） |
| Policy | `24366323…`（変更なし） |
| code の commit | `214e5cf8440f8d5f263ae926b8c7701672faa788` |

- 鍵は登録していない。入口は有効にしていない。
- B2 の共有の gate は変えていない（`TRUSTED_WALL_CLOCK_AVAILABLE=false`、`REAL_EXECUTION_ENABLED=false`）。
- VM・Lima・network は実行していない。本番の入口は REFUSED のまま。

## 1. 変更

| file | 変更 |
|---|---|
| `src/host-clock-source.ts`（新規） | macOS の wall clock（`Date.now()`）と monotonic clock（`process.hrtime.bigint()`）を `HostClockAdapter` に渡す唯一の module。後の三点を参照 |
| `src/host-clock.ts` | `HOST_CLOCK_SOURCE_BOUND = true`。adapter の検査は変えていない（sample の検査、wall / monotonic の逆行、不連続、1000 ms の不確かさ、拒否の後は永久に fault）。module は pure のまま |
| `src/runtime-validation-authorization.ts` | `TRUSTED_CLOCK_AVAILABLE = true`。`authorizeRuntimeValidationCore`（署名、nonce の durable な消費、issuance 時刻、high-water mark）は変えていない。本番の `authorizeRuntimeValidation` は、鍵がなく operation が無効なので REFUSED（`trusted_clock_absent` は出なくなった） |
| `src/runtime-validation-readiness.ts` | `verifyTrustedClock` は、grant が使った reading が production reading であることを要求する。test の clock の reading は `the reading is not from the bound OS clock source` |
| `test/boundary.test.ts` | 後の三点を参照 |

**`src/host-clock-source.ts` の構成:**
- `readProductionHostClock()` は、process で一つの adapter を実際の OS clock の上で使う。返した reading だけを production reading として記録する
  （`isProductionHostClockReading`）。
- caller は、この経路に timestamp も sample も source も渡せない。
- `hostClockSourceOver(ops)` は試験用の source で、その reading が production reading になることはない。
- import しただけでは何も動かない。

**`test/boundary.test.ts` の変更:**
- `host-clock-source.ts` に限って、clock の token（`Date.now`、`process.`、`process.hrtime`）を許可した。
- 新しい試験を加えた。
  - 呼び出しはそれぞれ一回だけ。import は `./host-clock.ts` だけ。
  - import できるのは readiness だけで、package の entry（`index.ts`）から届かない。
  - 他の src に `Date.now` がない。
  - B2 の clock の能力は false のまま。

主張は HP-03-a の局所の信頼の前提（`LOCAL_HOST_OPERATOR_ASSUMPTION`、`independentAttestation: 'NONE'`）だけ。暗号的な時刻の証明とは書いていない。

## 2. 試験

新しい `test/stage2b-host-clock-source.test.ts`（6 件、file を書かない）:

| 要件 | 試験 |
|---|---|
| 正しい合成の reading | 注入した操作で、発行済み、不確かさが 1000 ms 以下、monotonic の経過時間。production reading ではない |
| wall clock の逆行 | 一回の読み取りの中と、二回の読み取りの間。拒否の後は `clock_adapter_faulted` |
| monotonic clock の逆行 | 同上 |
| 大きすぎる不確かさ | bracket の幅、wall と monotonic の不一致（`clock_reading_too_slow`）、不連続（`clock_discontinuity`） |
| OS の値が不正 | NaN、Infinity、0、負、小数、文字列、safe integer の外、undefined、bigint の wall、負の bigint、number や文字列の monotonic → `clock_sample_invalid`。例外 → `clock_source_threw` |
| test の clock を本番の readiness で拒否 | test の clock の grant は `NOT_VERIFIED`、本番の OS clock の grant は `VERIFIED`（HP-03-a の文言つき）。copy や look-alike は production reading ではない |
| 認可と nonce の退行 | 本物の reading でも、同じ nonce の再利用（`nonce_replayed`）、issuance より前の clock（`clock_before_issuance`）、high-water mark より後ろ（`clock_rollback_detected`）は拒否。本番の認可と `executeRuntimeValidation` は REFUSED |

本番の source の試験は、実際の wall clock と monotonic clock を二回読むだけ（値には依らず、範囲と単調性だけを検査する）。

既存の試験の更新（いずれも pin なし）:
- `stage2b-final-gate.test.ts`: `HOST_CLOCK_SOURCE_BOUND` が true になり、grant がないときの basis が変わった。
- `stage2b-readiness.test.ts`: `TRUSTED_CLOCK_AVAILABLE` が true になり、本番の認可の拒否の理由から `trusted_clock_absent` が外れた。

pin した二つの試験は変更なし（`7183ddaf…`、`0bb18d1a…`）。

**結果:**
- typecheck exit 0。
- `npm test`: node:test 926 pass（919 + boundary 1 + 新しい 6）、Vitest 371、generator 55。
- check 95、check.test 136、ci 136、b2-entry 155、test:b1 107 / 2 skipped。fail はすべて 0。
- `git diff --check` は問題なし。Policy は変更なし。

**mutation**（どれも試験が失敗した）:

| 変更 | 失敗した試験の数 |
|---|---|
| readiness の production reading の要求を外す | 2 |
| production reading の記録を外し、発行済みの reading を全部認める | 4 |
| wall の逆行の検査を外す | 2 |
| 不確かさの上限を外す | 2 |

## 3. 残る制限

1. **時計の正しさ（HP-03-a の前提のまま）:** 最初の読み取りより前から一定の量だけずれ、そのまま一貫している時計は検出できない。
   - run の間のずれは、registry の high-water mark が検出する。
   - 時計の正しさは、host と operator を信頼する前提に頼る。
2. **adapter の単位:** 本番の adapter は process で一つ。一度拒否すると、その process では読めなくなる（fail closed）。入口（WP6）は
   一つの run を一つの process で行う必要がある。
3. **本番の認可:** `authorizeRuntimeValidation`（本番）は clock を受け取らない。本番の reading を使う配線は WP6 で行う。
   - core（`authorizeRuntimeValidationCore`）は、試験のために発行済みの reading なら何でも受ける。
   - 本番で受けるかどうかは readiness の `trusted_clock` が決める。
4. **到達の範囲:** `host-clock-source.ts` は readiness から届く。package の entry からは届かない。
   - 隔離された B2 の module（`os-clock-timer.ts` など）とは違い、RV の経路で使うためのもの。
   - boundary の試験が、import する module を readiness だけに限っている。
5. **試験の時刻への依存:** 本番の source の試験は実際の時計を読む。非常に負荷の高い環境で二回の読み取りが 1000 ms を超えると失敗するが、
   その場合も fail closed の側に倒れる。

## 4. Human Review の要点

- **review の対象:** commit `214e5cf`（src 4 file、試験 4 file）。
- **受け入れ基準:**
  - typecheck と既存の試験が通り、新しい試験も通る。
  - Policy と pin した試験は変えていない。
  - 何も実行していない。本番の入口は REFUSED のまま。
  - 以上をすべて満たした。
- **確認してほしい点:**
  - `TRUSTED_CLOCK_AVAILABLE=true` にしても、本番の認可は鍵と operation の無効で REFUSED のままであること。
  - boundary の規則の変更（clock の token の許可、到達の範囲）は Verifier / 契約の変更にあたる。
- **前回からの未決:** HG-WP0-1〜3。
- **次の候補:** WP2（本番の VM 構成 writer）。ここで止めている。
