import Foundation

/// What the page chose for the CarPlay / Lock Screen card (Settings > CarPlay & Lock Screen), plus units.
struct GaugeConfig {
    var keys: [String] = ["tmpg", "dist", "cool", "volt"]
    var labels: [String] = []
    var tempF = true
    var mph = true
    var price = 3.25
    var dispL = 2.5
    var vehicle = "Your vehicle"
    var fuelMode = ""            // "maf", "sd" or "" (from the page; the engine also works it out itself)
    var voltPid = false
    var supported: Set<Int> = []
    var enabled = true           // Live Activity on/off
    var codes: Int? = nil        // engine codes the page last read (nil = not read yet)

    init() {}

    /// From the page's JSON (lgCfg() in app.js).
    init(_ d: [String: Any]) {
        if let k = d["keys"] as? [String], !k.isEmpty { keys = Array(k.prefix(4)) }   // 1 to 4 items, picked in Settings
        labels = d["labels"] as? [String] ?? []
        tempF = d["tempF"] as? Bool ?? true
        mph = d["mph"] as? Bool ?? true
        price = (d["price"] as? NSNumber)?.doubleValue ?? 3.25
        dispL = (d["disp"] as? NSNumber)?.doubleValue ?? 2.5
        vehicle = d["vehicle"] as? String ?? "Your vehicle"
        fuelMode = d["fuel"] as? String ?? ""
        voltPid = d["voltPid"] as? Bool ?? false
        if let s = d["sup"] as? [NSNumber] { supported = Set(s.map { $0.intValue }) }
        enabled = d["enabled"] as? Bool ?? true
        if let c = d["codes"] as? NSNumber, c.intValue >= 0 { codes = c.intValue }
    }
}

struct GaugeText: Equatable {
    var label: String
    var value: String
    var unit: String
    var level: Int    // 0 normal, 1 caution, 2 warning
    var stale = false // the reading is a few seconds old (shown dimmed); older than 15 s it's dropped and shows "—"
}

/// Gauge wording and warning rules. Keep in step with lgItem / lgAlert in web/app.js.
enum GaugeFormat {
    static let names: [String: String] = [
        "cool": "Coolant", "tmpg": "Trip mpg", "impg": "Instant mpg", "cost": "Trip cost", "volt": "Battery",
        "rpm": "Engine speed", "speed": "Speed", "fuel": "Fuel level", "oil": "Oil temp", "iat": "Intake temp",
        "load": "Engine load", "tps": "Throttle", "dist": "Distance", "time": "Trip time", "codes": "Codes",
    ]

    static func temp(_ c: Double, f: Bool) -> (String, String) {
        (String(Int((f ? c * 9 / 5 + 32 : c).rounded())), f ? "°F" : "°C")
    }

    static func duration(_ s: Double) -> String {
        let m = Int(s / 60)
        return m >= 60 ? "\(m / 60)h \(m % 60)m" : "\(m)m"
    }

    /// Seconds after which a reading counts as stale on the card.
    static let staleAfter = 6.0

    static func items(_ cfg: GaugeConfig, raw: [String: Double], trip: TripState?, inst: Double?, ages: [String: Double] = [:]) -> [GaugeText] {
        cfg.keys.enumerated().map { i, k in
            var it = item(k, label: i < cfg.labels.count ? cfg.labels[i] : (names[k] ?? k), cfg: cfg, raw: raw, trip: trip, inst: inst)
            if let a = ages[k], a > staleAfter, it.value != "—" { it.stale = true }
            return it
        }
    }

    static func item(_ k: String, label: String, cfg: GaugeConfig, raw: [String: Double], trip: TripState?, inst: Double?) -> GaugeText {
        var it = GaugeText(label: label, value: "—", unit: "", level: 0)
        switch k {
        case "cool", "oil", "iat":
            if let c = raw[k] {
                (it.value, it.unit) = temp(c, f: cfg.tempF)
                if k != "iat" { it.level = c >= (k == "oil" ? 130 : 110) ? 2 : c >= (k == "oil" ? 120 : 104) ? 1 : 0 }
            }
        case "tmpg":
            it.unit = "mpg"
            if let m = trip?.mpg { it.value = String(format: "%.1f", m) }
        case "impg":
            it.unit = "mpg"
            if let v = inst { it.value = String(format: "%.1f", v) }
        case "cost":
            if let t = trip { it.value = String(format: "$%.2f", t.gal * cfg.price) }
        case "dist":
            if let t = trip { it.value = String(format: "%.1f", cfg.mph ? t.miles : t.miles * 1.609); it.unit = cfg.mph ? "mi" : "km" }
        case "time":
            if let t = trip { it.value = duration(t.secs) }
        case "volt":
            if let v = raw["volt"] { it.value = String(format: "%.1f", v); it.unit = "V"; it.level = v < 11.8 ? 2 : v < 12.2 ? 1 : 0 }
        case "speed":
            if let v = raw["speed"] { it.value = String(Int((cfg.mph ? v / 1.609 : v).rounded())); it.unit = cfg.mph ? "mph" : "km/h" }
        case "rpm":
            if let v = raw["rpm"] { it.value = v >= 1000 ? String(format: "%d,%03d", Int(v) / 1000, Int(v) % 1000) : String(Int(v)); it.unit = "rpm" }
        case "codes":
            if let n = cfg.codes { it.value = String(n) }   // a count is information: never colored (the alert line carries warnings)
        default:
            if let v = raw[k] { it.value = String(Int(v.rounded())); it.unit = "%" }
        }
        return it
    }

    static func alert(raw: [String: Double], tempF: Bool) -> String {
        if let c = raw["cool"], c >= 110 { let t = temp(c, f: tempF); return "Engine hot: " + t.0 + t.1 }
        if let v = raw["volt"] {
            if v < 11.8 { return String(format: "Battery low: %.1f V", v) }
            if let r = raw["rpm"], r > 500, v < 12.6 { return String(format: "Not charging: %.1f V", v) }
        }
        return ""
    }
}
