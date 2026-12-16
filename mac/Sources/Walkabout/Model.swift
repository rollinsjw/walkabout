import Foundation
import Observation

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
        message = result.status == 0 ? "" : "Could not change \(target.title)."
        loadTargets()
    }

    func addFolder(_ path: String) {
        setConnected(Target(file: path + "/.claude/settings.local.json", title: path), true)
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
              let address = tailscaleAddress() else { return nil }
        return "http://\(address):\(port)/#\(token.trimmingCharacters(in: .whitespacesAndNewlines))"
    }

    /// Runs the server under launchd, so it starts at login and comes back if it stops.
    func startService() async {
        let agent: [String: Any] = [
            "Label": label,
            "ProgramArguments": [node, repo + "/server.mjs"],
            "WorkingDirectory": repo,
            "RunAtLoad": true,
            "KeepAlive": true,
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

    private func run(_ path: String, _ arguments: [String]) -> (status: Int32, output: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return (-1, "") }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return (process.terminationStatus, String(decoding: data, as: UTF8.self))
    }
}
