import BitChordCore
import SwiftUI

#if !os(watchOS)
public struct QueueView: View {
    @Bindable private var engine: BitChordAudioEngine

    public init(engine: BitChordAudioEngine) {
        self.engine = engine
    }

    public var body: some View {
        Group {
            if engine.queue.isEmpty {
                ContentUnavailableView(
                    "Queue is Empty",
                    systemImage: "music.note.list",
                    description: Text("Tracks queued from BitChord will appear here.")
                )
            } else {
                List(Array(engine.queue.enumerated()), id: \.element.id) { idx, track in
                    Button {
                        engine.jumpTo(index: idx)
                    } label: {
                        HStack(spacing: 12) {
                            Text("\(idx + 1)")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                                .frame(width: 24, alignment: .trailing)

                            VStack(alignment: .leading, spacing: 2) {
                                Text(track.title)
                                    .font(.body.weight(idx == engine.currentQueueIndex ? .semibold : .regular))
                                    .lineLimit(1)
                                Text(track.artist)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }

                            Spacer()

                            Text("\(track.formatName) · \(String(format: "%.1f", track.sampleRateHz / 1000))kHz")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)

                            if idx == engine.currentQueueIndex {
                                Image(systemName: engine.isPlaying ? "waveform" : "pause.fill")
                                    .foregroundStyle(.tint)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .navigationTitle("Up Next")
    }
}
#endif
