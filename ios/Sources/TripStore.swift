import Foundation

/// Trips and timestamped readings, saved in the app's own storage (Application Support/Trips). Kept when
/// SideStore refreshes or re-signs the app; only deleting the app removes them.
///   current.json       the trip in progress
///   history.json       finished trips (newest last, up to 200)
///   logs/<id>.csv      one row every ~2 s while reading, plus event rows (connected, Bluetooth disconnected...)
final class TripStore {
    static let columns = ["time", "event", "speed_kmh", "rpm", "maf_gs", "map_kpa", "intake_c", "coolant_c", "volts",
                          "load_pct", "throttle_pct", "fuel_level_pct", "oil_c", "trip_mi", "trip_gal"]
    static let keys = ["speed", "rpm", "maf", "map", "iat", "cool", "volt", "load", "tps", "fuel", "oil"]

    private let dir: URL
    private let fm = FileManager.default
    private var handle: FileHandle?
    private var handleID: String?
    private let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]

    init() {
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        dir = base.appendingPathComponent("Trips", isDirectory: true)
        try? fm.createDirectory(at: dir.appendingPathComponent("logs", isDirectory: true), withIntermediateDirectories: true, attributes: protection)
    }

    private func url(_ name: String) -> URL { dir.appendingPathComponent(name) }

    private func write<T: Encodable>(_ value: T, _ name: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        // readable after the first unlock, so the app can save while the phone is locked in the truck
        try? data.write(to: url(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func read<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    func loadCurrent() -> TripState? { read(TripState.self, "current.json") }
    func saveCurrent(_ t: TripState) { write(t, "current.json") }

    func history() -> [TripState] { read([TripState].self, "history.json") ?? [] }

    /// Moves a finished trip into the history (tiny trips with nothing measured are dropped).
    func archive(_ t: TripState) {
        closeLog()
        guard t.miles > 0.05 || t.secs > 30 || t.gapMiles > 0.5 else { return }
        var h = history().filter { $0.id != t.id }
        h.append(t)
        if h.count > 200 { h.removeFirst(h.count - 200) }
        write(h, "history.json")
    }

    // MARK: - Reading log

    func log(_ tripID: String, time: Double, event: String, values: [String: Double], trip: TripState) {
        if handleID != tripID {
            closeLog()
            let path = url("logs/\(tripID).csv").path
            if !fm.fileExists(atPath: path) {
                fm.createFile(atPath: path, contents: (TripStore.columns.joined(separator: ",") + "\n").data(using: .utf8), attributes: protection)
            }
            handle = FileHandle(forWritingAtPath: path)
            handle?.seekToEndOfFile()
            handleID = tripID
        }
        let stamp = ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: time))
        let cells = TripStore.keys.map { k in values[k].map { String(format: "%.2f", $0) } ?? "" }   // blank = not read
        let row = [stamp, event.replacingOccurrences(of: ",", with: ";")] + cells + [String(format: "%.3f", trip.miles), String(format: "%.4f", trip.gal)]
        handle?.write((row.joined(separator: ",") + "\n").data(using: .utf8) ?? Data())
    }

    func closeLog() {
        try? handle?.close()
        handle = nil
        handleID = nil
    }

    func csv(_ tripID: String) -> String? {
        closeLog()
        return try? String(contentsOf: url("logs/\(tripID).csv"), encoding: .utf8)
    }
}
