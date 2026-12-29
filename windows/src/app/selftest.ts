import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { agents } from "@/entities/agent";
import { ai } from "@/entities/ai";
import { canPlay, CIAPI } from "@/entities/ci";
import { flowEngine, flowStoreFor } from "@/entities/flow";
import { type DropRequest, emptyStatus, isWIP, markdownRefs, statusFiles, statusIsEmpty, wipWorktree } from "@/entities/git";
import { gitch, graphRulesFile, type GitchAccountSetup as AccountSetup, type GitchBrowserLogin as BrowserLogin } from "@/entities/gitch";
import { accounts, ReviewAPI, reviewFileChange } from "@/entities/hosting";
import { branchPayload } from "@/entities/repo";
import { panes } from "@/entities/terminal";
import { workspace } from "@/entities/workspace";
import { structureGraphMenus } from "@/features/git-menus";
import { ipc } from "@/shared/api";
import { dirname, env, isWindows, joinPath, samePath, settings, toWslPath } from "@/shared/config";
import { t } from "@/shared/i18n";
import { gitRaw, listDistros, tools } from "@/shared/platform";
import { Markdown, theme } from "@/shared/ui";
import { GitchAccountSetup } from "@/widgets/settings";
import { GitchBrowserLogin } from "@/features/account-connection";
import { applyAppLaunch } from "./lib/app-launch";
import { reviewWorkflowsSelfTest } from "./lib/review-workflows-selftest";
import { historyToolsSelfTest } from "./lib/history-tools-selftest";
import { collaborationSelfTest } from "./lib/collaboration-selftest";
import { localWorkflowsSelfTest } from "./lib/local-workflows-selftest";
import { flowWorkspaceSelfTest } from "./lib/flow-workspace-selftest";
import { repositoryAssistantSelfTest } from "./lib/repository-assistant-selftest";
import { assistantContextSelfTest } from "./lib/assistant-context-selftest";
import { structureGraphSelfTest } from "./lib/structure-graph-selftest";
import { projectDependenciesSelfTest } from "./lib/project-dependencies-selftest";
import { workValidationSelfTest } from "./lib/work-validation-selftest";
import { environmentPathsSelfTest } from "./lib/environment-paths-selftest";
import { navigationSelfTest } from "./lib/navigation-selftest";
import { compactNavigationSelfTest } from "./lib/compact-navigation-selftest";
import { inspectorLayoutSelfTest } from "./lib/inspector-layout-selftest";
import { workingChangesSelfTest } from "./lib/working-changes-selftest";
import { diffHeaderSelfTest } from "./lib/diff-header-selftest";
import { inspectorVisibilitySelfTest } from "./lib/inspector-visibility-selftest";
import { terminalPanelSelfTest } from "./lib/terminal-panel-selftest";
import { changesPerformanceSelfTest } from "./lib/changes-performance-selftest";
import { localWorkbenchSelfTest } from "./lib/local-workbench-selftest";
import { localPlannerSelfTest } from "./lib/local-planner-selftest";
import { projectItemCompletenessSelfTest, projectPlanningSelfTest } from "./lib/project-planning-selftest";
import { projectScheduleSelfTest } from "./lib/project-schedule-selftest";
import { issueWorkflowSelfTest } from "./lib/issue-workflow-selftest";
import { releaseOverviewSelfTest } from "./lib/release-overview-selftest";
import { hostingHubSelfTest } from "./lib/hosting-hub-selftest";
import { summaryCardSelfTest } from "./lib/summary-card-selftest";
import { workspacePanelsSelfTest } from "./lib/workspace-panels-selftest";
import { scheduledRunsSelfTest } from "./lib/scheduled-runs-selftest";
import { toolbarSelfTest } from "./lib/toolbar-selftest";
import { browserLoginGuidanceSelfTest, browserProjectAccessSelfTest } from "./lib/browser-login-selftest";
import { accountQuickControlsSelfTest, accountQuickControlsWithoutRepositorySelfTest } from "./lib/account-quick-controls-selftest";
import { accountsSettingsSelfTest } from "./lib/accounts-settings-selftest";
import { prConversationSelfTest } from "./lib/pr-conversation-selftest";
import { externalAgentsSelfTest } from "./lib/external-agents-selftest";
import { agentsSidebarSelfTest } from "./lib/agents-sidebar-selftest";
import { graphLanesSelfTest } from "./lib/graph-lanes-selftest";
import { graphColumnsSelfTest } from "./lib/graph-columns-selftest";
import { graphLookSelfTest } from "./lib/graph-look-selftest";
import { selfTestProgress, selfTestRecorder } from "./lib/selftest-report";
import { sharedStackSelfTest } from "./lib/shared-stack-selftest";
import { noticeBlockSelfTest } from "./lib/notice-block-selftest";
import { failedCheckSelfTest } from "./lib/failed-check-selftest";
import { sharedSheetSelfTest } from "./lib/shared-sheet-selftest";
import { hostingAvatarsSelfTest } from "./lib/hosting-avatars-selftest";
import { sidebarTreeSelfTest } from "./lib/sidebar-tree-selftest";
import { settingsNavigationSelfTest } from "./lib/settings-navigation-selftest";
import { backgroundSettingsSelfTest } from "./lib/background-settings-selftest";
import { searchEngineSettingsSelfTest } from "./lib/search-engine-settings-selftest";
import { codeTextSelfTest } from "./lib/code-text-selftest";

/**
 * 자동 점검(CI 의 Windows 서버에서): GITROCHI_SELFTEST=<테스트 저장소> 로 켜면
 * 실제 화면·백엔드로 주요 기능을 차례로 해 보고 결과를 <저장소 옆>/selftest-result.json 에 남긴다.
 */
interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(f: () => boolean | Promise<boolean>, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await f()) return true;
    await sleep(150);
  }
  return false;
}

/** 실제 React 효과와 버튼으로 취소 경계를 확인한다. 모든 인증·브라우저 호출은 가짜다. */
async function browserLoginLifecycle(boundary: "start" | "status" | "browser"): Promise<[boolean, string]> {
  const defer = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const pending: BrowserLogin = { schemaVersion: 1, session: "github-selftest01", state: "pending", deviceCode: null, verificationURL: "https://github.com/login/device", login: null, email: null, message: "Self-test only" };
  const complete: BrowserLogin = { ...pending, state: "complete", login: "selftest-user", email: "selftest@example.invalid" };
  const start = defer<BrowserLogin>(), status = defer<BrowserLogin>(), browser = defer<void>();
  const original = { start: gitch.startBrowserLogin, status: gitch.browserLoginStatus, cancel: gitch.cancelBrowserLogin, connect: accounts.importGitHubCLI, open: ipc.openUrl };
  const calls = { start: 0, status: 0, cancel: [] as string[], connect: 0, notify: 0, open: 0 };
  const host = document.createElement("div");
  host.hidden = true;
  host.dataset.selftest = "browser-login-lifecycle";
  document.body.append(host);
  const root = createRoot(host);
  let mounted = true;
  const unmount = () => { if (mounted) { root.unmount(); mounted = false; } };
  const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === t(label));
  try {
    gitch.startBrowserLogin = async () => { calls.start++; return boundary === "start" ? start.promise : pending; };
    gitch.browserLoginStatus = async () => {
      calls.status++;
      if (boundary === "status") return status.promise;
      // 버그로 추가 poll이 생겨도 가짜 완료로 끝내어 실제 인증 호출이 남지 않게 한다.
      return calls.status === 1 ? { ...pending, deviceCode: "TEST-1234" } : complete;
    };
    gitch.cancelBrowserLogin = async (session) => { calls.cancel.push(session); return { ...pending, state: "cancelled" }; };
    accounts.importGitHubCLI = async () => { calls.connect++; return { id: "selftest-only", provider: "github", server: "https://github.com", username: "selftest-user", name: null, avatarURL: null }; };
    ipc.openUrl = async () => { calls.open++; if (boundary === "browser") await browser.promise; };
    root.render(createElement(GitchBrowserLogin, { onConnected: () => { calls.notify++; } }));
    if (!await until(() => !!button("Sign in to GitHub in browser"), 2000)) return [false, "Hidden login component did not mount"];
    button("Sign in to GitHub in browser")!.click();
    if (boundary === "start") {
      if (!await until(() => calls.start === 1, 1000)) return [false, "Start button did not call the fake API"];
      unmount();
      start.resolve(pending);
      await until(() => calls.cancel.length > 0, 1000);
    } else {
      if (!await until(() => calls.status === 1 && !!button("Cancel sign-in"), 2000)) return [false, "Pending login did not poll"];
      if (boundary === "status") {
        button("Cancel sign-in")!.click();
        status.resolve(complete);
        await sleep(50);
        unmount();
      } else {
        if (!await until(() => calls.open === 1, 1000)) return [false, "The fake browser did not open"];
        unmount();
        browser.resolve();
        // 다음 poll(1500ms)보다 길게 기다려 정리되지 않은 타이머도 검출한다.
        await sleep(1700);
      }
    }
    const expectedPolls = boundary === "start" ? 0 : 1;
    return [calls.start === 1 && calls.status === expectedPolls && calls.cancel.length === 1 && calls.cancel[0] === pending.session && calls.connect === 0 && calls.notify === 0 && calls.open === (boundary === "browser" ? 1 : 0), JSON.stringify({ boundary, ...calls })];
  } finally {
    unmount();
    start.resolve(pending); status.resolve({ ...pending, state: "cancelled" }); browser.resolve();
    await sleep(25);
    gitch.startBrowserLogin = original.start; gitch.browserLoginStatus = original.status; gitch.cancelBrowserLogin = original.cancel;
    accounts.importGitHubCLI = original.connect; ipc.openUrl = original.open;
    host.remove();
  }
}

async function browserLoginResumesExistingIdentity(): Promise<[boolean, string]> {
  const original = { start: gitch.startBrowserLogin, status: gitch.browserLoginStatus, cancel: gitch.cancelBrowserLogin, connect: accounts.importGitHubCLI, inspect: gitch.inspectAccount, add: gitch.addAccount, open: ipc.openUrl };
  const pending: BrowserLogin = { schemaVersion: 1, session: "github-selftest02", state: "pending", deviceCode: null, verificationURL: "https://github.com/login/device", login: null, email: null, message: "Self-test only" };
  const inspected: AccountSetup = { schemaVersion: 1, created: false, account: { id: "OctoCat", email: "existing@example.invalid", host: "github.com", port: 22, folder: null, via: null }, ssh: { alias: "github-OctoCat", keyExists: false, publicKey: null, registrationURL: "https://github.com/settings/ssh/new", authenticated: null, keyProtection: "missing", message: "Self-test only" } };
  const calls = { inspect: [] as string[], connect: [] as (string | undefined)[], add: 0, saved: 0, open: 0 };
  const host = document.createElement("div");
  host.hidden = true;
  document.body.append(host);
  const root = createRoot(host);
  const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === t(label));
  try {
    gitch.startBrowserLogin = async () => pending;
    gitch.browserLoginStatus = async () => ({ ...pending, state: "complete", login: "OCTOCAT", email: "browser@example.invalid" });
    gitch.cancelBrowserLogin = async () => ({ ...pending, state: "cancelled" });
    accounts.importGitHubCLI = async (login) => { calls.connect.push(login); return { id: "selftest-only", provider: "github", server: "https://github.com", username: "OCTOCAT", name: null, avatarURL: null }; };
    gitch.inspectAccount = async (id) => { calls.inspect.push(id); return inspected; };
    gitch.addAccount = async () => { calls.add++; return inspected; };
    ipc.openUrl = async () => { calls.open++; };
    const identities = [
      { id: "OCTOCAT", email: "other@example.invalid", hosts: "notgithub.com", rules: null, sshKey: false },
      { id: "OctoCat", email: "existing@example.invalid", hosts: "GitHub.COM(로그인 OctoCat), gitlab.example.com", rules: null, sshKey: false },
    ];
    root.render(createElement(GitchAccountSetup, { account: null, accounts: identities, onSaved: () => { calls.saved++; }, onClose: () => {} }));
    if (!await until(() => !!button("Sign in to GitHub in browser"), 2000)) return [false, "Hidden account setup did not mount"];
    button("Sign in to GitHub in browser")!.click();
    const resumed = await until(() => calls.inspect.length === 1 && host.textContent?.includes("existing@example.invalid") === true && !button("Save account and continue"), 3000);
    return [resumed && calls.inspect[0] === "OctoCat" && calls.connect.length === 1 && calls.connect[0] === "OCTOCAT" && calls.add === 0 && calls.saved === 0 && calls.open === 0, JSON.stringify({ resumed, ...calls })];
  } finally {
    root.unmount();
    await sleep(25);
    gitch.startBrowserLogin = original.start; gitch.browserLoginStatus = original.status; gitch.cancelBrowserLogin = original.cancel;
    accounts.importGitHubCLI = original.connect; gitch.inspectAccount = original.inspect; gitch.addAccount = original.add; ipc.openUrl = original.open;
    host.remove();
  }
}

export async function runSelfTest(): Promise<boolean> {
  const repo = env.selftest;
  if (!repo) return false;
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: unknown) => {
    checks.push({ name, ok, detail: detail === undefined ? undefined : String(detail).slice(0, 500) });
  };
  const step = async (name: string, f: () => Promise<boolean | [boolean, unknown]>) => {
    await selfTestProgress(name, checks);
    try {
      const r = await f();
      if (Array.isArray(r)) check(name, r[0], r[1]);
      else check(name, r);
    } catch (e) {
      check(name, false, e instanceof Error ? e.stack ?? e.message : e);
    }
    // A settings save this step left pending would otherwise fire inside the next step's fakes
    await settings.flush();
    await selfTestProgress(`${name}: finished`, checks);
  };

  workspace.restoring = false;
  const s = workspace.newTab();
  await step("저장소 열기", async () => {
    await s.openInPlace(repo);
    s.navigate("repository");
    return [!!s.path && s.entries.length > 0, `path=${s.path} commits=${s.entries.length} error=${s.errorMessage}`];
  });
  await step("화면에 커밋 행 표시", async () => [await until(() => document.querySelectorAll(".commit-row").length > 0, 5000), document.querySelectorAll(".commit-row").length]);
  await step("브랜치·태그 읽기", async () => [s.localBranches.length >= 2 && s.tags.length >= 1, `branches=${s.localBranches.map((b) => b.name)} tags=${s.tags.map((t) => t.name)}`]);
  await step("그래프 레인(머지)", async () => [s.maxLanes >= 2 && s.entries.some((e) => e.commit.parents.length > 1), `lanes=${s.maxLanes}`]);

  await step("앱에서 Git 계정 추가 폼과 SSH 포트 도움말", async () => {
    window.dispatchEvent(new CustomEvent("gitrochi-open-settings", { detail: "cli" }));
    const find = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent?.trim() === label);
    if (!await until(() => !!find("계정 추가"), 15000)) return [false, "CLI settings did not load"];
    find("계정 추가")!.click();
    const ready = await until(() => !!document.querySelector('[aria-label="Git 계정 설정"]'), 5000);
    const question = document.querySelector<HTMLButtonElement>('[aria-label="SSH 포트가 뭔가요?"]');
    const fields = document.querySelectorAll('[aria-label="Git 계정 설정"] input');
    return [ready && fields.length >= 4 && !!question?.title.includes("22") && !!find("브라우저로 GitHub 로그인"), `fields=${fields.length} tooltip=${question?.title}`];
  });
  await step("설정 > CLI 의 gitch 명령 안내와 읽기 전용 진단", async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(150);
    window.dispatchEvent(new CustomEvent("gitrochi-open-settings", { detail: "cli" }));
    const find = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent?.trim() === t(label));
    const workflowReady = await until(() => !!document.querySelector(".modal [data-cli-workflow-guide] summary"), 15000);
    const workflows = document.querySelector<HTMLDetailsElement>(".modal [data-cli-workflow-guide]");
    workflows?.querySelector<HTMLElement>("summary")?.click();
    const workflowCommands = workflows?.querySelectorAll("code");
    const workflowGuide = workflowReady && !!workflows?.open && workflowCommands?.length === 11
      && workflows.textContent?.includes("gitch workspace create product")
      && workflows.textContent?.includes("gitch work commit --work feature-name")
      && workflows.textContent?.includes("gitch issue show 123 --json")
      && workflows.querySelectorAll(`button[aria-label="${t("Copy command")}"]`).length === 11;
    workflows?.querySelector<HTMLElement>("summary")?.click();
    const tab = await until(() => !!find("Getting started and commands"), 15000);
    find("Getting started and commands")?.click();
    const guide = await until(() => !!find("All commands and options"), 5000);
    find("All commands and options")?.click();
    const help = await until(() => Array.from(document.querySelectorAll(".modal pre")).some((p) => p.textContent?.includes("gitch preflight")), 10000);
    find("Check setup")?.click();
    const doctor = await until(() => Array.from(document.querySelectorAll(".modal strong")).some((e) => e.textContent === t("Setup diagnosis")), 15000);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(150);
    return [!!workflowGuide && tab && guide && help && doctor, `workflows=${workflowGuide} tab=${tab} guide=${guide} help=${help} diagnosis=${doctor}`];
  });
  await step("브라우저 로그인 시작 응답 전 화면 이탈 → 늦은 세션 취소", () => browserLoginLifecycle("start"));
  await step("브라우저 로그인 취소 → 늦은 완료 응답 연결 차단", () => browserLoginLifecycle("status"));
  await step("브라우저 열기 중 화면 이탈 → 후속 poll과 연결 중단", () => browserLoginLifecycle("browser"));
  await step("GitHub 로그인 대소문자 차이 → 같은 서버의 기존 계정 설정 재개", browserLoginResumesExistingIdentity);
  await step("로그인 코드 준비·클립보드 코드 표시·조회 오류 중단과 재시작", browserLoginGuidanceSelfTest);
  await step("프로젝트 추가 권한은 사용자 클릭·선택 계정만 연결하고 취소·다른 계정 차단", browserProjectAccessSelfTest);
  await step("Account button: the 24px photo, the badge for this repository's account only, the popover's reason, Change… and the three state icons", accountQuickControlsSelfTest);
  await step("Account popover without a repository or an account: the accounts, Inbox, Manage accounts… and the Add account sheet", accountQuickControlsWithoutRepositorySelfTest);
  await step("Settings › Accounts: hosting accounts and Git identities, the Add account sheet, Remove account… last and confirmed", accountsSettingsSelfTest);
  await step("Push 검토·PR 줄 리뷰·변경 AI 질문의 실제 React 화면", reviewWorkflowsSelfTest);
  await step("Pull requests page: list controls and the Hide list choice kept across tabs, one-line composer, Split reason, timeline, keyboard tabs and retained drafts", prConversationSelfTest);
  await step("Profile avatars recover after a failed image is replaced and obey the photo setting", hostingAvatarsSelfTest);
  await step("Sidebar branch tree indentation, aligned rows and disclosure controls", sidebarTreeSelfTest);
  await step("Settings category icons, selection and narrow navigation", settingsNavigationSelfTest);
  await step("Settings › Update: open at login and keep running in the tray, on by default, changed, failed and restored", backgroundSettingsSelfTest);
  await step("Settings › Tools: browser search engine picker, Google by default, changed and saved", searchEngineSettingsSelfTest);
  await step("Syntax colours in diffs, blame and file history (CodeText)", codeTextSelfTest);
  await step("다른 앱에서 도는 에이전트 목록과 그 앱 앞으로 가져오기(가짜 프로세스 목록)", externalAgentsSelfTest);
  await step("Agents sidebar: Needs you, worktree state icons and ahead/behind, one session row with the tab marks, Running, nothing clipped at 240px", agentsSidebarSelfTest);
  await step("레인이 많은 그래프: 머리줄 스크롤 막대·옆 스크롤·선택한 노드 보이기", graphLanesSelfTest);
  await step("Graph columns: author, time and SHA off by default and turned on from the column menu, lined up with the header, every column resized by its edge, and reset", graphColumnsSelfTest);
  await step("Graph look: 32px rows with a 24 band, a 34 header, 18px chips with the behind count, a neutral uncommitted row, the local pill on unpushed commits, the lane and people palettes with an accent HEAD ring, and the shared empty state", graphLookSelfTest);
  await step("커밋 비교·일괄 작업·줄 이력의 실제 React 화면", historyToolsSelfTest);
  await step("PR 병합·이슈함의 실제 React 화면", collaborationSelfTest);
  await step("복구·LFS·Submodule·Bisect·충돌 편집의 실제 React 화면", localWorkflowsSelfTest);
  await step("저장소 AI·MCP·통합 작업함의 실제 React 화면", repositoryAssistantSelfTest);
  await step("Selection context, reusable prompts and validated assistant graph actions", assistantContextSelfTest);
  await step("Embedded structure graph, provenance and stale repository boundaries", structureGraphSelfTest);
  await step("Local predecessor editing, dependency graph and explicit critical path", projectDependenciesSelfTest);
  await step("Bound verification, configured team hub reads and agent handoffs", workValidationSelfTest);
  await step("Native Unicode paths, nested paths and disconnected hub failure", environmentPathsSelfTest);

  await step("왼쪽 페이지 목록·빈 저장소·GitLab 이름·아이콘 레일", navigationSelfTest);
  await step("저장소 화면에서 접히는 페이지 목록과 세 열 배치·전체 너비 페이지", compactNavigationSelfTest);
  await step("Commit inspector as the board draws it: header with copy and the commit menu, one author line, trailer rows, action buttons and long names in a narrow panel", inspectorLayoutSelfTest);
  await step("Working changes: header, Unstaged and Staged groups, the shared file row, the commit composer, conflict banner and clean state", workingChangesSelfTest);
  await step("Diff header and list/tree toggle: one 44 px row that folds in order down to 420 px, the 28 px segmented control and its icon form", diffHeaderSelfTest);
  await step("Close and reopen the right panel with retained width and view state", inspectorVisibilitySelfTest);
  await step("Terminal panel docked under the centre column: status marks by shape, narrow folding and terminals kept through layout changes", terminalPanelSelfTest);
  await step("변경 1000개의 빠른 진입·마지막 파일 선택·트리 접기", changesPerformanceSelfTest);
  await step("Shared pane heights remain stable after content grows and shrinks", sharedStackSelfTest);
  await step("Failure and notice blocks keep their one form, and a disabled button says why", noticeBlockSelfTest);
  await step("The failed-check block, its log and the group heads keep their one form", failedCheckSelfTest);
  await step("Sheets share one layout, hang from the toolbar and leave the window undimmed", sharedSheetSelfTest);
  await step("비교·리베이스·Code 전체 화면", localWorkbenchSelfTest);
  await step("릴리스·프로젝트·조직 작업 화면", hostingHubSelfTest);
  await step("Repository release overview", releaseOverviewSelfTest);
  await step("Issue development workflow", issueWorkflowSelfTest);
  await step("Project scheduling overview, calendar, and confirmed rescheduling", projectScheduleSelfTest);
  await step("Organization projects without a repository, Home scheduling, and exact task handoff", projectPlanningSelfTest);
  await step("Complete organization project tasks, refresh, and expandable Home agenda", projectItemCompletenessSelfTest);
  await step("Local planning persistence and project creation choices", localPlannerSelfTest);
  await step("홈·계정·이슈·CI 작업 화면", workspacePanelsSelfTest);
  await step("Summary cards keep their place and height from the first frame, loading or empty", summaryCardSelfTest);
  await step("Actions: Run later in the run sheet, the Scheduled group, and missed and failed runs", scheduledRunsSelfTest);
  await step("Toolbar by page: repository, other pages and no repository; the More menu", toolbarSelfTest);

  const file = joinPath(repo, "selftest-새파일.txt");
  await step("파일 감시 → 새 파일 표시", async () => {
    await ipc.writeText(file, "안녕하세요 Gitrochi\nline 2\n");
    return [await until(() => s.status.unstaged.some((c) => c.path.startsWith("selftest-")), 10000), JSON.stringify(s.status.unstaged.map((c) => c.path))];
  });
  await step("새 파일 diff", async () => {
    const c = s.status.unstaged.find((x) => x.path.startsWith("selftest-"));
    if (!c) return [false, "파일 없음"];
    s.openDiff({ kind: "working", change: c });
    const ok = await until(() => !!s.diff && s.diff.lines.some((l) => l.text.includes("안녕하세요")), 5000);
    s.closeDiff();
    return [ok, s.diff?.error];
  });
  // 이미 바뀐 파일이 있는 상태에서 다른 파일을 저장하면 상태만 다시 읽고 그래프는 그대로 둔다
  await step("파일 저장 → 상태만 새로 고침", async () => {
    const graph = s.entries;
    // lines are counted for the rows on screen, so the working changes have to show
    s.select({ kind: "wip" });
    await ipc.writeText(joinPath(repo, "README.md"), "# demo\n상태만 새로 고침\n");
    const ok = await until(() => !!s.unstagedStats["README.md"], 10000);
    return [ok && s.entries === graph, `stats=${JSON.stringify(s.unstagedStats["README.md"])} sameGraph=${s.entries === graph}`];
  });
  await step("스테이지", async () => {
    await s.stageAll();
    return [s.status.staged.length > 0 && !s.status.unstaged.length, `staged=${s.status.staged.length}`];
  });
  await step("커밋(한글 메시지)", async () => {
    const before = s.entries.filter((e) => !isWIP(e.commit)).length;
    s.setSummary("자동 점검 커밋");
    s.setMessage("본문 줄");
    await s.commit();
    const top = s.entries.find((e) => !isWIP(e.commit))?.commit;
    return [top?.subject === "자동 점검 커밋" && s.entries.length > before - 1 && statusIsEmpty(s.status), `top=${top?.subject} error=${s.errorMessage}`];
  });
  await step("커밋 상세", async () => {
    s.select({ kind: "commit", sha: s.headHash! });
    return [await until(() => s.detail?.summary === "자동 점검 커밋" && s.detailFiles.length > 0, 5000), `${s.detail?.summary} files=${s.detailFiles.length}`];
  });
  await step("브랜치 만들기·체크아웃", async () => {
    await s.createBranch("selftest/branch", s.headHash!, true);
    return [s.headBranch === "selftest/branch", s.headBranch];
  });
  await step("main 으로 돌아가 머지", async () => {
    const main = s.localBranches.find((b) => b.name === "main");
    if (!main) return [false, "main 없음"];
    await s.checkout(main);
    await s.merge("feature/login");
    return [s.headBranch === "main" && !s.errorMessage, `head=${s.headBranch} error=${s.errorMessage}`];
  });
  await step("커밋 검색", async () => {
    s.setSearch("login");
    const ok = await until(() => !s.searching && s.searchMatches.length > 0, 8000);
    const n = s.searchMatches.length;
    s.clearSearch();
    return [ok, n];
  });
  await step("그래프 검색 줄: Ctrl+F 로만 열리고 Esc 로 닫힘, 거르기는 머리줄에", async () => {
    s.closeSearchBar(); s.navigate("repository"); s.closeDiff(); s.closeFileInspect();
    const hidden = await until(() => !!document.querySelector(".graph-header") && !document.querySelector(".searchbar"), 3000);
    const filter = !!document.querySelector(".graph-header .graph-filter");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: !isMacLike(), metaKey: isMacLike(), bubbles: true }));
    const input = () => document.querySelector<HTMLInputElement>(".searchbar input");
    const shown = await until(() => !!input() && document.activeElement === input(), 3000);
    input()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const closed = await until(() => !document.querySelector(".searchbar") && !s.showSearchBar, 3000);
    return [hidden && filter && shown && closed, `hidden=${hidden} filterInHeader=${filter} shownAndFocused=${shown} closedByEsc=${closed}`];
  });
  await step("Stash·Pop", async () => {
    await ipc.writeText(joinPath(repo, "README.md"), "changed by selftest\n");
    await until(() => !statusIsEmpty(s.status), 8000);
    await s.stash("selftest", true);
    const stashed = s.stashes.length > 0 && statusIsEmpty(s.status);
    await s.stashPop();
    return [stashed && !statusIsEmpty(s.status) && !s.stashes.length, `stashed=${stashed} stashes=${s.stashes.length} error=${s.errorMessage}`];
  });
  await step("변경 버리기", async () => {
    const c = s.status.unstaged[0];
    if (!c) return [false, "없음"];
    await s.run("버리기", ["restore", "--worktree", "--", c.path]);
    return [statusIsEmpty(s.status), JSON.stringify(s.status)];
  });

  // 터미널: 셸 실행, 출력, 터미널에서 친 git 명령이 그래프에 반영되는지
  await step("터미널 셸 실행", async () => {
    s.toggleTerminal();
    const t = s.activeTerminal!;
    const ok = await until(() => t.running && t.term.buffer.active.length > 0, 15000);
    await sleep(1500);
    await t.send("echo SELFTEST_OK\r");
    const echoed = await until(() => bufferText(t.term).split("\n").some((l) => l.trim() === "SELFTEST_OK"), 10000);
    return [ok && echoed, bufferText(t.term).slice(-300)];
  });
  await step("터미널의 git 명령 → 그래프 갱신", async () => {
    const t = s.activeTerminal!;
    await t.send('git commit --allow-empty -m "터미널에서 만든 커밋"\r');
    const ok = await until(() => s.entries.find((e) => !isWIP(e.commit))?.commit.subject === "터미널에서 만든 커밋", 15000);
    return [ok, s.entries[0]?.commit.subject];
  });

  // The terminal host keeps a tab's program when the app lets go of it (as a quit does); the repository brings the tab back
  await step("Terminal host: a released tab comes back with its output", async () => {
    const t = s.newTerminal();
    const ready = await until(() => t.running && t.term.buffer.active.length > 0, 15000);
    await sleep(1500);
    await t.send("echo HOSTED_SELFTEST\r");
    const echoed = await until(() => bufferText(t.term).includes("HOSTED_SELFTEST"), 10000);
    const id = t.hostSession;
    const hosted = (await ipc.ptySessions()).some((x) => x.id === id && x.running);
    if (!hosted) {
      s.closeTerminal(t);
      // the Windows build ships the host; a development run elsewhere may not have built it
      return [ready && echoed && !isWindows(), "no terminal host (the app runs terminals itself)"];
    }
    t.release();
    s.closeTerminal(t);
    await s.restoreTerminals();
    const back = s.terminals.find((x) => x.hostSession === id);
    if (back) s.focusTerminal(back);
    const replayed = !!back && (await until(() => back.running && bufferText(back.term).includes("HOSTED_SELFTEST"), 10000));
    if (back) s.closeTerminal(back);
    const ended = await until(async () => !(await ipc.ptySessions()).some((x) => x.id === id), 10000);
    return [ready && echoed && replayed && ended, `restored=${!!back} replayed=${replayed} ended=${ended}`];
  });

  // 도우미 모드(같은 실행 파일): git 자격 증명 응답, Claude Code 훅
  await step("Split the terminal panel (right, then down) and close the panes", async () => {
    const first = s.activeTerminal!;
    const right = s.splitTerminal(panes(s.terminalLayout!).find((p) => p.sessions.includes(first.id))!.id, "row");
    const down = s.splitTerminal(panes(s.terminalLayout!).find((p) => p.sessions.includes(right.id))!.id, "column");
    const shown = await until(() => document.querySelectorAll(".term-pane").length === 3, 3000);
    const ok = shown && down.directory === first.directory && s.activeTerminal === down && (await until(() => down.running, 15000));
    s.closeTerminal(down);
    s.closeTerminal(right);
    const merged = await until(() => document.querySelectorAll(".term-pane").length === 1, 3000);
    return [ok && merged && s.activeTerminal === first, `panes=${document.querySelectorAll(".term-pane").length} active=${s.activeTerminal?.title}`];
  });
  await step("Open a browser tab in a terminal pane, type an address and close it", async () => {
    const first = s.activeTerminal!;
    const page = s.newBrowser();
    const shown = await until(() => !!document.querySelector(".browser-pane .browser-address") && !!document.querySelector(".term-tab.browser.on"), 3000);
    page.open("localhost:9");
    const typed = page.url === "http://localhost:9";
    s.closeBrowser(page);
    const gone = await until(() => !document.querySelector(".browser-pane") && s.browsers.length === 0, 3000);
    s.selectTerminal(first);
    return [shown && typed && gone && s.activeTerminal === first, `shown=${shown} url=${page.url} gone=${gone}`];
  });
  await step("Ctrl-clicked file in a terminal: resolve it from the folder and preview it in a browser tab", async () => {
    const first = s.activeTerminal!;
    const path = await ipc.writeTemp("selftest-orders.csv", new TextEncoder().encode('id,name\n1,"Mouse, wireless"\n'));
    const resolved = await ipc.previewResolve("selftest-orders.csv:2", dirname(path));
    s.previewInBrowserTab(path, first.id);
    const page = s.browsers[s.browsers.length - 1];
    const shown = await until(() => page?.file === path && !!page.url && (document.querySelector<HTMLInputElement>(".browser-pane .browser-address")?.value ?? "") === path, 5000);
    if (page) s.closeBrowser(page);
    s.selectTerminal(first);
    return [samePath(resolved ?? "", path) && shown, `resolved=${resolved} url=${page?.url} file=${page?.file}`];
  });
  await step("Paste an image into the terminal as a file path", async () => {
    const term = s.activeTerminal!;
    const got: string[] = [];
    const sub = term.term.onData((d) => got.push(d));
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    term.host.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    const pasted = await until(() => got.some((d) => /gitrochi-image-.*\.png/.test(d)), 5000);
    sub.dispose();
    const path = got.join("").match(/"?([^"\s]*gitrochi-image-[^"\s]*\.png)"?/)?.[1] ?? "";
    const exists = !!path && (await ipc.exists(path));
    if (path) await ipc.remove(path).catch(() => undefined);
    return [pasted && exists, `pasted=${pasted} exists=${exists} path=${path}`];
  });
  await step("GIT_ASKPASS 도우미", async () => {
    const r = await ipc.run(env.exe, ["Username for 'https://example.com': "], {
      env: { GITROCHI_ASKPASS: "1", GITROCHI_ASKPASS_COUNT: "1", GITROCHI_ASKPASS_HOST_1: "example.com", GITROCHI_ASKPASS_USER_1: "x-access-token", GITROCHI_ASKPASS_PASS_1: "secret" },
      timeoutMs: 15000,
    });
    const r2 = await ipc.run(env.exe, ["Password for 'https://x-access-token@example.com': "], {
      env: { GITROCHI_ASKPASS: "1", GITROCHI_ASKPASS_COUNT: "1", GITROCHI_ASKPASS_HOST_1: "example.com", GITROCHI_ASKPASS_USER_1: "x-access-token", GITROCHI_ASKPASS_PASS_1: "secret" },
      timeoutMs: 15000,
    });
    return [r.stdout.trim() === "x-access-token" && r2.stdout.trim() === "secret", `${r.status} [${r.stdout.trim()}] [${r2.stdout.trim()}] ${r.stderr}`];
  });
  await step("Claude Code 훅 도우미", async () => {
    const id = "selftest-" + Date.now();
    await ipc.run(env.exe, ["--agent-hook", "Stop"], { stdin: '{"session_id":"x"}', env: { GITROCHI_AGENT_ID: id }, timeoutMs: 15000 });
    const text = await ipc.readText(joinPath(env.dataDir, "agents", id + ".state"));
    await ipc.remove(joinPath(env.dataDir, "agents", id + ".state"));
    return [!!text && text.includes('"event":"Stop"'), text];
  });
  await step("자격 증명 저장소", async () => {
    // Use the real OS store, with an account owned only by this run. A failed assertion
    // must not leave a test credential behind or replace an existing user's account.
    const name = `selftest-${crypto.randomUUID()}`;
    const value = `값-${crypto.randomUUID()}`;
    try {
      await ipc.secretSet(name, value);
      const read = await ipc.secretGet(name);
      await ipc.secretSet(name, null);
      const gone = await ipc.secretGet(name);
      return [read === value && gone === null, `write/read=${read === value} removed=${gone === null}`];
    } finally {
      await ipc.secretSet(name, null);
    }
  });
  await step("HTTPS 요청", async () => {
    const r = await ipc.http("GET", "https://api.github.com/zen", { "User-Agent": "Gitrochi" });
    return [r.status === 200 || r.status === 403, r.status];
  });
  await step("DNS 조회", async () => {
    const a = await ipc.resolveHost("github.com");
    return [a.length > 0, a.join(",")];
  });
  // 도구: 자동으로 찾은 git 을 '직접 지정'으로 바꿨다가 되돌리기
  await step("도구 찾기·불러오기", async () => {
    const auto = tools.state.git;
    if (!auto.path) return [false, "git 못 찾음"];
    await tools.setCustom("git", auto.path);
    const custom = tools.state.git.source === "custom" && tools.state.git.path === auto.path;
    let rejected = false;
    try {
      await tools.setCustom("git", joinPath(repo, "README.md"));
    } catch {
      rejected = true;
    }
    await tools.resetToAuto("git");
    const shell = tools.path("shell");
    return [custom && rejected && tools.state.git.source === "auto" && !!shell, `git=${auto.path} custom=${custom} rejected=${rejected} shell=${shell} version=${tools.state.git.version}`];
  });

  // AI: 가짜 OpenAI 호환 서버(tests/mock-ai-server.mjs)가 떠 있으면 실제로 커밋 메시지를 받아 본다
  await step("AI(OpenAI 호환)로 커밋 메시지", async () => {
    const base = "http://127.0.0.1:18080/v1";
    try {
      const ping = await ipc.http("GET", base + "/models", {}, undefined, 3000);
      if (ping.status !== 200) return [true, "가짜 AI 서버 없음 — 건너뜀"];
    } catch {
      return [true, "가짜 AI 서버 없음 — 건너뜀"];
    }
    const prev = { provider: ai.provider, base: ai.baseURL, model: ai.models.compatible };
    ai.setProvider("compatible");
    ai.setBaseURL(base);
    const models = await ai.listModels("compatible");
    ai.setModel("compatible", models[0] ?? "mock-model");
    await ipc.writeText(joinPath(repo, "ai-test.txt"), "hello\n");
    await until(() => s.status.unstaged.some((c) => c.path === "ai-test.txt"), 8000);
    await s.stage(s.status.unstaged.filter((c) => c.path === "ai-test.txt"));
    await s.generateCommitMessage();
    const summary = s.summary;
    s.setSummary("");
    s.setMessage("");
    await s.unstageAll();
    await ipc.remove(joinPath(repo, "ai-test.txt"));
    ai.setProvider(prev.provider);
    ai.setBaseURL(prev.base);
    if (prev.model !== undefined) ai.setModel("compatible", prev.model);
    return [summary === "가짜 AI 커밋: ai-test.txt", `models=${models} summary=${summary} error=${s.errorMessage}`];
  });

  // 규칙 + 나눠서 커밋: 확장자별로 나누는 가짜 AI 로 2개 커밋이 생기는지
  await step("규칙 적용 + 나눠서 커밋", async () => {
    let up = false;
    try {
      up = (await ipc.http("GET", "http://127.0.0.1:18080/v1/models", {}, undefined, 3000)).status === 200;
    } catch {
      up = false;
    }
    if (!up) return [true, "가짜 AI 서버 없음 — 건너뜀"];
    const prev = { provider: ai.provider, base: ai.baseURL, rules: ai.instructions.commit ?? "" };
    ai.setProvider("compatible");
    ai.setBaseURL("http://127.0.0.1:18080/v1");
    ai.setModel("compatible", "mock-model");
    ai.setInstructions("commit", "1. RULE-TEST 규칙");
    for (const f of ["split-a.md", "split-b.md", "split-c.txt"]) await ipc.writeText(joinPath(repo, f), f + "\n");
    await until(() => s.splittableChanges.length >= 3, 8000);
    const before = s.entries.filter((e) => !isWIP(e.commit)).length;
    await s.planSplit();
    const plan = s.splitPlan ?? [];
    const planText = plan.map((g) => `${g.message}=[${g.files}]`).join(" ");
    s.sheet = null;
    const ok1 = plan.length === 2 && plan.every((g) => g.message.startsWith("Rule: "));
    await s.applySplit(plan);
    const after = s.entries.filter((e) => !isWIP(e.commit));
    const subjects = after.slice(0, 2).map((e) => e.commit.subject);
    ai.setInstructions("commit", prev.rules);
    ai.setProvider(prev.provider);
    ai.setBaseURL(prev.base);
    return [ok1 && after.length === before + 2 && subjects.includes("Rule: md 파일 정리") && subjects.includes("Rule: txt 파일 정리") && statusIsEmpty(s.status), `plan=${planText} subjects=${subjects} error=${s.errorMessage}`];
  });

  // 자동 업데이트: 가짜 업데이트 서버에서 서명이 맞는 파일만 받는지(점검용 빌드는 한 단계 낮은 버전으로 만든다)
  await step("자동 업데이트(서명 확인)", async () => {
    const base = "http://127.0.0.1:18080/update";
    let up = false;
    try {
      up = (await ipc.http("GET", base + "/latest.json", {}, undefined, 3000)).status === 200;
    } catch {
      up = false;
    }
    if (!up) return [true, "가짜 업데이트 서버 없음 — 건너뜀"];
    const info = await invoke<{ version: string; current: string } | null>("update_check", { endpoint: base + "/latest.json" });
    if (!info) return [false, `업데이트를 못 찾음(현재 ${env.version})`];
    const size = await invoke<number>("update_verify");
    await invoke("update_check", { endpoint: base + "/tampered.json" });
    let rejected = "";
    try {
      await invoke("update_verify");
    } catch (e) {
      rejected = String(e);
    }
    return [size > 0 && !!rejected, `version=${info.current}→${info.version} size=${size} tampered=${rejected.slice(0, 120)}`];
  });

  // WSL: 배포판 안의 (가짜) claude 로 글 작성·에이전트 세션·WSL 셸
  await step("WSL 의 Claude Code", async () => {
    const distros = await listDistros(true);
    if (!distros.length) return [true, "WSL 없음 — 건너뜀"];
    const distro = distros[0];
    const prevProvider = ai.provider;
    try {
      await tools.useWsl("claude", distro);
    } catch (e) {
      return [true, `${distro} 에 claude 없음 — 건너뜀 (${e})`];
    }
    const w = tools.wsl("claude");
    if (!w?.path.endsWith("/.claude/local/claude")) return [false, `alias 로만 잡힌 claude 를 못 찾음: ${w?.path}`];
    // 1) 커밋 메시지(시스템 지시는 임시 파일로 넘어감)
    ai.setProvider("claudeCode");
    await ipc.writeText(joinPath(repo, "ai-wsl.txt"), "wsl\n");
    await until(() => s.status.unstaged.some((c) => c.path === "ai-wsl.txt"), 8000);
    await s.stage(s.status.unstaged.filter((c) => c.path === "ai-wsl.txt"));
    await s.generateCommitMessage();
    const summary = s.summary;
    // beside the composer while the working changes are selected, a dialog otherwise
    const aiErr = s.errorMessage ?? s.commitMessageFailure;
    s.setSummary("");
    await s.unstageAll();
    await ipc.remove(joinPath(repo, "ai-wsl.txt"));
    // 2) 에이전트 세션: WSL 경로로 열리고, 훅(윈도 실행 파일)이 세션 상태를 남기는지
    await s.startAgent(repo, "", "bypassPermissions", "claude");
    const t = s.activeTerminal!;
    const pathOk = await until(() => bufferText(t.term).includes(`pwd=${toWslPath(repo)}`), 30000);
    const hookOk = await until(() => agents.sessions.some((x) => x.kind === "claude" && x.status === "waiting" && x.mode === "bypassPermissions"), 15000);
    // its own short line: the long session line wraps in the CI terminal
    const modeOk = await until(() => bufferText(t.term).includes("FAKE CLAUDE MODE=bypassPermissions"), 5000);
    const agentLine = bufferText(t.term).split("\n").find((l) => l.includes("FAKE CLAUDE")) ?? bufferText(t.term).slice(-300);
    t.terminate();
    // 3) 터미널 셸을 WSL 로
    tools.setShellWsl(distro);
    await until(() => tools.path("shell") === `wsl:${distro}`, 3000);
    const sh = s.newTerminal();
    const shellOk = await until(async () => {
      if (sh.running && !bufferText(sh.term).includes("WSLSHELL")) await sh.send("echo WSLSHELL:$WSL_DISTRO_NAME:$PWD\r");
      return bufferText(sh.term).split("\n").some((l) => l.trim() === `WSLSHELL:${distro}:${toWslPath(repo)}`);
    }, 30000);
    const shellLine = bufferText(sh.term).slice(-200);
    sh.terminate();
    await tools.resetToAuto("shell");
    tools.useWindows("claude");
    ai.setProvider(prevProvider);
    return [
      summary === `WSL 커밋: You write git / b/ai-wsl.txt` && pathOk && hookOk && modeOk && shellOk,
      `distro=${distro} path=${w?.path} summary=${summary} err=${aiErr} agent=${agentLine} hook=${hookOk} mode=${modeOk} shell=${shellOk} ${shellLine.replace(/\s+/g, " ")}`,
    ];
  });

  // CI/CD: 가짜 GitLab·GitHub 서버로 파이프라인·작업 읽기, 수동 작업 실행, 새 파이프라인, workflow_dispatch
  await step("CI/CD(수동 작업 실행·워크플로 실행)", async () => {
    const root = "http://127.0.0.1:18080";
    try {
      if ((await ipc.http("GET", root + "/ci/calls", {}, undefined, 3000)).status !== 200) return [true, "가짜 서버 없음 — 건너뜀"];
    } catch {
      return [true, "가짜 서버 없음 — 건너뜀"];
    }
    const gl = { target: { provider: "gitlab" as const, remote: "origin", host: "127.0.0.1", path: "g/p" }, token: "gl-token", apiBase: root + "/api/v4" };
    const pipes = await CIAPI.pipelines(gl, null);
    const jobs = await CIAPI.jobs(gl, pipes[0].id);
    const manual = jobs.filter(canPlay);
    await CIAPI.play(gl, manual[0].id);
    await CIAPI.runPipeline(gl, "main", [["DEPLOY_ENV", "staging"]]);
    const gh = { target: { provider: "github" as const, remote: "origin", host: "github.com", path: "o/r" }, token: "gh-token", apiBase: root + "/gh" };
    const flows = await CIAPI.workflows(gh, "main");
    await CIAPI.dispatch(gh, flows[0].id, "main", { target: "production" });
    const calls = JSON.parse((await ipc.http("GET", root + "/ci/calls", {})).body) as { url: string; body: unknown; token: string }[];
    const urls = calls.map((c) => c.url);
    // 그래프: 커밋에 파이프라인이 있으면 줄에 CI 상태 표시
    const head = s.headHash!;
    s.ci.showPipelines([{ id: 1, number: 7, name: "CI", title: "", ref: "main", sha: head, status: "failed", url: "http://127.0.0.1/p/1", created: null, event: "push", actor: null }]);
    const badge = await until(() => !!document.querySelector(".commit-row .ci-badge"), 3000);
    // the badge opens the in-app Actions page on that run; without a remote the page lets the focus go
    document.querySelector<HTMLElement>(".commit-row .ci-badge")?.click();
    const opened = await until(() => s.destination === "actions", 3000);
    const released = await until(() => s.ciFocus === null, 3000);
    s.ci.reset();
    // 화면: CI/CD 탭이 그려지는지(이 저장소는 원격이 없어 안내 문구)
    s.navigate("actions");
    const panel = await until(() => document.body.innerText.includes(t("Open a repository with a GitHub or GitLab remote to use this workspace.")), 3000);
    s.navigate("repository");
    const ok =
      pipes.length === 1 &&
      pipes[0].status === "success" &&
      jobs.map((j) => j.name).join(",") === "build,deploy-prod" &&
      manual.length === 1 &&
      urls.includes("/api/v4/projects/g%2Fp/jobs/102/play") &&
      calls.some((c) => c.url === "/api/v4/projects/g%2Fp/pipeline" && JSON.stringify(c.body).includes("DEPLOY_ENV") && c.token === "gl-token") &&
      flows.length === 1 &&
      flows[0].inputs[0]?.options.join(",") === "staging,production" &&
      calls.some((c) => c.url === "/gh/repos/o/r/actions/workflows/7/dispatches" && JSON.stringify(c.body) === '{"ref":"main","inputs":{"target":"production"}}' && c.token === "Bearer gh-token") &&
      panel &&
      badge &&
      opened &&
      released;
    return [ok, `badge=${badge} opened=${opened} released=${released} pipes=${pipes.length} jobs=${jobs.map((j) => `${j.stage}/${j.name}:${j.status}`)} flows=${flows.map((f) => f.name + ":" + f.inputs.map((i) => i.name))} calls=${urls} panel=${panel}`];
  });

  // 다른 브랜치에 머지: 방금 만든 브랜치(같은 커밋)를 그 줄에 놓으면 '이미 들어 있음', 커밋 후 놓으면 '…에 머지 — 체크아웃'
  await step("다른 브랜치에 머지(끌어다 놓기)", async () => {
    const base = s.headBranch!;
    const branch = "selftest/merge-into";
    await s.createBranch(branch, s.headHash!, true);
    const row = () => s.entries.find((e) => (s.refsByCommit.get(e.commit.id) ?? []).some((r) => r.name === base))!;
    const drop = async () => {
      s.dropRequest = null;
      s.handleDrop(branchPayload + branch, row());
      await until(() => !!s.dropRequest, 3000);
      const r = s.dropRequest as DropRequest | null; // handleDrop 이 비동기로 채운다
      s.dropRequest = null;
      return r;
    };
    const same = (await drop())?.title ?? "";
    await ipc.writeText(joinPath(repo, "merge-into.txt"), "merge\n");
    await until(() => s.status.unstaged.some((c) => c.path === "merge-into.txt"), 8000);
    await s.stageAll();
    s.setSummary("머지할 커밋");
    await s.commit();
    const req = await drop();
    const choice = req?.choices.find((c) => c.title.includes(`'${base}'에 머지`));
    await choice?.action();
    const merged = s.headBranch === base && (await s.isAncestor(`refs/heads/${branch}`, `refs/heads/${base}`));
    return [same.includes("이미") && !!choice && merged, `same=${same} choices=${req?.choices.map((c) => c.title)} head=${s.headBranch} merged=${merged}`];
  });

  // diff: 두 군데 고친 파일에서 한 줄만 스테이지, 나란히 보기, 이미지 비교
  await step("diff(줄 단위 스테이지·나란히·이미지)", async () => {
    const file = "lines.txt";
    const nums = Array.from({ length: 30 }, (_, i) => String(i + 1));
    await ipc.writeText(joinPath(repo, file), nums.join("\n") + "\n");
    await until(() => s.status.unstaged.some((c) => c.path === file), 8000);
    await s.stage(s.status.unstaged.filter((c) => c.path === file));
    s.setSummary("줄 파일");
    await s.commit();
    const edited = nums.map((n) => (n === "3" ? "three" : n === "15" ? "fifteen" : n === "16" ? "sixteen" : n));
    await ipc.writeText(joinPath(repo, file), edited.join("\n") + "\n");
    await until(() => s.status.unstaged.some((c) => c.path === file), 8000);
    s.openDiff({ kind: "working", change: s.status.unstaged.find((c) => c.path === file)! });
    await until(() => !!s.diff && s.diff.hunks.length === 2, 5000);
    const editable = s.canEditDiffLines;
    const idx = s.diff!.lines.findIndex((l) => l.kind === "added" && l.text === "sixteen");
    s.toggleDiffLine(idx, false);
    await s.applyLines("stage", s.diff!.lines[idx].hunk!);
    const staged = (await gitRaw(["diff", "--cached", "-U0"], repo)).stdout.split(/\r?\n/).filter((l) => /^[-+][^-+]/.test(l));
    s.setDiffSplit(true);
    const split = await until(() => !!document.querySelector(".diff-split-row"), 3000);
    s.setDiffSplit(false);
    s.closeDiff();
    await s.unstageAll();
    await gitRaw(["checkout", "--", file], repo);
    // 이미지: image-v2 의 그림으로 작업 트리만 바꾸고 비교
    await gitRaw(["restore", "--source=image-v2", "--worktree", "img.png"], repo);
    await until(() => s.status.unstaged.some((c) => c.path === "img.png"), 8000);
    s.openDiff({ kind: "working", change: s.status.unstaged.find((c) => c.path === "img.png")! });
    const images = await until(() => !!s.diffImages?.old && !!s.diffImages?.new, 8000);
    const shown = await until(() => document.querySelectorAll(".image-diff img").length === 2, 3000);
    s.closeDiff();
    await gitRaw(["checkout", "--", "img.png"], repo);
    await s.reload();
    const ok = editable && staged.join(",") === "+sixteen" && split && images && shown;
    return [ok, `editable=${editable} staged=${staged} split=${split} images=${images} shown=${shown} error=${s.errorMessage}`];
  });

  // Changes mode in the real window: the toolbar toggle, the diff header's way back, Escape's order, the stage column
  await step("Changes mode: the toggle is on, Graph and Esc lead back to the graph, the per-line stage button has its own 24px column", async () => {
    const file = "lines.txt";
    const nums = Array.from({ length: 30 }, (_, i) => String(i + 1));
    await ipc.writeText(joinPath(repo, file), nums.map((n) => (n === "3" ? "three" : n === "16" ? "sixteen" : n)).join("\n") + "\n");
    if (!await until(() => s.status.unstaged.some((c) => c.path === file), 8000)) return [false, "the edited file did not show"];
    const change = () => s.status.unstaged.find((c) => c.path === file)!;
    const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const toggle = () => document.querySelector<HTMLButtonElement>(".toolbar .tool.titled");
    const on = () => toggle()?.getAttribute("aria-pressed") === "true" && !!toggle()?.classList.contains("on");
    try {
      s.navigate("repository");
      if (s.headHash) s.select({ kind: "commit", sha: s.headHash });
      const off = await until(() => !!toggle() && !on() && !toggle()!.dataset.tip?.includes(t("Hide changes and show the graph")), 3000);
      s.openDiff({ kind: "working", change: change() });
      const shown = await until(() => on() && !!toggle()!.dataset.tip?.startsWith(t("Hide changes and show the graph")) && !!toggle()!.dataset.tip?.endsWith("|Esc"), 3000);
      // the diff header starts with "‹ Graph", then a hairline
      const back = () => document.querySelector<HTMLButtonElement>(".diff-header-row > .diff-back");
      const header = await until(() => back()?.textContent?.trim() === t("Graph") && back()?.nextElementSibling?.className === "diff-back-sep" && back()?.getAttribute("aria-keyshortcuts") === "Escape", 3000);
      // one 44px row: the position among the working files when there is room, Unified | Split as the 28px
      // control, and More holding what the row does not draw (staging first, discarding last)
      const head = document.querySelector<HTMLElement>(".diff-header");
      const layout = head?.querySelector<HTMLElement>(`.segmented[aria-label="${t("Diff layout")}"]`);
      const count = head?.querySelector(".diff-header-count")?.textContent;
      const more = head?.querySelector<HTMLButtonElement>(`[aria-label="${t("More file actions")}"]`);
      more?.click();
      const menuLabels = () => [...document.querySelectorAll(".menu .menu-item .label")].map((item) => item.textContent);
      const menuShown = await until(() => menuLabels().includes(t("Stage")), 2000);
      const labels = menuLabels();
      // a click anywhere puts the menu away; Escape here would be the screen's
      window.dispatchEvent(new MouseEvent("mousedown"));
      const menuGone = await until(() => !document.querySelector(".menu"), 2000);
      const row = !!head && !!layout && Math.round(head.getBoundingClientRect().height) === 44 && Math.round(layout.getBoundingClientRect().height) === 28
        && [...layout.querySelectorAll("button")].map((item) => item.textContent).join("|") === `${t("Unified")}|${t("Split")}`
        && (count == null || new RegExp(`^\\d+ / ${s.status.conflicted.length + s.status.unstaged.length + s.status.staged.length}$`).test(count))
        && !head.querySelector(".btn") && head.scrollWidth <= head.clientWidth
        && menuShown && menuGone && labels[0] === t("Stage") && labels.at(-1) === t("Discard changes…")
        && [t("File history"), t("Show blame"), t("Trace lines…"), t("Show in Explorer"), t("Copy path")].every((label) => labels.includes(label));
      // the stage button's column: 24px between the line numbers and the sign, the button a 24px target inside it
      if (!await until(() => !!s.diff && s.canEditDiffLines && !!document.querySelector(".diff-line.added .diff-stage-line"), 5000)) return [false, `the per-line stage button did not show (editable=${s.canEditDiffLines})`];
      const added = [...document.querySelectorAll<HTMLElement>(".diff-line.added")].find((line) => line.querySelector(".txt")?.textContent === "sixteen")!;
      const gutter = added.querySelector<HTMLElement>(".diff-stage-gutter")!.getBoundingClientRect();
      const numbers = [...added.querySelectorAll<HTMLElement>(".no")].map((no) => no.getBoundingClientRect());
      const sign = added.querySelector<HTMLElement>(".mk")!.getBoundingClientRect();
      const button = added.querySelector<HTMLButtonElement>(".diff-stage-line")!, target = button.getBoundingClientRect();
      const column = Math.round(gutter.width) === 24 && numbers.every((no) => no.right <= gutter.left + 0.5) && sign.left >= gutter.right - 0.5
        && Math.round(target.width) === 24 && Math.round(target.height) === 24 && target.left >= gutter.left - 0.5 && target.right <= gutter.right + 0.5
        && button.getAttribute("aria-label") === t("Stage line");
      const context = document.querySelector<HTMLElement>(".diff-line.context .diff-stage-gutter, .diff-line:not(.added):not(.removed):not(.hunk) .diff-stage-gutter");
      const reserved = !!context && !context.querySelector("button");
      button.click();
      const cached = async () => (await gitRaw(["diff", "--cached", "-U0"], repo)).stdout.split(/\r?\n/).filter((l) => /^[-+][^-+]/.test(l)).join(",");
      const staged = await until(async () => (await cached()) === "-16,+sixteen" || (await cached()) === "+sixteen", 8000);
      const stagedLines = await cached();
      // Escape: an open diff closes first and Changes stays on; the next one turns Changes off; a text field keeps it
      escape();
      const closed = await until(() => !s.diffSource, 2000) && s.changesShown && on();
      const field = document.createElement("textarea"); document.body.append(field);
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); field.remove();
      const kept = s.changesShown;
      escape();
      const graph = await until(() => !s.changesShown && !on() && !!document.querySelector(".commit-row"), 2000);
      // the header's Graph button closes the diff as Escape does
      s.openDiff({ kind: "working", change: change() });
      await until(() => !!back(), 3000);
      back()?.click();
      const clicked = await until(() => !s.diffSource && !!document.querySelector(".commit-row"), 2000);
      const ok = off && shown && header && row && column && reserved && staged && closed && kept && graph && clicked;
      return [ok, `off=${off} on=${shown} header=${header} row=${row} menu=${labels.join("/")} column=${column} gutter=${Math.round(gutter.width)} reserved=${reserved} staged=${stagedLines} diffFirst=${closed} textField=${kept} graph=${graph} button=${clicked}`];
    } finally {
      s.closeDiff();
      await s.unstageAll();
      await gitRaw(["checkout", "--", file], repo);
      await s.reload();
      if (s.headHash) s.select({ kind: "commit", sha: s.headHash });
    }
  });

  // PR·MR 리뷰: 가짜 GitHub·GitLab 으로 대화·승인 상태·바뀐 파일 읽기, 승인·댓글·승인 취소 보내기, 바뀐 파일 diff
  await step("PR·MR 리뷰(가짜 서버)", async () => {
    const root = "http://127.0.0.1:18080";
    try {
      if ((await ipc.http("GET", root + "/ci/calls", {}, undefined, 3000)).status !== 200) return [true, "가짜 서버 없음 — 건너뜀"];
    } catch {
      return [true, "가짜 서버 없음 — 건너뜀"];
    }
    const gh = { target: { provider: "github" as const, remote: "origin", host: "github.com", path: "o/r" }, token: "t", apiBase: root + "/gh", me: "lee" };
    const r = await ReviewAPI.load(gh, 5);
    await ReviewAPI.approve(gh, 5, "좋습니다");
    await ReviewAPI.comment(gh, 5, "고맙습니다");
    const gl = { target: { provider: "gitlab" as const, remote: "origin", host: "127.0.0.1", path: "g/p" }, token: "t", apiBase: root + "/api/v4", me: "lee" };
    const m = await ReviewAPI.load(gl, 5);
    await ReviewAPI.unapprove(gl, 5);
    const calls = (await ipc.http("GET", root + "/ci/calls", {})).body;
    s.openDiff({ kind: "review", number: 5, change: reviewFileChange(r.files[0]), patch: r.files[0].patch ?? "" });
    const diff = await until(() => !!s.diff && s.diff.lines.some((l) => l.kind === "added" && l.text === "B"), 3000);
    s.closeDiff();
    const ok =
      r.comments.map((c) => c.author).join(",") === "kim,kim,lee,park" &&
      r.state.approvedByMe &&
      r.state.changesRequestedBy.join() === "park" &&
      m.comments.some((c) => c.kind === "system") &&
      m.state.approvalsLeft === 1 &&
      calls.includes('"event":"APPROVE"') &&
      calls.includes("고맙습니다") &&
      calls.includes("/merge_requests/5/unapprove") &&
      diff;
    return [ok, `gh=${r.comments.map((c) => c.author + ":" + c.kind)} gl=${m.comments.length}/${m.state.approvalsLeft} diff=${diff}`];
  });

  await step("Markdown in PR text (no scripts, safe links only)", async () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const text = '## Title\n\n- [x] done\n- [ ] todo\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>window.mdHacked = 1</script><img src=x onerror="window.mdHacked = 1"> [js](javascript:window.mdHacked=1) Fixes #5';
    root.render(createElement(Markdown, { text, refs: markdownRefs({ provider: "github", remote: "origin", host: "github.com", path: "o/r" }), canLoadImage: () => false }));
    const drawn = await until(() => !!el.querySelector("table"), 3000);
    const links = Array.from(el.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    const ok =
      drawn &&
      !!el.querySelector("h2") &&
      el.querySelectorAll("li.task input:checked").length === 1 &&
      !el.querySelector("script, img, iframe") &&
      links.join() === "https://raw.githubusercontent.com/o/r/HEAD/x,https://github.com/o/r/issues/5" &&
      el.querySelectorAll(".md-image-alt").length === 1 &&
      !(window as { mdHacked?: number }).mdHacked;
    const detail = `links=${links} tags=${Array.from(el.querySelectorAll("*")).map((e) => e.tagName.toLowerCase()).join(",")}`;
    root.unmount();
    el.remove();
    return [ok, detail];
  });

  // 파일 히스토리·blame: app.txt 를 바꾼 커밋들과 줄마다 마지막 커밋
  await step("파일 히스토리·줄별 작성자", async () => {
    s.openFileHistory("app.txt");
    const history = await until(() => s.fileHistory.length >= 4 && !!s.fileHistoryDiff?.lines.length, 8000);
    const rows = await until(() => document.querySelectorAll(".history-row").length >= 4, 3000);
    s.setFileInspectMode("blame");
    const blame = await until(() => s.blameLines.length >= 4 && s.blameLines.every((l) => l.author === "Self Test"), 8000);
    const gutter = await until(() => document.querySelectorAll(".blame-gutter").length >= 4, 3000);
    const n = s.fileHistory.length;
    s.closeFileInspect();
    return [history && rows && blame && gutter, `history=${n} rows=${rows} blame=${s.blameLines.length} gutter=${gutter}`];
  });

  await step("CLI 앱 링크 → 실행 중인 앱에서 파일·줄 이동", async () => {
    const route = new URL("gitrochi://open");
    route.searchParams.set("repo", repo);
    route.searchParams.set("file", "app.txt");
    route.searchParams.set("line", "3");
    const before = workspace.tabs.length;
    const result = await ipc.run(env.exe, [route.toString()], { timeoutMs: 10000 });
    let launches: Awaited<ReturnType<typeof ipc.takeAppLaunches>> = [];
    const received = await until(async () => {
      launches.push(...await ipc.takeAppLaunches());
      return launches.length > 0;
    }, 5000);
    const good = launches.length === 1 && "Ok" in launches[0] ? launches[0].Ok : null;
    if (result.status !== 0 || !good || !samePath(good.repo, repo) || good.file !== "app.txt" || good.line !== 3) return [false, JSON.stringify({ received, result, launches })];
    await applyAppLaunch(good);
    const focused = await until(() => !!document.querySelector('.blame-line[data-line="3"][data-focused="true"]'), 8000);
    const ok = focused && workspace.tabs.length === before && workspace.active === s && s.fileInspectLine === 3;
    s.closeFileInspect();
    return [ok, `received=${received} focused=${focused} tabs=${workspace.tabs.length}/${before} active=${workspace.active === s} requested=${good.repo} original=${s.path}`];
  });

  // 그래프 거르기: 브랜치 숨기기(그 브랜치만의 커밋이 빠짐), 모두 보이기, 현재 브랜치만, 고정
  await step("그래프 거르기(숨기기·현재 브랜치만·고정)", async () => {
    const has = () => s.entries.some((e) => e.commit.subject === "이미지 바꿈");
    const b = s.localBranches.find((x) => x.name === "image-v2");
    if (!b) return [false, "image-v2 없음"];
    const before = has();
    await s.setHidden(b, true);
    const hidden = !has() && !(s.refsByCommit.get(b.target) ?? []).some((r) => r.name === "image-v2");
    await s.showAllBranches();
    const back = has();
    await s.setCurrentOnly(true);
    const current = !has() && s.entries.length > 0;
    await s.setCurrentOnly(false);
    s.navigate("repository");
    settings.set("sidebarCollapsed", false);
    settings.set("sidebarMode", "list");
    const sideRow = () => [...document.querySelectorAll<HTMLElement>(".side-branches .side-row")].find((r) => r.textContent?.includes("image-v2"));
    // "Pin to top": image-v2 and feature/login (out of the feature folder) lead Local branches in name order under their
    // whole names with the pin mark; there is no Pinned section, and unpinning puts feature/login back in its folder
    const login = s.localBranches.find((x) => x.name === "feature/login");
    if (!login) return [false, "no feature/login branch"];
    const features = s.localBranches.filter((x) => x.name.startsWith("feature/")).length;
    const localRows = () => [...document.querySelectorAll<HTMLElement>('.side-branches [data-section="local"] .side-tree-row')];
    const labelOf = (r: HTMLElement) => r.querySelector(".side-tree-label")?.textContent ?? "";
    const pinMark = (r: HTMLElement) => !!r.querySelector(`[aria-label="${t("Pinned")}"]`);
    const featureCount = () => document.querySelector<HTMLElement>('.side-branches [data-tree-id="l:feature"] > .side-tree-toggle .side-count')?.textContent ?? "";
    let pinned = false;
    try {
      s.setPinned(b, true);
      s.setPinned(login, true);
      pinned = await until(() => {
        const top = localRows().slice(0, 2);
        return top.map(labelOf).join() === "feature/login,image-v2" && top.every((r) => pinMark(r) && !r.closest(".side-tree-children")) && featureCount() === (features > 1 ? String(features - 1) : "");
      }, 3000) && !document.querySelector('.side-section[data-section="pinned"]');
    } finally {
      s.setPinned(b, false);
      s.setPinned(login, false);
    }
    const unpinned = await until(() => !localRows().some(pinMark) && featureCount() === (features > 1 ? String(features) : "") && (features < 2 || !localRows().some((r) => labelOf(r) === "feature/login")), 3000);
    // a row has no eye until its branch is hidden; then the eye says so and shows the branch again
    const noEye = !sideRow()?.querySelector("button.icon-btn");
    await s.setHidden(b, true);
    const eyeHid = await until(() => s.isHidden(b) && !!sideRow()?.querySelector("button.icon-btn"), 5000);
    sideRow()?.querySelector<HTMLButtonElement>("button.icon-btn")?.click();
    const eyeShown = await until(() => !s.isHidden(b) && has(), 5000);
    // Remote branches and tags: a remote branch pinned out of its folder leads its remote under its name there; the tag
    // row's menu pins a tag to the top of Tags and hides one from the graph, which then leaves out its chip and the
    // commit only it reaches, and the row's eye shows it again. The refs are made for the step and removed after it.
    const made = { "refs/remotes/selftest/feature/pinned": s.headHash!, "refs/remotes/selftest/feature/other": s.headHash!, "refs/tags/selftest-only": b.target };
    const tagRows = () => [...document.querySelectorAll<HTMLElement>('.side-branches [data-section="tags"] .side-tree-row')];
    const tagRow = (name: string) => tagRows().find((r) => labelOf(r) === name);
    const remoteRows = () => [...document.querySelectorAll<HTMLElement>('.side-branches [data-tree-id="r:selftest"] > .side-tree-children > .side-tree-row')];
    const remoteFolder = () => document.querySelector<HTMLElement>('.side-branches [data-tree-id="r:selftest/feature"] > .side-tree-toggle .side-count')?.textContent ?? "";
    const chip = (target: string, name: string) => (s.refsByCommit.get(target) ?? []).some((r) => r.name === name);
    const choose = async (row: HTMLElement | undefined, label: string) => {
      row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
      const item = () => [...document.querySelectorAll<HTMLElement>(".menu-item")].find((m) => m.querySelector(".label")?.textContent === label);
      if (!(await until(() => !!item(), 3000))) return false;
      item()!.click();
      return true;
    };
    const folds = settings.get<string[]>("collapsedSections", []);
    let remotePinned = false, tagPinned = false, tagHid = false, tagShown = false, remotes = "", tags = "";
    try {
      settings.set("collapsedSections", folds.filter((id) => id !== "remote" && id !== "tags"));
      for (const [ref, target] of Object.entries(made)) await gitRaw(["update-ref", ref, target], repo);
      await s.reload();
      const remote = s.remoteBranches.find((x) => x.name === "selftest/feature/pinned");
      const only = s.tags.find((x) => x.name === "selftest-only"), v01 = s.tags.find((x) => x.name === "v0.1");
      if (remote && only && v01) {
        // remotes start folded
        if (await until(() => !!document.querySelector('.side-branches [data-tree-id="r:selftest"]'), 5000)) document.querySelector<HTMLElement>('.side-branches [data-tree-id="r:selftest"] > .side-tree-toggle')?.click();
        s.setPinned(remote, true);
        remotePinned = await until(() => remoteRows().map(labelOf).join() === "feature/pinned" && pinMark(remoteRows()[0]) && remoteFolder() === "1", 5000);
        remotes = remoteRows().map(labelOf).join();
        // selftest-only comes before v0.1 by name; pinned, v0.1 leads
        tagPinned = (await choose(tagRow("v0.1"), t("Pin to top"))) && (await until(() => s.isTagPinned(v01) && tagRows().map(labelOf).join() === "v0.1,selftest-only" && pinMark(tagRows()[0]) && !pinMark(tagRows()[1]), 5000));
        // with image-v2 hidden only the tag reaches its commit
        await s.setHidden(b, true);
        const reached = has() && chip(only.target, "selftest-only");
        tagHid = reached && (await choose(tagRow("selftest-only"), t("Hide from graph"))) && (await until(() => s.isTagHidden(only) && !has() && !chip(only.target, "selftest-only") && !!tagRow("selftest-only")?.querySelector("button.icon-btn"), 8000));
        tagRow("selftest-only")?.querySelector<HTMLButtonElement>("button.icon-btn")?.click();
        tagShown = await until(() => !s.isTagHidden(only) && has() && chip(only.target, "selftest-only") && !tagRow("selftest-only")?.querySelector("button.icon-btn"), 8000);
        tags = tagRows().map(labelOf).join();
      }
    } finally {
      for (const x of s.remoteBranches) if (s.isPinned(x)) s.setPinned(x, false);
      for (const x of s.tags) if (s.isTagPinned(x)) s.setTagPinned(x, false);
      await s.showAllBranches();
      for (const ref of Object.keys(made)) await gitRaw(["update-ref", "-d", ref], repo).catch(() => undefined);
      settings.set("collapsedSections", folds);
      await s.reload();
    }
    const cleaned = !s.remoteBranches.some((x) => x.name.startsWith("selftest/")) && !s.tags.some((x) => x.name === "selftest-only") && s.hiddenRefs.size === 0 && ![...s.pinnedRefs].some((r) => r.includes("selftest") || r === "refs/tags/v0.1") && has();
    return [
      before && hidden && back && current && pinned && unpinned && noEye && eyeHid && eyeShown && remotePinned && tagPinned && tagHid && tagShown && cleaned,
      `before=${before} hidden=${hidden} back=${back} current=${current} pinned=${pinned}/${unpinned} rows=${localRows().map(labelOf).join()} eye=${noEye}/${eyeHid}/${eyeShown} remote=${remotePinned} (${remotes}) tag=${tagPinned}/${tagHid}/${tagShown} (${tags}) cleaned=${cleaned}`,
    ];
  });

  // The sidebar's Filter branches field in the real window: typing narrows the tree, and Escape, through the app's
  // one Escape order, clears the text and nothing else.
  await step("Sidebar: Filter branches narrows the tree and Escape clears it", async () => {
    s.navigate("repository");
    settings.set("sidebarCollapsed", false);
    settings.set("sidebarMode", "list");
    const field = () => document.querySelector<HTMLInputElement>(".sidebar .side-filter input");
    if (!(await until(() => !!field(), 5000))) return [false, "no Filter branches field"];
    const names = () => [...document.querySelectorAll<HTMLElement>(".side-branches .side-tree-row:not(.side-tree-toggle) .side-tree-label")].map((x) => x.textContent ?? "");
    const all = names().length;
    const input = field()!;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "IMAGE-v2");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const narrowed = await until(() => s.branchFilter === "IMAGE-v2" && names().length > 0 && names().length < all && names().every((n) => n.includes("image-v2")), 5000);
    // a pinned tag is narrowed by its name like any other row and keeps its pin mark
    const tag = s.tags.find((x) => x.name === "v0.1");
    let pinnedTag = false;
    if (tag) {
      try {
        s.setTagPinned(tag, true);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "V0.1");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        const pinnedRows = () => [...document.querySelectorAll<HTMLElement>(".side-branches .side-tree-row:not(.side-tree-toggle)")];
        pinnedTag = await until(() => names().join() === "v0.1" && !!pinnedRows()[0]?.querySelector(`[aria-label="${t("Pinned")}"]`), 5000);
      } finally {
        s.setTagPinned(tag, false);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "IMAGE-v2");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    const back = await until(() => s.branchFilter === "IMAGE-v2" && names().every((n) => n.includes("image-v2")), 5000);
    const selection = JSON.stringify(s.selection), page = s.destination;
    const escape = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    const taken = !escape();
    const cleared = await until(() => s.branchFilter === "" && field()?.value === "" && names().length === all, 5000);
    // with the field empty Escape is not taken and changes nothing
    const left = escape();
    await sleep(150);
    const untouched = JSON.stringify(s.selection) === selection && s.destination === page && names().length === all;
    input.blur();
    return [narrowed && pinnedTag && back && taken && cleared && left && untouched, `rows=${all} narrowed=${narrowed} pinnedTag=${pinnedTag}/${back} taken=${taken} cleared=${cleared} left=${left} untouched=${untouched}`];
  });

  // 충돌 해결: 두 브랜치에서 같은 줄을 고쳐 머지 → 화면의 충돌 블록에서 '상대 것'을 눌러 고르고 저장 → 머지 마침
  await step("충돌 해결 화면", async () => {
    const base = s.headBranch!;
    const file = "conflict.txt";
    const commitFile = async (text: string, summary: string) => {
      await ipc.writeText(joinPath(repo, file), text);
      await until(() => s.status.unstaged.some((c) => c.path === file), 8000);
      await s.stageAll();
      s.setSummary(summary);
      await s.commit();
    };
    await commitFile("1\n2\n3\n", "충돌 바탕");
    const branch = "selftest/conflict";
    await s.createBranch(branch, s.headHash!, true);
    await commitFile("1\ntwo-other\n3\n", "상대 쪽");
    await s.checkout(s.localBranches.find((x) => x.name === base)!);
    await commitFile("1\ntwo-main\n3\n", "내 쪽");
    await s.merge(branch);
    s.errorMessage = null;
    const conflicted = await until(() => s.status.conflicted.some((c) => c.path === file), 8000);
    s.openDiff({ kind: "working", change: s.status.conflicted.find((c) => c.path === file)! });
    const shown = await until(() => !!document.querySelector(".conflict-block"), 5000);
    const click = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".conflict-bar button, .conflict-block button")].find((b) => b.textContent?.trim() === text)?.click();
    click("상대 것");
    const chosen = await until(() => !!document.querySelector(".conflict-block.done"), 3000);
    click("저장하고 해결됨으로 표시");
    const resolved = await until(() => !s.status.conflicted.length && s.status.staged.some((c) => c.path === file), 8000);
    const text = ((await ipc.readText(joinPath(repo, file))) ?? "").replace(/\r\n/g, "\n");
    await s.continueOperation();
    const merged = s.repoState === "clean" && (s.entries.find((e) => !isWIP(e.commit))?.commit.parents.length ?? 0) === 2;
    s.closeDiff();
    const ok = conflicted && shown && chosen && resolved && text === "1\ntwo-other\n3\n" && merged;
    return [ok, `conflicted=${conflicted} shown=${shown} chosen=${chosen} resolved=${resolved} text=${JSON.stringify(text)} merged=${merged} error=${s.errorMessage}`];
  });

  // 되돌리기: 커밋 → 되돌리면 변경이 스테이지된 채로 돌아오고 메시지도 입력 칸에, 체크아웃 → 되돌리면 원래 브랜치
  await step("되돌리기(커밋·체크아웃)", async () => {
    const head = s.headHash;
    await ipc.writeText(joinPath(repo, "undo-test.txt"), "undo\n");
    await until(() => s.status.unstaged.some((c) => c.path === "undo-test.txt"), 8000);
    await s.stageAll();
    s.setSummary("되돌릴 커밋");
    await s.commit();
    const title = s.undoStack[s.undoStack.length - 1]?.title;
    await s.undo();
    const commitOk = s.headHash === head && s.status.staged.some((c) => c.path === "undo-test.txt") && s.summary === "되돌릴 커밋";
    await s.unstageAll();
    await ipc.remove(joinPath(repo, "undo-test.txt"));
    s.setSummary("");
    const base = s.headBranch;
    const other = s.localBranches.find((b) => !b.isCurrent);
    if (other) await s.checkout(other);
    const moved = s.headBranch !== base;
    await s.undo();
    const checkoutOk = moved && s.headBranch === base;
    return [commitOk && checkoutOk, `title=${title} commit=${commitOk} checkout=${checkoutOk} head=${s.headBranch} error=${s.errorMessage}`];
  });

  // 커밋 정리: 커밋 세 개를 만들고 가운데를 아래 커밋에 합치고 맨 위 메시지를 고친 뒤(실제 git rebase -i), 되돌리기
  await step("커밋 정리(인터랙티브 리베이스)", async () => {
    // Each UI step targets its repository even if an earlier navigation check failed.
    workspace.select(s.id);
    s.navigate("repository");
    for (const n of [1, 2, 3]) {
      await ipc.writeText(joinPath(repo, `tidy-${n}.txt`), `${n}\n`);
      await until(() => s.status.unstaged.some((c) => c.path === `tidy-${n}.txt`), 8000);
      await s.stageAll();
      s.setSummary(`정리 ${n}`);
      await s.commit();
    }
    const first = s.entries.find((e) => e.commit.subject === "정리 1")?.commit.id ?? "";
    await s.startInteractiveRebase(first);
    const opened = await until(() => document.querySelectorAll(".modal .rebase-item").length === 3, 3000);
    const plan = s.rebasePlan!;
    plan.items[0] = { ...plan.items[0], action: "reword", newMessage: "정리 3 고침 '따옴표'" };
    plan.items[1] = { ...plan.items[1], action: "squash" };
    s.sheet = null;
    s.changed();
    await s.runInteractiveRebase(plan);
    const log = (await gitRaw(["log", "-2", "--format=%s"], repo)).stdout.trim().split(/\r?\n/);
    const files = (await gitRaw(["show", "--name-only", "--format=", "HEAD~1"], repo)).stdout.trim().split(/\r?\n/);
    const tidied = log[0] === "정리 3 고침 '따옴표'" && log[1] === "정리 1" && files.join(",") === "tidy-1.txt,tidy-2.txt" && s.repoState === "clean";
    const title = s.undoStack[s.undoStack.length - 1]?.title;
    await s.undo();
    const back = (await gitRaw(["log", "-3", "--format=%s"], repo)).stdout.trim().split(/\r?\n/).join(",") === "정리 3,정리 2,정리 1";
    return [opened && tidied && title === "커밋 정리" && back, `opened=${opened} log=${log} files=${files} title=${title} back=${back} error=${s.errorMessage}`];
  });

  // 탭 우클릭 → '다른 탭 모두 닫기': 실제 화면의 탭에서 메뉴를 띄워 눌러 본다
  await step("탭 우클릭 메뉴(다른 탭 모두 닫기)", async () => {
    workspace.newTab();
    workspace.newTab();
    workspace.select(s.id);
    await until(() => document.querySelectorAll(".tabbar .tab").length === workspace.tabs.length, 3000);
    const before = workspace.tabs.length;
    const el = document.querySelectorAll(".tabbar .tab")[workspace.tabs.indexOf(s)] as HTMLElement | undefined;
    el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }));
    const shown = await until(() => [...document.querySelectorAll(".menu-item")].some((m) => m.textContent?.includes("다른 탭 모두 닫기")), 3000);
    const labels = [...document.querySelectorAll(".menu-item .label")].map((m) => m.textContent);
    ([...document.querySelectorAll(".menu-item")].find((m) => m.textContent?.includes("다른 탭 모두 닫기")) as HTMLElement | undefined)?.click();
    const closed = await until(() => workspace.tabs.length === 1 && workspace.tabs[0] === s && !!s.path, 3000);
    return [shown && closed && before >= 3, `before=${before} after=${workspace.tabs.length} menu=${labels}`];
  });

  // Pinning a tab from its menu: the tab moves in front with the pin mark, and its repository is saved as one that reopens
  await step("Pin a tab from its context menu", async () => {
    const other = workspace.newTab();
    workspace.select(s.id);
    await until(() => document.querySelectorAll(".tabbar .tab").length === workspace.tabs.length, 3000);
    const menuOn = (tab: typeof s) => {
      const el = document.querySelectorAll(".tabbar .tab")[workspace.tabs.indexOf(tab)] as HTMLElement | undefined;
      el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }));
    };
    const press = (label: string) => ([...document.querySelectorAll(".menu-item")].find((m) => m.textContent?.includes(label)) as HTMLElement | undefined)?.click();
    menuOn(s);
    const offered = await until(() => [...document.querySelectorAll(".menu-item")].some((m) => m.textContent?.includes(t("Pin tab"))), 3000);
    press(t("Pin tab"));
    const pinned = await until(() => workspace.isPinned(s) && !!document.querySelector(".tabbar .tab .tab-pin"), 3000);
    const saved = settings.get<string[]>("pinnedTabs", []).some((path) => samePath(path, s.path));
    const first = workspace.tabs[0] === s;
    menuOn(s);
    await until(() => [...document.querySelectorAll(".menu-item")].some((m) => m.textContent?.includes(t("Unpin tab"))), 3000);
    press(t("Unpin tab"));
    const unpinned = await until(() => !workspace.isPinned(s) && !document.querySelector(".tabbar .tab .tab-pin"), 3000);
    workspace.closeTab(other.id);
    return [offered && pinned && saved && first && unpinned, `offered=${offered} pinned=${pinned} saved=${saved} first=${first} unpinned=${unpinned}`];
  });

  // 저장소 메뉴의 바뀐 의존 · 의존 규칙 검사(gitch graph diff · check): 메뉴가 켜지고 페이지 · 검사 결과가 나오는지(브라우저는 열지 않는다)
  await step("바뀐 의존 · 의존 규칙 검사(gitch graph)", async () => {
    const reason = await gitch.checkGraph();
    if (reason) return [true, `앱에 든 gitch 를 쓸 수 없음 — 건너뜀 (${reason})`];
    const menus = structureGraphMenus(s).filter((m) => m !== "divider");
    const menuOk = menus.length === 3 && menus.every((m) => !m.disabled);
    const page = await gitch.graphDiff("tree", "v0.1", repo);
    const pageOk = await ipc.exists(page);
    const dir = joinPath(repo, ".gitch");
    await ipc.writeText(joinPath(repo, graphRulesFile), "[files]\nno-cycles\n");
    try {
      await s.runGraphCheck();
      const c = s.graphCheck;
      const ok = menuOk && pageOk && c?.kind === "done" && c.rules === 1 && c.result.ok;
      return [ok, `menus=${menus.map((m) => `${m.label}${m.disabled ? "(off)" : ""}`)} diff=${page} (${pageOk}) check=${JSON.stringify(c)}`];
    } finally {
      s.graphCheck = null;
      await ipc.remove(dir);
    }
  });

  // 테마: 다크·라이트로 바꾸면 화면 색과 창 제목 표시줄 테마가 따라오는지, 시스템으로 되돌리기
  await step("테마(시스템·라이트·다크)", async () => {
    const bg = () => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    const win = getCurrentWindow();
    theme.setMode("dark");
    await sleep(300);
    const dark = { attr: document.documentElement.dataset.theme, bg: bg(), win: await win.theme() };
    theme.setMode("light");
    await sleep(300);
    const light = { attr: document.documentElement.dataset.theme, bg: bg(), win: await win.theme() };
    let setErr = "";
    await win.setTheme("dark").catch((e) => (setErr = String(e)));
    theme.setMode("system");
    await sleep(200);
    const ok = dark.attr === "dark" && dark.bg === "#1e1e21" && light.attr === "light" && light.bg === "#f3f3f4" && !setErr && (dark.win === "dark" || env.os !== "windows");
    return [ok, `dark=${JSON.stringify(dark)} light=${JSON.stringify(light)} setTheme=${setErr || "ok"} system=${document.documentElement.dataset.theme}`];
  });

  await step("Switch worktrees in the same tab (terminals follow)", async () => {
    const wt = joinPath(dirname(repo), "selftest-worktree");
    await gitRaw(["worktree", "add", "-b", "selftest-worktree", wt], repo);
    await s.reload();
    const inWorktree = s.newTerminal(wt);
    const inRepo = s.newTerminal(repo);
    const tabs = workspace.tabs.length;
    await s.switchWorktree(wt);
    const switched = samePath(s.path, wt) && workspace.tabs.length === tabs && s.activeTerminal === inWorktree;
    await s.switchWorktree(repo);
    const back = samePath(s.path, repo) && s.activeTerminal === inRepo && s.terminals.includes(inWorktree);
    // the other worktree's change shows as its own row in this tab's graph, with a read-only diff
    await ipc.writeText(joinPath(wt, "from-worktree.txt"), "W\n");
    // the watcher reports it first: only worktrees that changed are read
    const row = await until(() => {
      void s.refreshWorktreeStats();
      return s.entries.some((e) => samePath(wipWorktree(e.commit) ?? "", wt));
    }, 8000);
    const file = statusFiles(s.worktreeStatus[s.worktrees.find((w) => samePath(w.path, wt))?.path ?? ""] ?? emptyStatus())[0];
    if (file) s.openDiff({ kind: "worktree", path: s.worktrees.find((w) => samePath(w.path, wt))!.path, change: file });
    const diff = !!file && (await until(() => !!s.diff?.lines.some((l) => l.kind === "added" && l.text === "W"), 5000));
    s.closeDiff();
    const detail = `path=${s.path} tabs=${workspace.tabs.length}/${tabs} terminal=${s.activeTerminal?.directory} row=${row} diff=${diff}`;
    s.closeTerminal(inWorktree);
    s.closeTerminal(inRepo);
    await gitRaw(["worktree", "remove", "--force", wt], repo);
    await gitRaw(["branch", "-D", "selftest-worktree"], repo);
    await s.reload();
    return [switched && back && row && diff, detail];
  });

  // Flows: proposal, trust, a detached run and following its events with the engine in the app, then the Flows page (this repository has no flow file, so it shows the setup hint)
  await step("Flow engine, trust, a detached run and the Flows page", async () => {
    const v = await flowEngine.version();
    if (!v || v.flowApi !== 1) return [false, `engine=${JSON.stringify(v)} path=${await flowEngine.executable()}`];
    const dir = joinPath(env.temp, `gitrochi-flow-selftest-${Date.now()}`);
    await ipc.mkdirs(joinPath(dir, ".gitch"));
    await gitRaw(["init", "-q"], dir);
    await ipc.writeText(joinPath(dir, ".gitch/flow.yml"), 'version: 1\nflows:\n  smoke:\n    nodes:\n      hello: { run: "echo hello-from-flow" }\n      after: { needs: [hello], run: "echo done" }\n');
    const fs = flowStoreFor(dir);
    await fs.refresh();
    const listed = fs.list?.flows.map((f) => f.name).join(",") === "smoke" && fs.list?.trusted === false;
    await fs.trust();
    const id = await fs.start("smoke", false, false);
    const done = await until(() => !!fs.views.get(id)?.done, 60000);
    const view = fs.views.get(id);
    const ran = view?.state === "SUCCEEDED" && view.nodes.length === 2 && view.nodes.every((n) => n.state === "PASSED") && view.nodes[0].tail.some((l) => l.includes("hello-from-flow"));
    const visual = await flowWorkspaceSelfTest(dir, id);
    s.navigate("flows");
    const panel = await until(() => document.body.innerText.includes("흐름 설정…"), 5000);
    s.navigate("repository");
    await ipc.remove(dir);
    return [listed && done && ran && panel && visual[0], `version=${v.version} listed=${listed} done=${done} state=${view?.state} nodes=${view?.nodes.map((n) => n.state)} panel=${panel} visual=${visual[0]} ${visual[1]}`];
  });

  await step("설정 화면", async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: !isMacLike(), metaKey: isMacLike(), bubbles: true }));
    const ok = await until(() => !!document.querySelector(".modal") && document.body.innerText.includes(t("Hosting accounts")), 3000);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(200);
    return [ok, ""];
  });

  await step("No uncaught errors and the app still renders", async () => {
    const alive = !!document.querySelector(".repo");
    const uncaught = selfTestRecorder()?.errors ?? [];
    return [uncaught.length === 0 && alive, `alive=${alive} ${uncaught.slice(0, 3).join(" | ")}`];
  });

  // 화면 캡처용: 그래프 + 터미널이 보이는 상태로 둔다
  s.navigate("repository");
  s.select({ kind: "commit", sha: s.headHash! });
  await selfTestRecorder()?.finish(checks);
  if (env.selftestOpen) window.dispatchEvent(new CustomEvent("gitrochi-open-settings", { detail: env.selftestOpen }));
  return true;
}

function isMacLike() {
  return env.os === "macos";
}

function bufferText(term: import("@xterm/xterm").Terminal) {
  const b = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n");
}
