# Stage 2B Policy r9: Human の承認と有効化の手順（Human Gate・未実行）

状態: Policy r9 の内容は ACCEPTED。この文書は、Human が Policy の有効化を決定した**後**に、Human が自分の macOS Terminal で実行する手順。
Kiro は placeholder を置き換えず、Policy を有効にせず、VM / Lima を実行しない。live Policy は Stage 2A のまま
（`prep-policy.json` SHA-256 `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。r9 の Policy JSON と patch の
byte は変えていない。

改訂（r9 activation procedure final closure）: 前の版は、確認の結果を表示するだけで、失敗しても止まらなかった。この版では、手順を
二つの zsh script に置き換えた。

- **止まる:** すべての前提と照合は、失敗すると `STOP: …` を出して非 0 で終わる assertion。
- **終了 code:** 検査と試験の失敗は、その command 自身の終了 code で終わる。
- **commit の条件:** commit は最後の段階で、それより前のすべての検査が通ったときだけ行う。
- **自動の復元:** 有効化を始めた後に失敗すると、Stage 2A の tree に自動で戻す。
- **rollback:** 有効化の決定の記録を残し、別の rollback の記録を加える。

## 0. r9 にした理由（前の版から変更なし）

r8 のまま有効化すると、live Policy を Stage 2A と前提していた 2 件の試験が失敗した（うち 1 件は pin した試験）。試験だけを直して r9 にした。

- r8 との違い: basis の commit が `6189dfd`、`RV_ENTRY_ADMISSION_TEST` の pin が `7183ddaf…`、artifact の path が r9。
- 変わらないもの: Allowed 16 / Denied 114（r8 と同じ順序で同一）/ Exceptions 24、例外の文言、内容の digest `f509c15a…`。

| file | SHA-256（承認前、script が照合する） |
|---|---|
| `proposed-prep-policy.stage2b.r9.json` | `b7746389168f62fc508da12fc2066b4034c09bfd0cec0efa2cd5d758bf218916` |
| `runtime-validation-one-vm.r9.patch` | `cb3c5c728db4a4fdbb1f96dee151bd66b4f3abd0ff7a63656b0a324d9662e0c7` |

## 1. 全体の流れ

1. **script を保存して照合する**（§3）。保存先は repository の外の新しい private directory。SHA-256 が合わなければ script は実行されない。
2. **`MODE=PREPARE`**（§4）。
   - 全部の前提を検査し、最終の patch と最終の Policy と期待する tree を、新しい work directory（`/tmp/prc-r9-work-…`、0700）に作る。
   - repository は何も変えない。
   - `WORK=…`、`Final-Policy-SHA256: …`、`Final-Patch-SHA256: …` を出す。
3. **Human が決定の記録を書く**（§5）。PREPARE が出した二つの SHA-256 を含める。
4. **`MODE=ACTIVATE`**（§6）。前提を検査し直し、work directory を作り直して比べ、記録を検査してから有効化する。照合、検査、試験の後に
   commit する。最後の行は `ACTIVATED <commit> prep-policy.json <sha>`。
5. **rollback**（§7）。必要になったときだけ。

## 2. 要件と script の検査の対応

| 要件 | 検査（script の中、失敗すると `STOP` で止まる） |
|---|---|
| 1. 前提は実行する assertion | `die` で止める。`err_exit`、`no_unset`、`pipe_fail`。`zsh -f`（利用者の rc file、alias、関数を読まない） |
| 2. 期待する SHA-256 を実際の file と比べる | `expect_sha` で 6 file を照合（`prep-policy.json`、`check.mjs`、`check.test.mjs`、`authorization-migration.test.mjs`、proposal、patch）。最終の Policy は記録の値、PREPARE の値、作り直した値と照合する |
| 3. 追跡している tree が clean | `git status --porcelain --untracked-files=no` が空。fixture がまだないこと |
| 4. 記録の欠落と不正を拒否 | 記録は通常の file で、symlink ではないこと。必須の 9 行がちょうど 1 回ずつあり、各 key も 1 行だけ。placeholder がないこと。日付と id は正規表現と暦（`date -j`）で検査 |
| 5. placeholder の数がちょうど | patch に各 4、proposal に各 1。置き換えの後は 0。変わる行は diff で 12 / 6 行 |
| 6. 期待する tree の照合で、どの不一致でも止める | 5 file を 1 つずつ `cmp` で比べる。追跡している変更の集合が正確に 5 path、新しい file は fixture だけ |
| 7. 終了 code を保つ | `run` は log を `WORK` に書き、失敗した command 自身の終了 code で終わる（check、check.test、ci、b2-entry、policy identity、`npm test`、`npm run test:b1`） |
| 8. 全部通るまで commit しない | commit は最後の段階。commit の後も、作業 tree が clean か、commit の内容が正確に 7 path かを検査する |
| 9. rollback でも決定の記録を残し、rollback の記録を別にする | `git revert --no-commit` の後、有効化の記録を取り戻す。rollback の記録（新しい id）を検査してから commit する |
| 10. macOS zsh で安全 | `/bin/zsh -f`。system の tool は絶対 path（`/usr/bin/shasum`、`sed`、`cmp` …）。値は英大文字・数字・`-` と日付だけ。`TRAPEXIT` は main shell だけで動く（`zsh/system` の pid で判定） |

有効化を始めた後（patch を当てた後）に失敗した場合、script は次のように Stage 2A の tree に戻す。

- `git apply -R` で patch を外し、artifact を `git checkout` で戻す。
- 戻した後、`prep-policy.json` が `b05b5b31…` で、tracked の変更がなく、fixture がないことを確かめる。
- 結果を `RESTORED: …` または `RESTORE INCOMPLETE: …` で示す。
- 決定の記録には触れない。

## 3. script の保存と照合（毎回、新しい directory に）

Terminal で次の 3 つの block を順に実行する。heredoc の中身は script そのものなので、編集しない。

```zsh
S=$(/usr/bin/mktemp -d /tmp/prc-r9-scripts-XXXXXX)
/bin/cat > "$S/r9-activate.zsh" <<'R9_ACTIVATE_EOF'
# PHANTOM REPRO Stage 2B Policy r9: Human activation (run with: /bin/zsh -f r9-activate.zsh).
# MODE=PREPARE  checks everything and builds the finalized files in a new private work directory; changes nothing in REPO.
# MODE=ACTIVATE re-checks everything, checks the Human decision record, activates, verifies and commits. Any failed
#               check stops before the commit and restores the Stage 2A tree.
emulate -R zsh
setopt err_exit no_unset pipe_fail

PROPOSAL_SHA=b7746389168f62fc508da12fc2066b4034c09bfd0cec0efa2cd5d758bf218916
PATCH_SHA=cb3c5c728db4a4fdbb1f96dee151bd66b4f3abd0ff7a63656b0a324d9662e0c7
STAGE2A_POLICY_SHA=b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b
CHECK_MJS_SHA=108a150a3ec46b1fa452679853f4f79b1e3c8acbbae62f01847f94a56cbd7a37
CHECK_TEST_SHA=93c07132967adb1125f8bd769feccfc84385b125ff8f22804fe9dee349bfaf59
MIGRATION_TEST_SHA=cba71d81eb41786684a58c3755d2c1a09f45ebd0306e1d83c8dbfcba3d77219d
D=docs/design/core/stage2
P=$D/runtime-validation-one-vm.r9.patch
J=$D/proposed-prep-policy.stage2b.r9.json
FIXTURE=tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json
SUBST_FILES=(prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/b2-entry/test/authorization-migration.test.mjs)
FILES=($SUBST_FILES $FIXTURE)
ACTIVATING=0
COMMITTED=0

die() { print -u2 -r -- "STOP: $1"; exit ${2:-1}; }
sha() { local h; h=$(/usr/bin/shasum -a 256 -- "$1") || die "cannot hash $1"; print -r -- ${h%% *}; }
expect_sha() { [[ -f $1 && ! -L $1 ]] || die "$1 missing or not a regular file"; local a; a=$(sha "$1"); [[ $a == $2 ]] || die "SHA-256 of $1 is $a, expected $2"; print -r -- "OK sha256 $1"; }
count() { local n; n=$( { /usr/bin/grep -o -F -- "$1" "$2" || true; } | /usr/bin/wc -l | /usr/bin/tr -d ' ') ; print -r -- $n; }
expect_count() { local n; n=$(count "$1" "$2"); [[ $n == $3 ]] || die "$1 occurs $n times in $2, expected $3"; }
# Runs a command with its output in a log; stops with the command's own exit code.
run() {
  local name=$1; shift
  if "$@" > "$WORK/$name.log" 2>&1; then print -r -- "OK $name"; else local rc=$?; die "$name failed (exit $rc), log $WORK/$name.log" $rc; fi
}
restore() {
  # Puts back the Stage 2A tree if the activation did not reach its commit. Never touches the decision record.
  cd "$REPO" || return
  if /usr/bin/cmp -s prep-policy.json "$WORK/r9.final.json"; then git apply -R -- "$WORK/r9.final.patch" || print -u2 "RESTORE: git apply -R failed"; fi
  git checkout -- "$J" || print -u2 "RESTORE: artifact checkout failed"
  if [[ $(sha prep-policy.json) == $STAGE2A_POLICY_SHA && -z $(git status --porcelain --untracked-files=no) && ! -e $FIXTURE ]]; then
    print -u2 "RESTORED: Stage 2A tree, prep-policy.json $STAGE2A_POLICY_SHA"
  else
    print -u2 "RESTORE INCOMPLETE: inspect git status; abort manually with the commands in section 5"
  fi
}
# Runs only in the main shell (command substitutions are subshells and inherit the trap).
zmodload zsh/system
MAIN_PID=$sysparams[pid]
TRAPEXIT() { if [[ $sysparams[pid] == $MAIN_PID ]] && (( ACTIVATING && ! COMMITTED )); then restore; fi }

# --- A. inputs ----------------------------------------------------------------------------------------------------------
for v in MODE REPO APPROVAL_DATE APPROVAL_RECORD; do [[ -n ${(P)v-} ]] || die "$v is not set"; done
[[ $MODE == PREPARE || $MODE == ACTIVATE ]] || die "MODE must be PREPARE or ACTIVATE"
[[ $APPROVAL_DATE =~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' ]] || die "APPROVAL_DATE is not YYYY-MM-DD"
[[ $(/bin/date -j -f %Y-%m-%d "$APPROVAL_DATE" +%Y-%m-%d 2>/dev/null) == $APPROVAL_DATE ]] || die "APPROVAL_DATE is not a calendar date"
[[ $APPROVAL_RECORD =~ '^HD-[A-Z0-9-]{4,64}$' ]] || die "APPROVAL_RECORD is not HD-[A-Z0-9-]{4,64}"
for c in git node npm; do command -v $c > /dev/null || die "$c not found"; done
[[ -d $REPO/.git ]] || die "$REPO is not a repository"
cd "$REPO"
print -r -- "OK inputs: $APPROVAL_DATE $APPROVAL_RECORD in $REPO ($MODE)"

# --- B. preconditions ---------------------------------------------------------------------------------------------------
[[ -z $(git status --porcelain --untracked-files=no) ]] || die "tracked working tree is not clean"
[[ -z $(git ls-files -- "$FIXTURE") && ! -e $FIXTURE ]] || die "$FIXTURE already exists"
expect_sha prep-policy.json $STAGE2A_POLICY_SHA
expect_sha tools/prep/check.mjs $CHECK_MJS_SHA
expect_sha tools/prep/check.test.mjs $CHECK_TEST_SHA
expect_sha tools/b2-entry/test/authorization-migration.test.mjs $MIGRATION_TEST_SHA
expect_sha "$J" $PROPOSAL_SHA
expect_sha "$P" $PATCH_SHA
for t in BY DATE RECORD; do expect_count "PENDING_HUMAN_APPROVAL_$t" "$P" 4; expect_count "PENDING_HUMAN_APPROVAL_$t" "$J" 1; done
print -r -- "OK placeholders: 4 per token in the patch, 1 per token in the proposal"

# --- C. finalized files and the expected tree (outside the repository) --------------------------------------------------
SUB=(-e "s/PENDING_HUMAN_APPROVAL_BY/human/g" -e "s/PENDING_HUMAN_APPROVAL_DATE/$APPROVAL_DATE/g" -e "s/PENDING_HUMAN_APPROVAL_RECORD/$APPROVAL_RECORD/g")
build() {
  local w=$1
  /usr/bin/sed "${SUB[@]}" "$P" > "$w/r9.final.patch"
  /usr/bin/sed "${SUB[@]}" "$J" > "$w/r9.final.json"
  /bin/mkdir "$w/expected"
  git archive HEAD -- tools | /usr/bin/tar -x -C "$w/expected"
  /bin/cp prep-policy.json "$w/expected/prep-policy.json"
  (cd "$w/expected" && git apply -- "$REPO/$P" && /usr/bin/sed -i '' "${SUB[@]}" -- $SUBST_FILES) || die "expected tree could not be built"
  for t in BY DATE RECORD; do expect_count "PENDING_HUMAN_APPROVAL_$t" "$w/r9.final.patch" 0; expect_count "PENDING_HUMAN_APPROVAL_$t" "$w/r9.final.json" 0; done
  local cp cj
  cp=$( { /usr/bin/diff -- "$P" "$w/r9.final.patch" || true; } | { /usr/bin/grep -c '^[<>]' || true; })
  cj=$( { /usr/bin/diff -- "$J" "$w/r9.final.json" || true; } | { /usr/bin/grep -c '^[<>]' || true; })
  [[ $cp == 12 && $cj == 6 ]] || die "substitution changed $cp / $cj diff lines, expected 12 / 6"
  /usr/bin/cmp -s "$w/expected/prep-policy.json" "$w/r9.final.json" || die "expected policy differs from the finalized proposal"
}

if [[ $MODE == PREPARE ]]; then
  WORK=$(/usr/bin/mktemp -d /tmp/prc-r9-work-XXXXXX)
  build "$WORK"
  print -r -- "OK finalized files and expected tree"
  print -r -- "WORK=$WORK"
  print -r -- "Final-Policy-SHA256: $(sha "$WORK/r9.final.json")"
  print -r -- "Final-Patch-SHA256: $(sha "$WORK/r9.final.patch")"
  print -r -- "PREPARED (nothing in the repository was changed)"
  exit 0
fi

# --- ACTIVATE: the work directory from PREPARE, re-derived and compared ------------------------------------------------
[[ -n ${WORK-} && -d $WORK && ! -L $WORK && $WORK == /tmp/prc-r9-work-* ]] || die "WORK is not the PREPARE work directory"
for f in r9.final.patch r9.final.json expected; do [[ -e $WORK/$f ]] || die "$WORK/$f missing"; done
CHECK=$(/usr/bin/mktemp -d /tmp/prc-r9-check-XXXXXX)
build "$CHECK"
/usr/bin/cmp -s "$WORK/r9.final.patch" "$CHECK/r9.final.patch" || die "WORK final patch differs from the one derived now"
/usr/bin/cmp -s "$WORK/r9.final.json" "$CHECK/r9.final.json" || die "WORK final policy differs from the one derived now"
FINAL_POLICY_SHA=$(sha "$WORK/r9.final.json")
FINAL_PATCH_SHA=$(sha "$WORK/r9.final.patch")
print -r -- "OK work directory re-derived"

# --- Decision record ----------------------------------------------------------------------------------------------------
R=$D/decisions/$APPROVAL_RECORD.md
[[ -f $R && ! -L $R ]] || die "decision record $R missing or not a regular file"
[[ -z $(git status --porcelain -- "$R" | /usr/bin/grep -v '^??' || true) ]] || die "decision record is tracked and modified"
for line in "Decision-Id: $APPROVAL_RECORD" "Decision-Date: $APPROVAL_DATE" "Decided-By: human" "Decision: ACTIVATE_STAGE2B_POLICY_R9" "Execution-Authorized: NO" \
    "Proposal-SHA256: $PROPOSAL_SHA" "Patch-SHA256: $PATCH_SHA" "Final-Policy-SHA256: $FINAL_POLICY_SHA" "Final-Patch-SHA256: $FINAL_PATCH_SHA"; do
  n=$( { /usr/bin/grep -c -x -F -- "$line" "$R" || true; })
  [[ $n == 1 ]] || die "decision record must contain exactly one line: $line"
done
for key in Decision-Id Decision-Date Decided-By Decision Execution-Authorized Proposal-SHA256 Patch-SHA256 Final-Policy-SHA256 Final-Patch-SHA256; do
  n=$( { /usr/bin/grep -c -E -- "^$key:" "$R" || true; })
  [[ $n == 1 ]] || die "decision record has $n lines for $key, expected 1"
done
[[ $(count PENDING_HUMAN_APPROVAL "$R") == 0 ]] || die "decision record contains a placeholder"
print -r -- "OK decision record $R"

# --- D. activation ------------------------------------------------------------------------------------------------------
git apply --check -- "$WORK/r9.final.patch" || die "final patch does not apply"
ACTIVATING=1
git apply -- "$WORK/r9.final.patch"
/bin/cp -- "$WORK/r9.final.json" "$J"
for f in $FILES; do /usr/bin/cmp -s -- "$f" "$WORK/expected/$f" || die "expected-tree mismatch: $f"; done
/usr/bin/cmp -s prep-policy.json "$J" || die "prep-policy.json differs from the finalized proposal"
[[ $(sha prep-policy.json) == $FINAL_POLICY_SHA ]] || die "prep-policy.json SHA-256 is not the recorded final SHA-256"
changed=$(git diff --name-only | /usr/bin/sort | /usr/bin/tr '\n' ' ')
want=$(print -l -- $SUBST_FILES "$J" | /usr/bin/sort | /usr/bin/tr '\n' ' ')
[[ $changed == $want ]] || die "tracked changes are [$changed], expected [$want]"
[[ $(git status --porcelain -- "$FIXTURE") == "?? $FIXTURE" ]] || die "$FIXTURE is not the one new file"
print -r -- "OK activated tree equals the expected tree (prep-policy.json $FINAL_POLICY_SHA)"

# --- E. verification (each with its own exit code) ----------------------------------------------------------------------
run check node tools/prep/check.mjs
/usr/bin/grep -q '^PREP_STATIC_OK ' "$WORK/check.log" || die "check.mjs did not report PREP_STATIC_OK"
run check-test node --test tools/prep/check.test.mjs
run ci node tools/prep/ci.mjs
run b2-entry node --test tools/b2-entry/test/
print -r -- 'import fs from "node:fs"; import { createHash } from "node:crypto"; import { pathToFileURL } from "node:url";
const { checkPolicyIdentityBytes } = await import(pathToFileURL(process.argv[2]).href);
const b = fs.readFileSync(process.argv[3]);
const r = checkPolicyIdentityBytes(b, createHash("sha256").update(b).digest("hex"));
console.log(JSON.stringify(r)); process.exit(r.status === "VERIFIED" ? 0 : 3);' > "$WORK/policy-identity.mjs"
run policy-identity node "$WORK/policy-identity.mjs" "$REPO/packages/runner-controller/src/runtime-validation-readiness.ts" "$REPO/prep-policy.json"
/usr/bin/grep -q -F -- "sha256 $FINAL_POLICY_SHA" "$WORK/policy-identity.log" || die "policy identity did not bind $FINAL_POLICY_SHA"
run npm-test npm test
run test-b1 npm run test:b1
[[ $(git diff --name-only | /usr/bin/sort | /usr/bin/tr '\n' ' ') == $want ]] || die "the verification changed tracked files"

# --- F. commit (only after every check above passed) --------------------------------------------------------------------
git add -- $FILES "$J" "$R"
git commit -q -m "chore: activate Stage 2B runtime validation one VM policy r9 ($APPROVAL_RECORD)" || die "commit failed"
COMMITTED=1
[[ -z $(git status --porcelain --untracked-files=no) ]] || die "tree not clean after the commit"
committed=$(git diff --name-only HEAD~1 HEAD | /usr/bin/sort | /usr/bin/tr '\n' ' ')
want7=$(print -l -- $FILES "$J" "$R" | /usr/bin/sort | /usr/bin/tr '\n' ' ')
[[ $committed == $want7 ]] || die "activation commit contains [$committed], expected [$want7] (the commit exists: inspect it)"
print -r -- "ACTIVATED $(git rev-parse HEAD) prep-policy.json $(sha prep-policy.json)"
R9_ACTIVATE_EOF
```

```zsh
/bin/cat > "$S/r9-rollback.zsh" <<'R9_ROLLBACK_EOF'
# PHANTOM REPRO Stage 2B Policy r9: Human rollback to the Stage 2A Policy (run with: /bin/zsh -f r9-rollback.zsh).
# Reverts exactly the activation commit, keeps the activation decision record, adds a separate rollback record, verifies
# and commits. Any failed check stops before the commit and leaves the activated state unchanged (git revert --abort).
emulate -R zsh
setopt err_exit no_unset pipe_fail

PROPOSAL_SHA=b7746389168f62fc508da12fc2066b4034c09bfd0cec0efa2cd5d758bf218916
STAGE2A_POLICY_SHA=b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b
D=docs/design/core/stage2
J=$D/proposed-prep-policy.stage2b.r9.json
FIXTURE=tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json
FILES=(prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/b2-entry/test/authorization-migration.test.mjs $FIXTURE)
REVERTING=0
COMMITTED=0

die() { print -u2 -r -- "STOP: $1"; exit ${2:-1}; }
sha() { local h; h=$(/usr/bin/shasum -a 256 -- "$1") || die "cannot hash $1"; print -r -- ${h%% *}; }
run() {
  local name=$1; shift
  if "$@" > "$WORK/$name.log" 2>&1; then print -r -- "OK $name"; else local rc=$?; die "$name failed (exit $rc), log $WORK/$name.log" $rc; fi
}
# Runs only in the main shell (command substitutions are subshells and inherit the trap).
zmodload zsh/system
MAIN_PID=$sysparams[pid]
TRAPEXIT() {
  if [[ $sysparams[pid] == $MAIN_PID ]] && (( REVERTING && ! COMMITTED )); then
    cd "$REPO" && git revert --abort && print -u2 "RESTORED: revert aborted, the activated state is unchanged" || print -u2 "RESTORE INCOMPLETE: run git revert --abort and inspect git status"
  fi
}
sorted() { print -l -- "$@" | /usr/bin/sort | /usr/bin/tr '\n' ' '; }

# --- inputs -------------------------------------------------------------------------------------------------------------
for v in REPO ACTIVATION_COMMIT ROLLBACK_RECORD ROLLBACK_DATE; do [[ -n ${(P)v-} ]] || die "$v is not set"; done
[[ $ACTIVATION_COMMIT =~ '^[0-9a-f]{40}$' ]] || die "ACTIVATION_COMMIT must be the full 40-hex commit"
[[ $ROLLBACK_RECORD =~ '^HD-[A-Z0-9-]{4,64}$' ]] || die "ROLLBACK_RECORD is not HD-[A-Z0-9-]{4,64}"
[[ $ROLLBACK_DATE =~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' && $(/bin/date -j -f %Y-%m-%d "$ROLLBACK_DATE" +%Y-%m-%d 2>/dev/null) == $ROLLBACK_DATE ]] || die "ROLLBACK_DATE is not a calendar date"
for c in git node npm; do command -v $c > /dev/null || die "$c not found"; done
cd "$REPO"
WORK=$(/usr/bin/mktemp -d /tmp/prc-r9-rollback-XXXXXX)

# --- preconditions ------------------------------------------------------------------------------------------------------
[[ -z $(git status --porcelain --untracked-files=no) ]] || die "tracked working tree is not clean"
[[ $(git cat-file -t "$ACTIVATION_COMMIT" 2>/dev/null) == commit ]] || die "ACTIVATION_COMMIT is not a commit"
[[ $(git rev-list --parents -n 1 "$ACTIVATION_COMMIT" | /usr/bin/wc -w | /usr/bin/tr -d ' ') == 2 ]] || die "ACTIVATION_COMMIT is not a single-parent commit"
git merge-base --is-ancestor "$ACTIVATION_COMMIT" HEAD || die "ACTIVATION_COMMIT is not in the current history"
AR=$(git diff --name-only "$ACTIVATION_COMMIT~1" "$ACTIVATION_COMMIT" -- "$D/decisions/" )
[[ $AR =~ "^$D/decisions/HD-[A-Z0-9-]{4,64}\\.md\$" ]] || die "the activation commit does not add exactly one decision record"
ACTIVATION_RECORD=${${AR:t}%.md}
[[ $(sorted $(git diff --name-only "$ACTIVATION_COMMIT~1" "$ACTIVATION_COMMIT")) == $(sorted $FILES "$J" "$AR") ]] || die "ACTIVATION_COMMIT is not exactly the r9 activation"
git diff --quiet "$ACTIVATION_COMMIT" HEAD -- $FILES "$J" "$AR" || die "activated files changed after the activation commit"
[[ $(git show "$ACTIVATION_COMMIT~1:prep-policy.json" | /usr/bin/shasum -a 256 | /usr/bin/cut -d' ' -f1) == $STAGE2A_POLICY_SHA ]] || die "the parent of the activation commit is not the Stage 2A policy"
[[ $ROLLBACK_RECORD != $ACTIVATION_RECORD ]] || die "the rollback record must be a separate record"
print -r -- "OK activation commit $ACTIVATION_COMMIT (decision $ACTIVATION_RECORD)"

RR=$D/decisions/$ROLLBACK_RECORD.md
[[ -f $RR && ! -L $RR ]] || die "rollback record $RR missing or not a regular file"
[[ $(git status --porcelain -- "$RR") == "?? $RR" ]] || die "rollback record must be a new, untracked file"
for line in "Rollback-Id: $ROLLBACK_RECORD" "Rollback-Date: $ROLLBACK_DATE" "Decided-By: human" "Decision: ROLLBACK_STAGE2B_POLICY_R9" \
    "Reverts-Activation-Commit: $ACTIVATION_COMMIT" "Activation-Decision-Id: $ACTIVATION_RECORD" "Restores-Policy-SHA256: $STAGE2A_POLICY_SHA"; do
  n=$( { /usr/bin/grep -c -x -F -- "$line" "$RR" || true; })
  [[ $n == 1 ]] || die "rollback record must contain exactly one line: $line"
done
[[ -z $( { /usr/bin/grep -F PENDING_HUMAN_APPROVAL "$RR" || true; }) ]] || die "rollback record contains a placeholder"
print -r -- "OK rollback record $RR"

# --- revert (not committed yet), keeping the activation decision record -------------------------------------------------
REVERTING=1
git revert --no-commit "$ACTIVATION_COMMIT"
git checkout "$ACTIVATION_COMMIT" -- "$AR"
[[ $(sha prep-policy.json) == $STAGE2A_POLICY_SHA ]] || die "prep-policy.json is not the Stage 2A policy"
[[ $(sha "$J") == $PROPOSAL_SHA ]] || die "the r9 proposal is not restored"
[[ ! -e $FIXTURE ]] || die "$FIXTURE still exists"
git diff --cached --quiet "$ACTIVATION_COMMIT~1" -- $FILES "$J" || die "the reverted files differ from the pre-activation tree"
[[ $(sorted $(git diff --cached --name-only HEAD)) == $(sorted $FILES "$J") ]] || die "the revert changes more than the activated files"
[[ -f $AR ]] || die "activation decision record not kept"
print -r -- "OK reverted tree equals the pre-activation tree plus the activation decision record"

run check node tools/prep/check.mjs
/usr/bin/grep -q '^PREP_STATIC_OK ' "$WORK/check.log" || die "check.mjs did not report PREP_STATIC_OK"
run check-test node --test tools/prep/check.test.mjs
run ci node tools/prep/ci.mjs
run b2-entry node --test tools/b2-entry/test/
run npm-test npm test
run test-b1 npm run test:b1

git add -- "$RR"
git commit -q -m "revert: Stage 2B policy r9 activation $ACTIVATION_COMMIT ($ROLLBACK_RECORD)" || die "commit failed"
COMMITTED=1
[[ -z $(git status --porcelain --untracked-files=no) ]] || die "tree not clean after the commit"
git diff --quiet "$ACTIVATION_COMMIT~1" HEAD -- $FILES "$J" || die "rollback commit does not restore the pre-activation files (the commit exists: inspect it)"
[[ $(sorted $(git diff --name-only HEAD~1 HEAD)) == $(sorted $FILES "$J" "$RR") ]] || die "rollback commit contains other changes (the commit exists: inspect it)"
git ls-files --error-unmatch -- "$AR" "$RR" > /dev/null || die "a decision record is not tracked after the rollback"
print -r -- "ROLLED_BACK $(git rev-parse HEAD) prep-policy.json $(sha prep-policy.json); kept $AR; added $RR"
R9_ROLLBACK_EOF
```

```zsh
/usr/bin/shasum -a 256 -c <<< "9b9e24d08ed0886836262763f0df5b673028ca47f21d013ac67dfc42def377ef  $S/r9-activate.zsh
617bf52c81e6b94d3ca10d906fd67afd039fe7b6ca788da920c0671c54d17cf9  $S/r9-rollback.zsh" && print SCRIPTS_OK
```

`SCRIPTS_OK` が出ない場合（`FAILED` と出る場合）は先に進まない。

## 4. PREPARE（repository を変えない）

`APPROVAL_DATE` と `APPROVAL_RECORD` を自分の決定の値にする。日付は `YYYY-MM-DD`、id は `HD-` と大文字・数字・`-` の 4〜64 文字。

```zsh
REPO="$HOME/Desktop/AWS/phantom-repro"
APPROVAL_DATE='YYYY-MM-DD'
APPROVAL_RECORD='HD-XXXX'
/usr/bin/shasum -a 256 -c --status <<< "9b9e24d08ed0886836262763f0df5b673028ca47f21d013ac67dfc42def377ef  $S/r9-activate.zsh" && \
  REPO=$REPO MODE=PREPARE APPROVAL_DATE=$APPROVAL_DATE APPROVAL_RECORD=$APPROVAL_RECORD /bin/zsh -f "$S/r9-activate.zsh"; print "exit=$?"
```

成功すると、最後に `PREPARED (nothing in the repository was changed)` と `exit=0` が出る。表示された `WORK=…` の行を、§6 で使う。

## 5. 決定の記録（Human が書く）

`$REPO/docs/design/core/stage2/decisions/<APPROVAL_RECORD>.md` を作る。次の 9 行を、それぞれちょうど 1 回、行の全体が一致する形で書く
（`< >` は自分の値と PREPARE の出力に置き換える）。理由、条件、署名などの自由な文は、これらの key で始まらない行に書く。

```text
Decision-Id: <APPROVAL_RECORD>
Decision-Date: <APPROVAL_DATE>
Decided-By: human
Decision: ACTIVATE_STAGE2B_POLICY_R9
Execution-Authorized: NO
Proposal-SHA256: b7746389168f62fc508da12fc2066b4034c09bfd0cec0efa2cd5d758bf218916
Patch-SHA256: cb3c5c728db4a4fdbb1f96dee151bd66b4f3abd0ff7a63656b0a324d9662e0c7
Final-Policy-SHA256: <PREPARE の Final-Policy-SHA256>
Final-Patch-SHA256: <PREPARE の Final-Patch-SHA256>
```

`Execution-Authorized: NO` は、有効化が VM の実行の許可ではないことを記録する（§9）。

## 6. ACTIVATE（全部通ったときだけ commit）

```zsh
WORK=<PREPARE が表示した WORK>
/usr/bin/shasum -a 256 -c --status <<< "9b9e24d08ed0886836262763f0df5b673028ca47f21d013ac67dfc42def377ef  $S/r9-activate.zsh" && \
  REPO=$REPO MODE=ACTIVATE APPROVAL_DATE=$APPROVAL_DATE APPROVAL_RECORD=$APPROVAL_RECORD WORK=$WORK /bin/zsh -f "$S/r9-activate.zsh"; print "exit=$?"
```

- **成功:** 最後に `ACTIVATED <commit> prep-policy.json <Final-Policy-SHA256>` と `exit=0` が出る。その commit が有効化の commit。
  - commit は 7 path を含む。5 file（4 つの tools file と新しい fixture）、`proposed-prep-policy.stage2b.r9.json`（最終版）、決定の記録。
- **失敗:** `STOP: …` が出て、非 0 で終わる。検査や試験の失敗では、その command の終了 code で終わり、log は `WORK` に残る。
  - 有効化を始めた後なら、`RESTORED: Stage 2A tree, …` も出る。
  - commit はされない。決定の記録は残る。

`RESTORE INCOMPLETE` と出た場合だけ、次を実行して `git status` と SHA-256 を確かめる。

```zsh
cd "$REPO" && git apply -R -- "$WORK/r9.final.patch"; git checkout -- docs/design/core/stage2/proposed-prep-policy.stage2b.r9.json; git status --short --untracked-files=no; /usr/bin/shasum -a 256 prep-policy.json
```

## 7. rollback（有効化の commit の後、Stage 2A に戻す）

まず、別の rollback の記録 `$REPO/docs/design/core/stage2/decisions/<ROLLBACK_RECORD>.md` を新しい file として書く。id は有効化の記録と
別のものにする。必須の 7 行は次のとおり（それぞれちょうど 1 回、行の全体が一致する形）。

```text
Rollback-Id: <ROLLBACK_RECORD>
Rollback-Date: <ROLLBACK_DATE>
Decided-By: human
Decision: ROLLBACK_STAGE2B_POLICY_R9
Reverts-Activation-Commit: <有効化の commit、40 桁>
Activation-Decision-Id: <有効化の APPROVAL_RECORD>
Restores-Policy-SHA256: b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b
```

```zsh
/usr/bin/shasum -a 256 -c --status <<< "617bf52c81e6b94d3ca10d906fd67afd039fe7b6ca788da920c0671c54d17cf9  $S/r9-rollback.zsh" && \
  REPO=$REPO ACTIVATION_COMMIT=<40桁> ROLLBACK_RECORD='HD-…' ROLLBACK_DATE='YYYY-MM-DD' /bin/zsh -f "$S/r9-rollback.zsh"; print "exit=$?"
```

script が検査すること:

- 有効化の commit は、親が一つで、正確に r9 の 7 path を変え、決定の記録をちょうど一つ加えていること。
- その親が Stage 2A の Policy であること。
- 有効化した file が、その後に変わっていないこと。

その後、次の順で進める。

1. `git revert --no-commit` を実行し、有効化の記録を取り戻す。
2. 次を確かめる。
   - `prep-policy.json` が `b05b5b31…`、proposal が `b7746389…`。
   - fixture がない。
   - 戻した file が有効化の前と同じ。
3. 検査と試験をすべて実行する。
4. rollback の記録を加えて commit する。

成功すると `ROLLED_BACK <commit> …; kept <有効化の記録>; added <rollback の記録>` が出る。commit の前に失敗すると、`git revert --abort`
で有効化した状態のまま変えずに残す（`RESTORED: revert aborted, …`）。VM の run の後に戻す場合は、先に記録した VM だけを recovery で
削除する。消費した nonce と clock の記録は private registry に残す。

## 8. 通し稽古（Kiro、隔離した一時 repository、模擬の値。承認ではない）

- **環境:** case ごとに workspace を `git clone` し、この手順を加えた commit `cb97991` に置いた一時 repository を作った。`node_modules` は複製で、install はしていない。
- **script:** §3 の 3 つの block を文書から取り出して `zsh -f` で実行し（対話の zsh でも同じ結果）、`SCRIPTS_OK` を得た。その script をそのまま実行した（`r9-activate.zsh` `9b9e24d0…`、`r9-rollback.zsh` `617bf52c…`）。
- **値:** `2099-01-01` / `HD-SIMULATED-R9-ACTIVATION`、rollback は `HD-SIMULATED-R9-ROLLBACK`。
- **後片付け:** 一時 directory はすべて削除した。

| case | 結果 | 後の状態 |
|---|---|---|
| N1 proposal の SHA-256 が違う（1 byte を変えて commit） | `STOP: SHA-256 of …r9.json is …, expected b7746389…`、exit 1 | Policy `b05b5b31`、変更なし |
| N2 tracked の tree が dirty | `STOP: tracked working tree is not clean`、exit 1 | 変更は README のみ（自分で入れたもの） |
| N3 不正な日付（`2026-02-30`）、不正な id（`HD-X;rm`） | それぞれ STOP、exit 1 | — |
| N4 記録がない／`Final-Policy-SHA256` が違う／`Decision:` が 2 行 | それぞれ STOP、exit 1。有効化の前に止まる | Policy `b05b5b31`、変更なし |
| N5 期待する tree の不一致（PREPARE の後に work の expected の file を変更） | `STOP: expected-tree mismatch: tools/prep/check.mjs`、`RESTORED`、exit 1 | Policy `b05b5b31`、変更なし、fixture なし |
| N6 試験の失敗（pin していない試験に失敗を足して commit） | check、check.test、ci、b2-entry、policy identity は OK。`STOP: npm-test failed (exit 1)`、`RESTORED`、exit 1 | Policy `b05b5b31`、変更なし、commit なし |
| N7 work の最終 patch の改ざん | `STOP: WORK final patch differs from the one derived now`、exit 1 | 変更なし |
| P1 PREPARE → 記録 → ACTIVATE | PREPARE は exit 0 で、repository は変わらない。ACTIVATE の全段階が OK で `ACTIVATED`、exit 0 | Policy `ff28f9d2…`（模擬の値の場合）、tree は clean |
| R-N1 rollback の記録がない／有効化と同じ id／別の commit を指定 | それぞれ STOP、exit 1 | 有効化した状態のまま |
| R-P1 rollback | 全段階 OK で `ROLLED_BACK`、exit 0 | Policy `b05b5b31`、fixture なし、両方の記録を追跡している |
| R-N2 rollback 中の試験の失敗 | `STOP: npm-test failed`、`RESTORED: revert aborted`、exit 1 | 有効化した状態のまま、tree は clean |

最終の Policy の SHA-256（`ff28f9d2…`）と最終の patch の SHA-256（`c3ba26f9…`）は模擬の値での結果。本物の値では別の SHA-256 になる。

## 9. 有効化の後の runtime 実装の受け入れ条件（変更なし）

有効化は実行の許可ではない。次を満たすまで VM は作らない。

1. 本番の実行は、本番が発行した admission を要求する。
2. VM の作成は、検証済みの config binding を要求する（`checkVmCreationBinding` が空、read-back が一致、`APPROVED` の writer）。
3. Candidate と参照の program の実行は禁止のまま。
4. B2 Smoke は禁止のまま。
5. 実際の実行の入口は、別の code review を受ける。
6. VM の実行には、別の Human GO の決定が要る。

## 10. 残る Human Gate

1. **有効化:** 決定の記録を書き、§3〜§6 を実行する。
2. **push:** 承認と実行（sandbox は 403 で、`136a243` 以降はどれも push していない）。
3. **有効化の後の別の変更:** 鍵、host-clock の bind、本番の VM config writer の承認。
4. **外部の前提:** artifact、private data root、Lima home。
5. **code review:** workload、Agent の有効化、evidence writer、本番の入口。
6. **署名:** RUNTIME_VALIDATION_1VM の authorization への署名。
7. **実行:** VM の実行の GO の決定。
