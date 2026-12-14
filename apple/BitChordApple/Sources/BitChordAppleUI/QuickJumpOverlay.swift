import BitChordCore
import Combine
import SwiftUI

#if !os(watchOS)
@MainActor
private final class QuickJumpModel: ObservableObject {
    @Published var query = ""
}

public struct QuickJumpOverlay: View {
    @Bindable private var engine: BitChordAudioEngine
    @Binding private var isPresented: Bool
    @StateObject private var model = QuickJumpModel()

    public init(engine: BitChordAudioEngine, isPresented: Binding<Bool>) {
        self.engine = engine
        self._isPresented = isPresented
    }

    private var filteredTracks: [(index: Int, track: BitChordTrack)] {
        let indexed = engine.queue.enumerated().map { ($0.offset, $0.element) }
        let trimmed = model.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return indexed }
        return indexed.filter { _, track in
            track.title.lowercased().contains(trimmed)
                || track.artist.lowercased().contains(trimmed)
                || track.album.lowercased().contains(trimmed)
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                TextField("Quick Jump in Queue...", text: $model.query)
                    .textFieldStyle(.plain)
                    .font(.title3)
                Button("Esc") {
                    isPresented = false
                }
                .buttonStyle(.bordered)
                .keyboardShortcut(.escape, modifiers: [])
            }
            .padding(14)

            Divider()

            if filteredTracks.isEmpty {
                ContentUnavailableView(
                    "No Matching Tracks",
                    systemImage: "music.note",
                    description: Text("Try another title, artist, or album.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List(filteredTracks, id: \.track.id) { item in
                    Button {
                        engine.jumpTo(index: item.index)
                        isPresented = false
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.track.title)
                                    .font(.body.weight(item.index == engine.currentQueueIndex ? .semibold : .regular))
                                Text(item.track.artist)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if item.index == engine.currentQueueIndex {
                                Image(systemName: "speaker.wave.2.fill")
                                    .foregroundStyle(.tint)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 340)
        #endif
    }
}
#endif
