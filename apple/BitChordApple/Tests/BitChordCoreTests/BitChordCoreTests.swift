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
}
