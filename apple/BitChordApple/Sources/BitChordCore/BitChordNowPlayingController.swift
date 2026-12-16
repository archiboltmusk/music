import Foundation

#if canImport(MediaPlayer) && (os(iOS) || os(macOS))
import MediaPlayer
#endif

public struct NowPlayingMetadata: Sendable, Equatable {
    public let title: String
    public let artist: String
    public let album: String
    public let durationSec: Double
    public let elapsedSec: Double
    public let playbackRate: Double

    public init(
        title: String,
        artist: String,
        album: String,
        durationSec: Double,
        elapsedSec: Double,
        playbackRate: Double
    ) {
        self.title = title
        self.artist = artist
        self.album = album
        self.durationSec = durationSec
        self.elapsedSec = elapsedSec
        self.playbackRate = playbackRate
    }

    public static func from(
        track: BitChordTrack,
        elapsedSec: Double,
        durationSec: Double,
        isPlaying: Bool
    ) -> NowPlayingMetadata {
        NowPlayingMetadata(
            title: track.title,
            artist: track.artist,
            album: track.album,
            durationSec: durationSec > 0 ? durationSec : track.durationSec,
            elapsedSec: max(0, elapsedSec),
            playbackRate: isPlaying ? 1.0 : 0.0
        )
    }
}

@MainActor
public final class BitChordNowPlayingController {
    public static let shared = BitChordNowPlayingController()

    private weak var engine: BitChordAudioEngine?
    private var commandsRegistered = false

    private init() {}

    public func attach(to engine: BitChordAudioEngine) {
        self.engine = engine
        registerRemoteCommandsIfNeeded()
        syncNowPlaying()
    }

    public func syncNowPlaying() {
        guard let engine else { return }
        #if canImport(MediaPlayer) && (os(iOS) || os(macOS))
        let center = MPNowPlayingInfoCenter.default()
        guard let track = engine.currentTrack else {
            center.nowPlayingInfo = nil
            return
        }
        let meta = NowPlayingMetadata.from(
            track: track,
            elapsedSec: engine.positionSec,
            durationSec: engine.durationSec,
            isPlaying: engine.isPlaying
        )
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: meta.title,
            MPMediaItemPropertyArtist: meta.artist,
            MPMediaItemPropertyAlbumTitle: meta.album,
            MPMediaItemPropertyPlaybackDuration: meta.durationSec,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: meta.elapsedSec,
            MPNowPlayingInfoPropertyPlaybackRate: meta.playbackRate,
        ]
        if let artworkURL = track.artworkURL {
            info[MPMediaItemPropertyAssetURL] = artworkURL
        }
        center.nowPlayingInfo = info
        #endif
    }

    private func registerRemoteCommandsIfNeeded() {
        guard !commandsRegistered else { return }
        commandsRegistered = true

        #if canImport(MediaPlayer) && (os(iOS) || os(macOS))
        let commandCenter = MPRemoteCommandCenter.shared()

        commandCenter.playCommand.isEnabled = true
        commandCenter.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let engine = self?.engine else { return }
                if !engine.isPlaying {
                    engine.togglePlayPause()
                }
                self?.syncNowPlaying()
            }
            return .success
        }

        commandCenter.pauseCommand.isEnabled = true
        commandCenter.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let engine = self?.engine else { return }
                if engine.isPlaying {
                    engine.togglePlayPause()
                }
                self?.syncNowPlaying()
            }
            return .success
        }

        commandCenter.togglePlayPauseCommand.isEnabled = true
        commandCenter.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.engine?.togglePlayPause()
                self?.syncNowPlaying()
            }
            return .success
        }

        commandCenter.nextTrackCommand.isEnabled = true
        commandCenter.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.engine?.playNext()
                self?.syncNowPlaying()
            }
            return .success
        }

        commandCenter.previousTrackCommand.isEnabled = true
        commandCenter.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.engine?.playPrevious()
                self?.syncNowPlaying()
            }
            return .success
        }

        commandCenter.changePlaybackPositionCommand.isEnabled = true
        commandCenter.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            let targetSec = posEvent.positionTime
            Task { @MainActor in
                self?.engine?.seek(to: targetSec)
                self?.syncNowPlaying()
            }
            return .success
        }
        #endif
    }
}
