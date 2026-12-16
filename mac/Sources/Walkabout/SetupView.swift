import AppKit
import SwiftUI

struct SetupView: View {
    @Bindable var model: Model
    @State private var folder = ""
    @State private var account = ""
    @State private var firstMessage = ""

    var body: some View {
        Form {
            Section("Open sessions") {
                if model.sessions.isEmpty {
                    Text(model.running ? "No open sessions." : "Start the server to see sessions.")
                        .foregroundStyle(.secondary)
                }
                ForEach(model.sessions) { session in
                    Toggle(isOn: Binding(
                        get: { session.connected },
                        set: { model.setConnected(Target(file: session.settingsFile, title: session.name), $0) }
                    )) {
                        Text(session.name).lineLimit(1)
                        Text("\(session.account) · \(session.cwd)\(note(session))").lineLimit(1).truncationMode(.middle)
                    }
                    // Switched on for the whole account: turn it off there.
                    .disabled(coveredByAccount(session))
                }
                Text("A session's switch covers every session in its folder. It can be reached after its next turn.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("New session") {
                LabeledContent("Folder") {
                    Text(folder.isEmpty ? "None" : folder).lineLimit(1).truncationMode(.middle)
                    Button("Choose…") { if let path = chooseFolder() { folder = path } }
                }
                Picker("Account", selection: $account) {
                    ForEach(model.accounts) { Text(label($0)).tag($0.file) }
                }
                TextField("First message (optional)", text: $firstMessage)
                Button("Start in Terminal") {
                    model.newSession(folder: folder, account: chosen, firstMessage: firstMessage)
                    firstMessage = ""
                }
                .disabled(folder.isEmpty)
            }

            Section("Whole accounts") {
                ForEach(model.accounts) { row($0, label($0)) }
            }

            Section("Single folders") {
                ForEach(model.folders) { row($0, $0.title) }
                Button("Add folder…") { if let path = chooseFolder() { model.addFolder(path) } }
            }

            if !model.message.isEmpty {
                Text(model.message).foregroundStyle(.red)
            }
        }
        .formStyle(.grouped)
        .frame(minWidth: 460, minHeight: 420)
        .onAppear { if account.isEmpty { account = model.accounts.first?.file ?? "" } }
    }

    private var chosen: Target? { model.accounts.first { $0.file == account } ?? model.accounts.first }

    private func label(_ account: Target) -> String {
        account.title == "default" ? "default (~/.claude)" : account.title
    }

    private func coveredByAccount(_ session: Session) -> Bool {
        // Desktop windows share the default account's settings.
        let owner = model.accounts.first { $0.title == session.account }
            ?? model.accounts.first { $0.title == "default" }
        return owner.map { model.connected.contains($0.file) } ?? false
    }

    private func note(_ session: Session) -> String {
        if session.terminal { return " · terminal, can talk as you" }
        return session.connected && !session.reachable && session.status == "idle" ? " · after its next turn" : ""
    }

    private func row(_ target: Target, _ title: String) -> some View {
        Toggle(title, isOn: Binding(
            get: { model.connected.contains(target.file) },
            set: { model.setConnected(target, $0) }
        ))
    }

    private func chooseFolder() -> String? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        return panel.runModal() == .OK ? panel.url?.path : nil
    }
}
