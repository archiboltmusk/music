import BitChordCore
import Combine
import SwiftUI

#if !os(watchOS)
@MainActor
private final class MiniPlayerVM: ObservableObject {
    @Published var isShuffled = false
    @Published var repeatMode: Int = 0
    @Published var isFavorite = false
    @Published var showVolumeSlider = false
}

public struct MiniPlayerView: View {
    @Bindable private var engine: BitChordAudioEngine
    @StateObject private var vm = MiniPlayerVM()
    private let activeSidePanel: String?
    private let onOpenPlayer: () -> Void
    private let onToggleLyrics: () -> Void
    private let onToggleQueue: () -> Void
    private let onToggleFriends: () -> Void
    private let onOpenPipeline: () -> Void

    private let keyRed = Color(red: 0.98, green: 0.14, blue: 0.24)

    public init(
        engine: BitChordAudioEngine,
        activeSidePanel: String? = nil,
        onOpenPlayer: @escaping () -> Void = {},
        onToggleLyrics: @escaping () -> Void = {},
        onToggleQueue: @escaping () -> Void = {},
        onToggleFriends: @escaping () -> Void = {},
        onOpenPipeline: @escaping () -> Void = {}
    ) {
        self.engine = engine
        self.activeSidePanel = activeSidePanel
        self.onOpenPlayer = onOpenPlayer
        self.onToggleLyrics = onToggleLyrics
        self.onToggleQueue = onToggleQueue
        self.onToggleFriends = onToggleFriends
        self.onOpenPipeline = onOpenPipeline
    }

    public var body: some View {
        HStack(spacing: 14) {
            HStack(spacing: 11) {
                Button {
                    vm.isShuffled.toggle()
                } label: {
                    Image(systemName: "shuffle")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(vm.isShuffled ? keyRed : .white.opacity(0.65))
                }
                .buttonStyle(.plain)
                .help("Shuffle")

                Button {
                    engine.playPrevious()
                } label: {
                    Image(systemName: "backward.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(engine.currentTrack == nil ? 0.35 : 0.92))
                }
                .buttonStyle(.plain)
                .disabled(engine.currentTrack == nil)

                Button {
                    engine.togglePlayPause()
                } label: {
                    Image(systemName: engine.isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(.white.opacity(engine.currentTrack == nil ? 0.35 : 1.0))
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
                .disabled(engine.currentTrack == nil)

                Button {
                    engine.playNext()
                } label: {
                    Image(systemName: "forward.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(engine.currentTrack == nil ? 0.35 : 0.92))
                }
                .buttonStyle(.plain)
                .disabled(engine.currentTrack == nil)

                Button {
                    vm.repeatMode = (vm.repeatMode + 1) % 3
                } label: {
                    Image(systemName: vm.repeatMode == 2 ? "repeat.1" : "repeat")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(vm.repeatMode == 0 ? .white.opacity(0.65) : keyRed)
                }
                .buttonStyle(.plain)
                .help("Repeat")
            }

            Button(action: onOpenPlayer) {
                HStack(spacing: 10) {
                    if let artURL = engine.currentTrack?.artworkURL {
                        AsyncImage(url: artURL) { phase in
                            if case .success(let image) = phase {
                                image.resizable().scaledToFill()
                            } else {
                                pillArtPlaceholder
                            }
                        }
                        .frame(width: 36, height: 36)
                        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                    } else {
                        pillArtPlaceholder
                    }

                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 5) {
                            Text(engine.currentTrack?.title ?? "Nothing Playing")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                            if engine.currentTrack != nil {
                                Image(systemName: "headphones")
                                    .font(.system(size: 10))
                                    .foregroundStyle(.white.opacity(0.55))
                            }
                        }
                        Text(engine.currentTrack?.artist ?? "BitChord CoreAudio")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.6))
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            HStack(spacing: 11) {
                Button {
                    vm.isFavorite.toggle()
                } label: {
                    Image(systemName: vm.isFavorite ? "star.fill" : "star")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(vm.isFavorite ? keyRed : .white.opacity(0.7))
                }
                .buttonStyle(.plain)
                .help("Favorite")

                Menu {
                    Button("Open Now Playing") { onOpenPlayer() }
                    Button("Audio Pipeline") { onOpenPipeline() }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(.white.opacity(0.7))
                }
                .menuStyle(.borderlessButton)
                .frame(width: 18)

                Button(action: onToggleLyrics) {
                    Image(systemName: "quote.bubble")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(activeSidePanel == "lyrics" ? keyRed : .white.opacity(0.75))
                }
                .buttonStyle(.plain)
                .help("Lyrics")

                Button(action: onToggleQueue) {
                    Image(systemName: "list.bullet")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(activeSidePanel == "queue" ? keyRed : .white.opacity(0.75))
                }
                .buttonStyle(.plain)
                .help("Up Next")

                Button(action: onToggleFriends) {
                    Image(systemName: "person.2")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(activeSidePanel == "friends" ? keyRed : .white.opacity(0.75))
                }
                .buttonStyle(.plain)
                .help("Friends")

                Button {
                    vm.showVolumeSlider.toggle()
                } label: {
                    Image(systemName: engine.volume == 0 ? "speaker.slash.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.white.opacity(0.75))
                }
                .buttonStyle(.plain)
                .popover(isPresented: $vm.showVolumeSlider, arrowEdge: .top) {
                    HStack(spacing: 8) {
                        Image(systemName: "speaker.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                        Slider(
                            value: Binding(
                                get: { engine.volume },
                                set: { engine.setVolume($0) }
                            ),
                            in: 0...1
                        )
                        .frame(width: 110)
                        .tint(keyRed)
                        Image(systemName: "speaker.wave.3.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                    .padding(12)
                }
            }
        }
        .padding(.horizontal, 18)
        .frame(height: 58)
        .frame(maxWidth: 700)
        .background(
            Capsule(style: .continuous)
                .fill(Color(red: 0.118, green: 0.118, blue: 0.133).opacity(0.92))
        )
        .overlay(
            Capsule(style: .continuous)
                .stroke(Color.white.opacity(0.11), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.45), radius: 22, y: 10)
    }

    private var pillArtPlaceholder: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(Color.white.opacity(0.08))
            Image(systemName: "waveform")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white.opacity(0.7))
        }
        .frame(width: 36, height: 36)
    }
}
#endif
