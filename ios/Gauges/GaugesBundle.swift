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
/// Calm style: a big number, a small unit and a plain label under it. Color only when something is wrong;
/// a reading that isn't current is dimmed with a small clock, and the whole card says so when iOS marks it stale.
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
                        Banner(state: context.state, stale: context.isStale)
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
        let items = context.state.items, old = context.isStale
        if family == .small {
            // CarPlay Dashboard / Watch. 1: one big number. 2: a row. 3: two on top, one below. 4: 2 x 2.
            VStack(alignment: .leading, spacing: 6) {
                Banner(state: context.state, stale: old)
                switch items.count {
                case 0, 1:
                    GaugeCell(item: items[safe: 0], size: 34, dim: old)
                case 2:
                    HStack(alignment: .top, spacing: 8) { cells(items, 0..<2, size: 26, old: old) }
                default:
                    HStack(alignment: .top, spacing: 8) { cells(items, 0..<2, size: 22, old: old) }
                    HStack(alignment: .top, spacing: 8) { cells(items, 2..<min(4, items.count), size: 22, old: old, fill: items.count == 4) }
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
        } else {
            // Lock Screen / StandBy. 1: one large value. 2: two columns. 3: three across. 4: 2 x 2.
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Text(context.attributes.vehicle).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).lineLimit(1)
                    Spacer()
                    Banner(state: context.state, stale: old)
                }
                switch items.count {
                case 0, 1:
                    GaugeCell(item: items[safe: 0], size: 46, dim: old)
                case 2:
                    HStack(alignment: .top, spacing: 12) { cells(items, 0..<2, size: 36, old: old) }
                case 3:
                    HStack(alignment: .top, spacing: 10) { cells(items, 0..<3, size: 30, old: old) }
                default:
                    HStack(alignment: .top, spacing: 12) { cells(items, 0..<2, size: 28, old: old) }
                    HStack(alignment: .top, spacing: 12) { cells(items, 2..<4, size: 28, old: old) }
                }
            }
            .padding(16)
        }
    }

    /// Equal-width columns, each reading left-aligned in its own column.
    @ViewBuilder
    private func cells(_ items: [GaugeAttributes.Item], _ r: Range<Int>, size: CGFloat, old: Bool, fill: Bool = true) -> some View {
        ForEach(Array(r), id: \.self) { i in
            GaugeCell(item: items[safe: i], size: size, dim: old).frame(maxWidth: .infinity, alignment: .leading)
        }
        if !fill { Spacer().frame(maxWidth: .infinity) }
    }
}

/// Number on top, unit beside it, plain label underneath. A stale reading is dimmed and carries a small clock.
struct GaugeCell: View {
    let item: GaugeAttributes.Item?
    let size: CGFloat
    var trailing = false
    var dim = false

    var body: some View {
        let stale = dim || (item?.stale ?? false)
        VStack(alignment: trailing ? .trailing : .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(item?.value ?? "—")
                    .font(.system(size: size, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(stale ? AnyShapeStyle(HierarchicalShapeStyle.secondary) : AnyShapeStyle(levelColor(item?.level ?? 0)))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if let u = item?.unit, !u.isEmpty {
                    Text(u).font(.system(size: max(11, size * 0.42), weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
                }
                if stale && item?.value != nil && item?.value != "—" {
                    Image(systemName: "clock").font(.system(size: max(9, size * 0.3))).foregroundStyle(.secondary)
                        .accessibilityLabel("Not current")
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
    var stale = false
    var body: some View {
        if !state.alert.isEmpty {
            Label(state.alert, systemImage: "exclamationmark.octagon.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.red)
                .lineLimit(1)
        } else if !state.status.isEmpty || stale {
            Text(state.status.isEmpty ? "Not updating" : state.status)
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
