import Foundation

/// Which of the other worktrees to read again: those that changed since their last read, a slow one less often, and
/// each once a minute in case a change went unnoticed. Times are in seconds. (Windows: WorktreeChecks)
struct WorktreeChecks {
    /// How many are read at the same time
    static let parallel = 2
    static let sweep: TimeInterval = 60

    private struct Entry {
        var changed = true
        var readAt: TimeInterval?
        var took: TimeInterval = 0
    }

    private var entries: [String: Entry] = [:]

    mutating func changed(_ paths: some Sequence<String>) {
        for path in paths { entries[path, default: Entry()].changed = true }
    }

    /// The worktrees to read now, the longest unread first
    func due(_ paths: [String], now: TimeInterval) -> [String] {
        func readAt(_ path: String) -> TimeInterval { entries[path]?.readAt ?? -.infinity }
        return paths.filter { path in
            guard let entry = entries[path], let readAt = entry.readAt else { return true }
            let age = now - readAt
            return age >= Self.sweep || (entry.changed && age >= entry.took * 10)
        }.sorted { readAt($0) < readAt($1) }
    }

    /// A change from here on needs another read.
    mutating func started(_ path: String) { entries[path, default: Entry()].changed = false }

    mutating func finished(_ path: String, took: TimeInterval, now: TimeInterval) {
        entries[path, default: Entry()].readAt = now
        entries[path]?.took = took
    }
}
