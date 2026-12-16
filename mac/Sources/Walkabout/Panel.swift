import AppKit
import CoreImage.CIFilterBuiltins
import ServiceManagement
import SwiftUI

struct Panel: View {
    @Bindable var model: Model
    @State private var showCode = false
    @State private var atLogin = SMAppService.mainApp.status == .enabled

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Circle().fill(model.running ? .green : .red).frame(width: 8, height: 8)
                Text(model.running ? "Server running" : "Server stopped").font(.headline)
                Spacer()
                if model.serviceInstalled {
                    Button("Stop") { Task { await model.stopService() } }
                } else {
                    Button("Keep running") { Task { await model.startService() } }
                }
            }
            Toggle("Open this menu at login", isOn: $atLogin)
                .onChange(of: atLogin) { _, on in
                    do { on ? try SMAppService.mainApp.register() : try SMAppService.mainApp.unregister() }
                    catch { model.message = "Could not change the login setting." }
                }
            Divider()
            HStack {
                Button("Copy pairing link") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(model.link ?? "", forType: .string)
                    model.message = "Copied. It holds your access token."
                }
                Button(showCode ? "Hide code" : "Show code") { showCode.toggle() }
            }
            .disabled(model.link == nil)
            if showCode, let link = model.link, let code = qr(link) {
                Image(nsImage: code).interpolation(.none).resizable().frame(width: 220, height: 220)
                    .padding(10).background(.white)
            }
            Divider()
            Text("Glasses can answer").font(.headline)
            Text("Accounts").font(.caption).foregroundStyle(.secondary)
            ForEach(model.accounts) { row($0) }
            Text("Single folders").font(.caption).foregroundStyle(.secondary)
            ForEach(model.folders) { row($0) }
            Button("Add folder…") { chooseFolder() }
            if !model.message.isEmpty {
                Text(model.message).font(.caption).foregroundStyle(.secondary)
            }
            Divider()
            Button("Quit menu (server keeps running)") { NSApp.terminate(nil) }
        }
        .padding(14)
        .frame(width: 300)
    }

    private func row(_ target: Target) -> some View {
        Toggle(target.title, isOn: Binding(
            get: { model.connected.contains(target.file) },
            set: { model.setConnected(target, $0) }
        ))
        .toggleStyle(.switch)
        .controlSize(.small)
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        NSApp.activate(ignoringOtherApps: true)
        if panel.runModal() == .OK, let url = panel.url { model.addFolder(url.path) }
    }

    private func qr(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        guard let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: output.extent.width, height: output.extent.height))
    }
}
