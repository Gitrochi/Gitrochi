import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileChange, wipWorktree } from "@/entities/git";
import { LineStatRequests } from "@/entities/repo/lib/line-stat-requests";
import { allSettled, readDelay, ReadQueue, type ReadRequest } from "@/entities/repo/lib/read-queue";
import { repositoryChange, type RepositoryPlace } from "@/entities/repo/lib/repository-change";
import { WorktreeChecks } from "@/entities/repo/lib/worktree-checks";

// The same cases as macos/Tools/test-repository-reads.sh, then the store on a real repository

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} })));
vi.mock("@/entities/terminal", () => ({ TerminalSession: class {} }));
import { RepoStore } from "@/entities/repo";

let fixture = "";
/** Every git the store started, with how it ended */
const runs: { args: string[]; cwd: string; stopped: boolean; done: boolean }[] = [];
/** git status answers once this resolves or it is stopped, so no check depends on how fast the computer is */
let statusMayFinish: Promise<void> = Promise.resolve();
vi.mock("@/shared/api/ipc", () => ({
  ipc: {
    exists: async () => false,
    readHead: async () => { throw new Error("no such file"); },
    onWatch: async () => () => undefined,
    watchStart: async () => undefined,
    watchStop: async () => undefined,
    indexCall: async () => ({ error: { code: "off", message: "" } }),
    run: async (exe: string, args: string[], o: { cwd: string; env: Record<string, string>; signal?: AbortSignal }) => {
      const run = { args: args.slice(args.indexOf("core.pager=cat") + 1), cwd: o.cwd, stopped: false, done: false };
      runs.push(run);
      const aborted = new Promise<void>((resolve) => o.signal?.addEventListener("abort", () => { if (!run.done) run.stopped = true; resolve(); }));
      if (run.args[0] === "status") await Promise.race([statusMayFinish, aborted]);
      return new Promise((resolve) => {
        const env = { ...process.env, GIT_CONFIG_GLOBAL: join(fixture, "empty-config"), GIT_CONFIG_NOSYSTEM: "1", ...o.env };
        const child = spawn(exe, args, { cwd: o.cwd, env, signal: o.signal });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });
        const end = (status: number) => { run.done = true; resolve({ status, stdout, stderr }); };
        child.on("error", () => end(-1));
        child.on("close", (status) => end(status ?? -1));
      });
    },
  },
}));
const { git } = await import("@/shared/platform/git");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const gate = () => {
  let open!: () => void;
  return { opened: new Promise<void>((resolve) => { open = resolve; }), open };
};
const change = (path: string, kind: FileChange["kind"] = "modified", oldPath: string | null = null): FileChange => ({ path, oldPath, kind, staged: false });

describe("one read at a time", () => {
  const recorder = () => {
    const log = { started: [] as ReadRequest[], completed: [] as string[], active: 0, mostActive: 0, idle: 0 };
    // a read goes on until it may finish or is stopped
    const finish = gate();
    const queue = new ReadQueue(async (request, signal) => {
      log.started.push(request);
      log.mostActive = Math.max(log.mostActive, ++log.active);
      await Promise.race([finish.opened, new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))]);
      log.active--;
      if (!signal.aborted) log.completed.push(request.kind);
    }, () => { log.idle++; });
    const reading = (count: number) => vi.waitFor(() => expect(log.started).toHaveLength(count), { interval: 1, timeout: 5000 });
    return { log, queue, reading, finish: finish.open };
  };

  it("stops an outdated read and never runs two", async () => {
    const { log, queue, reading, finish } = recorder();
    const callers: Promise<void>[] = [];
    for (let i = 1; i <= 6; i++) {
      callers.push(queue.run("full", true));
      await reading(i);
    }
    finish();
    await Promise.all(callers);
    expect(log.mostActive).toBe(1);
    expect(log.completed).toEqual(["full"]);
    expect(queue.isReading).toBe(false);
    expect(log.idle).toBe(1);
  });

  it("takes over what the stopped read was asked for", async () => {
    const { log, queue, reading, finish } = recorder();
    const full = queue.run("full", false);
    await reading(1);
    const status = queue.run("status", true);
    await reading(2);
    finish();
    await Promise.all([full, status]);
    expect(log.started.at(-1)).toEqual({ kind: "full", quiet: false });
    expect(log.completed).toEqual(["full"]);
  });

  it("stops when the repository closes", async () => {
    const { log, queue, reading } = recorder();
    const closing = queue.run("full", true);
    await reading(1);
    queue.cancel();
    await closing;
    expect(log.completed).toEqual([]);
    expect(queue.isReading).toBe(false);
  });

  it("rests after a slow read", () => {
    expect(readDelay(0, null)).toBe(500);
    expect(readDelay(100, 0)).toBe(500);
    expect(readDelay(2000, 1000)).toBe(5000);
    expect(readDelay(60_000, 0)).toBe(10_000);
  });

  it("waits for the other commands when one fails", async () => {
    let finished = false;
    const slow = sleep(30).then(() => { finished = true; });
    await expect(allSettled([Promise.reject(new Error("stopped")), slow])).rejects.toThrow("stopped");
    expect(finished).toBe(true);
  });
});

describe("line counts", () => {
  it("cover the rows on screen once after each status read", () => {
    const rows = new LineStatRequests();
    rows.show([change("a.ts", "renamed", "old.ts"), change("b.ts"), change("new.ts", "untracked")]);
    expect(rows.take().map((c) => c.path)).toEqual(["a.ts", "b.ts"]);
    expect(rows.take()).toEqual([]);
    rows.invalidate();
    expect(rows.take()).toHaveLength(2);
  });

  it("fit a command line", () => {
    const rows = new LineStatRequests();
    rows.show(Array.from({ length: 250 }, (_, i) => change(`file-${i}`)));
    expect([rows.take().length, rows.take().length, rows.take().length, rows.take().length]).toEqual([100, 100, 50, 0]);
    const long = new LineStatRequests();
    long.show(Array.from({ length: 100 }, (_, i) => change("x".repeat(250) + i)));
    expect(long.take().length).toBeLessThan(50);
  });
});

describe("other worktrees", () => {
  it("are read when they changed, slow ones less often, and all once a minute", () => {
    const checks = new WorktreeChecks();
    expect(checks.due(["/a", "/b"], 0)).toEqual(["/a", "/b"]);
    for (const path of ["/a", "/b"]) { checks.started(path); checks.finished(path, path === "/a" ? 0.1 : 3, 1); }
    expect(checks.due(["/a", "/b"], 6)).toEqual([]);
    checks.changed(["/a", "/b"]);
    expect(checks.due(["/a", "/b"], 6)).toEqual(["/a"]);
    expect(checks.due(["/a", "/b"], 31)).toEqual(["/a", "/b"]);
    checks.started("/a"); checks.changed(["/a"]); checks.finished("/a", 0.1, 32);
    expect(checks.due(["/a"], 40)).toEqual(["/a"]);
    checks.started("/a"); checks.finished("/a", 0.1, 41);
    expect(checks.due(["/a"], 100)).toEqual([]);
    expect(checks.due(["/a"], 101)).toEqual(["/a"]);
  });
});

describe("what a changed file means", () => {
  const task = "C:/r/.claude/worktrees/Task";
  const place: RepositoryPlace = { root: "C:/r", gitDir: "C:/r/.git", commonDir: "C:/r/.git", others: [
    { path: task, branch: "agent/Task", isMain: false }, { path: "C:/w/other", branch: "other", isMain: false },
  ] };
  const linked: RepositoryPlace = { root: task, gitDir: "C:/r/.git/worktrees/Task", commonDir: "C:/r/.git", others: [{ path: "C:/r", branch: "main", isMain: true }] };

  it.each([
    ["a saved file", place, ["C:\\r\\src\\a.ts", "C:\\r\\.git\\objects\\ab\\cd"], "status", []],
    ["a file of a worktree inside the repository", place, ["C:\\r\\.claude\\worktrees\\Task\\a.ts"], null, [task]],
    ["a file of a worktree elsewhere", place, ["C:\\w\\other\\src\\a.ts"], null, ["C:/w/other"]],
    ["staging in another worktree", place, ["C:\\r\\.git\\worktrees\\Task", "C:\\r\\.git\\worktrees\\Task\\index"], null, [task]],
    ["staging in a worktree git named differently", place, ["C:\\r\\.git\\worktrees\\Task1\\index"], null, [task, "C:/w/other"]],
    ["switching another worktree's branch", place, ["C:\\r\\.git\\worktrees\\Task\\HEAD"], "full", [task]],
    ["a commit in another worktree", place, ["C:\\r\\.git\\refs\\heads\\agent\\Task"], "full", [task]],
    ["a fetch", place, ["C:\\r\\.git\\refs\\remotes\\origin\\main"], "full", [task, "C:/w/other"]],
    ["staging", place, ["C:\\r\\.git\\index"], "status", []],
    ["git's own files", place, ["C:\\r\\.git", "C:\\r\\.git\\index.lock", "C:\\r\\.git\\gitrochi\\index.sqlite", "C:\\r\\.git\\logs\\HEAD"], null, []],
    ["more files than the watcher lists", place, ["*"], "full", [task, "C:/w/other"]],
    ["a file of a worktree inside another one", linked, ["C:\\r\\.claude\\worktrees\\Task\\a.ts"], "status", []],
    ["staging in a linked worktree", linked, ["C:\\r\\.git\\worktrees\\Task\\index"], "status", []],
    ["staging in the main worktree", linked, ["C:\\r\\.git\\index", "C:\\r\\b.ts"], null, ["C:/r"]],
  ] as [string, RepositoryPlace, string[], string | null, string[]][])("%s", (_, where, paths, read, worktrees) => {
    const c = repositoryChange(paths, where);
    expect(c.read).toBe(read);
    expect([...c.worktrees].sort()).toEqual([...worktrees].sort());
  });
});

describe("the store on a repository with many changes", { timeout: 30_000 }, () => {
  let repo = "";
  let other = "";
  let store: RepoStore;
  type Internals = { fileSystemChanged(paths: string[]): void };

  beforeEach(async () => {
    fixture = realpathSync(mkdtempSync(join(tmpdir(), "gitrochi-reads-")));
    writeFileSync(join(fixture, "empty-config"), "");
    repo = join(fixture, "repo");
    other = join(fixture, "other");
    await git(["init", "-q", "-b", "main", "repo"], fixture);
    await git(["config", "user.name", "Fixture"], repo);
    await git(["config", "user.email", "fixture@example.com"], repo);
    mkdirSync(join(repo, "src"));
    for (let i = 0; i < 300; i++) writeFileSync(join(repo, "src", `file-${i}.txt`), "one\n");
    await git(["add", "-A"], repo);
    await git(["commit", "-qm", "base"], repo);
    await git(["worktree", "add", "-q", "-b", "other", other], repo);
    for (let i = 0; i < 300; i++) writeFileSync(join(repo, "src", `file-${i}.txt`), "one\ntwo\n");
    store = new RepoStore();
    store.isActive = true;
    store.path = repo;
    (store as unknown as { gitDir: string }).gitDir = join(repo, ".git");
    statusMayFinish = Promise.resolve();
    runs.length = 0;
  }, 60_000);
  afterEach(async () => {
    store.path = null;
    await sleep(150);
    rmSync(fixture, { recursive: true, force: true });
  });
  const of = (command: string) => runs.filter((r) => r.args[0] === command);
  const statusReads = (count: number) => vi.waitFor(() => expect(of("status")).toHaveLength(count), { timeout: 10_000 });

  it("replaces an outdated read, whose git is stopped", async () => {
    const status = gate();
    statusMayFinish = status.opened;
    const first = store.reload();
    await statusReads(1);
    const second = store.reload();
    await statusReads(2);
    status.open();
    await Promise.all([first, second]);
    expect(store.status.unstaged).toHaveLength(300);
    expect(of("status").map((r) => r.stopped)).toEqual([true, false]);
    expect(store.errorMessage).toBeNull();
  });

  it("lets a read finish when files keep changing, then reads once more", async () => {
    const status = gate();
    statusMayFinish = status.opened;
    const reading = store.reload(true);
    await statusReads(1);
    for (let i = 0; i < 6; i++) {
      await sleep(100);
      (store as unknown as Internals).fileSystemChanged([join(repo, "src/file-1.txt")]);
    }
    expect(of("status").map((r) => r.stopped)).toEqual([false]);
    status.open();
    await reading;
    expect(of("status")[0].stopped).toBe(false);
    await statusReads(2);
  });

  it("counts lines only for the rows on screen", async () => {
    await store.reload();
    await sleep(200);
    expect(of("diff")).toHaveLength(0);
    store.showChangeRows("unstaged", store.status.unstaged.slice(0, 20));
    await vi.waitFor(() => expect(Object.keys(store.unstagedStats)).toHaveLength(20), { timeout: 10_000 });
    expect(store.unstagedStats[store.status.unstaged[0].path]).toEqual({ added: 1, deleted: 0 });
    expect(of("diff").map((r) => r.args.slice(r.args.indexOf("--") + 1).length)).toEqual([20]);
    // another status read counts them again, and nothing else
    await store.reloadStatus();
    await vi.waitFor(() => expect(of("diff")).toHaveLength(2), { timeout: 10_000 });
    expect(of("diff")[1].args.slice(of("diff")[1].args.indexOf("--") + 1)).toHaveLength(20);
  });

  it("reads another worktree again only after it changed", async () => {
    await store.reload();
    const there = store.worktrees.find((w) => !w.isMain)!.path;
    const reads = () => of("status").filter((r) => r.cwd === there).length;
    await store.refreshWorktreeStats();
    await store.refreshWorktreeStats();
    expect(reads()).toBe(1);
    expect(store.worktreeStats[there]).toMatchObject({ added: 0, modified: 0 });
    writeFileSync(join(other, "new.txt"), "new\n");
    (store as unknown as Internals).fileSystemChanged([join(repo, ".git/worktrees/other/index")]);
    await vi.waitFor(async () => {
      await store.refreshWorktreeStats();
      expect(store.worktreeStats[there]).toMatchObject({ added: 1 });
    }, { timeout: 10_000 });
    expect(reads()).toBe(2);
  });

  it("draws another worktree's row even while the worktrees are asked for again and again", async () => {
    await store.reload();
    await store.refreshWorktreeStats();
    writeFileSync(join(other, "new.txt"), "new\n");
    (store as unknown as Internals).fileSystemChanged([join(repo, ".git/worktrees/other/index")]);
    const rows = () => store.entries.filter((e) => wipWorktree(e.commit) != null).length;
    for (let i = 0; i < 150 && !rows(); i++) {
      void store.refreshWorktreeStats();
      await sleep(100);
    }
    expect(rows()).toBe(1);
  });
});
