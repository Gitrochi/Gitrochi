import Foundation

/// What files that changed on disk mean for a repository: how much of it to read again, and which of its other
/// worktrees changed. (Windows: repositoryChange)
struct RepositoryChange: Equatable {
    /// Where the repository keeps its files, as git prints the paths
    struct Place {
        struct Other {
            let path: String
            var branch: String?
            var isMain = false
        }

        let root: String
        let gitDir: String
        /// The .git folder every worktree shares; the same as gitDir in the main worktree
        let commonDir: String
        /// The other worktrees; one may sit inside this one or around it
        var others: [Other] = []
    }

    var read: ReadKind?
    /// The index, HEAD or a ref moved, so a commit made now may hold something else
    var snapshot = false
    var worktrees: Set<String> = []

    /// `ownIndex`: the index is as the app itself last wrote it, so it brings nothing new.
    init(_ paths: [String], in place: Place, ownIndex: () -> Bool = { false }) {
        // the longest first, because one folder may hold another
        let folders = ([(place.root, nil)] + place.others.map { ($0.path, $0.path) }).sorted { $0.0.count > $1.0.count }
        for path in paths {
            if let rel = Self.inside(place.gitDir, path) {
                add(git: rel, own: true, in: place, ownIndex: ownIndex)
            } else if let rel = Self.inside(place.commonDir, path) {
                add(git: rel, own: false, in: place, ownIndex: ownIndex)
            } else if let other = folders.first(where: { Self.inside($0.0, path) != nil })?.1 {
                worktrees.insert(other)
            } else {
                needs(.status)
            }
        }
    }

    private mutating func needs(_ kind: ReadKind) { read = max(read ?? kind, kind) }

    private static func inside(_ folder: String, _ path: String) -> Substring? {
        guard path.hasPrefix(folder) else { return nil }
        let rest = path.dropFirst(folder.count)
        if rest.isEmpty { return rest }
        return rest.first == "/" ? rest.dropFirst() : nil
    }

    private mutating func add(git rel: Substring, own: Bool, in place: Place, ownIndex: () -> Bool) {
        // gitrochi/ holds the repository index, which syncs after reloads: watching it would loop
        if rel.isEmpty || rel.hasPrefix("objects") || rel.hasPrefix("logs/") || rel.hasSuffix(".lock") || rel.hasPrefix("lfs/")
            || rel.hasPrefix("gitrochi/") || rel == "worktrees" { return }
        let main = place.others.first(where: \.isMain)?.path
        if rel.hasPrefix("worktrees/") {
            // another worktree's own HEAD and index
            let parts = rel.split(separator: "/", maxSplits: 2)
            let name = parts.count > 1 ? parts[1] : ""
            // git names the folder after the worktree's, unless that name was taken or the worktree moved
            let named = place.others.filter { !$0.isMain && $0.path.hasSuffix("/" + name) }
            worktrees.formUnion((named.isEmpty ? place.others : named).map(\.path))
            // the list of worktrees shows each one's HEAD, and gains and loses them with these files
            if parts.count > 2, ["HEAD", "gitdir", "locked"].contains(parts[2]) { needs(.full) }
        } else if rel == "index" {
            if own {
                if ownIndex() { return }
                snapshot = true
                needs(.status)
            } else if let main {
                worktrees.insert(main)
            }
        } else {
            needs(.full)
            if rel == "HEAD" {
                snapshot = true
                if !own, let main { worktrees.insert(main) }
            } else if rel.hasPrefix("refs/heads/") {
                snapshot = true
                let branch = rel.dropFirst("refs/heads/".count)
                worktrees.formUnion(place.others.filter { $0.branch.map { branch == $0 } ?? false }.map(\.path))
            } else if rel.hasPrefix("refs/") || rel == "packed-refs" {
                // every worktree is compared with its branch on the server
                snapshot = true
                worktrees.formUnion(place.others.map(\.path))
            }
        }
    }
}
