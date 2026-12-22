import SwiftUI

/// Loupe for iPhone: a thin native shell around the live web app on GitHub Pages.
/// The page is loaded remotely (not bundled) so it stays up to date and its origin
/// matches the precise-engine Worker's CORS allow-list.
@main
struct LoupeApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

enum Brand {
    /// --bg (dark) in src/styles.css
    static let bg = UIColor(red: 0x12 / 255, green: 0x0A / 255, blue: 0x0C / 255, alpha: 1)
    /// --surface (dark)
    static let surface = Color(red: 0x1D / 255, green: 0x11 / 255, blue: 0x14 / 255)
    /// --brass
    static let brass = Color(red: 0xC9 / 255, green: 0xA2 / 255, blue: 0x4A / 255)
    /// --on-brass
    static let onBrass = Color(red: 0x2A / 255, green: 0x1A / 255, blue: 0x05 / 255)
    /// --ink (dark)
    static let ink = Color(red: 0xF3 / 255, green: 0xEC / 255, blue: 0xE6 / 255)
    /// --mute (dark)
    static let mute = Color(red: 0xB5 / 255, green: 0xA6 / 255, blue: 0xA2 / 255)
}

enum Site {
    static let home = URL(string: "https://mohoss1985-tech.github.io/loupe-deal-scanner/")!
    static let host = "mohoss1985-tech.github.io"
    static let pathPrefix = "/loupe-deal-scanner"

    /// True for pages that belong to the Loupe web app (same host and project path).
    static func isApp(_ url: URL) -> Bool {
        guard url.scheme == "https", url.host?.lowercased() == host else { return false }
        return url.path == pathPrefix || url.path.hasPrefix(pathPrefix + "/")
    }
}
