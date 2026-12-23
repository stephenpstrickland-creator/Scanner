import UIKit

/// The always-on part of the app: keeps the trip, reads the truck whenever the page isn't, saves everything,
/// and feeds the Live Activity. It lives as long as the app process, not the web page.
///
/// Who reads the truck:
/// - App on screen: the page polls (all its screens and diagnostics) and sends each round of readings here
///   (`ingest`). The page holds a *lease* it renews every second.
/// - App in the background, phone locked, or the page stopped renewing: this engine takes the line (ObdLink),
///   sets the adapter up if needed, and polls a small read-only set itself.
/// Readings are only ever counted when they're fresh; missing time is recorded as a gap, never filled in.
final class TripEngine {
    static let shared = TripEngine()

    let ble = BLEBridge.shared
    lazy var link = ObdLink(ble: ble)
    let store = TripStore()
    /// Calls window.__nativeBle.<fn>(<json>) on the page (set by WebViewController).
    var toPage: ((_ fn: String, _ json: String) -> Void)?

    private let defaults = UserDefaults.standard
    var loggingOn: Bool {
        get { defaults.object(forKey: "scanner.logging") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "scanner.logging"); newValue ? startPollingIfPageGone() : stopPolling(); push() }
    }
    private(set) var cfg = GaugeConfig()
    private var meter: TripMeter
    private var raw: [String: (v: Double, t: Double)] = [:]
    private var sup: Set<Int> = []
    private var linkUp = false
    private var adapterReady = false
    private var needFullInit = false
    private var pageLeaseUntil = 0.0
    private var polling = false
    private var cycle = 0
    private var silentRounds = 0
    private var offSince: Double?
    private var lastLog = 0.0, lastSave = 0.0, lastOdo = 0.0, lastPush = 0.0, lastLA = 0.0
    private var userStopped = false
    private var appTouched = false      // the app used the line since the page last had it
    private var idle = false            // truck off for a while: waiting for a reconnect or the page
    private var pageAlert = ""
    private var pageAlertAt = 0.0

    private static let pidKey: [Int: String] = [0x0D: "speed", 0x10: "maf", 0x0B: "map", 0x0C: "rpm", 0x0F: "iat", 0x05: "cool",
                                                0x42: "volt", 0x04: "load", 0x11: "tps", 0x2F: "fuel", 0x5C: "oil", 0x31: "odo"]
    private var now: Double { Date().timeIntervalSince1970 }

    private init() {
        let t0 = Date().timeIntervalSince1970
        var t = store.loadCurrent() ?? TripState(vin: "", now: t0, ppg: 3.25)
        if TripMeter.shouldStartNew(t, now: t0, vin: "") { store.archive(t); t = TripState(vin: t.vin, now: t0, ppg: t.ppg) }
        meter = TripMeter(trip: t)
        if let data = defaults.data(forKey: "scanner.gaugeCfg"),
           let d = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] { cfg = GaugeConfig(d) }
        ble.onLinkUp = { [weak self] r in self?.linkCameUp(reconnected: r) }
        ble.onLinkDown = { [weak self] retry in self?.linkWentDown(retry: retry) }
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.everySecond() }
    }

    // MARK: - From the page

    /// Settings from the page: units, gauge choice, gas price, engine size, supported PIDs, vehicle name.
    func setConfig(_ d: [String: Any]) {
        cfg = GaugeConfig(d)
        if let data = try? JSONSerialization.data(withJSONObject: d) { defaults.set(data, forKey: "scanner.gaugeCfg") }
        if !cfg.supported.isEmpty { sup = cfg.supported }
        meter.trip.ppg = cfg.price
        if let v = d["vin"] as? String, !v.isEmpty {
            if TripMeter.shouldStartNew(meter.trip, now: now, vin: v) { newTrip() }
            meter.trip.vin = v
        }
        if !cfg.enabled { LiveGauges.shared.end() }
    }

    /// The page wants the line (it renews this every second while on screen).
    func pageLease(_ on: Bool) {
        if !on {
            pageLeaseUntil = 0
            startPollingIfPageGone()
            return
        }
        pageLeaseUntil = now + 4
        userStopped = false
        if link.owner == .app {
            stopPolling()
            link.giveBack { [weak self] in self?.grantLease() }
        } else {
            grantLease()
        }
    }

    private func grantLease() {
        // touched: the app changed adapter settings, so the page forgets its cached module header.
        // reinit: the adapter restarted (reconnect) and the page should set it up from scratch.
        toPage?("onLease", json(["granted": true, "reinit": needFullInit, "touched": appTouched]))
        appTouched = false
        idle = false
        if needFullInit { needFullInit = false; adapterReady = false }   // the page sets the adapter up itself
    }

    /// One round of the page's readings: [key: [value, ageMs]] in metric units, plus the page's current warning
    /// (which includes your custom alerts).
    func ingest(_ values: [String: Any], alert: String?) {
        let t = now
        if let a = alert { pageAlert = a; pageAlertAt = t }
        for (k, v) in values {
            guard let arr = v as? [NSNumber], arr.count == 2 else { continue }
            raw[k] = (arr[0].doubleValue, t - arr[1].doubleValue / 1000)
        }
        afterReadings(at: t)
    }

    func newTrip() {
        store.saveCurrent(meter.trip)
        store.archive(meter.trip)
        meter = TripMeter(trip: TripState(vin: meter.trip.vin, now: now, ppg: cfg.price))
        store.saveCurrent(meter.trip)
        push(force: true)
    }

    /// Tap Disconnect in the app.
    func userDisconnect() {
        userStopped = true
        stopPolling()
        logEvent("Stopped (Disconnect)")
        store.saveCurrent(meter.trip)
        LiveGauges.shared.end()
        ble.disconnect()
        link.reset()
        linkUp = false
        push(force: true)
    }

    func appEnteredBackground() {
        store.saveCurrent(meter.trip)
        // Take over right away (the page is about to be frozen). Once the app is sending and receiving,
        // Bluetooth traffic keeps it running; the background task covers the hand-over itself.
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
        pageLeaseUntil = 0
        startPollingIfPageGone()
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { UIApplication.shared.endBackgroundTask(task) }
    }

    // MARK: - Link

    private func linkCameUp(reconnected: Bool) {
        linkUp = true
        link.reset()
        if TripMeter.shouldStartNew(meter.trip, now: now, vin: meter.trip.vin) { newTrip() }
        meter.gapEnd(now: now)
        logEvent(reconnected ? "Reconnected" : "Connected")
        adapterReady = false
        needFullInit = reconnected        // a reconnect usually means the adapter restarted
        silentRounds = 0
        offSince = nil
        if reconnected { startPollingIfPageGone() }
        updateCard(force: true)
        push(force: true)
    }

    private func linkWentDown(retry: Bool) {
        linkUp = false
        stopPolling()
        link.reset()
        adapterReady = false
        meter.gapStart(now: now, reason: "Bluetooth disconnected")
        logEvent("Bluetooth disconnected")
        store.saveCurrent(meter.trip)
        if retry { updateCard(force: true, status: "Reconnecting…") } else { LiveGauges.shared.end() }
        push(force: true)
    }

    // MARK: - Polling (app has the line)

    private func startPollingIfPageGone() {
        guard loggingOn, linkUp, !polling, !userStopped, now > pageLeaseUntil else { return }
        polling = true
        idle = false
        link.takeOver { [weak self] in self?.appTouched = true; self?.prepare() }
    }

    private func stopPolling() { polling = false }

    private func run(_ cmds: [(String, Double)], _ done: @escaping ([String?]) -> Void) {
        var out: [String?] = []
        func step(_ i: Int) {
            guard i < cmds.count, polling else { done(out); return }
            link.send(cmds[i].0, timeout: cmds[i].1) { reply in out.append(reply); step(i + 1) }
        }
        step(0)
    }

    private func prepare() {
        guard polling else { return }
        if needFullInit {
            // adapter restarted: reset it, pick the protocol automatically, learn what the truck supports
            run([("ATZ", 3), ("ATE0", 1), ("ATL0", 1), ("ATS0", 1), ("ATH0", 1), ("ATSP0", 1), ("0100", 12)]) { [weak self] r in
                guard let self = self else { return }
                let s = Elm.supported(base: 0x00, r.last.flatMap { $0 } ?? "")
                if !s.isEmpty { self.sup = s }
                self.needFullInit = false
                self.adapterReady = true
                self.loop()
            }
        } else if !adapterReady {
            // taking over from the page: back to plain OBD-II settings (it may have left a module header set)
            run([("ATD", 2), ("ATE0", 1), ("ATL0", 1), ("ATS0", 1), ("ATH0", 1), ("ATAT1", 1)]) { [weak self] _ in
                self?.adapterReady = true
                self?.loop()
            }
        } else {
            loop()
        }
    }

    private func has(_ pid: Int) -> Bool { sup.isEmpty || sup.contains(pid) }

    private func loop() {
        guard polling, linkUp, link.owner == .app, loggingOn else { polling = false; return }
        cycle += 1
        var cmds: [String] = ["010D"]
        let useMaf = cfg.fuelMode == "maf" || (cfg.fuelMode.isEmpty && has(0x10))
        if useMaf { cmds.append("0110") } else { cmds += ["010B", "010C", "010F"] }
        let fast = cmds.count
        if cycle % 5 == 1 {
            if useMaf { cmds.append("010C") }
            cmds.append("0105")
            cmds.append(cfg.voltPid || sup.contains(0x42) ? "0142" : "ATRV")
            if useMaf { cmds.append("010F") }
            for p in [0x04, 0x11, 0x2F, 0x5C] where sup.contains(p) { cmds.append(String(format: "01%02X", p)) }
        }
        if sup.contains(0x31), now - lastOdo > 60 { cmds.append("0131"); lastOdo = now }
        if offSince != nil { cmds = ["010D", "ATRV"] }    // truck off: just check now and then
        run(cmds.map { ($0, $0 == "0100" ? 12 : 2.5) }) { [weak self] replies in
            self?.handle(cmds, replies, fast: fast)
        }
    }

    private func handle(_ cmds: [String], _ replies: [String?], fast: Int) {
        guard polling else { return }   // the page took the line back mid-round
        let t = now
        var answered = 0
        for (i, reply) in replies.enumerated() where i < cmds.count {
            guard let r = reply else { continue }
            let c = cmds[i]
            if c == "ATRV" { if let v = Elm.volts(r) { raw["volt"] = (v, t) }; continue }
            guard let pid = Int(c.dropFirst(2), radix: 16), let key = TripEngine.pidKey[pid], let v = Elm.readPID(pid, r) else { continue }
            raw[key] = (v, t)
            if i < fast || offSince != nil { answered += 1 }
            if key == "odo" {
                let missed = meter.odometer(km: v)
                if missed > 0 { logEvent(String(format: "Truck's counter: %.1f mi driven while not recording", missed)) }
            }
        }
        if answered == 0 {
            silentRounds += 1
            if silentRounds >= 3, offSince == nil {
                offSince = t
                meter.gapStart(now: t, reason: "Truck off or not answering")
                logEvent("Truck off or not answering")
                updateCard(force: true, status: "Truck off")
            }
        } else {
            silentRounds = 0
            if offSince != nil {
                offSince = nil
                meter.gapEnd(now: t)
                logEvent("Truck answering again")
            }
        }
        afterReadings(at: t)
        guard polling else { return }
        // In the background iOS keeps the app running only while Bluetooth traffic flows, so never pause long.
        // Truck off: check every 2 s for 15 minutes (a fuel stop), then go idle until the adapter reconnects
        // (many adapters sleep when the engine is off and wake when it starts) or you open the app.
        if let off = offSince, t - off > 15 * 60 {
            polling = false
            idle = true
            logEvent("Idle: truck off for 15 minutes")
            store.saveCurrent(meter.trip)
            updateCard(force: true, status: "Truck off")
            push(force: true)
            return
        }
        let wait: Double = offSince == nil ? 0.05 : 2
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in self?.loop() }
    }

    // MARK: - After each round (page or app)

    /// How old each fresh reading is, in seconds (for the card's stale marking).
    private func ages() -> [String: Double] {
        let t = now
        var out: [String: Double] = [:]
        for (k, x) in raw where t - x.t <= 15 { out[k] = t - x.t }
        return out
    }

    private func current() -> [String: Double] {
        let t = now
        var out: [String: Double] = [:]
        for (k, x) in raw where t - x.t <= 15 { out[k] = x.v }
        return out
    }

    private func afterReadings(at t: Double) {
        meter.tick(now: t, readings: raw, dispL: cfg.dispL)
        if t - lastLog >= 2 { lastLog = t; logRow(event: "") }
        if t - lastSave >= 10 { lastSave = t; store.saveCurrent(meter.trip) }
        updateCard()
        push()
    }

    private func logRow(event: String) {
        let vals = current()
        if event.isEmpty && vals.isEmpty { return }
        store.log(meter.trip.id, time: now, event: event, values: event.isEmpty ? vals : [:], trip: meter.trip)
    }

    private func logEvent(_ e: String) { logRow(event: e) }

    private func everySecond() {
        // the page stopped renewing its lease (frozen in the background): take over
        if linkUp, link.owner == .page, pageLeaseUntil > 0, now > pageLeaseUntil { pageLeaseUntil = 0; startPollingIfPageGone() }
    }

    // MARK: - Live Activity + page

    private func updateCard(force: Bool = false, status: String? = nil) {
        guard cfg.enabled, force || now - lastLA >= 2 else { return }
        lastLA = now
        let st = status ?? (linkUp ? (offSince != nil ? "Truck off" : "") : (ble.isReconnecting ? "Reconnecting…" : "Not connected"))
        let items = GaugeFormat.items(cfg, raw: current(), trip: meter.trip, inst: meter.inst, ages: ages())
        let alert = now - pageAlertAt < 5 ? pageAlert : GaugeFormat.alert(raw: current(), tempF: cfg.tempF)
        LiveGauges.shared.update(vehicle: cfg.vehicle, items: items, alert: alert, status: st)
    }

    /// Sends the trip and connection state to the page (about once a second while it's on screen).
    func push(force: Bool = false) {
        guard toPage != nil, force || now - lastPush >= 1 else { return }
        lastPush = now
        toPage?("onTrip", json(snapshot()))
    }

    func snapshot() -> [String: Any] {
        let t = meter.trip
        let recent = store.history().suffix(6).map { tripDict($0) }
        return [
            "trip": tripDict(t),
            "inst": meter.inst.map { $0 as Any } ?? NSNull(),
            "gph": meter.gph.map { $0 as Any } ?? NSNull(),
            "owner": link.owner == .app ? "app" : "page",
            "link": linkUp ? "up" : (ble.isReconnecting ? "reconnecting" : "down"),
            "adapter": ble.name,
            "off": offSince != nil,
            "idle": idle,
            "logging": loggingOn,
            "recent": Array(recent),
        ]
    }

    private func tripDict(_ t: TripState) -> [String: Any] {
        [
            "id": t.id, "vin": t.vin, "start": t.start * 1000, "last": t.last * 1000,
            "miles": t.miles, "gal": t.gal, "secs": t.secs, "idle": t.idle, "ppg": t.ppg,
            "gapMiles": t.gapMiles, "gapSecs": t.gapSecs, "gaps": t.gaps.count,
        ]
    }

    func csv(for id: String?) -> String? { store.csv(id ?? meter.trip.id) }

    private func json(_ d: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: d), let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }
}
