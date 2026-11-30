#!/usr/bin/env python3
"""gitch-browser-push against a fake GitLab REST API backed by a bare repository (no browser, no network).

The fake answers what the helper uses: the project, branches, commits (read, and the commits API with create,
update, delete and chmod actions), tree pages, raw blobs, protected branches and merge requests. A global git
configuration in the temporary directory keeps the real hooks and identity out; the repository's pre-push
hook is a fixture that records what it was given.
"""

import base64
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

HELPER = Path(__file__).resolve().parents[1] / "gitch-browser-push"
PROJECT = "grp/proj"
PUSH_URL = "git@gitlab-carol:grp/proj.git"
PER_PAGE = 3  # small pages, so tree listings take more than one


def git(*args, cwd=None, gitdir=None, input=None, check=True, raw=False):
    cmd = ["git"] + (["--git-dir", str(gitdir)] if gitdir else []) + [str(a) for a in args]
    r = subprocess.run(cmd, cwd=cwd, input=input, capture_output=True)
    if check and r.returncode:
        raise RuntimeError(f"{cmd}: {r.stderr.decode()}")
    return r.stdout if raw else r.stdout.decode("utf-8", "replace").strip()


class FakeGitLab(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    @property
    def bare(self):
        return self.server.state["bare"]

    def rg(self, *args, **kw):
        return git(*args, gitdir=self.bare, **kw)

    def send(self, code, obj=None, raw=None, headers=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        self.send_response(code)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def parts(self):
        u = urlsplit(self.path)
        query = {k: v[0] for k, v in parse_qs(u.query, keep_blank_values=True).items()}
        return [unquote(p) for p in u.path.split("/")][3:], query  # after /api/v4

    def do_GET(self):
        p, query = self.parts()
        self.server.state["requests"].append(("GET", "/".join(p)))
        if p == ["projects", PROJECT]:
            return self.send(200, {"id": 7, "default_branch": "main"})
        if p[:2] != ["projects", "7"]:
            return self.send(404, {"message": "404 Project Not Found"})
        rest = p[2:]
        if rest[:2] == ["repository", "commits"]:
            sha = self.rg("rev-parse", "--verify", "-q", rest[2] + "^{commit}", check=False)
            if not sha:
                return self.send(404, {"message": "404 Commit Not Found"})
            return self.send(200, {"id": sha, "parent_ids": self.rg("rev-list", "--parents", "-n1", sha).split()[1:]})
        if rest[:2] == ["repository", "branches"]:
            sha = self.rg("rev-parse", "--verify", "-q", "refs/heads/" + rest[2], check=False)
            return self.send(200, {"name": rest[2], "commit": {"id": sha}}) if sha else self.send(404, {"message": "404 Branch Not Found"})
        if rest == ["repository", "tree"]:
            ref, path, page = query["ref"], query.get("path", ""), int(query.get("page", "1"))
            entries = []
            for item in self.rg("ls-tree", "-z", f"{ref}:{path}" if path else ref, raw=True).split(b"\0"):
                if item:
                    meta, name = item.split(b"\t", 1)
                    mode, kind, sha = meta.decode().split(" ")
                    name = name.decode("utf-8")
                    entries.append({"id": sha, "name": name, "type": kind, "path": f"{path}/{name}" if path else name, "mode": mode})
            more = page * PER_PAGE < len(entries)
            return self.send(200, entries[(page - 1) * PER_PAGE: page * PER_PAGE], headers={"X-Next-Page": str(page + 1) if more else ""})
        if rest[:2] == ["repository", "blobs"] and rest[3:] == ["raw"]:
            r = subprocess.run(["git", "--git-dir", str(self.bare), "cat-file", "blob", rest[2]], capture_output=True)
            return self.send(200, raw=r.stdout) if r.returncode == 0 else self.send(404, {"message": "404 Blob Not Found"})
        if rest == ["protected_branches"]:
            return self.send(200, [{"name": "main"}, {"name": "release/*"}])
        if rest == ["merge_requests"]:
            return self.send(200, [m for m in self.server.state["mrs"] if m["source_branch"] == query.get("source_branch")])
        return self.send(404, {"message": "no route"})

    def do_POST(self):
        p, _ = self.parts()
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.state["requests"].append(("POST", "/".join(p)))
        rest = p[2:]
        if rest == ["merge_requests"]:
            mrs = self.server.state["mrs"]
            mr = dict(body, iid=len(mrs) + 1, web_url=f"https://gitlab.example.com/{PROJECT}/-/merge_requests/{len(mrs) + 1}")
            mrs.append(mr)
            return self.send(201, mr)
        if rest == ["repository", "branches"]:
            if self.rg("rev-parse", "--verify", "-q", "refs/heads/" + body["branch"], check=False):
                return self.send(400, {"message": "Branch already exists"})
            self.rg("update-ref", "refs/heads/" + body["branch"], body["ref"])
            return self.send(201, {"name": body["branch"], "commit": {"id": body["ref"]}})
        if rest != ["repository", "commits"]:
            return self.send(404, {"message": "no route"})
        with self.server.lock:
            return self.commit(body)

    def commit(self, body):
        branch = body["branch"]
        head = self.rg("rev-parse", "--verify", "-q", "refs/heads/" + branch, check=False)
        if head and body.get("start_sha"):
            return self.send(400, {"message": f"A branch called {branch} already exists"})
        base = head or body.get("start_sha")
        if not base:
            return self.send(400, {"message": "You can only create or edit files when you are on a branch"})
        index = Path(self.server.state["dir"]) / f"index-{threading.get_ident()}"
        env = dict(os.environ, GIT_INDEX_FILE=str(index))

        def ix(*args, input=None):
            r = subprocess.run(["git", "--git-dir", str(self.bare), *args], input=input, capture_output=True, env=env, check=True)
            return r.stdout.decode("utf-8").strip()

        try:
            ix("read-tree", base)
            for a in body["actions"]:
                path = a["file_path"]
                exists = bool(ix("ls-files", "--", path))
                if a["action"] in ("create", "update"):
                    if (a["action"] == "create") == exists:
                        return self.send(400, {"message": "A file with this name already exists" if exists else "A file with this name doesn't exist"})
                    sha = self.rg("hash-object", "-w", "--stdin", input=base64.b64decode(a["content"]))
                    mode = ix("ls-files", "-s", "--", path).split(" ")[0] if exists else "100644"
                    ix("update-index", "--add", "--cacheinfo", f"{mode},{sha},{path}")
                elif a["action"] == "delete":
                    ix("update-index", "--index-info", input=f"0 {'0' * 40}\t{path}\n".encode())
                elif a["action"] == "chmod":
                    sha = ix("ls-files", "-s", "--", path).split(" ")[1]
                    ix("update-index", "--cacheinfo", f"{'100755' if a['execute_filemode'] else '100644'},{sha},{path}")
            tree = ix("write-tree")
            # GitLab authors the commit as given and commits it as itself.
            when = f"{int(time.time())} +0000"
            text = (f"tree {tree}\nparent {base}\nauthor {body['author_name']} <{body['author_email']}> {when}\n"
                    f"committer GitLab <gitlab@example.com> {when}\n\n{body['commit_message']}")
            sha = self.rg("hash-object", "-t", "commit", "-w", "--stdin", input=text.encode("utf-8"))
            self.rg("update-ref", "refs/heads/" + branch, sha)
            return self.send(201, {"id": sha, "title": body["commit_message"].splitlines()[0], "parent_ids": [base]})
        finally:
            if index.exists():
                index.unlink()


class BrowserPushTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeGitLab)
        cls.server.lock = threading.Lock()
        cls.server.state = {}
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        gitconfig = self.dir / "gitconfig"
        gitconfig.write_text("[user]\n\tname = Carol\n\temail = carol@corp.example\n[init]\n\tdefaultBranch = main\n[core]\n\tquotepath = false\n")
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=str(gitconfig), GIT_CONFIG_NOSYSTEM="1",
                        GITCH_BROWSER_PUSH_API=f"http://127.0.0.1:{self.server.server_port}")
        self.env.pop("GIT_DIR", None)
        self._saved = {k: os.environ.get(k) for k in ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM")}
        os.environ.update(GIT_CONFIG_GLOBAL=str(gitconfig), GIT_CONFIG_NOSYSTEM="1")
        self.addCleanup(self._restore_env)

        self.bare = self.dir / "remote.git"
        self.server.state.update(bare=self.bare, dir=str(self.dir), mrs=[], requests=[])
        seed = self.dir / "seed"
        git("init", "-q", seed)
        for path, data in [("a.txt", b"a\n"), ("dir/b.txt", b"b\n"), ("dir/c.txt", b"c\n"), ("dir/d.txt", b"d\n"),
                           ("dir/x/y.txt", b"y\n"), ("run.sh", b"#!/bin/sh\necho hi\n")]:
            (seed / path).parent.mkdir(parents=True, exist_ok=True)
            (seed / path).write_bytes(data)
        (seed / "run.sh").chmod(0o755)
        git("add", ".", cwd=seed)
        git("commit", "-q", "-m", "first", cwd=seed)
        git("clone", "-q", "--bare", seed, self.bare)
        self.local = self.dir / "local"
        git("clone", "-q", self.bare, self.local)
        git("remote", "set-url", "origin", PUSH_URL, cwd=self.local)
        # The pre-push hook git push would run: records its arguments and input, blocks when asked to.
        hooks = self.dir / "hooks"
        hooks.mkdir()
        (hooks / "pre-push").write_text('#!/bin/sh\necho "$*" > "$HOOK_LOG.args"\ncat > "$HOOK_LOG.stdin"\n'
                                         '[ -f "$HOOK_LOG.block" ] && { echo "[gitch] blocked by the fixture"; exit 1; }\nexit 0\n')
        (hooks / "pre-push").chmod(0o755)
        git("config", "core.hooksPath", hooks, cwd=self.local)
        self.hook_log = self.dir / "hook"
        self.env["HOOK_LOG"] = str(self.hook_log)
        git("checkout", "-q", "-b", "feat/x", cwd=self.local)

    def _restore_env(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    # helpers
    def run_helper(self, *args, cwd=None):
        cmd = [sys.executable, str(HELPER), "--host", "gitlab.example.com", "--project", PROJECT, "--push-url", PUSH_URL, *args]
        r = subprocess.run(cmd, cwd=cwd or self.local, capture_output=True, env=self.env)
        return r.returncode, (r.stdout + r.stderr).decode("utf-8", "replace")

    def lg(self, *args, **kw):
        return git(*args, cwd=self.local, **kw)

    def rg(self, *args, **kw):
        return git(*args, gitdir=self.bare, **kw)

    def commit(self, files=(), remove=(), modes=None, msg="change"):
        for path, data in files:
            full = self.local / path
            full.parent.mkdir(parents=True, exist_ok=True)
            full.write_bytes(data)
            self.lg("add", "--", path)
        for path, mode in (modes or {}).items():
            (self.local / path).chmod(mode)
            self.lg("add", "--", path)
        for path in remove:
            self.lg("rm", "-q", "--", path)
        self.lg("commit", "-q", "-m", msg)
        return self.lg("rev-parse", "HEAD")

    def assert_same_tree(self, branch="feat/x"):
        self.assertEqual(self.rg("rev-parse", f"{branch}^{{tree}}"), self.lg("rev-parse", "HEAD^{tree}"))

    # tests
    def test_new_branch_then_append(self):
        main = self.lg("rev-parse", "origin/main")
        self.commit([("new.txt", "새 파일\n".encode()), ("tool.sh", b"#!/bin/sh\n")], modes={"tool.sh": 0o755}, msg="Add files\n\nWith a body.")
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("새 브랜치", out)
        self.assert_same_tree()
        self.assertEqual(self.rg("rev-parse", "feat/x^"), main)
        self.assertEqual(self.rg("log", "-1", "--format=%an <%ae>|%B", "feat/x"), "Carol <carol@corp.example>|Add files\n\nWith a body.")
        self.assertEqual(self.rg("ls-tree", "feat/x", "tool.sh").split(" ")[0], "100755")
        first = self.rg("rev-parse", "feat/x")

        self.commit([("new.txt", b"changed\n"), ("dir/x/z z.txt", "한글 이름\n".encode())], remove=["dir/b.txt"], modes={"run.sh": 0o644, "tool.sh": 0o644}, msg="Change")
        self.commit([("a.txt", b"a2\n")], msg="Again")
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("커밋 2개", out)
        self.assert_same_tree()
        self.assertEqual(self.rg("rev-parse", "feat/x~2"), first)
        self.assertEqual(self.rg("ls-tree", "feat/x", "run.sh").split(" ")[0], "100644")

        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("올릴 커밋이 없습니다", out)

    def test_runs_the_pre_push_hook_like_git_push(self):
        base = self.lg("rev-parse", "HEAD")
        head = self.commit([("n.txt", b"n\n")])
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertEqual(Path(f"{self.hook_log}.args").read_text().strip(), f"origin {PUSH_URL}")
        self.assertEqual(Path(f"{self.hook_log}.stdin").read_text(), f"refs/heads/feat/x {head} refs/heads/feat/x {base}\n")

    def test_a_blocking_hook_sends_nothing(self):
        self.commit([("secret.txt", b"x\n")])
        Path(f"{self.hook_log}.block").write_text("")
        code, out = self.run_helper("push")
        self.assertEqual(code, 1, out)
        self.assertIn("blocked by the fixture", out)
        self.assertFalse(self.rg("rev-parse", "--verify", "-q", "refs/heads/feat/x", check=False))
        self.assertNotIn(("POST", "projects/7/repository/commits"), self.server.state["requests"])

    def test_default_and_protected_branches_are_refused(self):
        self.commit([("n.txt", b"n\n")])
        before = self.rg("rev-parse", "main")
        for to in ("main", "release/1"):
            code, out = self.run_helper("push", "--to", to)
            self.assertEqual(code, 1, out)
            self.assertIn("보호 브랜치", out)
        self.assertEqual(self.rg("rev-parse", "main"), before)

    def test_merge_commits_links_and_submodules_are_refused(self):
        self.lg("checkout", "-q", "-b", "side", "origin/main")
        self.commit([("side.txt", b"s\n")])
        self.lg("checkout", "-q", "feat/x")
        self.commit([("x.txt", b"x\n")])
        self.lg("merge", "-q", "--no-edit", "side")
        code, out = self.run_helper("push")
        self.assertEqual(code, 1, out)
        self.assertIn("merge", out)

        self.lg("reset", "-q", "--hard", "origin/main")
        os.symlink("a.txt", self.local / "link")
        self.lg("add", "link")
        self.lg("commit", "-q", "-m", "link")
        code, out = self.run_helper("push")
        self.assertEqual(code, 1, out)
        self.assertIn("심볼릭 링크", out)
        self.assertFalse(self.rg("rev-parse", "--verify", "-q", "refs/heads/feat/x", check=False))

    def test_never_overwrites_a_remote_branch_moved_elsewhere(self):
        self.commit([("n.txt", b"n\n")])
        self.assertEqual(self.run_helper("push")[0], 0)
        other = self.dir / "other"
        git("clone", "-q", "-b", "feat/x", self.bare, other)
        (other / "o.txt").write_text("o\n")
        git("add", "o.txt", cwd=other)
        git("commit", "-q", "-m", "elsewhere", cwd=other)
        git("push", "-q", "origin", "feat/x", cwd=other)
        moved = self.rg("rev-parse", "feat/x")
        self.commit([("m.txt", b"m\n")])
        code, out = self.run_helper("push")
        self.assertEqual(code, 1, out)
        self.assertIn("모릅니다", out)
        self.assertEqual(self.rg("rev-parse", "feat/x"), moved)

    def test_continues_from_commits_pushed_by_ssh(self):
        self.commit([("ssh.txt", b"s\n")], msg="Pushed by SSH")
        git("push", "-q", self.bare, "feat/x", cwd=self.local)
        self.lg("fetch", "-q", self.bare, "feat/x:refs/remotes/origin/feat/x")
        by_ssh = self.lg("rev-parse", "HEAD")
        self.commit([("web.txt", b"w\n")], msg="Then by browser")
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("커밋 1개", out)
        self.assert_same_tree()
        self.assertEqual(self.rg("rev-parse", "feat/x^"), by_ssh)

    def test_a_branch_on_a_stale_origin_ref_that_the_remote_lacks(self):
        self.lg("update-ref", "refs/remotes/origin/gone", self.commit([("g.txt", b"g\n")], msg="never pushed"))
        self.commit([("n.txt", b"n\n")])
        code, out = self.run_helper("push")
        self.assertEqual(code, 1, out)
        self.assertIn("원격에", out)
        self.assertFalse(self.rg("rev-parse", "--verify", "-q", "refs/heads/feat/x", check=False))

    def test_merge_request(self):
        code, out = self.run_helper("mr", "--title", "Fix")
        self.assertEqual(code, 1, out)
        self.assertIn("먼저 올려", out)
        self.commit([("n.txt", b"n\n")], msg="Last subject")
        self.assertEqual(self.run_helper("push")[0], 0)
        code, out = self.run_helper("mr", "--target", "main", "--draft", "--body", "본문")
        self.assertEqual(code, 0, out)
        self.assertIn("MR !1", out)
        mr = self.server.state["mrs"][0]
        self.assertEqual((mr["title"], mr["target_branch"], mr["description"], mr["remove_source_branch"]), ("Draft: Last subject", "main", "본문", True))
        code, out = self.run_helper("mr", "--title", "Again")
        self.assertEqual(code, 0, out)
        self.assertIn("이미 있는 MR !1", out)
        self.assertEqual(len(self.server.state["mrs"]), 1)

    def test_status(self):
        self.commit([("n.txt", b"n\n")])
        code, out = self.run_helper("status")
        self.assertEqual(code, 0, out)
        self.assertIn("원격에 아직 없습니다", out)
        self.assertIn("커밋 1개", out)
        self.run_helper("push")
        self.commit([("m.txt", b"m\n")])
        code, out = self.run_helper("status")
        self.assertIn("올릴 커밋 1개", out)

    def test_a_server_that_is_not_this_gitlab_project(self):
        self.commit([("n.txt", b"n\n")])
        cmd = [sys.executable, str(HELPER), "--host", "gitlab.example.com", "--project", "grp/missing", "--push-url", PUSH_URL, "push"]
        r = subprocess.run(cmd, cwd=self.local, capture_output=True, env=self.env)
        self.assertEqual(r.returncode, 1)
        self.assertIn("찾지 못했습니다", r.stderr.decode("utf-8"))

    def test_the_remote_tracking_ref_follows_the_push(self):
        head = self.commit([("n.txt", b"n\n")])
        self.assertEqual(self.run_helper("push")[0], 0)
        self.assertEqual(self.lg("rev-parse", "refs/remotes/origin/feat/x"), head)
        self.assertEqual(self.lg("rev-list", "--count", "origin/feat/x..HEAD"), "0")
        head = self.commit([("m.txt", b"m\n")])
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("커밋 1개", out)
        self.assertEqual(self.lg("rev-parse", "refs/remotes/origin/feat/x"), head)
        self.assert_same_tree()

    def test_plan_then_push_a_reviewed_commit_of_another_branch(self):
        # The Mac app reviews and pushes a branch's commit, whichever branch is checked out.
        main = self.lg("rev-parse", "origin/main")
        first = self.commit([("n.txt", b"n\n")], msg="first")
        second = self.commit([("m.txt", b"m\n")], msg="second")
        self.lg("checkout", "-q", "-b", "other", "origin/main")
        code, out = self.run_helper("plan", "--branch", "feat/x", "--to", "feat/x")
        self.assertEqual(code, 0, out)
        self.assertEqual(json.loads(out), {"remote": None, "base": main, "commits": 2})
        self.lg("update-ref", "refs/remotes/fork/main", main)   # the fork remote, fetched
        code, out = self.run_helper("--remote", "fork", "push", "--branch", "feat/x", "--source", first, "--to", "review/x")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.rg("rev-parse", "review/x^{tree}"), self.lg("rev-parse", f"{first}^{{tree}}"))
        self.assertEqual(Path(f"{self.hook_log}.args").read_text().strip(), f"fork {PUSH_URL}")
        self.assertEqual(Path(f"{self.hook_log}.stdin").read_text(), f"refs/heads/feat/x {first} refs/heads/review/x {main}\n")
        self.assertEqual(self.lg("rev-parse", "refs/remotes/fork/review/x"), first)
        remote = self.rg("rev-parse", "review/x")
        code, out = self.run_helper("plan", "--branch", "feat/x", "--source", second, "--to", "review/x")
        self.assertEqual(json.loads(out), {"remote": remote, "base": first, "commits": 1})
        self.assertEqual(self.lg("symbolic-ref", "--short", "HEAD"), "other")
        code, out = self.run_helper("plan", "--branch", "feat/x", "--to", "main")
        self.assertEqual(code, 1, out)
        self.assertIn("보호 브랜치", out)
        code, out = self.run_helper("plan", "--branch", "nope")
        self.assertEqual(code, 1, out)
        self.assertIn("올릴 커밋 nope 이 없습니다", out)

    def test_a_new_branch_without_new_commits_is_created(self):
        main = self.lg("rev-parse", "origin/main")
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("만들었습니다", out)
        self.assertEqual(self.rg("rev-parse", "feat/x"), main)
        self.assertEqual(self.lg("rev-parse", "refs/remotes/origin/feat/x"), main)
        self.assertEqual(Path(f"{self.hook_log}.stdin").read_text(), f"refs/heads/feat/x {main} refs/heads/feat/x {main}\n")
        code, out = self.run_helper("push")
        self.assertEqual(code, 0, out)
        self.assertIn("올릴 커밋이 없습니다", out)

    def test_route(self):
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(16)
        port = listener.getsockname()[1]
        config = self.dir / "ssh_config"
        config.write_text(f"Host gitlab-carol\n  HostName 127.0.0.1\n  Port {port}\n")
        env = dict(self.env, GITCH_BROWSER_PUSH_SSH_CONFIG=str(config))

        def route(url):
            r = subprocess.run([sys.executable, str(HELPER), "route", url], capture_output=True, env=env)
            return r.returncode, r.stdout.decode() + r.stderr.decode()

        code, out = route(PUSH_URL)
        self.assertEqual(code, 0, out)
        self.assertEqual(json.loads(out), {"host": "127.0.0.1", "port": port, "project": PROJECT, "open": True})
        code, out = route(f"ssh://git@127.0.0.1:{port}/grp/sub/proj.git")
        self.assertEqual(json.loads(out), {"host": "127.0.0.1", "port": port, "project": "grp/sub/proj", "open": True})
        listener.close()
        self.assertFalse(json.loads(route(PUSH_URL)[1])["open"])
        for url in ("https://gitlab.example.com/grp/proj.git", "/srv/repo.git"):
            code, out = route(url)
            self.assertEqual(code, 1, out)
            self.assertIn("SSH 주소가 아닙니다", out)

    def test_probe(self):
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        port = listener.getsockname()[1]
        r = subprocess.run([sys.executable, str(HELPER), "probe", "127.0.0.1", str(port)], capture_output=True)
        self.assertEqual(r.returncode, 0)
        listener.close()
        r = subprocess.run([sys.executable, str(HELPER), "probe", "127.0.0.1", str(port)], capture_output=True)
        self.assertEqual(r.returncode, 1)

    def test_browser_scripts_are_ascii(self):
        # AppleScript files are written as ASCII; text that is not would fail only at run time on a Mac.
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("gitch_browser_push", str(HELPER))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        module = importlib.util.module_from_spec(spec)
        loader.exec_module(module)
        for name in ("JS", "RUN", "OPEN", "READY", "TAB_MARK"):
            getattr(module, name).encode("ascii")


if __name__ == "__main__":
    unittest.main(verbosity=2)
