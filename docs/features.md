# Usage, features and development

The long version of the [README](../README.md): how to get started, every feature, and how the apps are built.

## Screens

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/workspace-dark.jpg">
  <img src="images/workspace-light.jpg" alt="Gitrochi repository workspace with current navigation, graph and commit details; Windows components with example data">
</picture>

The current Windows interface is rendered from production components in a browser with example data. This is not a native Windows desktop capture. The [Flows guide](flow/README.md#visual-workspace-and-scripts) links additional feature screenshots and their verification scope.

## Usage

### First time

You can browse the navigation before connecting an account; the pages that need a repository are disabled until one is open, and Home opens, clones or creates one. Local history, staging and commits use system Git and do not require a GitHub/GitLab API login. To configure Git author and SSH details, open **Get started with a Git account** on the welcome screen (Windows: **Set up a Git account · Get started with gitch**) or **Settings › CLI**. gitch ships with the app; there is nothing extra to download.

1. **Sign in to GitHub in the browser** connects the account you approve in your default browser and fills in your user name and email. It needs the official [GitHub CLI](https://cli.github.com/); if it is missing, the app opens the download instructions. For a company GitLab, enter the server address and account details yourself.
2. Check and save the account details, then prepare an SSH key: create a dedicated key in the app or use an existing one. On GitHub, **Register the public key and connect** registers it and checks the connection in one go. The **?** next to the SSH port explains the default 22 and company server settings.
3. Open a repository and work. To use the commands in a terminal too, choose **Also use in the terminal**; the app shows which files it will touch before it changes global settings.

**Getting started · Command help** explains `gitch add` (add an account), `gitch g` (structure graph), `gitch app` (open the app) and the rest, and where to find each one in the app. The structure graph works before any account is set up. The result of the setup check and SSH connection problems are shown in the app as well.

1. **Open a repository** — the folder button (⌘O / Ctrl+O) or clone (⇧⌘O); several repositories open as tabs (⌘T).
2. **Look around the graph** — click a commit for its details on the right, a file for its diff. Click a branch on the left to jump to its commit, double-click to check it out.
3. **Commit** — pick **Uncommitted changes** at the top, stage files, write a summary or press **Write with AI**, then ⌘↩.
4. **Work with branches** — drag a branch label onto another commit or branch for the merge · rebase · fast-forward menu. Right-click a commit for cherry-pick · revert · reset · tag.
5. **Push and pull requests** — review the account, destination and outgoing changes before confirming Push, then create a PR/MR from the requests view. A required Push during PR creation uses the same review. Connect GitHub or self-hosted GitLab from the account controls or Settings (⌘,) › Accounts.
6. **CI/CD** — open **Actions** for GitHub or **Pipelines** for GitLab. Select a run for its jobs and logs; use the run controls or trigger a new workflow/pipeline.
7. **Flows** — open **Flows** under **Tools**, set up or import a flow, then edit its YAML in **Code** and inspect its dependency diagram. Review command trust before running; use history and step output to inspect results. Details: [flow/README.md](flow/README.md).

| Action | macOS | Windows |
|---|---|---|
| New tab · close tab | ⌘T · ⌘W | Ctrl+T · Ctrl+W (right-click a tab: close the others) |
| Search commits · next result | ⌘F · ⌘G | Ctrl+F · F3 |
| Commit | ⌘↩ | Ctrl+Enter |
| Undo the last operation | ⌥⌘Z | Ctrl+Z (outside a text field) |
| Refresh | ⌘R | F5 |
| Show terminal · new terminal | ⌃\` · ⌃⇧\` | Ctrl+\` · Ctrl+Shift+\` |
| Settings | ⌘, | Ctrl+, |

## Features in detail

<details>
<summary><b>Graph · branches · commits</b></summary>

- **Commit graph**: every branch in its lane color, merges and forks as curves, rows drawn as lane bands like GitKraken. The "Branch / Tag" column on the left (local and remote branches of the same name as one label, the current branch ✓), an "Uncommitted changes" row at the top and one for each other worktree, author pictures on the commit nodes (GitHub · self-hosted GitLab · Gravatar, initials otherwise), CI status per commit, a **local** mark on commits that are not pushed yet
- **Filtering**: hide branches and tags (**Hide from graph**), pin branches, remote branches and tags to the top of their list in the sidebar (**Pin to top**), show only the current branch (remembered per repository)
- **Sidebar**: local branches (↑/↓), remote branches per remote, tags, stashes. Click = jump to the commit, double-click = check out, right-click = merge · rebase · new branch · push · delete
- **Working copy**: stage and unstage (per file, per folder or all), discard, commit, amend, list or folder-tree view
- **Line and hunk staging**: stage, unstage or discard each hunk of a diff; click changed lines (Shift for a range) to take only those
- **Commit details · diff**: message (Markdown), author, jump to the parents, changed files → unified or side-by-side, word-level highlighting, ignore whitespace, wrap long lines, before/after image comparison, rename and mode changes, CRLF files as they are
- **File history · blame**: the commits that changed a file with their changes, and who changed each line when (older lines fade)
- **Syntax colours · file type icons**: diffs, blame, file history, the Code page and terminal file previews colour code by language, in the colours of VS Code's Light+ and Dark+ themes. Changed-file lists, the Code page's file tree and **Quick open** show an icon for each file's type
- **Right-click a commit**: create a branch or tag, check out (detached HEAD), cherry-pick, revert, reset (soft/mixed/hard), **Tidy commits from here** (interactive rebase: squash · reorder · reword · drop)
- **Drag and drop**: a branch onto a branch or commit → merge · rebase · fast-forward; a commit onto a branch → cherry-pick
- **Toolbar**: Fetch, Pull (default/ff-only/merge/rebase), Push (sets the upstream, force-with-lease), new branch, Stash/Pop
- **Operations in progress**: a banner for merge, rebase and cherry-pick conflicts (abort/continue), a **conflict-resolution screen** (per block: mine · theirs · both · edit by hand; a whole file from one side)
- **Undo**: the last operation — commit, merge, rebase, checkout, branch deletion … — in one step (refused if the repository changed since)
- **Commit search**: subject, author, SHA and branch, plus the message body, file paths and code changes (-G). Hits are highlighted, and results outside the loaded graph can be fetched
- **Worktrees**: list, new worktree (new or existing branch, default location `<repo>-worktrees/<branch>`), remove and prune, open a worktree in the same tab like GitKraken, see which branch another worktree uses

</details>

<details>
<summary><b>AI · rules · split commits</b></summary>

- **Writes**: commit messages, commit descriptions, PR/MR titles and bodies
- **Your choice of AI**: Claude Code · Codex (ChatGPT login) · Gemini CLI (this machine's login, tools off, text only), Claude API · ChatGPT API · Gemini API (keys), OpenAI-compatible servers (Ollama · LM Studio · OpenRouter …). APIs fetch the account's model list
- **Rules** (Settings › Rules): shared rules plus rules for commit messages, commit descriptions and PR descriptions (for example `the prefix is one of Feature, Fix, Hotfix`), buttons for frequent rules, a different AI per feature
- **Split commits**: the AI proposes a plan that groups the changed files by topic; edit the messages and files, then commit them one after another

</details>

<details>
<summary><b>GitHub · GitLab · CI/CD</b></summary>

- **Accounts**: tokens (macOS Keychain / Windows Credential Manager); GitHub can take over the `gh` login, GitLab takes a self-hosted address
- **Connect to gitch…** (Settings › Accounts, an account's ⋯ menu): sets up a gitch account from a saved GitHub or GitLab sign-in. It fills in the name, server and commit email, suggests a folder rule from an open repository of that server, then creates an SSH key if there is none, registers the public key with the same sign-in and checks the connection. When the token may not add keys, it names the missing permission and leaves the public key to copy
- **PRs/MRs**: open list and details, review in the app (conversation · line comments · write comments · approve · request changes, diff of the changed files, Markdown), check out (forks as `pr/<number>` · `mr/<number>`), create from the current branch (pushes first if needed, draft, preview tab), search your repositories in the clone window
- **HTTPS auth**: push, pull and clone with the connected token (an existing keychain or credential helper wins). A credential prompt fails instead of hanging (`GIT_TERMINAL_PROMPT=0`)
- **Actions / Pipelines page**: GitHub Actions runs or GitLab pipelines, with an optional current-branch filter, grouped jobs and selected-job logs
  - run GitLab `when: manual` · `when: delayed` jobs with ▶ (the number of waiting manual jobs shows in the list)
  - rerun jobs and pipelines (GitHub: failed jobs only, too), cancel, open in the browser, show the commit
  - **Run pipeline…** / **Run workflow…**: a new GitLab pipeline (branch and variables, with the described variables from `.gitlab-ci.yml` filled in) / GitHub `workflow_dispatch` (branch and inputs)
  - run on an earlier commit: under **Commit**, keep the branch's latest commit or search its recent commits that already have a run, by message or SHA. GitLab presses or retries a job in that commit's pipeline; GitHub re-runs that commit's workflow run with its original inputs
  - run later: **When** › **Run later** takes a date and time, and **Schedule run** lists the run under **Scheduled** on the page, where it can be cancelled. Gitrochi starts it itself, so it has to be running at that time (see Background below); otherwise the run is marked **Missed** and waits for **Run now** or **Remove**. The CI files need no change
  - approve or reject deployments under GitHub environment protection rules
  - running needs the `api` scope on GitLab and Actions write access on GitHub (`repo` for classic tokens)

</details>

<details>
<summary><b>Agents · terminal · tools · more</b></summary>

- **Agents tab**: worktree cards (new, changed and deleted files, ↑↓ against the remote) with the Claude Code · Codex · Gemini CLI sessions in them and their state (working · asking permission · waiting for input · ended). Start a session (pick a worktree or create one, the task, the permission mode — up to skipping all permission checks). Sessions waiting for you come first, under **Needs you**. Sessions run in the terminal panel below the graph; their state comes from files written by hooks that Gitrochi adds with `--settings` to the sessions it starts, so your own settings and hooks stay as they are
- **Terminal**: shells in the repository folder in a panel below the graph (zsh on macOS · PowerShell/WSL on Windows). Several tabs, panes split right or down, adjustable height, keeps running while hidden; a tab whose agent is still running asks before closing. Terminals also keep running after Gitrochi quits: a small terminal host ([crates/gitrochi-terminal](../crates/gitrochi-terminal/README.md)) holds them, and opening the repository again brings their tabs back with their output. The tray (Windows) or menu bar (macOS) lists those of repositories that are not open, and **Quit and End Terminals** there ends them with the app. The panel docks under the middle column, and a tab tells its state by shape: a ring while a command runs, a dot for new output or a session waiting for you, a hollow circle once it has exited. In a narrow pane the commands fold into one menu, extra tabs go into », and the status line drops the branch, then the shell. macOS uses [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm), Windows [xterm.js](https://xtermjs.org); both draw on the GPU (Metal · WebGL) and fall back to their previous renderer where that is not available
  - **Maximize terminal**, next to **Hide terminal**, gives the panel the full height of the graph or page; **Restore terminal size** brings its own height back
  - **New browser tab** in a pane's ⋯ menu opens a web page next to the shells, with back, forward, reload, an address bar and **Open in browser**. `localhost:3000` goes to your dev server; text that is not an address is searched with the **Search engine** chosen in Settings › Tool locations (Google · DuckDuckGo · Bing · Naver)
  - **⌘-click** (Windows: **Ctrl-click**) opens what the output names. A localhost link opens in a browser tab of the panel, other links in the system browser. A file — `src/app.ts:12`, a name from `git status` or `ls`, a path with spaces, a WSL path on Windows — opens there as a preview: source code in colour, CSV and TSV as a table, JSON as a folding tree, and images, PDF, video, audio and HTML as the browser shows them (HTML without its scripts)
- **Background** (Settings › Update): closing the window quits Gitrochi unless **Keep running in the menu bar when windows are closed** (Windows: **Keep running in the system tray when the window is closed**) is on, which scheduled runs need. The menu bar or tray menu then lists the next scheduled runs, the open repositories with their terminals, and recent repositories. **Open at login** starts Gitrochi with your session
- **Tools** (Settings › Tool locations): git · Claude Code · Codex · Gemini CLI · gh · the terminal shell are found automatically; point to one with **Locate…** when they are not. Windows finds tools inside WSL too
- **gitch** (macOS · Windows, Settings › CLI): a shell tool for using several Git accounts without mixing them up ships with the app. Once installed it locks an account per repository, picks the account by folder or organization rules, and blocks the wrong author, secrets and force pushes in git hooks — in the terminal, in AI agents and in Gitrochi alike. It works with SSH remotes and with HTTPS remotes that name the account (`https://<account>@<server>/…`). The toolbar account menu shows the repository's Git identity and hosting profiles; commit and push checks remain visible in their review flows. On Windows it runs in Git for Windows' Git Bash and can be called as `gitch` from PowerShell and cmd — [tools/gitch](../tools/gitch/README.md)
  - **CLI only** (without the app): `curl -fsSL https://raw.githubusercontent.com/Gitrochi/Gitrochi/main/tools/gitch/install.sh | bash` — verifies the release's gitch by SHA-256 and puts it in `~/.local/share/gitch/gitch`. Add accounts and run `gitch install` as the installer shows; update with `gitch self-update`
  - **gitch for AI agents over MCP**: `gitch ai --mcp` registers `gitch mcp` with Claude Code (`gitch ai --no-mcp` removes it). Agents then call status, preflight, pull request and CI checks, commit, push, pull, branch, pull request creation and tests as tools, under the same account lock, hooks and push policy as the commands; force push, amend and account changes are not among them — [tool list](../tools/gitch/README.md#mcp-tools-gitch-mcp)
  - **Graphs as text**: `gitch graph --text` draws the file imports in the terminal, and `modules`, `changes` or `tree` the other relations (`gitch graph tree --text --depth 2`); `--out graph.txt` saves the same summary
  - **Structure graph workspace** (toolbar or repository menu): pick file imports, module dependencies, files that change together or the folder structure, and `gitch graph` opens an embedded offline snapshot (no account needed). The browser remains available. **Dependencies changed on this branch** compares with the fork point from the default (or a chosen) branch or tag and shows added and removed dependencies and cycles; **Check dependency rules** shows the dependencies that break `.gitch/graph.rules`. Coverage, revision and provenance explain the snapshot's scope; keyboard navigation and relationship lists accompany the graph.
- **Tabs**: native window tabs on macOS (drag a tab out into its own window), tabs inside the window on Windows. **Pin tab** in a tab's right-click menu (macOS: also in the File menu) marks its repository with a pin, and only pinned tabs open again on the next launch. Pinned tabs stay in front on Windows; on macOS they keep their place. The first launch after updating to 0.4.3 pins every tab that was open
- **Theme**: system · light · dark
- **Updates** (Settings › Update): checks for a new version at launch and once a day, and installs it when you click. **Receive beta updates** (off by default) also offers the betas that come before a release; turning it off keeps the installed beta until the next release
- **Auto refresh**: saving a file refreshes the status only; a branch or commit change refreshes the graph too (light even on large repositories)

</details>

<details>
<summary><b>Flows · tests · CI automation</b></summary>

- **Flows** (`.gitch/flow.yml`): a repository's tests, checks, services, remote CI and deployment steps assembled as blocks into a graph (`needs`), with composite blocks, sub-flows and `matrix`. The flow engine `gitch-flow` makes every verdict; the apps and gitch send the actions you take and show the results. A run's graph shows each step's command, and a failed step shows its failed tests, **Jump to first error** and the log. `gitch flow init` proposes a flow file from the test tools, package managers and runtime versions it finds by reading the files only
- **No false passes**: a test node passes only with a report written by this run, at least one executed test and an exit code that agrees with the report; a verdict that cannot be made counts as a failure
- **Same everywhere**: the **Flows** page (Workspace tools), `gitch flow run` and `gitch test` in a terminal, the pre-push gate (`gitch flow gate on`, off by default) and CI (`gitch flow run <flow> --ci`, with CI files from `gitch flow export github|gitlab|jenkins`)
- **Efficient**: only the tests a change affects (`--affected`), cached results for unchanged inputs, installs skipped while the lock file is unchanged, parallel nodes, a one-line summary for AI agents (`--summary`)
- **Docker and remote CI**: run nodes in containers (`executor: docker:<image>`), service containers and compose, fake HTTP servers with fault switches (`mock.http`); drive GitLab pipelines and manual jobs, GitHub Actions workflows, Jenkins jobs and plain HTTP CI without ever resending a trigger whose response was lost
- **Rollback and safety**: undo steps are registered before anything changes and run in reverse on failure or cancel; a failed rollback puts the environment on hold until a person releases it. A flow file runs only after a person approves its commands (AI agents cannot), records are signed, and secrets are masked
- The full guide: [flow/README.md](flow/README.md); the design and decisions: [flow/DESIGN.md](flow/DESIGN.md); what is verified: [flow-validation.md](flow-validation.md)

</details>

## Repository workspace and extended workflows

These additions are implemented in both clients. Earlier fixture-based checks and screenshots are recorded in the [review workflows](review-workflows-validation.md), [extended workflows](complete-workflows-validation.md) and [navigation workspace](navigation-workspace-validation.md) reports (Korean). They do not replace validation against your server, permissions and operating system.

### Navigation and account access

The page list includes **Home**, **Repository**, **Compare**, **Rebase**, **Code**, **Pull requests**, **Issues**, **Actions**, **Releases**, **Projects**, **Account** and **Flows**. GitLab uses **Merge requests** and **Pipelines**. Home, Issues, Releases, Projects and Account are available from the start; the pages that need a repository are disabled until one is open. Home opens or clones repositories, lists recent work, searches connected servers and presents project planning.

Repository is the three-column screen: branches, tags and stashes on the left, or worktrees and agent sessions in its **Agents** tab; the graph, diff or file history with its terminal in the middle; changes and commit details on the right. Its page list folds into an icon rail. The sidebar control and **⌘B / Ctrl+B** expand or collapse it smoothly, preserve page selection and keyboard focus, and respect the system's reduced-motion setting. Dragging the expanded sidebar edge resizes it directly; reopening restores its saved width. Each repository remembers its last page.

The toolbar's account menu lists connected hosting profiles and configured Git accounts with server labels and available photos; fetching follows avatar preferences and falls back to initials. It stays useful before a repository is open. A repository's hosting-account selection and its Git author/locked identity are shown separately. Choosing an account outside the current repository's server opens account-wide work for that account. **Account** contains Inbox, My work and Organizations/Groups; **Releases** and **Projects** remain separate pages.

GitHub browser sign-in shows preparation and approval progress. Project access is a separate permission request for the selected account. An unreadable saved credential does not mean the account was removed: allow stored access where requested, unlock the platform credential store or retry. Reconnection remains available for genuinely missing credentials. On macOS, background credential reads run off the main thread without prompting; authorization is an explicit user action.

### Git and review tools

| Tool | Entry point and behaviour |
|---|---|
| Push review | Push, branch Push and a Push required for PR/MR creation show the account, credentials, actual destination URL, branch, outgoing commits/files and gitch checks. Confirmation binds the reviewed source and destination, then verifies them again. A changed context requires a new review. Force Push uses the reviewed remote SHA as its lease. On macOS, when a GitLab server's SSH port does not answer (a network that lets only HTTPS out), the review says so and the push goes through the signed-in Google Chrome tab with the bundled gitch-browser-push, with the same checks and no force push. |
| Line comments and batch reviews | Draft comments beside diff lines, edit or delete them, and submit them together. Drafts are tied to the repository, request and head SHA. Changed heads require a fresh review; partial failures keep unsent drafts. GitHub sends a review, while GitLab publishes discussions before the approval. |
| Two-revision comparison | Compare commits, branches or tags directly or through their common ancestor. Type a revision or pick a branch or tag from the list next to each field; revisions are resolved to SHAs; reverse the direction and inspect the changed files and diff. |
| Multiple commits | Select with ⌘/Ctrl or Shift, review the order, then cherry-pick, revert or prepare squash/drop plans. The app checks the operation state, current HEAD and worktree and creates recovery refs. |
| Three-way conflict editor | Inspect mine, the editable result, theirs and the available base, with synchronized scrolling and block choices. Unresolved markers, source changes and index changes are checked before writing. |
| Recovery | Browse reflog and create a branch from an earlier point. Discarded edits are stored locally before discard; restoring the worktree and index requires the original HEAD and a clean worktree. This is bounded local recovery, not a separate backup service. |
| LFS, submodules and bisect | Repository tools detect Git LFS, manage patterns and server locks, inspect or initialize submodules at their recorded commit, and guide good/bad/skip bisect steps and return to the starting branch. Git LFS must be installed for LFS commands. |
| Line or function history | Open line history from a diff or file view, select a line range or function and a revision, and inspect up to 200 history entries and patches. Deleted lines are followed from the earlier revision. |
| Search | Commit title/body searches ignore spacing, so `release1`, `release 1` and `re lease 1` match the same text; special characters are searched literally. |
| Code and rebase | Browse tracked files and their previews; inspect the rebase target and the commits that will move. Large change lists create only the displayed rows and preserve edited state when the layout changes. |

### Hosting workspaces

PR/MR lists support state, personal/review-request scope, search and pagination. Details offer title/body/base/reviewer changes, merge, close and reopen, with fresh SHA, CI, approvals, permissions and server policy checked before merging. Issues and mentions are scoped to the selected repository and connected account; supported comments, issue state and notification-read actions are available there.

The Account page provides Inbox, My work and Organizations/Groups, with repository or explicitly selected account-wide scope for work lists. Releases and assets belong to **Releases**, and boards belong to **Projects**; Home provides planning and server repository search. GitHub Projects v2 supports items, single-select status fields and adding existing issues. GitLab boards expose their scope and label columns. Advanced project fields, project administration and unsupported GitLab column types continue in the browser. Release creation, editing, publishing and deletion follow the server's capabilities; GitHub draft/prerelease behaviour differs from GitLab's immediate publication.

### AI and local MCP

**Ask AI about changes** previews the selected diff, lines, commit or staged changes before sending anything. Follow-up questions reuse that snapshot until refreshed. An available, current dependency-impact result may be attached as context; suggested tests are not presented as executed tests.

**Repository assistant** previews status, history and tracked files, then permits bounded read-only file, history, diff and search requests from the configured AI. The read log is visible. Cancellation, a repository change or a changed AI configuration invalidates late replies. Reading does not change repository files.

The assistant also previews revision-aware screen/selection context, offers editable repository-specific task prompts, links maintained screen implementations and can apply validated graph selections. **Work validation** connects staged test suggestions to actual configured Flow evidence, explicit team hub snapshots and agent handoff reports. Local project tasks support predecessor planning and dependency views. See [connected analysis, planning, verification and limits](connected-workbench.md).

**Connect external AI with MCP…** copies and tests the current repository's local stdio configuration. It exposes status, history, diff, tracked-file reads and preflight information with argument and size limits; it does not expose arbitrary shell execution, Git writes or network tools. For commits, pushes and pull requests, agents use gitch's own server, `gitch mcp`, described under gitch above. Repository AI and MCP need Node.js 22+. See the [MCP tool list, setup and limits](../tools/gitrochi-mcp/README.md).

### Verification limits

The checked-in reports use temporary repositories and simulated services for server-dependent behaviour. Windows installation on a real device, real-server writes and live LFS locks need environment-specific verification. Local builds and unit tests do not establish that every hosting-server version or account policy is supported. Rust measurement results in [the core notes](../crates/README.md) concern selected calculations and are not a claim that every Git operation becomes faster.

## Development

<details>
<summary><b>Repository layout · build · self-test</b></summary>

```
macos/     macOS app (SwiftUI)
  Sources/App       app, windows, tabs, updates, theme
  Sources/Core      running git, parsing its output, graph layout, models, file watching
  Sources/Store     the repository screen's state (RepoStore) and its extensions per feature
  Sources/Services  GitHub, GitLab, CI/CD, AI, accounts, agents, tools, avatars
  Sources/Views     screens
  Resources/ Tools/ Vendor/SwiftTerm/  build.sh
crates/    shared Rust calculations, native static library, WASM and gitch-core CLI
windows/   Windows app (Tauri 2 + React): src-tauri (Rust), src (Feature-Sliced Design: app · pages · widgets · features · entities · shared), tests
docs/      README images, the demo repository script, the contributor docs
tools/gitch  the shell tool for several Git accounts (bash 3.2 + git, Git Bash on Windows) — ships with both apps, tests/run.sh
tools/gitch-flow  the flow engine (Rust) — ships with both apps and the CLI installer, cargo test
```

**macOS** — Swift 6 or later (Xcode or Command Line Tools) and Rust 1.88+ are required. Cargo downloads the locked dependencies for the shared core; packaged-app users do not need a Rust installation.

```sh
macos/build.sh           # macos/build/Gitrochi.app (this Mac's architecture)
macos/build.sh install   # build, then install into /Applications
macos/build.sh release   # dmg, zip and sha256 for distribution in macos/dist/ (arm64 + x86_64 universal, ad-hoc signed, update signature)
```

- Compiled directly with `swiftc`, without SwiftPM (SwiftPM does not work with some Command Line Tools). For the same reason the `ViewState` alias (`Views/Shared/Theme.swift`) stands in for the `@State` macro
- SwiftTerm is compiled once per architecture into a static library (`macos/.build/swiftterm/<arch>/`, about a minute the first time)
- `tools/gitch/gitch` goes into the app as `Contents/Resources/gitch`. Changed gitch? Run `tools/gitch/tests/run.sh`
- The flow engine `tools/gitch-flow` goes into the app as `Contents/MacOS/gitch-flow` when cargo is installed (a development build goes without it; a release needs it). Changed the engine? Run `cd tools/gitch-flow && cargo test`; the Flows screen's contract with the engine is checked by `macos/Tools/test-flow.sh`
- An Apple Development certificate on this Mac is used for signing when present (so the keychain does not ask again after every build; change it with `GITROCHI_SIGN_IDENTITY`)
- `GITROCHI_TRACE=1` prints each refresh and how long it took to standard error
- **Update signature**: `macos/Tools/updatekey.sh new` creates an Ed25519 key pair — the private key goes into the login keychain, the public key into `Info.plist` (`GitrochiUpdatePublicKey`). From then on `build.sh release` signs the zip (`<zip>.sig`, private key from `GITROCHI_UPDATE_KEY` or the keychain), and the app installs an update only when the SHA-256 and this signature match
- **Distribution**: pushing a `v*` tag makes Actions (`.github/workflows/macos.yml`) check that the tag matches the `Info.plist` version, build and sign a universal app and upload it to that tag's release (a draft if there is none), together with the standalone `gitch` and `gitch.sha256`. The app ignores drafts, so write the notes and publish to reach users

**Windows** — Node.js 22+, Rust 1.88+ and the `wasm32-unknown-unknown` target. `npm ci` prepares the shared core; run `npm run core` before invoking TypeScript or Vitest directly.

```sh
cd windows
npm ci
npx tauri build      # src-tauri/target/release/bundle/nsis/*-setup.exe
npm test            # generates the core and runs unit, Git integration and flow tests
```

- **Self-test**: run with `GITROCHI_SELFTEST=<test repository>` and the real app opens, stages, commits, branches, merges, searches, stashes, uses the terminal, credentials, tools, AI, split commits, the update signature, CI/CD, WSL, diffs, line staging, conflict resolution, commit tidying, undo, PR review, the tab menu and the theme one after another and writes down the results (fake server: `tests/mock-ai-server.mjs`). It runs on GitHub Actions' Windows runner for pull requests affecting the app, tags and manual runs; screenshot and signed-release checks are limited to tag/manual release runs (`.github/workflows/windows.yml`)
- On Windows, `tauri build` and `tauri dev` first build the flow engine (`npm run engine`, a release build of `tools/gitch-flow`) and put it in the install folder as `gitch-flow.exe`, through the Windows-only `src-tauri/tauri.windows.conf.json`. So on Windows `cargo check` also needs the engine built once (like `dist`); on other systems the app builds without it
- **Update signature**: release builds are signed with `TAURI_SIGNING_PRIVATE_KEY` (an Actions secret), and the app installs an update only after checking it against the public key in `tauri.conf.json`. The release carries `latest.json` (`windows/scripts/latest-json.mjs`)

</details>
