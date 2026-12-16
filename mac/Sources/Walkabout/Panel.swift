import AppKit
import CoreImage.CIFilterBuiltins
import ServiceManagement
import SwiftUI

struct Panel: View {
    @Bindable var model: Model
    @Environment(\.openWindow) private var openWindow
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
            Button("Pairing code") { Task { await model.newPairingCode() } }
                .disabled(!model.running)
            if !model.pairingCode.isEmpty {
                Text(model.pairingCode).font(.system(size: 34, weight: .semibold, design: .monospaced))
                Text("Type it on your phone within 5 minutes.").font(.caption).foregroundStyle(.secondary)
            }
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
                Image(nsImage: code).interpolation(.none).resizable().frame(width: 260, height: 260)
                    .padding(10).background(.white)
            }
            Divider()
            Button("Sessions and folders…") {
                openWindow(id: "setup")
                NSApp.activate(ignoringOtherApps: true)
            }
            if !model.message.isEmpty {
                Text(model.message).font(.caption).foregroundStyle(.secondary)
            }
            Divider()
            Button("Quit menu (server keeps running)") { NSApp.terminate(nil) }
        }
        .padding(14)
        .frame(width: 300)
    }

    private func qr(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        guard let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: output.extent.width, height: output.extent.height))
    }
}
