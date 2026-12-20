import UIKit
import CoreBluetooth

/// The Bluetooth link to the OBD adapter. It only moves text; ObdLink decides who (page or app) is talking.
///
/// Background behaviour:
/// - `bluetooth-central` background mode keeps the link and notifications alive while the app is off screen.
/// - The adapter and its working channel are remembered. If the link drops (ignition off, out of range) the app
///   asks iOS for a *pending* connection: it never times out, so the link comes back by itself when the adapter
///   wakes up, even with the phone locked.
/// - State restoration (`CBCentralManagerOptionRestoreIdentifierKey`) lets iOS relaunch the app in the background
///   to finish that pending connection if it ended the app to save memory. (iOS does not relaunch an app you
///   swiped away yourself.)
final class BLEBridge: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let shared = BLEBridge()

    weak var presenter: UIViewController?
    /// Events for the page: onStatus / onConnected / onError / onDisconnect / onLinkState.
    var toPage: ((_ fn: String, _ arg: String) -> Void)?
    var onData: ((String) -> Void)?
    var onLinkUp: ((_ reconnected: Bool) -> Void)?
    var onLinkDown: ((_ willRetry: Bool) -> Void)?

    private var central: CBCentralManager?
    private var found: [UUID: (peripheral: CBPeripheral, name: String, rssi: Int)] = [:]
    private(set) var peripheral: CBPeripheral?
    private var rx: CBCharacteristic?
    private var tx: CBCharacteristic?
    private var pickRequested = false        // the page asked to connect (shows the picker)
    private var scanning = false
    private var pendingServices = 0
    private var reconnecting = false
    private(set) var name = ""

    private let defaults = UserDefaults.standard
    private let restoreID = "scanner.central"
    private var savedID: UUID? {
        get { defaults.string(forKey: "scanner.peripheral").flatMap(UUID.init(uuidString:)) }
        set { defaults.set(newValue?.uuidString, forKey: "scanner.peripheral") }
    }
    private var savedChannel: String? {
        get { defaults.string(forKey: "scanner.channel") }
        set { defaults.set(newValue, forKey: "scanner.channel") }
    }
    /// Off after you tap Disconnect, on again when you connect.
    var autoReconnect: Bool {
        get { defaults.object(forKey: "scanner.autoReconnect") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "scanner.autoReconnect") }
    }

    var isConnected: Bool { tx != nil && peripheral?.state == .connected }
    private var everUp: Bool { savedID != nil }   // an adapter has worked before, so it's worth waiting for
    var isReconnecting: Bool { reconnecting }

    // Serial services used by ELM327-style adapters (most clones use FFF0).
    private let preferred: [CBUUID] = ["FFF0", "FFE0", "18F0", "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2", "BEEF"].map { CBUUID(string: $0) }

    /// Called at launch: if an adapter was used before, start the central right away so a pending reconnect
    /// (or a state-restoration relaunch) can complete without the page.
    func startAtLaunch() {
        guard savedID != nil, autoReconnect, central == nil else { return }
        makeCentral()
    }

    private func makeCentral() {
        central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionRestoreIdentifierKey: restoreID])
    }

    // MARK: - Commands from the page

    func connect() {
        autoReconnect = true
        if isConnected { toPage?("onConnected", name); return }   // already linked (e.g. the page was reloaded)
        pickRequested = true
        guard let c = central else { makeCentral(); return }   // first use: the Bluetooth permission prompt appears now
        handleState(c.state)
    }

    func write(_ text: String) {
        guard let p = peripheral, let t = tx else { return }
        let bytes = Array(text.utf8)
        let type: CBCharacteristicWriteType = t.properties.contains(.write) ? .withResponse : .withoutResponse
        var i = 0
        while i < bytes.count {
            let end = min(i + 20, bytes.count)            // 20 bytes fits every BLE MTU
            p.writeValue(Data(bytes[i..<end]), for: t, type: type)
            i = end
        }
    }

    /// Tap Disconnect: drop the link and stop reconnecting until the next Connect.
    func disconnect() {
        autoReconnect = false
        pickRequested = false
        reconnecting = false
        if scanning { central?.stopScan(); scanning = false }
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        peripheral = nil; rx = nil; tx = nil
    }

    // MARK: - Central

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        // iOS relaunched the app in the background to finish a connection that was pending or open.
        guard let p = (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral])?.first else { return }
        peripheral = p
        p.delegate = self
        name = p.name ?? "OBD adapter"
        reconnecting = p.state != .connected
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state != .poweredOn {
            if tx != nil {
                rx = nil; tx = nil
                linkDown()
            }
            if pickRequested { handleState(central.state) }
            return
        }
        if pickRequested { handleState(.poweredOn); return }
        // Powered on with no page request: resume the remembered adapter.
        if let p = peripheral {
            if p.state == .connected { p.discoverServices(nil) } else if autoReconnect { reconnect(p) }
        } else if autoReconnect, let id = savedID, let p = central.retrievePeripherals(withIdentifiers: [id]).first {
            peripheral = p
            p.delegate = self
            name = p.name ?? "OBD adapter"
            reconnect(p)
        }
    }

    private func handleState(_ state: CBManagerState) {
        switch state {
        case .poweredOn: startScan()
        case .poweredOff: fail("Bluetooth is off. Turn it on in Control Center, then try again.")
        case .unauthorized: fail("Bluetooth permission is off. Turn it on in Settings > Scanner > Bluetooth.")
        case .unsupported: fail("This device doesn't support Bluetooth LE.")
        default: break   // .unknown / .resetting: wait for the next update
        }
    }

    private func startScan() {
        guard let c = central, !scanning else { return }
        if let p = peripheral { c.cancelPeripheralConnection(p) }
        peripheral = nil; rx = nil; tx = nil; reconnecting = false
        found.removeAll()
        scanning = true
        toPage?("onStatus", "Looking for adapters...")
        c.scanForPeripherals(withServices: nil, options: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { [weak self] in self?.finishScan() }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let n = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name
        guard let n = n, !n.isEmpty else { return }
        found[peripheral.identifier] = (peripheral: peripheral, name: n, rssi: RSSI.intValue)
    }

    private func finishScan() {
        guard scanning else { return }
        central?.stopScan()
        scanning = false
        guard pickRequested else { return }
        let list = found.values.sorted { $0.rssi > $1.rssi }
        guard !list.isEmpty else {
            fail("No Bluetooth adapters found. Check the adapter is plugged in, the key is on, and other OBD apps are closed.")
            return
        }
        let sheet = UIAlertController(title: "Choose your adapter",
                                      message: "OBD adapters are often named OBDII, V-LINK, Vgate, OBDLink or a short code like V011.",
                                      preferredStyle: .actionSheet)
        for item in list.prefix(12) {
            sheet.addAction(UIAlertAction(title: item.name, style: .default) { [weak self] _ in
                self?.connectTo(item.peripheral, name: item.name)
            })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            self?.pickRequested = false
            self?.toPage?("onError", "cancel")
        })
        if let v = presenter?.view {
            sheet.popoverPresentationController?.sourceView = v
            sheet.popoverPresentationController?.sourceRect = CGRect(x: v.bounds.midX, y: v.bounds.midY, width: 1, height: 1)
        }
        presenter?.present(sheet, animated: true)
    }

    private func connectTo(_ p: CBPeripheral, name n: String) {
        guard let c = central else { return }
        if savedID != p.identifier { savedChannel = nil }
        peripheral = p
        name = n
        p.delegate = self
        toPage?("onStatus", "Connecting to \(n)...")
        c.connect(p, options: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            guard let self = self, self.pickRequested, self.tx == nil, self.peripheral === p else { return }
            self.central?.cancelPeripheralConnection(p)
            self.fail("Couldn't connect to \(n). Unplug the adapter for a few seconds and try again.")
        }
    }

    /// A pending connection: iOS keeps trying (no time limit) and completes it when the adapter is back.
    private func reconnect(_ p: CBPeripheral) {
        guard let c = central, autoReconnect else { return }
        reconnecting = true
        p.delegate = self
        c.connect(p, options: nil)
        toPage?("onLinkState", "reconnecting")
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        if pickRequested { toPage?("onStatus", "Opening the adapter...") }
        peripheral.discoverServices(nil)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if pickRequested { fail("Couldn't connect: \(error?.localizedDescription ?? "unknown error")"); return }
        if autoReconnect, peripheral === self.peripheral {
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.reconnect(peripheral) }
        }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral === self.peripheral else { return }
        let wasUp = tx != nil
        rx = nil; tx = nil
        if wasUp { linkDown() }
        if autoReconnect && everUp { reconnect(peripheral) } else if !autoReconnect { self.peripheral = nil }
    }

    private func linkDown() {
        let retry = autoReconnect && everUp
        onLinkDown?(retry)
        toPage?(retry ? "onLinkState" : "onDisconnect", retry ? "reconnecting" : "")
    }

    // MARK: - Peripheral

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let services = peripheral.services, !services.isEmpty else {
            if pickRequested { fail("This adapter didn't list any services.") }
            return
        }
        pendingServices = services.count
        for s in services { peripheral.discoverCharacteristics(nil, for: s) }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        pendingServices -= 1
        if pendingServices > 0 { return }
        chooseSerial(peripheral)
    }

    private func key(_ s: CBService, _ r: CBCharacteristic, _ t: CBCharacteristic) -> String {
        "\(s.uuid.uuidString)|\(r.uuid.uuidString)|\(t.uuid.uuidString)"
    }

    private func chooseSerial(_ p: CBPeripheral) {
        var pairs: [(CBService, CBCharacteristic, CBCharacteristic)] = []
        let services = (p.services ?? []).sorted { a, b in
            (preferred.contains(a.uuid) ? 0 : 1) < (preferred.contains(b.uuid) ? 0 : 1)
        }
        for s in services {
            let chars = s.characteristics ?? []
            for r in chars where r.properties.contains(.notify) || r.properties.contains(.indicate) {
                for t in chars where t.properties.contains(.write) || t.properties.contains(.writeWithoutResponse) {
                    pairs.append((s, r, t))
                }
            }
        }
        // the channel that worked last time first
        if let saved = savedChannel, let i = pairs.firstIndex(where: { key($0.0, $0.1, $0.2) == saved }) {
            pairs.insert(pairs.remove(at: i), at: 0)
        }
        guard let chosen = pairs.first else {
            if pickRequested { fail("This adapter has no serial service I recognise.") }
            return
        }
        rx = chosen.1
        tx = chosen.2
        savedChannel = key(chosen.0, chosen.1, chosen.2)
        p.setNotifyValue(true, for: chosen.1)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == rx else { return }
        if let e = error {
            if pickRequested { fail("Couldn't open the adapter: \(e.localizedDescription)") }
            return
        }
        let reconnected = !pickRequested
        pickRequested = false
        reconnecting = false
        savedID = peripheral.identifier
        if name.isEmpty { name = peripheral.name ?? "OBD adapter" }
        onLinkUp?(reconnected)
        toPage?(reconnected ? "onLinkState" : "onConnected", reconnected ? "up" : name)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == rx, let data = characteristic.value, !data.isEmpty else { return }
        let text = String(data: data, encoding: .isoLatin1) ?? String(decoding: data, as: UTF8.self)
        onData?(text)
    }

    private func fail(_ message: String) {
        pickRequested = false
        if scanning { central?.stopScan(); scanning = false }
        toPage?("onError", message)
    }
}
