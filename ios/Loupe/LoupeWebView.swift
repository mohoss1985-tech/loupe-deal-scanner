import SwiftUI
import WebKit

/// Full-screen WKWebView that hosts the Loupe web app.
struct LoupeWebView: UIViewRepresentable {
    @ObservedObject var state: WebState

    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true                // live viewfinder plays inside the page
        config.mediaTypesRequiringUserActionForPlayback = []    // camera stream starts without an extra tap
        config.websiteDataStore = .default()                    // keeps the collection (localStorage/IndexedDB)

        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true

        // No white flash: transparent until the page paints, brand colour underneath.
        web.isOpaque = false
        web.backgroundColor = Brand.bg
        web.underPageBackgroundColor = Brand.bg
        web.scrollView.backgroundColor = Brand.bg
        web.scrollView.contentInsetAdjustmentBehavior = .never // the page applies safe-area insets itself
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif

        context.coordinator.webView = web
        context.coordinator.lastToken = state.reloadToken
        web.load(URLRequest(url: Site.home))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        let c = context.coordinator
        guard c.lastToken != state.reloadToken else { return }
        c.lastToken = state.reloadToken
        if let url = web.url, Site.isApp(url) {
            web.reload()
        } else {
            web.load(URLRequest(url: Site.home, cachePolicy: .reloadRevalidatingCacheData))
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let state: WebState
        weak var webView: WKWebView?
        var lastToken = 0

        init(state: WebState) { self.state = state }

        // MARK: Navigation: app pages stay inside, everything else opens in Safari.

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            switch url.scheme?.lowercased() {
            case "about", "blob", "data":
                return decisionHandler(.allow)
            case "https" where Site.isApp(url):
                return decisionHandler(.allow)
            default:
                break
            }
            // Sub-frames (if any) may load what they need; only top-level navigations leave the app.
            if let frame = action.targetFrame, !frame.isMainFrame {
                return decisionHandler(.allow)
            }
            openExternally(url)
            decisionHandler(.cancel)
        }

        /// target="_blank" links and window.open(): never open a second web view.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if Site.isApp(url) { webView.load(URLRequest(url: url)) } else { openExternally(url) }
            }
            return nil
        }

        private func openExternally(_ url: URL) {
            guard ["http", "https", "mailto", "tel", "sms", "maps"].contains(url.scheme?.lowercased() ?? "") else { return }
            UIApplication.shared.open(url)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            state.phase = .ready
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            handle(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            handle(error)
        }

        private func handle(_ error: Error) {
            let ns = error as NSError
            // A cancelled load (a new navigation replaced it) or a policy cancel is not a failure.
            if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
            if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return } // frame load interrupted
            state.phase = .offline
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        // MARK: Camera: granted to the Loupe page only, never the microphone.

        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
            let trusted = origin.protocol == "https" && origin.host.lowercased() == Site.host && frame.isMainFrame
            decisionHandler(trusted && type == .camera ? .grant : .deny)
        }

        // MARK: JavaScript dialogs as native alerts.

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            present(alert, from: webView) ?? completionHandler()
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            present(alert, from: webView) ?? completionHandler(false)
        }

        /// Presents on the top view controller; returns nil when nothing can present.
        private func present(_ vc: UIViewController, from view: UIView) -> Void? {
            guard var top = view.window?.rootViewController else { return nil }
            while let next = top.presentedViewController { top = next }
            top.present(vc, animated: true)
            return ()
        }
    }
}
