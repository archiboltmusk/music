import AppKit
import AVFoundation
import CoreAudio
import Foundation
import MediaPlayer

struct AudioOutputDeviceInfo: Codable {
  let deviceId: UInt32
  let deviceName: String
  let transportType: String
  let isDefault: Bool
  let isBluetooth: Bool
  let isAirPods: Bool
  let supportedSampleRates: [Double]
}

struct AudioStatus: Codable {
  let supported: Bool
  let deviceId: UInt32
  let deviceName: String
  let transportType: String
  let isBluetooth: Bool
  let isAirPods: Bool
  let nominalSampleRateHz: Double
  let supportedSampleRates: [Double]
  let hogPid: Int32
  let isExclusiveByUs: Bool
  let volume: Double?
  let error: String?
}

struct NativePlaybackState: Codable {
  let active: Bool
  let playing: Bool
  let positionSec: Double
  let durationSec: Double
  let sampleRateHz: Double
  let channels: Int
  let bitExact: Bool
  let eqEnabled: Bool
  let decoder: String
  let error: String?
}

struct Command: Codable {
  let id: Int?
  let cmd: String
  let hz: Double?
  let enabled: Bool?
  let pid: Int32?
  let volume: Double?
  let deviceId: UInt32?
  let title: String?
  let artist: String?
  let album: String?
  let artworkUrl: String?
  let durationSec: Double?
  let positionSec: Double?
  let playing: Bool?
  let playbackRate: Double?
  let url: String?
  let startSec: Double?
  let nextUrl: String?
  let nextHz: Double?
  let nextDurationSec: Double?
  let eqBands: [Double]?
  let eqEnabled: Bool?
}

struct Response: Codable {
  let id: Int?
  let ok: Bool
  let status: AudioStatus
  let devices: [AudioOutputDeviceInfo]?
  let playback: NativePlaybackState?
}

struct RemoteEvent: Codable {
  let event: String
  let action: String
  let positionSec: Double?
}

struct PlaybackStateEvent: Codable {
  let event: String
  let state: NativePlaybackState
}

struct PlaybackEndedEvent: Codable {
  let event: String
  let url: String
}

struct DeviceChangeEvent: Codable {
  let event: String
  let status: AudioStatus
}

private var originalSampleRates: [AudioDeviceID: Double] = [:]
private var hoggedDeviceId: AudioDeviceID?
private var ourHogPid: pid_t?
private let stdoutLock = NSLock()

private func defaultOutputDevice() -> AudioDeviceID {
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

private func hasInputChannels(_ deviceId: AudioDeviceID) -> Bool {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyStreamConfiguration,
    mScope: kAudioDevicePropertyScopeInput,
    mElement: kAudioObjectPropertyElementMain
  )
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(deviceId, &address, 0, nil, &size) == noErr, size > 0 else {
    return false
  }
  let rawPtr = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
  defer { rawPtr.deallocate() }
  guard AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, rawPtr) == noErr else {
    return false
  }
  let list = rawPtr.assumingMemoryBound(to: AudioBufferList.self)
  let buffers = UnsafeMutableAudioBufferListPointer(list)
  return buffers.contains { $0.mNumberChannels > 0 }
}

private func restoreBuiltInMicrophone() -> Bool {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDevices,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr,
        size > 0 else { return false }
  let count = Int(size) / MemoryLayout<AudioDeviceID>.size
  var deviceIds = [AudioDeviceID](repeating: AudioDeviceID(kAudioObjectUnknown), count: count)
  guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &deviceIds) == noErr else {
    return false
  }
  guard let builtInMic = deviceIds.first(where: { id in
    id != AudioDeviceID(kAudioObjectUnknown) && hasInputChannels(id) && getTransportType(id) == "built-in"
  }) else {
    return false
  }
  var inputAddr = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDefaultInputDevice,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var isSettable: DarwinBoolean = false
  guard AudioObjectIsPropertySettable(AudioObjectID(kAudioObjectSystemObject), &inputAddr, &isSettable) == noErr,
        isSettable.boolValue else { return false }
  var target = builtInMic
  return AudioObjectSetPropertyData(
    AudioObjectID(kAudioObjectSystemObject),
    &inputAddr,
    0,
    nil,
    UInt32(MemoryLayout<AudioDeviceID>.size),
    &target
  ) == noErr
}

private func setDefaultOutputDevice(_ deviceId: AudioDeviceID) -> OSStatus {
  var nextId = deviceId
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDefaultOutputDevice,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var isSettable: DarwinBoolean = false
  guard AudioObjectIsPropertySettable(AudioObjectID(kAudioObjectSystemObject), &address, &isSettable) == noErr,
        isSettable.boolValue else {
    return OSStatus(kAudioHardwareUnsupportedOperationError)
  }
  return AudioObjectSetPropertyData(
    AudioObjectID(kAudioObjectSystemObject),
    &address,
    0,
    nil,
    UInt32(MemoryLayout<AudioDeviceID>.size),
    &nextId
  )
}

private func getDeviceName(_ deviceId: AudioDeviceID) -> String {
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

private func getTransportType(_ deviceId: AudioDeviceID) -> String {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyTransportType,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  guard AudioObjectHasProperty(deviceId, &address) else { return "unknown" }
  var transport: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  guard AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, &transport) == noErr else {
    return "unknown"
  }
  switch transport {
  case kAudioDeviceTransportTypeBuiltIn:
    return "built-in"
  case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE:
    return "bluetooth"
  case kAudioDeviceTransportTypeUSB:
    return "usb"
  case kAudioDeviceTransportTypeAirPlay:
    return "airplay"
  case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort:
    return "hdmi"
  case kAudioDeviceTransportTypeVirtual, kAudioDeviceTransportTypeAggregate:
    return "virtual"
  default:
    return "unknown"
  }
}

private func isAirPodsDevice(name: String, transportType: String) -> Bool {
  let lower = name.lowercased()
  if lower.contains("airpods") || lower.contains("beats") {
    return true
  }
  return transportType == "bluetooth" && lower.contains("pods")
}

private func hasOutputChannels(_ deviceId: AudioDeviceID) -> Bool {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyStreamConfiguration,
    mScope: kAudioDevicePropertyScopeOutput,
    mElement: kAudioObjectPropertyElementMain
  )
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(deviceId, &address, 0, nil, &size) == noErr, size > 0 else {
    return false
  }
  let rawPtr = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
  defer { rawPtr.deallocate() }
  guard AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, rawPtr) == noErr else {
    return false
  }
  let bufferList = rawPtr.assumingMemoryBound(to: AudioBufferList.self)
  let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
  var totalChannels: UInt32 = 0
  for buf in buffers {
    totalChannels += buf.mNumberChannels
  }
  return totalChannels > 0
}

private func listOutputDevices() -> [AudioOutputDeviceInfo] {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDevices,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr,
        size > 0 else {
    return []
  }
  let count = Int(size) / MemoryLayout<AudioDeviceID>.size
  var deviceIds = [AudioDeviceID](repeating: AudioDeviceID(kAudioObjectUnknown), count: count)
  guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &deviceIds) == noErr else {
    return []
  }
  let currentDefault = defaultOutputDevice()
  var result: [AudioOutputDeviceInfo] = []
  for id in deviceIds where id != AudioDeviceID(kAudioObjectUnknown) && hasOutputChannels(id) {
    let name = getDeviceName(id)
    let transport = getTransportType(id)
    let bt = transport == "bluetooth"
    result.append(
      AudioOutputDeviceInfo(
        deviceId: id,
        deviceName: name,
        transportType: transport,
        isDefault: id == currentDefault,
        isBluetooth: bt,
        isAirPods: isAirPodsDevice(name: name, transportType: transport),
        supportedSampleRates: getAvailableSampleRates(id)
      )
    )
  }
  return result
}

private func getNominalSampleRate(_ deviceId: AudioDeviceID) -> Double {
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

private func getAvailableSampleRates(_ deviceId: AudioDeviceID) -> [Double] {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyAvailableNominalSampleRates,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(deviceId, &address, 0, nil, &size) == noErr, size > 0 else {
    return []
  }
  let count = Int(size) / MemoryLayout<AudioValueRange>.size
  var ranges = [AudioValueRange](repeating: AudioValueRange(), count: count)
  let status = AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, &ranges)
  guard status == noErr else { return [] }

  var rates = Set<Double>()
  let commonRates: [Double] = [44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000]
  for range in ranges {
    if abs(range.mMinimum - range.mMaximum) < 1.0 {
      rates.insert(range.mMinimum)
    } else {
      for r in commonRates where r >= range.mMinimum && r <= range.mMaximum {
        rates.insert(r)
      }
    }
  }
  return rates.sorted()
}

private func getHogMode(_ deviceId: AudioDeviceID) -> Int32 {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyHogMode,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  guard AudioObjectHasProperty(deviceId, &address) else { return -1 }
  var pid: pid_t = -1
  var size = UInt32(MemoryLayout<pid_t>.size)
  let status = AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, &pid)
  return status == noErr ? Int32(pid) : -1
}

private func setHogMode(_ deviceId: AudioDeviceID, enabled: Bool, targetPid: Int32? = nil) -> OSStatus {
  if let prevDev = hoggedDeviceId, prevDev != deviceId {
    _ = releaseHogMode(prevDev)
    hoggedDeviceId = nil
    ourHogPid = nil
  }
  if !enabled {
    return releaseHogMode(deviceId)
  }
  let transport = getTransportType(deviceId)
  if transport == "bluetooth" || transport == "airplay" {
    return noErr
  }
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyHogMode,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  guard AudioObjectHasProperty(deviceId, &address) else {
    return OSStatus(kAudioHardwareUnknownPropertyError)
  }
  var isSettable: DarwinBoolean = false
  guard AudioObjectIsPropertySettable(deviceId, &address, &isSettable) == noErr, isSettable.boolValue else {
    return OSStatus(kAudioHardwareUnsupportedOperationError)
  }
  let ownerPid: pid_t = (targetPid != nil && targetPid! > 0) ? pid_t(targetPid!) : getpid()
  var pid: pid_t = ownerPid
  let size = UInt32(MemoryLayout<pid_t>.size)
  let status = AudioObjectSetPropertyData(deviceId, &address, 0, nil, size, &pid)
  if status == noErr {
    hoggedDeviceId = deviceId
    ourHogPid = ownerPid
  }
  return status
}

private func releaseHogMode(_ deviceId: AudioDeviceID) -> OSStatus {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyHogMode,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  guard AudioObjectHasProperty(deviceId, &address) else {
    return noErr
  }
  var isSettable: DarwinBoolean = false
  guard AudioObjectIsPropertySettable(deviceId, &address, &isSettable) == noErr, isSettable.boolValue else {
    return OSStatus(kAudioHardwareUnsupportedOperationError)
  }
  var pid: pid_t = -1
  let size = UInt32(MemoryLayout<pid_t>.size)
  let status = AudioObjectSetPropertyData(deviceId, &address, 0, nil, size, &pid)
  if hoggedDeviceId == deviceId {
    hoggedDeviceId = nil
    ourHogPid = nil
  }
  return status
}

private func getVolume(_ deviceId: AudioDeviceID) -> Double? {
  let channels: [UInt32] = [0, 1, 2]
  for ch in channels {
    var address = AudioObjectPropertyAddress(
      mSelector: kAudioDevicePropertyVolumeScalar,
      mScope: kAudioDevicePropertyScopeOutput,
      mElement: ch
    )
    if AudioObjectHasProperty(deviceId, &address) {
      var vol: Float32 = 0
      var size = UInt32(MemoryLayout<Float32>.size)
      if AudioObjectGetPropertyData(deviceId, &address, 0, nil, &size, &vol) == noErr {
        return Double(vol)
      }
    }
  }
  return nil
}

private func setVolume(_ deviceId: AudioDeviceID, volume: Double) -> OSStatus {
  let clamped = Float32(max(0.0, min(1.0, volume)))
  var anySet = false
  var lastErr: OSStatus = OSStatus(kAudioHardwareUnsupportedOperationError)
  for ch in [UInt32(0), UInt32(1), UInt32(2)] {
    var address = AudioObjectPropertyAddress(
      mSelector: kAudioDevicePropertyVolumeScalar,
      mScope: kAudioDevicePropertyScopeOutput,
      mElement: ch
    )
    if AudioObjectHasProperty(deviceId, &address) {
      var isSettable: DarwinBoolean = false
      if AudioObjectIsPropertySettable(deviceId, &address, &isSettable) == noErr, isSettable.boolValue {
        var val = clamped
        let status = AudioObjectSetPropertyData(deviceId, &address, 0, nil, UInt32(MemoryLayout<Float32>.size), &val)
        if status == noErr {
          anySet = true
        } else {
          lastErr = status
        }
      }
    }
  }
  return anySet ? noErr : lastErr
}

private func pickTargetSampleRate(requestedHz: Double, supported: [Double]) -> Double {
  if supported.isEmpty { return requestedHz }
  if let exact = supported.first(where: { abs($0 - requestedHz) < 1.0 }) {
    return exact
  }
  let multiples = supported.filter { $0 > requestedHz && abs(($0 / requestedHz).rounded() - ($0 / requestedHz)) < 0.001 }
  if let bestMultiple = multiples.min() {
    return bestMultiple
  }
  return supported.min(by: { abs($0 - requestedHz) < abs($1 - requestedHz) }) ?? requestedHz
}

private func setNominalSampleRate(_ deviceId: AudioDeviceID, hz: Double) -> OSStatus {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioDevicePropertyNominalSampleRate,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var isSettable: DarwinBoolean = false
  guard AudioObjectIsPropertySettable(deviceId, &address, &isSettable) == noErr, isSettable.boolValue else {
    return OSStatus(kAudioHardwareUnsupportedOperationError)
  }
  if originalSampleRates[deviceId] == nil {
    let currentRate = getNominalSampleRate(deviceId)
    if currentRate > 0 {
      originalSampleRates[deviceId] = currentRate
    }
  }
  var rate = Float64(hz)
  let status = AudioObjectSetPropertyData(deviceId, &address, 0, nil, UInt32(MemoryLayout<Float64>.size), &rate)
  if status == noErr {
    Thread.sleep(forTimeInterval: 0.04)
  }
  return status
}

private func buildStatus(error: String? = nil) -> AudioStatus {
  let deviceId = defaultOutputDevice()
  guard deviceId != AudioDeviceID(kAudioObjectUnknown) else {
    return AudioStatus(
      supported: false,
      deviceId: 0,
      deviceName: "No Output Device",
      transportType: "unknown",
      isBluetooth: false,
      isAirPods: false,
      nominalSampleRateHz: 0,
      supportedSampleRates: [],
      hogPid: -1,
      isExclusiveByUs: false,
      volume: nil,
      error: error ?? "No default output device found"
    )
  }
  let name = getDeviceName(deviceId)
  let transport = getTransportType(deviceId)
  let bt = transport == "bluetooth"
  let hogPid = getHogMode(deviceId)
  let isOurs = hogPid > 0 && (hogPid == Int32(getpid()) || (ourHogPid != nil && hogPid == Int32(ourHogPid!)))
  return AudioStatus(
    supported: true,
    deviceId: deviceId,
    deviceName: name,
    transportType: transport,
    isBluetooth: bt,
    isAirPods: isAirPodsDevice(name: name, transportType: transport),
    nominalSampleRateHz: getNominalSampleRate(deviceId),
    supportedSampleRates: getAvailableSampleRates(deviceId),
    hogPid: hogPid,
    isExclusiveByUs: isOurs,
    volume: getVolume(deviceId),
    error: error
  )
}

private let artworkCacheLock = NSLock()
private var cachedArtworkUrl: String?
private var cachedArtworkImage: NSImage?
private var currentNowPlayingTitle: String?

private func fetchArtworkImage(from urlString: String, completion: @escaping (NSImage?) -> Void) {
  artworkCacheLock.lock()
  if cachedArtworkUrl == urlString, let img = cachedArtworkImage {
    artworkCacheLock.unlock()
    completion(img)
    return
  }
  artworkCacheLock.unlock()

  guard let url = URL(string: urlString) else {
    completion(nil)
    return
  }
  URLSession.shared.dataTask(with: url) { data, _, _ in
    guard let data, let image = NSImage(data: data) else {
      completion(nil)
      return
    }
    artworkCacheLock.lock()
    cachedArtworkUrl = urlString
    cachedArtworkImage = image
    artworkCacheLock.unlock()
    completion(image)
  }.resume()
}

private func updateNowPlayingInfo(_ cmd: Command) {
  let center = MPNowPlayingInfoCenter.default()
  guard let title = cmd.title, !title.isEmpty else {
    currentNowPlayingTitle = nil
    center.nowPlayingInfo = nil
    center.playbackState = .stopped
    return
  }
  currentNowPlayingTitle = title
  var info: [String: Any] = [
    MPMediaItemPropertyTitle: title,
    MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
  ]
  if let artist = cmd.artist, !artist.isEmpty {
    info[MPMediaItemPropertyArtist] = artist
  }
  if let album = cmd.album, !album.isEmpty {
    info[MPMediaItemPropertyAlbumTitle] = album
  }
  if let duration = cmd.durationSec, duration > 0 {
    info[MPMediaItemPropertyPlaybackDuration] = duration
  }
  if let position = cmd.positionSec, position >= 0 {
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
  }
  let playing = cmd.playing ?? false
  info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? (cmd.playbackRate ?? 1.0) : 0.0

  if let artworkUrl = cmd.artworkUrl, !artworkUrl.isEmpty {
    artworkCacheLock.lock()
    let cached = cachedArtworkUrl == artworkUrl ? cachedArtworkImage : nil
    artworkCacheLock.unlock()
    if let cached {
      info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: cached.size) { _ in cached }
    } else {
      fetchArtworkImage(from: artworkUrl) { image in
        guard let image else { return }
        DispatchQueue.main.async {
          guard currentNowPlayingTitle == title, var latest = center.nowPlayingInfo else { return }
          latest[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
          center.nowPlayingInfo = latest
        }
      }
    }
  }

  center.nowPlayingInfo = info
  center.playbackState = playing ? .playing : .paused
}

private func registerRemoteCommands() {
  let remote = MPRemoteCommandCenter.shared()
  remote.playCommand.isEnabled = true
  remote.pauseCommand.isEnabled = true
  remote.togglePlayPauseCommand.isEnabled = true
  remote.nextTrackCommand.isEnabled = true
  remote.previousTrackCommand.isEnabled = true
  remote.changePlaybackPositionCommand.isEnabled = true

  remote.playCommand.addTarget { _ in
    printJSON(RemoteEvent(event: "remoteCommand", action: "play", positionSec: nil))
    return .success
  }
  remote.pauseCommand.addTarget { _ in
    printJSON(RemoteEvent(event: "remoteCommand", action: "pause", positionSec: nil))
    return .success
  }
  remote.togglePlayPauseCommand.addTarget { _ in
    printJSON(RemoteEvent(event: "remoteCommand", action: "togglePlay", positionSec: nil))
    return .success
  }
  remote.nextTrackCommand.addTarget { _ in
    printJSON(RemoteEvent(event: "remoteCommand", action: "next", positionSec: nil))
    return .success
  }
  remote.previousTrackCommand.addTarget { _ in
    printJSON(RemoteEvent(event: "remoteCommand", action: "previous", positionSec: nil))
    return .success
  }
  remote.changePlaybackPositionCommand.addTarget { event in
    if let posEvent = event as? MPChangePlaybackPositionCommandEvent {
      printJSON(RemoteEvent(event: "remoteCommand", action: "seek", positionSec: posEvent.positionTime))
      return .success
    }
    return .commandFailed
  }
}

private final class NativePlaybackEngine: @unchecked Sendable {
  private let lock = NSLock()
  private var engine: AVAudioEngine?
  private var playerNode: AVAudioPlayerNode?
  private var eqNode: AVAudioUnitEQ?
  private var ffmpegProcess: Process?
  private var readTask: DispatchWorkItem?
  private var progressTimer: DispatchSourceTimer?
  private var configObserver: NSObjectProtocol?

  private var activeUrl: String = ""
  private var isActive = false
  private var isPlaying = false
  private var startOffsetSec: Double = 0
  private var durationSec: Double = 0
  private var currentSampleRateHz: Double = 44100
  private var isBitExact = false
  private var eqEnabled = false
  private var eqBands: [Double] = [Double](repeating: 0, count: 10)
  private var volume: Double = 1.0
  private var lastError: String?
  private var generation: UInt64 = 0
  private var framesScheduled: AVAudioFramePosition = 0
  private var streamEnded = false
  private var queuedNext: (url: String, sampleRateHz: Double?, durationSec: Double?)?

  private let isoFrequencies: [Float] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

  private static func findFfmpegBinary() -> String? {
    let candidates = [
      "/opt/homebrew/bin/ffmpeg",
      "/usr/local/bin/ffmpeg",
      "/usr/bin/ffmpeg",
    ]
    for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
      return path
    }
    return nil
  }

  private func configureEqLocked() {
    guard let eqNode, let engine else { return }
    eqNode.bypass = !eqEnabled
    var maxBoost: Double = 0
    for i in 0..<10 {
      let band = eqNode.bands[i]
      band.filterType = .parametric
      band.frequency = isoFrequencies[i]
      band.bandwidth = 1.0
      let gain = i < eqBands.count ? max(-12.0, min(12.0, eqBands[i])) : 0.0
      band.gain = Float(gain)
      band.bypass = !eqEnabled
      if eqEnabled && gain > maxBoost {
        maxBoost = gain
      }
    }
    let preampLinear = maxBoost > 0 ? pow(10.0, -maxBoost / 20.0) : 1.0
    engine.mainMixerNode.outputVolume = Float(max(0.0, min(1.0, volume)) * preampLinear)
  }

  private func computedPositionLocked() -> Double {
    guard isActive else { return 0 }
    if let playerNode,
       let nodeTime = playerNode.lastRenderTime,
       nodeTime.isSampleTimeValid,
       let playerTime = playerNode.playerTime(forNodeTime: nodeTime),
       currentSampleRateHz > 0 {
      return max(0, startOffsetSec + Double(playerTime.sampleTime) / currentSampleRateHz)
    }
    return startOffsetSec
  }

  func currentState() -> NativePlaybackState {
    lock.lock()
    defer { lock.unlock() }
    return NativePlaybackState(
      active: isActive,
      playing: isPlaying,
      positionSec: computedPositionLocked(),
      durationSec: durationSec,
      sampleRateHz: currentSampleRateHz,
      channels: 2,
      bitExact: isBitExact,
      eqEnabled: eqEnabled,
      decoder: isActive ? "ffmpeg-coreaudio" : "none",
      error: lastError
    )
  }

  func stop() -> NativePlaybackState {
    lock.lock()
    stopLocked()
    lock.unlock()
    return currentState()
  }

  private func stopLocked() {
    generation &+= 1
    if let observer = configObserver {
      NotificationCenter.default.removeObserver(observer)
      configObserver = nil
    }
    progressTimer?.cancel()
    progressTimer = nil
    readTask?.cancel()
    readTask = nil
    if let proc = ffmpegProcess, proc.isRunning {
      proc.terminate()
    }
    ffmpegProcess = nil
    playerNode?.stop()
    if let engine, engine.isRunning {
      engine.stop()
    }
    engine?.reset()
    playerNode = nil
    eqNode = nil
    engine = nil
    isActive = false
    isPlaying = false
    framesScheduled = 0
    streamEnded = false
  }

  func play(
    url: String,
    sampleRateHz: Double?,
    startSec: Double?,
    durationSec: Double?,
    volume: Double?,
    eqBands: [Double]?,
    eqEnabled: Bool?
  ) -> NativePlaybackState {
    lock.lock()
    stopLocked()

    guard let ffmpegPath = Self.findFfmpegBinary() else {
      lastError = "ffmpeg binary not found"
      lock.unlock()
      return currentState()
    }

    let requestedRate = (sampleRateHz ?? 44100) > 0 ? (sampleRateHz ?? 44100) : 44100
    let deviceId = defaultOutputDevice()
    var targetRate = requestedRate
    var bitExact = false
    if deviceId != AudioDeviceID(kAudioObjectUnknown) {
      let transport = getTransportType(deviceId)
      if transport == "bluetooth" || transport == "airplay" {
        let actual = getNominalSampleRate(deviceId)
        if actual >= 44100 {
          targetRate = actual
        } else {
          targetRate = 44100
        }
        bitExact = abs(targetRate - requestedRate) < 1.0
      } else {
        let supported = getAvailableSampleRates(deviceId)
        let matched = pickTargetSampleRate(requestedHz: requestedRate, supported: supported)
        let current = getNominalSampleRate(deviceId)
        if abs(current - matched) >= 1.0 {
          _ = setNominalSampleRate(deviceId, hz: matched)
        }
        let actual = getNominalSampleRate(deviceId)
        targetRate = actual > 0 ? actual : matched
        bitExact = abs(targetRate - requestedRate) < 1.0
      }
    }

    self.activeUrl = url
    self.startOffsetSec = max(0, startSec ?? 0)
    self.durationSec = max(0, durationSec ?? 0)
    self.currentSampleRateHz = targetRate
    self.isBitExact = bitExact
    if let vol = volume { self.volume = max(0.0, min(1.0, vol)) }
    if let bands = eqBands { self.eqBands = bands }
    if let eqOn = eqEnabled { self.eqEnabled = eqOn }
    self.lastError = nil

    let newEngine = AVAudioEngine()
    let newPlayer = AVAudioPlayerNode()
    let newEq = AVAudioUnitEQ(numberOfBands: 10)
    self.engine = newEngine
    self.playerNode = newPlayer
    self.eqNode = newEq
    newEngine.attach(newPlayer)
    newEngine.attach(newEq)

    guard let format = AVAudioFormat(standardFormatWithSampleRate: targetRate, channels: 2) else {
      lastError = "Unsupported audio format at \(Int(targetRate)) Hz"
      lock.unlock()
      return currentState()
    }

    configureEqLocked()
    newEngine.connect(newPlayer, to: newEq, format: format)
    newEngine.connect(newEq, to: newEngine.mainMixerNode, format: format)

    do {
      try newEngine.start()
    } catch {
      lastError = "AVAudioEngine failed: \(error.localizedDescription)"
      lock.unlock()
      return currentState()
    }

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: ffmpegPath)
    var args: [String] = ["-hide_banner", "-loglevel", "error"]
    if self.startOffsetSec > 0.01 {
      args += ["-ss", String(format: "%.3f", self.startOffsetSec)]
    }
    args += [
      "-i", url,
      "-vn", "-sn", "-dn",
      "-af", "aresample=matrix_encoding=dplii",
      "-f", "f32le",
      "-acodec", "pcm_f32le",
      "-ar", String(Int(targetRate.rounded())),
      "-ac", "2",
      "pipe:1",
    ]
    proc.arguments = args
    let stdoutPipe = Pipe()
    proc.standardOutput = stdoutPipe
    proc.standardError = FileHandle.nullDevice

    do {
      try proc.run()
    } catch {
      lastError = "Failed to launch ffmpeg: \(error.localizedDescription)"
      newEngine.stop()
      lock.unlock()
      return currentState()
    }

    self.ffmpegProcess = proc
    self.isActive = true
    self.isPlaying = true
    self.framesScheduled = 0
    self.streamEnded = false
    let myGen = self.generation
    self.configObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange,
      object: newEngine,
      queue: nil
    ) { [weak self] _ in
      DispatchQueue.global(qos: .userInitiated).async {
        guard let self else { return }
        self.lock.lock()
        guard self.generation == myGen, self.isActive, self.isPlaying, !self.streamEnded else {
          self.lock.unlock()
          return
        }
        let currentDefault = defaultOutputDevice()
        let newRate = currentDefault != AudioDeviceID(kAudioObjectUnknown) ? getNominalSampleRate(currentDefault) : 0
        if newRate > 0 && abs(newRate - self.currentSampleRateHz) >= 1.0, !self.activeUrl.isEmpty {
          let resumeUrl = self.activeUrl
          let resumePos = self.computedPositionLocked()
          let dur = self.durationSec > 0 ? self.durationSec : nil
          let vol = self.volume
          let bands = self.eqBands
          let eqOn = self.eqEnabled
          self.lock.unlock()
          _ = self.play(
            url: resumeUrl,
            sampleRateHz: newRate,
            startSec: resumePos,
            durationSec: dur,
            volume: vol,
            eqBands: bands,
            eqEnabled: eqOn
          )
          return
        }
        if currentDefault != AudioDeviceID(kAudioObjectUnknown) {
          try? newEngine.outputNode.auAudioUnit.setDeviceID(currentDefault)
        }
        self.configureEqLocked()
        if !newEngine.isRunning {
          try? newEngine.start()
        }
        newPlayer.play()
        self.lock.unlock()
      }
    }
    newPlayer.play()

    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
    timer.schedule(deadline: .now() + 0.5, repeating: 0.5)
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      let state = self.currentState()
      if state.active {
        printJSON(PlaybackStateEvent(event: "playbackState", state: state))
      }
    }
    timer.resume()
    self.progressTimer = timer

    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      let handle = stdoutPipe.fileHandleForReading
      let chunkFrames = 4096
      let bytesPerFrame = 8
      let targetBytes = chunkFrames * bytesPerFrame
      var leftover = Data()

      while true {
        self.lock.lock()
        let cancelled = self.generation != myGen
        self.lock.unlock()
        if cancelled { break }

        let data = handle.readData(ofLength: targetBytes)
        if data.isEmpty { break }
        leftover.append(data)

        let usableFrames = leftover.count / bytesPerFrame
        if usableFrames == 0 { continue }
        let usableBytes = usableFrames * bytesPerFrame

        guard let pcmBuffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(usableFrames)) else {
          break
        }
        pcmBuffer.frameLength = AVAudioFrameCount(usableFrames)
        if let ch0 = pcmBuffer.floatChannelData?[0], let ch1 = pcmBuffer.floatChannelData?[1] {
          leftover.withUnsafeBytes { raw in
            let floats = raw.bindMemory(to: Float.self)
            for i in 0..<usableFrames {
              ch0[i] = floats[i * 2]
              ch1[i] = floats[i * 2 + 1]
            }
          }
        }
        leftover.removeFirst(usableBytes)

        self.lock.lock()
        let stillValid = self.generation == myGen
        if stillValid {
          self.framesScheduled += AVAudioFramePosition(usableFrames)
          self.playerNode?.scheduleBuffer(pcmBuffer, completionHandler: nil)
        }
        self.lock.unlock()
        if !stillValid { break }
      }

      self.lock.lock()
      let stillValid = self.generation == myGen
      let endedUrl = self.activeUrl
      if stillValid {
        self.streamEnded = true
        if let emptyBuf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1) {
          emptyBuf.frameLength = 0
          self.playerNode?.scheduleBuffer(emptyBuf) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            let matches = self.generation == myGen && self.streamEnded
            let queued = self.queuedNext
            if matches && queued == nil {
              self.isPlaying = false
              self.isActive = false
              self.progressTimer?.cancel()
              self.progressTimer = nil
            }
            self.queuedNext = nil
            self.lock.unlock()
            if matches {
              if let queued {
                _ = self.play(
                  url: queued.url,
                  sampleRateHz: queued.sampleRateHz,
                  startSec: 0,
                  durationSec: queued.durationSec,
                  volume: self.volume,
                  eqBands: self.eqBands,
                  eqEnabled: self.eqEnabled
                )
              } else {
                printJSON(PlaybackEndedEvent(event: "playbackEnded", url: endedUrl))
              }
            }
          }
        }
      }
      self.lock.unlock()
    }
    self.readTask = work
    DispatchQueue.global(qos: .userInitiated).async(execute: work)

    lock.unlock()
    return currentState()
  }

  func pause() -> NativePlaybackState {
    lock.lock()
    if isActive && isPlaying {
      playerNode?.pause()
      isPlaying = false
    }
    lock.unlock()
    return currentState()
  }

  func resume() -> NativePlaybackState {
    lock.lock()
    if isActive && !isPlaying {
      if let engine, !engine.isRunning {
        try? engine.start()
      }
      playerNode?.play()
      isPlaying = true
    }
    lock.unlock()
    return currentState()
  }

  func seek(positionSec: Double) -> NativePlaybackState {
    lock.lock()
    let url = activeUrl
    let active = isActive
    let rate = currentSampleRateHz
    let dur = durationSec
    let vol = volume
    let bands = eqBands
    let eqOn = eqEnabled
    lock.unlock()
    if !active || url.isEmpty {
      return currentState()
    }
    return play(
      url: url,
      sampleRateHz: rate,
      startSec: positionSec,
      durationSec: dur,
      volume: vol,
      eqBands: bands,
      eqEnabled: eqOn
    )
  }

  func setEq(bands: [Double], enabled: Bool) -> NativePlaybackState {
    lock.lock()
    self.eqBands = bands
    self.eqEnabled = enabled
    configureEqLocked()
    lock.unlock()
    return currentState()
  }

  func setVolume(_ vol: Double) -> NativePlaybackState {
    lock.lock()
    self.volume = max(0.0, min(1.0, vol))
    configureEqLocked()
    lock.unlock()
    return currentState()
  }

  func queueNext(url: String, sampleRateHz: Double?, durationSec: Double?) -> NativePlaybackState {
    lock.lock()
    self.queuedNext = (url: url, sampleRateHz: sampleRateHz, durationSec: durationSec)
    lock.unlock()
    return currentState()
  }
}

private let playbackEngine = NativePlaybackEngine()

private func handleCommand(_ cmd: Command) -> Response {
  if cmd.cmd == "listDevices" {
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: listOutputDevices(), playback: nil)
  }
  if cmd.cmd == "nowPlaying" {
    DispatchQueue.main.async {
      updateNowPlayingInfo(cmd)
    }
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: nil)
  }
  if cmd.cmd == "setDefaultDevice" {
    guard let targetId = cmd.deviceId, targetId > 0 else {
      return Response(id: cmd.id, ok: false, status: buildStatus(error: "Invalid deviceId"), devices: nil, playback: nil)
    }
    let err = setDefaultOutputDevice(AudioDeviceID(targetId))
    return Response(
      id: cmd.id,
      ok: err == noErr,
      status: buildStatus(error: err == noErr ? nil : "CoreAudio error \(err) switching device"),
      devices: nil,
      playback: nil
    )
  }

  switch cmd.cmd {
  case "playNative":
    guard let url = cmd.url, !url.isEmpty else {
      return Response(id: cmd.id, ok: false, status: buildStatus(error: "Missing url"), devices: nil, playback: playbackEngine.currentState())
    }
    let state = playbackEngine.play(
      url: url,
      sampleRateHz: cmd.hz,
      startSec: cmd.startSec,
      durationSec: cmd.durationSec,
      volume: cmd.volume,
      eqBands: cmd.eqBands,
      eqEnabled: cmd.eqEnabled
    )
    return Response(id: cmd.id, ok: state.error == nil, status: buildStatus(error: state.error), devices: nil, playback: state)

  case "pauseNative":
    let state = playbackEngine.pause()
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "resumeNative":
    let state = playbackEngine.resume()
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "seekNative":
    let state = playbackEngine.seek(positionSec: cmd.positionSec ?? 0)
    return Response(id: cmd.id, ok: state.error == nil, status: buildStatus(error: state.error), devices: nil, playback: state)

  case "stopNative":
    let state = playbackEngine.stop()
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "playbackState":
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: playbackEngine.currentState())

  case "setNativeEq":
    let state = playbackEngine.setEq(bands: cmd.eqBands ?? [], enabled: cmd.eqEnabled ?? false)
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "setNativeVolume":
    let state = playbackEngine.setVolume(cmd.volume ?? 1.0)
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "queueNextNative":
    guard let nextUrl = cmd.nextUrl, !nextUrl.isEmpty else {
      return Response(id: cmd.id, ok: false, status: buildStatus(error: "Missing nextUrl"), devices: nil, playback: playbackEngine.currentState())
    }
    let state = playbackEngine.queueNext(url: nextUrl, sampleRateHz: cmd.nextHz, durationSec: cmd.nextDurationSec)
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: state)

  case "restoreBluetoothStereo":
    let switched = restoreBuiltInMicrophone()
    if switched {
      Thread.sleep(forTimeInterval: 0.25)
    }
    return Response(
      id: cmd.id,
      ok: switched,
      status: buildStatus(error: switched ? nil : "Could not switch macOS microphone to Built-in Mic"),
      devices: nil,
      playback: nil
    )

  default:
    break
  }

  let deviceId = defaultOutputDevice()
  guard deviceId != AudioDeviceID(kAudioObjectUnknown) else {
    return Response(id: cmd.id, ok: false, status: buildStatus(error: "No default output device"), devices: nil, playback: nil)
  }

  switch cmd.cmd {
  case "status":
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: nil)

  case "setRate":
    let transport = getTransportType(deviceId)
    if transport == "bluetooth" || transport == "airplay" {
      return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: nil)
    }
    guard let requested = cmd.hz, requested > 0 else {
      return Response(id: cmd.id, ok: false, status: buildStatus(error: "Invalid sample rate"), devices: nil, playback: nil)
    }
    let supported = getAvailableSampleRates(deviceId)
    let target = pickTargetSampleRate(requestedHz: requested, supported: supported)
    let current = getNominalSampleRate(deviceId)
    if abs(current - target) < 1.0 {
      return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: nil)
    }
    let err = setNominalSampleRate(deviceId, hz: target)
    return Response(
      id: cmd.id,
      ok: err == noErr,
      status: buildStatus(error: err == noErr ? nil : "CoreAudio error \(err) setting \(Int(target)) Hz"),
      devices: nil,
      playback: nil
    )

  case "setHog":
    let enable = cmd.enabled ?? false
    let err = setHogMode(deviceId, enabled: enable, targetPid: cmd.pid)
    return Response(
      id: cmd.id,
      ok: err == noErr,
      status: buildStatus(error: err == noErr ? nil : "CoreAudio error \(err) toggling exclusive mode"),
      devices: nil,
      playback: nil
    )

  case "setVolume":
    guard let vol = cmd.volume else {
      return Response(id: cmd.id, ok: false, status: buildStatus(error: "Missing volume"), devices: nil, playback: nil)
    }
    let err = setVolume(deviceId, volume: vol)
    return Response(
      id: cmd.id,
      ok: err == noErr,
      status: buildStatus(error: err == noErr ? nil : "CoreAudio error \(err) setting volume"),
      devices: nil,
      playback: nil
    )

  case "restore":
    _ = playbackEngine.stop()
    if let hogDev = hoggedDeviceId {
      _ = releaseHogMode(hogDev)
    }
    _ = releaseHogMode(deviceId)
    for (origDev, origRate) in originalSampleRates where origRate > 0 {
      _ = setNominalSampleRate(origDev, hz: origRate)
    }
    originalSampleRates.removeAll()
    return Response(id: cmd.id, ok: true, status: buildStatus(), devices: nil, playback: nil)

  case "restoreBluetoothStereo":
    let switched = restoreBuiltInMicrophone()
    if switched {
      Thread.sleep(forTimeInterval: 0.25)
    }
    return Response(
      id: cmd.id,
      ok: switched,
      status: buildStatus(error: switched ? nil : "Could not switch macOS microphone to Built-in Mic"),
      devices: nil,
      playback: nil
    )

  default:
    return Response(id: cmd.id, ok: false, status: buildStatus(error: "Unknown command: \(cmd.cmd)"), devices: nil, playback: nil)
  }
}

private let encoder: JSONEncoder = {
  let e = JSONEncoder()
  e.outputFormatting = [.withoutEscapingSlashes]
  return e
}()

private func printJSON<T: Encodable>(_ value: T) {
  stdoutLock.lock()
  defer { stdoutLock.unlock() }
  if let data = try? encoder.encode(value), let str = String(data: data, encoding: .utf8) {
    print(str)
    fflush(stdout)
  }
}

if CommandLine.arguments.contains("--status") {
  printJSON(buildStatus())
  exit(0)
}

if CommandLine.arguments.contains("--daemon") {
  registerRemoteCommands()
  DispatchQueue.global(qos: .userInitiated).async {
    let decoder = JSONDecoder()
    while let line = readLine(strippingNewline: true) {
      let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
      if trimmed.isEmpty { continue }
      guard let data = trimmed.data(using: .utf8),
            let cmd = try? decoder.decode(Command.self, from: data) else {
        printJSON(Response(id: nil, ok: false, status: buildStatus(error: "Malformed JSON command"), devices: nil, playback: nil))
        continue
      }
      let resp = handleCommand(cmd)
      printJSON(resp)
    }
    _ = handleCommand(Command(
      id: nil,
      cmd: "restore",
      hz: nil,
      enabled: nil,
      pid: nil,
      volume: nil,
      deviceId: nil,
      title: nil,
      artist: nil,
      album: nil,
      artworkUrl: nil,
      durationSec: nil,
      positionSec: nil,
      playing: nil,
      playbackRate: nil,
      url: nil,
      startSec: nil,
      nextUrl: nil,
      nextHz: nil,
      nextDurationSec: nil,
      eqBands: nil,
      eqEnabled: nil
    ))
    exit(0)
  }
  var defaultOutAddr = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDefaultOutputDevice,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &defaultOutAddr, DispatchQueue.main) { _, _ in
    // Re-emit status so the desktop app sees AirPods/Bluetooth route changes immediately.
    printJSON(DeviceChangeEvent(event: "deviceChanged", status: buildStatus()))
  }
  RunLoop.main.run()
}

printJSON(buildStatus())
