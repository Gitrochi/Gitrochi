# shellcheck shell=bash
# gitch p · cp · pr --browser and gitch.browserPush = auto: when gitch hands a push to gitch-browser-push.
# The helper itself is tested against a fake GitLab in test_browser_push.py; here it is a fake that records
# its arguments, answers the SSH probe from a file, and pretends to push. Browser push is macOS only, so the
# tests that run the fake helper (python3) are skipped on Windows.

bp_setup() {   # carol's GitLab repository with one new commit on feat, and a fake helper
  mk_config; install_quiet
  mk_remote_seeded gitlab-carol grp/app carol@corp.example
  gitch clone carol grp/app "$HOME/Develop/corp/app" >/dev/null 2>&1 || fail clone
  cd "$HOME/Develop/corp/app" && gitch b feat >/dev/null && echo f > f && gitch c -a -m feat >/dev/null || fail "commit"
  BP_LOG="$T/browser-push.log"
  cat > "$T/fake-browser-push" <<'EOF'
import os, sys
args = sys.argv[1:]
with open(os.environ["BP_LOG"], "a") as f:
    f.write(" ".join(args) + "\n")
cmd = next(a for a in args if a in ("probe", "push", "mr", "status"))
if cmd == "probe":
    sys.exit(0 if os.path.exists(os.environ["BP_LOG"] + ".ssh-open") else 1)
if os.path.exists(os.environ["BP_LOG"] + ".fail"):
    print("✘ fake failure", file=sys.stderr)
    sys.exit(1)
if cmd == "mr":
    print("✓ MR !3 https://gitlab.example.com/grp/app/-/merge_requests/3")
else:
    print("fake " + cmd)
EOF
  export GITCH_BROWSER_PUSH="$T/fake-browser-push" BP_LOG
}

bp_remote_head() { git -C "$FAKE_REMOTES/gitlab-carol/grp/app.git" rev-parse -q --verify refs/heads/feat; }

test_browser_push_flag_hands_the_push_to_the_helper() {
  mac_only || return 0
  bp_setup
  run gitch p --browser; assert_ok
  assert_out "fake push"
  grep -qx -- "--host gitlab.example.com --project grp/app --push-url git@gitlab-carol:grp/app.git push" "$BP_LOG" || fail "helper arguments\n$(cat "$BP_LOG")"
  [ -z "$(bp_remote_head)" ] || fail "pushed over SSH as well"
  grep -q '"via":"browser"' "$HOME/.local/state/gitch/actions.jsonl" || fail "action log"
  run gitch p --browser --dry-run; assert_ok; assert_out "fake status"
}

test_browser_push_refuses_what_it_cannot_do() {
  mac_only || return 0
  bp_setup
  run gitch p --browser --force; assert_fail; assert_out "강제 push 를 하지 않습니다"
  run gitch p --browser --tags; assert_fail; assert_out "태그"
  if grep -q ' push$' "$BP_LOG" 2>/dev/null; then fail "the helper pushed"; fi
  touch "$BP_LOG.fail"
  run gitch p --browser; assert_fail; assert_out "fake failure"
  mkdir -p "$HOME/Develop/alice/m" && cd "$HOME/Develop/alice/m" && mk_repo . git@github-alice:alice/m.git && seed_commit . && git switch -q -c feat
  run gitch p --browser; assert_fail; assert_out "GitLab 저장소에서만"
  run gitch pr --browser --title t; assert_fail; assert_out "GitLab 저장소에서만"
}

test_browser_push_without_the_helper() {
  bp_setup
  export GITCH_BROWSER_PUSH="$T/missing"
  run gitch p --browser; assert_fail; assert_out "도우미(gitch-browser-push)가 없습니다"
}

test_browser_push_auto_only_when_ssh_does_not_answer() {
  mac_only || return 0
  bp_setup
  git config -f "$HOME/.config/gitch/config" gitch.browserPush auto
  touch "$BP_LOG.ssh-open"
  run gitch p; assert_ok
  [ -n "$(bp_remote_head)" ] || fail "SSH push expected\n$OUT"
  if grep -q ' push$' "$BP_LOG"; then fail "the helper pushed although SSH answers"; fi
  grep -qx -- "probe gitlab.example.com 2222" "$BP_LOG" || fail "probe arguments\n$(cat "$BP_LOG")"
  echo g > g && gitch c -a -m g >/dev/null
  rm "$BP_LOG.ssh-open"
  run gitch p; assert_ok
  assert_out "SSH(gitlab.example.com:2222)에 닿지 않아 로그인된 브라우저로"
  assert_out "fake push"
  [ "$(bp_remote_head)" = "$(git rev-parse HEAD~1)" ] || fail "SSH push of the second commit"
}

test_browser_push_hint_after_a_failed_ssh_push() {
  mac_only || return 0
  bp_setup
  mv "$FAKE_REMOTES/gitlab-carol" "$T/unreachable"
  run gitch p; assert_fail
  assert_out "SSH(gitlab.example.com:2222)에 닿지 않습니다"
  assert_out "gitch p --browser"
  touch "$BP_LOG.ssh-open"
  run gitch p; assert_fail
  assert_no_out "gitch p --browser"
  if grep -q ' push$' "$BP_LOG"; then fail "the helper pushed without being asked"; fi
}

test_browser_push_commit_and_push() {
  mac_only || return 0
  bp_setup
  echo h > h && git add h
  run gitch cp -m "with browser" --browser; assert_ok
  assert_out "fake push"
  [ "$(git log -1 --format=%s)" = "with browser" ] || fail "commit message: $(git log -1 --format=%s)"
}

test_browser_push_merge_request() {
  mac_only || return 0
  bp_setup
  run gitch pr --title "MR 제목" --body "본문" --draft --browser; assert_ok
  assert_out "MR: https://gitlab.example.com/grp/app/-/merge_requests/3"
  grep -q ' push$' "$BP_LOG" || fail "push before the MR\n$(cat "$BP_LOG")"
  grep -qx -- "--host gitlab.example.com --project grp/app --push-url git@gitlab-carol:grp/app.git mr --target main --title MR 제목 --body 본문 --draft" "$BP_LOG" \
    || fail "MR arguments\n$(cat "$BP_LOG")"
  [ -z "$(bp_remote_head)" ] || fail "pushed over SSH as well"
}

test_browser_push_setting_is_checked() {
  mk_config
  git config -f "$HOME/.config/gitch/config" gitch.browserPush always
  run gitch config check; assert_fail; assert_out "gitch.browserPush 는 off 또는 auto"
  git config -f "$HOME/.config/gitch/config" gitch.browserPush auto
  run gitch config check; assert_ok
}
