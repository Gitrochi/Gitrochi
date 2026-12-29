import Foundation

/// How much of a repository a read covers; a full read includes the status.
enum ReadKind: Comparable { case status, full }

/// Reads one repository one read at a time. A newer request stops the read under way and takes over its work, so a
/// slow repository never has two reads competing for the disk and the CPU. (Windows: ReadQueue)
@MainActor final class ReadQueue {
    struct Request: Equatable {
        var kind: ReadKind
        /// A failure isn't shown: nobody asked for this read
        var quiet: Bool

        func merged(with other: Request?) -> Request {
            guard let other else { return self }
            return Request(kind: max(kind, other.kind), quiet: quiet && other.quiet)
        }
    }

    private let read: (Request) async -> Void
    private let idle: () -> Void
    private var next: Request?
    private var running: (request: Request, task: Task<Void, Never>)?
    private var loop: Task<Void, Never>?
    private var finished: ContinuousClock.Instant?
    private var took: Duration = .zero

    /// `read` runs in a task that is cancelled once a newer request makes it out of date; `idle` follows the last read.
    init(read: @escaping (Request) async -> Void, idle: @escaping () -> Void = {}) {
        self.read = read
        self.idle = idle
    }

    var isReading: Bool { loop != nil }

    /// Returns once the repository was read as it is now, by this request or a newer one.
    func run(_ kind: ReadKind, quiet: Bool) async {
        next = Request(kind: kind, quiet: quiet).merged(with: next).merged(with: running?.request)
        running?.task.cancel()
        await (loop ?? start()).value
    }

    /// Stops reading, because the repository closes or another one opens.
    func cancel() {
        next = nil
        running?.task.cancel()
    }

    private func start() -> Task<Void, Never> {
        let task = Task {
            while let request = next {
                next = nil
                let started = ContinuousClock.now
                let task = Task { await read(request) }
                running = (request, task)
                await task.value
                running = nil
                if !task.isCancelled {
                    finished = .now
                    took = .now - started
                }
            }
            loop = nil
            idle()
        }
        loop = task
        return task
    }

    /// How long a change on disk waits before it is read.
    var delay: Duration { Self.delay(took: took, since: finished.map { .now - $0 }) }

    /// Half a second for the changes that follow it, and longer after a slow read: while files keep changing,
    /// reading takes at most a quarter of the time.
    nonisolated static func delay(took: Duration, since finished: Duration?) -> Duration {
        let settle = Duration.milliseconds(500)
        guard let finished else { return settle }
        return max(settle, min(took * 3, .seconds(10)) - finished)
    }
}
