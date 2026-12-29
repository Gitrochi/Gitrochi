#!/usr/bin/env bash
# How the app reads a repository with many changes: one read at a time, line counts only for rows on screen, and only
# the worktrees that changed. Uses no repository, account or setting.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TASK_TMP="$(mktemp -d)"
trap 'rm -rf "$TASK_TMP"' EXIT
cat > "$TASK_TMP/main.swift" <<'SWIFT'
import Foundation

enum TestTool { case git }
final class ToolPaths {
    static let shared = ToolPaths()
    func get(_ tool: TestTool) -> String? { nil }
}
extension String { var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) } }
enum ChangeKind { case modified, untracked, renamed }
struct FileChange: Hashable {
    let path: String
    var oldPath: String? = nil
    var kind: ChangeKind = .modified
    var id: String { "w:" + path }
    var paths: [String] { [oldPath, path].compactMap { $0 } }
}

/// Stands in for the store: remembers how the queue ran its reads
@MainActor final class Log {
    var started: [ReadQueue.Request] = []
    var completed: [ReadKind] = []
    var active = 0, mostActive = 0, idle = 0
    /// A read goes on until it may finish or is stopped, so no check depends on how fast the computer is
    var mayFinish = false

    func reading(_ count: Int) async {
        while started.count < count { try? await Task.sleep(for: .milliseconds(1)) }
    }
}

@main struct RepositoryReadTests {
    @MainActor static func main() async throws {
        var checks = 0
        func check(_ value: @autoclosure () -> Bool, _ message: String) {
            precondition(value(), message)
            checks += 1
        }

        // one read at a time
        let log = Log()
        let queue = ReadQueue(read: { request in
            log.started.append(request)
            log.active += 1
            log.mostActive = max(log.mostActive, log.active)
            while !log.mayFinish, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(1)) }
            log.active -= 1
            if !Task.isCancelled { log.completed.append(request.kind) }
        }, idle: { log.idle += 1 })
        await withTaskGroup(of: Void.self) { group in
            for i in 1...6 {
                group.addTask { await queue.run(.full, quiet: true) }
                await log.reading(i)
            }
            log.mayFinish = true
        }
        check(log.mostActive == 1, "Two reads of one repository ran at the same time")
        check(log.completed == [.full], "An outdated read finished: \(log.completed)")
        check(!queue.isReading && log.idle == 1, "The queue isn't idle after its last read")

        // a newer request takes over what the stopped one was asked for
        log.started = []; log.completed = []; log.mayFinish = false
        async let shown: Void = queue.run(.full, quiet: false)
        await log.reading(1)
        async let status: Void = queue.run(.status, quiet: true)
        await log.reading(2)
        log.mayFinish = true
        _ = await (shown, status)
        check(log.started.last == .init(kind: .full, quiet: false), "The full read or its error was lost")
        check(log.completed == [.full], "The caller returned before the repository was read")

        log.started = []; log.completed = []; log.mayFinish = false
        async let closing: Void = queue.run(.full, quiet: true)
        await log.reading(1)
        queue.cancel()
        await closing
        check(log.completed.isEmpty && !queue.isReading, "A closed repository was still read")

        // the pause after a slow read
        check(ReadQueue.delay(took: .zero, since: nil) == .milliseconds(500), "The first change waits half a second")
        check(ReadQueue.delay(took: .milliseconds(100), since: .zero) == .milliseconds(500), "A fast repository waits longer than before")
        check(ReadQueue.delay(took: .seconds(2), since: .seconds(1)) == .seconds(5), "A slow repository doesn't rest")
        check(ReadQueue.delay(took: .seconds(60), since: .zero) == .seconds(10), "The pause has no limit")

        // cancelling a read ends its program; without stopOnCancel it runs to its end
        let folder = FileManager.default.temporaryDirectory
        let clock = ContinuousClock()
        var began = clock.now
        let stopped = Task { try await Shell.run("/bin/sleep", ["20"], cwd: folder, stopOnCancel: true) }
        try await Task.sleep(for: .milliseconds(100))
        stopped.cancel()
        if case .success = await stopped.result { check(false, "A cancelled read returned a result") }
        check(clock.now - began < .seconds(5), "The program outlived its read")
        began = clock.now
        let kept = Task { try await Shell.run("/bin/sleep", ["0.4"], cwd: folder) }
        kept.cancel()
        let result = try await kept.value
        check(result.status == 0 && clock.now - began > .milliseconds(350), "A command that isn't a read was stopped")

        // line counts
        var rows = LineStatRequests()
        rows.show(FileChange(path: "b.swift"))
        rows.show(FileChange(path: "a.swift", oldPath: "old.swift", kind: .renamed))
        rows.show(FileChange(path: "new.swift", kind: .untracked))
        rows.show(FileChange(path: "gone.swift"))
        rows.hide(FileChange(path: "gone.swift"))
        check(rows.take().map(\.path) == ["a.swift", "b.swift"], "Files without a row, or that git doesn't track, are counted")
        check(rows.take().isEmpty, "A file is counted twice after one status read")
        rows.invalidate()
        check(rows.take().count == 2, "A new status read doesn't count the rows again")
        rows = LineStatRequests()
        for i in 0..<250 { rows.show(FileChange(path: "file-\(i)")) }
        check([rows.take().count, rows.take().count, rows.take().count, rows.take().count] == [100, 100, 50, 0], "Batches are not limited")
        rows = LineStatRequests()
        for i in 0..<100 { rows.show(FileChange(path: String(repeating: "x", count: 250) + "\(i)")) }
        check(rows.take().count < 50, "Long paths don't fit a Windows command line")

        // other worktrees
        var worktrees = WorktreeChecks()
        check(worktrees.due(["/a", "/b"], now: 0) == ["/a", "/b"], "A worktree that was never read isn't due")
        for path in ["/a", "/b"] { worktrees.started(path); worktrees.finished(path, took: path == "/a" ? 0.1 : 3, now: 1) }
        check(worktrees.due(["/a", "/b"], now: 6).isEmpty, "An unchanged worktree is read again")
        worktrees.changed(["/a", "/b"])
        check(worktrees.due(["/a", "/b"], now: 6) == ["/a"], "A slow worktree is read as often as a fast one")
        check(worktrees.due(["/a", "/b"], now: 31) == ["/a", "/b"], "A slow worktree's change is lost")
        worktrees.started("/a"); worktrees.changed(["/a"]); worktrees.finished("/a", took: 0.1, now: 32)
        check(worktrees.due(["/a"], now: 40) == ["/a"], "A change during a read is lost")
        worktrees.started("/a"); worktrees.finished("/a", took: 0.1, now: 41)
        check(worktrees.due(["/a"], now: 101) == ["/a"], "A missed change is never found")

        // what a changed file means
        let place = RepositoryChange.Place(root: "/r", gitDir: "/r/.git", commonDir: "/r/.git", others: [
            .init(path: "/r/.claude/worktrees/task", branch: "agent/task"), .init(path: "/w/other", branch: "other"),
        ])
        func change(_ paths: String..., in place: RepositoryChange.Place, ownIndex: Bool = false) -> RepositoryChange {
            RepositoryChange(paths, in: place, ownIndex: { ownIndex })
        }
        var c = change("/r/src/a.swift", "/r/.git/objects/ab/cd", in: place)
        check(c.read == .status && c.worktrees.isEmpty && !c.snapshot, "A saved file needs the status")
        c = change("/r/.claude/worktrees/task/a.swift", in: place)
        check(c.read == nil && c.worktrees == ["/r/.claude/worktrees/task"], "A worktree inside the repository reads the repository again")
        c = change("/w/other/src", in: place)
        check(c.read == nil && c.worktrees == ["/w/other"], "A worktree elsewhere isn't recognised")
        c = change("/w/other-2/a", in: place)
        check(c.worktrees.isEmpty, "A folder whose name only starts the same counts as the worktree")
        c = change("/r/.git/worktrees/task/index", in: place)
        check(c.read == nil && c.worktrees == ["/r/.claude/worktrees/task"], "Staging in another worktree reads the repository again")
        c = change("/r/.git/worktrees/task1/index", in: place)
        check(c.worktrees.count == 2, "A worktree under another name is missed")
        check(change("/r/.git/worktrees/task/HEAD", in: place).read == .full, "A switched worktree isn't shown")
        c = change("/r/.git/refs/heads/agent/task", in: place)
        check(c.read == .full && c.snapshot && c.worktrees == ["/r/.claude/worktrees/task"], "A commit in a worktree")
        check(change("/r/.git/refs/remotes/origin/main", in: place).worktrees.count == 2, "A fetch changes what every worktree is behind")
        c = change("/r/.git/index", in: place)
        check(c.read == .status && c.snapshot, "Staging needs the status")
        check(change("/r/.git/index", in: place, ownIndex: true) == change(in: place), "The app reads its own index write")
        check(change("/r/.git/index.lock", "/r/.git/gitrochi/index.sqlite", "/r/.git/logs/HEAD", in: place).read == nil, "Git's own files start a read")

        let linked = RepositoryChange.Place(root: "/r/.claude/worktrees/task", gitDir: "/r/.git/worktrees/task", commonDir: "/r/.git", others: [
            .init(path: "/r", branch: "main", isMain: true),
        ])
        check(change("/r/.claude/worktrees/task/a.swift", in: linked).read == .status, "A file of a worktree inside another one")
        check(change("/r/.git/worktrees/task/index", in: linked).read == .status, "Staging in this worktree")
        c = change("/r/.git/index", "/r/b.swift", in: linked)
        check(c.read == nil && c.worktrees == ["/r"], "Staging in the main worktree reads this one again")
        print("Repository reads: \(checks) checks passed")
    }
}
SWIFT
CORE="$ROOT/Sources/Core"
swiftc -parse-as-library "$CORE/Git.swift" "$CORE/ReadQueue.swift" "$CORE/LineStatRequests.swift" "$CORE/WorktreeChecks.swift" \
  "$CORE/RepositoryChange.swift" "$TASK_TMP/main.swift" -o "$TASK_TMP/repository-reads"
"$TASK_TMP/repository-reads"
