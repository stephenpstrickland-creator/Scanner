import Foundation

// Pure text handling for ELM327-style adapters. No Bluetooth or UIKit here, so it is unit-tested on its own
// (ios/EngineTests, `swift test`) and compiled straight into the app.

/// Splits the adapter's text stream into complete replies. Bluetooth delivers replies in pieces
/// (often 20 bytes at a time); a reply is complete when the ">" prompt arrives.
struct ElmStream {
    private var buf = ""

    mutating func feed(_ text: String) -> [String] {
        buf += text
        var out: [String] = []
        while let r = buf.range(of: ">") {
            out.append(String(buf[..<r.lowerBound]))
            buf = String(buf[r.upperBound...])
        }
        if buf.count > 8192 { buf = String(buf.suffix(1024)) }   // never grow without bound on a noisy link
        return out
    }

    mutating func reset() { buf = "" }
}

enum Elm {
    /// Reply lines, upper-cased, spaces removed, blank lines dropped.
    static func lines(_ resp: String) -> [String] {
        resp.uppercased()
            .components(separatedBy: CharacterSet(charactersIn: "\r\n"))
            .map { $0.replacingOccurrences(of: " ", with: "") }
            .filter { !$0.isEmpty }
    }

    /// True when the car's computer didn't answer (engine/ignition off, or the PID isn't supported).
    static func noAnswer(_ resp: String) -> Bool {
        let s = resp.uppercased().replacingOccurrences(of: " ", with: "")
        return s.contains("NODATA") || s.contains("UNABLETOCONNECT") || s.contains("CANERROR")
            || s.contains("BUSERROR") || s.contains("BUSINIT") || s.contains("STOPPED") || s.contains("?")
    }

    /// Data bytes after "41 xx" in a mode-01 reply, from the first module that answered.
    static func pidBytes(pid: Int, _ resp: String) -> [UInt8]? {
        let want = String(format: "41%02X", pid)
        for line in lines(resp) {
            guard let r = line.range(of: want) else { continue }
            var bytes: [UInt8] = []
            var i = r.upperBound
            while line.distance(from: i, to: line.endIndex) >= 2 {
                let j = line.index(i, offsetBy: 2)
                guard let b = UInt8(line[i..<j], radix: 16) else { break }
                bytes.append(b)
                i = j
            }
            if !bytes.isEmpty { return bytes }
        }
        return nil
    }

    /// Bytes each PID needs (default 1).
    static let pidLength: [Int: Int] = [0x0C: 2, 0x10: 2, 0x1F: 2, 0x31: 2, 0x42: 2]

    /// Same scaling as PID_DEC in web/core.js. Metric units.
    static func decode(pid: Int, _ d: [UInt8]) -> Double? {
        guard d.count >= (pidLength[pid] ?? 1) else { return nil }
        let a = Double(d[0]), w = d.count > 1 ? a * 256 + Double(d[1]) : a
        switch pid {
        case 0x04, 0x11, 0x2F: return a * 100 / 255           // load, throttle, fuel level %
        case 0x05, 0x0F, 0x46, 0x5C: return a - 40             // coolant, intake, outside, oil °C
        case 0x06, 0x07, 0x08, 0x09: return (a - 128) * 100 / 128   // fuel trims %
        case 0x0B, 0x33: return a                              // manifold / barometric kPa
        case 0x0C: return w / 4                                // rpm
        case 0x0D: return a                                    // km/h
        case 0x10: return w / 100                              // MAF g/s
        case 0x1F: return w                                    // seconds since start
        case 0x31: return w                                    // km since codes cleared
        case 0x42: return w / 1000                             // control module volts
        default: return nil
        }
    }

    static func readPID(_ pid: Int, _ resp: String) -> Double? {
        guard let b = pidBytes(pid: pid, resp) else { return nil }
        return decode(pid: pid, b)
    }

    /// Battery voltage from "ATRV" ("12.6V").
    static func volts(_ resp: String) -> Double? {
        for line in lines(resp) {
            let num = line.filter { "0123456789.".contains($0) }
            if let v = Double(num), v > 5, v < 20 { return v }
        }
        return nil
    }

    /// Supported PIDs from a "01 00/20/40" reply (bit 7 of the first byte = base+1).
    static func supported(base: Int, _ resp: String) -> Set<Int> {
        guard let b = pidBytes(pid: base, resp), b.count >= 4 else { return [] }
        var out = Set<Int>()
        for (i, byte) in b.prefix(4).enumerated() {
            for bit in 0..<8 where byte & (0x80 >> UInt8(bit)) != 0 { out.insert(base + i * 8 + bit + 1) }
        }
        return out
    }

    /// "ATDPN" reply -> protocol number (6-9 = CAN). "A6" means automatic, currently 6.
    static func protocolNumber(_ resp: String) -> Int? {
        guard let line = lines(resp).last else { return nil }
        let s = line.hasPrefix("A") ? String(line.dropFirst()) : line
        return Int(s, radix: 16)
    }
}
