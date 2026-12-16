import BitChordCore
import Combine
import SwiftUI
import UniformTypeIdentifiers

#if !os(watchOS)
public enum BitChordMacSection: Hashable, Identifiable {
    case home
    case search
    case newAndRadio
    case stats
    case localMusic
    case recentlyPlayed
    case artists
    case albums
    case songs
    case madeForYou
    case allPlaylists
    case playlist(id: String, title: String)
    case player
    case queue
    case spotify
    case addons
    case pipeline
    case accounts
    case listenTogether
    case downloadsSettings
    case playbackSettings
    case contentSettings
    case appearanceSettings
    case desktopSettings
    case settings

    public var id: String {
        switch self {
        case .home: return "home"
        case .search: return "search"
        case .newAndRadio: return "new"
        case .stats: return "stats"
        case .localMusic: return "local"
        case .recentlyPlayed: return "recentlyPlayed"
        case .artists: return "artists"
        case .albums: return "albums"
        case .songs: return "songs"
        case .madeForYou: return "madeForYou"
        case .allPlaylists: return "allPlaylists"
        case .playlist(let id, _): return "playlist:\(id)"
        case .player: return "player"
        case .queue: return "queue"
        case .spotify: return "spotify"
        case .addons: return "addons"
        case .pipeline: return "pipeline"
        case .accounts: return "accounts"
        case .listenTogether: return "listenTogether"
        case .downloadsSettings: return "downloadsSettings"
        case .playbackSettings: return "playbackSettings"
        case .contentSettings: return "contentSettings"
        case .appearanceSettings: return "appearanceSettings"
        case .desktopSettings: return "desktopSettings"
        case .settings: return "settings"
        }
    }

    public var title: String {
        switch self {
        case .home: return "Home"
        case .search: return "Search"
        case .newAndRadio: return "New"
        case .stats: return "Stats"
        case .localMusic: return "Local Music"
        case .recentlyPlayed: return "Recently Played"
        case .artists: return "Artists"
        case .albums: return "Albums"
        case .songs: return "Songs"
        case .madeForYou: return "Made for You"
        case .allPlaylists: return "All Playlists"
        case .playlist(_, let title): return title
        case .player: return "Now Playing"
        case .queue: return "Up Next"
        case .spotify: return "Spotify"
        case .addons: return "Addons"
        case .pipeline: return "Audio Pipeline"
        case .accounts: return "Account & Integrations"
        case .listenTogether: return "Listen Together"
        case .downloadsSettings: return "Downloads"
        case .playbackSettings: return "Playback"
        case .contentSettings: return "Content Preference"
        case .appearanceSettings: return "Appearance"
        case .desktopSettings: return "Desktop"
        case .settings: return "Settings"
        }
    }

    public var systemImage: String {
        switch self {
        case .home: return "house.fill"
        case .search: return "magnifyingglass"
        case .newAndRadio: return "square.grid.2x2"
        case .stats: return "chart.bar.fill"
        case .localMusic: return "opticaldisc"
        case .recentlyPlayed: return "clock"
        case .artists: return "music.mic"
        case .albums: return "square.stack"
        case .songs: return "music.note"
        case .madeForYou: return "person.crop.square"
        case .allPlaylists: return "square.grid.2x2"
        case .playlist: return "music.note.list"
        case .player: return "play.circle.fill"
        case .queue: return "list.bullet"
        case .spotify: return "music.note.list"
        case .addons: return "puzzlepiece.extension"
        case .pipeline: return "waveform.path.ecg"
        case .accounts: return "person.crop.circle"
        case .listenTogether: return "person.2"
        case .downloadsSettings: return "arrow.down.to.line"
        case .playbackSettings: return "play.circle"
        case .contentSettings: return "video"
        case .appearanceSettings: return "paintpalette"
        case .desktopSettings: return "desktopcomputer"
        case .settings: return "gearshape.fill"
        }
    }
}

@MainActor
private final class BitChordMacRootModel: ObservableObject {
    @Published var selectedSection: BitChordMacSection = .home
    @Published var activeSidePanel: String? = nil
    @Published var showPipelineSheet = false
    @Published var showAccountPopover = false
    @Published var searchPresetQuery = ""
    let library = BitChordLibraryStore()
    let stats = BitChordStatsStore()
    let addons = BitChordAddonStore()
    let accounts = BitChordAccountStore()
    let prefs = BitChordPreferencesStore()

    func toggleSidePanel(_ panel: String) {
        if activeSidePanel == panel {
            activeSidePanel = nil
        } else {
            activeSidePanel = panel
        }
    }
}

public struct BitChordMacRootView: View {
    @Bindable private var engine: BitChordAudioEngine
    @Binding private var showQuickJump: Bool
    @StateObject private var model = BitChordMacRootModel()
    @State private var showLocalFileImporter = false

    private let keyRed = Color(red: 0.98, green: 0.14, blue: 0.24)
    private let pageBG = Color(red: 0.078, green: 0.078, blue: 0.086)
    private let sidebarBG = Color(red: 0.105, green: 0.105, blue: 0.118)

    public init(
        engine: BitChordAudioEngine,
        showQuickJump: Binding<Bool>
    ) {
        self.engine = engine
        self._showQuickJump = showQuickJump
    }

    public var body: some View {
        HStack(spacing: 0) {
            if model.selectedSection != .player {
                floatingSidebar
                    .frame(width: 236)
                    .padding(.vertical, 10)
                    .padding(.leading, 10)
            }

            ZStack(alignment: .bottom) {
                detailContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                if model.selectedSection != .player {
                    MiniPlayerView(
                        engine: engine,
                        activeSidePanel: model.activeSidePanel,
                        onOpenPlayer: { model.selectedSection = .player },
                        onToggleLyrics: { model.toggleSidePanel("lyrics") },
                        onToggleQueue: { model.toggleSidePanel("queue") },
                        onToggleFriends: { model.toggleSidePanel("friends") },
                        onOpenPipeline: { model.showPipelineSheet = true }
                    )
                    .padding(.horizontal, 20)
                    .padding(.bottom, 14)
                }
            }

            if model.selectedSection != .player, let panel = model.activeSidePanel {
                RightSidePanelView(
                    panel: panel,
                    engine: engine,
                    accounts: model.accounts,
                    onClose: { model.activeSidePanel = nil }
                )
                .frame(width: 320)
                .padding(.vertical, 10)
                .padding(.trailing, 10)
            }
        }
        .background(pageBG.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .tint(keyRed)
        .sheet(isPresented: $model.showPipelineSheet) {
            AudioPipelineSheet(engine: engine)
        }
        .sheet(isPresented: $showQuickJump) {
            QuickJumpOverlay(engine: engine, isPresented: $showQuickJump)
        }
        .fileImporter(
            isPresented: $showLocalFileImporter,
            allowedContentTypes: [.audio],
            allowsMultipleSelection: true
        ) { result in
            if case .success(let urls) = result, !urls.isEmpty {
                importAndPlayLocalFiles(urls: urls)
            }
        }
        .onAppear {
            let rootModel = model
            engine.onTrackStarted = { [weak rootModel] track in
                rootModel?.stats.recordPlay(track: track)
            }
            #if os(macOS)
            if model.accounts.ytConnected && model.accounts.ytPlaylists.isEmpty {
                NativeWebAuthController.shared.syncYouTubeInBackground(accounts: model.accounts)
            }
            #endif
        }
    }

    private var floatingSidebar: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                model.selectedSection = .home
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "waveform")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(.white)
                    Text("BitChord")
                        .font(.system(size: 19, weight: .bold))
                        .tracking(-0.3)
                        .foregroundStyle(.white)
                }
                .padding(.horizontal, 16)
                .padding(.top, 18)
                .padding(.bottom, 12)
            }
            .buttonStyle(.plain)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 2) {
                    sidebarRow(.search)
                    sidebarRow(.home)
                    sidebarRow(.newAndRadio)
                    sidebarRow(.stats)
                    sidebarRow(.localMusic)
                    friendsSidebarButton

                    sidebarHeader("Library")
                    sidebarRow(.recentlyPlayed)
                    sidebarRow(.artists)
                    sidebarRow(.albums)
                    sidebarRow(.songs)
                    sidebarRow(.madeForYou)

                    sidebarHeader("Playlists")
                    sidebarRow(.allPlaylists)
                    ForEach(model.accounts.ytPlaylists.prefix(12)) { pl in
                        sidebarRow(.playlist(id: pl.browseId, title: pl.title))
                    }
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 12)
            }

            Divider().opacity(0.22)

            accountBottomBar
                .padding(12)
        }
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(sidebarBG.opacity(0.96))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(Color.white.opacity(0.08), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.32), radius: 14, y: 6)
    }

    private var friendsSidebarButton: some View {
        let isActive = model.activeSidePanel == "friends"
        return Button {
            model.toggleSidePanel("friends")
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "person.2")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(isActive ? keyRed : .white.opacity(0.82))
                    .frame(width: 22)
                Text("Friends")
                    .font(.system(size: 13, weight: isActive ? .semibold : .regular))
                    .foregroundStyle(.white.opacity(isActive ? 1.0 : 0.85))
                Spacer()
            }
            .padding(.horizontal, 10)
            .frame(height: 34)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(isActive ? Color.white.opacity(0.11) : Color.clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var accountBottomBar: some View {
        HStack(spacing: 8) {
            if model.accounts.ytConnected, let active = model.accounts.ytActiveChannel {
                Button {
                    model.showAccountPopover.toggle()
                } label: {
                    HStack(spacing: 8) {
                        accountAvatar(url: active.avatarURL, name: active.name, size: 24)
                        Text(active.name)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.system(size: 10))
                            .foregroundStyle(.white.opacity(0.55))
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .popover(isPresented: $model.showAccountPopover, arrowEdge: .top) {
                    accountPopoverContent
                }
            } else {
                Button {
                    #if os(macOS)
                    NativeWebAuthController.shared.openYouTubeSignIn(accounts: model.accounts, addSession: false)
                    #endif
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(keyRed)
                        Text(model.accounts.ytIsBusy ? "Connecting…" : "Continue with Google")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 34)
                    .background(Color.white.opacity(0.08), in: Capsule(style: .continuous))
                    .overlay(Capsule(style: .continuous).stroke(Color.white.opacity(0.12), lineWidth: 1))
                }
                .buttonStyle(.plain)
            }

            Button {
                model.selectedSection = model.selectedSection == .settings ? .home : .settings
            } label: {
                Image(systemName: "gearshape.fill")
                    .font(.system(size: 14))
                    .foregroundStyle(model.selectedSection == .settings ? keyRed : .white.opacity(0.65))
                    .frame(width: 30, height: 30)
                    .background(
                        model.selectedSection == .settings ? Color.white.opacity(0.11) : Color.clear,
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                    )
            }
            .buttonStyle(.plain)
            .help("Settings")
        }
    }

    private var accountPopoverContent: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(model.accounts.ytAccounts) { acct in
                VStack(alignment: .leading, spacing: 4) {
                    if let email = acct.email, !email.isEmpty {
                        Text(email)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 8)
                            .padding(.top, 4)
                    }
                    HStack(spacing: 8) {
                        accountAvatar(url: acct.avatarURL, name: acct.name, size: 24)
                        Text(acct.name)
                            .font(.system(size: 13, weight: .medium))
                        Spacer()
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)

                    Divider().opacity(0.3)

                    ForEach(acct.channels) { ch in
                        let isSelected = ch.id == model.accounts.ytActiveChannel?.id
                        Button {
                            model.accounts.selectYouTubeChannel(ch.id)
                            model.showAccountPopover = false
                            #if os(macOS)
                            NativeWebAuthController.shared.syncYouTubeInBackground(accounts: model.accounts)
                            #endif
                        } label: {
                            HStack(spacing: 8) {
                                accountAvatar(url: ch.avatarURL, name: ch.name, size: 22)
                                Text(ch.name)
                                    .font(.system(size: 13))
                                    .foregroundStyle(.primary)
                                Spacer()
                                if isSelected {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 12, weight: .bold))
                                        .foregroundStyle(keyRed)
                                }
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Divider().opacity(0.3)

            Button {
                model.showAccountPopover = false
                #if os(macOS)
                NativeWebAuthController.shared.openYouTubeSignIn(accounts: model.accounts, addSession: true)
                #endif
            } label: {
                HStack {
                    Text("Add Account")
                        .font(.system(size: 13))
                    Spacer()
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Button {
                model.showAccountPopover = false
                model.accounts.disconnectYouTube()
            } label: {
                HStack {
                    Text("Disconnect from BitChord")
                        .font(.system(size: 13))
                        .foregroundStyle(keyRed)
                    Spacer()
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(8)
        .frame(width: 230)
    }

    private func accountAvatar(url: URL?, name: String, size: CGFloat) -> some View {
        Group {
            if let url {
                AsyncImage(url: url) { phase in
                    if case .success(let img) = phase {
                        img.resizable().scaledToFill()
                    } else {
                        avatarFallback(name: name, size: size)
                    }
                }
                .frame(width: size, height: size)
                .clipShape(Circle())
            } else {
                avatarFallback(name: name, size: size)
            }
        }
    }

    private func avatarFallback(name: String, size: CGFloat) -> some View {
        Circle()
            .fill(Color(red: 0.48, green: 0.28, blue: 0.72))
            .frame(width: size, height: size)
            .overlay(
                Text(String(name.prefix(1)).uppercased())
                    .font(.system(size: size * 0.48, weight: .bold))
                    .foregroundStyle(.white)
            )
    }

    private func sidebarHeader(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(.white.opacity(0.45))
            .padding(.horizontal, 10)
            .padding(.top, 14)
            .padding(.bottom, 4)
    }

    private func sidebarRow(_ section: BitChordMacSection) -> some View {
        let isSelected = model.selectedSection == section
        return Button {
            model.selectedSection = section
        } label: {
            HStack(spacing: 10) {
                Image(systemName: section.systemImage)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(isSelected ? keyRed : .white.opacity(0.82))
                    .frame(width: 22)
                Text(section.title)
                    .font(.system(size: 13, weight: isSelected ? .semibold : .regular))
                    .foregroundStyle(.white.opacity(isSelected ? 1.0 : 0.85))
                    .lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 10)
            .frame(height: 34)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(isSelected ? Color.white.opacity(0.11) : Color.clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var detailContent: some View {
        switch model.selectedSection {
        case .home:
            HomeView(
                engine: engine,
                library: model.library,
                stats: model.stats,
                accounts: model.accounts,
                onNavigate: { model.selectedSection = $0 },
                onOpenLocalFiles: { openLocalAudioFiles() }
            )
        case .search:
            SearchView(
                engine: engine,
                library: model.library,
                initialQuery: model.searchPresetQuery,
                onPlayNow: { model.selectedSection = .player }
            )
        case .newAndRadio:
            RadioDiscoverView(
                engine: engine,
                accounts: model.accounts,
                onSearchQuery: { q in
                    model.searchPresetQuery = q
                    model.selectedSection = .search
                },
                onPlayNow: { model.selectedSection = .player }
            )
        case .stats:
            StatsView(stats: model.stats)
        case .localMusic:
            LocalMusicView(
                engine: engine,
                library: model.library,
                onOpenFiles: { openLocalAudioFiles() },
                onPlayNow: { model.selectedSection = .player }
            )
        case .recentlyPlayed:
            LibrarySectionView(
                kind: .recentlyPlayed,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .artists:
            LibrarySectionView(
                kind: .artists,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .albums:
            LibrarySectionView(
                kind: .albums,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .songs:
            LibrarySectionView(
                kind: .songs,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .madeForYou:
            LibrarySectionView(
                kind: .madeForYou,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .allPlaylists:
            LibrarySectionView(
                kind: .allPlaylists,
                engine: engine,
                accounts: model.accounts,
                stats: model.stats,
                onSelectPlaylist: { id, title in model.selectedSection = .playlist(id: id, title: title) },
                onPlayNow: { model.selectedSection = .player }
            )
        case .playlist(let id, let title):
            YouTubePlaylistDetailView(
                browseId: id,
                title: title,
                engine: engine,
                accounts: model.accounts,
                onPlayNow: { model.selectedSection = .player }
            )
        case .player:
            BitChordPlayerView(
                engine: engine,
                onCollapse: { model.selectedSection = .home },
                onOpenSettings: { model.selectedSection = .settings }
            )
        case .queue:
            QueueView(engine: engine)
                .padding(.bottom, 72)
        case .spotify:
            SpotifyView(
                engine: engine,
                accounts: model.accounts,
                onPlayNow: { model.selectedSection = .player }
            )
        case .addons:
            AddonsView(
                addonStore: model.addons,
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .pipeline:
            AudioPipelineSheet(engine: engine)
        case .accounts:
            AccountIntegrationsView(
                accounts: model.accounts,
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings },
                onNavigate: { model.selectedSection = $0 }
            )
        case .listenTogether:
            ListenTogetherView(
                accounts: model.accounts,
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .downloadsSettings:
            DownloadsSettingsView(
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .playbackSettings:
            PlaybackSettingsView(
                engine: engine,
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .contentSettings:
            ContentPreferenceView(
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .appearanceSettings:
            AppearanceSettingsView(
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .desktopSettings:
            DesktopSettingsView(
                prefs: model.prefs,
                onBack: { model.selectedSection = .settings }
            )
        case .settings:
            NativeSettingsView(
                engine: engine,
                accounts: model.accounts,
                addonStore: model.addons,
                prefs: model.prefs,
                onNavigate: { model.selectedSection = $0 }
            )
        }
    }

    #if os(macOS)
    private func openLocalAudioFiles() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.audio]
        panel.message = "Select lossless or local audio files to play with BitChord CoreAudio"
        guard panel.runModal() == .OK, !panel.urls.isEmpty else { return }
        importAndPlayLocalFiles(urls: panel.urls)
    }
    #else
    private func openLocalAudioFiles() {
        showLocalFileImporter = true
    }
    #endif

    private func importAndPlayLocalFiles(urls: [URL]) {
        Task {
            await model.library.importFiles(urls: urls)
            if let first = model.library.tracks.first(where: { urls.contains($0.streamURL ?? URL(fileURLWithPath: "")) }),
               let idx = model.library.tracks.firstIndex(of: first) {
                engine.setQueue(model.library.tracks, startIndex: idx)
                if !engine.isPlaying {
                    engine.togglePlayPause()
                }
                model.selectedSection = .player
            }
        }
    }
}
#endif
