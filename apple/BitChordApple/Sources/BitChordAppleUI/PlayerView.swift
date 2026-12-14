import BitChordCore
import Combine
import SwiftUI
#if os(macOS)
import AppKit
#endif

@MainActor
public final class BitChordPlayerUIState: ObservableObject {
    @Published public var showPipelineInspector = false
    @Published public var showLyricsPanel = true
    @Published public var showSongMenu = false
    @Published public var showLyricSettings = false
    @Published public var showSongInfo = false
    @Published public var isLiked = false
    @Published public var isDisliked = false
    @Published public var isVideoMode = false
    @Published public var romanizeLyrics = false
    @Published public var lyricProvider = "YouTube Music"
    @Published public var lyricFontSize: Double = 22
    @Published public var rightTab = "lyrics"
    @Published public var volume: Double = 0.85
    @Published public var sleepTimerMinutes: Int? = nil
    @Published public var playbackSpeed: Double = 1.0
    @Published public var isShuffled = false
    @Published public var repeatMode = 0
    @Published var lyrics: LyricsResult?
    @Published var isLoadingLyrics = false
    @Published var loadedLyricsTrackId: String?

    public init() {}
}

public struct BitChordPlayerView: View {
    @Bindable private var engine: BitChordAudioEngine
    @ObservedObject private var uiState: BitChordPlayerUIState
    private let onCollapse: (() -> Void)?
    private let onOpenSettings: (() -> Void)?

    public init(
        engine: BitChordAudioEngine,
        uiState: BitChordPlayerUIState = BitChordPlayerUIState(),
        onCollapse: (() -> Void)? = nil,
        onOpenSettings: (() -> Void)? = nil
    ) {
        self.engine = engine
        self.uiState = uiState
        self.onCollapse = onCollapse
        self.onOpenSettings = onOpenSettings
    }

    public var body: some View {
        #if os(watchOS)
        WatchPlayerView(engine: engine)
        #else
        ZStack {
            ambientBackdrop
                .ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                    .padding(.horizontal, 24)
                    .padding(.top, 16)

                HStack(spacing: 32) {
                    mainPlayerColumn
                        .frame(maxWidth: uiState.showLyricsPanel ? 460 : .infinity, maxHeight: .infinity)

                    if uiState.showLyricsPanel {
                        rightPanelColumn
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .padding(.horizontal, 28)
                .padding(.top, 8)
                .padding(.bottom, 12)

                bottomFloatingControls
                    .padding(.horizontal, 28)
                    .padding(.bottom, 18)
            }
        }
        .sheet(isPresented: $uiState.showPipelineInspector) {
            AudioPipelineSheet(engine: engine)
        }
        .sheet(isPresented: $uiState.showLyricSettings) {
            lyricSettingsSheet
        }
        .sheet(isPresented: $uiState.showSongInfo) {
            songInfoSheet
        }
        .task(id: engine.currentTrack?.id) {
            await loadLyricsForCurrentTrack()
        }
        #endif
    }

    #if !os(watchOS)
    @ViewBuilder
    private var ambientBackdrop: some View {
        ZStack {
            Color(red: 0.06, green: 0.06, blue: 0.075)
            if let artURL = engine.currentTrack?.artworkURL {
                AsyncImage(url: artURL) { phase in
                    if case .success(let img) = phase {
                        img
                            .resizable()
                            .scaledToFill()
                            .blur(radius: 75)
                            .opacity(0.42)
                    }
                }
            }
            LinearGradient(
                colors: [Color.black.opacity(0.35), Color.black.opacity(0.68)],
                startPoint: .top,
                endPoint: .bottom
            )
        }
    }

    private var topBar: some View {
        HStack {
            HStack(spacing: 8) {
                if let onCollapse {
                    Button(action: onCollapse) {
                        Image(systemName: "chevron.down")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white.opacity(0.88))
                            .frame(width: 34, height: 34)
                            .background(.ultraThinMaterial, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("Minimize Now Playing")
                }

                Button {
                    uiState.showPipelineInspector = true
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "sparkles")
                            .font(.system(size: 12, weight: .semibold))
                        Text(engine.diagnostics.bitExact ? "Bit-Exact" : "CoreAudio")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(.white.opacity(0.9))
                    .padding(.horizontal, 12)
                    .frame(height: 34)
                    .background(.ultraThinMaterial, in: Capsule())
                }
                .buttonStyle(.plain)
            }

            Spacer()

            HStack(spacing: 8) {
                Image(systemName: uiState.volume == 0 ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.8))
                Slider(value: $uiState.volume, in: 0...1)
                    .frame(width: 96)
                    .tint(.white)
            }
            .padding(.horizontal, 12)
            .frame(height: 34)
            .background(.ultraThinMaterial, in: Capsule())
        }
    }

    private var mainPlayerColumn: some View {
        VStack(spacing: 18) {
            Spacer(minLength: 4)

            artworkView
                .frame(width: 310, height: 310)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .shadow(color: .black.opacity(0.45), radius: 26, y: 12)

            if let track = engine.currentTrack {
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(track.title)
                            .font(.system(size: 20, weight: .bold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(track.artist + (track.album.isEmpty ? "" : " · \(track.album)"))
                            .font(.system(size: 14))
                            .foregroundStyle(.white.opacity(0.7))
                            .lineLimit(1)
                    }
                    Spacer()

                    HStack(spacing: 8) {
                        Button {
                            uiState.isVideoMode.toggle()
                        } label: {
                            Image(systemName: uiState.isVideoMode ? "video.fill" : "video")
                                .font(.system(size: 14))
                                .foregroundStyle(uiState.isVideoMode ? Color(red: 0.98, green: 0.14, blue: 0.24) : .white.opacity(0.8))
                                .frame(width: 32, height: 32)
                                .background(Color.white.opacity(0.1), in: Circle())
                        }
                        .buttonStyle(.plain)

                        Button {
                            uiState.isLiked.toggle()
                            if uiState.isLiked { uiState.isDisliked = false }
                        } label: {
                            Image(systemName: uiState.isLiked ? "star.fill" : "star")
                                .font(.system(size: 14))
                                .foregroundStyle(uiState.isLiked ? .yellow : .white.opacity(0.8))
                                .frame(width: 32, height: 32)
                                .background(Color.white.opacity(0.1), in: Circle())
                        }
                        .buttonStyle(.plain)

                        Button {
                            uiState.showSongMenu.toggle()
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.white.opacity(0.85))
                                .frame(width: 32, height: 32)
                                .background(Color.white.opacity(0.1), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .popover(isPresented: $uiState.showSongMenu, arrowEdge: .bottom) {
                            songMenuPopover(track: track)
                        }
                    }
                }
                .frame(maxWidth: 360)

                VStack(spacing: 6) {
                    if track.durationSec > 0 || engine.durationSec > 0 {
                        let total = max(engine.durationSec, track.durationSec)
                        Slider(
                            value: Binding(
                                get: { min(engine.positionSec, total) },
                                set: { engine.seek(to: $0) }
                            ),
                            in: 0...max(1, total)
                        )
                        .tint(.white)

                        HStack {
                            Text(formatTime(engine.positionSec))
                            Spacer()
                            Text(engine.diagnostics.bitExact ? "Bit-Exact · \(track.formatName)" : "High quality")
                                .font(.system(size: 10, weight: .semibold))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 2)
                                .background(Color.white.opacity(0.12), in: Capsule())
                            Spacer()
                            Text("-" + formatTime(max(0, total - engine.positionSec)))
                        }
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.white.opacity(0.65))
                    } else {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(.red)
                                .frame(width: 8, height: 8)
                            Text("LIVE STREAM · \(formatTime(engine.positionSec))")
                                .font(.caption.monospacedDigit().weight(.semibold))
                                .foregroundStyle(.white.opacity(0.75))
                        }
                    }
                }
                .frame(maxWidth: 360)
            } else {
                VStack(spacing: 6) {
                    Text("Nothing Playing")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.white)
                    Text("Pick a Live Radio station, search catalog, or open local lossless files.")
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.65))
                        .multilineTextAlignment(.center)
                }
                .padding(.horizontal, 24)
            }

            HStack(spacing: 26) {
                Button {
                    uiState.isShuffled.toggle()
                } label: {
                    Image(systemName: "shuffle")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(uiState.isShuffled ? Color(red: 0.98, green: 0.14, blue: 0.24) : .white.opacity(0.7))
                }
                .buttonStyle(.plain)

                Button {
                    engine.playPrevious()
                } label: {
                    Image(systemName: "backward.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                .disabled(engine.queue.isEmpty)

                Button {
                    engine.togglePlayPause()
                } label: {
                    Image(systemName: engine.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                        .font(.system(size: 54))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                .disabled(engine.currentTrack == nil)

                Button {
                    engine.playNext()
                } label: {
                    Image(systemName: "forward.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                .disabled(engine.queue.isEmpty)

                Button {
                    uiState.repeatMode = (uiState.repeatMode + 1) % 3
                } label: {
                    Image(systemName: uiState.repeatMode == 2 ? "repeat.1" : "repeat")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(uiState.repeatMode > 0 ? Color(red: 0.98, green: 0.14, blue: 0.24) : .white.opacity(0.7))
                }
                .buttonStyle(.plain)
            }

            Spacer(minLength: 4)
        }
    }

    private func songMenuPopover(track: BitChordTrack) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    menuPill(icon: uiState.isLiked ? "hand.thumbsup.fill" : "hand.thumbsup", title: "Liked") {
                        uiState.isLiked.toggle()
                    }
                    menuPill(icon: uiState.isDisliked ? "hand.thumbsdown.fill" : "hand.thumbsdown", title: "Dislike") {
                        uiState.isDisliked.toggle()
                    }
                    menuPill(icon: "square.and.arrow.up", title: "Share") {
                        #if os(macOS)
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString("\(track.title) - \(track.artist)", forType: .string)
                        #endif
                        uiState.showSongMenu = false
                    }
                }
                .padding(.bottom, 4)

                Divider().opacity(0.25)
                menuRow(icon: "sparkles", title: "Upgrade Quality") { uiState.showPipelineInspector = true; uiState.showSongMenu = false }
                menuRow(icon: "video", title: uiState.isVideoMode ? "Switch to Audio" : "Convert to Video") { uiState.isVideoMode.toggle(); uiState.showSongMenu = false }
                Divider().opacity(0.25)
                menuRow(icon: "text.badge.plus", title: "Add to queue") { engine.enqueue(track); uiState.showSongMenu = false }
                menuRow(icon: "dot.radiowaves.left.and.right", title: "Start radio") { uiState.showSongMenu = false }
                menuRow(icon: "arrow.down.to.line", title: "Download") { uiState.showSongMenu = false }
                Divider().opacity(0.25)
                menuRow(icon: "info.circle", title: "Song Info") { uiState.showSongInfo = true; uiState.showSongMenu = false }
                menuRow(icon: "moon.zzz", title: uiState.sleepTimerMinutes == nil ? "Sleep timer" : "Sleep timer (\(uiState.sleepTimerMinutes ?? 0)m)") {
                    uiState.sleepTimerMinutes = uiState.sleepTimerMinutes == nil ? 30 : nil
                    uiState.showSongMenu = false
                }
                menuRow(icon: "speedometer", title: "Playback speed (\(String(format: "%.2gx", uiState.playbackSpeed)))") {
                    uiState.playbackSpeed = uiState.playbackSpeed == 1.0 ? 1.25 : 1.0
                    uiState.showSongMenu = false
                }
                menuRow(icon: "doc.on.doc", title: "Copy log") {
                    #if os(macOS)
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString("BitChord Track: \(track.title) | \(track.artist) | \(track.formatName) \(track.bitDepth)-bit/\(Int(track.sampleRateHz))Hz", forType: .string)
                    #endif
                    uiState.showSongMenu = false
                }
            }
            .padding(10)
        }
        .frame(width: 240, height: 340)
    }

    private func menuPill(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: 13))
                Text(title)
                    .font(.system(size: 10, weight: .medium))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 7)
            .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private func menuRow(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 13))
                    .frame(width: 18)
                    .foregroundStyle(.secondary)
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                Spacer()
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var artworkView: some View {
        if let artURL = engine.currentTrack?.artworkURL {
            AsyncImage(url: artURL) { phase in
                switch phase {
                case .success(let image):
                    image.resizable().scaledToFill()
                default:
                    placeholderArtwork
                }
            }
        } else {
            placeholderArtwork
        }
    }

    private var placeholderArtwork: some View {
        ZStack {
            LinearGradient(
                colors: [Color.red.opacity(0.75), Color.black.opacity(0.9)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            Image(systemName: engine.currentTrack?.formatName == "STREAM" ? "dot.radiowaves.left.and.right" : "waveform")
                .font(.system(size: 64, weight: .semibold))
                .foregroundStyle(.white.opacity(0.85))
        }
    }

    private var rightPanelColumn: some View {
        VStack(alignment: .leading, spacing: 0) {
            if uiState.rightTab == "queue" {
                QueueView(engine: engine)
            } else if uiState.rightTab == "friends" {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "person.2.fill")
                        .font(.title)
                        .foregroundStyle(.white.opacity(0.5))
                    Text("Friends Listening")
                        .font(.headline)
                    Text("Open Friends from the sidebar or Listen Together in Settings to sync playback.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Spacer()
                }
                .frame(maxWidth: .infinity)
                .padding(24)
            } else {
                HStack {
                    Menu {
                        ForEach([
                            "Best available",
                            "lrc.red",
                            "YouTube Music",
                            "LyricsPlus",
                            "BiniLyrics",
                            "LRCLIB",
                            "BetterLyrics",
                            "YouTube captions",
                            "JioSaavn",
                            "BetterLyrics Portato",
                            "Unison",
                            "KuGou",
                            "Genius"
                        ], id: \.self) { provider in
                            Button {
                                uiState.lyricProvider = provider
                            } label: {
                                HStack {
                                    Text(provider)
                                    if uiState.lyricProvider == provider {
                                        Image(systemName: "checkmark")
                                    }
                                }
                            }
                        }
                        Divider()
                        Button("Lyric Settings...") {
                            uiState.showLyricSettings = true
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text("\(uiState.lyricProvider) · Word-est.")
                                .font(.system(size: 12, weight: .semibold))
                            Image(systemName: "chevron.down")
                                .font(.system(size: 10))
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.white.opacity(0.12), in: Capsule())
                        .foregroundStyle(.white.opacity(0.9))
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()

                    Spacer()

                    if let source = uiState.lyrics?.source {
                        Text(source)
                            .font(.caption2)
                            .foregroundStyle(.white.opacity(0.5))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)

                if uiState.isLoadingLyrics {
                    VStack {
                        Spacer()
                        ProgressView("Fetching lyrics…")
                        Spacer()
                    }
                    .frame(maxWidth: .infinity)
                } else if let lyrics = uiState.lyrics, !lyrics.lines.isEmpty {
                    let activeIdx = activeLyricIndex(lines: lyrics.lines, position: engine.positionSec)
                    ScrollViewReader { proxy in
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 14) {
                                ForEach(lyrics.lines) { line in
                                    let isActive = line.id == activeIdx
                                    Button {
                                        if let t = line.timeSec {
                                            engine.seek(to: t)
                                        }
                                    } label: {
                                        Text(line.text)
                                            .font(.system(size: isActive ? uiState.lyricFontSize + 3 : uiState.lyricFontSize, weight: isActive ? .bold : .semibold))
                                            .foregroundStyle(isActive ? .white : .white.opacity(0.45))
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .padding(.vertical, 2)
                                    }
                                    .buttonStyle(.plain)
                                    .id(line.id)
                                }
                            }
                            .padding(20)
                        }
                        .onChange(of: activeIdx) { _, newIdx in
                            if let newIdx {
                                withAnimation(.easeInOut(duration: 0.25)) {
                                    proxy.scrollTo(newIdx, anchor: .center)
                                }
                            }
                        }
                    }
                } else {
                    VStack(spacing: 8) {
                        Spacer()
                        Image(systemName: "quote.bubble")
                            .font(.title)
                            .foregroundStyle(.white.opacity(0.45))
                        Text("No Lyrics Found")
                            .font(.headline)
                            .foregroundStyle(.white)
                        Text(engine.currentTrack == nil ? "Play a track to load synced lyrics." : "No synced or plain lyrics matched this track.")
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.6))
                        Spacer()
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .background(Color.black.opacity(0.22), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.white.opacity(0.08), lineWidth: 1))
    }

    private var bottomFloatingControls: some View {
        HStack {
            HStack(spacing: 6) {
                bottomPillButton(icon: "character.book.closed", title: uiState.romanizeLyrics ? "Romanized" : "Romanize", active: uiState.romanizeLyrics) {
                    uiState.romanizeLyrics.toggle()
                }
                bottomPillButton(icon: "speaker.slash", title: "Mute", active: uiState.volume == 0) {
                    uiState.volume = uiState.volume == 0 ? 0.85 : 0
                }
                bottomPillButton(icon: "moon.zzz", title: uiState.sleepTimerMinutes == nil ? "Sleep Timer" : "\(uiState.sleepTimerMinutes ?? 0)m", active: uiState.sleepTimerMinutes != nil) {
                    uiState.sleepTimerMinutes = uiState.sleepTimerMinutes == nil ? 30 : nil
                }
                bottomPillButton(icon: "waveform.path.ecg", title: "Audio Pipeline", active: false) {
                    uiState.showPipelineInspector = true
                }
            }
            .padding(5)
            .background(.ultraThinMaterial, in: Capsule())

            Spacer()

            HStack(spacing: 4) {
                bottomTabPill(icon: "quote.bubble", title: "Lyrics", id: "lyrics")
                bottomTabPill(icon: "list.bullet", title: "Queue", id: "queue")
                bottomTabPill(icon: "person.2", title: "Friends", id: "friends")
            }
            .padding(5)
            .background(.ultraThinMaterial, in: Capsule())
        }
    }

    private func bottomPillButton(icon: String, title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 11))
                Text(title)
                    .font(.system(size: 11, weight: .medium))
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(active ? Color.white.opacity(0.18) : Color.clear, in: Capsule())
            .foregroundStyle(active ? .white : .white.opacity(0.8))
        }
        .buttonStyle(.plain)
    }

    private func bottomTabPill(icon: String, title: String, id: String) -> some View {
        let active = uiState.showLyricsPanel && uiState.rightTab == id
        return Button {
            if active {
                uiState.showLyricsPanel = false
            } else {
                uiState.rightTab = id
                uiState.showLyricsPanel = true
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 11))
                Text(title)
                    .font(.system(size: 11, weight: .semibold))
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            .background(active ? Color.white.opacity(0.2) : Color.clear, in: Capsule())
            .foregroundStyle(active ? .white : .white.opacity(0.75))
        }
        .buttonStyle(.plain)
    }

    private var lyricSettingsSheet: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Lyric Settings")
                .font(.title2.weight(.bold))
            Toggle("Romanize non-Latin lyrics", isOn: $uiState.romanizeLyrics)
                .toggleStyle(.switch)
            VStack(alignment: .leading, spacing: 6) {
                Text("Lyric Font Size: \(Int(uiState.lyricFontSize)) pt")
                    .font(.subheadline)
                Slider(value: $uiState.lyricFontSize, in: 16...34, step: 1)
            }
            HStack {
                Spacer()
                Button("Done") { uiState.showLyricSettings = false }
                    .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .frame(width: 360)
    }

    private var songInfoSheet: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Song Info")
                .font(.title2.weight(.bold))
            if let t = engine.currentTrack {
                LabeledContent("Title", value: t.title)
                LabeledContent("Artist", value: t.artist)
                LabeledContent("Album", value: t.album.isEmpty ? "—" : t.album)
                LabeledContent("Format", value: "\(t.formatName) · \(t.bitDepth)-bit / \(String(format: "%.1f", t.sampleRateHz / 1000)) kHz")
                LabeledContent("Source", value: t.sourceName)
            }
            HStack {
                Spacer()
                Button("Close") { uiState.showSongInfo = false }
                    .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .frame(width: 380)
    }

    private func formatTime(_ seconds: Double) -> String {
        guard seconds.isFinite && seconds >= 0 else { return "0:00" }
        let total = Int(seconds.rounded(.down))
        return String(format: "%d:%02d", total / 60, total % 60)
    }

    private func activeLyricIndex(lines: [LyricLine], position: Double) -> Int? {
        var matched: Int?
        for line in lines {
            guard let t = line.timeSec else { continue }
            if t <= position + 0.25 {
                matched = line.id
            } else {
                break
            }
        }
        return matched
    }

    private func loadLyricsForCurrentTrack() async {
        guard let track = engine.currentTrack else {
            uiState.lyrics = nil
            uiState.loadedLyricsTrackId = nil
            return
        }
        if track.formatName == "STREAM" {
            uiState.lyrics = nil
            uiState.loadedLyricsTrackId = track.id
            return
        }
        if uiState.loadedLyricsTrackId == track.id { return }
        uiState.loadedLyricsTrackId = track.id
        uiState.isLoadingLyrics = true
        uiState.lyrics = await BitChordLyricsService.fetchLyrics(
            title: track.title,
            artist: track.artist,
            album: track.album,
            durationSec: track.durationSec
        )
        uiState.isLoadingLyrics = false
    }
    #endif
}

public struct AudioPipelineInspectorView: View {
    public let diagnostics: AudioPipelineDiagnostics

    public init(diagnostics: AudioPipelineDiagnostics) {
        self.diagnostics = diagnostics
    }

    public var body: some View {
        List {
            Section("Decoder & Core") {
                LabeledContent("Engine", value: diagnostics.decoderName)
                LabeledContent("Source Rate", value: "\(String(format: "%.1f", diagnostics.sourceSampleRateHz / 1000)) kHz")
                LabeledContent("Output Rate", value: "\(String(format: "%.1f", diagnostics.outputSampleRateHz / 1000)) kHz")
                LabeledContent("Bit-Exact", value: diagnostics.bitExact ? "Yes (Zero SRC)" : "Resampled")
            }
            Section("DSP & Output") {
                LabeledContent("Device", value: diagnostics.deviceName)
                LabeledContent("EQ Profile", value: diagnostics.eqPresetName)
                LabeledContent("Preamp Headroom", value: String(format: "%.2f", diagnostics.preampLinear))
                LabeledContent("Exclusive Mode", value: diagnostics.exclusiveMode ? "Active" : "Shared")
            }
        }
        #if os(macOS)
        .frame(minWidth: 380, minHeight: 320)
        #endif
    }
}

public struct WatchPlayerView: View {
    @Bindable private var engine: BitChordAudioEngine

    public init(engine: BitChordAudioEngine) {
        self.engine = engine
    }

    public var body: some View {
        VStack(spacing: 10) {
            Text(engine.currentTrack?.title ?? "BitChord")
                .font(.headline)
                .lineLimit(1)
            Text(engine.currentTrack?.artist ?? "Ready")
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Button {
                engine.togglePlayPause()
            } label: {
                Image(systemName: engine.isPlaying ? "pause.fill" : "play.fill")
                    .font(.title2)
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}
