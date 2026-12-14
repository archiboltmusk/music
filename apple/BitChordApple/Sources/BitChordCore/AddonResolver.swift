import Foundation

public struct AddonSourceConfig: Identifiable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let baseURL: URL
    public let priority: Int

    public init(id: String, name: String, baseURL: URL, priority: Int = 0) {
        self.id = id
        self.name = name
        self.baseURL = baseURL
        self.priority = priority
    }
}

public struct AddonPerformanceStat: Codable, Sendable, Equatable {
    public var hits: Int
    public var misses: Int
    public var avgLatencyMs: Double

    public init(hits: Int = 0, misses: Int = 0, avgLatencyMs: Double = 0) {
        self.hits = hits
        self.misses = misses
        self.avgLatencyMs = avgLatencyMs
    }
}

public struct AddonMatchResult: Sendable, Equatable {
    public let sourceId: String
    public let sourceName: String
    public let streamURL: URL
    public let sampleRateHz: Double
    public let bitDepth: Int
    public let formatName: String
    public let latencyMs: Double

    public var isHiResLossless: Bool {
        let upper = formatName.uppercased()
        let lossless = upper == "FLAC" || upper == "ALAC" || upper == "WAV"
        return lossless && (sampleRateHz > 48000 || bitDepth > 16)
    }

    public init(
        sourceId: String,
        sourceName: String,
        streamURL: URL,
        sampleRateHz: Double,
        bitDepth: Int,
        formatName: String,
        latencyMs: Double
    ) {
        self.sourceId = sourceId
        self.sourceName = sourceName
        self.streamURL = streamURL
        self.sampleRateHz = sampleRateHz
        self.bitDepth = bitDepth
        self.formatName = formatName
        self.latencyMs = latencyMs
    }
}

public actor AddonResolver {
    private var stats: [String: AddonPerformanceStat] = [:]
    private let statsKey = "bitchord.apple.addonStats"

    public init() {
        if let data = UserDefaults.standard.data(forKey: statsKey),
           let decoded = try? JSONDecoder().decode([String: AddonPerformanceStat].self, from: data) {
            self.stats = decoded
        }
    }

    public func recordResult(sourceId: String, hit: Bool, latencyMs: Double) {
        var entry = stats[sourceId] ?? AddonPerformanceStat()
        if hit {
            entry.hits += 1
        } else {
            entry.misses += 1
        }
        entry.avgLatencyMs = entry.avgLatencyMs == 0 ? latencyMs : (entry.avgLatencyMs * 0.7 + latencyMs * 0.3)
        stats[sourceId] = entry
        if let encoded = try? JSONEncoder().encode(stats) {
            UserDefaults.standard.set(encoded, forKey: statsKey)
        }
    }

    public func adaptiveOrder(_ sources: [AddonSourceConfig]) -> [AddonSourceConfig] {
        sources.sorted { a, b in
            score(for: a) > score(for: b)
        }
    }

    public func score(for source: AddonSourceConfig) -> Int {
        guard let stat = stats[source.id] else {
            return source.priority
        }
        let hitBonus = max(-45, min(75, stat.hits * 15 - stat.misses * 6))
        let latencyScore = stat.avgLatencyMs > 0 ? Int((55.0 - stat.avgLatencyMs / 30.0).rounded()) : 0
        return source.priority + hitBonus + latencyScore
    }

    public func selectBest(_ candidates: [AddonMatchResult]) -> AddonMatchResult? {
        if let hiRes = candidates.first(where: { $0.isHiResLossless }) {
            return hiRes
        }
        return candidates.max { lhs, rhs in
            let lScore = lhs.bitDepth * 1000 + Int(lhs.sampleRateHz)
            let rScore = rhs.bitDepth * 1000 + Int(rhs.sampleRateHz)
            if lScore != rScore { return lScore < rScore }
            return lhs.latencyMs > rhs.latencyMs
        }
    }
}
