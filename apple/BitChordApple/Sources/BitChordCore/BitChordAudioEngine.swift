import AudioToolbox
import AVFoundation
import BitChordNative
import Foundation
import Observation

#if canImport(Accelerate)
import Accelerate
#endif

#if os(macOS)
import CoreAudio
#endif

@MainActor
@Observable
public final class BitChordAudioEngine {
    public private(set) var currentTrack: BitChordTrack?
    public private(set) var queue: [BitChordTrack] = []
    public private(set) var currentQueueIndex: Int = -1
    public private(set) var isPlaying = false
    public private(set) var positionSec: Double = 0
    public private(set) var durationSec: Double = 0
    public private(set) var volume: Double = 1.0
    public private(set) var eqEnabled = false
    public private(set) var activeEQPreset: EQPreset = .flat
    public private(set) var exclusiveMode = false
    public private(set) var crossfeed = false
    public private(set) var autoSampleRateSwitch = true
    public private(set) var isAudioGraphConfigured = false
    public private(set) var activeDeckIndex = 0
    public private(set) var deckAGain: Float = 1.0
    public private(set) var deckBGain: Float = 0.0
    public private(set) var isCrossfading = false
    public private(set) var currentLevelRmsDb: Float = -120
    public private(set) var currentLevelPeakDb: Float = -120
    public private(set) var diagnostics = AudioPipelineDiagnostics()

    private var engine: AVAudioEngine?
    private var primaryPlayerNode: AVAudioPlayerNode?
    private var secondaryPlayerNode: AVAudioPlayerNode?
    private var deckAMixer: AVAudioMixerNode?
    private var deckBMixer: AVAudioMixerNode?
    private var preDSPNode: AVAudioMixerNode?
    private var eqNode: AVAudioUnitEQ?
    #if !os(watchOS)
    private var crossfeedNode: AVAudioUnitDelay?
    #endif
    private var crossfadeTask: Task<Void, Never>?
    private var activeAudioFile: AVAudioFile?
    private var fileStartOffsetSec: Double = 0
    private var filePlaybackTask: Task<Void, Never>?
    private var streamPlayer: AVPlayer?
    private var streamTimeObserver: Any?
    private var streamEndObserver: NSObjectProtocol?
    public var onTrackStarted: ((BitChordTrack) -> Void)?

    private var playerNode: AVAudioPlayerNode? {
        activeDeckIndex == 0 ? primaryPlayerNode : secondaryPlayerNode
    }
    private final class LoopMixBox: @unchecked Sendable {
        let handle: BitChordLoopMixHandle?
        init(sampleRate: Int32) {
            self.handle = bitchord_loopmix_create(sampleRate)
        }
        deinit {
            if let handle {
                bitchord_loopmix_destroy(handle)
            }
        }
    }
    private let loopMixBox = LoopMixBox(sampleRate: 48000)
    private let isoFrequencies: [Float] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

    public init() {
        refreshDeviceDiagnostics()
    }

    public func nativeCoreVersion() -> String {
        String(cString: bitchord_core_version())
    }

    public func configureAudioGraph() {
        guard !isAudioGraphConfigured else { return }
        var genDesc = AudioComponentDescription(
            componentType: kAudioUnitType_Generator,
            componentSubType: kAudioUnitSubType_ScheduledSoundPlayer,
            componentManufacturer: kAudioUnitManufacturer_Apple,
            componentFlags: 0,
            componentFlagsMask: 0
        )
        guard AudioComponentFindNext(nil, &genDesc) != nil else {
            self.isAudioGraphConfigured = true
            applyEQPreset(activeEQPreset, enabled: eqEnabled)
            return
        }
        let avEngine = AVAudioEngine()
        let deckA = AVAudioPlayerNode()
        let deckB = AVAudioPlayerNode()
        let mixerA = AVAudioMixerNode()
        let mixerB = AVAudioMixerNode()
        let preDSP = AVAudioMixerNode()
        let eq = AVAudioUnitEQ(numberOfBands: 10)

        avEngine.attach(deckA)
        avEngine.attach(deckB)
        avEngine.attach(mixerA)
        avEngine.attach(mixerB)
        avEngine.attach(preDSP)
        avEngine.attach(eq)

        avEngine.connect(deckA, to: mixerA, format: nil)
        avEngine.connect(deckB, to: mixerB, format: nil)
        avEngine.connect(mixerA, to: preDSP, format: nil)
        avEngine.connect(mixerB, to: preDSP, format: nil)
        avEngine.connect(preDSP, to: eq, format: nil)

        #if !os(watchOS)
        let delay = AVAudioUnitDelay()
        delay.delayTime = 0.0003
        delay.feedback = 0
        delay.lowPassCutoff = 700
        delay.wetDryMix = crossfeed ? 22 : 0
        delay.bypass = !crossfeed
        avEngine.attach(delay)
        avEngine.connect(eq, to: delay, format: nil)
        avEngine.connect(delay, to: avEngine.mainMixerNode, format: nil)
        self.crossfeedNode = delay
        #else
        avEngine.connect(eq, to: avEngine.mainMixerNode, format: nil)
        #endif

        mixerA.outputVolume = deckAGain
        mixerB.outputVolume = deckBGain

        self.engine = avEngine
        self.primaryPlayerNode = deckA
        self.secondaryPlayerNode = deckB
        self.deckAMixer = mixerA
        self.deckBMixer = mixerB
        self.preDSPNode = preDSP
        self.eqNode = eq
        self.isAudioGraphConfigured = true

        applyEQPreset(activeEQPreset, enabled: eqEnabled)
    }

    public func computePreampLinear(bands: [Double], enabled: Bool) -> Double {
        bands.withUnsafeBufferPointer { ptr in
            bitchord_eq_preamp_linear(ptr.baseAddress, Int32(bands.count), enabled ? 1 : 0)
        }
    }

    public func setQueue(_ tracks: [BitChordTrack], startIndex: Int = 0) {
        self.queue = tracks
        if tracks.isEmpty {
            self.currentQueueIndex = -1
        } else {
            let clamped = max(0, min(startIndex, tracks.count - 1))
            self.currentQueueIndex = clamped
            loadAndPrepare(track: tracks[clamped])
        }
    }

    public func enqueue(_ track: BitChordTrack) {
        queue.append(track)
        if currentTrack == nil {
            currentQueueIndex = 0
            loadAndPrepare(track: track)
        }
    }

    public func removeFromQueue(at index: Int) {
        guard queue.indices.contains(index) else { return }
        queue.remove(at: index)
        if queue.isEmpty {
            currentQueueIndex = -1
        } else if index < currentQueueIndex {
            currentQueueIndex -= 1
        } else if index == currentQueueIndex {
            let next = min(index, queue.count - 1)
            currentQueueIndex = next
            loadAndPrepare(track: queue[next])
            if isPlaying {
                startActivePlayback()
            }
        }
    }

    public func clearQueue() {
        stop()
        queue.removeAll()
        currentQueueIndex = -1
        currentTrack = nil
    }

    public func jumpTo(index: Int) {
        guard queue.indices.contains(index) else { return }
        let wasPlaying = isPlaying
        currentQueueIndex = index
        loadAndPrepare(track: queue[index])
        if wasPlaying {
            startActivePlayback()
        }
    }

    public func playNext() {
        guard !queue.isEmpty else { return }
        let nextIndex = currentQueueIndex + 1
        if queue.indices.contains(nextIndex) {
            currentQueueIndex = nextIndex
            loadAndPrepare(track: queue[nextIndex])
            startActivePlayback()
        }
    }

    public func playPrevious() {
        guard !queue.isEmpty else { return }
        if positionSec > 3.0 {
            seek(to: 0)
            return
        }
        let prevIndex = currentQueueIndex - 1
        if queue.indices.contains(prevIndex) {
            currentQueueIndex = prevIndex
            loadAndPrepare(track: queue[prevIndex])
            startActivePlayback()
        } else {
            seek(to: 0)
        }
    }

    public func seek(to seconds: Double) {
        let clamped = max(0, min(seconds, durationSec > 0 ? durationSec : seconds))
        positionSec = clamped

        if let streamPlayer {
            let target = CMTime(seconds: clamped, preferredTimescale: 600)
            streamPlayer.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
            return
        }

        if let file = activeAudioFile, let playerNode {
            let sampleRate = file.processingFormat.sampleRate
            let startFrame = AVAudioFramePosition(clamped * sampleRate)
            let remaining = max(0, file.length - startFrame)
            fileStartOffsetSec = clamped
            let wasPlaying = isPlaying
            playerNode.stop()
            if remaining > 0 {
                playerNode.scheduleSegment(
                    file,
                    startingFrame: startFrame,
                    frameCount: AVAudioFrameCount(remaining),
                    at: nil,
                    completionHandler: nil
                )
                if wasPlaying {
                    playerNode.play()
                }
            }
        }
    }

    public func applyEQBands(_ bands: [Double], enabled: Bool, presetName: String = "Custom") {
        let normalized = (0..<10).map { idx in
            idx < bands.count ? max(-12.0, min(12.0, bands[idx])) : 0.0
        }
        let preset = EQPreset(id: "custom", name: presetName, bands: normalized)
        applyEQPreset(preset, enabled: enabled)
    }

    public func applyEQPreset(_ preset: EQPreset, enabled: Bool) {
        self.activeEQPreset = preset
        self.eqEnabled = enabled
        let preamp = computePreampLinear(bands: preset.bands, enabled: enabled)
        diagnostics.eqPresetName = enabled ? preset.name : "Flat (Bypassed)"
        diagnostics.preampLinear = preamp

        if let eqNode {
            eqNode.bypass = !enabled
            for i in 0..<min(10, preset.bands.count) {
                eqNode.bands[i].filterType = .parametric
                eqNode.bands[i].frequency = isoFrequencies[i]
                eqNode.bands[i].bandwidth = 1.0
                eqNode.bands[i].gain = Float(max(-12.0, min(12.0, preset.bands[i])))
                eqNode.bands[i].bypass = !enabled
            }
        }
        engine?.mainMixerNode.outputVolume = Float(max(0, min(1, volume)) * preamp)
    }

    public func setCrossfeed(_ enabled: Bool) {
        self.crossfeed = enabled
        #if !os(watchOS)
        if let crossfeedNode {
            crossfeedNode.bypass = !enabled
            crossfeedNode.wetDryMix = enabled ? 22 : 0
        }
        #endif
    }

    public nonisolated static func equalPowerGains(progress: Double) -> (outgoing: Float, incoming: Float) {
        let u = max(0.0, min(1.0, progress))
        let angle = u * (.pi / 2.0)
        return (outgoing: Float(cos(angle)), incoming: Float(sin(angle)))
    }

    public func scheduleEqualPowerCrossfade(durationSec: Double) {
        configureAudioGraph()
        crossfadeTask?.cancel()
        if durationSec <= 0 {
            activeDeckIndex = 1 - activeDeckIndex
            deckAGain = activeDeckIndex == 0 ? 1.0 : 0.0
            deckBGain = activeDeckIndex == 1 ? 1.0 : 0.0
            deckAMixer?.outputVolume = deckAGain
            deckBMixer?.outputVolume = deckBGain
            isCrossfading = false
            return
        }

        isCrossfading = true
        let outgoingIndex = activeDeckIndex
        let incomingIndex = 1 - outgoingIndex

        crossfadeTask = Task { [weak self] in
            let steps = max(1, Int(durationSec / 0.02))
            for step in 1...steps {
                if Task.isCancelled { return }
                let progress = Double(step) / Double(steps)
                let gains = Self.equalPowerGains(progress: progress)
                await MainActor.run {
                    guard let self else { return }
                    if outgoingIndex == 0 {
                        self.deckAGain = gains.outgoing
                        self.deckBGain = gains.incoming
                    } else {
                        self.deckAGain = gains.incoming
                        self.deckBGain = gains.outgoing
                    }
                    self.deckAMixer?.outputVolume = self.deckAGain
                    self.deckBMixer?.outputVolume = self.deckBGain
                }
                try? await Task.sleep(nanoseconds: 20_000_000)
            }
            await MainActor.run {
                guard let self, !Task.isCancelled else { return }
                self.activeDeckIndex = incomingIndex
                self.deckAGain = incomingIndex == 0 ? 1.0 : 0.0
                self.deckBGain = incomingIndex == 1 ? 1.0 : 0.0
                self.deckAMixer?.outputVolume = self.deckAGain
                self.deckBMixer?.outputVolume = self.deckBGain
                self.isCrossfading = false
            }
        }
    }

    public func cancelCrossfade() {
        crossfadeTask?.cancel()
        crossfadeTask = nil
        isCrossfading = false
        deckAGain = activeDeckIndex == 0 ? 1.0 : 0.0
        deckBGain = activeDeckIndex == 1 ? 1.0 : 0.0
        deckAMixer?.outputVolume = deckAGain
        deckBMixer?.outputVolume = deckBGain
    }

    public func setVolume(_ value: Double) {
        self.volume = max(0, min(1, value))
        let preamp = computePreampLinear(bands: activeEQPreset.bands, enabled: eqEnabled)
        engine?.mainMixerNode.outputVolume = Float(self.volume * preamp)
        streamPlayer?.volume = Float(self.volume)
    }

    private func cleanupStreamPlayer() {
        if let observer = streamTimeObserver, let streamPlayer {
            streamPlayer.removeTimeObserver(observer)
        }
        streamTimeObserver = nil
        if let endObserver = streamEndObserver {
            NotificationCenter.default.removeObserver(endObserver)
        }
        streamEndObserver = nil
        streamPlayer?.pause()
        streamPlayer = nil
    }

    private func startFileProgressTimer() {
        filePlaybackTask?.cancel()
        filePlaybackTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard let self, !Task.isCancelled else { break }
                if self.isPlaying, let node = self.playerNode,
                   let nodeTime = node.lastRenderTime,
                   let playerTime = node.playerTime(forNodeTime: nodeTime) {
                    let elapsed = Double(playerTime.sampleTime) / playerTime.sampleRate
                    let pos = max(0, self.fileStartOffsetSec + elapsed)
                    self.positionSec = pos
                    if self.durationSec > 0 && pos >= self.durationSec - 0.15 {
                        if self.queue.indices.contains(self.currentQueueIndex + 1) {
                            self.playNext()
                        } else {
                            self.isPlaying = false
                        }
                        break
                    }
                }
            }
        }
    }

    public func loadAndPrepare(track: BitChordTrack) {
        cleanupStreamPlayer()
        filePlaybackTask?.cancel()
        primaryPlayerNode?.stop()
        secondaryPlayerNode?.stop()

        self.currentTrack = track
        self.durationSec = track.durationSec
        self.positionSec = 0
        self.fileStartOffsetSec = 0
        self.activeAudioFile = nil

        #if os(macOS)
        syncCoreAudioSampleRate(targetHz: track.sampleRateHz)
        #elseif os(iOS) || os(watchOS)
        configureAudioSession()
        #endif

        if let url = track.streamURL {
            if url.isFileURL {
                configureAudioGraph()
                if let file = try? AVAudioFile(forReading: url) {
                    self.activeAudioFile = file
                    let fileRate = file.processingFormat.sampleRate
                    if fileRate > 0 {
                        let computedDuration = Double(file.length) / fileRate
                        if self.durationSec <= 0 {
                            self.durationSec = computedDuration
                        }
                    }
                    if let playerNode {
                        playerNode.stop()
                        playerNode.scheduleFile(file, at: nil, completionHandler: nil)
                    }
                }
            } else {
                let item = AVPlayerItem(url: url)
                let player = AVPlayer(playerItem: item)
                player.volume = Float(volume)
                self.streamPlayer = player

                let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
                self.streamTimeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
                    Task { @MainActor in
                        guard let self else { return }
                        let secs = time.seconds
                        if secs.isFinite && secs >= 0 {
                            self.positionSec = secs
                        }
                        if let itemDur = player.currentItem?.duration.seconds,
                           itemDur.isFinite && itemDur > 0 {
                            self.durationSec = itemDur
                        }
                    }
                }

                self.streamEndObserver = NotificationCenter.default.addObserver(
                    forName: .AVPlayerItemDidPlayToEndTime,
                    object: item,
                    queue: .main
                ) { [weak self] _ in
                    Task { @MainActor in
                        guard let self else { return }
                        if self.queue.indices.contains(self.currentQueueIndex + 1) {
                            self.playNext()
                        } else {
                            self.isPlaying = false
                            self.positionSec = 0
                        }
                    }
                }
            }
        }

        refreshDeviceDiagnostics(sourceRate: track.sampleRateHz)
    }

    private func startActivePlayback() {
        guard let track = currentTrack else { return }
        if let streamPlayer {
            streamPlayer.play()
            isPlaying = true
            onTrackStarted?(track)
            return
        }
        if let engine, !engine.isRunning {
            try? engine.start()
        }
        if activeAudioFile != nil {
            playerNode?.play()
            startFileProgressTimer()
        }
        isPlaying = true
        onTrackStarted?(track)
    }

    public func togglePlayPause() {
        guard let track = currentTrack else { return }
        if isPlaying {
            streamPlayer?.pause()
            playerNode?.pause()
            filePlaybackTask?.cancel()
            isPlaying = false
        } else {
            if let streamPlayer {
                streamPlayer.play()
                isPlaying = true
                onTrackStarted?(track)
                return
            }
            if let engine, !engine.isRunning {
                try? engine.start()
            }
            if activeAudioFile != nil {
                playerNode?.play()
                startFileProgressTimer()
            }
            isPlaying = true
            onTrackStarted?(track)
        }
    }

    public func stop() {
        cancelCrossfade()
        cleanupStreamPlayer()
        filePlaybackTask?.cancel()
        primaryPlayerNode?.stop()
        secondaryPlayerNode?.stop()
        if let engine, engine.isRunning {
            engine.stop()
        }
        isPlaying = false
        positionSec = 0
    }

    public func refreshDeviceDiagnostics(sourceRate: Double? = nil) {
        let srcRate = sourceRate ?? currentTrack?.sampleRateHz ?? 44100
        diagnostics.sourceSampleRateHz = srcRate

        #if os(macOS)
        let devId = defaultMacOutputDevice()
        if devId != AudioDeviceID(kAudioObjectUnknown) {
            let name = macDeviceName(devId)
            let rate = macNominalSampleRate(devId)
            let airpods = name.lowercased().contains("airpods")
            diagnostics.deviceName = name
            diagnostics.outputSampleRateHz = rate > 0 ? rate : srcRate
            diagnostics.isAirPods = airpods
            diagnostics.bitExact = abs(diagnostics.outputSampleRateHz - srcRate) < 1.0
            if !applyProfileIfSaved(for: name) && airpods && !eqEnabled && activeEQPreset.id == "flat" {
                let autoPreset: EQPreset = name.lowercased().contains("max") ? .airPodsMax : .airPodsPro2
                applyEQPreset(autoPreset, enabled: true)
            }
        }
        #elseif os(iOS) || os(watchOS)
        let session = AVAudioSession.sharedInstance()
        let port = session.currentRoute.outputs.first
        let name = port?.portName ?? "Built-In Speaker"
        let rate = session.sampleRate > 0 ? session.sampleRate : srcRate
        let airpods = name.lowercased().contains("airpods")
        diagnostics.deviceName = name
        diagnostics.outputSampleRateHz = rate
        diagnostics.isAirPods = airpods
        diagnostics.bitExact = abs(rate - srcRate) < 1.0
        #endif
    }

    #if os(iOS) || os(watchOS)
    private func configureAudioSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, policy: .longFormAudio)
        try? session.setActive(true)
    }
    #endif

    #if os(macOS)
    private func defaultMacOutputDevice() -> AudioDeviceID {
        var deviceId = AudioDeviceID(kAudioObjectUnknown)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        let status = AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            0,
            nil,
            &size,
            &deviceId
        )
        return status == noErr ? deviceId : AudioDeviceID(kAudioObjectUnknown)
    }

    private func macDeviceName(_ deviceId: AudioDeviceID) -> String {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var name: CFString = "" as CFString
        var size = UInt32(MemoryLayout<CFString>.size)
        let status = withUnsafeMutablePointer(to: &name) { ptr in
            AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, ptr)
        }
        return status == noErr ? (name as String) : "Default Output"
    }

    private func macNominalSampleRate(_ deviceId: AudioDeviceID) -> Double {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var rate: Float64 = 0
        var size = UInt32(MemoryLayout<Float64>.size)
        let status = AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, &rate)
        return status == noErr ? rate : 0
    }

    private func syncCoreAudioSampleRate(targetHz: Double) {
        let devId = defaultMacOutputDevice()
        guard devId != AudioDeviceID(kAudioObjectUnknown), targetHz > 0 else { return }
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var isSettable: DarwinBoolean = false
        guard AudioObjectIsPropertySettable(devId, &address, &isSettable) == noErr,
              isSettable.boolValue else { return }
        var rate = Float64(targetHz)
        _ = AudioObjectSetPropertyData(devId, &address, 0, nil, UInt32(MemoryLayout<Float64>.size), &rate)
    }

    @discardableResult
    public func setExclusiveMode(_ enabled: Bool) -> Bool {
        let devId = defaultMacOutputDevice()
        guard devId != AudioDeviceID(kAudioObjectUnknown) else { return false }
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyHogMode,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        guard AudioObjectHasProperty(devId, &address) else {
            self.exclusiveMode = false
            self.diagnostics.exclusiveMode = false
            return false
        }
        var isSettable: DarwinBoolean = false
        guard AudioObjectIsPropertySettable(devId, &address, &isSettable) == noErr, isSettable.boolValue else {
            self.exclusiveMode = false
            self.diagnostics.exclusiveMode = false
            return false
        }
        var pid: pid_t = enabled ? getpid() : -1
        let status = AudioObjectSetPropertyData(devId, &address, 0, nil, UInt32(MemoryLayout<pid_t>.size), &pid)
        let ok = status == noErr
        self.exclusiveMode = ok && enabled
        self.diagnostics.exclusiveMode = self.exclusiveMode
        return ok
    }
    #endif

    public func computeAudioLevels(samples: [Float]) -> (rmsDb: Float, peakDb: Float) {
        guard !samples.isEmpty else {
            currentLevelRmsDb = -120
            currentLevelPeakDb = -120
            return (-120, -120)
        }
        var rms: Float = 0
        var peak: Float = 0
        #if canImport(Accelerate)
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(samples.count))
        vDSP_maxmgv(samples, 1, &peak, vDSP_Length(samples.count))
        #else
        var sumSq: Float = 0
        for s in samples {
            let absS = abs(s)
            if absS > peak { peak = absS }
            sumSq += s * s
        }
        rms = sqrt(sumSq / Float(samples.count))
        #endif
        let rmsDb = rms > 1e-6 ? max(-120, 20 * log10f(rms)) : -120
        let peakDb = peak > 1e-6 ? max(-120, 20 * log10f(peak)) : -120
        currentLevelRmsDb = rmsDb
        currentLevelPeakDb = peakDb
        return (rmsDb, peakDb)
    }

    private static let profileDefaultsKey = "bitchord.apple.deviceProfiles"

    public func saveProfile(for deviceName: String, defaults: UserDefaults = .standard) {
        guard !deviceName.isEmpty else { return }
        var profiles = Self.loadAllProfiles(defaults: defaults)
        profiles[deviceName] = DeviceAudioProfile(
            eqEnabled: eqEnabled,
            eqPresetId: activeEQPreset.id,
            crossfeed: crossfeed,
            exclusiveMode: exclusiveMode,
            autoSampleRateSwitch: autoSampleRateSwitch
        )
        if let data = try? JSONEncoder().encode(profiles) {
            defaults.set(data, forKey: Self.profileDefaultsKey)
        }
    }

    public func loadProfile(for deviceName: String, defaults: UserDefaults = .standard) -> DeviceAudioProfile? {
        Self.loadAllProfiles(defaults: defaults)[deviceName]
    }

    @discardableResult
    public func applyProfileIfSaved(for deviceName: String, defaults: UserDefaults = .standard) -> Bool {
        guard let profile = loadProfile(for: deviceName, defaults: defaults) else { return false }
        let preset: EQPreset
        switch profile.eqPresetId {
        case EQPreset.airPodsPro2.id: preset = .airPodsPro2
        case EQPreset.airPodsMax.id: preset = .airPodsMax
        default: preset = .flat
        }
        applyEQPreset(preset, enabled: profile.eqEnabled)
        self.crossfeed = profile.crossfeed
        self.autoSampleRateSwitch = profile.autoSampleRateSwitch
        #if os(macOS)
        if profile.exclusiveMode != self.exclusiveMode {
            _ = setExclusiveMode(profile.exclusiveMode)
        }
        #endif
        return true
    }

    private static func loadAllProfiles(defaults: UserDefaults) -> [String: DeviceAudioProfile] {
        guard let data = defaults.data(forKey: profileDefaultsKey),
              let decoded = try? JSONDecoder().decode([String: DeviceAudioProfile].self, from: data) else {
            return [:]
        }
        return decoded
    }
}
