import Foundation

public enum AudioQualityTier: String, Codable, Sendable {
    case lossy = "Lossy"
    case lossless = "Lossless"
    case hiResLossless = "Hi-Res Lossless"
}

public struct BitChordTrack: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let artist: String
    public let album: String
    public let durationSec: Double
    public let sampleRateHz: Double
    public let bitDepth: Int
    public let formatName: String
    public let sourceName: String
    public let streamURL: URL?
    public let artworkURL: URL?

    public init(
        id: String,
        title: String,
        artist: String,
        album: String = "",
        durationSec: Double = 0,
        sampleRateHz: Double = 44100,
        bitDepth: Int = 16,
        formatName: String = "FLAC",
        sourceName: String = "Local",
        streamURL: URL? = nil,
        artworkURL: URL? = nil
    ) {
        self.id = id
        self.title = title
        self.artist = artist
        self.album = album
        self.durationSec = durationSec
        self.sampleRateHz = sampleRateHz
        self.bitDepth = bitDepth
        self.formatName = formatName
        self.sourceName = sourceName
        self.streamURL = streamURL
        self.artworkURL = artworkURL
    }

    public var qualityTier: AudioQualityTier {
        if sampleRateHz > 48000 || bitDepth > 16 {
            return .hiResLossless
        }
        if formatName.uppercased() == "FLAC" || formatName.uppercased() == "ALAC" {
            return .lossless
        }
        return .lossy
    }
}

public struct EQPreset: Identifiable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let bands: [Double]

    public static let flat = EQPreset(
        id: "flat",
        name: "Flat",
        bands: [Double](repeating: 0, count: 10)
    )

    public static let airPodsPro2 = EQPreset(
        id: "airpods-pro-2",
        name: "AirPods Pro 2 (Harman)",
        bands: [1.5, 1.0, 0.0, -0.5, 0.0, 0.5, 1.5, 1.0, -1.0, -1.5]
    )

    public static let airPodsMax = EQPreset(
        id: "airpods-max",
        name: "AirPods Max (Harman)",
        bands: [2.0, 1.0, 0.0, -0.5, 0.5, 1.0, 2.0, 1.5, -0.5, -1.0]
    )
}

public struct AudioPipelineDiagnostics: Sendable, Equatable {
    public var decoderName: String
    public var sourceSampleRateHz: Double
    public var outputSampleRateHz: Double
    public var deviceName: String
    public var isAirPods: Bool
    public var bitExact: Bool
    public var exclusiveMode: Bool
    public var eqPresetName: String
    public var preampLinear: Double

    public init(
        decoderName: String = "CoreAudio + BitChordNative",
        sourceSampleRateHz: Double = 44100,
        outputSampleRateHz: Double = 44100,
        deviceName: String = "System Default",
        isAirPods: Bool = false,
        bitExact: Bool = true,
        exclusiveMode: Bool = false,
        eqPresetName: String = "Flat",
        preampLinear: Double = 1.0
    ) {
        self.decoderName = decoderName
        self.sourceSampleRateHz = sourceSampleRateHz
        self.outputSampleRateHz = outputSampleRateHz
        self.deviceName = deviceName
        self.isAirPods = isAirPods
        self.bitExact = bitExact
        self.exclusiveMode = exclusiveMode
        self.eqPresetName = eqPresetName
        self.preampLinear = preampLinear
    }
}

public struct DeviceAudioProfile: Codable, Sendable, Equatable {
    public var eqEnabled: Bool
    public var eqPresetId: String
    public var crossfeed: Bool
    public var exclusiveMode: Bool
    public var autoSampleRateSwitch: Bool

    public init(
        eqEnabled: Bool = false,
        eqPresetId: String = "flat",
        crossfeed: Bool = false,
        exclusiveMode: Bool = false,
        autoSampleRateSwitch: Bool = true
    ) {
        self.eqEnabled = eqEnabled
        self.eqPresetId = eqPresetId
        self.crossfeed = crossfeed
        self.exclusiveMode = exclusiveMode
        self.autoSampleRateSwitch = autoSampleRateSwitch
    }
}
