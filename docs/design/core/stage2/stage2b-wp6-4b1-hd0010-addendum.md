# Stage 2B WP6-4B1 — HD-0010 最終補正の追補（F-64B-6 の修正、F-64B-3 の動的検証、M-CP7 の訂正）

- 状態: 実装済み・検証済み。独立監査待ち。WP6-4B1 を CLOSED にはしていない。
- 結果の区分: 「synthetic」は注入した in-memory の fake と一時 directory での実行、「static」は source の文字列の検査、「NOT_RUN」は実行していないもの。synthetic の結果は production の Evidence ではない。
- 既存の文書（`stage2b-wp6-4b1-implementation.md`）は変更していない。誤りの訂正は本文書の §8 に書く。

## 1. HD-0010 の承認範囲

- 記録: `decisions/HD-0010.md`（人間の承認文を改変せずに記録。commit `cefeb17`。file の SHA-256 `80915ddb24bdd165271324c6192a6ae582003b611eb721313c8a84c8023da389`）。
- Implementation-Authorized: YES（HD-0010 の範囲だけ）。Execution-Authorized: NO。
- 変更を許された file: `src/runtime-validation-phase-b-driver.ts`、`test/stage2b-phase-b-driver.test.ts`、HD-0010 の記録、本追補。
- `prep-policy.json` の phase は `core-runner-runtime-validation-one-vm`、`productImplementationAuthorized: true`、`implementationAuthorizationScope: CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`（読み取りだけで確認。変更なし）。

## 2. Baseline と実装後の HEAD

| 区分 | Commit |
| --- | --- |
| Audited Baseline | `ca801f8f91dc5da853ef47eb212c1fc81def38ac`（作業の開始時に HEAD と `origin/review/stage2b-wp6-4b1` の両方と一致することを確認） |
| Human Decision | `cefeb17cbcb7e3ccf52fcbce7e52db7fa9c218e3`（HD-0010 の記録だけ） |
| Implementation | `33a84817fdc19dbbc7dec1eccc2cf8da5d903e3c`（Source 1 + Test 1） |
| Evidence | 本文書の commit |
| Branch | `review/stage2b-wp6-4b1`（local。`origin/review/stage2b-wp6-4b1` を追跡） |

- 実装の commit の blob の SHA-256 は、最終の mutation 実行と回帰の入力と同じ: driver `69a343bc90701773bb228297ac1b44b7dc7f27c3f0aa76e2d91816b5d1226cc6`、test `170f7d8bbd2b7c0fc7ac126e15b1f4c5ba79ef2163aa8c5a6554cea261c222ab`。

## 3. F-64B-6 の修正の前と後

### Source の差分（`src/runtime-validation-phase-b-driver.ts`、+6 / -2。`…` は変更のない部分の省略）

```diff
-  if (typeof input.clock !== 'function' || typeof input.ledger?.read !== 'function' || typeof input.resourceId !== 'string') return fail('driver_input_invalid');
+  if (typeof input.clock !== 'function' || typeof input.ledger?.read !== 'function' || typeof input.resourceId !== 'string' || typeof input.image !== 'string') return fail('driver_input_invalid');
+  // HD-0010 (F-64B-6): the driver renders the configuration only for the image Phase A bound for this lease. An exact
+  // string comparison before any effect; it proves nothing about the image content, whose identity and digest stay
+  // with checkPhaseBHostBinding at S4 and S7.
+  if (input.image !== hb.imagePath) return fail('image_not_host_binding');
   LEASES_WITH_DRIVER.add(input.lease as object);
-  const d: DriverState = { …, image: input.image,
+  const d: DriverState = { …, image: hb.imagePath,
```

- 照合の位置は、既存の nonce・runId の照合の後で、`LEASES_WITH_DRIVER.add`、S3 の permit、`RvLimaTransport.forTestLease` より前。
- 拒否のとき、S3 の permit の要求、driver の登録、transport の生成、writer の束縛、構成の公開、backend の操作のどれも起きない（§4 の T-G3b-1 で確認）。
- `d.image` は host binding の値なので、照合を外しても構成は host binding の image からしか作られない（M-F6a で確認）。
- path の文字列の一致は、image の内容の証明ではない。image の file の identity と SHA-256 は、今までどおり S4・S7 の `checkPhaseBHostBinding` が確かめる。begin は file を読まない。新しい authority、export、file I/O は加えていない。

### 修正の前の到達（実測、synthetic）

- 方法: 最終の test file を、baseline の driver（`git show ca801f8:…`、SHA-256 `809bba8c78469ed6920e9cd338ebad0db0b0e73734132b7c888a13c34939e11d`）に一時的に差し替えて実行し、修正版（SHA-256 `69a343bc…26cc6`）に戻して一致を確かめた。修正前の状態は commit していない。
- 結果: driver の test 27 件のうち 26 件 PASS、T-G3b-1 が FAIL。実際の到達は次のとおり（予測どおり）。

```
{ begin: 'ok', s4: 'SUCCEEDED', s6: 'SUCCEEDED', s7: 'host_binding:published_config_digest_mismatch', s7Commands: 0, published: 'B', create: false, state: 'CLEANUP_ONLY' }
```

| 項目 | 実測 |
| --- | --- |
| Image A（host binding） | `leaseHostBindingView(lease).imagePath === x.image`（T-G3b-1 の最初の照合） |
| Digest A（admission） | `admission.vmConfigDigest === binding(A).digest` |
| Image B（driver の入力） | `x.imageB` |
| Digest B（S6 の公開） | `published: 'B'`（`publishedConfigOfLease(lease).digest === binding(B).digest`） |
| S6 | SUCCEEDED |
| S7 | Gate 1 が `published_config_digest_mismatch` で拒否。S7 の command 0 件、create なし |

- 修正の前に、途中の版の test でも一度実行した（`s7Commands` の欄がない以外は同じ到達）。

### 修正の後（実測、synthetic）

- 同じ入力が begin で拒否される: `{ begin: 'image_not_host_binding', published: 'none', s7Commands: 0, create: false, state: 'EXECUTION' }`。

## 4. Test の一覧と結果

| Test | 内容 | 修正前 | 修正後 |
| --- | --- | --- | --- |
| T-G3b-1 | image B は begin で拒否される。副作用がないこと: fake の command 0 件、`configs` に `.yaml` なし、lease の `completed` が空、writer が束縛されていない、同じ lease が image A で begin できる（S3 の permit を要求しておらず、driver も登録していない）、別の run の admission とこの lease は拒否、image が文字列でなければ `driver_input_invalid` | FAIL（§3 の到達） | PASS |
| T-G3b-2 | lease の API を直接使い、digest B を公開した状態で S7 の host-binding の検査が `['published_config_digest_mismatch']` を返し、lease が CLEANUP_ONLY になる（driver を使わない下位の経路） | PASS | PASS |
| T-G3b-3 | image A と、image B の binding の writer: S6 が `step_failed`（writer が text を拒否）、S7 は `not_published`、何も書かれない | PASS | PASS |
| T-G3c | S6 の後に公開済み構成を変える（内容の追記、同じ内容での差し替え、削除）。照合の順は、create なし → file を driver が書き直していない → S7 の command なし → CLEANUP_ONLY → rule `host_binding:published_config_changed` | PASS | PASS |
| T-G2 | evidence（host binding と admission）の digest が backend の binding と違う: S4 で `backend_config_not_bound_to_host_binding`、create なし、S7 の command なし | PASS | PASS |
| 既存の正常系（positive ほか driver の 22 件） | 変更なし | PASS | PASS |

| 範囲 | 件数 | 結果 |
| --- | --- | --- |
| `stage2b-phase-b-driver.test.ts` | 27（22 + 5） | 修正前 26 PASS / 1 FAIL、修正後 27 PASS / 0 FAIL / 0 SKIP |
| `stage2b-*.test.ts` + `boundary.test.ts` | 287 | 287 PASS / 0 FAIL / 0 SKIP（exit 0） |

- 既存の test への影響: driver の test の既存の 8 箇所の begin は host binding と同じ image を渡しており、結果は変わらない。MG5 の 3 件の拒否も、照合より前の検査で決まるので変わらない。
- `world()` の option（`writerImage`、`evidenceDigest`）は省略時に今までどおり動く。`scenario()` は各段の結果を 1 つの値にまとめる test の helper。

## 5. Mutation Matrix

### 方法と復元の検査

- 実行器: `/tmp/wp64/hd10/run.mjs`、定義: `/tmp/wp64/hd10/defs.mjs`（repository の外。commit しない）。mutation を 1 件ずつ当て、`stage2b-*.test.ts` と `boundary.test.ts` を実行し、memory 上の copy から戻す。
- 復元の対象は、定義が変える file の和集合を含む 9 file。定義の file が対象外なら実行の前に止まる。
- mutation の前ごとに 9 file の SHA-256 が baseline と同じことを確かめ、戻した後に再び確かめる。違えばそこで止まる。
- 最終の実行（最終の test file に対して 20 件）: 20 / 20 が `restored=true`。実行の後の 9 file の SHA-256 は baseline と完全に一致。さらに git で独立に確かめ、driver 以外の 8 file は HEAD と同一、driver は修正版の SHA-256 と同じだった。
- 結果の欄の「実測」は、各 mutation の test の出力の全文から抜き出した値。Sandbox が直前に書いた file の古い内容を返したことが 1 回あり（F-64B-8）、抜き出しは 2 回行って一致を確かめた。

| File | Baseline の SHA-256（mutation の前後で一致） |
| --- | --- |
| `src/runtime-validation-lease.ts` | `6a2ea901293a858fe57bd1ceaf28fc362662f65d271fa789f4c098eee1874e3b` |
| `src/runtime-validation-entry.ts` | `2c87e4b1faee1091f141e2527835215d0334398055c7aaa45c34998372df64b2` |
| `src/runtime-validation-readiness.ts` | `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| `src/runtime-validation-host-binding.ts` | `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| `src/runtime-validation-rv-transport.ts` | `ecdfc2aeabc8e54ea0812b8065f4e27dd7f2a9fa468a0649df809054ecd26fbb` |
| `src/runtime-validation-config-writer.ts` | `8c99982d02e0c1c68955f9def471b560a3886b044c23ecb8048c9ebd97c10bb8` |
| `src/runtime-validation-phase-b-driver.ts` | `69a343bc90701773bb228297ac1b44b7dc7f27c3f0aa76e2d91816b5d1226cc6` |
| `src/testing/rv-transport-for-tests.ts` | `1e05a1d80bdacef73ac6cbfc68e9b81e9f89b3f5df63c9426cd5376bd5fd71b4` |
| `src/lima-backend.ts` | `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c` |

### 判定の決め方

- DETECTED（動的）: synthetic な test が失敗し、その scenario で対象の gate または条件に実際に到達して、弱めたことで結果が変わったもの。
- 別の gate が先に拒否しただけで、対象の gate に届いていないものは、対象について DETECTED にしない。
- 「到達の確認」と書いた mutation は、対象の gate の前の規則を外して、対象の gate が拒否することを示すためのもの。
- EQUIVALENT: test が対象の差を観測できず、source と実行できる制御の流れから、その差が結果に出ない理由を示せるもの。

### 単独 mutation（9 件）

| ID | 変更箇所 | 対象 | 実際に届いた gate / 実測 | 拒否した規則 | 判定 | 区分 |
| --- | --- | --- | --- | --- | --- | --- |
| M-G3a | driver Gate 3: `pub.vmName !== d.vmName \|\|` を削除 | Gate 3 (a) | 全 test PASS | — | EQUIVALENT | 根拠は下 |
| M-G3b | driver Gate 3: `pub.digest !== admission.vmConfigDigest \|\|` を削除 | Gate 3 (b) | 全 test PASS | — | EQUIVALENT | 根拠は下 |
| M-G3b′ | entry: `published_config_digest_mismatch` を削除 | Gate 1（公開済み digest） | T-G3b-2 が `[]` を受け取る（規則に届いて結果が変わった） | なし（拒否されない） | DETECTED | 動的 |
| M-G3c | driver Gate 3: `\|\| readBack !== pub.digest` を削除 | Gate 3 (c) | 全 test PASS | — | EQUIVALENT | 根拠は下 |
| M-G3c0 | entry: `published_config_changed` を `[]` に | Gate 1（公開済み構成の変更）。Gate 3 (c) への到達の確認 | MG1b の rule が `published_config_mismatch`（Gate 3 (c) が拒否）。T-G3c は lease の state が `EXECUTION` で失敗（Gate 3 は lease を縮めない。F-64B-7）。CP3・CP4 も失敗 | Gate 3 `published_config_mismatch` | DETECTED | 動的 |
| M-G2a | driver: Gate 2 の呼び出しと return を削除 | Gate 2 | 失敗は boundary R-D2 と MG2 / MG3（どちらも static）だけ。T-G2 は S4 で拒否され、Gate 2 に届かない | — | DETECTED | **static のみ** |
| M-G2h | host-binding: `backend_config_not_bound_to_host_binding` を削除（S4・S7・S10） | Gate 1（backend の binding の digest） | HB6 と T-G2 が失敗。T-G2 の実測は `s4: 'SUCCEEDED'`、`s6: 'SUCCEEDED'`、`s7: 'host_binding:published_config_digest_mismatch'`、create なし | Gate 1 `published_config_digest_mismatch` | DETECTED | 動的 |
| M-F6 | driver: 修正をすべて戻す（照合、`typeof image`、`image: input.image`） | F-64B-6 | T-G3b-1 の実測が §3 の修正前の到達と完全に同じ | Gate 1 `published_config_digest_mismatch` | DETECTED | 動的 |
| M-F6a | driver: 照合の行だけを削除（`d.image` は host binding のまま） | F-64B-6 の照合 | T-G3b-1: `s6: 'step_failed'`、`s7: 'not_published'`、`published: 'none'`、create なし | writer の text の規則（S6） | DETECTED | 動的 |

### 複合 mutation（11 件）

| ID | 変更箇所 | 対象 | 実際に届いた gate / 実測 | 拒否した規則 | 判定 | 区分 |
| --- | --- | --- | --- | --- | --- | --- |
| M-G3a0 | driver S6: 公開の path を `prc-eeeeeeeeeeeeeeee.yaml` にし、`recorded.vmName === d.vmName` を削除（Gate 3 はそのまま） | Gate 3 (a) への到達の確認 | positive の S7 が `{ ok: false, rule: 'published_config_mismatch' }`。Gate 1・2 を通り、Gate 3 に届いた（(b)・(c) は成り立つので、拒否したのは (a)）。他に 13 件の test が失敗 | Gate 3 (a) | DETECTED | 動的 |
| M-G3a+ | M-G3a0 + M-G3a | Gate 3 (a) を弱める | positive の S7 が `step_failed`。Gate 3 を通り、backend の write で writer の verify が path の違いで FAILED → `config_write_failed`。create は発行されない（default の fake の create は exit 0 なので、発行されていれば SUCCEEDED になる。直接の照合ではなく推論） | writer の verify（`file !== pub.path`） | DETECTED | 動的 |
| M-G3b+ | M-G3b + M-G3b′ | Gate 3 (b) + Gate 1 の digest | T-G3b-2 が `[]`（Gate 1 の成分）。修正の後は driver の経路でこの状態に届かないので、Gate 3 (b) の成分は M-F6+G3b+ で確かめる | なし（T-G3b-2） | DETECTED（Gate 1 の成分だけ） | 動的 |
| M-F6+G3b | M-F6 + M-G3b | 修正前の経路での Gate 3 (b) | T-G3b-1 の実測は M-F6 と同じ。Gate 1 が先に拒否し、Gate 3 (b) に届かない | Gate 1 `published_config_digest_mismatch` | EQUIVALENT（Gate 3 (b) について） | 根拠は下 |
| M-F6+G3b′ | M-F6 + M-G3b′ | 修正前の経路での Gate 3 (b) への到達の確認 | T-G3b-1: `s7: 'published_config_mismatch'`、create なし、state `EXECUTION`（F-64B-7）。T-G3b-2 も失敗 | Gate 3 (b) | DETECTED | 動的 |
| M-F6+G3b+ | M-F6 + M-G3b + M-G3b′ | 修正前の経路で Gate 3 (b) を弱める | T-G3b-1 は「create なし」を通り、「S7 の command なし」で失敗（実測 1 件。S7 の permit の下で backend の listing だけ）。backend が作る image A の text を、image B の binding の writer が拒否 | writer の text の規則（S7 の verify） | DETECTED | 動的 |
| M-G3c+ | M-G3c + M-G3c0 | Gate 3 (c) を弱める | MG1b の rule が `step_failed`。T-G3c は「create なし」「file は書き直されていない」を通り、「S7 の command なし」で失敗（実測 `[{ op: 'list', result: 'EXITED_0' }]`）。writer の verify の読み戻しが違うので FAILED | writer の verify（`publishedDigest`） | DETECTED | 動的 |
| M-G2a+ | M-G2a + M-G2h | Gate 2 の省略（backend の digest の規則もない状態） | T-G2 の実測は M-G2h と同じ（S7 で Gate 1 の公開済み digest が拒否）。Gate 2 に届く前に拒否された | Gate 1 `published_config_digest_mismatch` | SURVIVED（Gate 2 について。弱めた差は観測されない。M-G2a++ で検出） | 動的 |
| M-G2r+ | M-G2h + M-G3b′（Gate 2 はそのまま） | Gate 2 への到達の確認 | T-G2: `s7: 'vm_creation_binding:vm_config_not_bound_to_admission'`、create なし、state `EXECUTION`（F-64B-7） | Gate 2 | DETECTED | 動的 |
| M-G2a++ | M-G2r+ + M-G2a | Gate 2 を弱める | T-G2: `s7: 'published_config_mismatch'`、create なし | Gate 3 (b) | DETECTED | 動的 |
| M-G2-all | M-G2a++ + M-G3b | admission の digest を見る 4 規則をすべて外す | T-G2 が「create なし」で失敗（実測 `true`）。fake に create が届いた | なし | DETECTED | 動的 |

### 集計（実際の ID 一覧 20 件から数えた）

| 判定 | 件数 | ID |
| --- | --- | --- |
| DETECTED（動的） | 14 | M-G3b′、M-G3c0、M-G2h、M-F6、M-F6a、M-G3a0、M-G3a+、M-G3b+（Gate 1 の成分だけ）、M-F6+G3b′、M-F6+G3b+、M-G3c+、M-G2r+、M-G2a++、M-G2-all |
| DETECTED（static のみ） | 1 | M-G2a |
| EQUIVALENT | 4 | M-G3a、M-G3b、M-G3c、M-F6+G3b |
| SURVIVED | 1 | M-G2a+ |
| NOT_EXECUTED | 0 | — |

- 単独 9 件、複合 11 件。HD-0010 の準備で提案した 8 件と M-F6・M-F6a はすべて含む。
- 準備の後に、到達の確認として M-G3a0、M-G3c0、M-G2h、M-G2r+、M-G2-all を加えた。どれも、対象の gate に届いたことを示すため、または後ろに防御がないことを示すための mutation で、件数を合わせるためのものではない。

### EQUIVALENT の根拠（source と制御の流れ）

- **M-G3a（Gate 3 (a)）:** 修正の後も前も、`pub.vmName !== d.vmName` の状態は driver の経路で作れない。
  - `d.vmName` は begin で `vmNameFor(resourceId)` として決まり、変わらない。
  - S6 の公開の path は `${hb.configDir}/${d.vmName}.yaml` で、S6 は `recorded.vmName === d.vmName` のときだけ SUCCEEDED になる。
  - 公開は writer ごと・lease ごとに一度だけ（`PUBLISHED_ONCE`、`LEASES_WITH_WRITER`）で、`publishPhaseBForTests` の中の bind と write の間に await がない。
  - この 2 つを外して状態を作ると（M-G3a0）Gate 3 (a) が拒否し、さらに (a) を外すと（M-G3a+）writer の verify が拒否する。
- **M-G3b（Gate 3 (b)）:** 修正の後は、公開済みの digest が admission の digest と違う状態を driver の経路で作れない。
  - begin が `image === hb.imagePath` を要り、S6 の text は `render(hb.imagePath)` になる。
  - writer は text が `render(binding.imagePath)` と同じときだけ書く。rendering は path を `location` に含むので、writer の binding の image は host binding の image と同じになる。
  - admission の digest は host binding の digest と同じ（entry の admission で `hb.vmConfigDigest !== readiness.vmConfigDigest` を拒否、`admission.vmConfigDigest = readiness.vmConfigDigest`）。
  - host binding の digest が rendering の digest と違う TEST の evidence では、S4 の Gate 1（`backend_config_not_bound_to_host_binding`）が拒否する（T-G2）。
  - 修正を戻した経路では、Gate 3 (b) に届いて拒否し（M-F6+G3b′）、弱めると writer が拒否する（M-F6+G3b+）。
- **M-G3c（Gate 3 (c)）:** Gate 1 の `published_config_changed` は、同じ writer の `publishedDigest(pub.path)` と同じ `pub.digest` を比べる。
  - Gate 1・Gate 2・Gate 3 の間に await はなく、同じ同期処理の中にある。
  - 2 つの照合の間に file が変わるのは、別の process が同時に書く場合だけ。決定的な合成の test では作れない（O-1 の TOCTOU）。
  - Gate 1 の規則を外すと Gate 3 (c) が拒否し（M-G3c0）、両方を外すと writer の verify が拒否する（M-G3c+）。
- **M-F6+G3b（修正前の経路での Gate 3 (b)）:** Gate 1 の `published_config_digest_mismatch` は `pub.digest` を host binding の digest と比べ、Gate 3 (b) は同じ `pub.digest` を admission の digest と比べる。
  - 上のとおり 2 つの digest は admission のときに一致が確かめられ、変わらないので、2 つの照合は同じ結果になる。
  - Gate 1 が先にあるので、Gate 3 (b) を外しても結果は変わらない。

### SURVIVED の理由（M-G2a+）

- T-G2 の状態では、Gate 2 の `vm_config_not_bound_to_admission`（backend の binding の digest と admission）と、Gate 1 の公開済み digest の規則（公開済みの digest と host binding）が、どちらも不一致になる。Gate 1 が先に拒否するので、Gate 2 を外した差は観測されない。
- 2 つの規則が常に同じ結果になるとは示していない。writer の binding と backend の binding が違う状態では比べる値が違うので、EQUIVALENT にはしない。その状態では backend の `createTrialVm` の `instanceConfigBindingRules` が後ろの防御になる（static な読み。この組み合わせの mutation は実行していない）。
- Gate 1 の規則も外した M-G2r+ で Gate 2 に届いて拒否することを、M-G2a++ で Gate 2 を外したときに Gate 3 (b) が拒否することを確かめた。

### 残るリスク

- admission の digest の不一致を拒否するのは、Gate 1 の 2 規則、Gate 2、Gate 3 (b) の 4 つだけ。backend、RV transport、writer は admission の digest を見ない（M-G2-all で create が fake に届いた）。この 4 つの規則のうち 1 つでも残れば拒否される。
- Gate 2 の production 専用の規則（`config_writer_not_approved`、`backend_not_real_transport`）を確かめる層は他にない。begin が production の admission を拒否し（`admission_not_test`）、production の lease の発行者もないので、WP6-4B1 では到達しない。production の admission は test で作れないので NOT_RUN。WP6-4B2 では必須の gate。
- Gate 1 より後の driver の拒否（Gate 2、Gate 3、Gate 4）は lease を縮めない（F-64B-7）。

## 6. static のみと動的の区別

- 動的: §5 の DETECTED（動的）14 件と SURVIVED 1 件、§4 の test すべて（synthetic）。
- static のみ: M-G2a（Gate 2 の呼び出しの順序と return の存在。boundary R-D2、MG2 / MG3）。Gate 2 の呼び出しの削除は、T-G2 の状態では S4 で拒否されて Gate 2 に届かないため、動的には検出されない。Gate 2 の条件が生きていることは M-G2r+ と M-G2a++ で動的に確かめた。
- NOT_RUN: Lima・VM・guest・network・実 OS process、production の authority、production の admission、Gate 2 の production 専用の規則の拒否の経路、writer と backend の binding が違う状態での M-G2a+ の組み合わせ。

## 7. Equivalent の根拠

§5 の「EQUIVALENT の根拠」を参照。どれも、test が PASS したことではなく、到達できる状態と、別の独立した規則から判定した。

## 8. M-CP7 の誤った等価の判定の訂正

- `stage2b-wp6-4b1-implementation.md` §5（`ca801f8` の版）は、M-CP7（entry の `published_config_digest_mismatch` と `published_config_not_in_bound_dir` の削除）を等価とし、「この 2 規則だけが拒否する状態を、今の constructor では作れない」と書いた。**digest の規則について、この記述は誤りだった。**
  - 修正の前は、driver の経路でその状態に到達した（§3 の実測: S6 で digest B が公開され、S7 で Gate 1 の digest の規則が拒否）。
  - 修正の後も、lease の API を直接使えばその状態を作れる（T-G3b-2）。digest の規則を消す M-G3b′ は T-G3b-2 が検出する。等価ではない。
- `published_config_not_in_bound_dir` の部分は、この作業では判定していない。前の版の等価の主張は取り下げ、未判定とする（その mutation は実行していない）。
- 前の版の文書は書き換えず、本節を訂正とする。

## 9. SHA-256 の復元の Evidence

§5 の「方法と復元の検査」と表を参照。加えて次のとおり。

- 修正前の到達の実行では、driver を baseline の版（SHA-256 `809bba8c78469ed6920e9cd338ebad0db0b0e73734132b7c888a13c34939e11d`）に一時的に替え、実行の後に修正版（`69a343bc…26cc6`）に戻して SHA-256 の一致を確かめた（`restored_fixed`）。
- 最終の確認: `git diff --quiet HEAD` で、driver 以外の 8 file が HEAD と同一。driver の SHA-256 は commit した blob と同じ。

## 10. 回帰の結果（実装の commit の直前、`/tmp/wp64/regress.sh hd10`）

| Command | 終了コード | 結果（実測） |
| --- | --- | --- |
| `npm run typecheck` | 0 | OK（tsc。lint と build の script は repository にない） |
| `npm test` | 0 | runner-controller ほか 1118 件 PASS / 0 FAIL / 0 SKIP、vitest 371 / 371、candidate-generator 55 / 55 |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 PASS |
| `node --test tools/b2-entry/test/` | 0 | 155 PASS |
| `npm run test:b1` | 0 | 109 件（107 PASS、2 SKIP: Kiro の Sandbox が socket の待ち受けを拒否するため。既存の baseline と同じ。NOT_RUN） |
| `git diff --check` | 0 | 問題なし |

- 環境: macOS（darwin）、zsh、Node.js v26.8.1、Kiro の Sandbox の中（外への network は拒否される）。対象: repository 全体。
- 実行前の確認: どの command も、注入した fake、一時 directory、静的な検査だけを使う。Lima、VM、guest、network、production private root には触れない（これまでの回帰と同じ command）。
- `npm test` は `ca801f8` の 1113 件から 5 件増えた（HD-0010 の test）。baseline 由来の失敗はなかった。vitest の既知の flaky も起きなかった。

## 11. Source の差分

- §3 の差分だけ（`git diff --stat ca801f8 33a8481`: driver +6 / -2、test +129 / -8）。
- `git diff --name-only ca801f8 HEAD`（本文書の commit の前）: `decisions/HD-0010.md`、`src/runtime-validation-phase-b-driver.ts`、`test/stage2b-phase-b-driver.test.ts`。

## 12. 未解決の指摘

| ID | 状態 | 内容 |
| --- | --- | --- |
| F-64B-1 | 緩和済み（独立監査で許容） | entry の S7 の公開済み構成の照合は、束縛された writer のときだけ評価する。変更なし |
| F-64B-2 | 修正済み（手順） | 復元の対象の入れ忘れ。HD-0010 の実行器は、定義が変える file が復元の対象にないと実行の前に止まり、不一致では次の mutation に進まない |
| F-64B-3 | 緩和済み（P2 を提案） | Gate 3 の (a)・(b)・(c) と Gate 2 の digest の規則に、到達の確認と弱めたときの検出を動的に加えた（§5）。Gate 2 の呼び出しの順序と production 専用の規則は static のみ・NOT_RUN のまま |
| F-64B-4 | 未解決（情報） | 等価の判定は他の規則に依る。§5 の 4 件の根拠のどれかの規則が変わると等価は成り立たない |
| F-64B-5 | 未解決（情報） | `create.length === 0` を NOT_ISSUED とみなすのは、gate が slot を消費した command を必ず記録することに依る（変更なし） |
| F-64B-6 | **修正済み** | `33a8481`（§3） |
| F-64B-7（新規） | 未解決（P3） | Gate 1 より後の driver の拒否（Gate 2、Gate 3、Gate 4）は lease を CLEANUP_ONLY に縮めない（M-G3c0、M-F6+G3b′、M-G2r+、M-G2a++ で `EXECUTION` を観測）。今の source の既知の状態では Gate 1 が先に拒否するので到達しない。fail closed の性質は呼び出しごとには保たれるが、Gate 1 の拒否と扱いが揃っていない。HD-0010 の要求に含まれないので変更していない |
| F-64B-8（新規） | 手順（情報） | Sandbox が直前に書いた file の古い内容を返したことが 1 回あった（結果の抜き出しの 1 行）。抜き出しを 2 回行って照合し、file の完全性は git で独立に確かめた |
| N-B7、N-B8、N-B9 | 未解決 | 変更なし |
| M-CP7 の directory の規則 | 未判定 | §8 |
| O-1、O-2、O-9、F-64-2、HDR-07、HDR-31、HDR-35 | 未解決 | 変更なし |

## 13. Production Authority の境界

| 確認 | 結果（実測） |
| --- | --- |
| 変更した file | `git diff --name-only ca801f8` が HD-0010、driver、driver の test だけ（本文書の前） |
| Policy | `prep-policy.json` の SHA-256 `24366323…701755`、`ca801f8` と同一 |
| pin 済みの test | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts` が保存値と一致、`ca801f8` と同一 |
| production flag | `graph.mjs` の HEAD と作業木の flag の一覧が同一（11 件） |
| `index.ts`、export | `ca801f8` と同一、export 236 |
| 他の src | driver 以外の `packages/runner-controller/src` が `ca801f8` と同一（B2 の module を含む） |
| import graph | index の closure 45、循環は既存の 2 つ |
| driver の TEST の範囲 | boundary R-D3（package entry から届かない）と R-D5（production・evidence・acceptance・measured の語がない、origin は TEST）が PASS。begin の production の admission の拒否（`isProductionAdmission`）は残っている |

## 14. WP6-4B1 CLOSED の推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-4B1 CLOSED | **GO を推奨**（独立監査で、本文書と commit の差分を確かめた後）。条件: F-64B-7（P3）と §12 の未解決を開いたまま受け入れること |
| F-64B-3 | P2 への引き下げを推奨 |
| Production Authority、WP6-4B2、Production Execution | **NO-GO** |

- WP6-4B1 を CLOSED にはしていない。最終の判断は独立監査が行う。
