import Network
import SwiftUI
import WebKit

/// Shared state between the web view and the SwiftUI chrome around it.
@MainActor
final class WebState: ObservableObject {
    enum Phase { case loading, ready, offline }
    @Published var phase: Phase = .loading
    @Published var isOnline = true
    /// Bumped to ask the web view to (re)load the app.
    @Published var reloadToken = 0

    weak var webView: WKWebView?
    var backgroundedAt: Date?

    private let monitor = NWPathMonitor()

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            Task { @MainActor in
                guard let self else { return }
                let online = path.status == .satisfied
                let cameBack = online && !self.isOnline
                self.isOnline = online
                // Network returned while the offline screen is up: try again on our own.
                if cameBack && self.phase == .offline { self.retry() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "loupe.network"))
    }

    deinit { monitor.cancel() }

    func retry() {
        phase = .loading
        reloadToken += 1
    }
}

struct ContentView: View {
    @StateObject private var state = WebState()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Color(Brand.bg).ignoresSafeArea()

            // The page uses viewport-fit=cover and env(safe-area-inset-*), so it runs edge to edge
            // and handles the notch and home indicator itself.
            LoupeWebView(state: state)
                .ignoresSafeArea()
                .opacity(state.phase == .offline ? 0 : 1)

            if state.phase == .loading {
                ProgressView()
                    .tint(Brand.brass)
                    .controlSize(.large)
                    .allowsHitTesting(false)
            }

            if state.phase == .offline {
                OfflineView(isOnline: state.isOnline) { state.retry() }
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: state.phase)
        .onChange(of: scenePhase) { _, phase in
            if phase != .active {
                state.backgroundedAt = state.backgroundedAt ?? Date()
                if let web = state.webView { // never keep the camera running in the background
                    web.setCameraCaptureState(.none)
                    web.setMicrophoneCaptureState(.none)
                }
            } else {
                let away = state.backgroundedAt.map { Date().timeIntervalSince($0) } ?? 0
                state.backgroundedAt = nil
                if state.phase == .offline && state.isOnline { state.retry() }
                else if away > 300 { state.webView?.reloadFromOrigin() } // pick up new releases
            }
        }
    }
}

struct OfflineView: View {
    let isOnline: Bool
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "wifi.slash")
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(Brand.brass)
                .accessibilityHidden(true)
            Text("You're offline")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Brand.ink)
            Text(isOnline
                 ? "Loupe couldn't reach its page. Check the connection and try again."
                 : "Loupe needs an internet connection to scan and price. Connect to Wi-Fi or mobile data, then try again.")
                .font(.body)
                .foregroundStyle(Brand.mute)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 320)
            Button(action: retry) {
                Text("Retry")
                    .font(.headline)
                    .foregroundStyle(Brand.onBrass)
                    .frame(minWidth: 160, minHeight: 48)
                    .background(Brand.brass, in: Capsule())
            }
            .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(Brand.bg))
    }
}
