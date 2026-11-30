import Foundation

/// GitLab over HTTPS through the signed-in Google Chrome tab, for networks that block the server's SSH port.
/// The bundled tools/gitch/gitch-browser-push does the work (gitch p --browser uses it too); the push review
/// switches to it when SSH does not answer and says so. (Windows: not available — the helper drives Chrome with AppleScript.)
enum BrowserPush {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static var helper: String? { Bundle.main.path(forResource: "gitch-browser-push", ofType: nil) }

    /// Where an SSH push URL goes and whether its port answers (at most a few seconds). nil when the helper is
    /// missing or cannot tell, which leaves the push to plain git.
    static func route(pushURL: String, in repo: URL) async -> BrowserPushRoute? {
        guard helper != nil, let r = try? await run(["route", pushURL], in: repo, timeout: 30), r.status == 0 else { return nil }
        return try? JSONDecoder().decode(BrowserPushRoute.self, from: r.data)
    }

    /// What a push of `source` to `destination` would send. Throws the helper's reason when it would refuse.
    static func plan(_ route: BrowserPushRoute, pushURL: String, remote: String, branch: String, source: String, destination: String,
                     in repo: URL, env: [String: String]) async throws -> BrowserPushPlan {
        let r = try await run(["--host", route.host, "--project", route.project, "--push-url", pushURL, "--remote", remote,
                               "plan", "--branch", branch, "--source", source, "--to", String(destination.dropFirst("refs/heads/".count))],
                              in: repo, env: env, timeout: 180)
        guard r.status == 0 else { throw failure(r) }
        do { return try JSONDecoder().decode(BrowserPushPlan.self, from: r.data) }
        catch { throw Failure(message: r.output.trimmed) }
    }

    /// Runs `gitch-browser-push` with the reviewed arguments (PushReviewPlan.browserArguments).
    static func push(_ arguments: [String], in repo: URL, env: [String: String]) async throws {
        let r = try await run(arguments, in: repo, env: env, timeout: 900)
        guard r.status == 0 else { throw failure(r) }
    }

    private static func run(_ args: [String], in repo: URL, env: [String: String] = [:], timeout: TimeInterval) async throws -> GitResult {
        guard let helper else { throw Failure(message: String(localized: "Couldn't find gitch-browser-push inside Gitrochi.")) }
        return try await Shell.run("/usr/bin/env", ["python3", helper] + args, cwd: repo,
                                   env: Gitch.environment.merging(env) { _, new in new }, timeout: timeout)
    }

    /// The helper's own words (it marks them with ✘), else everything it printed
    private static func failure(_ r: GitResult) -> Failure {
        let text = (r.stderr.trimmed.isEmpty ? r.output : r.stderr).trimmed
        return Failure(message: text.hasPrefix("✘ ") ? String(text.dropFirst(2)) : text.isEmpty ? "exit \(r.status)" : text)
    }
}
