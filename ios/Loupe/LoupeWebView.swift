import SwiftUI
import WebKit
import os

/// Full-screen WKWebView that hosts the Loupe web app.
struct LoupeWebView: UIViewRepresentable {
    @ObservedObject var state: WebState

    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true                // live viewfinder plays inside the page
        config.mediaTypesRequiringUserActionForPlayback = []    // camera stream starts without an extra tap
        config.websiteDataStore = .default()                    // keeps the collection (localStorage/IndexedDB)

        // Native backstop for the camera: the page script reports when no live video track is left.
        let proxy = CamMessageProxy(context.coordinator)
        config.userContentController.add(proxy, name: "loupeCam")
        config.userContentController.addUserScript(
            WKUserScript(source: CamScript.source, injectionTime: .atDocumentStart, forMainFrameOnly: true))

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
        state.webView = web
        context.coordinator.observeCamera(web)
        context.coordinator.lastToken = state.reloadToken
        web.load(URLRequest(url: Site.home, cachePolicy: .reloadRevalidatingCacheData))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        let c = context.coordinator
        guard c.lastToken != state.reloadToken else { return }
        c.lastToken = state.reloadToken
        if let url = web.url, Site.isApp(url) {
            web.reloadFromOrigin()
        } else {
            web.load(URLRequest(url: Site.home, cachePolicy: .reloadRevalidatingCacheData))
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let state: WebState
        weak var webView: WKWebView?
        var lastToken = 0

        private var camObservation: NSKeyValueObservation?
        private var camLive = false
        private let log = Logger(subsystem: "app.loupe", category: "camera")

        init(state: WebState) { self.state = state }

        func observeCamera(_ web: WKWebView) {
            camObservation = web.observe(\.cameraCaptureState, options: [.new]) { [weak self] web, _ in
                let raw = web.cameraCaptureState.rawValue
                self?.log.notice("cameraCaptureState = \(raw)")
            }
        }

        /// Called from the page script ('on' / 'off').
        func camMessage(_ body: String) {
            if body == "on" { camLive = true; return }
            guard body == "off" else { return }
            camLive = false
            // Short grace period so an immediate Retake (new getUserMedia) is never cut off.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                guard let self, !self.camLive, let web = self.webView else { return }
                self.releaseCapture(web)
            }
        }

        func releaseCapture(_ web: WKWebView) {
            log.notice("releasing capture (camera state \(web.cameraCaptureState.rawValue))")
            web.setCameraCaptureState(.none)
            web.setMicrophoneCaptureState(.none)
        }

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

/// Weak proxy so the user content controller does not retain the coordinator.
final class CamMessageProxy: NSObject, WKScriptMessageHandler {
    private weak var target: LoupeWebView.Coordinator?
    init(_ target: LoupeWebView.Coordinator) { self.target = target }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String else { return }
        Task { @MainActor [weak target] in target?.camMessage(body) }
    }
}

enum CamScript {
    static let source = """
    (function () {
      if (window.__loupeCam) return; window.__loupeCam = true;
      var post = function (m) { try { window.webkit.messageHandlers.loupeCam.postMessage(m); } catch (e) {} };
      var live = new Set();
      var check = function () {
        var any = false;
        live.forEach(function (t) { if (t.readyState === 'live') any = true; else live.delete(t); });
        post(any ? 'on' : 'off');
      };
      var track = function (t) {
        if (t.kind !== 'video' || live.has(t)) return;
        live.add(t); t.addEventListener('ended', check);
      };
      var md = navigator.mediaDevices;
      if (md && md.getUserMedia) {
        var orig = md.getUserMedia.bind(md);
        md.getUserMedia = function (c) {
          return orig(c).then(function (s) {
            s.getVideoTracks().forEach(track);
            if (live.size) post('on');
            return s;
          });
        };
      }
      var stop = MediaStreamTrack.prototype.stop;
      MediaStreamTrack.prototype.stop = function () {
        stop.apply(this, arguments);
        // stop() does not fire 'ended', so re-evaluate right away.
        setTimeout(check, 0);
      };
    })();
    """
}
