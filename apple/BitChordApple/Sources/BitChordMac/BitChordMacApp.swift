#if os(macOS)
import BitChordAppleUI
import BitChordCore
import Combine
import SwiftUI

@MainActor
private final class BitChordMacAppModel: ObservableObject {
    let engine = BitChordAudioEngine()
    @Published var showQuickJump = false
}

@main
struct BitChordMacApp: App {
    @StateObject private var appModel = BitChordMacAppModel()

    var body: some Scene {
        WindowGroup("BitChord") {
            BitChordMacRootView(
                engine: appModel.engine,
                showQuickJump: $appModel.showQuickJump
            )
            .frame(minWidth: 1020, minHeight: 680)
            .onAppear {
                appModel.engine.configureAudioGraph()
            }
        }
        .commands {
            CommandGroup(after: .toolbar) {
                Button("Quick Jump in Queue") {
                    appModel.showQuickJump = true
                }
                .keyboardShortcut("k", modifiers: [.command, .shift])
            }
        }

        MenuBarExtra(
            appModel.engine.currentTrack?.title ?? "BitChord",
            systemImage: appModel.engine.isPlaying ? "waveform.circle.fill" : "music.note"
        ) {
            VStack(alignment: .leading, spacing: 8) {
                Text(appModel.engine.currentTrack?.title ?? "Nothing Playing")
                    .font(.headline)
                Text(appModel.engine.currentTrack?.artist ?? "BitChord CoreAudio")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                Divider()

                HStack(spacing: 16) {
                    Button {
                        appModel.engine.playPrevious()
                    } label: {
                        Image(systemName: "backward.fill")
                    }
                    Button {
                        appModel.engine.togglePlayPause()
                    } label: {
                        Image(systemName: appModel.engine.isPlaying ? "pause.fill" : "play.fill")
                    }
                    Button {
                        appModel.engine.playNext()
                    } label: {
                        Image(systemName: "forward.fill")
                    }
                }

                Divider()

                Button("Quick Jump...") {
                    appModel.showQuickJump = true
                }
            }
            .padding(10)
            .frame(width: 240)
        }
    }
}
#endif
