import XCTest
@testable import ScannerEngine

final class ElmTextTests: XCTestCase {
    func testStreamJoinsFragments() {
        var s = ElmStream()
        XCTAssertEqual(s.feed("41 0D"), [])
        XCTAssertEqual(s.feed(" 3C\r\r"), [])
        XCTAssertEqual(s.feed(">41 0C 1A F8\r\r>"), ["41 0D 3C\r\r", "41 0C 1A F8\r\r"])
        XCTAssertEqual(s.feed(">"), [""])
    }

    func testReadPIDWithEchoSpacesAndTwoModules() {
        XCTAssertEqual(Elm.readPID(0x0D, "010D\r41 0D 3C\r\r"), 60)
        XCTAssertEqual(Elm.readPID(0x0C, "410C1AF8\r410C1AF0"), Double(0x1AF8) / 4)
        XCTAssertEqual(Elm.readPID(0x05, "41 05 7B"), 83)
        XCTAssertEqual(Elm.readPID(0x10, "41 10 03 E8"), 10)
        XCTAssertEqual(Elm.readPID(0x31, "41312F1A"), Double(0x2F1A))
        XCTAssertEqual(Elm.readPID(0x42, "41 42 31 0A") ?? 0, 12.554, accuracy: 0.001)
        XCTAssertNil(Elm.readPID(0x0C, "41 0C 1A"))          // too short
        XCTAssertNil(Elm.readPID(0x0D, "NO DATA"))
    }

    func testNoAnswerAndVolts() {
        XCTAssertTrue(Elm.noAnswer("NO DATA"))
        XCTAssertTrue(Elm.noAnswer("UNABLE TO CONNECT"))
        XCTAssertTrue(Elm.noAnswer("CAN ERROR"))
        XCTAssertFalse(Elm.noAnswer("41 0D 00"))
        XCTAssertEqual(Elm.volts("ATRV\r12.6V\r"), 12.6)
        XCTAssertNil(Elm.volts("?"))
    }

    func testSupportedAndProtocol() {
        let s = Elm.supported(base: 0x00, "41 00 BE 3E B8 11")
        XCTAssertTrue(s.contains(0x01)); XCTAssertTrue(s.contains(0x05)); XCTAssertTrue(s.contains(0x0C))
        XCTAssertTrue(s.contains(0x0D)); XCTAssertTrue(s.contains(0x0F)); XCTAssertFalse(s.contains(0x10)); XCTAssertTrue(s.contains(0x20))
        XCTAssertFalse(s.contains(0x02))
        XCTAssertEqual(Elm.protocolNumber("A6"), 6)
        XCTAssertEqual(Elm.protocolNumber("ATDPN\r7"), 7)
    }
}

final class TripMeterTests: XCTestCase {
    func drive(_ m: inout TripMeter, from t0: Double, seconds: Int, kmh: Double, maf: Double) {
        for i in 0...seconds {
            let t = t0 + Double(i)
            m.tick(now: t, readings: ["speed": (kmh, t), "maf": (maf, t)], dispL: 4.0)
        }
    }

    func testIntegratesDistanceAndFuel() {
        var m = TripMeter(trip: TripState(vin: "V", now: 1000, ppg: 3.0))
        drive(&m, from: 1000, seconds: 3600, kmh: 96.54, maf: 20)   // 60 mph for an hour
        XCTAssertEqual(m.trip.miles, 60, accuracy: 0.05)
        XCTAssertEqual(m.trip.gal, 20 * FuelMath.galPerGramHour, accuracy: 0.01)
        XCTAssertEqual(m.trip.secs, 3600, accuracy: 0.5)
        XCTAssertNotNil(m.trip.mpg)
        XCTAssertNotNil(m.inst)
    }

    func testNeverFillsInMissingOrStaleData() {
        var m = TripMeter(trip: TripState(vin: "V", now: 0, ppg: 3.0))
        drive(&m, from: 0, seconds: 10, kmh: 60, maf: 10)
        let mi = m.trip.miles
        // speed reading is 10 s old: nothing added
        m.tick(now: 20, readings: ["speed": (60, 10), "maf": (10, 20)], dispL: 4)
        XCTAssertEqual(m.trip.miles, mi)
        // a 60 s jump between ticks is not filled in
        m.tick(now: 21, readings: ["speed": (60, 21), "maf": (10, 21)], dispL: 4)
        m.tick(now: 81, readings: ["speed": (60, 81), "maf": (10, 81)], dispL: 4)
        XCTAssertEqual(m.trip.miles, mi, accuracy: 1e-9)
        // no fuel input at all: nothing added
        m.tick(now: 82, readings: ["speed": (60, 82)], dispL: 4)
        XCTAssertEqual(m.trip.miles, mi, accuracy: 1e-9)
    }

    func testSpeedDensityFallback() {
        XCTAssertNotNil(FuelMath.gph(maf: nil, map: 40, rpm: 2000, iat: 30, dispL: 4.0))
        XCTAssertNil(FuelMath.gph(maf: nil, map: 40, rpm: nil, iat: 30, dispL: 4.0))
    }

    func testGapsAndOdometer() {
        var m = TripMeter(trip: TripState(vin: "V", now: 0, ppg: 3.0))
        m.gapStart(now: 100, reason: "Bluetooth disconnected")
        m.gapStart(now: 110, reason: "again")           // still one open gap
        XCTAssertEqual(m.trip.gaps.count, 1)
        m.gapEnd(now: 160)
        XCTAssertEqual(m.trip.gapSecs, 60)
        XCTAssertEqual(m.odometer(km: 1000), 0)           // first reading only anchors
        XCTAssertEqual(m.odometer(km: 1010), 10 / 1.609, accuracy: 0.001)
        XCTAssertEqual(m.trip.gapMiles, 10 / 1.609, accuracy: 0.001)
        XCTAssertEqual(m.trip.gal, 0)                     // gap miles never get invented fuel
        XCTAssertEqual(m.odometer(km: 1011), 0)           // 0.6 mi: rounding, ignored
        XCTAssertEqual(m.odometer(km: 5), 0)              // codes cleared: counter restarted
    }

    func testNewTripRule() {
        let t = TripState(vin: "A", now: 0, ppg: 3)
        XCTAssertFalse(TripMeter.shouldStartNew(t, now: 3600, vin: "A"))
        XCTAssertTrue(TripMeter.shouldStartNew(t, now: 3 * 3600, vin: "A"))
        XCTAssertTrue(TripMeter.shouldStartNew(t, now: 60, vin: "B"))
    }
}

final class GaugeFormatTests: XCTestCase {
    func testItemsAndAlerts() {
        var cfg = GaugeConfig()
        cfg.keys = ["cool", "tmpg", "volt", "rpm"]
        var trip = TripState(vin: "V", now: 0, ppg: 3)
        trip.miles = 20; trip.gal = 1
        let items = GaugeFormat.items(cfg, raw: ["cool": 90, "volt": 14.1, "rpm": 1850.5], trip: trip, inst: nil)
        XCTAssertEqual(items.map { $0.value }, ["194", "20.0", "14.1", "1,850"])
        XCTAssertEqual(items[0].unit, "°F")
        XCTAssertEqual(GaugeFormat.item("cool", label: "C", cfg: cfg, raw: ["cool": 111], trip: nil, inst: nil).level, 2)
        XCTAssertEqual(GaugeFormat.item("dist", label: "D", cfg: cfg, raw: [:], trip: trip, inst: nil).value, "20.0")
        XCTAssertEqual(GaugeFormat.alert(raw: ["cool": 112], tempF: true), "Engine hot: 234°F")
        XCTAssertEqual(GaugeFormat.alert(raw: ["volt": 12.1, "rpm": 800], tempF: true), "Not charging: 12.1 V")
        XCTAssertEqual(GaugeFormat.alert(raw: ["volt": 14.0, "rpm": 800], tempF: true), "")
        // codes count comes from the page; plain (information), never colored
        var c2 = GaugeConfig(["keys": ["codes", "cool"], "codes": 3])
        XCTAssertEqual(c2.keys, ["codes", "cool"])
        XCTAssertEqual(GaugeFormat.item("codes", label: "Codes", cfg: c2, raw: [:], trip: nil, inst: nil).value, "3")
        XCTAssertEqual(GaugeFormat.item("codes", label: "Codes", cfg: c2, raw: [:], trip: nil, inst: nil).level, 0)
        // a reading a few seconds old is marked stale; a missing one stays "—" and isn't
        let st = GaugeFormat.items(c2, raw: ["cool": 90], trip: nil, inst: nil, ages: ["cool": 9])
        XCTAssertTrue(st[1].stale)
        XCTAssertFalse(GaugeFormat.items(c2, raw: ["cool": 90], trip: nil, inst: nil, ages: ["cool": 2])[1].stale)
        c2.codes = nil
        XCTAssertEqual(GaugeFormat.item("codes", label: "Codes", cfg: c2, raw: [:], trip: nil, inst: nil).value, "—")
        XCTAssertEqual(GaugeFormat.items(c2, raw: ["cool": 90], trip: nil, inst: nil).count, 2)
    }
}
