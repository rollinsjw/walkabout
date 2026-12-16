import AppKit
import Foundation
import Observation

/// A session that is open now, as the server reports it.
struct Session: Identifiable, Decodable {
    let id: String
    let account: String
    let name: String
    let cwd: String
    let status: String
    var reachable: Bool
    let terminal: Bool
    let connected: Bool

    var settingsFile: String { cwd + "/.claude/settings.local.json" }
}

/// One place the hooks can be switched on: an account's settings, or one project folder's.
struct Target: Identifiable, Hashable {
    let file: String
    let title: String
    var id: String { file }
}

@Observable @MainActor
final class Model {
    var running = false
    var serviceInstalled = false
    var link: String?
    var accounts: [Target] = []
    var folders: [Target] = []
    var connected: Set<String> = []
    var message = ""
    var pairingCode = ""
    var sessions: [Session] = []

    // Written into Info.plist by build.sh.
    private let repo = Bundle.main.object(forInfoDictionaryKey: "WalkaboutRepo") as? String ?? ""
    private let node = Bundle.main.object(forInfoDictionaryKey: "WalkaboutNode") as? String ?? ""
    private let port = 5190
    private let label = "io.github.walkabout.server"
    private let home = FileManager.default.homeDirectoryForCurrentUser.path
    private var state: String { home + "/.walkabout" }
    private var plist: String { home + "/Library/LaunchAgents/\(label).plist" }

    init() {
        Task {
            while true {
                await refresh()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    func refresh() async {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/")!)
        request.timeoutInterval = 2
        running = (try? await URLSession.shared.data(for: request)) != nil
        serviceInstalled = FileManager.default.fileExists(atPath: plist)
        loadTargets()
        link = pairingLink()
        sessions = await openSessions()
    }

    private func loadTargets() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: home)) ?? []
        accounts = names
            .filter { $0 == ".claude" || ($0.hasPrefix(".claude-") && FileManager.default.fileExists(atPath: "\(home)/\($0)/projects")) }
            .sorted()
            .map { Target(file: "\(home)/\($0)/settings.json", title: $0 == ".claude" ? "default" : String($0.dropFirst(8))) }

        let data = FileManager.default.contents(atPath: state + "/installed.json") ?? Data()
        let installed = (try? JSONDecoder().decode([String].self, from: data)) ?? []
        var files = Set(UserDefaults.standard.stringArray(forKey: "folders") ?? [])
        files.formUnion(installed.filter { $0.hasSuffix("settings.local.json") })
        UserDefaults.standard.set(Array(files), forKey: "folders")
        folders = files.sorted().map {
            Target(file: $0, title: URL(fileURLWithPath: $0).deletingLastPathComponent().deletingLastPathComponent().lastPathComponent)
        }

        connected = Set((accounts + folders).map(\.file).filter {
            (try? String(contentsOfFile: $0, encoding: .utf8))?.contains("/bin/hook.mjs") == true
        })
    }

    func setConnected(_ target: Target, _ on: Bool) {
        let result = run(node, [repo + "/bin/hooks.mjs", on ? "add" : "remove", target.file])
        message = result.status == 0 ? "" : "Could not change \(target.title): \(result.error)"
        loadTargets()
        Task { sessions = await openSessions() }
    }

    func addFolder(_ path: String) {
        setConnected(Target(file: path + "/.claude/settings.local.json", title: path), true)
    }

    /// The https address in front of the server, if set in config.json.
    private func configuredURL() -> String? {
        guard let data = FileManager.default.contents(atPath: state + "/config.json"),
              let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return config["url"] as? String
    }

    /// A six-digit code to type on the phone, good for five minutes.
    func newPairingCode() async {
        struct Reply: Decodable { let code: String }
        guard let token = try? String(contentsOfFile: state + "/token", encoding: .utf8),
              let url = URL(string: "http://127.0.0.1:\(port)/api/pairing-code") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer " + token.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "Authorization")
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let reply = try? JSONDecoder().decode(Reply.self, from: data) else {
            message = "Start the server first."
            return
        }
        pairingCode = reply.code
    }

    private func openSessions() async -> [Session] {
        struct Reply: Decodable { let sessions: [Session] }
        guard let token = try? String(contentsOfFile: state + "/token", encoding: .utf8),
              let url = URL(string: "http://127.0.0.1:\(port)/api/sessions?quiet=1") else { return [] }
        var request = URLRequest(url: url)
        request.timeoutInterval = 3
        request.setValue("Bearer " + token.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "Authorization")
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let reply = try? JSONDecoder().decode(Reply.self, from: data) else { return [] }
        return reply.sessions.filter { $0.status != "closed" }.sorted { ($0.account, $0.name) < ($1.account, $1.name) }
    }

    /// Opens a Terminal window running a new Claude Code session.
    func newSession(folder: String, account: Target?, firstMessage: String) {
        func quoted(_ text: String) -> String { "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'" }
        // The default account is what Claude Code uses when the variable is not set at all.
        var setAccount = "unset CLAUDE_CONFIG_DIR"
        if let account, account.title != "default" {
            setAccount = "export CLAUDE_CONFIG_DIR=" + quoted(URL(fileURLWithPath: account.file).deletingLastPathComponent().path)
        }
        if !(account.map { connected.contains($0.file) } ?? false) {
            addFolder(folder)
        }
        // A first turn is what makes the session reachable from the glasses.
        let prompt = firstMessage.isEmpty ? "Say you are ready, in one short line." : firstMessage
        // Inside tmux, the glasses can type into it: what you say counts as you.
        let name = "walkabout-\(UUID().uuidString.prefix(4).lowercased())"
        let script = """
        #!/bin/zsh -il
        rm -f "$0"
        cd \(quoted(folder)) || exit 1
        \(setAccount)
        prompt=\(quoted(prompt))
        claude=$(command -v claude)
        tmux=$(command -v tmux)
        if [[ -z "$tmux" ]]; then exec "$claude" "$prompt"; fi
        # tmux keeps the environment it first started with, so the account is passed in the command.
        if [[ -n "${CLAUDE_CONFIG_DIR:-}" ]]; then account=(env "CLAUDE_CONFIG_DIR=$CLAUDE_CONFIG_DIR"); else account=(env -u CLAUDE_CONFIG_DIR); fi
        exec "$tmux" new-session -s \(name) -c "$PWD" "${(j: :)${(@q)account}} ${(q)claude} ${(q)prompt}"
        """
        let file = state + "/new-session-\(UUID().uuidString.prefix(8)).command"
        do {
            try script.write(toFile: file, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file)
        } catch {
            message = "Could not prepare the new session."
            return
        }
        if !NSWorkspace.shared.open(URL(fileURLWithPath: file)) { message = "Could not open Terminal." }
    }

    private func tailscaleAddress() -> String? {
        for bin in ["/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
        where FileManager.default.isExecutableFile(atPath: bin) {
            let result = run(bin, ["ip", "-4"])
            if result.status == 0, let first = result.output.split(separator: "\n").first { return String(first) }
        }
        return nil
    }

    private func pairingLink() -> String? {
        guard let token = try? String(contentsOfFile: state + "/token", encoding: .utf8),
              let url = configuredURL() ?? tailscaleAddress().map({ "http://\($0):\(port)" }) else { return nil }
        return "\(url)/#\(token.trimmingCharacters(in: .whitespacesAndNewlines))"
    }

    /// Runs the server under launchd, so it starts at login and comes back if it stops.
    func startService() async {
        let agent: [String: Any] = [
            "Label": label,
            "ProgramArguments": [node, repo + "/server.mjs"],
            "WorkingDirectory": repo,
            "RunAtLoad": true,
            "KeepAlive": true,
            "AbandonProcessGroup": true,
            "StandardOutPath": state + "/server.log",
            "StandardErrorPath": state + "/server.log",
        ]
        do {
            try FileManager.default.createDirectory(atPath: state, withIntermediateDirectories: true)
            try FileManager.default.createDirectory(atPath: home + "/Library/LaunchAgents", withIntermediateDirectories: true)
            try PropertyListSerialization.data(fromPropertyList: agent, format: .xml, options: 0)
                .write(to: URL(fileURLWithPath: plist))
        } catch {
            message = "Could not write the login item."
            return
        }
        _ = run("/bin/launchctl", ["bootout", "gui/\(getuid())/\(label)"])
        stopStrayServer()
        try? await Task.sleep(for: .seconds(1))
        let result = run("/bin/launchctl", ["bootstrap", "gui/\(getuid())", plist])
        message = result.status == 0 ? "" : "Could not start the server."
        try? await Task.sleep(for: .seconds(1))
        await refresh()
    }

    func stopService() async {
        _ = run("/bin/launchctl", ["bootout", "gui/\(getuid())/\(label)"])
        try? FileManager.default.removeItem(atPath: plist)
        stopStrayServer()
        try? await Task.sleep(for: .seconds(1))
        await refresh()
    }

    /// A server started from a terminal holds the port. Only a walkabout server is stopped.
    private func stopStrayServer() {
        let pids = run("/usr/sbin/lsof", ["-nP", "-tiTCP:\(port)", "-sTCP:LISTEN"]).output.split(separator: "\n")
        for pid in pids {
            if run("/bin/ps", ["-o", "command=", "-p", String(pid)]).output.contains("server.mjs"), let number = Int32(pid) {
                kill(number, SIGTERM)
            }
        }
    }

    private func run(_ path: String, _ arguments: [String]) -> (status: Int32, output: String, error: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        let errors = Pipe()
        process.standardError = errors
        do { try process.run() } catch { return (-1, "", error.localizedDescription) }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let failure = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        let reason = failure.split(separator: "\n").first { $0.contains("Error") } ?? ""
        return (process.terminationStatus, String(decoding: data, as: UTF8.self), String(reason.prefix(120)))
    }
}
