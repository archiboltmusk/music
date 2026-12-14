import AVFoundation
import CryptoKit
import Foundation
import Observation

public struct CuratedRadioStation: Identifiable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let tagline: String
    public let streamURL: URL
    public let genre: String

    public init(id: String, name: String, tagline: String, streamURL: URL, genre: String) {
        self.id = id
        self.name = name
        self.tagline = tagline
        self.streamURL = streamURL
        self.genre = genre
    }

    public func toTrack() -> BitChordTrack {
        BitChordTrack(
            id: "radio:\(id)",
            title: name,
            artist: genre,
            album: "Live Radio · 24/7",
            durationSec: 0,
            sampleRateHz: 48000,
            bitDepth: 24,
            formatName: "STREAM",
            sourceName: "Live Radio",
            streamURL: streamURL
        )
    }
}

public enum BitChordRadioCatalog {
    public static let stations: [CuratedRadioStation] = [
        CuratedRadioStation(
            id: "rp-main",
            name: "Radio Paradise · Main Mix",
            tagline: "Eclectic ad-free global rock, world & electronic",
            streamURL: URL(string: "https://stream.radioparadise.com/aac-320")!,
            genre: "Eclectic · 320 kbps"
        ),
        CuratedRadioStation(
            id: "rp-mellow",
            name: "Radio Paradise · Mellow Mix",
            tagline: "Warm acoustic, indie & late-night chill",
            streamURL: URL(string: "https://stream.radioparadise.com/mellow-320")!,
            genre: "Mellow · 320 kbps"
        ),
        CuratedRadioStation(
            id: "somafm-groove",
            name: "SomaFM · Groove Salad",
            tagline: "Ambient & downtempo beats from San Francisco",
            streamURL: URL(string: "https://ice2.somafm.com/groovesalad-256-mp3")!,
            genre: "Downtempo · 256 kbps"
        ),
        CuratedRadioStation(
            id: "somafm-drone",
            name: "SomaFM · Drone Zone",
            tagline: "Deep atmospheric ambient for focus & sleep",
            streamURL: URL(string: "https://ice2.somafm.com/dronezone-256-mp3")!,
            genre: "Ambient · 256 kbps"
        ),
        CuratedRadioStation(
            id: "nts-1",
            name: "NTS Radio · Channel 1",
            tagline: "Live underground DJs & global culture 24/7",
            streamURL: URL(string: "https://stream-relay-geo.ntslive.net/stream")!,
            genre: "Live · London"
        ),
        CuratedRadioStation(
            id: "nts-2",
            name: "NTS Radio · Channel 2",
            tagline: "Experimental, jazz, hip-hop & club sets",
            streamURL: URL(string: "https://stream-relay-geo.ntslive.net/stream2")!,
            genre: "Live · Global"
        )
    ]
}

public struct LyricLine: Identifiable, Sendable, Equatable {
    public let id: Int
    public let timeSec: Double?
    public let text: String
}

public struct LyricsResult: Sendable, Equatable {
    public let synced: Bool
    public let lines: [LyricLine]
    public let source: String
}

public enum BitChordLyricsService {
    public static func fetchLyrics(title: String, artist: String, album: String = "", durationSec: Double = 0) async -> LyricsResult? {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanArtist = artist.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanTitle.isEmpty else { return nil }

        var components = URLComponents(string: "https://lrclib.net/api/get")!
        var items = [
            URLQueryItem(name: "track_name", value: cleanTitle),
            URLQueryItem(name: "artist_name", value: cleanArtist)
        ]
        if !album.isEmpty {
            items.append(URLQueryItem(name: "album_name", value: album))
        }
        if durationSec > 0 {
            items.append(URLQueryItem(name: "duration", value: "\(Int(durationSec.rounded()))"))
        }
        components.queryItems = items

        if let url = components.url, let parsed = await requestLrcLib(url: url) {
            return parsed
        }

        var searchComp = URLComponents(string: "https://lrclib.net/api/search")!
        searchComp.queryItems = [
            URLQueryItem(name: "q", value: "\(cleanArtist) \(cleanTitle)".trimmingCharacters(in: .whitespaces))
        ]
        if let searchURL = searchComp.url {
            return await requestLrcLibSearch(url: searchURL)
        }
        return nil
    }

    private static func requestLrcLib(url: URL) async -> LyricsResult? {
        var req = URLRequest(url: url)
        req.timeoutInterval = 12
        req.setValue("BitChordMac/2.0", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        return parseLrcLibObject(json)
    }

    private static func requestLrcLibSearch(url: URL) async -> LyricsResult? {
        var req = URLRequest(url: url)
        req.timeoutInterval = 12
        req.setValue("BitChordMac/2.0", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              let first = arr.first else {
            return nil
        }
        return parseLrcLibObject(first)
    }

    private static func parseLrcLibObject(_ json: [String: Any]) -> LyricsResult? {
        if let synced = json["syncedLyrics"] as? String, !synced.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let lines = parseLRC(synced)
            if !lines.isEmpty {
                return LyricsResult(synced: true, lines: lines, source: "LRCLIB (Synced)")
            }
        }
        if let plain = json["plainLyrics"] as? String, !plain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let lines = plain
                .components(separatedBy: .newlines)
                .enumerated()
                .map { LyricLine(id: $0.offset, timeSec: nil, text: $0.element) }
            return LyricsResult(synced: false, lines: lines, source: "LRCLIB (Plain)")
        }
        return nil
    }

    public static func parseLRC(_ raw: String) -> [LyricLine] {
        var out: [LyricLine] = []
        let pattern = #"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)"#
        let regex = try? NSRegularExpression(pattern: pattern)
        for line in raw.components(separatedBy: .newlines) {
            let ns = line as NSString
            guard let match = regex?.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { continue }
            let minStr = ns.substring(with: match.range(at: 1))
            let secStr = ns.substring(with: match.range(at: 2))
            let fracRange = match.range(at: 3)
            let fracStr = fracRange.location != NSNotFound ? ns.substring(with: fracRange) : "0"
            let text = ns.substring(with: match.range(at: 4)).trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty, let m = Double(minStr), let s = Double(secStr) else { continue }
            let divisor = pow(10.0, Double(fracStr.count))
            let frac = (Double(fracStr) ?? 0) / max(1.0, divisor)
            let time = m * 60.0 + s + frac
            out.append(LyricLine(id: out.count, timeSec: time, text: text))
        }
        return out.sorted { ($0.timeSec ?? 0) < ($1.timeSec ?? 0) }
    }
}

public enum BitChordSearchService {
    public static func searchCatalog(query: String, limit: Int = 25) async -> [BitChordTrack] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        var components = URLComponents(string: "https://itunes.apple.com/search")!
        components.queryItems = [
            URLQueryItem(name: "term", value: trimmed),
            URLQueryItem(name: "media", value: "music"),
            URLQueryItem(name: "entity", value: "song"),
            URLQueryItem(name: "limit", value: "\(limit)")
        ]
        guard let url = components.url else { return [] }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let results = json["results"] as? [[String: Any]] else {
            return []
        }

        return results.compactMap { item in
            guard let trackName = item["trackName"] as? String else { return nil }
            let artistName = item["artistName"] as? String ?? "Unknown Artist"
            let albumName = item["collectionName"] as? String ?? ""
            let trackId = (item["trackId"] as? NSNumber)?.stringValue ?? UUID().uuidString
            let durationMs = item["trackTimeMillis"] as? Double ?? 0
            let previewURL = (item["previewUrl"] as? String).flatMap(URL.init(string:))
            let artString = (item["artworkUrl100"] as? String)?.replacingOccurrences(of: "100x100bb", with: "600x600bb")
            let artURL = artString.flatMap(URL.init(string:))
            return BitChordTrack(
                id: "itunes:\(trackId)",
                title: trackName,
                artist: artistName,
                album: albumName,
                durationSec: durationMs > 0 ? durationMs / 1000.0 : 30.0,
                sampleRateHz: 44100,
                bitDepth: 16,
                formatName: "AAC",
                sourceName: "Catalog Preview",
                streamURL: previewURL,
                artworkURL: artURL
            )
        }
    }
}

public struct PlayHistoryEntry: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let trackId: String
    public let title: String
    public let artist: String
    public let sourceName: String
    public let playedAt: Date
    public let durationSec: Double
}

public enum BitChordStatsWindow: String, CaseIterable, Sendable {
    case sevenDays = "7 Days"
    case thirtyDays = "30 Days"
    case allTime = "All Time"
}

public struct BitChordStatsSummary: Sendable {
    public let totalPlays: Int
    public let totalMinutes: Int
    public let uniqueTracks: Int
    public let uniqueArtists: Int
    public let hourlyMinutes: [Int]
    public let peakHour: Int?
    public let timePersona: String
    public let topArtists: [(artist: String, plays: Int, minutes: Int)]
    public let topTracks: [(title: String, artist: String, plays: Int, minutes: Int)]
}

@MainActor
@Observable
public final class BitChordStatsStore {
    public private(set) var history: [PlayHistoryEntry] = []
    private let defaultsKey = "bitchord.apple.playHistory"

    public init() {
        if let data = UserDefaults.standard.data(forKey: defaultsKey),
           let decoded = try? JSONDecoder().decode([PlayHistoryEntry].self, from: data) {
            self.history = decoded
        }
    }

    public func recordPlay(track: BitChordTrack) {
        let entry = PlayHistoryEntry(
            id: UUID().uuidString,
            trackId: track.id,
            title: track.title,
            artist: track.artist,
            sourceName: track.sourceName,
            playedAt: Date(),
            durationSec: track.durationSec
        )
        history.insert(entry, at: 0)
        if history.count > 500 {
            history = Array(history.prefix(500))
        }
        persist()
    }

    public func clear() {
        history.removeAll()
        persist()
    }

    public var totalPlays: Int { history.count }

    public var topArtists: [(artist: String, count: Int)] {
        let grouped = Dictionary(grouping: history, by: { $0.artist })
        return grouped
            .map { (artist: $0.key, count: $0.value.count) }
            .sorted { $0.count > $1.count }
    }

    public var topTracks: [(title: String, artist: String, count: Int)] {
        let grouped = Dictionary(grouping: history, by: { "\($0.title)||\($0.artist)" })
        return grouped.compactMap { _, entries in
            guard let first = entries.first else { return nil }
            return (title: first.title, artist: first.artist, count: entries.count)
        }.sorted { $0.count > $1.count }
    }

    public func summary(for window: BitChordStatsWindow) -> BitChordStatsSummary {
        let cutoff: Date?
        switch window {
        case .sevenDays: cutoff = Calendar.current.date(byAdding: .day, value: -7, to: Date())
        case .thirtyDays: cutoff = Calendar.current.date(byAdding: .day, value: -30, to: Date())
        case .allTime: cutoff = nil
        }
        let filtered = history.filter { entry in
            guard let cutoff else { return true }
            return entry.playedAt >= cutoff
        }

        var hourlySec = Array(repeating: 0.0, count: 24)
        var totalSec = 0.0
        for item in filtered {
            let sec = item.durationSec > 0 ? item.durationSec : 180.0
            totalSec += sec
            let hr = Calendar.current.component(.hour, from: item.playedAt)
            if (0..<24).contains(hr) {
                hourlySec[hr] += sec
            }
        }
        let hourlyMinutes = hourlySec.map { Int(($0 / 60.0).rounded()) }
        let maxMin = hourlyMinutes.max() ?? 0
        let peakHour = maxMin > 0 ? hourlyMinutes.firstIndex(of: maxMin) : nil

        let persona: String
        if let peakHour {
            switch peakHour {
            case 5..<12: persona = "Morning Listener"
            case 12..<17: persona = "Afternoon Groove"
            case 17..<22: persona = "Evening Chill"
            default: persona = "Night Owl"
            }
        } else {
            persona = "Fresh Start"
        }

        let artistGroups = Dictionary(grouping: filtered, by: { $0.artist })
        let topArtistsList = artistGroups.map { artist, items in
            let mins = Int((items.reduce(0.0) { $0 + ($1.durationSec > 0 ? $1.durationSec : 180.0) } / 60.0).rounded())
            return (artist: artist, plays: items.count, minutes: max(1, mins))
        }.sorted { $0.plays > $1.plays }

        let trackGroups = Dictionary(grouping: filtered, by: { "\($0.title)||\($0.artist)" })
        let topTracksList = trackGroups.compactMap { _, items -> (title: String, artist: String, plays: Int, minutes: Int)? in
            guard let first = items.first else { return nil }
            let mins = Int((items.reduce(0.0) { $0 + ($1.durationSec > 0 ? $1.durationSec : 180.0) } / 60.0).rounded())
            return (title: first.title, artist: first.artist, plays: items.count, minutes: max(1, mins))
        }.sorted { $0.plays > $1.plays }

        return BitChordStatsSummary(
            totalPlays: filtered.count,
            totalMinutes: Int((totalSec / 60.0).rounded()),
            uniqueTracks: trackGroups.count,
            uniqueArtists: artistGroups.count,
            hourlyMinutes: hourlyMinutes,
            peakHour: peakHour,
            timePersona: persona,
            topArtists: topArtistsList,
            topTracks: topTracksList
        )
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(history) {
            UserDefaults.standard.set(data, forKey: defaultsKey)
        }
    }
}

@MainActor
@Observable
public final class BitChordLibraryStore {
    public private(set) var tracks: [BitChordTrack] = []
    private let defaultsKey = "bitchord.apple.localTracks"

    public init() {
        if let data = UserDefaults.standard.data(forKey: defaultsKey),
           let decoded = try? JSONDecoder().decode([BitChordTrack].self, from: data) {
            self.tracks = decoded.filter { track in
                guard let url = track.streamURL else { return false }
                return FileManager.default.fileExists(atPath: url.path)
            }
        }
    }

    public func importFiles(urls: [URL]) async {
        var added: [BitChordTrack] = []
        for url in urls {
            guard url.isFileURL else { continue }
            if tracks.contains(where: { $0.streamURL == url }) { continue }
            let track = await inspectAudioFile(url: url)
            added.append(track)
        }
        if !added.isEmpty {
            tracks.append(contentsOf: added)
            persist()
        }
    }

    public func remove(at offsets: IndexSet) {
        for index in offsets.sorted(by: >) where tracks.indices.contains(index) {
            tracks.remove(at: index)
        }
        persist()
    }

    public func clear() {
        tracks.removeAll()
        persist()
    }

    private func inspectAudioFile(url: URL) async -> BitChordTrack {
        let ext = url.pathExtension.uppercased()
        var title = url.deletingPathExtension().lastPathComponent
        var artist = "Local Library"
        var album = ""
        var sampleRate = 48000.0
        var duration = 0.0

        if let file = try? AVAudioFile(forReading: url) {
            let sr = file.processingFormat.sampleRate
            if sr > 0 {
                sampleRate = sr
                duration = Double(file.length) / sr
            }
        }

        let asset = AVURLAsset(url: url)
        if let metadata = try? await asset.load(.commonMetadata) {
            for item in metadata {
                if item.commonKey == .commonKeyTitle, let val = try? await item.load(.stringValue), !val.isEmpty {
                    title = val
                } else if item.commonKey == .commonKeyArtist, let val = try? await item.load(.stringValue), !val.isEmpty {
                    artist = val
                } else if item.commonKey == .commonKeyAlbumName, let val = try? await item.load(.stringValue), !val.isEmpty {
                    album = val
                }
            }
        }

        let isHiRes = ext == "FLAC" || ext == "WAV" || ext == "AIFF" || ext == "ALAC"
        return BitChordTrack(
            id: url.absoluteString,
            title: title,
            artist: artist,
            album: album,
            durationSec: duration,
            sampleRateHz: sampleRate,
            bitDepth: isHiRes ? 24 : 16,
            formatName: ext.isEmpty ? "AUDIO" : ext,
            sourceName: "Local File",
            streamURL: url
        )
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(tracks) {
            UserDefaults.standard.set(data, forKey: defaultsKey)
        }
    }
}

public struct SavedAddonSource: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public var name: String
    public var urlString: String
    public var priority: Int
    public var lastLatencyMs: Double?
    public var lastHealthy: Bool?

    public init(id: String = UUID().uuidString, name: String, urlString: String, priority: Int = 10) {
        self.id = id
        self.name = name
        self.urlString = urlString
        self.priority = priority
    }
}

@MainActor
@Observable
public final class BitChordAddonStore {
    public private(set) var sources: [SavedAddonSource] = []
    private let defaultsKey = "bitchord.apple.savedAddonSources"
    public let resolver = AddonResolver()

    public init() {
        if let data = UserDefaults.standard.data(forKey: defaultsKey),
           let decoded = try? JSONDecoder().decode([SavedAddonSource].self, from: data) {
            self.sources = decoded
        }
    }

    public func addSource(name: String, urlString: String, priority: Int = 10) {
        let trimmedUrl = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard URL(string: trimmedUrl) != nil else { return }
        let source = SavedAddonSource(
            name: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Custom Addon" : name,
            urlString: trimmedUrl,
            priority: priority
        )
        sources.append(source)
        persist()
    }

    public func remove(id: String) {
        sources.removeAll { $0.id == id }
        persist()
    }

    public func probeSource(id: String) async {
        guard let idx = sources.firstIndex(where: { $0.id == id }),
              let url = URL(string: sources[idx].urlString) else { return }
        let start = Date()
        var req = URLRequest(url: url)
        req.timeoutInterval = 8
        var healthy = false
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let code = (resp as? HTTPURLResponse)?.statusCode,
           (200..<500).contains(code) {
            healthy = true
        }
        let latencyMs = Date().timeIntervalSince(start) * 1000.0
        guard let currentIdx = sources.firstIndex(where: { $0.id == id }) else { return }
        sources[currentIdx].lastLatencyMs = latencyMs
        sources[currentIdx].lastHealthy = healthy
        await resolver.recordResult(sourceId: id, hit: healthy, latencyMs: latencyMs)
        persist()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(sources) {
            UserDefaults.standard.set(data, forKey: defaultsKey)
        }
    }
}

// MARK: - YouTube Music & Spotify Accounts

public struct YtChannelInfo: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let handle: String?
    public let avatarURL: URL?
    public let brand: Bool
    public let authUser: String
    public let pageId: String?
    public let selectedOnWeb: Bool

    public init(id: String, name: String, handle: String?, avatarURL: URL?, brand: Bool, authUser: String, pageId: String?, selectedOnWeb: Bool) {
        self.id = id
        self.name = name
        self.handle = handle
        self.avatarURL = avatarURL
        self.brand = brand
        self.authUser = authUser
        self.pageId = pageId
        self.selectedOnWeb = selectedOnWeb
    }
}

public struct YtAccountInfo: Identifiable, Codable, Sendable, Equatable {
    public var id: String { authUser }
    public let authUser: String
    public let name: String
    public let email: String?
    public let avatarURL: URL?
    public let channels: [YtChannelInfo]

    public init(authUser: String, name: String, email: String?, avatarURL: URL?, channels: [YtChannelInfo]) {
        self.authUser = authUser
        self.name = name
        self.email = email
        self.avatarURL = avatarURL
        self.channels = channels
    }
}

public struct YtLibraryItem: Identifiable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let artworkURL: URL?
    public let browseId: String
    public let isArtist: Bool

    public init(id: String, title: String, subtitle: String, artworkURL: URL?, browseId: String, isArtist: Bool) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.artworkURL = artworkURL
        self.browseId = browseId
        self.isArtist = isArtist
    }
}

public struct YtShelf: Identifiable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let items: [YtLibraryItem]
    public let tracks: [BitChordTrack]

    public init(id: String, title: String, items: [YtLibraryItem], tracks: [BitChordTrack]) {
        self.id = id
        self.title = title
        self.items = items
        self.tracks = tracks
    }
}

public struct IndianLanguageOption: Identifiable, Sendable, Equatable {
    public let id: String
    public let label: String
    public let native: String
    public let query: String
}

public struct IndiaChartHub: Identifiable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let query: String
}

public enum BitChordIndiaCatalog {
    public static let languages: [IndianLanguageOption] = [
        IndianLanguageOption(id: "hindi", label: "Hindi", native: "हिन्दी", query: "Hindi top hits bollywood"),
        IndianLanguageOption(id: "bengali", label: "Bengali", native: "বাংলা", query: "Bengali modern hits Rabindra Sangeet"),
        IndianLanguageOption(id: "punjabi", label: "Punjabi", native: "ਪੰਜਾਬੀ", query: "Punjabi top hits"),
        IndianLanguageOption(id: "tamil", label: "Tamil", native: "தமிழ்", query: "Tamil top hits"),
        IndianLanguageOption(id: "telugu", label: "Telugu", native: "తెలుగు", query: "Telugu top hits"),
        IndianLanguageOption(id: "malayalam", label: "Malayalam", native: "മലയാളം", query: "Malayalam top hits"),
        IndianLanguageOption(id: "kannada", label: "Kannada", native: "ಕನ್ನಡ", query: "Kannada top hits"),
        IndianLanguageOption(id: "marathi", label: "Marathi", native: "मराठी", query: "Marathi top hits"),
        IndianLanguageOption(id: "indie", label: "Indie India", native: "I-Pop", query: "Indian indie pop acoustic"),
        IndianLanguageOption(id: "classical", label: "Classical & Sufi", native: "शास्त्रीय", query: "Hindustani classical raga sufi ghazal")
    ]

    public static let hubs: [IndiaChartHub] = [
        IndiaChartHub(id: "india-top-50", title: "India Top 50", subtitle: "National Trending Hits", query: "Top 50 India songs"),
        IndiaChartHub(id: "bollywood-hits", title: "Bollywood Now", subtitle: "Latest Film Soundtracks", query: "Bollywood latest hit songs"),
        IndiaChartHub(id: "bengali-modern", title: "Bengali Film & Indie", subtitle: "Kolkata & Rabindra Sangeet", query: "Bengali new hit songs Kolkata indie"),
        IndiaChartHub(id: "punjabi-wave", title: "Punjabi Wave", subtitle: "Punjabi Pop & Hip-Hop", query: "Punjabi trending hits"),
        IndiaChartHub(id: "i-pop-indie", title: "I-Pop & Indie India", subtitle: "Independent Indian Artists", query: "Indian indie pop trending"),
        IndiaChartHub(id: "sufi-ghazal", title: "Sufi & Ghazal", subtitle: "Timeless Acoustic & Soul", query: "Sufi ghazal Hindi Urdu classics"),
        IndiaChartHub(id: "classical-raga", title: "Hindustani & Carnatic", subtitle: "Instrumental & Vocal Ragas", query: "Hindustani Carnatic classical raga"),
        IndiaChartHub(id: "south-hits", title: "South India Hits", subtitle: "Tamil, Telugu & Malayalam", query: "Tamil Telugu Malayalam hit songs")
    ]
}

public struct SpotifyUserInfo: Codable, Sendable, Equatable {
    public let name: String
    public let avatarURL: URL?
}

public struct SpotifyPlaylistInfo: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let owner: String?
    public let imageURL: URL?
}

public struct SpotifyProfileSummary: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let avatarURL: URL?
    public let followersCount: Int?
}

@MainActor
@Observable
public final class BitChordAccountStore {
    public private(set) var ytConnected: Bool = false
    public private(set) var ytAccounts: [YtAccountInfo] = []
    public private(set) var ytActiveChannel: YtChannelInfo?
    public private(set) var ytIsBusy: Bool = false
    public private(set) var ytError: String?

    public private(set) var ytHomeShelves: [YtShelf] = []
    public private(set) var ytExploreShelves: [YtShelf] = []
    public private(set) var ytRecentlyPlayed: [BitChordTrack] = []
    public private(set) var ytSongs: [BitChordTrack] = []
    public private(set) var ytArtists: [YtLibraryItem] = []
    public private(set) var ytAlbums: [YtLibraryItem] = []
    public private(set) var ytMadeForYou: [YtLibraryItem] = []
    public private(set) var ytPlaylists: [YtLibraryItem] = []
    public var ytShareHistory: Bool = true {
        didSet { UserDefaults.standard.set(ytShareHistory, forKey: Keys.ytShareHistory) }
    }
    public var ytPremiumAudio: Bool = false {
        didSet { UserDefaults.standard.set(ytPremiumAudio, forKey: Keys.ytPremiumAudio) }
    }

    public private(set) var spotifyConnected: Bool = false
    public private(set) var spotifyUser: SpotifyUserInfo?
    public private(set) var spotifyPlaylists: [SpotifyPlaylistInfo] = []
    public private(set) var spotifyIsBusy: Bool = false
    public private(set) var spotifyError: String?

    public var lastfmEnabled: Bool = false {
        didSet { UserDefaults.standard.set(lastfmEnabled, forKey: Keys.lastfmEnabled) }
    }
    public var lastfmUsername: String = "" {
        didSet { UserDefaults.standard.set(lastfmUsername, forKey: Keys.lastfmUsername) }
    }
    public var listenbrainzEnabled: Bool = false {
        didSet { UserDefaults.standard.set(listenbrainzEnabled, forKey: Keys.listenbrainzEnabled) }
    }
    public var listenbrainzToken: String = "" {
        didSet { UserDefaults.standard.set(listenbrainzToken, forKey: Keys.listenbrainzToken) }
    }

    private enum Keys {
        static let ytShareHistory = "bitchord.apple.yt.shareHistory"
        static let ytPremiumAudio = "bitchord.apple.yt.premiumAudio"
        static let ytActiveName = "bitchord.apple.yt.activeName"
        static let ytActiveHandle = "bitchord.apple.yt.activeHandle"
        static let spotifyName = "bitchord.apple.spotify.name"
        static let spotifyToken = "bitchord.apple.spotify.token"
        static let lastfmEnabled = "bitchord.apple.lastfm.enabled"
        static let lastfmUsername = "bitchord.apple.lastfm.username"
        static let listenbrainzEnabled = "bitchord.apple.listenbrainz.enabled"
        static let listenbrainzToken = "bitchord.apple.listenbrainz.token"
    }

    public static let youtubeSignInURL = URL(string: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https://music.youtube.com/")!
    public static let spotifySignInURL = URL(string: "https://accounts.spotify.com/login?continue=https://open.spotify.com/")!

    private var spotifyBearerToken: String = ""

    public init() {
        let d = UserDefaults.standard
        self.ytShareHistory = d.object(forKey: Keys.ytShareHistory) as? Bool ?? true
        self.ytPremiumAudio = d.bool(forKey: Keys.ytPremiumAudio)
        self.lastfmEnabled = d.bool(forKey: Keys.lastfmEnabled)
        self.lastfmUsername = d.string(forKey: Keys.lastfmUsername) ?? ""
        self.listenbrainzEnabled = d.bool(forKey: Keys.listenbrainzEnabled)
        self.listenbrainzToken = d.string(forKey: Keys.listenbrainzToken) ?? ""

        if let savedName = d.string(forKey: Keys.ytActiveName), !savedName.isEmpty {
            let handle = d.string(forKey: Keys.ytActiveHandle)
            let channel = YtChannelInfo(
                id: "0:own",
                name: savedName,
                handle: handle,
                avatarURL: nil,
                brand: false,
                authUser: "0",
                pageId: nil,
                selectedOnWeb: true
            )
            self.ytActiveChannel = channel
            self.ytAccounts = [YtAccountInfo(authUser: "0", name: savedName, email: handle, avatarURL: nil, channels: [channel])]
            self.ytConnected = true
        }

        if let tok = d.string(forKey: Keys.spotifyToken), !tok.isEmpty {
            self.spotifyBearerToken = tok
            let name = d.string(forKey: Keys.spotifyName) ?? "Spotify"
            self.spotifyUser = SpotifyUserInfo(name: name, avatarURL: nil)
            self.spotifyConnected = true
            Task { await refreshSpotifyWithBearer() }
        }
    }

    public func setYouTubeBusy(_ busy: Bool) {
        ytIsBusy = busy
    }

    public func setYouTubeError(_ err: String?) {
        ytError = err
    }

    public func applyYouTubeAccounts(_ accounts: [YtAccountInfo], preferredChannelId: String? = nil) {
        ytAccounts = accounts
        let all = accounts.flatMap(\.channels)
        let chosen = all.first(where: { $0.id == preferredChannelId })
            ?? all.first(where: { $0.id == ytActiveChannel?.id })
            ?? all.first(where: { $0.selectedOnWeb })
            ?? all.first
        ytActiveChannel = chosen
        ytConnected = chosen != nil
        ytError = nil
        if let chosen {
            UserDefaults.standard.set(chosen.name, forKey: Keys.ytActiveName)
            UserDefaults.standard.set(chosen.handle, forKey: Keys.ytActiveHandle)
        }
    }

    public func applyYouTubeLibrary(
        homeShelves: [YtShelf],
        exploreShelves: [YtShelf],
        recentlyPlayed: [BitChordTrack],
        songs: [BitChordTrack],
        artists: [YtLibraryItem],
        albums: [YtLibraryItem],
        madeForYou: [YtLibraryItem],
        playlists: [YtLibraryItem]
    ) {
        ytHomeShelves = homeShelves
        ytExploreShelves = exploreShelves
        ytRecentlyPlayed = recentlyPlayed
        ytSongs = songs
        ytArtists = artists
        ytAlbums = albums
        ytMadeForYou = madeForYou
        ytPlaylists = playlists
    }

    public func connectYouTubeAccount(name: String, handle: String?) {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalName = cleanName.isEmpty ? "YouTube Music" : cleanName
        let cleanHandle = handle?.trimmingCharacters(in: .whitespacesAndNewlines)
        let channel = YtChannelInfo(
            id: "0:own",
            name: finalName,
            handle: cleanHandle?.isEmpty == true ? nil : cleanHandle,
            avatarURL: nil,
            brand: false,
            authUser: "0",
            pageId: nil,
            selectedOnWeb: true
        )
        ytActiveChannel = channel
        ytAccounts = [YtAccountInfo(authUser: "0", name: finalName, email: cleanHandle, avatarURL: nil, channels: [channel])]
        ytConnected = true
        ytError = nil
        UserDefaults.standard.set(finalName, forKey: Keys.ytActiveName)
        UserDefaults.standard.set(cleanHandle, forKey: Keys.ytActiveHandle)
    }

    public func selectYouTubeChannel(_ channelId: String) {
        let all = ytAccounts.flatMap(\.channels)
        guard let found = all.first(where: { $0.id == channelId }) else { return }
        ytActiveChannel = found
        UserDefaults.standard.set(found.name, forKey: Keys.ytActiveName)
        UserDefaults.standard.set(found.handle, forKey: Keys.ytActiveHandle)
    }

    public func disconnectYouTube() {
        ytConnected = false
        ytAccounts = []
        ytActiveChannel = nil
        ytHomeShelves = []
        ytExploreShelves = []
        ytRecentlyPlayed = []
        ytSongs = []
        ytArtists = []
        ytAlbums = []
        ytMadeForYou = []
        ytPlaylists = []
        ytError = nil
        UserDefaults.standard.removeObject(forKey: Keys.ytActiveName)
        UserDefaults.standard.removeObject(forKey: Keys.ytActiveHandle)
    }

    public func connectSpotifyWithToken(_ token: String) async {
        let clean = token.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "Bearer ", with: "")
        guard !clean.isEmpty else {
            spotifyError = "Enter a valid Spotify OAuth token."
            return
        }
        spotifyBearerToken = clean
        UserDefaults.standard.set(clean, forKey: Keys.spotifyToken)
        await refreshSpotifyWithBearer()
    }

    public func refreshSpotifyWithBearer() async {
        guard !spotifyBearerToken.isEmpty else {
            spotifyConnected = false
            spotifyUser = nil
            spotifyPlaylists = []
            return
        }
        spotifyIsBusy = true
        spotifyError = nil
        defer { spotifyIsBusy = false }

        do {
            let me = try await spotifyGet(path: "/v1/me")
            let name = (me["display_name"] as? String) ?? (me["id"] as? String) ?? "Spotify"
            let images = me["images"] as? [[String: Any]]
            let avatar = (images?.first?["url"] as? String).flatMap(URL.init(string:))
            spotifyUser = SpotifyUserInfo(name: name, avatarURL: avatar)
            spotifyConnected = true
            UserDefaults.standard.set(name, forKey: Keys.spotifyName)
            await loadSpotifyPlaylistsAPI()
        } catch {
            spotifyConnected = false
            spotifyUser = nil
            spotifyPlaylists = []
            spotifyError = error.localizedDescription
        }
    }

    public func loadSpotifyPlaylistsAPI() async {
        guard !spotifyBearerToken.isEmpty else { return }
        do {
            let json = try await spotifyGet(path: "/v1/me/playlists?limit=50")
            let items = json["items"] as? [[String: Any]] ?? []
            var list: [SpotifyPlaylistInfo] = items.compactMap { item in
                guard let id = item["id"] as? String,
                      let name = item["name"] as? String else { return nil }
                let owner = (item["owner"] as? [String: Any])?["display_name"] as? String
                let imgs = item["images"] as? [[String: Any]]
                let imgURL = (imgs?.first?["url"] as? String).flatMap(URL.init(string:))
                return SpotifyPlaylistInfo(id: id, name: name, owner: owner, imageURL: imgURL)
            }
            list.insert(
                SpotifyPlaylistInfo(
                    id: "liked",
                    name: "Liked Songs",
                    owner: spotifyUser?.name ?? "You",
                    imageURL: URL(string: "https://misc.scdn.co/liked-songs/liked-songs-640.png")
                ),
                at: 0
            )
            spotifyPlaylists = list
        } catch {
            spotifyError = error.localizedDescription
        }
    }

    public func fetchSpotifyPlaylistTracks(playlistId: String) async throws -> [BitChordTrack] {
        let path = playlistId == "liked" ? "/v1/me/tracks?limit=50" : "/v1/playlists/\(playlistId)/tracks?limit=50"
        let json = try await spotifyGet(path: path)
        let items = json["items"] as? [[String: Any]] ?? []
        return items.compactMap { entry in
            guard let track = entry["track"] as? [String: Any],
                  let name = track["name"] as? String else { return nil }
            let id = track["id"] as? String ?? UUID().uuidString
            let artists = (track["artists"] as? [[String: Any]])?.compactMap { $0["name"] as? String }.joined(separator: ", ") ?? "Spotify"
            let albumObj = track["album"] as? [String: Any]
            let albumName = albumObj?["name"] as? String ?? ""
            let durationMs = track["duration_ms"] as? Double ?? 0
            let imgs = albumObj?["images"] as? [[String: Any]]
            let artURL = (imgs?.first?["url"] as? String).flatMap(URL.init(string:))
            return BitChordTrack(
                id: "spotify:\(id)",
                title: name,
                artist: artists,
                album: albumName,
                durationSec: durationMs > 0 ? durationMs / 1000.0 : 0,
                sampleRateHz: 44100,
                bitDepth: 16,
                formatName: "SPOTIFY",
                sourceName: "Spotify",
                streamURL: nil,
                artworkURL: artURL
            )
        }
    }

    public func disconnectSpotify() {
        spotifyBearerToken = ""
        spotifyConnected = false
        spotifyUser = nil
        spotifyPlaylists = []
        spotifyError = nil
        UserDefaults.standard.removeObject(forKey: Keys.spotifyToken)
        UserDefaults.standard.removeObject(forKey: Keys.spotifyName)
    }

    private func spotifyGet(path: String) async throws -> [String: Any] {
        guard let url = URL(string: "https://api.spotify.com\(path)") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        req.setValue("Bearer \(spotifyBearerToken)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw NSError(domain: "BitChordSpotify", code: status, userInfo: [NSLocalizedDescriptionKey: "Spotify API returned HTTP \(status)"])
        }
        return json
    }
}
