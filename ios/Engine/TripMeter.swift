import Foundation

/// A stretch of a trip with no readings (Bluetooth dropped, truck off, app stopped). Times are Unix seconds.
struct TripGap: Codable, Equatable {
    var start: Double
    var end: Double?
    var reason: String
}

/// One trip, saved to disk by TripStore and mirrored to the page. Times are Unix seconds.
struct TripState: Codable, Equatable {
    var id: String
    var vin: String
    var start: Double
    var last: Double
    var miles = 0.0          // measured from live readings only
    var gal = 0.0
    var secs = 0.0
    var idle = 0.0
    var ppg: Double          // gas price when the trip ran
    var gaps: [TripGap] = []
    var gapMiles = 0.0       // distance the truck's own counter saw while nothing was being read; NOT in MPG
    var odoKm: Double?       // last reading of PID 0x31 (km since codes cleared) ...
    var odoMiles: Double?    // ... and the trip's measured miles at that moment

    init(vin: String, now: Double, ppg: Double) {
        id = String(Int(now * 1000))
        self.vin = vin
        start = now
        last = now
        self.ppg = ppg
    }

    var mpg: Double? { gal > 0.02 && miles > 0.1 ? miles / gal : nil }
    var gapSecs: Double { gaps.reduce(0) { $0 + max(0, ($1.end ?? last) - $1.start) } }
}

enum FuelMath {
    /// Gallons per hour per gram/second of air at a 14.7:1 air-fuel ratio (2798.7 g of gasoline per gallon).
    static let galPerGramHour = 3600.0 / (14.7 * 2798.7)

    /// Fuel flow in gal/h from the mass airflow sensor, or speed-density (MAP, RPM, intake temp, engine size).
    static func gph(maf: Double?, map: Double?, rpm: Double?, iat: Double?, dispL: Double) -> Double? {
        if let m = maf { return m * galPerGramHour }
        guard let p = map, let r = rpm, let t = iat else { return nil }
        let airGs = (p * 1000) / (287.05 * (t + 273.15)) * (dispL / 1000) * (r / 120) * 0.85 * 1000
        return airGs * galPerGramHour
    }
}

/// Adds up distance and fuel from live readings. Never invents data: if speed or fuel flow is missing or stale,
/// or too long passed between readings, that time is simply not counted (the caller records a gap).
struct TripMeter {
    var trip: TripState
    private(set) var inst: Double?     // instant MPG
    private(set) var gph: Double?
    private var lastTick: Double?

    static let freshness = 3.0         // a reading older than this isn't used
    static let maxStep = 5.0           // longer than this between ticks isn't filled in

    init(trip: TripState) { self.trip = trip }

    /// Readings are [key: (value, time)] in metric units. Returns true when this tick added distance or time.
    @discardableResult
    mutating func tick(now: Double, readings r: [String: (v: Double, t: Double)], dispL: Double) -> Bool {
        func fresh(_ k: String) -> Double? {
            guard let x = r[k], now - x.t <= TripMeter.freshness else { return nil }
            return x.v
        }
        guard let kmh = fresh("speed"),
              let g = FuelMath.gph(maf: fresh("maf"), map: fresh("map"), rpm: fresh("rpm"), iat: fresh("iat"), dispL: dispL)
        else { lastTick = nil; inst = nil; return false }
        defer { lastTick = now }
        gph = g
        let mph = kmh / 1.609
        inst = mph >= 2 ? min(99, mph / max(g, 0.05)) : nil
        guard let lt = lastTick else { return false }
        let dt = now - lt
        guard dt > 0, dt <= TripMeter.maxStep else { return false }
        trip.miles += mph * dt / 3600
        trip.gal += g * dt / 3600
        trip.secs += dt
        if mph < 1 { trip.idle += dt }
        trip.last = now
        return true
    }

    /// Start of a stretch with no readings (only one open gap at a time).
    mutating func gapStart(now: Double, reason: String) {
        lastTick = nil
        inst = nil
        if let open = trip.gaps.last, open.end == nil { return }
        trip.gaps.append(TripGap(start: now, end: nil, reason: reason))
        if trip.gaps.count > 200 { trip.gaps.removeFirst(trip.gaps.count - 200) }
    }

    mutating func gapEnd(now: Double) {
        guard let i = trip.gaps.indices.last, trip.gaps[i].end == nil else { return }
        trip.gaps[i].end = now
    }

    var gapOpen: Bool { trip.gaps.last.map { $0.end == nil } ?? false }

    /// Compares the truck's distance counter (PID 0x31, whole km) with what the trip measured since the last
    /// reading. Distance the trip missed is recorded as gap miles (shown, but never put into MPG).
    /// Returns the miles added.
    @discardableResult
    mutating func odometer(km: Double) -> Double {
        defer { trip.odoKm = km; trip.odoMiles = trip.miles }
        guard let prevKm = trip.odoKm, let prevMi = trip.odoMiles, km >= prevKm else { return 0 }
        let counterMi = (km - prevKm) / 1.609
        let missing = counterMi - (trip.miles - prevMi)
        // the counter moves in whole km (0.62 mi), so small differences are just rounding
        guard missing >= 1, counterMi < 800 else { return 0 }
        trip.gapMiles += missing
        return missing
    }

    /// A trip continues across short stops; after this long without readings a new one starts.
    static let newTripAfter = 2.0 * 3600

    static func shouldStartNew(_ t: TripState, now: Double, vin: String) -> Bool {
        now - t.last > newTripAfter || (!vin.isEmpty && !t.vin.isEmpty && vin != t.vin)
    }
}
