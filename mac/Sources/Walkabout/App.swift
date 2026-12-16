import SwiftUI

@main
struct WalkaboutApp: App {
    @State private var model = Model()

    var body: some Scene {
        MenuBarExtra("walkabout", systemImage: model.running ? "eyeglasses" : "eyeglasses.slash") {
            Panel(model: model)
        }
        .menuBarExtraStyle(.window)
    }
}
