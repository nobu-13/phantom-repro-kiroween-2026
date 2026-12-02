# Human Review: B2 Entry Closure 初回Actual Host Probe

- Date: 2026-11-04
- runId: `b2e-20261104T065235Z-83987`
- harnessCommit: `6530a70389fd31ec5c42521e6b14a985e95def2c`
- authorizedHarnessCommit: `6530a70389fd31ec5c42521e6b14a985e95def2c`
- Evidence class: `measured_actual_host_probe`（利用者のTerminalで実行。Kiroは実行していない）
- 保存した写し（byte-identical）:
  - `b2-entry-summary.json` SHA256 `fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c`
  - `b2-entry-summary.md` SHA256 `6c479cdbc758567c0cf829f1af121f84c262df66b619a8c0e0f42ecdee0f14f2`
- raw Evidence（`.phantom-private/b2-entry/raw/b2e-20261104T065235Z-83987/`）はrepositoryへ入れない。

## 判定（Human Decision）
```text
Actual Host Probe = COMPLETED
Evidence Integrity = PASS

EC-01 Node Runtime Pin = PASS / CLOSED
EC-02 Engagement Method = REWORK_REQUIRED
EC-03 Resource Policy = REWORK_REQUIRED

B2 Entry Closure = NOT_ACCEPTED
B2 Product Implementation = NOT_AUTHORIZED
Measured Verification = DISABLED
```
このrunの結果はPASSへ書き換えない。summaryの `decisionState` は `HUMAN_REVIEW_REQUIRED` のまま。

## 主要所見
### Backend・Evidence Integrity
- FRESH_VM_PER_TRIAL: 94 trial VMが完了（st 17、fa 17、in 13、rs 47）。
- VM cleanup: `ALL_DELETED`（94件とも `vmDeleted = DELETED`）。
- 設定: `APPROVED_CONFIGURATION_CONFIRMED`（94件とも `configOk = YES`、`harnessBundle = YES`）。
- `authorizedHarnessCommit == harnessCommit`。
- Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1` を維持。

### EC-01 Node.js runtime pin = PASS / CLOSED
- Node.js 26.13.0（`node-v26.13.0-linux-arm64.tar.gz`、sha256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`）: `VERIFIED_IN_GUEST`、`verifiedTrialCount = 94`。
- SHASUMS256.txtのPGP署名の検証は `signatureVerification = NOT_PERFORMED` のまま（製品化時のSupply Chain hardening候補）。

### EC-02 Engagement method = REWORK_REQUIRED
- strace = `NOT_CANDIDATE`（reasons: positive_not_detected、self_claim_not_false、fake_trace_not_false、mock_artifact_not_false、unrelated_process_not_false、observer_effect_not_established）。
- fanotify = `NOT_CANDIDATE`（`pidfdSupported = YES`。reasons: positive_not_detected、unrelated_process_not_false、observer_effect_not_established。limitation: PATH_SHADOW_RESISTANCE_NOT_MEASURED）。
- inotify = `SUPPLEMENTAL_ONLY`。
- observer effect = `VERIFY_ERROR`（3方式とも。`observer_baseline_deterministic = NO`）。
- path_shadow: 3方式とも `ATTACK_PRECONDITION_BLOCKED` / `NOT_MEASURED`（unprivileged user namespace = DENIED）。耐性の証明に数えない。
- `selectedMethod = null`。方式は選ばない。

### EC-03 Resource policy = REWORK_REQUIRED
- 資源のworkloadのほとんどが `exitCode = 1` を返した（summaryでは47 runの全てが exitCode 1）。
- CPU 25%（candidateSafeDefault）は `NOT_ADOPTED`。harnessの修正までは無効と扱う。
- grace 5s（candidateHardMaximum）は `NOT_ADOPTED`。導出の修正までは無効と扱う。
- 資源の既定値は1つも採用しない（全資源 `adopted = false`）。memory・pids・disk・stdout・stderr・wall は `NOT_MEASURED`。

## 次の段階について
- この記録はB2 harnessの修正・再実行・B2 Product Implementationの承認を意味しない。それぞれ別のHuman Authorizationが必要。
