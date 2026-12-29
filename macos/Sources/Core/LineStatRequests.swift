import Foundation

/// Which changed files get their added and removed lines counted: those with a row on screen, once after each status
/// read. Counting makes git compare whole files, so doing it for every file of a large change keeps the CPU busy for
/// numbers nobody sees. (Windows: LineStatRequests)
struct LineStatRequests {
    /// Few enough for one command line, whose length Windows limits to 32,767 characters
    static let batchFiles = 100
    static let batchCharacters = 12_000

    private var visible: [String: FileChange] = [:]
    private var counted: Set<String> = []

    mutating func show(_ change: FileChange) { visible[change.id] = change }
    mutating func hide(_ change: FileChange) { visible[change.id] = nil }

    /// The status was read again, so every count may be out of date.
    mutating func invalidate() { counted = [] }

    /// The next files to count; empty when every file on screen has been.
    mutating func take() -> [FileChange] {
        var batch: [FileChange] = []
        var characters = 0
        for change in visible.values.filter({ !counted.contains($0.id) && $0.kind != .untracked }).sorted(by: { $0.path < $1.path }) {
            characters += change.paths.reduce(0) { $0 + $1.count + 3 }
            if !batch.isEmpty, batch.count == Self.batchFiles || characters > Self.batchCharacters { break }
            batch.append(change)
            counted.insert(change.id)
        }
        return batch
    }
}
