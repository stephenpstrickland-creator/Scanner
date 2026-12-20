import Foundation

/// One serial line to the adapter, two possible talkers:
/// - the page (JavaScript) while the app is on screen: its text passes straight through;
/// - the app itself (TripEngine) whenever the page isn't driving: a queue of commands, one at a time,
///   each finished by the ">" prompt or a time limit.
/// They never talk at once. Handing over always waits for the command in flight to finish.
final class ObdLink {
    enum Owner { case page, app }

    private let ble: BLEBridge
    var toPage: ((String) -> Void)?
    private(set) var owner: Owner = .page

    private var stream = ElmStream()
    private var queue: [(cmd: String, timeout: Double, done: (String?) -> Void)] = []
    private var current: (cmd: String, done: (String?) -> Void)?
    private var timer: DispatchWorkItem?
    private var pageInFlight = false          // the page sent something and its ">" hasn't come back yet
    private var afterPageDone: [() -> Void] = []
    private var afterAppDone: [() -> Void] = []

    init(ble: BLEBridge) {
        self.ble = ble
        ble.onData = { [weak self] text in self?.incoming(text) }
    }

    // MARK: - Page side

    func pageWrite(_ text: String) {
        guard owner == .page else { return }   // the app has the line; the page's late writes are dropped
        pageInFlight = true
        ble.write(text)
    }

    // MARK: - App side

    func send(_ cmd: String, timeout: Double = 1.5, _ done: @escaping (String?) -> Void) {
        queue.append((cmd, timeout, done))
        pump()
    }

    var busy: Bool { current != nil || !queue.isEmpty }

    /// The app takes the line (page paused or gone). Waits up to 1.5 s for the page's last command.
    func takeOver(_ done: @escaping () -> Void) {
        if owner == .app { done(); return }
        owner = .app
        stream.reset()
        if !pageInFlight { done(); return }
        afterPageDone.append(done)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.pageFinished() }
    }

    /// Give the line back to the page once the app's command in flight is done. Queued app commands are dropped.
    func giveBack(_ done: @escaping () -> Void) {
        if owner == .page { done(); return }
        for q in queue { q.done(nil) }
        queue.removeAll()
        if current == nil { switchToPage(); done(); return }
        afterAppDone.append(done)
    }

    /// The Bluetooth link dropped or came back: forget everything in flight.
    func reset() {
        timer?.cancel()
        let pending = queue.map { $0.done } + (current.map { [$0.done] } ?? [])
        queue.removeAll(); current = nil
        stream.reset()
        pageInFlight = false
        for d in pending { d(nil) }
        pageFinished()
        let waiting = afterAppDone; afterAppDone = []
        if !waiting.isEmpty { switchToPage(); waiting.forEach { $0() } }
    }

    // MARK: - Internals

    private func incoming(_ text: String) {
        if owner == .page {
            if text.contains(">") { pageInFlight = false }
            toPage?(text)
            return
        }
        for reply in stream.feed(text) {
            if pageInFlight { pageFinished(); continue }   // the tail of the page's last command: not ours
            finish(reply)
        }
    }

    private func pageFinished() {
        pageInFlight = false
        let w = afterPageDone; afterPageDone = []
        w.forEach { $0() }
    }

    private func pump() {
        guard owner == .app, current == nil, !pageInFlight, !queue.isEmpty, ble.isConnected else {
            if !ble.isConnected { for q in queue { q.done(nil) }; queue.removeAll() }
            return
        }
        let next = queue.removeFirst()
        current = (next.cmd, next.done)
        ble.write(next.cmd + "\r")
        let t = DispatchWorkItem { [weak self] in self?.finish(nil) }
        timer = t
        DispatchQueue.main.asyncAfter(deadline: .now() + next.timeout, execute: t)
    }

    private func finish(_ reply: String?) {
        timer?.cancel()
        guard let c = current else { return }
        current = nil
        c.done(reply)
        if !afterAppDone.isEmpty {
            let w = afterAppDone; afterAppDone = []
            switchToPage()
            w.forEach { $0() }
            return
        }
        pump()
    }

    private func switchToPage() {
        owner = .page
        stream.reset()
    }
}
