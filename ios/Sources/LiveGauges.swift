import ActivityKit
import Foundation

/// Starts, updates and ends the Live Activity (Lock Screen, Dynamic Island, CarPlay Dashboard on iOS 26).
/// Besides showing the gauges, a running Live Activity gives the app's Bluetooth the same privileges in the
/// background as on screen (iOS 26+, Core Bluetooth docs), so it's started as soon as you connect.
/// A Live Activity can only *start* while the app is on screen; updates work in the background, and the card is
/// kept through Bluetooth drops (it shows "Reconnecting…") so it doesn't need restarting. iOS ends any Live
/// Activity after about 8 hours.
final class LiveGauges {
    static let shared = LiveGauges()

#if LIVE_ACTIVITY
    private var activity: Activity<GaugeAttributes>?
    private var vehicle = ""
    private var last: GaugeAttributes.ContentState?
    private var lastSent = Date.distantPast

    func update(vehicle: String, items: [GaugeText], alert: String, status: String) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let state = GaugeAttributes.ContentState(
            items: items.map { GaugeAttributes.Item(label: $0.label, value: $0.value, unit: $0.unit, level: $0.level, stale: $0.stale ? true : nil) },
            alert: alert, status: status)
        let now = Date()
        if state == last && now.timeIntervalSince(lastSent) < 30 { return }   // nothing changed
        if activity == nil {   // pick up a card left from before a background relaunch
            activity = Activity<GaugeAttributes>.activities.first { $0.activityState == .active }
            if let a = activity { self.vehicle = a.attributes.vehicle }
        }
        last = state
        lastSent = now
        let content = ActivityContent(state: state, staleDate: now.addingTimeInterval(180))
        if let a = activity, a.activityState == .active, vehicle == self.vehicle {
            Task { await a.update(content) }
            return
        }
        if let old = activity { Task { await old.end(nil, dismissalPolicy: .immediate) } }
        self.vehicle = vehicle
        activity = try? Activity.request(attributes: GaugeAttributes(vehicle: vehicle), content: content, pushType: nil)
    }

    func end() {
        last = nil
        let all = Activity<GaugeAttributes>.activities
        activity = nil
        for a in all { Task { await a.end(nil, dismissalPolicy: .immediate) } }
    }
#else
    // "Scanner Basic" build: no widget extension, so no Live Activity.
    func update(vehicle: String, items: [GaugeText], alert: String, status: String) {}
    func end() {}
#endif
}
