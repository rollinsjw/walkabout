import SwiftUI

@main
struct WalkaboutApp: App {
    @State private var model = Model()

    var body: some Scene {
        MenuBarExtra("walkabout", systemImage: model.running ? "eyeglasses" : "eyeglasses.slash") {
            Panel(model: model)
        }
        .menuBarExtraStyle(.window)

        // Lists and folder choosers need a real window: the menu closes when another panel opens.
        Window("walkabout", id: "setup") {
            SetupView(model: model)
        }
        .defaultSize(width: 520, height: 640)
    }
}
