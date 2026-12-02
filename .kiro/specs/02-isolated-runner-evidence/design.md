# Task B 設計: Isolated Runner / Evidence Acquisition Layer（Design Closure）
状態: **DESIGN_APPROVED**（2026-11-02、人間の最終レビュー DESIGN_REVIEW = PASS_PENDING_DOCUMENT_UPDATE の反映）。semantic open questionは0件（§16）。B1の実測で方式・数値を選ぶ項目は§16.3で管理し、B1で解決済みの項目は `RESOLVED_B1`、未解決の項目は `PENDING` として区別する。Kiro（agent）の推奨と人間の決定を混同しない。
Task B Product Implementation: NOT_AUTHORIZED（現在のphaseは `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY` で、B2 Entry ClosureのPREPだけ。§16.4）。製品コードは作らない。B1ではLima v2.2.1と固定したUbuntu imageを、専用のhomeで取得・利用した（Human承認のscope `TASK_B_B1_ISOLATION_PROOF_ONLY`。system-wideのinstallはしていない）。

| 項目 | 状態 |
|---|---|
| Task B Design | DESIGN_APPROVED（semantic OQ 0件） |
| Task B Product Implementation | NOT_AUTHORIZED |
| Isolation backend | Lima＋VZ: APPROVED_WITH_LIMITATIONS（B1で実機導入・実測済み）。Trial Model: FRESH_VM_PER_TRIAL。Apple `container`: SECONDARY_CANDIDATE（未導入、probeしていない）。§1の観測は2026-11-02時点の履歴 |
| Final Isolation Backend | APPROVED_WITH_LIMITATIONS（Human Decision、2026-11-04。Required limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`） |
| Real isolation tests | B1 PASS（harness `726ecf5`、Evidence commit `e85781b`。TB-ACC-01〜10、27、32、B1-C / D / F / G） |
| Task A Pure Verifier | COMPLETE（意味は変えない） |
| Measured Verification | DISABLED |
| B1 Isolation Proof / Trial Model / B2 | B1 ACCEPTED / `FRESH_VM_PER_TRIAL` / B2 NOT_AUTHORIZED |
| B2 Entry Closure（§16.4） | PREP AUTHORIZED（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`、2026-11-04）。Actual Host Probe: NOT_AUTHORIZED。B2 Product Implementation: NOT_AUTHORIZED |

根拠: baseline v1.0（SEC-01〜10、R/E）、v1.1（ADR-01〜03、§3、§4.1、§4.2、§5 EXP-01、§6 タスク群B）、Task A Spec（requirements.md §1・§3、design.md §4・§5、`packages/verifier-core/src/contracts/artifacts.ts`）。

## 1. Environment preflight（観測だけ。2026-11-02）
install・downloadはしていない。Kiroのagentの実行はOSのSandboxの内側で、観測の範囲はその制約を受ける（PATHと既知のinstall先だけを確認した）。
| 項目 | 観測 |
|---|---|
| OS / kernel | macOS 26.6.2（build 25G83）、Darwin 25.6.0 |
| CPU | arm64、Apple M5、10 core |
| Memory | 32 GiB（hw.memsize 34359738368） |
| Disk（作業volume） | 926 GiB中、空き 792 GiB |
| Hypervisor | `kern.hv_support=1`。Hypervisor.framework・Virtualization.frameworkが存在 |
| Node / npm（開発用） | Node v26.8.1、npm 11.19.0（開発用。製品のruntimeはNode.js 26.13.0 LTS、Linux arm64に固定する。§8.4） |
| limactl / lima | 見つからない |
| docker / Docker.app | 見つからない |
| podman / Podman Desktop | 見つからない |
| colima | 見つからない |
| qemu-system-aarch64 | 見つからない |
| Apple `container` CLI | 見つからない |
| vfkit / tart / krunvm / nerdctl / OrbStack / UTM | 見つからない |
| `sandbox-exec`（Seatbelt） | `/usr/bin/sandbox-exec` が存在（Appleは非推奨として扱っている） |
| Homebrew | `/opt/homebrew/bin/brew`（Homebrew 7.0.1）が存在 |
| Swift toolchain | `/usr/bin/swift`、`swiftc`（Command Line Tools） |

観測から言えること: 現在このmachineで、そのまま使えるLinux VM・container基盤は無い。どの候補（A・B・D）も、installとLinuxのimageの取得（network、人間の承認）が必要。候補Cだけはinstallなしで動くが、隔離が弱い（§2）。

## 2. Isolation backendの比較
評価: ◎強い ○十分 △条件付き ×不十分。「現機」はこのmachineで今すぐ使えるか。
| 観点 | A. 使い捨てLinux VM（Lima、vz） | B. Linux VM＋container runtime（Lima＋containerd、Colima、Podman machine） | C. ホストのprocess＋OS Sandbox（sandbox-exec） | D. Apple `container`（containerごとの軽量VM） |
|---|---|---|---|---|
| ホストfilesystemの保護 | ◎ VM境界。ただしLimaの既定はhomeをread-onlyでmountするため、mountを無効にして確かめる必要がある | ◎ VM境界＋containerのmount namespace（同じ注意） | △ 同じkernel・同じuser。Seatbeltのprofileの漏れがそのまま漏洩になる | ◎ containerごとのVM。明示したmountだけ |
| 認証情報の隔離 | ◎ 環境変数・fileはVMへ渡さなければ届かない | ◎ | × 同じuserのKeychain・file・環境を拒否し切る必要がある | ○ registryの認証にKeychainを使う（image取得時だけ） |
| Networkの隔離 | ○ user-mode networkはguestからホストへ届く経路がある。guest内のfirewallと実行単位のnetwork namespaceで遮断し、確かめる必要がある | ◎ container `--network none` または遮断用のnetwork＋VM内firewall | △ Seatbeltでsocketを拒否できるが、確かめにくい | △ vmnet。networkなしの実行と遮断の観測ができるかは未確認 |
| ホストsocketの隔離 | ○ agent転送・port転送を無効にすれば届かない。gateway経由のloopbackを遮断する必要がある | ○ 同左。containerへsocketをmountしない | × unix socketはfilesystemの規則に依存 | ○ 未確認 |
| Processの隔離 | ◎ 別kernel | ◎ 別kernel＋PID namespace | △ 同じkernel、同じuser | ◎ 別kernel |
| 回収の確実さ | ○ VMの削除で一括回収。Runnerの強制終了後はrecoveryが要る | ○ 同左＋containerの削除 | △ process groupの回収。fileの残りは自前で消す | ○ containerの削除。launch agentが残る |
| 資源の制限 | ○ VMのCPU・memory・disk＋guest内のcgroup v2 | ◎ cgroup v2（cpu・memory・pids）、tmpfsの大きさ | × memory・process数をmacOSで確実に制限しにくい | ○ CPU・memoryはある。process数・diskは未確認 |
| 再現性 | ◎ imageをdigestで固定 | ◎ VM image＋container imageをdigestで固定 | △ ホストの状態に依存 | ◎ OCI imageをdigestで固定 |
| macOS arm64 | ◎（vz、Apple silicon） | ◎ | ◎ | ◎ macOS 26が対象 |
| 導入の手間 | △ Homebrewでinstall、Linux imageの取得 | △ Aに加えてcontainerの構成 | ◎ 不要 | △ installと初期化（launch agent） |
| 依存の量 | △ Lima（Go製の単体binary）＋image | × A＋containerd・CNI・image | ◎ なし | △ CLI＋launch agent群＋kernel・image |
| 起動時間 | △ VMの起動に数十秒程度（実測していない） | △ VMは同左、containerは短い | ◎ ms | ○ 公称でcontainerごとに1秒未満（実測していない） |
| 監査のしやすさ | ○ 設定はYAMLで宣言 | ○ | × Seatbeltのprofileは非公開の仕様 | △ XPC・launchdに分散 |
| Kiroweenのdemo | ○ | △ 部品が多い | ◎ だが安全の主張ができない | ○ |
| 現機 | 未導入 | 未導入 | 利用可 | 未導入 |

結論:
- Cだけでは足りない（v1.1 ADR-03「通常の子プロセス実行を、確認なしで安全なSandboxと扱わない」）。Cはdemo・開発用にも、安全の主張をする用途には使わない。
- **Human Decision（OQ-B-01）: Lima＋VZをv1のPRIMARY CANDIDATEとして承認。** FINAL BACKEND APPROVALではない。B1の実際のbackendのprobeでTB-ACCを実測した後に最終採用する。B1で最初にinstall・probeするbackendはLimaだけ。
- **Apple `container` はSECONDARY CANDIDATE。** 現段階ではinstallしない。Limaが次のいずれかを満たせない場合にだけprobeの候補になる: filesystemの隔離、host mountが無いこと、networkの隔離、認証情報・socketの隔離、回収、資源の制限、許容できる起動・実行時間。利用する場合も、host mountがあるmodeを無条件に隔離境界として採用しない。
- VMの中の実行単位はroot所有のRunner Agent＋Linux namespace＋cgroup v2＋unprivilegedな対象process（§3.1、Human Decision OQ-B-03）。VMの粒度は§3.1の実測に基づく決定規則（Human Decision OQ-B-02）。

採用の前提として確かめること（B1のprobe、EXP-01）: §5.4のLimaの必須条件が実際のinstanceで効いていること（TB-ACC-32）、実行単位から外部・ホストのloopback・gateway・LANへ届かないこと（TB-ACC-04）、試行の間に書き込み状態が残らないこと（TB-ACC-03）、VMの削除で全て消えること。確かめられなかった条件は「未確認」として記録し、未信頼のコードの実行を広げない。

## 3. 構成と信頼境界
```
Host (macOS)                                  Disposable Linux VM（側ごと・runごと）
┌───────────────────────────────┐            ┌──────────────────────────────────────────┐
│ Runner Controller（CLI）       │  control   │ Runner Agent（guest root、対象から見えない）│
│  - 入力の承認・snapshot作成     │◀─────────▶│  - 実行単位の作成・回収                    │
│  - VMの作成・削除・recovery     │ (vsock/ssh │  - cgroup・netns・firewall・観測            │
│  - Evidence storeへの書き込み   │  via Lima) │  ┌─────────────────────────────────────┐ │
│  - RunRecordの組み立て          │            │  │ 実行単位（試行ごと、unprivileged）     │ │
│ Evidence store（私的）          │            │  │  /phantom/app（execution copy、書込可）│ │
│ Task A Verifier（別process）    │            │  │  /phantom/deps（bundle、read-only）    │ │
└───────────────────────────────┘            │  │  /phantom/home・/tmp（新規、書込可）   │ │
                                              │  └─────────────────────────────────────┘ │
                                              └──────────────────────────────────────────┘
Materialization VM（別、使い捨て）: lockfileとpackage manifestだけを受け取り、registryへの通信を許可。
```
- 信頼の順: Runner Controller（ホスト）＞ Runner Agent（guest root）＞ 実行単位（対象コード、未信頼）。
- 対象コードは実行単位の中だけで動く。Agentの制御channel・Evidenceの書き込み先・Verifierは実行単位から見えない（TB-REQ-20）。
- Task A Verifierは境界の外（ホスト）で、Controllerとも別のprocessとして動かす。Task BはVerifierを呼んでもよいが、判定を作らない。

### 3.1 VMの粒度と実行単位（Human Decision OQ-B-02・OQ-B-03: APPROVED）
- VMの粒度（閉じた決定規則）: 参照側は1 runにつき1つの使い捨てVM、分身側は1 runにつき別の1つの使い捨てVM。参照と分身はVMを共有しない（1つのVMを参照・分身で共有することは禁止）。各VMの中で、試行ごとに完全に独立した実行単位を作る。
  - 条件: TB-ACC-03を実際のbackendで通ること（前の試行が全ての書き込み可能な場所へcanaryを置き、次の試行から一切観測できない）。
  - PASS: 側ごと・runごとのVMを採用する。FAIL: 試行ごとの使い捨てVMへfallbackする。
  - B1 empirical decision（Human Decision、2026-11-04）: TB-ACC-03は3回の評価可能なactual runで一貫して primary = FAIL、fallback = PASS だった。v1 Trial Modelとして `FRESH_VM_PER_TRIAL` を採用する。primary modelへ、速度などを理由に戻してはならない（戻す場合は新しい実測と人間のreviewが要る）。
- 実行単位（v1 primary）: root所有のRunner Agentが隔離境界を構成し、対象のcodeはunprivileged userで実行する。境界を構成する権限はRunner Agentだけが持つ。
  - namespace（最低限の分離の候補）: mount、network、PID、IPC、UTS（有用な場合）。
  - 資源の制御: cgroup v2。
  - built-in containerdをv1の必須依存にしない。containerdの追加のinstallは人間のreviewの対象。
  - B1で、unshare・namespace・cgroup v2が実際のLima guestで要求どおり働くことをprobeする。成り立たない場合は、勝手に弱い隔離へfallbackせずに停止する。

## 4. Filesystemのモデル
### 4.1 流れ（Human Decision: APPROVED）
approved input（ProjectRequest.allowedInputRefsにある入力だけ） → immutable snapshot（content-addressed、Controllerが作る） → VMへcopy（live mountしない） → 試行ごとのdisposable execution copy。
- original workspaceはmountもcopy-backもしない。snapshotの作成は読み取りだけ。symlink・device file・socket・FIFOはv1では扱わない（snapshotの作成で検出し、実行前に `runtime_preflight_failed`）。実体を辿らない。
- 参照snapshotと分身（Candidate.files）は別のVMへだけ送る。分身のVMに参照snapshotを置かない（SEC-02）。
- 依存はmaterialized bundle（§8）を `/phantom/deps` にread-onlyで置く。対象依存のdirectoryは、engagementの観測（§6）でpathを対象artifactへ一意に対応させるため、bundleの中の固定のpathに置く。
- 書き込み領域（`/phantom/app` のcopy、`/phantom/home`、`/tmp`）は試行ごとに新しく作り、試行の後に消す。大きさの上限を持つ（§10）。
- 追補（Human Decision H-10、2026-11-09、Stage 2A）: 依存の置き場は `/phantom/deps` ではなく `/phantom/node_modules/<name>`（read-only、0555 / 0444）。ESM は `NODE_PATH` を使わず、import する file の親 directory を辿って `node_modules` を探すため、`/phantom/app` の下の entry から解決できる場所に置く。loader の flag・hook は使わない。実装: `packages/runner-controller/src/candidate-dependency-tree.ts`・`candidate-runtime-bundle.ts`（実行は未実施）。

### 4.4 試行の間のfilesystemの独立（Human Decision: 要件と受入をAPPROVED。方式は `EMPIRICAL_DECISION_RESOLVED_B1`: Option A `FRESH_VM_PER_TRIAL`）
側ごとのVM＋試行ごとのcgroup / network namespaceだけでは、同じVMの中の書き込み可能なfilesystemの状態が試行の間に残りうるため、R-07を証明できない。B1で次を比べる。
| | Option A: 試行ごとの使い捨てVM | Option B: 側ごとのVM＋完全に使い捨てのfilesystem / mount namespace |
|---|---|---|
| 内容 | 試行ごとにVMを作り、終わったら削除する | 試行ごとに新しいmount namespace。rootfsはread-only、書き込み可能な場所は全て試行ごとの新しいtmpfs（execution copy、HOME、/tmp、/var/tmp、/dev/shm）。private tmp。試行の間で共有する書き込み可能なdirectoryを持たない |
| 残りうる状態 | VMのdiskを使い回さなければ無い | VMのkernelの状態（page cache等）、mount namespaceの外の書き込み可能な場所の見落とし |
| 費用 | 起動時間×試行数 | 小さい |
| 確かめること | VMのdiskが試行ごとに新しいこと | 対象から書き込み可能な場所の一覧が上の場所だけであること |
- 受入（TB-ACC-03）: 前の試行が、対象から書き込み可能な全ての場所へcanaryを書いても、次の試行から観測できない。この実測を通った方式だけを採用する。
- 速度だけを理由に隔離を弱めない。Option Bが通らなければOption Aを使う（§3.1の決定規則と同じ）。
- `EMPIRICAL_DECISION_RESOLVED_B1`（Human Decision、2026-11-04）: Option A `FRESH_VM_PER_TRIAL` を採用する。TB-ACC-03のprimary（側ごと・runごとのVM）は3回の評価可能なactual runで一貫してFAIL、fallback（試行ごとの使い捨てVM）はPASSだった（§3.1）。Option Bへ速度を理由に戻さない。

### 4.2 Snapshot digest
- referenceSnapshotDigest: snapshotのmanifestを、§8.2のTargetArtifactManifestと同じentryの規則（正規化した相対POSIX path、entryの種別、regular fileの内容のsha256・大きさ・executable。full Unix modeとホスト依存のmetadataを入れない）で作り、JCSで正規化したもののSHA-256を `sha256:<小文字16進数>` で表す。Task Aのartifact digestとは別のもので、Task AはR0・R1のbindingの値として比べるだけ。
- 分身はCandidate artifactのdigest（Task A）をcandidateDigestに使う。実行の直前に、execution copyのファイルがCandidate.filesのdigestと一致することを確かめる。一致しなければ実行しない（TB-ACC-28）。

### 4.3 ホストのパスを持ち込まない
VM内のpathは `/phantom/...` の固定名だけにする。ホストのuser名・home pathが観測・stdout・例外のstackに入らないようにする（漏洩の低減。保証ではない）。

## 5. Network・認証情報・ホストsocket
### 5.1 Runtime network（Execution Phase、Human Decision: APPROVED）
- 本体: 実行単位の側でのdefault deny。実行単位はnetwork namespaceを持ち、loopback以外の外向き通信を拒否する。
- defense-in-depth: VM全体のfirewall（Controllerとの制御channel以外の外向きを拒否、ホストのgatewayへの接続を拒否）、plain mode。これらをruntime network denyの本体にしない。Limaのplain mode自体をruntime networkの隔離として扱わない。
- Limaの `networkOpts.hostLoopback=false` は、Lima v2.3以降で使えるdefense-in-depthの候補（2026-11-03、External Reviewの確認とHuman Decision）。B1で固定したLima v2.2.1には無い（OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1）。B1のconfigに指定せず、B1の必須のPASSの条件にしない。隔離の境界は「未信頼の対象 → 実行単位のnetwork namespace → controller所有のdefault deny」で、外側のLima guest自体を未信頼の対象の境界とはみなさない。
- 外向きの試みの観測: 実行単位に遮断専用のvethとdefault route・DNS宛先を与え、VM側のfirewall（nftables）で全て破棄し、破棄した数をRunner Agentが試行ごとに数える。DNSの問い合わせも数える。方式の細部はB1で確かめる。
- 違反の扱い（Human Decision OQ-B-04）: 禁止された外向き通信の試みを観測した試行は、対象が自分でerrorを握りつぶして終了code 0で終わっても、健全な完了として扱わない。ExecutionEvidenceに `terminationCause=NETWORK_POLICY_DENIED` を記録し、RunRecordのexecutionStatusは `interrupted`（Task Aで `run_interrupted`）にする。観測値の比較に進めない。
- B1の受入（TB-ACC-04）: public internet、ホストのloopbackへの経路、Limaのgateway / ホストへの経路、ホストのLAN addressへの到達を実際にprobeする。設定値だけでPASSにしない。各宛先について、controllerのpolicyのcounterの増分（試みの前後）で遮断を確かめる。
- 実行時にnetworkを必要とするシナリオはv1の対象外。黙って許可しない（TB-REQ-04）。

### 5.2 認証情報と環境変数（Human Decision: APPROVED）
- 実行単位の環境変数は閉じたallowlistだけ（一覧の初版: `PATH`、`HOME=/phantom/home`、`TMPDIR=/tmp`、`LANG=C.UTF-8`、`TZ=UTC`、`NODE_ENV`（契約が指定した場合）、`PHANTOM_OBSERVATION_FILE`）。ホストの環境変数を継承しない。`NODE_OPTIONS` 等のruntimeの挙動を変える変数は、Runnerが決めた値以外を設定しない。
- Controllerは、VMの操作に使うprocessへも環境を丸ごと渡さない（Limaの実行に必要な最小の変数だけ）。LimaのstateはRunner専用のdirectory（`LIMA_HOME`）に置き、ユーザーの既存の設定と混ぜない。
- 本番の認証情報、npmのtoken、cloudの認証情報は、MaterializationにもExecutionにも渡さない。禁止: AWSの認証情報、GitHubの認証情報、SSH agent、Docker・Podman・Colimaのsocket、ホストのcredential helperのsocket、任意のホストの管理socket。
- B1は実際の認証情報ではなく、合成のcanaryで確かめる。

### 5.3 ホストsocket
- VMへ転送しない: SSH agent（`ssh.forwardAgent` は無効）、Docker・Podman・Colimaのsocket、credential helperのsocket、Limaのport転送・socket転送（全て無効）。
- 実行単位にはホスト由来のunix socketを置かない。

### 5.4 Limaの必須条件（Human Decision: APPROVED）
- `vmType: vz`
- `plain: true`（hostのfilesystem mount、dynamic port forwarding、built-in containerdが無効になる。staticのport転送の規則は書かない）
- hostのfilesystem mountを無効にする。任意のhost directoryをmountしない。
- dynamic port forwardingを無効にする。
- SSH agentの転送を無効にする。
- built-in containerdを使わない。
- Runner専用の `LIMA_HOME`。
- ホストの認証情報を伝えない。
- 受入（TB-ACC-32）: 設定fileの値ではなく、実際のinstanceの状態（guestのmount一覧、forwardされたport、guestのagentのsocket、containerdの有無、使ったLIMA_HOME）で確かめる。
- Limaのversionはinstall時に固定し、記録する（B1）。

## 6. Target engagement evidence（node-local-process/v1）
### 6.1 v1の意味（Human Decision OQ-B-07: APPROVED）
- 意味: **Runnerが所有する外部の観測者が、対象のprocess treeから、承認された対象artifactに属するfileへのaccessを観測した。**
- 最初の案（inotifyだけでengagementを決める方式）は、authoritativeなengagement evidenceとして採用しない（人間のレビューで却下）。inotifyは補助のEvidenceにだけ使う。
- 対象自身が出力した「対象を呼んだ」という申告だけでengagement=trueにしない。
- 限界: このEvidenceが表すのは「対象artifactのfileが、対象のprocess treeからaccessされた」ことまで。「そのcodeが意味的に実行された」「そのartifactが結果に寄与した」ことの完全な証明ではない。この主張を強めない。

### 6.2 結び付けるもの（最低限）
| 項目 | 内容 |
|---|---|
| 対象のprocess lineage | 実行単位の主processと、そこからforkしたprocessのPID・親PIDの系列（観測者が自分で追う） |
| 観測したpath | 実行単位の中のpath（`/phantom/deps/...`） |
| 期待する対象artifactの識別とdigest | ChangeSetで決まるそのセルの対象artifact（R0・P0はbefore、R1・P1はafter）の名前・版・targetArtifactDigestと、TargetArtifactManifest（§8.2）のfileの一覧 |
| access event | open / openat / execve等のsyscallと結果（成功したaccessだけを数える） |
| cell・scenario・trial | 試行の識別（runIdと同じ値に結ぶ） |
| Runnerが所有する来歴 | 観測者のid・版、traceの記録のdigest、取りこぼしの有無 |
- 判定（Runner側の値の決め方）: 期待する対象artifactのfileへの成功したaccessが、lineageに属するprocessから1件以上あればtrue。traceが完全に取れて1件も無ければfalse。traceの開始の失敗・取りこぼし・lineageの追跡の失敗があれば `extractor_failed`（trueにもfalseにもしない）。
- RunRecord.engagementには `extractionStatus`・`provenanceAssurance=runner_recorded`・`value` だけを書き、詳細はExecutionEvidenceに置く（Task AのRunRecordの形は変えない）。

### 6.3 方式の比較（B1で実測して選ぶ）
| 方式 | PID attribution | 偽装への耐性 | 実装の費用 | 実行時の負荷 | 確かめること |
|---|---|---|---|---|---|
| 外部のsyscall tracing（`strace -f` 相当、ptrace）: primary candidate | ◎ forkを追ってlineageを直接得る | ○ 対象と別のprocess（Runner所有）が記録する。対象がptraceを検出して挙動を変える・traceを妨げることはありうる（その場合は失敗として扱えるか確かめる） | ○ 既存のtoolを使える。出力の解析が要る | 中〜大（syscallごとに停止） | lineageとaccessが漏れなく取れるか、対象が自分をtraceできないようにできるか（`ptrace_scope`、unprivileged） |
| fanotify | △ PIDは得られるがlineageは別に追う必要がある | ○ 対象の権限の外 | △ guest rootの権限とkernelの設定 | 小 | PIDからlineageへの対応、実行単位の外からの観測 |
| inotify（補助だけ） | × PIDが無い | △ | ◎ | 小 | 補助の記録として一致を見るだけ |
| in-processのbootstrap・loader hook | — | × 同じprocessで偽造できる | ○ | 小 | 使わない（claim相当の補助情報まで） |
- 状態: 意味はHuman Decisionで確定。方式は `EMPIRICAL_DECISION_PENDING_B1`（B1の実測で選ぶ）。inotifyだけをauthoritativeな方式に戻さない。
- B1で比べる観点: process treeへの帰属、正確なpathへの帰属、TargetArtifactManifest（§8.2）との結び付き、対象からの偽装への耐性、観測者の影響（observer effect）、必要な権限、運用の複雑さ。
- 採用する方式は、TB-ACC-13・14を実際のbackendで通る必要がある。tracerを有効にしたこと自体が契約した挙動を変えていないことを、決定的なfixtureでも確かめる（tracerあり・なしで観測値が一致する）。
- 現時点の候補の順: `strace -f` 相当のtracing（ptrace系）を主、fanotify系を比較対象、inotifyは補助だけ。
- methodIdは方式が決まってから確定する（案: `node-external-file-access-trace/v1`）。RuntimeProfile.capabilities.engagementObservation.methodIdとReproContract.engagementObservations[].methodIdで同じ値を使う。

### 6.4 置換とmock
- 別の場所に置いた同名のpackage（mock）を読み込んだ場合、期待する対象artifactのfileへのaccessが無いのでengagement=false（Task Aで分身なら `behavioral_mismatch` / `target_not_engaged`）。
- 対象の置換の積極的Evidence（targetSubstitution）は、Runnerが期待と違うartifactの読み込みを積極的に観測した場合だけ記録する。範囲はB2で決める。

## 7. Lifecycle
### 7.1 Runの状態（Human Decision: APPROVED。許される遷移はこの表だけ）
| 状態 | 意味 | 許される遷移 | 失敗の理由（RunRecordへ） | cleanupの義務 |
|---|---|---|---|---|
| preflight | 入力・profile・backend・digestの確認 | materializing、failed、cancelling | `runtime_preflight_failed` | 一時dirの削除 |
| materializing | 依存の取得（別VM） | ready、failed、cancelling | `dependency_materialization_failed` | materialization VMの削除 |
| ready | snapshot・bundleが揃い、実行用VMが起動済み | starting、cancelling | — | — |
| starting | 試行の実行単位を作る | running、failed（試行）、cancelling | 参照: `reference_unavailable`、共通: `runtime_preflight_failed` | 作りかけの実行単位の削除 |
| running | 対象の実行中 | collecting、cancelling | 禁止された外向き通信（`NETWORK_POLICY_DENIED`）・timeout（`TIMEOUT`）・資源の超過（`RESOURCE_LIMIT`）: `interrupted`、Agentの障害（`RUNNER_FAILURE`）: `runner_error`（§9.4） | — |
| collecting | 観測・engagement・stdout / stderrの回収 | starting（次の試行）、completed、failed、cancelling | 回収の失敗: 観測ごとに `extractor_failed` / `missing` | 実行単位の削除 |
| completed | 全ての試行を記録した（判定の成功ではない） | cleaning | — | — |
| failed | 続行できない失敗 | cleaning | 未実行の試行も理由つきで記録 | — |
| cancelling | 取消の処理中 | cancelled | 未実行・実行中の試行は `interrupted`（`CANCELLED`） | 実行中の実行単位の停止 |
| cancelled | 取消を終えた | cleaning | — | — |
| cleaning | VM・一時dir・mountの回収 | cleaned、（失敗時）recovery_required | — | 全てのVM・一時dirの削除 |
| cleaned | 回収を確かめた | 終端 | — | — |
| recovery_required | 回収を確かめられなかった（追加） | cleaned（recoveryの後） | — | 次回起動時のrecoveryの対象 |
- 実行状態とRunRecordの対応は §9.3。`completed` は「処理を終えた」で、再現の成功ではない（v1.1 §3）。
- HD-B2P-17（B2-P1bで解消、Human Review待ち。§16.7）: この表は変えない。FRESH_VM_PER_TRIALでは試行ごとのVMを状態ではなくwrite-ahead ledgerの資源のlifecycleで表す（`starting` で作成、`collecting` で削除と確認、`collecting → starting` は全資源が削除確認済みのときだけ）。表の外の入口は、次回起動時にledgerからcrashを検出したときの `recovery_required`（§7.2）だけ。

### 7.2 Timeout・取消・crash
- 上限: 試行ごとのtimeout、シナリオごとのtimeout、run全体の予算。値はRuntimeProfileの上限の範囲でContractの宣言から決める。具体的な値（safe default、hard maximum、利用者が設定できる範囲）はB1で測定・決定し、人間のreviewの対象にする（§10）。
- 停止: graceful（SIGTERMをprocess group / cgroupへ）→ 猶予（値はB1で決める）→ forced（cgroupの `cgroup.kill`、SIGKILL）。
- orphanの回収: 実行単位のcgroupに属するprocessを全て止めてから削除する。daemon化したprocessもcgroupから外れられない（unprivileged）。
- VMの回収: runの終わりにVMを削除する。
- Runner Controllerの強制終了: Controllerは作ったresource（VM名、一時dir、run id）を、作る前にホストのrun ledger（Evidence storeの私的な領域）へ書く（write-ahead）。Runner自身がkillされて即時の回収を保証できない場合は、`recovery_required` と、次回起動時または `recover` コマンドでの回収を正式のmodelとする。所有processが居ないledgerのresourceを全て削除し、結果を記録する。

### 7.3 回収の受入（TB-ACC-08〜10）
| 契機 | 子process | 実行単位 | VM | 一時dir | 入力のcopy | 出力sink |
|---|---|---|---|---|---|---|
| 正常終了 | 停止 | 削除 | runの終わりに削除 | 削除 | 削除 | Evidence storeへ確定 |
| 対象のcrash | 停止 | 削除 | 次の試行を続ける | 試行分を削除 | 試行分を削除 | 試行の記録を確定 |
| timeout | 強制停止 | 削除 | 続ける | 削除 | 削除 | 確定（`interrupted`） |
| 明示的な取消 | 強制停止 | 削除 | 削除 | 削除 | 削除 | 確定（未実行の試行も記録） |
| Runner Controllerの中断 | VMと共に止まる | VMと共に消える | recoveryで削除 | recoveryで削除 | recoveryで削除 | 確定前のものは不完全として印を付け、RunRecordにしない |

## 8. Dependency materializationと変更の適用
### 8.1 Materialization Phase（Human Decision OQ-B-14: APPROVED）
- 入力: package manifestとlockfileだけ（参照snapshot・Candidateのsourceは渡さない）。lockfileは必須（無ければ拒否）。
- 環境: 隔離した別の使い捨ての環境（VM）。Executionと同じ環境・同じnetwork権限を使わない。ホストの認証情報なし。
- network: 承認済みのregistryへだけ。許可した宛先以外へ接続できないことを、設定ではなく実際のbackendで確かめる（TB-ACC-20）。方式の案はregistryだけを通すforward proxy（細部はB2）。
- 公開依存だけ。integrityを検証し、違えば拒否する。
- 実行: npm系は `npm ci --ignore-scripts` 相当。lifecycle / install / build scriptは実行しない。lifecycle・postinstall・native build等が必須の依存は `node-local-process/v1` の対象外（unsupported）とし、scriptを黙って実行して成功させない。
- 失敗の区別（Human Decision OQ-B-12: APPROVED）:
  - scriptが必要な依存であることがpreflight・lockされたmetadataから分かった場合: `runtime_preflight_failed`（runtime profileの能力として対象外）。
  - 対象と判断してmaterializationを始めた後のdownloadの失敗・integrityの失敗・bundleの構築の失敗（TargetArtifactManifestで扱えないentryの検出を含む）: `dependency_materialization_failed`。
  - この2つを混同しない。
- 記録: lockfileのdigest、各packageのsourcePackageIntegrity（§8.2）、TargetArtifactManifestとtargetArtifactDigest、出力bundle（決定的な順序のarchive）のsha256、使ったregistry。
- 出力bundleはcontent-addressedに保存し、Executionは使う前にdigestを確かめる。

### 8.2 対象artifactのidentity（Human Decision OQ-B-06: APPROVED。Kiroの最初の案「tarballのsha256だけ」は採用しない）
source packageのintegrityと、実行境界へ実際に渡すartifactのidentityを分ける（registryのtarballのintegrity ≠ 実行時のartifactのidentity）。

Source identity（`sourcePackageIntegrity`、materializationの来歴）:
- registryのintegrity（lockfileの値）
- upstreamのtarballのdigest（sha256）
- packageの名前・版

Execution artifact identity（`targetArtifactDigest`）:
- Task Aの `beforeArtifactDigest`・`afterArtifactDigest`（ChangeSet）、`targetDependencies[].artifactDigest`（ReproContract・RunRecord.environment）、`targetSubstitution.targetArtifactDigest` に使うidentityは、実際に実行するmaterializedなartifactのtreeを表すdigestとする。
- RunnerがTargetArtifactManifestを作る。最低限の項目:
  - `formatVersion`
  - `packageName`、`packageVersion`
  - `sourcePackageIntegrity`
  - `entries`（並べたfileのentry）
- entryの最低限の項目: 正規化した相対POSIX path、entryの種別。regular fileは加えて、内容のSHA-256、大きさ、`executable`（boolean）（Human Decision: APPROVED、Design Closureの後のamendment）。
  - path: `/` 区切り、先頭の `/` なし、空・`.`・`..` の区間なし、NULなし、正しいUTF-8。同じpathの重複は不正。並びはpathのUTF-8のbyte順（決定的）。
  - 種別: v1は `file`（regular file）と `directory` だけ。symlinkは安全な正規の意味が既存の設計に無いため、v1ではunsupported。device file・socket・FIFOは禁止。hard link等、この閉じたmodelで一意に表せないentryを見つけた場合は、勝手にregular fileへ変換せず、unsupportedとして扱う（B1・B2で実装）。
  - `executable`: 実行できるかはruntimeの挙動に影響しうるため、identityに含める。full Unix modeはidentityに入れない（uid・gidやplatformに依存するpermission bitを混ぜないため）。mtime・uid・gid等のホストに依存するmetadataも入れない。
  - `executable` の取得元: npm等の公開packageでは、source package（tarのentry）の実行可能bitを正規化したboolean（いずれかの実行bitが立っていればtrue）。ホストのfilesystemへ展開した後の偶発的なpermissionだけを正としない（実装はB1・B2）。
- Permissionの正規化（materializationの時、v1の案）: TargetArtifactManifestに基づいて、安全で決定的なpermissionへ正規化する。directoryは `0555`、実行できないregular fileは `0444`、実行できるregular fileは `0555`。対象artifactのtree自体はread-onlyで、書き換える設計は禁止。アプリが書き込む状態は、対象artifactのtreeとは別の使い捨ての書き込み可能な状態（§4.4）に置く。この数値のpermissionがLinux guest上で成り立つことはB1の実測で確かめた（`EMPIRICAL_DECISION_RESOLVED_B1`、2026-11-04、B1-F PASS）。
- `targetArtifactDigest = sha256(JCS(TargetArtifactManifest))`。表記はTask Aと同じ `sha256:<小文字16進数>`。
- Executionの側では、materializedなtreeをmanifestと再照合（path・種別・内容・大きさ・executable、正規化したpermission）してから実行する。一致しなければ実行しない。
- RunRecord.environment.targetDependenciesには、そのセルで実際に置いたartifactのtargetArtifactDigestを記録する（R0・P0はbefore、R1・P1はafter）。期待と違えば、隠さずに実際の値を記録する（Task AのS7が判断する）。
- ChangeSet・ReproContractを作る側（人間・契約作成tool）は、このmanifestのdigestを使う。

### 8.3 変更の適用（R1・P1）
- v1の範囲（Human Decision OQ-B-11: APPROVED）: `node-local-process/v1` で扱うChangeSetはdependency version updateだけ（ChangeSetのtargetDependencyを、beforeのartifactからafterのartifactへ置き換える）。patch・任意のdiffは `mappingStatus=UNSUPPORTED`（Task Aで既存どおり `change_mapping_unsupported`）。参照と分身には、同じ承認済みのdependency versionの遷移を適用する。
- mappingStatus: 参照snapshotのlockfile・Candidateの依存宣言の両方に、targetDependency.nameがbeforeのartifact digestで存在し、applicationScopeの全てに対応が取れれば `SUPPORTED`。取れなければ `UNSUPPORTED`（適用を試みない）。
- result: SUPPORTEDで置き換えができ、置いた後のartifactのdigestがafterArtifactDigestと一致すれば `applied`。置き換えに失敗すれば `failed`（executionStatusは `dependency_materialization_failed`）。
- changeApplicationEvidenceの値はTask A design.md §5.5（S7の検査）の意味に従う: beforeArtifactDigest＝R1はreferenceSnapshotDigest、P1はcandidateDigest。changeSetDigest＝ChangeSetのdigest。afterArtifactDigest＝ChangeSetのafterArtifactDigest。producerId＝Runner。provenanceAssurance＝runner_recorded。
- patchDigest・依存の版・適用ログは、ExecutionEvidenceにdigestつきで記録する（RunRecordには項目が無い）。
- 参照側と分身側で、同じChangeSetの同じafterのartifact（同じbundle、同じtargetArtifactDigest）を使う。別の変更を作らない。

### 8.4 Node.jsのruntimeの固定（Human Decision OQ-B-15: APPROVED）
- `node-local-process/v1` の最初の固定のruntime: **Node.js 26.13.0 LTS、Linux arm64**。
- B1で、Node.jsの公式のdistributionから正確なarchiveと公式のSHA256 checksumを取得・記録し、image・runtimeの構築に固定する。
- `latest`・`lts/*`・majorやminorだけの浮動する指定を、runtimeのidentityに使わない。
- B2 Entry Closure EC-01（§16.4）: pinの候補（公式SHASUMS256.txtの値）とbootstrap・検証のharnessをPREPで用意した。archiveの取得と実測は人間の承認の後。採用は人間のGate。
- Nodeの版の更新は、別のruntime profileのrevisionとして扱う。

## 9. 観測の取得とRunRecordの生成
### 9.1 閉じたextractor registry（Human Decision OQ-B-08: APPROVED）
v1の閉じたregistryは次の4つだけ。Contractから任意のcode・JavaScriptのpredicate・shell・正規表現の評価器等を注入しない。任意のcodeを実行しない。
| extractorId | 取得するもの | 失敗 |
|---|---|---|
| `process-exit-status/v1` | 実行単位の主processの終了code（0〜255のsafe integer）。signalで終わった場合は `SIGNAL:<名前>` の文字列 | 終了を観測できない: `extractor_failed` |
| `observation-file-json/v1` | Runnerが許可した出力directory（試行ごとの `/phantom/out`）の中の、registryが決めた単一のfile（`observations.json`）を読み、UTF-8の単一のJSON documentとして解析し、top-levelのobjectからobservableIdのkeyの値を取る | fileが無い・keyが無い: `missing`。それ以外の不正: `extractor_failed` |
| `stdout-json/v1` | 上限つきのstdout全体を、UTF-8の単一のJSON documentとして解析し、top-levelのobjectからobservableIdのkeyの値を取る | keyが無い: `missing`。それ以外の不正: `extractor_failed` |
| `stderr-json/v1` | stderrについて同上 | 同上 |

JSONのwireの意味（v1）:
- stdout-json/v1・stderr-json/v1: 上限つきのstream全体が、UTF-8の単一のJSON documentであること。前後のJSONのwhitespace（space、tab、LF、CR）は許す。JSON以外の追加のlog byteがあれば `extractor_failed`。streamが上限で切り詰められていれば `extractor_failed`。
- observation-file-json/v1: Runnerが決めたpathだけを読む。pathはContractやCandidateから受け取らない。path traversalは禁止（symlinkを辿らない。regular fileでなければ `extractor_failed`）。大きさの上限を持つ。
- 共通: 正しくないUTF-8、BOM、複数のdocument、top-levelがobjectでない、重複したkeyは `extractor_failed`。
- JSONの値はTask Aの既存の数値・JSONの方針を通す。表せない値（-0、NaN、Infinity、exact integerのfieldの範囲外）は `extractor_failed` にし、RunRecordがschemaを通るようにする（TB-ACC-29）。
- extractorは値を解釈しない（domainの検査・比較はTask A）。例外の情報（型・code）はharnessが `observation-file-json/v1` で書く。stderrのstack文字列を解析して観測にしない。例外messageだけの契約はTask Aで拒否される（OQ-F-01）。
- Candidateが自分のPASS / FAILを申告しても採用しない。

### 9.2 stdout / stderr
- 取得: Agentがpipeで読み、streamごとのbyte上限（値はB1で決める。RuntimeProfileで上限を固定）まで保持する。超えた分は保持せず、読み捨てて数える（数える上限も持つ）。
- 記録: 切り詰めの有無、保存したbyte数、観測したbyte数（上限まで、または上限超過の印）、保存した内容のsha256。encodingは解釈せず生のbyteを保存し、表示のときだけUTF-8（置換文字あり）で読む。
- 保存場所: §9.5のEvidence store（一時的に保持し、既定では長期保存しない）。RunRecordには入れない。Public Summaryへ自動では出さない。
- 危険: 秘密・ホストのpath・例外の内部情報を含みうる。私的Evidenceとして扱い、共有の工程（Task Bの範囲外）で新しく構成する。

### 9.3 RunRecordの生成（Task A schemaとの対応）
| RunRecordの項目 | 値 |
|---|---|
| artifactType / schemaVersion / digest | `RunRecord` / `1` / Task Aのenvelopeで計算 |
| runId | Runnerが試行ごとに作る一意のid |
| cell / scenarioId / trialNumber | 実行したセル・シナリオ・試行番号（1から） |
| contractDigest / changeSetDigest / runtimeProfileDigest | 渡したartifactのdigest |
| referenceSnapshotDigest（R0・R1） / candidateDigest（P0・P1） | §4.2。セルの種別と違う項目は付けない |
| environment.targetDependencies | 実際に置いた対象artifactの名前・版・digest（§8.2） |
| initialState | `recreated`: 新しい書き込み状態を作り、前の状態が無いことをAgentが確かめた場合だけtrue。`recordRef`: その確認の記録（ExecutionEvidence内）のid |
| executionStatus | 下の表 |
| observations | ReproContractの観測項目ごとに1件（§9.1）。provenanceAssurance=runner_recorded |
| engagement | ReproContract.engagementObservationsごとに1件（§6） |
| changeApplicationEvidence（R1・P1だけ） | §8.3 |
| targetSubstitution | Runnerが置換を積極的に観測した場合だけ（§6.4） |
| evidenceClass | `measured`（実際の実行）。試験用の合成fixtureは `synthetic` のまま混ぜない |
| producerId / provenanceAssurance | Runnerのid（版を含む） / `runner_recorded` |

executionStatusの対応（Task Aの閉じた集合をそのまま使う）:
| Task Bの事象 | executionStatus | Task Aでの扱い |
|---|---|---|
| 主processが自分で終了し、違反・上限の超過・取消・障害が無い（終了codeは観測） | `completed`（ExecutionEvidenceは `executionCompleted`。terminationCauseは無い） | 観測を比較 |
| preflightの失敗、Candidate / snapshotのdigest不一致、対象外の入力（scriptが必須の依存をpreflight・lockされたmetadataで検出、symlink等の扱えないentryをsnapshotで検出、を含む） | `runtime_preflight_failed` | UNVERIFIED |
| materializationを始めた後の失敗（download・integrity・bundleの構築）、SUPPORTEDの変更の適用失敗 | `dependency_materialization_failed` | UNVERIFIED |
| 参照セルが起動できない（入口が無い等） | `reference_unavailable`（参照セルだけ） | UNVERIFIED |
| 禁止された外向き通信の試み（対象の終了codeにかかわらない） | `interrupted`（`terminationCause=NETWORK_POLICY_DENIED`） | UNVERIFIED `run_interrupted` |
| timeout | `interrupted`（`TIMEOUT`） | UNVERIFIED `run_interrupted` |
| 資源の超過 | `interrupted`（`RESOURCE_LIMIT`） | UNVERIFIED `run_interrupted` |
| 取消 | `interrupted`（`CANCELLED`） | UNVERIFIED `run_interrupted` |
| Agent・Controllerの障害 | `runner_error`（`RUNNER_FAILURE`） | UNVERIFIED `run_interrupted` |

### 9.4 ExecutionEvidence（Task B固有、私的）
Task Aへは渡さない記録。Task AのRunRecordにfieldを足さず、ExecutionEvidenceの側からrunIdとRunRecordのdigestで結ぶ（Task AのRunRecordの意味は変えない。Task Aの理由コードの登録簿も変えない）。

終了の表し方（Human Decision: APPROVED）:
- 正常な終了はterminationCauseではなく `executionCompleted` として表す。`EXITED` を失敗の原因の語彙に加えない。
- それ以外の終了は `terminationCause`（閉じた語彙）で表す。
| 値 | 意味 | executionStatus |
|---|---|---|
| `NETWORK_POLICY_DENIED` | 禁止された外向き通信の試みを観測した（終了codeにかかわらない） | `interrupted` |
| `RESOURCE_LIMIT` | memory・process数・disk・出力の上限の事象を観測した（`resourceKind` で種類を記録） | `interrupted` |
| `TIMEOUT` | 試行・シナリオ・runのwall-clockの上限に達した | `interrupted` |
| `CANCELLED` | 利用者による明示的な取消 | `interrupted` |
| `RUNNER_FAILURE` | Runner Agent・Controller・backendの障害 | `runner_error` |
- 複数の原因が競合した場合の代表（優先順）: 1. 明示的なpolicy違反を観測（`NETWORK_POLICY_DENIED`） 2. 明示的な資源の上限の事象（`RESOURCE_LIMIT`） 3. timeout（`TIMEOUT`） 4. 利用者の取消（`CANCELLED`） 5. 一般的なRunnerの障害（`RUNNER_FAILURE`）。観測した原因は全て記録する。
- 原因を観測していない場合に推測しない（例: 対象が自分で終了codeを返しただけのとき、資源の上限が原因だと推測しない）。
- Task Aへは既存の写し（`interrupted`・`runner_error` → `run_interrupted`）を使う。Task Aの理由コードとRunRecordは変えない。
- 試行を始める前の失敗（preflight・materialization・参照の起動）は試行の終了原因ではなく、§9.3の表のexecutionStatusで表す。

その他の項目: 資源の消費、egressの試みの数と宛先の種類、engagementのtrace（§6.2）、stdout / stderrの記録（§9.2）、initialStateの確認（§4.4）、materializationとbundleのdigest、patch・適用ログのdigest、backend（Limaの版）とimageの版・digest。

### 9.5 Evidence storeと保持（Human Decision OQ-B-13: APPROVED_WITH_PRIVACY_DEFAULT）
- 場所: Runner専用のdata directory。禁止: original workspaceの中、Git repositoryの中、同期folderの暗黙の利用、アプリが書き込めるdirectory。directoryのpermissionは可能な限りowner-only。
- 既定の保持（Task B v1）: **ephemeral**。Runnerは、私的な生のstdout / stderr、一時的な抽出data、tracingの生の出力を、必要な構造化Evidence・digestへ変換し、handoffの成功とcleanupの完了の後に削除する。
- handoff bundleに含めるもの: RunRecord、構造化された観測、digest、検証の間に必要な私的Evidenceの参照（ExecutionEvidence等）。
- 生のstreamを既定で長期保存しない。将来debugのための保持を足す場合は、明示的なopt-inとTTLを要する。Task Bで無制限の保持を実装しない。
- crashの場合はrun ledgerに従って次回起動時のrecoveryの対象にする（§7.2）。

## 10. 資源の制限（Human Decision: APPROVED_IN_PRINCIPLE。数値は `EMPIRICAL_DECISION_PENDING_B1`）
制御の対象: CPU、memory、pids、書き込み可能なdisk、stdout、stderr、wall clock。具体的な既定の値はDesign Closureで推測しない。B1で実際のbackendで、safe default・hard maximum・利用者が設定できる範囲を測定・決定し、人間のreviewの対象にする。上限の超過を挙動の不一致へ変換しない。
| 資源 | 実行単位（試行） | VM | 上限を超えた場合 |
|---|---|---|---|
| CPU | cgroup `cpu.max`（値はB1） | vCPU数（値はB1） | 遅くなるだけ。wall-clockで止まる |
| Memory | cgroup `memory.max`、swapなし（値はB1） | VMのmemory（値はB1） | OOMで止まる → `interrupted`（`RESOURCE_LIMIT`、memory） |
| Process数 | cgroup `pids.max`（値はB1） | — | forkの失敗をAgentが観測 → `interrupted`（`RESOURCE_LIMIT`、pids） |
| Disk | 書き込み領域を大きさ固定のtmpfs / loop device（値はB1） | VMのdisk（値はB1） | 上限到達をAgentが観測 → `interrupted`（`RESOURCE_LIMIT`、disk） |
| stdout / stderr | §9.2（値はB1） | — | 切り詰めを記録する。切り詰められたstreamを使うextractorは `extractor_failed`（§9.1） |
| Wall-clock | 試行・シナリオ・run（§7.2） | — | 停止 → `interrupted`（`TIMEOUT`） |
- 上限の超過は実行の失敗で、観測の不一致にしない（TB-ACC-07・18）。終了codeの観測は、Runnerが上限で止めた場合は `completed` にしない。
- v1の限界: hang・memoryの枯渇そのものが再現したい不具合である場合、v1ではその挙動を観測として扱えない（未対応として記録）。

## 11. Task Aとの統合
### 11.1 境界（Human Decision: APPROVED）
- 流れ: isolated execution → RunRecord / ExecutionEvidence → Task A Pure Verifier（`generateVerificationReport`） → VerificationReport。Task Bは判定を作らない。
- Task Bの出力は、Task Aの検証関数（`validateRunRecord`、`validateRuntimeProfile` 等）を通すことを、Runnerの出力の前に確かめる（TB-ACC-21）。通らなければEvidence bundleを作らない（Task A側の判定は変えない）。
- `runner_recorded` の意味（TB-REQ-14、Human Decision: APPROVED）: PHANTOM REPRO RunnerがRunner所有の境界の内側で観測・記録したEvidence。暗号的真正性、悪意あるhost・kernelからの保護、第三者による検証は意味しない。Task Bの完了によって、independenceを `replayable_by_recipient` や `third_party_verified` へ自動で上げない（`self_run_private` のまま。TB-ACC-24）。

### 11.2 Measured PASSのgate（Human Decision OQ-B-09: APPROVED）
- B1・B2・B3の実装中は Measured Verification=DISABLED を保つ。Kiroが自動で有効化しない。
- 現在のTask Aでは、evidenceClass=measuredの入力は `measuredPassEnabled=false` のため UNVERIFIED `unsupported_runtime`（`measured_pass_disabled`）になる。TB-ACC-22はこの状態で確かめる。
- Task Bの必須の受入が全て成功した後、人間のFinal Reviewを行い、その後に別の承認で `node-local-process/v1` だけmeasured PASSを有効化するかを人間が決める。B3はそのための「measured-profile enablement readiness report」（受入の結果、確認できなかった条件、残る限界）を作るだけで、有効化しない。
- Task B Designの段階では有効化しない。

### 11.3 Task Aの前提の追補: initialState（Human Decision OQ-B-10・OQ-B-16: APPROVED。実装はB1の最初、別の承認）
- 事実: 現在のTask Aの判定は `RunRecord.initialState.recreated` の値を使っていない（schemaの検査だけ）。recreated=falseの記録でもPASSになりうる。
- 決定（Human Decision OQ-B-10・OQ-B-16: APPROVED）:
  - schemaの欠落: `initialState` 自体、または必須のfield `recreated` がschema上欠けている記録は、従来どおりartifactの検証の失敗（ReproContract以外のRunRecordは `artifact_invalid`）。既存のTA-ACC-24を変えない。
  - 意味のfalse: requiredな試行で `initialState.recreated=false` → UNVERIFIED `evidence_incomplete`（rule `initial_state_not_recreated`）。behavioral mismatchやFAILにしない（独立した初期状態が確立できていないため、挙動の比較を信頼できない）。
  - 対象: measuredだけでなく、全てのrequiredな試行（evidenceClass=syntheticでもfalseのままPASSを許さない）。
- 設計（実装時にTask Aのreviewを行う）:
  - 段階: S6（完全性と来歴、cell-scoped）。requiredCellsのセルの、契約にあるscenarioの記録で、recreated=falseならfinding（reason `evidence_incomplete`、rule `initial_state_not_recreated`、affectedCellsはそのセル、affectedAxesはそのセルに依存する軸）。既存のS6の欠落の扱いと同じ写し方（Task A HD-F-02）。
  - Verifierの版: `0.5.0`（ACTIVE_VERIFIER_POLICYを変えないなら、policyVersionとpolicy digestは変えない）。
  - 受入: TA-ACC-46「required trial initial-state recreation」（requiredな試行のinitialState.recreated=falseはUNVERIFIED `evidence_incomplete`、FAIL・behavioral_mismatchにならない。evidenceClassにかかわらない。schemaの欠落は従来どおり `artifact_invalid`。trueの記録の判定は変わらない）。
  - 既存のTask Aの試験343件と、TA-ACC-01〜45の再評価。既存のsynthetic fixtureは全てrecreated=true（`test/support/gate-fixtures.ts`、`test/support/synthetic-fixtures.ts`）。
- この設計の段階ではTask Aのcodeを変えない。
- 状態（2026-11-03）: この追補は、GitHubの外部レビューを受けた別の承認（scope `TASK_A_INTEGRITY_AMENDMENT_ONLY`）で、B1より前にTask A 0.5.0として実装した（Task A design.md §9.11、APPROVED（External GitHub Review、reviewed commit `632ea35`、GitHub Actions SUCCESS。2026-11-03））。

## 12. Design Decision table（最終）
Status の語彙:
- `Human Decision: APPROVED`: 意味が確定した。
- `HUMAN_SEMANTICS_APPROVED / IMPLEMENTATION_SELECTION_PENDING_B1`: 意味は確定し、方式・数値をB1の実測で選ぶ（semantic open questionではない）。
- `PRIMARY_CANDIDATE_APPROVED_FOR_B1_PROBE`: backendの候補として承認。`FINAL_BACKEND_APPROVED` ではない。
| 項目 | Decision | Rationale | Alternatives rejected | Security implication | Acceptance test | Status |
|---|---|---|---|---|---|---|
| Isolation backend | Lima＋VZ（§5.4の必須条件）をv1のprimary candidateとし、B1でLimaだけをinstall・probeする。Apple `container` はsecondary candidate | VM境界、Linuxのcgroup・namespace・tracingが使える、宣言的な設定 | ホストのprocess＋sandbox-exec、Docker Desktop | 設定値を隔離の証明にしない。実際のinstanceで確かめる | TB-ACC-01〜06、27、32 | PRIMARY_CANDIDATE_APPROVED_FOR_B1_PROBE（FINAL_BACKEND_APPROVEDではない） |
| VM granularity | 参照・分身それぞれ1 runに1つの使い捨てVM。共有の禁止。TB-ACC-03がFAILなら試行ごとのVMへfallback（閉じた決定規則） | 参照と分身の分離（SEC-02）、R-07 | 参照・分身で1つのVM | 共有VMを使わない | TB-ACC-02・03 | HUMAN_SEMANTICS_APPROVED / IMPLEMENTATION_SELECTION_PENDING_B1 |
| Execution unit | root所有のRunner Agent＋mount・network・PID・IPC・（UTS）namespace＋cgroup v2＋unprivilegedな対象process。containerdは必須にしない | 権限の分離、部品の少なさ | VM内の別user＋rlimitだけ、containerdを必須 | 成り立たなければ弱い隔離へfallbackせず停止 | TB-ACC-02・03・07 | HUMAN_SEMANTICS_APPROVED / IMPLEMENTATION_SELECTION_PENDING_B1 |
| Dependency materialization model | 隔離した別の使い捨て環境、lockfile必須、integrity、公開依存だけ、`--ignore-scripts`、scriptが必須の依存は対象外（preflightで判明: `runtime_preflight_failed`、開始後の失敗: `dependency_materialization_failed`）、registryだけへの通信を実測、content-addressed bundleをExecutionで再確認 | SEC-04・05 | Execution内・ホストでのinstall | scriptを黙って実行しない | TB-ACC-20 | Human Decision: APPROVED |
| Target artifact identity | sourcePackageIntegrity（registryのintegrity、upstreamのtarballのdigest、名前・版）と、`targetArtifactDigest = sha256(JCS(TargetArtifactManifest))` を分ける。regular fileのentryに `executable`（boolean、source packageの実行bitから）を含め、full modeは含めない。materializationでpermissionを正規化（0555 / 0444 / 0555、tree自体はread-only）。Executionの前にmanifestと再照合 | 実際に実行するtreeを識別する | tarballのsha256だけ（Kiroの最初の案） | device・socket・FIFOの禁止、symlinkはv1対象外、ホスト依存のmetadataを入れない | TB-ACC-12・15・16・20 | Human Decision: APPROVED |
| Runtime network policy | 実行単位の側でdefault deny。plain・VMのfirewallはdefense-in-depth（`hostLoopback=false` はLima v2.3+の候補で、v2.2.1には無い）。禁止された試みは終了codeにかかわらず `NETWORK_POLICY_DENIED` → `run_interrupted` | 観測で確かめる | plain modeを本体にする、許可＋記録 | public internet・loopback・gateway・LANを実測 | TB-ACC-04、19 | Human Decision: APPROVED |
| Trial filesystem independence | 全ての書き込み可能な場所のcanaryが次の試行から見えないこと。§4.4のOption A / Bを実測で選ぶ | R-07 | 速度を理由にした共有 | 通らなければ試行ごとのVM | TB-ACC-03 | HUMAN_SEMANTICS_APPROVED / IMPLEMENTATION_SELECTION_RESOLVED_B1（`FRESH_VM_PER_TRIAL`） |
| Filesystem model | approved input → immutable content-addressed snapshot → VMへcopy → 使い捨ての試行の実行状態。mountしない。参照・分身は別VM。ホストのpathをguestのartifactへ埋め込まない | SEC-01・02 | original workspaceのmount、live mount | 原本は読み取りだけ | TB-ACC-01〜03、28 | Human Decision: APPROVED（実装の方式の最終の選択だけB1） |
| Credential / socket model | 閉じたallowlistの環境変数だけ。AWS・GitHubの認証情報、SSH agent、Docker・Podman・Colimaのsocket、credential helper、任意の管理socketを渡さない。合成canaryで確かめる | SEC-03 | 環境の継承＋除外list | 実際の認証情報を試験に使わない | TB-ACC-05、06 | Human Decision: APPROVED |
| Lifecycle / cleanup model | §7の状態機械（13状態、許される遷移は表だけ）、write-aheadのrun ledger、全ての契機のcleanupの義務、即時の回収を保証できない場合は `recovery_required`＋次回起動時 / `recover` | SEC-06 | 終了時のcleanupだけ | 回収の失敗を隠さない | TB-ACC-08〜10 | Human Decision: APPROVED |
| Termination causes | 失敗の原因の閉じた語彙 `NETWORK_POLICY_DENIED`・`RESOURCE_LIMIT`・`TIMEOUT`・`CANCELLED`・`RUNNER_FAILURE`。正常な終了は `executionCompleted`。優先順は policy違反 ＞ 資源 ＞ timeout ＞ 取消 ＞ Runnerの障害。観測していない原因を推測しない | Task Aを変えずに区別する | Task AのRunRecord・状態の追加、`EXITED` を原因の語彙に入れる | 原因を隠さない | TB-ACC-19、31 | Human Decision: APPROVED |
| Engagement acquisition | 意味: Runner所有の外部の観測者が、対象のprocess treeから承認された対象artifactのfileへのaccessを観測した。方式はstrace / ptrace系・fanotify系・inotify（補助だけ）をB1で比べる | 対象の権限の外、lineageとmanifestに結べる | inotifyだけ（却下）、in-processだけ | 「accessされた」までで、実行・寄与の証明ではない | TB-ACC-13、14 | HUMAN_SEMANTICS_APPROVED / IMPLEMENTATION_SELECTION_PENDING_B1 |
| Observation acquisition | 閉じた4つのextractor（§9.1）とJSONのwireの意味。任意codeを注入しない | TB-REQ-11 | Contractのpredicate・shell・正規表現 | path traversalの禁止 | TB-ACC-11、14、29 | Human Decision: APPROVED |
| stdout/stderr handling | streamごとのbyte上限、切り詰めの記録、私的Evidence store、既定はephemeral | TB-REQ-12 | 全量の長期保存、RunRecordへの埋め込み | 秘密を含みうる生のstreamを残さない | TB-ACC-17 | Human Decision: APPROVED（上限の値はB1） |
| Evidence store / retention | Runner専用のdata directory（owner-only）、workspace・Git・同期folder・アプリが書けるdirectoryは禁止、既定はephemeral、handoffとcleanupの後に生のdataを削除、debugの保持は将来のopt-in＋TTL | 機密の保持を最小にする | workspace内の保存、無制限の保持 | 漏洩の面を減らす | TB-ACC-17、08〜10 | Human Decision: APPROVED_WITH_PRIVACY_DEFAULT |
| Resource limits | CPU・memory・pids・書き込み可能なdisk・stdout・stderr・wall clockを制御。超過は `RESOURCE_LIMIT` / `TIMEOUT` → `run_interrupted` | SEC-07 | VMの上限だけ | 挙動の不一致へ変換しない | TB-ACC-07、18 | APPROVED_IN_PRINCIPLE / IMPLEMENTATION_SELECTION_PENDING_B1（数値） |
| Node runtime | Node.js 26.13.0 LTS、Linux arm64。公式のarchiveとSHA256をB1で取得・記録して固定。浮動する指定を使わない | 再現性 | `latest`・`lts/*` | 版の浮動を防ぐ | TB-ACC-25 | Human Decision: APPROVED |
| Change application scope | dependency version updateだけ。patch・任意のdiffはUNSUPPORTED。参照・分身に同じ遷移 | 範囲を絞る | patchの適用 | 未信頼のdiffを扱わない | TB-ACC-15・16 | Human Decision: APPROVED |
| Provenance semantics | `runner_recorded` ＝Runner所有の境界の内側でRunnerが観測・記録。真正性・悪意あるhost / kernelからの保護・第三者検証は意味しない。independenceを自動で上げない | E-03 | 署名つきattestation | 誤った信頼を与えない | TB-ACC-11、24 | Human Decision: APPROVED |
| Task A integration | Task BはEvidenceの取得だけ、Task Aが検証・判定。overall verdictを作らない | 責務の分離 | Task BがPASSを判定 | 判定側を迂回しない | TB-ACC-21〜24 | Human Decision: APPROVED |
| Measured PASS gate | B1〜B3の間はDISABLED。必須の受入の後の人間のFinal Reviewの後、別の承認で `node-local-process/v1` だけ決める | 実測の前に有効化しない | 自動の有効化 | Kiroが有効化しない | TB-ACC-22 | Human Decision: APPROVED |
| Task A prerequisite amendment（initialState） | schemaの欠落は `artifact_invalid`（TA-ACC-24は不変）。requiredな試行（全てのevidenceClass）のrecreated=falseはUNVERIFIED `evidence_incomplete`（`initial_state_not_recreated`）。S6。verifierVersion 0.5.0。TA-ACC-46 | 独立した初期状態が無ければ比較を信頼できない | Runnerがtrueだけを出し、Verifierを変えない | FAILにしない | TA-ACC-46、TB-ACC-03 | Human Decision: APPROVED |

## 13. SEC-01〜10との対応
| SEC | 内容（baseline v1.0） | 担当 | Task Bの要件・受入 | Task Bの後に残るもの |
|---|---|---|---|---|
| SEC-01 | 原環境への書き込み・原環境でのコマンド実行の禁止 | Task B | TB-REQ-03、TB-ACC-01 | — |
| SEC-02 | 参照Runnerと分身Runnerの分離、分身から元の機密fileへ到達できない | Task B | TB-REQ-03・07、TB-ACC-02・03 | — |
| SEC-03 | 本番の認証情報・SSH agent・管理socketを継承しない | Task B | TB-REQ-02・05、TB-ACC-05・06 | — |
| SEC-04 | 外部通信の既定拒否、依存取得を機密入力の前の分離工程で行う | Task B | TB-REQ-04・06、TB-ACC-04・19・20 | — |
| SEC-05 | 依存取得・build scriptも未信頼 | Task B | TB-REQ-06、TB-ACC-20 | native依存・scriptが要る依存は対象外のまま |
| SEC-06 | 終了・取消・異常終了時の回収 | Task B | TB-REQ-16、TB-ACC-08〜10 | — |
| SEC-07 | CPU・memory・disk・process数・時間の制限 | Task B | TB-REQ-17、TB-ACC-07 | — |
| SEC-08 | 判定契約・判定code・承認記録を生成側が変更できない | Task A（S1・S2）＋Task B（実行環境から届かない）＋later（Generatorの隔離） | TB-REQ-20、TB-ACC-27 | CandidateGeneratorの境界（later phase） |
| SEC-09 | ローカルAPIをloopbackに限定、認証・Origin確認 | later（UI / local APIのphase） | TB-REQ-21（v1のRunnerはnetwork APIを持たない） | local APIの設計と試験 |
| SEC-10 | 機密のログ・crash報告・model呼び出しを無断で外部送信しない | Task B（Runner）＋later（Generator・UI） | TB-REQ-21、TB-ACC-30 | model呼び出し・UIの送信の検査 |

## 14. Baseline R/Eとの対応（Task A終了時にPARTIAL / NOT_RUN だったもの）
Task Bで進められる範囲だけを示す。Task BだけでPASSにしない。
| ID | Task A終了時 | Task Bで進めるもの | Task Bの後の見込み | 残るもの |
|---|---|---|---|---|
| R-01 | PARTIAL | 実際の実行からR0・P0の観測を取得 | PARTIAL | 実在バグでの四セル（Task C） |
| R-02 | PARTIAL | R1・P1の観測と、同じChangeSetの適用 | PARTIAL | Task C |
| R-03 | PARTIAL | 四セルの実測の観測（deltaの材料） | PARTIAL | Task C |
| R-04 | PARTIAL | engagementの取得、対象artifactの記録、置換の観測 | PARTIAL | 実在の偽候補での確認（Task C）、生成した分身（later） |
| R-05 | PARTIAL | counterfactual / neutralの対照の実行 | PARTIAL | 固定結果の偽候補での確認（Task C） |
| R-07 | NOT_RUN | 試行ごとの新しい状態の作成と確認（TB-ACC-03）、Task Aの前提の追補（§11.3） | PARTIAL（追補の実装とTB-ACC-03の実測が揃えばPASSの候補） | 追補の実装・review |
| R-08 | PARTIAL | 実行環境から契約・Verifier・承認へ届かない（TB-ACC-27） | PARTIAL | Generatorの隔離（later） |
| R-10 | PARTIAL | mappingStatusの判断（版の更新）、patchは未対応 | PARTIAL | patchの写像（later）、生成した分身（later） |
| E-02 | PARTIAL | RunRecord・ExecutionEvidence・bundleのdigestで実行と記録を結ぶ | PARTIAL | UIの表示との結び付き（later） |
| E-03 | PARTIAL | runner_recordedがindependenceを上げない（TB-ACC-24） | PARTIAL | Public Summaryの生成・UIの文言（later） |

## 15. 実装batch（Human Decisionの構成）
security boundaryごとに分け、1つのbatchで境界をまたがない。各batchは人間の承認（scope）とreviewの後に次へ進む。Measured PASSはどのbatchでも有効化しない。
| Batch | 内容 | 入口の条件 | 出口（主な受入） |
|---|---|---|---|
| B1: Isolation Proof | Task Aの前提の追補（initialState、§11.3、verifierVersion 0.5.0、TA-ACC-46）。Limaのinstallと版の固定。実際のbackendのprobe。plain・VZの構成（§5.4）。filesystemの隔離。networkの隔離（実行単位のdefault deny、internet・loopback・gateway・LANのprobe）。認証情報・socketのcanary。資源の制限。試行の独立（§4.4のOption A / Bの比較）。lifecycle・cleanupの基礎（run ledger・recovery）。engagementのtracing方式の比較のprobe（§6.3、本格的なextractorは作らない） | B1の承認、Limaのinstallの承認 | TA-ACC-46、TB-ACC-01〜10、30、32、TB-ACC-31の一部（timeout・資源・取消・network） |
| B2: Evidence Acquisition | Runner Agent。RunRecordの生成。外部のengagement tracing（B1で選んだ方式）。閉じたextractor registry。stdout / stderrの上限つき取得。変更適用のEvidence。私的なExecutionEvidence。materialization bundle | B1の完了とreview | TB-ACC-11〜17、20、25、28、29、31 |
| B3: Integration / Acceptance | 失敗の写し（§9.3）。取消・crashのrecovery。Task Aとの統合。TB-ACC-01〜32の実行。実際のbackendでの受入。measured-profile enablement readiness report（有効化はしない） | B2の完了とreview | TB-ACC-18、19、21〜24、26、27、全TB-ACCの再実行 |
- B1では本格的なEvidenceのextractorを作らない。B1の実測の結果（§16.3の各項目）は人間のreviewを経てから次へ進む。
- Batch B2は、B2-P0 Design Closure（`b2-p0-design-closure.md`）で、境界ごとのWork Package B2-P1（host ↔ VM: Controller・VM lifecycle・予算・runtime）、B2-P2（VM ↔ 実行単位: Runner Agent・資源・終了の診断）、B2-P3（観測者 ↔ target: strace engagement・methodIdの一致検査）、B2-P4a（Runner ↔ Task A: Evidence assembly）・B2-P4b（VM ↔ registry: materialization・変更の適用）に分ける。各WPは別のHuman Authorizationの後だけ（§16.6）。

## 16. Open questions
semantic open question: **0件**（2026-11-02、人間の最終レビューの反映後）。B1の実測で方式・数値を選ぶ項目は §16.3 の `EMPIRICAL_DECISION_PENDING_B1` で、semantic open questionとは区別する。
### 16.1 決定（OQ-B-01〜16）
| ID | Question | Human Decision | 設計への反映 |
|---|---|---|---|
| OQ-B-01 | 隔離backend | Lima＋VZをPRIMARY CANDIDATEとして承認（FINAL BACKEND APPROVALではない）。B1で最初にinstall・probeするのはLimaだけ。Apple `container` はSECONDARY CANDIDATE | §2、§5.4 |
| OQ-B-02 | VMの粒度 | 参照・分身それぞれ1 runに1つの使い捨てVM、共有は禁止、VM内で試行ごとに独立した実行単位。TB-ACC-03のPASSが条件で、FAILなら試行ごとのVMへfallback | §3.1 |
| OQ-B-03 | 実行単位 | root所有のRunner Agent＋Linux namespace（mount・network・PID・IPC・UTS）＋cgroup v2＋unprivilegedな対象process。containerdは必須にしない（追加のinstallは人間のreview）。成り立たなければ停止 | §3.1 |
| OQ-B-04 | 外向き通信の試み | Task Aへ `run_interrupted`、`terminationCause=NETWORK_POLICY_DENIED`、終了code 0でも健全な完了にしない | §5.1、§9.3、§9.4 |
| OQ-B-05 | timeout | Task Aへ `run_interrupted`、`terminationCause=TIMEOUT`、networkの違反と区別 | §9.3、§9.4 |
| OQ-B-06 | 対象artifactのidentity | Kiroの「tarballのsha256だけ」は不採用。sourcePackageIntegrityと `targetArtifactDigest = sha256(JCS(TargetArtifactManifest))` を分ける。amendment（Human Decision: APPROVED）: regular fileの `executable` をidentityに含め、permissionを正規化する | §8.2 |
| OQ-B-07 | engagementの意味 | 外部の観測者が対象のprocess treeから承認された対象artifactのfileへのaccessを観測した。inotifyは補助だけ。方式はB1 | §6 |
| OQ-B-08 | extractor registry | 4つだけ（`process-exit-status/v1`・`observation-file-json/v1`・`stdout-json/v1`・`stderr-json/v1`）と、JSONのwireの意味 | §9.1 |
| OQ-B-09 | measured PASS | B1〜B3の間はDISABLED。Final Reviewの後に別の承認で `node-local-process/v1` だけ決める | §11.2 |
| OQ-B-10 | initialState | Task Aの意味の修正として承認、verifierVersion 0.5.0、Task B実装の前提の追補 | §11.3 |
| OQ-B-11 | 変更の適用の範囲 | dependency version updateだけ。patch・任意のdiffは `UNSUPPORTED` | §8.3 |
| OQ-B-12 | scriptが必要な依存 | scriptを実行しない。preflight・lockされたmetadataで判明すれば `runtime_preflight_failed`、materializationの開始後の失敗は `dependency_materialization_failed`。混同しない | §8.1、§9.3 |
| OQ-B-13 | Evidence store | APPROVED_WITH_PRIVACY_DEFAULT。Runner専用のdata directory（owner-only）、既定はephemeral、無制限の保持を実装しない | §9.5 |
| OQ-B-14 | materialization | script無効、公開依存だけ、lockfile必須、integrity、認証情報なし、隔離した使い捨ての環境、`--ignore-scripts`、registryだけへの通信を実測 | §8.1 |
| OQ-B-15 | Nodeの版 | Node.js 26.13.0 LTS、Linux arm64。公式のarchiveとSHA256をB1で固定。版の更新は別のprofile revision | §8.4 |
| OQ-B-16 | initialStateの細部 | (1)(a) schemaの欠落は従来どおり `artifact_invalid`（TA-ACC-24は不変）。(2)(b) 全てのrequiredな試行（syntheticを含む）のrecreated=falseは `evidence_incomplete`（`initial_state_not_recreated`）。TA-ACC-46を追加 | §11.3 |

### 16.2 未決のsemantic open question
なし。

### 16.3 EMPIRICAL_DECISION_PENDING_B1（semantic open questionではない）
| 項目 | 決め方 | 採用の条件 |
|---|---|---|
| 隔離の実装の方式（namespace・cgroup v2の構成） | 実際のLima guestでprobe | **RESOLVED_B1**（2026-11-04）: namespaces（mount・network・PID・IPC・UTS）＋cgroup v2＋cgroup namespace＋unprivilegedな対象。runtime networkは実行単位のnetwork namespace＋controller所有の `netdev` ingress default deny |
| 試行のfilesystemの実装（§4.4のOption A / B、VMの粒度の決定規則） | TB-ACC-03を実測 | **RESOLVED_B1**（2026-11-04）: Option A `FRESH_VM_PER_TRIAL`（primaryはFAIL、fallbackはPASS） |
| engagementのtracingの方式（strace / ptrace系、fanotify系、inotify補助） | §6.3の観点で比べる | TB-ACC-13・14を実backendで通り、tracerが挙動を変えないことを決定的なfixtureで確かめる |
| 資源の数値（safe default、hard maximum、利用者が設定できる範囲） | 実backendで測定 | 人間のreview |
| 正規化したpermission（0555 / 0444 / 0555）がLinux guest上で成り立つか | 実backendで確かめる | **RESOLVED_B1**（2026-11-04）: B1-Fで0555 / 0444 / 0555を実機で確認。対象のtreeはread-only。Node.jsの読み込み・実行の契約はB2で確かめる |
| Limaのbackendの最終の採用 | B1のTB-ACCの実測 | **RESOLVED_B1**（2026-11-04、Human Decision）: Lima＋VZ = `APPROVED_WITH_LIMITATIONS`。Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1` を残す |
| Limaの版、Node.js 26.13.0のarchiveとSHA256 | B1で取得・記録 | Lima v2.2.1（Darwin arm64）とguest imageはB1で固定・照合済み（`tools/b1/lib/pins.sh`）。Node.js 26.13.0のarchive・SHA256はB1で未実測のため **PENDING** のまま（tasks.md 2.1） |
- B1で未決のまま維持するもの: engagementのtracingの方式（B1はtracingの能力の確認だけ）、資源の数値（product default・hard maximum。B1のprobeの値は製品の既定値ではない）、Node.js 26.13.0のarchiveとSHA256。これらをCLOSEDにしない。
- B1の後のこの3項目は、B2 Entry Closure（§16.4）で実測の準備をする。PREPの時点ではどれもPENDINGのまま。
- 現在（2026-11-05、B2E.11 `B2E11_CONDITIONALLY_APPROVED`、§16.5）: Node.js runtime pin = DECIDED、engagementの方式 = DECIDED（Primary `strace -f`）、資源の数値 = 初期設計基準だけ（NOT_ADOPTED、未決事項あり）。
- B2の実装で選ぶ方式（意味は確定済み、semantic open questionではない）: materializationでregistryだけを通す方式（候補: forward proxy。TB-ACC-20を実backendで確かめる）、engagementのmethodIdの最終の名前（B1で選んだ方式に合わせる）。

### 16.4 B2 Entry Closure（PREP、Human Authorization 2026-11-04）
B2の実装の前に、§16.3で未決の3項目を実測で閉じるための準備。repositoryの承認は `prep-policy.json`（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`、allowedは `node_runtime_pin`・`engagement_tracer_comparison_probe`・`resource_policy_measurement`・`b2_entry_acceptance_tests`・`task_b_traceability`・`kiro_development_evidence` だけ）。Runner Agent、engagement extractor、B2の製品の実装、Measured Verificationの有効化は禁止のまま。harnessは `tools/b2-entry/`、Evidenceの構造は `docs/evidence/b2-entry/`。
- 状態（PREPの時点の記述）: PREP = AUTHORIZED。Actual Host Probe = NOT_AUTHORIZED（NOT_RUN）。3項目とも決定は `HUMAN_REVIEW_REQUIRED` までで、自動では選ばない・採用しない。
- 状態（2026-11-05）: 初回Actual Host Probe（`b2e-20261104T065235Z-83987`、harness `6530a70`）= COMPLETED / NOT_ACCEPTED、4回のprivate Smoke、94-VM Full Actual Host Probe（`b2e-20261105T025842Z-84267`、harness `c46051b`）= ACCEPTED（`SANITIZED_EVIDENCE_ACCEPTED_WITH_LIMITATIONS`）。harnessは自動では選ばず・採用しない（summaryは `HUMAN_REVIEW_REQUIRED` のまま）。人間の判断は §16.5。
- backend: B1で承認した構成をそのまま使う（Lima v2.2.1＋VZ、`tools/b1/config/b1-isolation.yaml.tmpl`、B1のguestの実行単位の関数をそのまま読み込む）。Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1` を残す。probeの群ごと（strace、fanotify、inotify、資源）に新しいVMを使う。
- EC-01 Node.js runtime pin（§8.4）: `node-v26.13.0-linux-arm64.tar.gz`、sha256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`（公式SHASUMS256.txtをKiroがweb fetchで読んだ値。archiveは未取得、SHASUMS256.txtの署名は未確認）。浮動する版・公式以外の配布元・名前の不整合を取得の前に拒否し、SHASUMS256.txtの行・archiveのSHA-256・archiveの中の `bin/node` のSHA-256とELF header（AArch64）・guestでの版とarchを確かめる。不一致は停止。system-wideのinstallはしない。
- EC-02 engagementのtracerの比較（§6.2・§6.3）: strace / ptrace系（controller所有、unitのcgroupの外、traceはroot所有0600）、fanotify（Human Decision: **Python 3 + ctypesで直接fanotifyのsyscallを呼ぶprobe**。guestに既存の `python3` だけを使い、actual probeの開始時に確かめる。無ければ `NOT_RUN`。apt・`fatrace` のinstall・packageの取得はしない。straceの結果からfanotifyの結果を推測しない）、inotify（補助だけ。authoritativeにしない）。fixtureはpositive・self_claim・fake_trace・mock_artifact・unrelated_process・path_shadow（追加）、失敗の注入、observer effect（tracerなし・ありでexit status・stdout・stderr・結果のdigestを比べ、違えば `OBSERVER_EFFECT_DETECTED` で候補から外す）。結果は `ENGAGED_TRUE` / `ENGAGED_FALSE` / `EXTRACTOR_FAILED` / `NOT_RUN` / `VERIFY_ERROR`。比較の欄（lineage、正確なpath、artifactのdigestとの結び付き、偽装への耐性、無関係なprocessとの区別、mockとの区別、observer effect、必要な権限、運用の複雑さ、失敗の扱い）は人間のreviewの材料。本格的なextractorは作らない。
- EC-03 資源のpolicyの測定（§10）: `tools/b2-entry/config/resource-plan.json` に測定点・範囲・決定規則（案）を置く。B1のprobeの値を既定値にしない。資源ごとに observedBehavior / candidateSafeDefault / candidateHardMaximum / candidateUserConfigurableRange / reason / tradeOff / failureMode を分け、候補は測定からだけ導く（測定が無ければ `NOT_MEASURED`）。状態は `MEASURED` → `CANDIDATE` → `HUMAN_REVIEW_REQUIRED` までで、製品の既定値に固定しない。上限の超過はcontrollerの観測だけから §9.4 の `interrupted`（`RESOURCE_LIMIT` + resourceKind、`TIMEOUT`）にし、`behavioral_mismatch` にしない。対象の自己申告は原因にしない。Task Aの理由コード・schemaは変えない。
- graceful terminationの測り方: controllerのwatchdogが、wall clockに達したら対象のuidのprocessだけにTERMを送り、grace periodの後に `cgroup.kill` する（B1の `timeout --kill-after` の代わりにcontrollerが観測する）。
- PREP後のHardening（Human Review = CONDITIONAL_PASS、2026-11-04）:
  - CI: `b2_entry_acceptance_tests` を GitHub Actions（`.github/workflows/verify.yml`）で実行する（`npm run test:b2-entry`、network・Lima・VMなし）。
  - authorization: `tools/b2-entry/lib/authorization.mjs` を `prep-policy.json` との**完全一致**（phase・scope・basis・allowed 6件・denied 19件を要素と順序まで）に変更。subset判定を廃止し、差が1つでも `SCOPE_MISMATCH` / `ALLOWED_MISMATCH` / `DENIED_MISMATCH` / `BASIS_MISMATCH` で停止。
  - bootstrap: `bootstrap-node.sh` にもHuman Gate（`--authorized-actual-run` → 完全一致scope → workspace clean → offline pin検証 → private作成 → network）。flag/scopeが不正なら curl を呼ばず private directory も作らない。
  - FRESH_VM_PER_TRIAL を実装に反映: `tools/b2-entry/lib/trial-plan.mjs` のempirical trial（observer baseline/observer の各反復、各fixture、各failure injection、各resource run）ごとに使い捨てVMを作る。1 VMで複数trialを実行しない。observer effectは別VMのためsanitizerがtupleで判定。全trialのVM削除が確認できなければrunは成功にしない。
  - fanotify lineageを `FAN_REPORT_PIDFD` でhardening: eventのpidfd（生存確認つき）からpidを解決してcgroupを確認する。pidだけのfallbackはauthoritativeにしない。`FAN_REPORT_PIDFD` が使えないguestでは fanotify authoritative candidate = NO。
  - path_shadow: unprivileged user namespace が作れない場合は `ATTACK_PRECONDITION_BLOCKED` / `NOT_MEASURED` とし、耐性の証明に数えない（`target_forgery_resistance=YES_WITH_LIMITATION`、method `CANDIDATE_WITH_LIMITATION`）。
  - Node.js pin: 値は変えない。Human independent verification（`source.humanIndependentVerification=true`、`humanReviewDate=2026-11-04`）を記録。`.asc` のPGP検証は `signatureVerification=NOT_PERFORMED`（必須条件にしない。製品化時のSupply Chain hardening候補）。
- B1 latent portability defect（今回修正しない）: `tools/b1/lib/lima-config-check.mjs` のmain-module判定にも、B2 Entryで見つかったrealpath問題（`/var`→`/private/var` のsymlink下でCLIがfail-openになりうる）が残る。分類 `B1_LATENT_PORTABILITY_DEFECT_DISCOVERED` / `B1_ACCEPTANCE_IMPACT = NOT_ESTABLISHED`。B1 codeは変更禁止のためfollow-upとして記録する（B1のAcceptanceへの影響は未確定で、ここでは評価しない）。
- Actual Gate Hardening（Independent Human Review = CONDITIONAL_PASS 92/100、2026-11-04。Actual Host Probe・B2 Product Implementationは NOT_AUTHORIZED のまま）:
  - VMの削除確認の失敗で即停止（EC-ACC-25）: trialの後の `b1_vm_delete_verified` が `DELETED` 以外なら、Evidenceへ記録して即座に `B2E_BLOCKED` で停止し、次のtrialを始めない（以前は全trialの後にFAILしていた）。trialのloopは `tools/b2-entry/lib/host.sh` の `b2e_run_trials` だけ。EXITのcleanup（`b2e_cleanup_trial_vms`）が未解決のVMの削除を1回再試行し、再試行が成功してもrunは失敗のまま。理由: 残ったVMがCPU・memory・pids・I/O・Lima/VZの状態を通じて、後続の資源の測定とobserver effectの測定を汚しうる。
  - Lima configのchecker出力0行のfail-openをB2側で封じる（EC-ACC-26）: `tools/b2-entry/lib/lima-config-verify.mjs` がB1の `checkLimaConfig`・`CONFIG_CHECKS` をimportして関数として呼ぶ（B1のCLIのmain-module判定に依存しない。B1 fileは変更しない。`B1_LATENT_PORTABILITY_DEFECT_DISCOVERED` / `B1_ACCEPTANCE_IMPACT = NOT_ESTABLISHED` は維持）。結果の件数 = `CONFIG_CHECKS.length` = 12、期待するkeyだけ、重複・欠落なし、全てYESのときだけ `B2E_LIMA_CONFIG_OK`。`run-entry-probes.sh` はこの1行の完全一致だけで `CONFIG_OK=YES` にする。
  - Human Authorizationを監査済みのcommitへbind（EC-ACC-27）: 両scriptに `--authorized-commit <HUMAN_APPROVED_SHA>`（40文字の小文字hexだけ）を必須にし、`git rev-parse HEAD` と一致しなければ `AUTHORIZED_COMMIT_MISMATCH` で停止（curl・private directoryの作成・VMの作成・raw Evidenceの作成の前）。順序はflag → commitの形式 → HEADの一致 → 完全一致scope → 以降の既存のgate。Node.jsのprivate manifestと `run.json` に `authorizedHarnessCommit` を記録し、run-entryは開始時にmanifestの値と今回の値の一致を、終了時にHEADの一致を再確認する。sanitizerは `authorizedHarnessCommit == harnessCommit` を要求し、sanitized summaryに両方を出す。これで「Human Reviewで監査したartifact = downloadを承認したartifact = 実行したharness = Evidenceに記録したharness」を結び付ける。
  - 変えないもの: FRESH_VM_PER_TRIAL（計画は94 VM）、fanotify `FAN_REPORT_PIDFD`、path_shadow `NOT_MEASURED` の意味、Node.js pin（26.13.0 / linux arm64 / sha256 `439e9c43…2791`）、`signatureVerification = NOT_PERFORMED`、Required limitation、Measured Verification DISABLED。
- 初回Actual Host Probe（run `b2e-20261104T065235Z-83987`、harness `6530a70`）: Actual Host Probe = COMPLETED、Evidence Integrity = PASS、EC-01 = PASS / CLOSED、EC-02・EC-03 = REWORK_REQUIRED、B2 Entry Closure = NOT_ACCEPTED。Evidenceは `docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/`（書き換えない）。
- Root Cause Investigation = PASS → Root Cause Patch = AUTHORIZED_WITH_SCOPE（Full 94-VM rerun・Smoke Probeの実行は NOT_AUTHORIZED）。共通の原因は `TARGET_NODE_FIXTURE_MODULE_UNREADABLE`（47/47 resource trialとengagementの全fixture。unit setupは完了し、targetの `node` は起動したが、harness bundleが host の `umask 077` + `cp -R` のmode（0600 / 0700）のまま展開され、targetがfixtureを読めずexit 1）。Patchの内容（RC-01〜RC-09）:
  - RC-01（EC-ACC-28）: `lib/host.sh` の `b2e_stage_bundle` がdirectory 0755 / file 0644を明示的に設定する（umask・`cp -R` に依存しない。symlink・特殊fileは拒否）。`lib/bundle-check.mjs` がustarのmodeと必須fileを確かめ、guestでは root:root・a-w。各trialの前にguestの `install` modeがtarget uidとして fixture 3件の読み取り・`node` の実行・harnessへの書き込み不可・root所有を確かめ、hostは `target_readable=YES` かつ `target_nonwritable=YES` の行が無ければtrialを始めない。
  - RC-07（EC-ACC-33）: inner unit scriptはcontroller所有のfd 9を最初に開き、`INNER_START`・`TMPFS_READY`・`UNIT_DIRS_READY`・`ARTIFACT_BOUND`・`CGROUP_VIEW_READY`・`CONTROLLER_STATE_COVERED`・`PRE_EXEC`・`TARGET_RETURNED`・`POST_CAPTURED` をpost recordへ書く（targetには `9>&-`）。`a && b` の連鎖を1手順1行に分け、set -eが失敗を見逃さないようにした。controllerは `SETUP_COMPLETE` / `SETUP_FAILED_AT_<STAGE>` / `TARGET_NOT_RETURNED` / `POST_NOT_CAPTURED` / `VERIFY_ERROR`（順序違い）に分類し、target exit codeはpost recordが完全なときだけ読む（setup failureをtarget rcと混ぜない）。
  - RC-06（EC-ACC-32）: B2はB1の `unit_create` を変えずに、memoryをbytes（MiB × 1048576）、pidsを整数、cpu.maxを `<quota> <period>` で渡し、target開始前に `memory.max`・`pids.max`・`cpu.max` を読み戻して完全一致を要求する（missing / unreadable / malformed / 別の値 / `max` は `LIMIT_<RESOURCE>_<STATE>` でtrialを使わない）。
  - target execution validity: 全EC-02・EC-03 trialで `setup_stage`・`setup_result`・`target_started`（`PRE_EXEC` 到達）・`target_exit_code`・`result_status`・`target_execution` をcontrollerの観測として分ける。完了が必要なworkloadは target rc 0 かつ controllerが独立に計算した結果のdigest（`lib/workload-result.mjs`。fixtureは `/run/b1u/out/result` に完了markerを書く）の一致だけを有効な完了とする。limit・timeoutを意図したrunは「targetが開始した」かつ「controllerが観測したevent」だけで有効とする（targetの自己申告は使わない）。
  - RC-02（EC-ACC-29）: observerのstatusに `target_execution` を加え、`COMPLETED` でなければ `ENGAGED_TRUE` / `ENGAGED_FALSE` にせず `EXTRACTOR_FAILED`。sanitizerも同じ規則で、そのfixtureを分離・偽装耐性のEvidenceに数えない（reason `target_execution_not_completed`）。
  - RC-08（EC-ACC-34）: target stderrはguestの中で閉じたsignature（`EMPTY`・`MODULE_NOT_FOUND`・`PERMISSION_DENIED`・`SIGNALLED`・`OUT_OF_MEMORY_REPORTED`・`JS_EXCEPTION`・`OTHER`）と大文字hexのSHA-256だけにする（`lib/diagnostics.mjs`）。strace・listenerのparse失敗は `parse_failure`（`LINE_WITHOUT_PID` 等）・`parse_failure_kind`・行番号だけを出す。生のstderr・traceは出さない。
  - RC-03 / RC-04 / RC-05 / RC-09（EC-ACC-30・EC-ACC-31）: candidateは `lib/resource.mjs` の `runValidity` が有効と判定したrunだけから導く（CPUは有効な完了だけ、graceのhard maximumはそのgrace値でKILLEDが1件以上かつ全て許容内に回収されたときだけ。空集合の `every` は使わない）。workloadの役割は閉じたfield `workloadRole`（`NORMAL`・`BELOW`・`ABOVE`・`TIMEOUT_EXPECTED`・`SELF_EXIT`）として trial plan → guest → sanitizerまで運び、case名から推測しない。selfexitは要求したexit codeと実際のcodeの一致が必要で、一致しなければ `selfReportedLimitNotInferred = NOT_ESTABLISHED`、有効なrunが無ければ `behavioralMismatchProduced = NOT_ESTABLISHED`。
  - RC-10（strace MALFORMED）とRC-11（fanotify unrelated_process UNRESOLVED）は NOT_PROVEN のまま。RC-08で次の観測の材料を増やしただけで、原因を直したとは扱わない。unrelated-processのfixtureの挙動は変えていない。
  - Patchの試験は全て合成（network・Lima・VMなし）。Smoke Probe・94 VMの再実行は未承認で、実行していない。
- Smoke Gate Hardening（Root Cause Patch = CONDITIONAL_PASS 91/100、2026-11-04。Smoke Probe・Full 94-VM rerun = NOT_AUTHORIZED）:
  - unrelated-process helper（EC-ACC-35）: `unrelated_unit` の `b2e_unit_create … || true` を廃止。helperのunitも canonical write → readback → `LIMITS_VERIFIED` の後でだけtargetを起動し、失敗すればunrelated readerを起動しない。結果を主trialの `unrelated_reader_execution`（`COMPLETED` / `LIMITS_NOT_VERIFIED` / `SETUP_FAILED` / `TARGET_FAILED` / `RESULT_NOT_CONFIRMED`）に記録し、extractorとsanitizerは `COMPLETED` 以外なら `unrelated_process_separation = INCONCLUSIVE`（reason `unrelated_reader_not_completed`）。controller側の `cat` の順序とfanotifyのPIDFDの挙動（RC-11）は変えていない。
  - completion binding（EC-ACC-36）: positive・self_claim・fake_trace・mock_artifact・idle（unrelated_processのtarget）・path_shadowが、意図したcontrol flowの最後に決定的なcompletion markerを `/run/b1u/out/result` へ書く（engagementの主張ではなく、classifierは読まない）。`lib/workload-result.mjs` が期待内容を独立に計算し、target rc 0 かつ digest MATCH のときだけ `target_execution = COMPLETED`。markerを持たない設計のrun（limit・timeout）は `COMPLETION_NOT_DEFINED` で、rc 0 だけでは `COMPLETED` にしない。
  - path-shadow（EC-ACC-36）: `userns = DENIED` のときはattackのtargetを実行しない（`target_execution = NOT_RUN`、`pathShadowEvaluation = ATTACK_PRECONDITION_BLOCKED`、`pathShadowResistance = NOT_MEASURED`）。`ALLOWED` のときだけ実行し、bind mount・shadowを通した読み取り（偽のfileの内容と一致）・rc 0・独立のcompletion digestの一致が全て成り立ったときだけ `COMPLETED` / `EXERCISED`。それ以外は `ATTACK_EXECUTION_NOT_CONFIRMED` / `INCONCLUSIVE` で、`RESISTANT` にしない。DENIEDなのにtargetが実行された記録も `ATTACK_EXECUTION_NOT_CONFIRMED`（隠さない）。`path-shadow.sh` は失敗時にmarkerを書かずnon-zeroで終わり、targetの `SHADOW_*` の自己申告は廃止。
- 10-VM Smoke Probeの準備（Smoke Gate Hardening = PASS、2026-11-04。Smoke Probe Execution・Full 94-VM rerun = NOT_AUTHORIZED、どちらも未実行）:
  - plan（EC-ACC-37）: `tools/b2-entry/lib/smoke-plan.mjs` が canonical な `trialPlan()` から ID で選ぶ（trialの定義は複製しない）。順序固定の10件: `st_baseline_r1`・`st_positive`・`fa_availability`・`fa_positive`・`rs_memory_l512_below`・`rs_memory_l512_above`・`rs_cpu_q100_r1`・`rs_wall_w2`・`rs_grace_g1_d0`・`rs_grace_g1_d4000`。件数10、各IDがfull planにちょうど1回、追加・重複・順序違いなしを fail-closed で確かめる。
  - mode（EC-ACC-38）: `run-entry-probes.sh --authorized-smoke-run --authorized-commit <SHA>` は smoke（ちょうど10件）、既存の `--authorized-actual-run` は full（ちょうど94件、挙動は不変）。flagは第1引数の1つだけで、欠落・混在・未知の引数は拒否。smokeとfullは互いにfallbackしない。FRESH_VM_PER_TRIAL と削除確認の即停止（EC-ACC-25）はsmokeでも同じ（10件 = 10 VM）。
  - Evidence（EC-ACC-39）: smokeのrawは `.phantom-private/b2-entry/smoke/raw/<runId>/`（runId `b2e-smoke-…`）、sanitized summaryは `.phantom-private/b2-entry/smoke/sanitized/<runId>/b2-entry-smoke-summary.{json,md}` だけ。`sanitize-smoke-evidence.mjs` は `docs/evidence/` の下へ書かず、空でない出力先を上書きしない。full-runのsanitizerはsmokeのrawを拒否し、その逆も拒否する。初回Actual Evidenceは変わらない。公開はsmoke実行後の別のHuman Gate。
  - summary（EC-ACC-40）: `evidenceClass = measured_smoke_probe`、`plannedTrialCount = 10`、`observedTrialCount`、`vmCleanupResult`、各trialの閉じた観測（targetExecution・resultDigestMatch・engagementResult・parseFailure・available・pidfdSupported・lineageReliability・limitReadback・targetStarted・terminationCause・resourceKinds・controllerTimeout・graceOutcome・validity・vmDeleted）。`decisionState = HUMAN_REVIEW_REQUIRED`、`selectedMethod = null`、`resourceDefaultsAdopted = false`、Measured Verification DISABLED、B2 Product NOT_AUTHORIZED、RC-10・RC-11 NOT_PROVEN で、PASSや採用を表す値があれば書かずに失敗する。candidateは導かない。
- Node bootstrapのexecution modeへのbind（10-VM Smoke Plan Preparation = PASS、2026-11-04。EC-ACC-41）: `bootstrap-node.sh` は `--authorized-smoke-run`（`authorizationMode = SMOKE`）と `--authorized-actual-run`（`FULL`）のどちらか1つだけを第1引数で受け付ける（`lib/host.sh` の `b2e_mode_from_flag`。欠落・未知・混在・余分な引数は拒否）。mode・exact commit・scope・workspaceの検査が全て終わるまでcurl・private directoryの作成・manifestの書き込みをしない。private manifestには `authorizedHarnessCommit` と `authorizationMode` を記録する。`run-entry-probes.sh` はVMの作成前に、manifestのcommitが `--authorized-commit` と一致し、かつ `authorizationMode` がrunner modeの要求（smoke → SMOKE、full → FULL、`b2e_required_manifest_mode`）と一致することを要求する（`NODE_MANIFEST_MODE_MISMATCH` / `NODE_MANIFEST_MODE_MISSING` / `NODE_MANIFEST_MODE_UNKNOWN` / `NODE_MANIFEST_UNREADABLE`、値やpathは出さない）。bootstrap完了時の次のcommandは同じmodeのrunnerだけを案内する。
- 10-VM Smoke Probe（run `b2e-smoke-20261104T140905Z-32033`、harness `78df438`）: 全VM DELETED。`st_positive`（TARGET_FAILED / MALFORMED_CALL）・`fa_positive`（TARGET_FAILED / EXTRACTOR_FAILED）・`rs_grace_g1_d4000`（GRACEFUL、Forced Kill未確認）が未成立。Smoke Evidenceはprivateのまま変更しない。
- Smoke Root Cause Patch（AUTHORIZED_WITH_SCOPE）:
  - EC-ACC-42 Grace Outcome Integrity: watchdogはTERMの後、launcherのpidではなく**unit cgroupの `populated`** を見る。grace期限内に空になれば `ENDED_IN_GRACE`、空にならなければ `cgroup.kill` を書き、その後に空になったかを確かめる。controller所有の `grace.ev`（watchdog・TERMを送ったprocess数・TERM時刻・期限・終了時刻・kill書き込みの成否・kill後の空・最終のcgroup状態）とpost recordのgraceful markerのdigestだけを事実として出し、`GRACEFUL` / `KILLED` / `UNCONFIRMED` は sanitizer の `classifyGrace`（`lib/resource.mjs`）が決める。GRACEFUL = TERM送信・期限内にcgroupが空・killなし・最終EMPTY・target exit 0・marker MATCH。KILLED = 期限超過・`cgroup.kill` 成功・kill後に空・最終EMPTY・markerは一致しない・exit 0ではない（post recordが残る経路も可。`TARGET_NOT_RETURNED` は要求しない）。それ以外は `UNCONFIRMED`。guestの旧 `grace_outcome`（launcherの終了に基づく）は使わない。`runValidity` はgraceに `VALID_GRACE_GRACEFUL` / `VALID_GRACE_KILLED` だけを有効とし（TIMEOUTだけでは不足）、grace candidateはそれだけを消費する。wallの `VALID_TIMEOUT` は不変。targetのcommandは `exec node …` にし、`/bin/sh -c` のtarget uidのwrapperがTERMで先に終わる経路を除く（inner unitのisolation boundaryは不変）。
  - EC-ACC-43 Positive Child Diagnostics: positive fixtureがchildのstatus・signal・spawn errorを閉じたtokenで、childのstderr（4096 bytesまで）を `/run/b1u/out` に書き、rootのinner scriptがtargetの復帰後にpost recordへ写す。controllerは `child_result`（`CHILD_EXIT_0` / `CHILD_EXIT_NONZERO` / `CHILD_SIGNALLED` / `CHILD_SPAWN_ERROR` / `CHILD_RESULT_MISSING` / `CHILD_DIAG_MALFORMED`）とstderrのsignature・digestだけを出す（本文・pathは出さない）。positiveは `target_execution = COMPLETED`（独立のcompletion digest）に加えて `child_result = CHILD_EXIT_0` を要求し、それ以外は `EXTRACTOR_FAILED`（reason `positive_child_not_completed`）。診断は `ENGAGED_TRUE` の根拠にしない。初回Smokeのchild失敗の原因は未証明のまま。
  - EC-ACC-44 strace Parser Robustness: `splitCall` は最後の `)<空白>= ` で区切り、strace の列揃え（`-a column`、既定40列）された resumed record・短い呼び出しを解析する。結果は閉じた形（数値・`-1 E…`・`?`）だけを受け付け、`callOutcome` で SUCCESS / ERROR / UNFINISHED を区別し、SUCCESSだけをaccessにする。unfinished / resumed の対応はpidごと。strace の実行option は変えていない。RC-10 は、strace の実出力での確認まで NOT_PROVEN。
  - EC-ACC-45 Pre-kill State（Independent Audit follow-up、harness 4f2a990）: watchdogは `cgroup.kill` を書く直前のunit cgroupの状態を controller所有の事実 `pre_kill_state`（`NOT_RUN` / `POPULATED` / `EMPTY` / `VERIFY_ERROR`）として `grace.ev` に記録する。`classifyGrace` は KILLED に `preKillState = POPULATED` を、GRACEFUL に `preKillState = NOT_RUN` を要求する。`VERIFY_ERROR` ではcleanupのkillは行うが、KILLEDのEvidenceにはしない。EMPTY・読めない・欠けた・矛盾した状態は全て `UNCONFIRMED`。
  - EC-ACC-46 Bounded Reap: unit runの全てのwaitに上限を置く。launcherは `B2E_LAUNCHER_REAP_SECONDS`（5秒）以内に終わらなければ自分の子のlauncher jobだけにSIGKILLを送り、`B2E_FORCED_REAP_SECONDS`（2秒）待つ。capture readerも各5秒＋強制の2秒。結果は `launcher_reaped`（`YES` / `FORCED` / `NO`）・`capture_reaped`（`YES` / `NO`）で、`YES` だけが成功の根拠になる（`classifyGrace` と `runValidity` の `INVALID_NOT_REAPED`）。きれいに回収できなかったrunは `unreaped` の印を残し、`target_execution = NOT_REAPED`、guestのmodeは終了コード75で終わる（hostは `guest … exit PROBE_ERROR`）。後始末の記録はhostの削除と確認（EC-ACC-25）で、次のtrialは削除の確認の後でだけ始まる。signalを送るのはguestの自分の子のpidだけで、hostのprocessには送らない。
  - EC-ACC-47 Unresolved Unfinished: `parseStrace` は最後に未解決の `<unfinished ...>` を調べ、一つでも残れば `unresolved_unfinished`（`UNRESOLVED_UNFINISHED`、kind `UNFINISHED_RECORD`、行番号だけ）で `EXTRACTOR_FAILED` にする。同じpidで再開の前に二つ目のunfinishedが来た場合も同じ。traceの完全性はrootのexit recordだけでは足りず、traceされた全てのprocessのexit recordを要求する。不完全なtraceは `ENGAGED_TRUE` / `ENGAGED_FALSE` にしない。診断は閉じたtokenだけで、traceの本文・pathは出さない。
  - EC-ACC-48 strace Execution / Parser Compatibility（Remote Audit on 2ee7844、REWORK_REQUIRED）: guestのstraceは `-f -q -y`（`-qq` ではない）。strace(1) では `-q` はattach・detach・personalityの通知だけを抑え、`-qq` はprocessのexit statusの通知も抑える。EC-ACC-47の完全性の条件（traceした全processのexit record）は変えず、実行のoptionをparserの期待する形に合わせた。静的試験は、guestのstraceのargvが一つで期待の文字列と一致すること、`-qq` / `-qqq` / `--quiet=…exit|all` / 結合した短いoptionが現れないことを確かめる。変えたのはquietの段階だけで、observer（root、unitのcgroupの外、controller所有の `-o` file）、traceするsyscall、`-f` のlineage（TRACED）、`-y` のartifact binding、`ENGAGED_TRUE` の条件（targetの完了・BOUND・強いlineage）は同じ。初回Actual Run（harness `6530a70`）と初回Smoke（harness `78df438`）は `-qq` で動いた。
  - EC-ACC-49 Grace KILLED Disk Not Observable（Second Smoke RCA、run `b2e-smoke-20261105T003209Z-55100`、harness 3707c75）: `cgroup.kill` はunitのcgroupにいるrootのinner scriptも終わらせるので、KILLEDのpost recordは `PRE_EXEC` で止まり、`df /tmp` が無い（`disk_full = VERIFY_ERROR`）。guestは `disk_full` を変えず、理由を閉じた事実 `disk_observation`（`OBSERVED` / `POST_NOT_REACHED` / `MALFORMED`）で足す。sanitizerは生の値を `diskFacts` に残し、VERIFY_ERRORをNOにしない。`classifyRunTermination`（`lib/resource.mjs`）は、`classifyTermination` が `diskFull_unavailable` を返し、かつ次の全てが成り立つ場合だけ、`terminationCause = TIMEOUT`・`resourceKinds = []`・`diskObservation = NOT_OBSERVABLE_AFTER_KILL` に分類する: resource grace・role TIMEOUT_EXPECTED、`disk_full = VERIFY_ERROR` かつ `disk_observation = POST_NOT_REACHED`、controller timeout YES、OOM 0・pids event 0（どちらも読めた値）・stdout / stderrの切り詰めNO（byte数が揃う）・network dropなし、limit readback VERIFIED、target started YES、setup result `TARGET_NOT_RETURNED`、launcher / capture reap YES、kill前POPULATED・`cgroup.kill` OK・kill後EMPTY・最終EMPTY、`classifyGrace = KILLED`。それ以外は従来どおり `RUNNER_FAILURE`（`INVALID_FACTS_UNAVAILABLE`）。`runValidity` は `diskObservation` を持つ分類を、runの事実で同じ条件が成り立つときだけ受け付ける（それ以外は `INVALID_DISK_NOT_OBSERVED`）。diskの資源制限が起きなかった証拠にはしない（disk candidateはdiskのrunだけから）。GRACEFUL・wall・memory・CPUの受入条件は変えない。
  - EC-ACC-50 Positive Child Error Diagnostics（原因は未証明のまま）: guestが、childのstderrにNode.jsが書いたsystem errorの形（`Error: <CODE>: …, <syscall> '<path>'`、`code:` / `syscall:` / `path:` の行、`spawnSync <file> <CODE>`）からだけ、`child_errno`（EACCES / EPERM / OTHER / UNKNOWN / NONE / NOT_RUN）、`child_syscall`（UV_CWD / OPEN / STAT / EXEC / OTHER / UNKNOWN / NONE / NOT_RUN）、`child_denied_target`（CWD / ARTIFACT_ROOT / NODE_RUNTIME / OTHER / UNKNOWN / NONE / NOT_RUN）を記録する。書かれていないものは補わない（UNKNOWN）。messageとpropertyが食い違えばUNKNOWN。pathは閉じたclassにだけ変え、出力しない。`child_cwd_access`（ACCESSIBLE / INACCESSIBLE / UNKNOWN）は、unitの実行の後に、unitの外の別processで、target uidがcontrollerのcwd（unitが引き継ぐ作業directory）に入れるかを確かめる（controllerのmountの見え方で調べる）。cwd・権限・fixtureは変えていない。診断は `ENGAGED_TRUE` の根拠にせず、childの `CHILD_EXIT_0` と独立のcompletion digestの要求、既存のsignature・digestは変えない。
  - EC-ACC-51 Positive Child CWD（3回目のSmoke `b2e-smoke-20261105T014432Z-62762`、harness a783982、MINIMAL_PATCH_AUTHORIZED。H-A1は未証明）: 3回目のSmokeでは両positiveのchildが失敗し、unitが引き継いだcontrollerのcwdはtarget uidから入れなかった（`childCwdAccess INACCESSIBLE`、errno・syscall・denied targetはUNKNOWN）。inner unit scriptは `UNIT_DIRS_READY` の段階で、作成・chown済みの `/run/b1u/work`（target所有、unitのtmpfs）へ `cd` し、targetと同じsetprivの身元（uid / gid、`--clear-groups`、`--no-new-privs`、`env -i`、fd 9は閉じる）で、実際のcwdが `/run/b1u/work`（`pwd -P`）で、読み・書き・検索できることを確かめ、閉じたpostの行 `workdir_access ACCESSIBLE|INACCESSIBLE` を書く。`cd` か確認に失敗すれば `UNIT_DIRS_READY` の前で終わり（`SETUP_FAILED_AT_UNIT_DIRS_READY`、targetは起動しない）。controllerは `target_workdir_access`（ACCESSIBLE / INACCESSIBLE / UNKNOWN）を全てのunitの実行の観測に出す。EC-ACC-50の `child_cwd_access`（controllerのcwdをunitの外で確かめたもの）はなくし、意味の違う同じ名前を残さない。targetのcommand、mount、stageの一覧、cgroup、netns、observer、Engagementの判定・artifact binding・lineage・completionの条件は変えない。診断はENGAGED_TRUEの根拠にしない。

### 16.5 B2E.11 Human Decision（2026-11-05、`B2E11_CONDITIONALLY_APPROVED`、reviewed commit `1aebd01`）
記録の全文は `b2e-11-human-decision-record.md`。測定Evidenceは変更しない。B2 Product Implementationの承認は別のHuman Gate。
- EC-01 = DECIDED: Node.js 26.13.0、Linux arm64、SHA-256 `439e9c43…2791` のpinを採用し、pinは変えない。SHASUMS256.txtのPGP署名検証は `NOT_PERFORMED`（OI-01）。
- EC-02 = DECIDED: Primary = `strace -f`（`-f -q -y`、controller所有、unitのcgroupの外）。根拠はprocess lineage（TRACED）、正確なpath（strace だけ YES）、artifact binding、否定のfixture、失敗の注入（FAIL_CLOSED_CONFIRMED）、observer effect（NONE_OBSERVED）の実測。fanotifyは比較・将来の代替候補で、v1のPrimaryではない。inotifyはSUPPLEMENTAL_ONLY。tracerの開始の失敗・不完全なtrace・parseの失敗・lineage不明・artifact binding不明は `EXTRACTOR_FAILED`。自動fallbackと成功条件の緩和は禁止。Path Shadow Resistance = NOT_MEASURED。methodIdの案 `node-external-file-access-trace/v1` はTask Aの `identifier` 検査を通り、Task Aの変更・migrationは不要（Task Aは2つのmethodIdの一致を検査しないので、B2の側で検査する。最終の名前はOI-02）。
- EC-03 = 初期設計基準だけ（NOT_ADOPTED）: memory 128 / 512 MiB、pids 64 / 128、CPU 100 / 100 %、disk 64 / 256 MiB、stdout・stderr 各 1 / 8 MiB、wall 5 s / 上限未決定、grace 1 / 2 s。各資源は単独で測ったもので、組み合わせ・実際のworkload・長いwallは未測定。wallはW-C（試行のwall＋scenario・run全体の予算、値はHuman Policy Decision）を推奨。memoryとtmpfsの競合（tmpfsはmemory cgroupに課金、4か所のtmpfs）は製品の規則で決める（OI-03〜06）。
- P2-1: `lib/resource.mjs` の `median` を通常の中央値に修正。CorrigendumはCPUの中央値だけが変わり（10527.5 / 3513 / 1450.5 / 471 ms）、候補は不変。P2-2: Grace KILLEDの `targetExecution = SETUP_FAILED` は「killでpost recordが失われ、targetの復帰の記録が無い」という診断の名前で、setupの失敗ではない（validityは不変、OI-08）。P2-3: 2026-11-05 Full Evidenceのhistory copyの固定SHA-256検査を追加。

### 16.6 B2-P0 Product Implementation Design Closure（2026-11-05、`B2E11_APPROVED_WITH_AMENDMENT`、Authorization `B2_P0_DESIGN_ONLY`）
全文は `b2-p0-design-closure.md`。製品codeは実装しない。B2 Product Implementation = NOT_AUTHORIZED。
- OI-04の訂正（DECIDED）: `FRESH_VM_PER_TRIAL`（§3.1・§4.4）を維持し、VMの再利用は選択肢に含めない。VMのoverheadは `NOT_MEASURED` で、試行ごとの区間（`VM_CREATE`〜`VM_DELETE_VERIFIED`）の計測とscenario / run予算への反映を設計する。
- 時間の上限: Task AのReproContract・RuntimeProfileには時間のfieldが無いので、§7.2の上限はTask Bの私的なRunner Policy（versionとdigestつき）に置き、Contractからは試行の数だけを読む。（B2-P0 Final Amendment `B2_P0_ACCEPTED_WITH_AMENDMENTS` で訂正）VMを作る前の **Admission Estimate**（`preflight + materialization + Σ scenario Σ cell trials × trialBound + final cleanup`、`trialBound` の `vmOverheadAllowance` は `TRIAL` の区間を含まず二重計上しない）と、実行中の **Run Deadline**（Controllerの単調時計。期限では新しい試行を始めず、実行中のtargetを止めて回収し、回収を確かめられなければ `recovery_required`）を分ける。開始した試行のTIMEOUTは `interrupted`、始めなかった試行はRunRecordを作らずTask AのS6で `evidence_incomplete`。
- methodId: 推奨 `node-external-file-access-trace/v1`。RuntimeProfileとReproContractのmethodIdの一致はTask Aが検査しないので、Runnerのpreflightで検査し、不一致はrun全体のAdmissionの拒否（RunRecordを作らず、Private AdmissionDecisionに `ADMISSION_REJECTED`・閉じた理由・Runner Policyのversion / digest・Admission Estimate・Run Budgetを記録。Task Aは変えない。個々の試行のRunRecordの生成はB2-P4aで判断）。
- 資源: memoryとtmpfsの競合には、1つのtmpfsとbind mount（T-B）と不変条件 `memory.max ≥ diskLimit + workingMemory` を推奨。layoutの変更なので、TB-ACC-03・TB-ACC-07の再実測とHuman Gateを条件にする。候補の memory 128 / disk 64 は `workingMemory = 96 MiB` で不変条件を満たさず（160 > 128）preflightで拒否されるので、候補を既定値へ自動で昇格させず、組み合わせはHuman Gateで決める（HD-B2P-16）。
- Human Decision（`B2_P0_ACCEPTED_WITH_AMENDMENTS`）: HD-B2P-02（methodId `node-external-file-access-trace/v1`）・HD-B2P-04（Private Runner Policy）・HD-B2P-08（並列度1）= APPROVED。HD-B2P-14（B2-P1の実装）は未承認で、承認案は `b2-p1-authorization-proposal.md`。
- 診断: `SETUP_FAILED_AT_<STAGE>`・`TARGET_NOT_RETURNED_AFTER_CONTROLLER_KILL`・`TARGET_NOT_RETURNED_UNEXPLAINED`・`TARGET_RETURNED` を私的なExecutionEvidenceの閉じた語彙にし、Task Aの `EXECUTION_STATUSES` は変えない。
- Human Decisionが要る項目は HD-B2P-01〜14、Product Blockerと未実測の条件は同文書の§11・§12。

### 16.7 B2-P1b＋P1d Offline Implementation（2026-11-05、Human Decision `B2_P1A_ACCEPTED`＋`B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`）
- 実装済み（合成・オフラインの試験だけ）: §7.1の閉じた状態機械（13状態・24遷移、表の外を拒否）、write-ahead run ledger（canonical JSONの行、SHA-256のchain、replayで全規則を再検査、途中で切れた最後の行の検出）、偽のVM backendの上のController（試行ごとに新しいVM、並列度1、資源の作成の前にintentを確定、削除の確認が無ければ次の試行を始めず `recovery_required`、AdmissionとRun Deadlineの統合、`TIMEOUT` と `CANCELLED` の区別）、crashの後のledgerだけからの回収、ledgerのfile I/Oは試験用の一時directoryだけ。Node.js pinのオフライン照合（pinの形式、公式SHASUMS256.txtの1行、archiveのSHA-256、tarの構造、`bin/node` のELF64 LE AArch64、RuntimeProfileの版）と、照合を通っていないruntimeを使わないgate。
- HD-B2P-17: §7.1の表を変えずに解消（上の注、b2-p0 §11）。
- 未実測: 実VM（Lima / VZ）での状態機械・回収、取得済みの実archiveの照合（`NOT_RUN`）、guest内での版・archの実行による確認（B2-P1c以降）。PGP署名の検証は `NOT_PERFORMED` のまま（pinの更新の手順のBlocker）。
- 未承認: B2-P1c（Lima backend）、B2-P2〜P4、B3。Measured Verification: DISABLED。
- B2-P1aの訂正（Final Audit Fixes `dc35f25`）: Task Aの検証を通らないartifactは `ARTIFACT_VALIDATION_FAILED`、検証の後のmethodIdの不一致だけが `ENGAGEMENT_METHOD_MISMATCH`（診断は `preflightRules`）。資源の既定値の採用は常に `NOT_ADOPTED` / `NOT_VERIFIED`。
- Task Aのschemaと理由コードは変えていない。

### 16.8 B2-P1c Offline Backend（2026-11-05、Human Decision `B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`HD_B2P_17_APPROVED`＋`B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`）
- HD-B2P-17 = APPROVED（§7.1の表を変えず、試行ごとのVMをledgerの資源のlifecycleで表す。§16.7）。
- Runtime Pinの信頼境界: 製品の入口（`startRun`）は承認済みの `NODE_RUNTIME_PIN` に固定し、pinを選ぶ引数を持たない。承認済み以外のpinで発行された照合の結果は `UNTRUSTED_PIN` で、製品のgateを通らない。合成のpinは `src/testing/` の試験専用の入口だけで、package entryから到達できない。
- 製品のledger store: repository外の専用private data directory（owner-only、symlink / path traversalの拒否、書き手の排他のlock、容量の事前・事後の検査、fileと新しいdirectory entryのfsync）。B2-P1cでは本番のdirectoryを開かない（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`、試験用の一時directoryだけ）。§9.5の場所の決定は後続のHuman Gate。
- Lima backend: §5.4・B1の構成（Lima 2.2.1＋VZ、plain、mount・port forward・network追加なし、agent / X11転送なし、proxy envなし、host resolverなし）を変えない。Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1` を維持。commandは閉じた操作のargvだけ（shellなし）、環境変数は最初から組み立てる。VM名は資源IDから導出し、作成はledgerのintentの後だけ、削除の確認はB1の規則（作成済みは `delete --force` の成功＋不在の確認）。実transportは実装せず、実行は不可（`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false`）。guestの作業（実行によるruntimeの確認・実行単位・target）はB2-P2で、注入したagentだけ。
- 実測・未実測: 取得済みの実archiveの読み取りだけの照合 = `VERIFIED_OFFLINE`・`APPROVED_PIN`（2026-11-05）。実VM・limactl・guest内の実行・製品directoryへの書き込みは `NOT_RUN`。PGP署名は `NOT_PERFORMED`。
- 未承認: limactlの実行、実VM、B2-P2〜P4、B3。Measured Verification: DISABLED。Task Aのschemaと理由コードは変えていない。

### 16.9 B2 Real Execution Readiness（2026-11-05、Human Decision `B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`）
- 実transport: argvだけ・shellなし・固定の環境変数で、注入したprocess adapterへ渡す。timeout → TERM → grace → KILL → reapの契約と上限をadapterへ渡し、adapterが報告した事実を検査して閉じた理由に分類する（矛盾・欠落はfail-closed）。stdout / stderrは上限つき。process adapterの実装（子process API）はsrcに無い。
- 信頼: transportの `kind` の自己申告は信用しない。backendは登録簿（package entryから出さない）にあるtransportだけを受け付ける。実行用のtransportはAUTHORIZEDの実行の判定からだけ作れ、この範囲では作れない（`REAL_EXECUTION_ENABLED = false`）。
- Private LedgerとController: sessionの開始（以前のledgerが開けて回収不要）、終了（lockの解放）、crash（lockを残す）、回収（stale lockを自動で外さず、運用者のtokenの後だけ）。本番のdirectoryは未決定で、開かない。
- Human-gatedの実行の入口と実行の後のbinding: `b2-real-smoke-1vm-plan.md` §2。この範囲では常にREFUSED。
- 1-VM Smoke: 計画だけ（`b2-real-smoke-1vm-plan.md`）。Guest AgentとNode.jsのguest内の実行は未実装で `NOT_RUN`。
- 修正: Lima backendの「作成済み」は `create` の成功を見たときだけ（`UNCONFIRMED` の削除を作成の成功と誤認しない）。
- 未承認: 子processの起動、limactl・VM・Smoke・Fullの実行、guest内の実行、network、本番のledger、P2以降。Measured Verification: DISABLED。Task Aのschemaと理由コードは変えていない。

### 16.10 B2 Pre-Smoke Hardening（2026-11-05、Human Decision `B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY`）
- Human Authorizationの真正性: `issuedBy: "human"` の記録は証明にしない。Ed25519の署名つきenvelope（`phantom-repro/human-execution-authorization/v1`、署名の対象 = 形式の名前＋改行＋payloadのcanonical JSON）を、公開された信頼の起点（`TRUSTED_HUMAN_AUTHORIZATION_KEYS`）の鍵で検証する。payloadは監査済みcommit・code digest・scope・operation・Lima / Node.jsのpin・VM 1台・Run Budget・private data root・nonce・有効期間に結び付く。信頼できる時計・失効・replay（nonceはRun Registryに記録）も検査する。この範囲では信頼の起点も信頼できる時計も無いので、製品の検証は常にREFUSED（`trust_anchor_absent`・`trusted_clock_absent`）。Kiroは鍵も起点も承認も作らない。試験の鍵での成功は `TEST_ANCHOR` で、製品のgateは受け付けない。
- HEADとcodeの結び付け: 実行の文脈 = （repositoryの `.git` から読んだHEAD、package `src/` の全file＋`package.json` のdigest）。gitのcommandは使わない。実行の前・transportの直前・VMの作成 / 準備 / targetの前・実行の後に取り直し、違えば拒否または `NOT_BOUND`。残るTOCTOU: 読み込み済みのmoduleは読み直さない、process開始から最初の取得までの変更は監査済みのcode digestでだけ検出する。
- Private Run Registry: runの完全性を呼び出し側の一覧に頼らない。directoryを作る前にrunを登録（write-ahead）、閉じるときに最終状態とledgerのdigestを記録する。監査は孤立したdirectory・登録済みで欠けたdirectory・残ったlock・欠けた / 壊れたledger・回収の要るledger・閉じていないrun・`recovery_required` で閉じたrun・digestの不一致を拒否する。run IDとnonceは再利用しない。lockは自動では外さない（PIDの再利用のため生存の確認はしない。設計だけ）。
- 実行のOrchestrator: §16.9のGateを、固定の順序（文脈 → 認可 → registry・replay → Gate BEFORE_TRANSPORT → 文脈の再確認 → runの登録 → transport・backend・preflight → Gate BEFORE_RUN → 1台の上限と再確認つきのbackendでController → 観測・runを閉じる → 実行の後のbinding）でしか通れない形にした。製品の入口は常に認可の段階でREFUSED。
- Evidenceのclass: 呼び出し側が宣言しない。transportの登録簿から導く（REAL_GATED → measured、試験のtransport → synthetic、その他 → unverified）。発行していない・写した・変えた観測は `NOT_VERIFIED`。
- 実process adapter: 監視の論理（timeout → TERM → grace → KILL → 上限つきの回収、出力の上限、資源の解放）だけをinterfaceの上に書いた。OSのbindingは書かない（ProcessAdapterとControllerの連鎖が同期で、正しいsignalの段階的な送信ができない。Human Decisionが要る）。
- 未承認のまま: 子processの起動、limactl・VM・Smoke・Fullの実行、guest内の実行、network、本番のledger、P2以降。Measured Verification: DISABLED。

### 16.11 B2 Async Execution Boundary & Trusted Adapter Hardening（2026-11-05、Human Decision `B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY`）
- 詳細は `b2-async-execution-boundary.md`（図・Threat Model・状態の語彙）。
- 非同期の実行: Controllerの規則とLima backendの規則を、それぞれgeneratorで1回だけ書き、同期と非同期の2つのdriverで動かす。同じ合成の場面で、Admission・状態遷移・試行の結果・失敗の原因・ledgerのbytes（digest）・後始末・回収の判断・commandの順序が一致することを試験で確かめた（`SYNTHETICALLY_VERIFIED`）。
- 非同期のprocess監視: 状態機械（TIMEOUT / CANCEL → TERM → grace → KILL → 回収の上限 → TERMINATED / UNCONFIRMED）。待ちは全てpromise。OSのbindingは `NOT_AUTHORIZED`（契約だけ文書化）。
- 同期の実行の経路は退役（同期の実transportと同期の製品の入口は常に拒否）。
- 信頼の境界: 製品の入口はdataだけを受け取り、adapter・host check・config writer・時計は内部で作る（この範囲では作れないので常に拒否）。発行されたcapabilityだけを受け付け、試験の物は製品に入らない。
- Execution Integrity Manifest v2: 両package・lockfile・policy・runtimeの第三者依存・workspace linkを結び付ける。v1と未知の形式は拒否（fallbackなし）。
- Measured Evidence: 11の条件が全て揃い、発行された評価だけをmeasuredにする。`REAL_GATED` だけではunverified。この範囲では常に `NOT_VERIFIED`。
- Registry: `NO_LEDGER_RECORDS` で閉じたrunのledger fileの欠落を見逃す監査の欠陥を直した（空のledger fileを最初から作り、欠落を常に拒否）。
- 未承認のまま: 子process・OSのbinding・limactl・VM・guest・network・本番のledger・実行の有効化・Smoke・Measured。

### 16.12 B2 OS Binding & Execution Safety Closure（2026-11-05、Human Decision `B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`）
- 詳細は `b2-async-execution-boundary.md` §11〜§17。
- 公開の製品入口の閉鎖: 同期の `startRun()` は退役、`startRunAsync()`・`recoverRun()`・`recoverRunAsync()` は同一の物に結び付いた1回だけのpermitを要求する（gate付きの非同期orchestratorだけが発行でき、この範囲では発行できない）。
- 起動の所有権: Start Ticket、起動の期限、起動中の取消、遅れた起動の回収（SIGKILLとrelease）、子 / process groupの状態の区別。`ADAPTER_THREW` を「子なし」と見なさない。
- Supervisor: 取り消せるtimer（絶対の期限）、各signal 1回まで、release 1回、signal / 出力 / releaseの失敗の記録。
- Source onlyのOS Process Binding（`node:child_process` は1つの隔離moduleだけ）、単調時計・Execution Timer、VM Config Writer。どれも製品から到達できない（静的に検査）。実OSでの動作は `NOT_RUN`。
- 統合: 子の存在が未確認なら削除を確認せず、runを閉じない（`recovery_required`）。Measured Evidenceに `process_ownership_confirmed` を追加（12の条件）。
- 未承認のまま: 子processの起動、signalの配送、実OSのlifecycleの試験、adapterの登録、製品のcapabilityの有効化、limactl・VM・guest・network・本番のledger・実行の有効化・Smoke・Measured。

### 16.13 B2 Process Ownership & Recovery Safety Closure（2026-11-05、Human Decision `B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY`）
- 詳細は `b2-async-execution-boundary.md` §18〜§22。
- signalの権限: groupへのsignalは所有tokenが一致し、直接の子の終了が観測されていない間だけ。終了の後はsignal 0で調べるだけで、消えたと確認できなければ `recovery_required`（再利用されたPGIDへsignalを送らない）。Node.jsで証明できない点は NOT_PROVEN として記録。
- 遅れた起動: 上限つきの所有の記録（`ProcessOwnershipRegistry`）。回収・groupの消滅・releaseが全て確認されるまで未解決で、runを閉じない。上限に達したら起動を拒否。
- Handle: `'error'`・`'exit'`・`'close'` を区別し重複を無視、終了の前のreleaseは観測者を残す（`OBSERVER_RETAINED`）。
- VM Config Writer: intent・hard linkでの公開・dev / inodeの所有の記録・再起動の後のreconcile。孤児と置き換えは消さず `recovery_required`。orchestratorは `ConfigWriter.recoveryRequired()` がfalse以外ならrunを閉じない（`config_orphan_unresolved`）。
- 未承認のまま: 16.12と同じ。加えて本番のconfig directoryへの書き込み、Trusted Wall Clockの有効化。

### 16.14 B2 Durable Ownership & Final Safety Closure（2026-11-05、Human Decision `B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY`）
- 詳細は `b2-async-execution-boundary.md` §24〜§27。
- 非同期の監視: fire-and-forget の連鎖は全て catch で終わり、失敗は `OWNERSHIP_WATCH_FAILED`（未解決のまま）。
- Durable Ownership Journal: run ごとの `process-ownership.jsonl`（SHA-256 の連鎖）。起動の前に START_INTENT を fsync し、失敗したら起動しない。crash の後は Registry が replay して未解決の所有を再構成し、次の run を拒否する。所有を解決する API は無い（Human Gate、未実装）。本番の root への書き込みは未承認。
- File identity: 再起動の後は安定した birth time が無ければ所有を確定しない（REPLACED / ORPHAN_PUBLISHED、消さない）。同じ session では保持した fd で確かめる。
- 同時の予約: 起動の前に slot を同期的に予約し、上限16を守る。不明な slot は開放しない。
- Measured Evidence の条件は13（`durable_ownership_journal`）。未承認のまま: 16.13と同じ。加えて本番の ownership journal への書き込み。

### 16.15 B2 Limited OS Process Lifecycle Harness Preparation（2026-11-06、Human Decision `B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`）
- 詳細は `b2-limited-os-harness.md`、次のHuman Gateへの提案は `b2-limited-os-authorization-proposal.md`。
- Test専用のHarness（`packages/runner-controller/test/os-lifecycle-harness/`）。製品の経路から到達できず、`npm test` / CIでは偽のprimitiveと仮想の時計だけで動く。実行用Entry Pointは常に `REFUSED`（環境変数・CLI引数・設定fileでは解除できない）。
- 既存の `superviseProcessAsync`・`ProcessOwnershipRegistry`・`DurableOwnershipJournal`・`PrivateRunRegistry` をそのまま使い、別のSupervisorは作らない。`os-process-binding.ts` と `os-clock-timer.ts` はimportしない（静的に検査）。
- 固定のcommandは `/usr/bin/true` と `/usr/bin/sleep`（Scenarioごとの固定の引数、環境変数は `LC_ALL=C` だけ、shellなし）。起動の前に実行物の同一性、root、working directory、durableなjournal、この起動のSTART_INTENT、同時数を確かめる。
- Signalはtokenが一致し、exitを観測していない間だけ。journalのRESOLVEDは観測で裏付ける。未回収・未解決・裏付けなしがあれば成功を報告しない（`RECOVERY_REQUIRED`）。
- Evidenceは製品のMeasured Evidenceと別（`productMeasuredEvidence: false`）。このBatchで `REAL_OS_VERIFIED` は生成しない。
- 未承認のまま: 16.14と同じ。加えてHarnessの実行の有効化、`REAL_OS_VERIFIED` のEvidenceの生成。

### 16.16 B2 Limited OS Execution Preparation（2026-11-06、Human Decision `B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY`）
- 詳細は `b2-limited-os-harness.md` §12、次のHuman Gateへの提案は `b2-limited-os-hs01-execution-proposal.md`（初回はHS-01だけ）。
- Rejection Monitorは解除関数を返さなければREFUSED。HS-01の実OS用Entryはデータだけを受け取り常にREFUSED。実行の条件はデータで検査する。
- 専用のworkflow `os-lifecycle-harness.yml` は手動のdispatchだけで、jobは静的に無効、stepは拒否だけ。`verify.yml` は変えていない。
- REAL_OS_VERIFIEDの13の発行条件を実装し、発行は常にREFUSED。合成のEvidenceは昇格しない。
- 未承認のまま: 16.15と同じ。加えて実OSのbindingの接続、REAL_OS_VERIFIEDの発行、CIの実OSのjobの実行、Trusted Human Keysの有効化。

### 16.17 B2 HS-01 Real OS Safety Closure（2026-11-06、Human Decision `B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`）
- 詳細は `b2-limited-os-harness.md` §13 と `b2-limited-os-hs01-execution-proposal.md` §12。
- HS-01 専用の binding の契約: 承認した test root を子の cwd として明示し、起動の直前に root の同一性を再確認。PROBE_ONLY の handle（SIGTERM / SIGKILL なし、signal 0 は自分の group だけ、上限あり）。binding の provenance と binding が発行する event trace。
- Evidence は自己申告のデータ・binding の観測・journal の replay を分けて評価し、この Scope では常に NOT_VERIFIED・発行は REFUSED。
- 未承認のまま: 16.16と同じ。加えて実際の signal 0 の probe、実OSのbindingの実行の有効化。

## 17. 限界
- 有限の受入試験で、全ての脱出・偽装を見抜けるとは主張しない。
- `runner_recorded` は暗号的真正性ではない。ホストの管理者・kernel・hypervisorの侵害は範囲外。
- engagementは「対象artifactのfileが対象のprocess treeからaccessされた」までで、「そのcodeが意味的に実行された」「結果に寄与した」ことの証明ではない。
- TargetArtifactManifestはfull Unix modeを含まない（`executable` だけを含む。実行可能か以外のpermissionだけが違うtreeは同じdigest）。
- 実行時にnetworkが必要な挙動、hang・OOMそのもの、native依存、install scriptはv1の対象外。
- Lima＋VZ backendはB1で実機導入・実測済み。Final Isolation BackendはAPPROVED_WITH_LIMITATIONS（Required limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`）。起動時間などB1で測定対象としていない§2の比較表の値は、引き続き公開情報と一般的な性質による推定で、実測ではない。Apple `container` は導入・実測していない。

## 出典（§2で参照した公開情報）
- Limaの既定のmountと無効化: [Lima Usage](https://lima-vm.io/docs/usage/)、[Lima Examples](https://lima-vm.io/docs/examples/)（既定でhomeをread-onlyでmountする。`--mount-none` で無効にできる。v2.0以降は `/tmp/lima` を既定でmountしない）。
- Limaのplain mode（filesystem mount・dynamic port forwarding・built-in containerdを無効にする。staticの規則のportだけは転送される）: [Plain mode](https://lima-vm.io/docs/config/plain/)、[Port Forwarding](https://lima-vm.io/docs/config/port/)。`hostLoopback: false` はvzだけで使える: [Default user-mode network](https://lima-vm.io/docs/config/network/user/)。
- Apple `container`: [technical overview](https://github.com/apple/container/blob/main/docs/technical-overview.md)（containerごとに軽量VMを使う、vmnet・Keychain・launchdを使う）。
- 内容は要約して記載した（Content was rephrased for compliance with licensing restrictions）。
