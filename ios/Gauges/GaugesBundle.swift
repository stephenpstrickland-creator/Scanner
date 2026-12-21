import ActivityKit
import SwiftUI
import WidgetKit

@main
struct GaugesBundle: WidgetBundle {
    var body: some Widget {
        GaugeLiveActivity()
    }
}

/// Live gauges: Lock Screen / StandBy (medium), CarPlay Dashboard and Apple Watch Smart Stack (small), Dynamic Island.
/// Calm style: a big number, a small unit and a plain label under it. Color only when something is wrong.
/// Shows the 1 to 4 items picked in Settings > CarPlay & Lock Screen, in the order they were picked.
struct GaugeLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GaugeAttributes.self) { context in
            GaugeCard(context: context)
                .activityBackgroundTint(Color.black.opacity(0.82))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let items = context.state.items
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { GaugeCell(item: items[safe: 0], size: 30) }
                DynamicIslandExpandedRegion(.trailing) { GaugeCell(item: items[safe: 1], size: 30, trailing: true) }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
                        if items.count > 2 {
                            HStack(alignment: .top) {
                                GaugeCell(item: items[safe: 2], size: 24)
                                Spacer()
                                if items.count > 3 { GaugeCell(item: items[safe: 3], size: 24, trailing: true) }
                            }
                        }
                        Banner(state: context.state)
                    }
                }
            } compactLeading: {
                CompactValue(item: items[safe: 0])
            } compactTrailing: {
                CompactValue(item: items[safe: 1] ?? items[safe: 0])
            } minimal: {
                CompactValue(item: items.first { $0.level > 0 } ?? items[safe: 0])
            }
        }
        .supplementalActivityFamilies([.small, .medium])
    }
}

struct GaugeCard: View {
    let context: ActivityViewContext<GaugeAttributes>
    @Environment(\.activityFamily) private var family

    var body: some View {
        let items = context.state.items
        if family == .small {
            // CarPlay Dashboard / Watch: big numbers in a 2 x 2 grid (or a row for 1-2 items), a warning line on top when needed
            VStack(alignment: .leading, spacing: 6) {
                Banner(state: context.state)
                let rows = stride(from: 0, to: max(items.count, 1), by: 2).map { $0 }
                ForEach(rows, id: \.self) { r in
                    HStack(alignment: .top, spacing: 8) {
                        GaugeCell(item: items[safe: r], size: items.count > 2 ? 22 : 28)
                        Spacer(minLength: 0)
                        if r + 1 < items.count { GaugeCell(item: items[safe: r + 1], size: items.count > 2 ? 22 : 28, trailing: true) }
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 6) {
                    Text(context.attributes.vehicle).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).lineLimit(1)
                    Spacer()
                    Banner(state: context.state)
                }
                HStack(alignment: .top) {
                    ForEach(Array(items.enumerated()), id: \.offset) { i, it in
                        GaugeCell(item: it, size: items.count > 3 ? 28 : 32)
                        if i < items.count - 1 { Spacer(minLength: 6) }
                    }
                }
            }
            .padding(16)
        }
    }
}

/// Number on top, unit beside it, plain label underneath.
struct GaugeCell: View {
    let item: GaugeAttributes.Item?
    let size: CGFloat
    var trailing = false

    var body: some View {
        VStack(alignment: trailing ? .trailing : .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(item?.value ?? "—")
                    .font(.system(size: size, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(levelColor(item?.level ?? 0))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if let u = item?.unit, !u.isEmpty {
                    Text(u).font(.system(size: max(11, size * 0.42), weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Text(item?.label ?? "")
                .font(.system(size: max(11, size * 0.42)))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }
}

struct CompactValue: View {
    let item: GaugeAttributes.Item?
    var body: some View {
        Text(item?.value ?? "—")
            .font(.system(size: 15, weight: .semibold))
            .monospacedDigit()
            .foregroundStyle(levelColor(item?.level ?? 0))
    }
}

/// The one line that appears only when something needs attention (or the link is down).
struct Banner: View {
    let state: GaugeAttributes.ContentState
    var body: some View {
        if !state.alert.isEmpty {
            Label(state.alert, systemImage: "exclamationmark.triangle.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.red)
                .lineLimit(1)
        } else if !state.status.isEmpty {
            Text(state.status)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }
}

func levelColor(_ level: Int) -> Color {
    switch level {
    case 2: return .red
    case 1: return .orange
    default: return .primary
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
