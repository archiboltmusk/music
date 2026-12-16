import BitChordCarPlay
import BitChordCore
import BitChordNative
import Foundation
import Testing

@Suite("BitChordCore & C++ Native Bridge Tests")
struct BitChordCoreTests {
    @Test("C++ native core reports version and computes EQ headroom")
    func nativeCoreVersionAndPreamp() {
        let version = String(cString: bitchord_core_version())
        #expect(version == "1.0.0-native")

        let bands: [Double] = [0, 2.0, 0, 0, 0, 0, 0, 0, 0, 0]
        let preampEnabled = bands.withUnsafeBufferPointer { ptr in
            bitchord_eq_preamp_linear(ptr.baseAddress, Int32(bands.count), 1)
        }
        #expect(preampEnabled < 0.80 && preampEnabled > 0.78)

        let preampBypassed = bands.withUnsafeBufferPointer { ptr in
            bitchord_eq_preamp_linear(ptr.baseAddress, Int32(bands.count), 0)
        }
        #expect(preampBypassed == 1.0)
    }

    @Test("LoopMix C++ renderer creates, prepares, and renders silence cleanly")
    func loopMixLifecycle() {
        let handle = bitchord_loopmix_create(48000)
        #expect(handle != nil)
        bitchord_loopmix_prepare(handle)
        let first = bitchord_loopmix_first_frame(handle)
        var interleaved = [Float](repeating: 1.0, count: 128)
        interleaved.withUnsafeMutableBufferPointer { buf in
            bitchord_loopmix_render(handle, first, buf.baseAddress, 64)
        }
        #expect(interleaved.allSatisfy { $0 == 0.0 })
        bitchord_loopmix_destroy(handle)
    }

    @Test("AddonResolver prioritizes hi-res lossless and adapts to hit history")
    func addonResolverAdaptiveScoring() async {
        let resolver = AddonResolver()
        let srcA = AddonSourceConfig(id: "a", name: "Source A", baseURL: URL(string: "https://a.example")!)
        let srcB = AddonSourceConfig(id: "b", name: "Source B", baseURL: URL(string: "https://b.example")!)

        await resolver.recordResult(sourceId: "b", hit: true, latencyMs: 120)
        await resolver.recordResult(sourceId: "a", hit: false, latencyMs: 900)

        let ordered = await resolver.adaptiveOrder([srcA, srcB])
        #expect(ordered.first?.id == "b")

        let lossy = AddonMatchResult(
            sourceId: "a",
            sourceName: "A",
            streamURL: URL(string: "https://a.example/1.mp3")!,
            sampleRateHz: 44100,
            bitDepth: 16,
            formatName: "MP3",
            latencyMs: 50
        )
        let hiRes = AddonMatchResult(
            sourceId: "b",
            sourceName: "B",
            streamURL: URL(string: "https://b.example/1.flac")!,
            sampleRateHz: 96000,
            bitDepth: 24,
            formatName: "FLAC",
            latencyMs: 140
        )
        let best = await resolver.selectBest([lossy, hiRes])
        #expect(best?.sourceId == "b")
    }

    @Test("BitChordAudioEngine computes Accelerate vDSP audio levels and persists per-device profiles")
    @MainActor
    func audioLevelsAndDeviceProfiles() {
        let engine = BitChordAudioEngine()

        let silent = engine.computeAudioLevels(samples: [0, 0, 0, 0])
        #expect(silent.rmsDb == -120)
        #expect(silent.peakDb == -120)

        let fullScale = engine.computeAudioLevels(samples: [1.0, -1.0, 1.0, -1.0])
        #expect(abs(fullScale.rmsDb) < 0.01)
        #expect(abs(fullScale.peakDb) < 0.01)

        let suiteName = "bitchord.test.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        engine.applyEQPreset(.airPodsPro2, enabled: true)
        engine.saveProfile(for: "Anupam's AirPods Pro", defaults: defaults)

        let loaded = engine.loadProfile(for: "Anupam's AirPods Pro", defaults: defaults)
        #expect(loaded != nil)
        #expect(loaded?.eqEnabled == true)
        #expect(loaded?.eqPresetId == "airpods-pro-2")

        engine.applyEQPreset(.flat, enabled: false)
        let applied = engine.applyProfileIfSaved(for: "Anupam's AirPods Pro", defaults: defaults)
        #expect(applied == true)
        #expect(engine.eqEnabled == true)
        #expect(engine.activeEQPreset.id == "airpods-pro-2")
    }

    @Test("BitChordAudioEngine dual-deck graph, crossfeed, EQ bands, and equal-power crossfade")
    @MainActor
    func dualDeckDspAndEqualPowerCrossfade() {
        let engine = BitChordAudioEngine()
        engine.configureAudioGraph()
        #expect(engine.isAudioGraphConfigured == true)
        #expect(engine.activeDeckIndex == 0)
        #expect(engine.deckAGain == 1.0)
        #expect(engine.deckBGain == 0.0)

        engine.setCrossfeed(true)
        #expect(engine.crossfeed == true)

        engine.applyEQBands([3.0, 2.0, 0, 0, -1.0, 0, 1.5, 2.0, 1.0, 0], enabled: true, presetName: "Studio")
        #expect(engine.eqEnabled == true)
        #expect(engine.diagnostics.eqPresetName == "Studio")
        #expect(engine.diagnostics.preampLinear < 0.72)

        for p in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let gains = BitChordAudioEngine.equalPowerGains(progress: p)
            let power = Double(gains.outgoing * gains.outgoing + gains.incoming * gains.incoming)
            #expect(abs(power - 1.0) < 0.001)
        }

        engine.scheduleEqualPowerCrossfade(durationSec: 0)
        #expect(engine.activeDeckIndex == 1)
        #expect(engine.deckAGain == 0.0)
        #expect(engine.deckBGain == 1.0)
        #expect(engine.isCrossfading == false)

        let tracks = [
            BitChordTrack(id: "t1", title: "Track One", artist: "Artist A", durationSec: 200),
            BitChordTrack(id: "t2", title: "Track Two", artist: "Artist B", durationSec: 240)
        ]
        engine.setQueue(tracks, startIndex: 0)
        #expect(engine.currentTrack?.id == "t1")
        engine.playNext()
        #expect(engine.currentTrack?.id == "t2")
        #expect(engine.isPlaying == true)
    }

    @Test("NowPlayingMetadata maps track and playback state accurately")
    func nowPlayingMetadataMapping() {
        let track = BitChordTrack(
            id: "np1",
            title: "Teardrop",
            artist: "Massive Attack",
            album: "Mezzanine",
            durationSec: 329,
            sampleRateHz: 96000,
            bitDepth: 24,
            formatName: "FLAC"
        )
        let playing = NowPlayingMetadata.from(track: track, elapsedSec: 42.5, durationSec: 0, isPlaying: true)
        #expect(playing.title == "Teardrop")
        #expect(playing.artist == "Massive Attack")
        #expect(playing.album == "Mezzanine")
        #expect(playing.durationSec == 329)
        #expect(playing.elapsedSec == 42.5)
        #expect(playing.playbackRate == 1.0)

        let paused = NowPlayingMetadata.from(track: track, elapsedSec: -5, durationSec: 330, isPlaying: false)
        #expect(paused.elapsedSec == 0)
        #expect(paused.durationSec == 330)
        #expect(paused.playbackRate == 0.0)
    }

    @Test("CarPlay coordinator builds library/queue sections and starts playback on selection")
    @MainActor
    func carPlayCoordinatorBrowseAndSelect() {
        let engine = BitChordAudioEngine()
        let library = BitChordLibraryStore()
        let trackA = BitChordTrack(id: "cp1", title: "First", artist: "Artist 1", durationSec: 180)
        let trackB = BitChordTrack(id: "cp2", title: "Second", artist: "Artist 2", durationSec: 210)
        engine.setQueue([trackA, trackB], startIndex: 0)

        let coord = BitChordCarPlayCoordinator(engine: engine, library: library)
        let libSections = coord.librarySections()
        #expect(libSections.first?.id == "now-playing")
        #expect(libSections.first?.items.first?.track?.id == "cp1")

        let queueSections = coord.queueSections()
        #expect(queueSections.count == 1)
        #expect(queueSections[0].items.count == 2)
        #expect(queueSections[0].items[0].title.hasPrefix("▶ "))

        let secondItem = queueSections[0].items[1]
        let didSelect = coord.selectQueueItem(secondItem)
        #expect(didSelect == true)
        #expect(engine.currentTrack?.id == "cp2")
        #expect(engine.isPlaying == true)
    }
}
