import UIKit
import WebKit

/// Hosts the scanner interface (index.html, bundled in the app) full screen and
/// routes messages from it to the Bluetooth bridge.
final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    private var webView: WKWebView!
    private let engine = TripEngine.shared
    private var ble: BLEBridge { engine.ble }
    private var darkTheme = true
    private var photoReader: PhotoReader?

    override var preferredStatusBarStyle: UIStatusBarStyle { darkTheme ? .lightContent : .darkContent }
    override var prefersHomeIndicatorAutoHidden: Bool { false }

    override func loadView() {
        let contentController = WKUserContentController()
        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // page handles safe areas itself
        webView.scrollView.isScrollEnabled = false                    // screens scroll internally
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        webView.navigationDelegate = self
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view = webView

        ble.presenter = self
        ble.toPage = { [weak self] fn, arg in self?.js(fn, arg) }
        engine.link.toPage = { [weak self] text in self?.js("onData", text) }
        engine.toPage = { [weak self] fn, json in
            self?.webView.evaluateJavaScript("if (window.__nativeBle && window.__nativeBle.\(fn)) window.__nativeBle.\(fn)(\(json));", completionHandler: nil)
        }
        // Unique bridge name + flag, so the page never mistakes another browser's handlers (e.g. Bluefy) for this app.
        contentController.add(WeakScriptHandler(self), name: "scannerApp")
        contentController.addUserScript(WKUserScript(source: "window.__scannerNative = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(self, selector: #selector(appDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appWillEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            webView.loadHTMLString("<h1 style='color:white;font-family:-apple-system'>index.html missing from the app bundle</h1>", baseURL: nil)
        }
    }

    // Messages from the page: window.webkit.messageHandlers.scannerApp.postMessage({op: ...})
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else { return }
        switch op {
        case "connect":
            ble.connect()
        case "write":
            if let s = body["data"] as? String { engine.link.pageWrite(s) }
        case "disconnect":
            engine.userDisconnect()
        case "lease":
            engine.pageLease(body["on"] as? Bool ?? true)
        case "readings":
            if let v = body["v"] as? [String: Any] { engine.ingest(v, alert: body["alert"] as? String) }
        case "config":
            if let c = body["cfg"] as? [String: Any] { engine.setConfig(c) }
        case "trip":
            switch body["action"] as? String ?? "" {
            case "new": engine.newTrip()
            case "logging": engine.loggingOn = body["on"] as? Bool ?? true
            case "export":
                let id = body["id"] as? String
                if let csv = engine.csv(for: id) { share(name: "trip-\(id ?? "current").csv", text: csv) }
            default: engine.push(force: true)
            }
        case "fetch":
            // JSON lookups for the page (NHTSA VIN decoder, NHTSA photos, Wikimedia Commons) without browser CORS limits.
            guard let id = body["id"] as? String, let str = body["url"] as? String, let url = URL(string: str),
                  url.scheme == "https", let host = url.host,
                  ["vpic.nhtsa.dot.gov", "api.nhtsa.gov", "commons.wikimedia.org"].contains(host) else { return }
            URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                DispatchQueue.main.async { self?.callJS("__nativeFetch", [id, text]) }
            }.resume()
        case "ocr":
            // Pump display or receipt photo: camera, then on-device text recognition (PhotoReader.swift).
            guard let id = body["id"] as? String, photoReader == nil else { return }
            let reader = PhotoReader(presenter: self)
            photoReader = reader
            reader.start { [weak self] json in
                self?.photoReader = nil
                self?.webView.evaluateJavaScript("if (window.__nativeOcr) window.__nativeOcr(\(Self.jsString(id)), \(json));", completionHandler: nil)
            }
        case "share":
            share(name: body["name"] as? String ?? "scan.csv", text: body["data"] as? String ?? "")
        case "theme":
            darkTheme = (body["value"] as? String) != "light"
            // the page's own background (dark #0B0C0E, light #F1F1F0), so nothing flashes behind it
            let bg: UIColor = darkTheme ? UIColor(red: 0.043, green: 0.047, blue: 0.055, alpha: 1) : UIColor(red: 0.945, green: 0.945, blue: 0.941, alpha: 1)
            webView.backgroundColor = bg
            webView.scrollView.backgroundColor = bg
            view.window?.backgroundColor = bg
            setNeedsStatusBarAppearanceUpdate()
        case "haptic":
            haptic(body["style"] as? String ?? "light")
        default:
            break
        }
    }

    /// Feedback the page asks for: a tick when a tab or segment changes, a tap for a confirmed action,
    /// success / warning / error for outcomes. Only these few; the page decides when.
    private func haptic(_ style: String) {
        switch style {
        case "selection": UISelectionFeedbackGenerator().selectionChanged()
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
        case "soft": UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    // MARK: - App lifecycle

    @objc private func appDidEnterBackground() { engine.appEnteredBackground() }
    @objc private func appWillEnterForeground() { engine.push(force: true) }

    /// Calls window.__nativeBle.<fn>("<arg>") with the argument safely JSON-encoded.
    private func js(_ fn: String, _ arg: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [arg]),
              let wrapped = String(data: data, encoding: .utf8) else { return }
        let literal = String(wrapped.dropFirst().dropLast())   // ["text"] -> "text"
        webView.evaluateJavaScript("if (window.__nativeBle && window.__nativeBle.\(fn)) window.__nativeBle.\(fn)(\(literal));", completionHandler: nil)
    }

    // If the web content process is ended by iOS (memory), reload the page; the trip lives in TripEngine.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    /// A JavaScript string literal for any text.
    static func jsString(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]), let w = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(w.dropFirst().dropLast())
    }

    /// Calls window.<fn>(...args) with the arguments safely JSON-encoded.
    private func callJS(_ fn: String, _ args: [String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: args),
              let wrapped = String(data: data, encoding: .utf8) else { return }
        let list = String(wrapped.dropFirst().dropLast())   // ["a","b"] -> "a","b"
        webView.evaluateJavaScript("if (window.\(fn)) window.\(fn)(\(list));", completionHandler: nil)
    }

    private func share(name: String, text: String) {
        let safeName = name.replacingOccurrences(of: "/", with: "_")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        do { try text.write(to: url, atomically: true, encoding: .utf8) } catch { return }
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = view
        vc.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(vc, animated: true)
    }

    // Open any real web links (none today) in Safari rather than inside the app.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, url.scheme == "https" || url.scheme == "http",
           navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}

/// Avoids a retain cycle between WKUserContentController and the view controller.
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}
