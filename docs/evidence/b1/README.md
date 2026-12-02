# B1 isolation evidence（host-executed probes）
状態: B1_ACCEPTED（2026-11-04、Final Human Gate）。
Final Isolation Backend: APPROVED_WITH_LIMITATIONS。
Trial Model: FRESH_VM_PER_TRIAL。
Measured Verification: DISABLED。

Kiroの実行環境（OSのSandbox、`networkAccess: DEFAULT_BLOCKED`）からはLimaを取得できないため、B1の実測は利用者が通常のTerminalから実行する（Human Decision、2026-11-03）。Task B Designの隔離の要件は弱めない。

## 実行の手順（Sandboxの外のTerminal、repositoryのroot）
```sh
bash tools/b1/bootstrap-assets.sh   # USER_EXECUTED_NETWORKED_STEP: 固定のLimaとguest imageを取得し、SHA-256を照合する
bash tools/b1/run-b1-probes.sh      # USER_EXECUTED_LOCAL_STEP: 取得済みのassetだけで、実際のVMでprobeを行う
```
- 固定: Lima v2.2.1 Darwin arm64（`lima-2.2.1-Darwin-arm64.tar.gz`、sha256 `9e9eacce…c66e`）、Ubuntu 26.04 LTS arm64 server cloud image（snapshot 2026-09-27、sha256 `63a93bd5…22e7`、Lima v2.2.1の `_images/ubuntu.yaml` の固定のentry）。値は `tools/b1/lib/pins.sh`。
- system-wideのinstall・sudo・Homebrewは使わない。展開したLimaを直接使う。
- `LIMA_HOME`（Limaの実行時の状態だけ）は、利用者のhomeの下の短く永続する専用のdirectory `$HOME/.prb1-lima`（通常のLimaのhome `~/.lima` とは別）。Limaは `$LIMA_HOME/<instance>/ssh.sock.1234567890123456` が UNIX_PATH_MAX（macOSで104 byte）以上のinstanceを作らないため、repositoryの場所に依存しない短いpathにした。再起動で消える一時directoryやmktempは使わない（中断の後のrecoveryで同じhomeを見るため）。`$HOME` が空・相対path・`/`・末尾の `/`・`.` / `..` の要素・`[A-Za-z0-9._/-]` 以外の文字（ledgerは空白区切り）・存在しないdirectoryのどれかなら `B1_BLOCKED`。専用のhomeは、存在すれば開始時の回収の前に検査し、無ければ回収の後に0700で作って検査する。実在のdirectory（symlinkではない）・所有者が実行者・mode 0700の全てを満たさなければ `B1_BLOCKED`。sudoは不要。所有者とmodeは、OSごとのstatの書式（Darwin: `stat -f`、それ以外: `stat -c`）で読む。完全なpathはsanitized Evidenceに書かない。生の記録は従来どおり `.phantom-private/b1/raw/`。
- VMの名前は `b1-<runTag>-<role>`（runTag = SHA-256(RUN_ID) の先頭12桁の小文字hex、role = `r` `p` `rf1` `rf2` `pf1` `pf2`）。名前とrunId・side・roleの対応は `.phantom-private/b1/state/vm-map`（private）。Evidenceの `runId` は従来どおり完全なRUN_ID。同じ名前のinstanceが既にある、または確認できない場合は `B1_BLOCKED`（再利用・上書きはしない）。
- VM_PATH_PREFLIGHT: 開始時の回収とVMの作成の前に、全てのroleのsocket pathの長さ（byte）を確かめる。104未満で `PASS`、104以上で `B1_BLOCKED`。各createの直前にも同じ確認をする。結果は `run-status.json` の `vmPathPreflight`（PASS / BLOCKED、pathは書かない）。
- digestが一致しなければ先へ進まない（bootstrapは非0で終了、runは `B1_BLOCKED` で終了）。

## Evidenceの分離
- 運用の状態（診断だけ、verificationのEvidenceではない）: `.phantom-private/b1/raw/<runId>/run-status.json`（`stage`: PRECONDITIONS_COMPLETE / SYNTHETIC_FIXTURES / LISTENERS_READY / VM_CREATE / GUEST_PROBES / VM_CLEANUP / SANITIZE / COMPLETE、`completed`、`exitCode`、任意の `operation`: CREATE / START / LIST / COPY / DELETE、任意の `vmPathPreflight`: PASS / BLOCKED）。途中で終わった場合はstderrに `B1_FAILED stage=<STAGE> exit=<CODE>` だけを表示する。sanitizerはこのfileを読まない。

| 種類 | 場所 | repositoryへ |
|---|---|---|
| asset、Limaのbinary、guest image | `.phantom-private/b1/assets/`、`tools/` | 入れない |
| 生のprobeの記録（observation、log、Limaの構成の出力） | `.phantom-private/b1/raw/<runId>/` | 入れない |
| sanitized summary | `docs/evidence/b1/b1-isolation-summary.{json,md}` | 人間が確かめてから入れる |
| 評価したrunの記録（失敗を含む） | `docs/evidence/b1/history/<日付>-harness-<commit>/`（sanitizerの出力のbyte単位の写しと分類） | 入れる。書き換えない |

VMのledger（`.phantom-private/b1/state/vm-ledger`）は `intent <vm> <home>`（createの前）、`created <vm>`（createが0で終わった直後）、`done <vm>`（確認済みの回収の後）。以前の形式の `vm <vm>` は、以前のhome（`.phantom-private/b1/lima-home`）での `intent` として扱う。VMの削除は、delete commandが0で終わり、その後の確認が成功し、instanceが無い場合だけ `DELETED`（`done` もこの場合だけ）。開始時のrecovery: `intent` だけで確認の結果instanceが無い → deleteを実行せずに `done`（`INTENT_ABSENT_CONFIRMED`）。`intent` だけでinstance（またはそのdirectory）が有る → 確認付きのdelete。`created` → 常に確認付きのdelete。listの失敗・不正な出力・予期しない状態は `VERIFY_ERROR` で、`DELETED` にしない。ledgerに記録したruntime home（以前のhomeを含む）が無い・symlink・directoryでない場合は、instanceが無いとは判定せず、limactlを実行せずに `VERIFY_ERROR`（`intent` だけでも `created` でも、`done` は書かない）。1件でも `DELETED` / `INTENT_ABSENT_CONFIRMED` にならなければ、新しいprobeを始めずに `B1_BLOCKED` で終わる。結果は `raw/<runId>/vm-delete.log.recovery`（`<vm> <OUTCOME>`、pathなし）。hostのlistenerは親のshellで起動し、PIDは必ず回収の対象に登録する。

summaryは `tools/b1/sanitize-evidence.mjs` が生の記録（`run.json` と `observations.jsonl`）からだけ作る。`run.json` の版・digestが承認済みのpin（`tools/b1/config/pins.json`、shell・sanitizer・試験の共通の正）と違えば作らない。同じ観測のidentity（side、probe、check）が2回あれば `duplicate_observation_identity` で拒否する（後の値で上書きしない）。必要な観測が欠ける・`NOT_RUN` なら `NOT_RUN`、期待と違えば `FAIL` で、PASSへ上書きする手段は無い。host側の絶対path、IP address、認証情報らしい値が入る場合はsummaryを書かずに失敗する。host LANの宛先は `HOST_LAN_TARGET_REDACTED` とだけ書く。

## TB-ACCとprobeの対応
| probe | 内容 | TB-ACC |
|---|---|---|
| A | 実際のLimaのinstanceの構成を `limactl list --json` から構造的に確認（vmType、arch、plain、mounts、portForwards、ssh.forwardAgent・forwardX11・loadDotSSHPubKeys、propagateProxyEnv、containerd.system・user、hostResolver.enabled） | TB-ACC-32 |
| B | guestの識別（OS、arch、kernel） | （記録） |
| C | mount・network・PID・IPC・UTS namespace、unprivilegedな対象 | B1-C |
| D | cgroup v2とcpu・memory・pids controller | B1-D |
| E | hostのfilesystem・原本の保護、参照と分身の独立 | TB-ACC-01、02 |
| F | 対象artifactのread-onlyと正規化したpermission（root・directory 0555、実行できないfile 0444、実行できるfile 0555）。正規化は最後のpermissionの変更で、rootを開き直さない（unitはrootの権限でbind mountしてから権限を落とす） | B1-F |
| G | 書き込み可能な状態の分離 | B1-G |
| H | 試行の独立。primary（側・runごとのVM＋新しい実行単位、`primary_*`）と、primaryが失敗した場合のfallback（試行ごとのVM、`fallback_*`）を別のidentityで記録し、`selectedModel`（`SIDE_RUN_VM` / `FRESH_VM_PER_TRIAL` / `NONE`）を導く | TB-ACC-03 |
| I | 実行時の外向き通信（public internet TCP、public DNS UDP、Limaのgateway、host loopback、host LAN）。policyは実行単位のvethのcontroller側（`b1h<n>`）の `netdev` ingress hook（policy drop、最後に `counter name egress drop`）で、routingとforwardingの判断の前に全てのpacketを捕える。hostのforwardingは有効にしない。unitにはgatewayの固定のneighbor entryを置き、ARPなしでIP packetがpolicyに届く。setupの各段階の失敗は記録し（`net_setup_commands`）、netns・veth・peerの移動・addresses・default route・neighbor・table・chain・rule・named counterを要素ごとに確認する（`net_*`、`net_setup_verified`）。その後、TEST-NET-1（192.0.2.1）へのUDPのpositive controlで自分のcounterが増えること（`policy_positive_control=YES`）を確かめる。宛先ごとに、宛先・protocol・port専用のruleとcounter（`d_<宛先>`）を加え、その増分がある場合だけ `POLICY_DROPPED`・`BLOCKED`。確認やpositive controlが成り立たなければ `NOT_RUN`（`BLOCKED` にしない）。`CONNECTED` は常に記録する。hostのlistenerが準備できなければ `NOT_RUN` | TB-ACC-04 |
| J | 合成の認証情報canary（変数名だけを探す。guestのscriptは完全な変数名をliteralで持たず、実行時に組み立てる。そのため `/tmp` に置かれたscript自身は一致しない。`/tmp` は検索の対象から外していない）、環境変数のallowlist | TB-ACC-05 |
| K | hostのsocket（存在だけを分類）と合成のhost socket。合成のsocketはpositive control（listenerが生きている、socketが存在する、host内の接続が成功する）を通った場合だけ `synthetic_host_socket_ready=YES`。listenerと接続の確認はNodeのhelper（`tools/b1/lib/unix-socket.mjs`、netcatのBSD / GNUの差を除く）で、PIDは親のshellが管理し、回収の後にsocket fileが無いことを確かめる。通らなければTB-ACC-06はNOT_RUN | TB-ACC-06 |
| L | CPU・memory・pids・disk・stdout・stderr（controllerの取得の境界で上限のbyteだけを保存）・wall clock。対象は `/proc/self/cgroup` から自分のcgroupを特定し、memory・pids・cpuの上限を緩められない。`DENIED` は、pathの特定（`*_cgroup_path_resolved`）・fileが見える（`*_limit_file_visible`）・書き込みの拒否（`*_write_attempt_result`）・controllerの読み戻し（`*_controller_readback_available`）・値が変わっていない（`*_controller_value_unchanged`）の全てが成り立つ場合だけ。値が変われば `RAISED`、それ以外は `VERIFY_ERROR`。targetの見えるcgroupは自分のunitの部分木だけ: 実行単位のprocessがunitのcgroupに入った後で `unshare --cgroup` がcgroup namespaceを作り（unitのcgroupがnamespaceのroot）、privateなmount namespaceの中で、権限を落とす前にrootがnamespace専用のcgroup2を `/sys/fs/cgroup` にmountする。unitのcgroupのdirectoryだけを0755にし（fileはrootの0644）、親の `/sys/fs/cgroup/b1` は0700のまま。namespaceが使えない、またはmountに失敗した場合は空のread-onlyのtmpfsで覆い、globalな階層は見せない。`*_cgroup_path_resolved` は、namespaceが使える・作られた（controllerと別）・rootがunit・mountがある・自分の上限が見える・親が見えない・兄弟が見えない（controllerが置いたdecoyの兄弟で確かめる）の全てが成り立つ場合だけYES。診断は `cgroup_namespace_supported` / `_created` / `_rooted`、`cgroup_mount_available`、`cgroup_self_limits_visible`、`cgroup_parent_visible`、`cgroup_sibling_visible`（rawだけ）。数値・path・inode・cgroupの名前は観測に出さない | TB-ACC-07 |
| M / N / O | timeout・取消・crashの後の回収。unitの `NONE` は、cgroup・netns・unitの状態・対象のprocess・veth（ledgerに先に書いた名前）・nft table（`b1_<unit>`）の全てが存在しないと確認できた場合だけ。確認できない場合は `VERIFY_ERROR`。controllerの中断は、unitを作って終わる呼び出しAと、ledgerを読み直して回収する別の呼び出しB（next-start recovery）。VMとunitの `done` は、削除の後の確認が `DELETED` / `NONE` の場合だけ | TB-ACC-08、09、10 |
| P | 制御の経路（controllerの状態・ledger・root）へ届かない | TB-ACC-27 |
| Q | tracingの能力の確認（strace、fanotify、inotifyは補助だけ。installしない） | （B2の方式の選定の材料） |

TB-ACC-11〜26・28〜31はB2 / B3の範囲で、B1のEvidenceからは作らない（NOT_RUN）。

## 限界
- 3回目のactual run（2026-11-03、利用者が `ac7956c` で実行）: SANITIZEまで到達したが、`B1_SANITIZE_FAILED: raw_observation_token:26`（`B1_FAILED stage=SANITIZE exit=1`）。rawの26行目はside=reference、probe=B、check=kernel、長さ17で、小文字と記号を含んでいた（値は表示せずに確認）。原因（CONFIRMED）: guest側のproducerが `K$(uname -r | tr -c 'A-Za-z0-9\n' '_')` で小文字を残す一方、sanitizerのTOKENは `/^[A-Z0-9_]{1,64}$/` だけを許す。分類: `B1_SANITIZATION_FAILURE`、`PRODUCER_TOKEN_CONTRACT_MISMATCH`、`B1_ACCEPTANCE_NOT_EVALUATED`、Isolation Result = NOT_EVALUATED。隔離のFAILではなく、Acceptanceの結果は作らない。このrawは書き換えず、修正後の再sanitizeやPASSの根拠には使わない（rawは実行時のproducerの版に結び付く）。修正はproducer側だけ: guestの `b1_closed_token`（大文字化、`[A-Z0-9_]` 以外は `_`、prefixを含めて最大64文字、空ならfallback）を、os_id・os_version・arch・kernel・ptrace_scopeに適用した。sanitizerのTOKENは変えていない。新しいactual runで新しいrawを作る。
- 最初のactual runの2回目（2026-11-03、`e510b09`）: `B1_FAILED stage=VM_CREATE exit=1`。Limaがinstanceの作成を拒否した（socket pathが131 byte ≥ 104）。分類は `HOST_RUNTIME_COMPATIBILITY_FAILURE` / `LIMA_UNIX_SOCKET_PATH_TOO_LONG`、`B1_RUNTIME_PREFLIGHT_FAILURE`、`B1_ACTUAL_ISOLATION_PROBE_NOT_REACHED`、Isolation Result = NOT_EVALUATED。隔離のFAILではなく、Acceptanceの結果は作らない。この回のrawとledgerは残し、次のrunの開始時のrecoveryが解決する（intentだけで、instanceが無いと確認できれば `INTENT_ABSENT_CONFIRMED`）。
- External Review（`ba33552`、FAIL_PENDING_FIX）: `/private/tmp` の下のhomeは消えうるため、`created` のVMの確認付きの回収ができなくなる。homeを `$HOME/.prb1-lima` に移し、記録したhomeが無い場合は `VERIFY_ERROR` にした。GitHub Actions（Linux）では、GNU `stat -f` が出力の後に非0で終わり、fallbackの値と連結されて所有者の確認が失敗していた。statの書式をOSで分けた。
- 最初の評価可能なactual run（2026-11-03、`e3d2207`）: `docs/evidence/b1/history/2026-11-03-harness-e3d2207/`。分類 `B1_MEASURED_ISOLATION_RUN` / `FINAL_BACKEND_NOT_APPROVED` / `REMEDIATION_REQUIRED`。TB-ACC-03はfallbackが発動し `FRESH_VM_PER_TRIAL`（empirical decision）。TB-ACC-04・05・07とB1-Fは修正の対象、TB-ACC-06はNOT_RUN。新しいrunは、以前のsummaryと同じ内容の写しが `history/` に無ければ `B1_BLOCKED` で始まらない（以前のsummaryを黙って上書きしない）。
- 2回目の評価可能なactual run（runId `b1-20261103T150651Z-14145`、harness `b946b68`）: `docs/evidence/b1/history/2026-11-04-run-b1-20261103T150651Z-14145-harness-b946b68/`。分類 `B1_MEASURED_ISOLATION_RUN` / `PARTIAL_REMEDIATION_CONFIRMED` / `TB_ACC_07_REMEDIATION_REQUIRED` / `FINAL_BACKEND_NOT_APPROVED`。TB-ACC-04・05・06とB1-Fの修正はCONFIRMED。TB-ACC-07は `RESOURCE_ENFORCEMENT_CONFIRMED` / `TARGET_CGROUP_VIEW_MISMATCH` / `LIMIT_RAISE_PROOF_INCOMPLETE`（`RESOURCE_LIMIT_NOT_ENFORCED = FALSE`）で、cgroup namespaceによる修正は実機で未確認（この回の時点の記述）。→ 後続のactual run（harness `726ecf5`）で RESOLVED / CONFIRMED（下記と「B1 Final Human Gate」）。
- 3回目の評価可能なactual run（runId `b1-20261104T000731Z-55564`、harness `726ecf5`、Evidence commit `e85781b`）: `docs/evidence/b1/history/2026-11-04-run-b1-20261104T000731Z-55564-harness-726ecf5/`。TB-ACC-01〜10、27、32とB1-C / D / F / GがPASS。TB-ACC-03はprimary FAIL・fallback PASS・`FRESH_VM_PER_TRIAL`。TB-ACC-07のcgroup namespaceによる修正はCONFIRMED。Human Gateの判断は下記。
- 追加の診断の観測（`net_*`、`policy_positive_control`、`*_cgroup_path_resolved`、`cgroup_*` 等）はrawの記録に残る。sanitizerは変えていないため、summaryには出ない（summaryに出すかは別のreview）。
- （履歴。後続のactual runでRESOLVED / CONFIRMED）netdev ingressのpolicy、cgroup2の張り直し、Nodeのsocket helperは、Ubuntu 26.04のguest kernel・nft・macOSの実機で未確認（EMPIRICALLY_NOT_YET_CONFIRMED）だった。確認できなければ要素ごとの確認・positive controlで `NOT_RUN` / `VERIFY_ERROR` になり、PASSにはならない。→ 3回目の評価可能なactual run（`726ecf5`）で、TB-ACC-04（netdev ingress、宛先ごとのcounter）・TB-ACC-06（Node helper）・TB-ACC-07（cgroup namespace）がPASSし、CONFIRMED。
- （履歴。後続のactual runでRESOLVED / CONFIRMED）この修正（短いLIMA_HOME・名前・preflight・ledger・homeの永続）は合成の試験だけで確かめた。実機のLimaでの動作は未確認（EMPIRICALLY_NOT_YET_CONFIRMED）だった。→ 評価可能な3回のactual runでVMの作成・probe・削除・回収まで完了し、CONFIRMED。
- Lima v2.2.1の `limactl list --json` の `config`: SOURCE_REVIEW_SUPPORTS_CONFIG_FIELD（External Reviewが公式sourceで、`limatype.Instance` の `Config *LimaYAML json:"config,omitempty"` と、`store.Inspect()` で読んだinstanceをJSONで出力することを確認）。（履歴: 実機では未確認だった。）→ 実機のactual runでTB-ACC-32がPASS（`config` を読んで構造的に確認）し、CONFIRMED。`config` が無ければ従来どおり `VERIFY_ERROR`。
- 実際のsocketの待ち受けはKiroのSandboxの中で拒否される（EPERM）。そのため、実際のUnix socketのpositive controlの試験は、Kiro側ではskipし、CIで実行する。PIDの登録と回収の試験は、偽の `nc` で全ての環境で実行する。
- OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1。`networkOpts.hostLoopback` はLima v2.3+の機能で、v2.2.1のconfigには指定しない。隔離の境界は「未信頼の対象 → 実行単位のnetwork namespace → controller所有のdefault deny」で、外側のLima guestはこの境界ではない。summaryの必須のlimitationに `outer_host_loopback_block_not_available_on_lima_2_2_1` を残す。
- plain modeはdefense-in-depthで、networkの隔離の判定は宛先ごとのpolicyのcounterの増分で行う（接続の失敗だけではBLOCKEDにしない）。
- hostに存在しないsocketは `NOT_PRESENT` と記録し、隔離の成功とは扱わない。
- 資源の値はprobeの値で、製品の既定値ではない（人間のreviewの前に決めない）。
- tracingは能力の確認だけで、B2で使う方式は人間のbackend reviewまで採用しない。

## B1 Final Human Gate（2026-11-04）

Human review result:

- B1 Acceptance: `PASS`
- Final Isolation Backend: `APPROVED_WITH_LIMITATIONS`
- Trial Model: `FRESH_VM_PER_TRIAL`
- Measured Verification: `DISABLED`

根拠となるsuccessful actual run:

- harness commit: `726ecf5fbdc8d403de7ebc71ca830adbf42ef8df`
- Evidence commit: `e85781b466ae4c6be64dd1362cdabbec229be477`
- TB-ACC-01〜10、27、32: PASS
- B1-C / B1-D / B1-F / B1-G: PASS
- TB-ACC-03: primary FAIL / fallback PASS / selectedModel `FRESH_VM_PER_TRIAL`

cgroup namespaceについて、reference / phantomの両方で以下を確認した。

- namespace supported: YES
- namespace created: YES
- namespace rooted at execution unit: YES
- private cgroup2 mount: YES
- own limits visible: YES
- parent visible: NO
- sibling visible: NO
- memory / pids / cpu limit raise: DENIED

したがってB1で採用する隔離境界は、

`untrusted target -> execution-unit namespaces / cgroup namespace -> controller-owned network default deny -> disposable Lima VM`

とする。

### Required limitation

`outer_host_loopback_block_not_available_on_lima_2_2_1`

Lima v2.2.1自体のouter host loopback blockを隔離の根拠にはしない。
network isolationの根拠は、execution-unitのnetwork namespaceとcontroller-owned `netdev` ingress default denyの実測である。

この承認はB1 Isolation Backendに対する承認であり、
Measured Verificationの有効化ではない。