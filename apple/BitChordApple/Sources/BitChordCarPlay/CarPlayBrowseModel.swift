import BitChordCore
import Foundation

public struct CarPlayBrowseItem: Identifiable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let track: BitChordTrack?
    public let queueIndex: Int?

    public init(
        id: String,
        title: String,
        subtitle: String,
        track: BitChordTrack? = nil,
        queueIndex: Int? = nil
    ) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.track = track
        self.queueIndex = queueIndex
    }
}

public struct CarPlayBrowseSection: Identifiable, Sendable, Equatable {
    public let id: String
    public let header: String?
    public let items: [CarPlayBrowseItem]

    public init(id: String, header: String?, items: [CarPlayBrowseItem]) {
        self.id = id
        self.header = header
        self.items = items
    }
}

@MainActor
public final class BitChordCarPlayCoordinator {
    public let engine: BitChordAudioEngine
    public let library: BitChordLibraryStore

    public init(
        engine: BitChordAudioEngine,
        library: BitChordLibraryStore = BitChordLibraryStore()
    ) {
        self.engine = engine
        self.library = library
    }

    public func librarySections() -> [CarPlayBrowseSection] {
        var sections: [CarPlayBrowseSection] = []

        if let current = engine.currentTrack {
            let status = engine.isPlaying ? "Playing" : "Paused"
            sections.append(
                CarPlayBrowseSection(
                    id: "now-playing",
                    header: "Resume",
                    items: [
                        CarPlayBrowseItem(
                            id: "resume:\(current.id)",
                            title: current.title,
                            subtitle: "\(status) · \(current.artist) · \(current.formatName)",
                            track: current,
                            queueIndex: engine.currentQueueIndex >= 0 ? engine.currentQueueIndex : 0
                        )
                    ]
                )
            )
        }

        let localTracks = library.tracks
        let localItems: [CarPlayBrowseItem]
        if localTracks.isEmpty {
            localItems = [
                CarPlayBrowseItem(
                    id: "empty-library",
                    title: "No Local Tracks Yet",
                    subtitle: "Import FLAC, ALAC, or WAV files in the Music iOS app"
                )
            ]
        } else {
            localItems = localTracks.enumerated().map { idx, track in
                CarPlayBrowseItem(
                    id: "library:\(track.id)",
                    title: track.title,
                    subtitle: "\(track.artist) · \(track.formatName) \(Int(track.sampleRateHz / 1000))kHz",
                    track: track,
                    queueIndex: idx
                )
            }
        }

        sections.append(
            CarPlayBrowseSection(
                id: "local-library",
                header: "Library",
                items: localItems
            )
        )
        return sections
    }

    public func queueSections() -> [CarPlayBrowseSection] {
        let items: [CarPlayBrowseItem]
        if engine.queue.isEmpty {
            items = [
                CarPlayBrowseItem(
                    id: "empty-queue",
                    title: "Queue is Empty",
                    subtitle: "Pick a track from Library to start playing"
                )
            ]
        } else {
            items = engine.queue.enumerated().map { idx, track in
                let marker = idx == engine.currentQueueIndex ? "▶ " : ""
                return CarPlayBrowseItem(
                    id: "queue:\(idx):\(track.id)",
                    title: "\(marker)\(track.title)",
                    subtitle: "\(track.artist) · \(track.qualityTier.rawValue)",
                    track: track,
                    queueIndex: idx
                )
            }
        }

        return [
            CarPlayBrowseSection(
                id: "up-next",
                header: "Up Next",
                items: items
            )
        ]
    }

    @discardableResult
    public func selectLibraryItem(_ item: CarPlayBrowseItem) -> Bool {
        guard let track = item.track else { return false }
        if item.id.hasPrefix("resume:") {
            if !engine.isPlaying {
                engine.togglePlayPause()
            }
            BitChordNowPlayingController.shared.syncNowPlaying()
            return true
        }
        let tracks = library.tracks.isEmpty ? [track] : library.tracks
        let startIndex = item.queueIndex ?? tracks.firstIndex(of: track) ?? 0
        engine.setQueue(tracks, startIndex: startIndex)
        if !engine.isPlaying {
            engine.togglePlayPause()
        }
        BitChordNowPlayingController.shared.syncNowPlaying()
        return true
    }

    @discardableResult
    public func selectQueueItem(_ item: CarPlayBrowseItem) -> Bool {
        guard let idx = item.queueIndex, engine.queue.indices.contains(idx) else {
            return false
        }
        engine.jumpTo(index: idx)
        if !engine.isPlaying {
            engine.togglePlayPause()
        }
        BitChordNowPlayingController.shared.syncNowPlaying()
        return true
    }
}
