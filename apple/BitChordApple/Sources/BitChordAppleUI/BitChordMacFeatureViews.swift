import BitChordCore
import Combine
import SwiftUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
import WebKit
#endif

#if !os(watchOS)

// MARK: - Pure AppKit Web Auth Controller (Zero SwiftUI Wrapper, Zero WKURLSchemeHandler)

#if os(macOS)
@MainActor
public final class NativeWebAuthController: NSObject, WKNavigationDelegate {
    public static let shared = NativeWebAuthController()

    private enum Mode {
        case youtubeLogin(BitChordAccountStore)
        case youtubeSync(BitChordAccountStore)
        case spotifyLogin(BitChordAccountStore)
    }

    private var popupWindow: NSWindow?
    private var hiddenWindow: NSWindow?
    private var webView: WKWebView?
    private var mode: Mode?
    private var didFinishAuth = false

    public func openYouTubeSignIn(accounts: BitChordAccountStore, addSession: Bool) {
        didFinishAuth = false
        mode = .youtubeLogin(accounts)
        presentPopup(title: "Continue with Google · YouTube Music", url: BitChordAccountStore.youtubeSignInURL)
    }

    public func syncYouTubeInBackground(accounts: BitChordAccountStore) {
        didFinishAuth = false
        mode = .youtubeSync(accounts)
        accounts.setYouTubeBusy(true)
        let wv = ensureWebView()
        let hidden: NSWindow
        if let existing = hiddenWindow {
            hidden = existing
        } else {
            let win = NSWindow(
                contentRect: NSRect(x: -4000, y: -4000, width: 800, height: 600),
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
            win.isReleasedWhenClosed = false
            hiddenWindow = win
            hidden = win
        }
        if wv.superview !== hidden.contentView {
            wv.removeFromSuperview()
            hidden.contentView = wv
        }
        hidden.orderBack(nil)
        wv.load(URLRequest(url: URL(string: "https://music.youtube.com/")!))
    }

    public func openSpotifySignIn(accounts: BitChordAccountStore) {
        didFinishAuth = false
        mode = .spotifyLogin(accounts)
        presentPopup(title: "Sign in to Spotify", url: BitChordAccountStore.spotifySignInURL)
    }

    public func fetchYouTubePlaylistTracks(browseId: String, accounts: BitChordAccountStore) async -> [BitChordTrack] {
        guard let wv = webView else { return [] }
        let safeId = browseId.replacingOccurrences(of: "'", with: "")
        let script = """
        return await (async () => {
          const authUser = '\(accounts.ytActiveChannel?.authUser ?? "0")';
          const pageId = \(accounts.ytActiveChannel?.pageId.map { "'\($0)'" } ?? "null");
          const cfg = window.ytcfg ? window.ytcfg.data_ : {};
          const ver = cfg.INNERTUBE_CLIENT_VERSION || '1.20251006.03.00';
          const headers = {
            'Content-Type': 'application/json',
            'X-Youtube-Client-Name': '67',
            'X-Youtube-Client-Version': ver,
            'X-Goog-AuthUser': authUser,
            'X-Origin': location.origin
          };
          if (pageId) headers['X-Goog-PageId'] = pageId;
          const res = await fetch('/youtubei/v1/browse?prettyPrint=false', {
            method: 'POST',
            credentials: 'include',
            headers,
            body: JSON.stringify({
              browseId: '\(safeId)',
              context: { client: { clientName: 'WEB_REMIX', clientVersion: ver, hl: 'en', gl: 'IN' }, user: {} }
            })
          });
          if (!res.ok) return null;
          return await res.json();
        })();
        """
        return await withCheckedContinuation { cont in
            wv.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                if case .success(let val) = result, let dict = val as? [String: Any] {
                    cont.resume(returning: Self.extractTracks(from: dict))
                } else {
                    cont.resume(returning: [])
                }
            }
        }
    }

    private func ensureWebView() -> WKWebView {
        if let existing = webView { return existing }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "Version/18.4 Safari/605.1.15"
        let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 540, height: 700), configuration: config)
        wv.navigationDelegate = self
        webView = wv
        return wv
    }

    private func presentPopup(title: String, url: URL) {
        let wv = ensureWebView()
        let win: NSWindow
        if let existing = popupWindow {
            win = existing
        } else {
            let created = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 540, height: 700),
                styleMask: [.titled, .closable, .resizable],
                backing: .buffered,
                defer: false
            )
            created.isReleasedWhenClosed = false
            popupWindow = created
            win = created
        }
        win.title = title
        if wv.superview !== win.contentView {
            wv.removeFromSuperview()
            win.contentView = wv
        }
        win.center()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        wv.load(URLRequest(url: url))
    }

    private func dismissPopup() {
        popupWindow?.orderOut(nil)
    }

    nonisolated public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated {
            self.handleNavigationFinished(url: webView.url)
        }
    }

    private func handleNavigationFinished(url: URL?) {
        guard !didFinishAuth, let host = url?.host?.lowercased(), let mode else { return }

        switch mode {
        case .youtubeLogin(let accounts):
            guard host.contains("music.youtube.com") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
                self?.runYouTubeSync(accounts: accounts, closeWindowOnSuccess: true)
            }
        case .youtubeSync(let accounts):
            guard host.contains("music.youtube.com") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
                self?.runYouTubeSync(accounts: accounts, closeWindowOnSuccess: false)
            }
        case .spotifyLogin(let accounts):
            guard host.contains("open.spotify.com") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
                self?.runSpotifyTokenFetch(accounts: accounts)
            }
        }
    }

    private func runSpotifyTokenFetch(accounts: BitChordAccountStore) {
        guard let wv = webView else { return }
        let script = """
        return await (async () => {
          const r = await fetch('/get_access_token?reason=transport&productType=web_player', { credentials: 'include' });
          if (!r.ok) return null;
          return await r.json();
        })();
        """
        wv.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self else { return }
            if case .success(let raw) = result,
               let dict = raw as? [String: Any],
               let token = dict["accessToken"] as? String,
               (dict["isAnonymous"] as? Bool) == false {
                self.didFinishAuth = true
                self.dismissPopup()
                Task { await accounts.connectSpotifyWithToken(token) }
            }
        }
    }

    private func runYouTubeSync(accounts: BitChordAccountStore, closeWindowOnSuccess: Bool) {
        guard let wv = webView else { return }
        let script = """
        return await (async () => {
          const cfg = window.ytcfg ? window.ytcfg.data_ : {};
          const ver = cfg.INNERTUBE_CLIENT_VERSION || '1.20251006.03.00';
          const sessionIdx = String(cfg.SESSION_INDEX ?? '0');
          const getCookie = (name) => {
            const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
            return m ? decodeURIComponent(m[1]) : '';
          };
          const sapisid = getCookie('SAPISID') || getCookie('__Secure-3PAPISID') || getCookie('__Secure-1PAPISID');
          let authHeader = null;
          if (sapisid && window.crypto && window.crypto.subtle) {
            const ts = Math.floor(Date.now() / 1000);
            const raw = ts + ' ' + sapisid + ' ' + location.origin;
            const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(raw));
            const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
            authHeader = 'SAPISIDHASH ' + ts + '_' + hex;
          }
          const post = async (ep, body, authUser) => {
            const headers = {
              'Content-Type': 'application/json',
              'X-Youtube-Client-Name': '67',
              'X-Youtube-Client-Version': ver,
              'X-Goog-AuthUser': authUser,
              'X-Origin': location.origin
            };
            if (authHeader) headers['Authorization'] = authHeader;
            const res = await fetch('/youtubei/v1/' + ep + '?prettyPrint=false', {
              method: 'POST',
              credentials: 'include',
              headers,
              body: JSON.stringify({
                ...body,
                context: { client: { clientName: 'WEB_REMIX', clientVersion: ver, hl: 'en', gl: 'IN' }, user: {} }
              })
            });
            if (!res.ok) return null;
            return await res.json();
          };
          const menu = await post('account/account_menu', {}, sessionIdx);
          if (!menu) return null;
          const list = await post('account/accounts_list', {}, sessionIdx);
          const browseIds = [
            'FEmusic_home',
            'FEmusic_explore',
            'FEmusic_history',
            'FEmusic_liked_artists',
            'FEmusic_liked_albums',
            'FEmusic_liked_videos',
            'FEmusic_library_landing',
            'FEmusic_liked_playlists'
          ];
          const browses = {};
          for (const id of browseIds) {
            browses[id] = await post('browse', { browseId: id }, sessionIdx);
          }
          return { sessionIdx, menu, list, browses };
        })();
        """
        wv.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
            self?.handleYouTubeSyncResult(result, accounts: accounts, closeWindowOnSuccess: closeWindowOnSuccess)
        }
    }

    private func handleYouTubeSyncResult(_ result: Result<Any, Error>, accounts: BitChordAccountStore, closeWindowOnSuccess: Bool) {
        accounts.setYouTubeBusy(false)
        guard case .success(let val) = result,
              let root = val as? [String: Any],
              let menu = root["menu"] as? [String: Any] else {
            return
        }
                let sessionIdx = (root["sessionIdx"] as? String) ?? "0"
                var headers: [[String: Any]] = []
                Self.findObjects(in: menu, key: "activeAccountHeaderRenderer", into: &headers)
                guard let header = headers.first else { return }

                let name = Self.readText(header["accountName"])
                let email = Self.readText(header["email"])
                let handle = Self.readText(header["channelHandle"])
                let avatar = Self.readThumbnail(header["accountPhoto"])
                let displayName = name.isEmpty ? "YouTube Music" : name

                var channels: [YtChannelInfo] = []
                if let list = root["list"] as? [String: Any] {
                    var items: [[String: Any]] = []
                    Self.findObjects(in: list, key: "accountItem", into: &items)
                    for item in items {
                        let chName = Self.readText(item["accountName"])
                        guard !chName.isEmpty else { continue }
                        let pageId = Self.findString(in: item, key: "pageId")
                        let chHandle = Self.readText(item["channelHandle"])
                        let byline = Self.readText(item["accountByline"])
                        let id = "\(sessionIdx):\(pageId ?? "own")"
                        if channels.contains(where: { $0.id == id }) { continue }
                        channels.append(YtChannelInfo(
                            id: id,
                            name: chName,
                            handle: chHandle.isEmpty ? (byline.isEmpty ? nil : byline) : chHandle,
                            avatarURL: Self.readThumbnail(item["accountPhoto"]) ?? avatar,
                            brand: pageId != nil,
                            authUser: sessionIdx,
                            pageId: pageId,
                            selectedOnWeb: (item["isSelected"] as? Bool) ?? false
                        ))
                    }
                }
                if channels.isEmpty {
                    channels.append(YtChannelInfo(
                        id: "\(sessionIdx):own",
                        name: displayName,
                        handle: handle.isEmpty ? (email.isEmpty ? nil : email) : handle,
                        avatarURL: avatar,
                        brand: false,
                        authUser: sessionIdx,
                        pageId: nil,
                        selectedOnWeb: true
                    ))
                }
                let acct = YtAccountInfo(
                    authUser: sessionIdx,
                    name: displayName,
                    email: email.isEmpty ? nil : email,
                    avatarURL: avatar,
                    channels: channels
                )
                accounts.applyYouTubeAccounts([acct])

                if let browses = root["browses"] as? [String: Any] {
                    let home = Self.extractShelves(from: browses["FEmusic_home"] as? [String: Any], prefix: "home")
                    let explore = Self.extractShelves(from: browses["FEmusic_explore"] as? [String: Any], prefix: "explore")
                    let history = Self.extractTracks(from: browses["FEmusic_history"] as? [String: Any])
                    let artists = Self.extractItems(from: browses["FEmusic_liked_artists"] as? [String: Any])
                    let albums = Self.extractItems(from: browses["FEmusic_liked_albums"] as? [String: Any])
                    let songs = Self.extractTracks(from: browses["FEmusic_liked_videos"] as? [String: Any])
                    let mixes = Self.extractItems(from: browses["FEmusic_library_landing"] as? [String: Any]).filter { !$0.isArtist }
                    let playlists = Self.extractItems(from: browses["FEmusic_liked_playlists"] as? [String: Any])
                    accounts.applyYouTubeLibrary(
                        homeShelves: home,
                        exploreShelves: explore,
                        recentlyPlayed: history,
                        songs: songs,
                        artists: artists,
                        albums: albums,
                        madeForYou: mixes,
                        playlists: playlists
                    )
                }

        self.didFinishAuth = true
        if closeWindowOnSuccess {
            self.dismissPopup()
        }
    }

    private static func findObjects(in root: Any?, key: String, into out: inout [[String: Any]]) {
        if let arr = root as? [Any] {
            for item in arr { findObjects(in: item, key: key, into: &out) }
        } else if let dict = root as? [String: Any] {
            for (k, v) in dict {
                if k == key, let obj = v as? [String: Any] {
                    out.append(obj)
                } else {
                    findObjects(in: v, key: key, into: &out)
                }
            }
        }
    }

    private static func findString(in root: Any?, key: String) -> String? {
        if let arr = root as? [Any] {
            for item in arr {
                if let found = findString(in: item, key: key) { return found }
            }
        } else if let dict = root as? [String: Any] {
            for (k, v) in dict {
                if k == key, let str = v as? String, !str.isEmpty { return str }
                if let found = findString(in: v, key: key) { return found }
            }
        }
        return nil
    }

    private static func readText(_ node: Any?) -> String {
        guard let dict = node as? [String: Any] else { return "" }
        if let runs = dict["runs"] as? [[String: Any]] {
            return runs.compactMap { $0["text"] as? String }.joined()
        }
        return (dict["simpleText"] as? String) ?? ""
    }

    private static func readThumbnail(_ node: Any?) -> URL? {
        guard let dict = node as? [String: Any] else { return nil }
        if let thumbs = dict["thumbnails"] as? [[String: Any]], let urlStr = thumbs.last?["url"] as? String {
            return URL(string: urlStr)
        }
        if let musicThumb = dict["musicThumbnailRenderer"] as? [String: Any],
           let thumb = musicThumb["thumbnail"] as? [String: Any],
           let thumbs = thumb["thumbnails"] as? [[String: Any]],
           let urlStr = thumbs.last?["url"] as? String {
            return URL(string: urlStr)
        }
        return nil
    }

    private static func extractShelves(from json: [String: Any]?, prefix: String) -> [YtShelf] {
        guard let json else { return [] }
        var shelfNodes: [[String: Any]] = []
        findObjects(in: json, key: "musicCarouselShelfRenderer", into: &shelfNodes)
        return shelfNodes.enumerated().compactMap { idx, shelf in
            let header = (shelf["header"] as? [String: Any])?["musicCarouselShelfBasicHeaderRenderer"] as? [String: Any]
            let title = readText(header?["title"])
            let contents = shelf["contents"] as? [[String: Any]] ?? []
            var items: [YtLibraryItem] = []
            var tracks: [BitChordTrack] = []
            for entry in contents {
                if let twoRow = entry["musicTwoRowItemRenderer"] as? [String: Any],
                   let item = parseTwoRow(twoRow) {
                    items.append(item)
                } else if let resp = entry["musicResponsiveListItemRenderer"] as? [String: Any],
                          let track = parseResponsiveTrack(resp) {
                    tracks.append(track)
                }
            }
            guard !items.isEmpty || !tracks.isEmpty else { return nil }
            return YtShelf(id: "\(prefix)-\(idx)", title: title.isEmpty ? "Highlights" : title, items: items, tracks: tracks)
        }
    }

    private static func extractItems(from json: [String: Any]?) -> [YtLibraryItem] {
        guard let json else { return [] }
        var twoRows: [[String: Any]] = []
        findObjects(in: json, key: "musicTwoRowItemRenderer", into: &twoRows)
        var seen = Set<String>()
        return twoRows.compactMap(parseTwoRow).filter { seen.insert($0.id).inserted }
    }

    private static func extractTracks(from json: [String: Any]?) -> [BitChordTrack] {
        guard let json else { return [] }
        var rows: [[String: Any]] = []
        findObjects(in: json, key: "musicResponsiveListItemRenderer", into: &rows)
        var seen = Set<String>()
        return rows.compactMap(parseResponsiveTrack).filter { seen.insert($0.id).inserted }
    }

    private static func parseTwoRow(_ obj: [String: Any]) -> YtLibraryItem? {
        let title = readText(obj["title"])
        guard !title.isEmpty else { return nil }
        let subtitle = readText(obj["subtitle"])
        let art = readThumbnail(obj["thumbnailRenderer"])
        let nav = obj["navigationEndpoint"] as? [String: Any]
        let browseId = (nav?["browseEndpoint"] as? [String: Any])?["browseId"] as? String
            ?? ((nav?["watchEndpoint"] as? [String: Any])?["videoId"] as? String)
            ?? UUID().uuidString
        let pageType = (((nav?["browseEndpoint"] as? [String: Any])?["browseEndpointContextSupportedConfigs"] as? [String: Any])?["browseEndpointContextMusicConfig"] as? [String: Any])?["pageType"] as? String ?? ""
        return YtLibraryItem(id: browseId, title: title, subtitle: subtitle, artworkURL: art, browseId: browseId, isArtist: pageType == "MUSIC_PAGE_TYPE_ARTIST")
    }

    private static func parseResponsiveTrack(_ obj: [String: Any]) -> BitChordTrack? {
        let cols = obj["flexColumns"] as? [[String: Any]] ?? []
        let title = readText((cols.first?["musicResponsiveListItemFlexColumnRenderer"] as? [String: Any])?["text"])
        guard !title.isEmpty else { return nil }
        let artist = cols.count > 1 ? readText((cols[1]["musicResponsiveListItemFlexColumnRenderer"] as? [String: Any])?["text"]) : "YouTube Music"
        let album = cols.count > 2 ? readText((cols[2]["musicResponsiveListItemFlexColumnRenderer"] as? [String: Any])?["text"]) : ""
        let fixedCols = obj["fixedColumns"] as? [[String: Any]] ?? []
        let durationStr = readText((fixedCols.first?["musicResponsiveListItemFixedColumnRenderer"] as? [String: Any])?["text"])
        let parts = durationStr.split(separator: ":").compactMap { Double($0) }
        let durationSec: Double = parts.count == 2 ? (parts[0] * 60 + parts[1]) : (parts.count == 3 ? (parts[0] * 3600 + parts[1] * 60 + parts[2]) : 0)
        let art = readThumbnail(obj["thumbnail"])
        let videoId = findString(in: obj, key: "videoId") ?? UUID().uuidString
        return BitChordTrack(
            id: "yt:\(videoId)",
            title: title,
            artist: artist.isEmpty ? "YouTube Music" : artist,
            album: album,
            durationSec: durationSec,
            sampleRateHz: 48000,
            bitDepth: 16,
            formatName: "OPUS",
            sourceName: "YouTube Music",
            streamURL: nil,
            artworkURL: art
        )
    }
}
#endif

// MARK: - Shared Helpers

private let keyRed = Color(red: 0.98, green: 0.14, blue: 0.24)
private let cardBG = Color.white.opacity(0.04)
private let cardBorder = Color.white.opacity(0.08)

private func formatTrackTime(_ seconds: Double) -> String {
    guard seconds > 0, seconds.isFinite else { return "—" }
    let total = Int(seconds.rounded())
    let m = total / 60
    let s = total % 60
    return String(format: "%d:%02d", m, s)
}

@MainActor
private func playCatalogMatch(_ track: BitChordTrack, engine: BitChordAudioEngine, onPlayNow: () -> Void) {
    if track.streamURL != nil {
        engine.setQueue([track], startIndex: 0)
        if !engine.isPlaying { engine.togglePlayPause() }
        onPlayNow()
        return
    }
    onPlayNow()
    Task {
        let q = "\(track.title) \(track.artist)".trimmingCharacters(in: .whitespaces)
        let hits = await BitChordSearchService.searchCatalog(query: q, limit: 1)
        if let first = hits.first {
            engine.setQueue([first], startIndex: 0)
            if !engine.isPlaying { engine.togglePlayPause() }
        }
    }
}

// MARK: - View Models

@MainActor
private final class SearchViewModel: ObservableObject {
    @Published var query = ""
    @Published var catalogResults: [BitChordTrack] = []
    @Published var isSearching = false
    var searchTask: Task<Void, Never>?
}

@MainActor
private final class AddonsViewModel: ObservableObject {
    @Published var name = ""
    @Published var urlString = ""
}

@MainActor
private final class StatsViewModel: ObservableObject {
    @Published var window: BitChordStatsWindow = .thirtyDays
    @Published var currency: String = "INR"
    @Published var budgetAmount: Double = 199
}

@MainActor
private final class FriendsPanelVM: ObservableObject {
    @Published var friendCodeInput = ""
    @Published var shareActivity = true
    @Published var privateSession = false
    @Published var filter = "all"
    @Published var searchQuery = ""
}

@MainActor
private final class PlaylistDetailVM: ObservableObject {
    @Published var tracks: [BitChordTrack] = []
    @Published var isLoading = false
}

// MARK: - Right Side Panel (Friends / Up Next / Lyrics)

public struct RightSidePanelView: View {
    let panel: String
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    let onClose: () -> Void
    @StateObject private var vm = FriendsPanelVM()

    public var body: some View {
        VStack(spacing: 0) {
            HStack {
                HStack(spacing: 8) {
                    Image(systemName: panelIcon)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.75))
                    Text(panelTitle)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                }
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.65))
                        .frame(width: 26, height: 26)
                        .background(Color.white.opacity(0.08), in: Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().opacity(0.22)

            if panel == "friends" {
                friendsBody
            } else if panel == "queue" {
                QueueView(engine: engine)
            } else {
                lyricsBody
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(Color(red: 0.105, green: 0.105, blue: 0.118).opacity(0.96))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(cardBorder, lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.32), radius: 14, y: 6)
    }

    private var panelTitle: String {
        switch panel {
        case "friends": return "Friends Listening"
        case "queue": return "Up Next"
        default: return "Lyrics"
        }
    }

    private var panelIcon: String {
        switch panel {
        case "friends": return "person.2"
        case "queue": return "list.bullet"
        default: return "quote.bubble"
        }
    }

    private var friendsBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(accounts.ytActiveChannel?.name ?? "BitChord Listener")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                        Spacer()
                        Text("BC-7F2A-91C4")
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 6))
                    }
                    HStack(spacing: 8) {
                        Button {
                            vm.shareActivity.toggle()
                        } label: {
                            Text(vm.shareActivity ? "Sharing On" : "Sharing Off")
                                .font(.system(size: 11, weight: .medium))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                                .background(
                                    (vm.shareActivity ? Color.green.opacity(0.22) : Color.white.opacity(0.06)),
                                    in: RoundedRectangle(cornerRadius: 8)
                                )
                                .foregroundStyle(vm.shareActivity ? Color.green : .white.opacity(0.7))
                        }
                        .buttonStyle(.plain)

                        Button {
                            vm.privateSession.toggle()
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "eye.slash")
                                    .font(.system(size: 10))
                                Text(vm.privateSession ? "Private" : "Public")
                                    .font(.system(size: 11, weight: .medium))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(
                                (vm.privateSession ? Color.orange.opacity(0.22) : Color.white.opacity(0.06)),
                                in: RoundedRectangle(cornerRadius: 8)
                            )
                            .foregroundStyle(vm.privateSession ? Color.orange : .white.opacity(0.7))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(12)
                .background(cardBG, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(cardBorder, lineWidth: 1))

                if !accounts.spotifyConnected {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Sign in to Spotify")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color(red: 0.55, green: 0.95, blue: 0.72))
                        Text("Sign in to see your Spotify friends' live listening activity and search profiles.")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.65))
                        Button {
                            #if os(macOS)
                            NativeWebAuthController.shared.openSpotifySignIn(accounts: accounts)
                            #endif
                        } label: {
                            Text("Sign In")
                                .font(.system(size: 11, weight: .semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(Color(red: 0.11, green: 0.84, blue: 0.38).opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
                                .foregroundStyle(.white)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(12)
                    .background(Color(red: 0.11, green: 0.84, blue: 0.38).opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color(red: 0.11, green: 0.84, blue: 0.38).opacity(0.2), lineWidth: 1))
                }

                HStack(spacing: 6) {
                    TextField("Add BitChord code (BC-XXXX-XXXX)", text: $vm.friendCodeInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
                    Button {
                        vm.friendCodeInput = ""
                    } label: {
                        Label("Add", systemImage: "person.badge.plus")
                            .font(.system(size: 11, weight: .semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(Color.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }

                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("ACTIVITY (0)")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.white.opacity(0.5))
                        Spacer()
                        ForEach(["All", "Live", "Spotify"], id: \.self) { label in
                            let id = label.lowercased()
                            Button {
                                vm.filter = id
                            } label: {
                                Text(label)
                                    .font(.system(size: 10, weight: .semibold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(vm.filter == id ? Color.white.opacity(0.18) : Color.clear, in: Capsule())
                                    .foregroundStyle(vm.filter == id ? .white : .white.opacity(0.55))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    VStack(spacing: 4) {
                        Text("No friends listening yet")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.white.opacity(0.8))
                        Text("Follow friends on Spotify or share your BitChord code to see what they're playing.")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.5))
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(18)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14)
                            .stroke(style: StrokeStyle(lineWidth: 1, dash: [4]))
                            .foregroundStyle(Color.white.opacity(0.12))
                    )
                }
            }
            .padding(14)
        }
    }

    private var lyricsBody: some View {
        VStack(spacing: 12) {
            if let track = engine.currentTrack {
                Text(track.title)
                    .font(.system(size: 15, weight: .semibold))
                Text(track.artist)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                Spacer()
                Text("Synced lyrics appear in Now Playing.")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                Spacer()
                Text("No Lyrics Found")
                    .font(.system(size: 14, weight: .semibold))
                Text("Play a track to load synced lyrics.")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                Spacer()
            }
        }
        .padding(16)
    }
}

// MARK: - Home

public struct HomeView: View {
    @Bindable var engine: BitChordAudioEngine
    var library: BitChordLibraryStore
    var stats: BitChordStatsStore
    var accounts: BitChordAccountStore
    var onNavigate: (BitChordMacSection) -> Void
    var onOpenLocalFiles: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                Text("Home")
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)

                if !accounts.ytMadeForYou.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Made for Your Day")
                            .font(.system(size: 19, weight: .bold))
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 14) {
                                ForEach(accounts.ytMadeForYou.prefix(8)) { item in
                                    Button {
                                        onNavigate(.playlist(id: item.browseId, title: item.title))
                                    } label: {
                                        SquareMixCard(item: item)
                                            .frame(width: 170)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }

                ForEach(accounts.ytHomeShelves.prefix(4)) { shelf in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(shelf.title)
                            .font(.system(size: 19, weight: .bold))
                        if !shelf.items.isEmpty {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 14) {
                                    ForEach(shelf.items.prefix(10)) { item in
                                        Button {
                                            onNavigate(.playlist(id: item.browseId, title: item.title))
                                        } label: {
                                            SquareMixCard(item: item)
                                                .frame(width: 170)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        } else if !shelf.tracks.isEmpty {
                            VStack(spacing: 0) {
                                ForEach(shelf.tracks.prefix(6)) { track in
                                    TrackTableRow(track: track, onPlay: {
                                        playCatalogMatch(track, engine: engine) { onNavigate(.player) }
                                    })
                                }
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label("Live Radio · 24/7 Stations", systemImage: "dot.radiowaves.left.and.right")
                            .font(.system(size: 19, weight: .bold))
                        Spacer()
                        Button("See All") { onNavigate(.newAndRadio) }
                            .buttonStyle(.plain)
                            .foregroundStyle(.secondary)
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 12)], spacing: 12) {
                        ForEach(Array(BitChordRadioCatalog.stations.enumerated()), id: \.element.id) { idx, station in
                            RadioStationCard(station: station, isCurrent: engine.currentTrack?.id == "radio:\(station.id)") {
                                let tracks = BitChordRadioCatalog.stations.map { $0.toTrack() }
                                engine.setQueue(tracks, startIndex: idx)
                                if !engine.isPlaying { engine.togglePlayPause() }
                                onNavigate(.player)
                            }
                        }
                    }
                }

                if !library.tracks.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            Text("Local Library")
                                .font(.system(size: 19, weight: .bold))
                            Spacer()
                            Button("Open Library") { onNavigate(.localMusic) }
                                .buttonStyle(.plain)
                                .foregroundStyle(.secondary)
                        }
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 250), spacing: 10)], spacing: 10) {
                            ForEach(Array(library.tracks.prefix(6).enumerated()), id: \.element.id) { idx, track in
                                TrackTileButton(track: track) {
                                    engine.setQueue(library.tracks, startIndex: idx)
                                    if !engine.isPlaying { engine.togglePlayPause() }
                                    onNavigate(.player)
                                }
                            }
                        }
                    }
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }
}

// MARK: - Search

public struct SearchView: View {
    @Bindable var engine: BitChordAudioEngine
    var library: BitChordLibraryStore
    var initialQuery: String = ""
    var onPlayNow: () -> Void
    @StateObject private var vm = SearchViewModel()

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                TextField("Search songs, artists, albums, radio, or local files…", text: $vm.query)
                    .textFieldStyle(.plain)
                    .font(.body)
                    .onSubmit { triggerSearch(immediate: true) }
                if !vm.query.isEmpty {
                    Button {
                        vm.query = ""
                        vm.catalogResults = []
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(12)
            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(cardBorder, lineWidth: 1))
            .padding(20)

            if vm.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Spacer()
                ContentUnavailableView(
                    "Search BitChord",
                    systemImage: "magnifyingglass",
                    description: Text("Search catalog tracks, 24/7 radio stations, and your local lossless library.")
                )
                Spacer()
            } else {
                List {
                    let q = vm.query.lowercased()
                    let localMatches = library.tracks.filter {
                        $0.title.lowercased().contains(q) || $0.artist.lowercased().contains(q)
                    }
                    let radioMatches = BitChordRadioCatalog.stations.filter {
                        $0.name.lowercased().contains(q) || $0.tagline.lowercased().contains(q) || $0.genre.lowercased().contains(q)
                    }

                    if !localMatches.isEmpty {
                        Section("Local Library") {
                            ForEach(localMatches) { track in
                                SearchTrackRow(track: track, onPlay: {
                                    engine.setQueue(localMatches, startIndex: localMatches.firstIndex(of: track) ?? 0)
                                    if !engine.isPlaying { engine.togglePlayPause() }
                                    onPlayNow()
                                }, onQueue: {
                                    engine.enqueue(track)
                                })
                            }
                        }
                    }

                    if !radioMatches.isEmpty {
                        Section("Live Radio") {
                            ForEach(radioMatches) { station in
                                let track = station.toTrack()
                                SearchTrackRow(track: track, onPlay: {
                                    engine.setQueue([track], startIndex: 0)
                                    if !engine.isPlaying { engine.togglePlayPause() }
                                    onPlayNow()
                                }, onQueue: {
                                    engine.enqueue(track)
                                })
                            }
                        }
                    }

                    Section("Catalog") {
                        if vm.isSearching && vm.catalogResults.isEmpty {
                            HStack {
                                ProgressView()
                                Text("Searching…")
                                    .foregroundStyle(.secondary)
                            }
                        } else if vm.catalogResults.isEmpty {
                            Text("No catalog matches found.")
                                .foregroundStyle(.secondary)
                        } else {
                            ForEach(Array(vm.catalogResults.enumerated()), id: \.element.id) { idx, track in
                                SearchTrackRow(track: track, onPlay: {
                                    engine.setQueue(vm.catalogResults, startIndex: idx)
                                    if !engine.isPlaying { engine.togglePlayPause() }
                                    onPlayNow()
                                }, onQueue: {
                                    engine.enqueue(track)
                                })
                            }
                        }
                    }
                }
                .scrollContentBackground(.hidden)
                .padding(.bottom, 76)
            }
        }
        .onAppear {
            if !initialQuery.isEmpty && vm.query != initialQuery {
                vm.query = initialQuery
                triggerSearch(immediate: true)
            }
        }
        .onChange(of: vm.query) { _, _ in
            triggerSearch(immediate: false)
        }
    }

    private func triggerSearch(immediate: Bool) {
        vm.searchTask?.cancel()
        let currentQuery = vm.query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !currentQuery.isEmpty else {
            vm.catalogResults = []
            vm.isSearching = false
            return
        }
        vm.searchTask = Task {
            if !immediate {
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            guard !Task.isCancelled else { return }
            vm.isSearching = true
            let results = await BitChordSearchService.searchCatalog(query: currentQuery)
            guard !Task.isCancelled else { return }
            vm.catalogResults = results
            vm.isSearching = false
        }
    }
}

// MARK: - New & Radio (with India Music & Regional + Explore Shelves)

public struct RadioDiscoverView: View {
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    var onSearchQuery: (String) -> Void
    var onPlayNow: () -> Void

    private let activeLangIds: Set<String> = ["hindi", "bengali", "punjabi", "indie"]

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                Text("New")
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)

                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        HStack(spacing: 8) {
                            Image(systemName: "dot.radiowaves.left.and.right")
                                .foregroundStyle(keyRed)
                            Text("Live Radio · 24/7 Stations")
                                .font(.system(size: 19, weight: .bold))
                        }
                        Spacer()
                        Text("Standalone · Native CoreAudio")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 12)], spacing: 12) {
                        ForEach(Array(BitChordRadioCatalog.stations.enumerated()), id: \.element.id) { idx, station in
                            RadioStationCard(station: station, isCurrent: engine.currentTrack?.id == "radio:\(station.id)") {
                                let tracks = BitChordRadioCatalog.stations.map { $0.toTrack() }
                                engine.setQueue(tracks, startIndex: idx)
                                if !engine.isPlaying { engine.togglePlayPause() }
                                onPlayNow()
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 8) {
                        Image(systemName: "safari")
                            .font(.system(size: 16, weight: .semibold))
                        Text("India Music & Regional")
                            .font(.system(size: 19, weight: .bold))
                        HStack(spacing: 4) {
                            Image(systemName: "globe")
                                .font(.system(size: 9))
                            Text("IN STOREFRONT")
                                .font(.system(size: 10, weight: .bold))
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.white.opacity(0.09), in: Capsule())
                        .foregroundStyle(.white.opacity(0.75))
                        Spacer()
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(BitChordIndiaCatalog.languages) { lang in
                                let isActive = activeLangIds.contains(lang.id)
                                Button {
                                    onSearchQuery(lang.query)
                                } label: {
                                    HStack(spacing: 5) {
                                        Text(lang.label)
                                            .font(.system(size: 12, weight: .medium))
                                        Text(lang.native)
                                            .font(.system(size: 12))
                                            .opacity(0.75)
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(isActive ? keyRed : Color.white.opacity(0.08), in: Capsule())
                                    .foregroundStyle(.white)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 12)], spacing: 12) {
                        ForEach(BitChordIndiaCatalog.hubs) { hub in
                            Button {
                                onSearchQuery(hub.query)
                            } label: {
                                HStack(spacing: 12) {
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .fill(Color.white.opacity(0.08))
                                        .frame(width: 36, height: 36)
                                        .overlay(
                                            Image(systemName: hub.id == "india-top-50" ? "sparkles" : "opticaldisc")
                                                .font(.system(size: 15))
                                                .foregroundStyle(.white.opacity(0.85))
                                        )
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(hub.title)
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(.white)
                                            .lineLimit(1)
                                        Text(hub.subtitle)
                                            .font(.system(size: 11))
                                            .foregroundStyle(.white.opacity(0.6))
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                }
                                .padding(12)
                                .background(cardBG, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(cardBorder, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                ForEach(accounts.ytExploreShelves.prefix(3)) { shelf in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(shelf.title)
                            .font(.system(size: 19, weight: .bold))
                        if !shelf.items.isEmpty {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 14) {
                                    ForEach(shelf.items.prefix(10)) { item in
                                        SquareMixCard(item: item)
                                            .frame(width: 170)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }
}

// MARK: - Library Sections (Recently Played, Artists, Albums, Songs, Made for You, All Playlists)

public enum LibrarySectionKind {
    case recentlyPlayed
    case artists
    case albums
    case songs
    case madeForYou
    case allPlaylists

    var title: String {
        switch self {
        case .recentlyPlayed: return "Recently Played"
        case .artists: return "Artists"
        case .albums: return "Albums"
        case .songs: return "Songs"
        case .madeForYou: return "Made for You"
        case .allPlaylists: return "All Playlists"
        }
    }
}

public struct LibrarySectionView: View {
    let kind: LibrarySectionKind
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    var stats: BitChordStatsStore
    var onSelectPlaylist: (String, String) -> Void
    var onPlayNow: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(kind.title)
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)

                if !accounts.ytConnected && kind != .recentlyPlayed {
                    VStack(spacing: 10) {
                        Text("Sign in to see your library")
                            .font(.headline)
                        Text("Connect your YouTube Music account to load your \(kind.title).")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        #if os(macOS)
                        Button("Continue with Google") {
                            NativeWebAuthController.shared.openYouTubeSignIn(accounts: accounts, addSession: false)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(keyRed)
                        #endif
                    }
                    .frame(maxWidth: .infinity)
                    .padding(48)
                } else {
                    switch kind {
                    case .recentlyPlayed:
                        let tracks = accounts.ytRecentlyPlayed.isEmpty
                            ? stats.history.map {
                                BitChordTrack(id: $0.trackId, title: $0.title, artist: $0.artist, album: "", durationSec: $0.durationSec, formatName: "PLAYED", sourceName: $0.sourceName)
                            }
                            : accounts.ytRecentlyPlayed
                        if tracks.isEmpty {
                            emptyLibraryState
                        } else {
                            TrackTableView(tracks: tracks, onPlay: { track in
                                playCatalogMatch(track, engine: engine, onPlayNow: onPlayNow)
                            })
                        }

                    case .songs:
                        if accounts.ytSongs.isEmpty {
                            emptyLibraryState
                        } else {
                            TrackTableView(tracks: accounts.ytSongs, onPlay: { track in
                                playCatalogMatch(track, engine: engine, onPlayNow: onPlayNow)
                            })
                        }

                    case .artists:
                        if accounts.ytArtists.isEmpty {
                            emptyLibraryState
                        } else {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 18), count: 5), spacing: 22) {
                                ForEach(accounts.ytArtists) { artist in
                                    VStack(spacing: 10) {
                                        if let url = artist.artworkURL {
                                            AsyncImage(url: url) { phase in
                                                if case .success(let img) = phase {
                                                    img.resizable().scaledToFill()
                                                } else {
                                                    Circle().fill(Color.white.opacity(0.08))
                                                }
                                            }
                                            .aspectRatio(1, contentMode: .fit)
                                            .clipShape(Circle())
                                        } else {
                                            Circle()
                                                .fill(Color.white.opacity(0.08))
                                                .aspectRatio(1, contentMode: .fit)
                                                .overlay(Image(systemName: "music.mic").font(.largeTitle).foregroundStyle(.secondary))
                                        }
                                        Text(artist.title)
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(.white)
                                            .lineLimit(1)
                                    }
                                }
                            }
                        }

                    case .albums:
                        if accounts.ytAlbums.isEmpty {
                            emptyLibraryState
                        } else {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16), count: 5), spacing: 20) {
                                ForEach(accounts.ytAlbums) { item in
                                    Button {
                                        onSelectPlaylist(item.browseId, item.title)
                                    } label: {
                                        SquareMixCard(item: item)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                    case .madeForYou:
                        if accounts.ytMadeForYou.isEmpty {
                            emptyLibraryState
                        } else {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16), count: 5), spacing: 20) {
                                ForEach(accounts.ytMadeForYou) { item in
                                    Button {
                                        onSelectPlaylist(item.browseId, item.title)
                                    } label: {
                                        SquareMixCard(item: item)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                    case .allPlaylists:
                        if accounts.ytPlaylists.isEmpty {
                            emptyLibraryState
                        } else {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16), count: 5), spacing: 20) {
                                ForEach(accounts.ytPlaylists) { item in
                                    Button {
                                        onSelectPlaylist(item.browseId, item.title)
                                    } label: {
                                        SquareMixCard(item: item)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }

    private var emptyLibraryState: some View {
        Text("Nothing here yet")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white.opacity(0.85))
            .frame(maxWidth: .infinity)
            .padding(.top, 56)
    }
}

public struct YouTubePlaylistDetailView: View {
    let browseId: String
    let title: String
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    var onPlayNow: () -> Void
    @StateObject private var vm = PlaylistDetailVM()

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(title)
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)

                if vm.isLoading {
                    ProgressView("Loading tracks…")
                        .padding(.top, 32)
                } else if vm.tracks.isEmpty {
                    Text("No tracks found in this playlist.")
                        .foregroundStyle(.secondary)
                        .padding(.top, 32)
                } else {
                    TrackTableView(tracks: vm.tracks) { track in
                        playCatalogMatch(track, engine: engine, onPlayNow: onPlayNow)
                    }
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
        .onAppear {
            load()
        }
        .onChange(of: browseId) { _, _ in
            load()
        }
    }

    private func load() {
        #if os(macOS)
        vm.isLoading = true
        Task {
            vm.tracks = await NativeWebAuthController.shared.fetchYouTubePlaylistTracks(browseId: browseId, accounts: accounts)
            vm.isLoading = false
        }
        #endif
    }
}

private struct TrackTableView: View {
    let tracks: [BitChordTrack]
    let onPlay: (BitChordTrack) -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text("Song").frame(maxWidth: .infinity, alignment: .leading)
                Text("Artist").frame(width: 210, alignment: .leading)
                Text("Album").frame(width: 220, alignment: .leading)
                Text("Time").frame(width: 54, alignment: .trailing)
            }
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(.white.opacity(0.5))
            .padding(.horizontal, 10)
            .padding(.bottom, 8)

            Divider().opacity(0.18)

            ForEach(tracks) { track in
                TrackTableRow(track: track) {
                    onPlay(track)
                }
                Divider().opacity(0.1)
            }
        }
    }
}

private struct TrackTableRow: View {
    let track: BitChordTrack
    let onPlay: () -> Void

    var body: some View {
        Button(action: onPlay) {
            HStack(spacing: 12) {
                HStack(spacing: 10) {
                    if let url = track.artworkURL {
                        AsyncImage(url: url) { phase in
                            if case .success(let img) = phase {
                                img.resizable().scaledToFill()
                            } else {
                                Color.white.opacity(0.08)
                            }
                        }
                        .frame(width: 36, height: 36)
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    } else {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(Color.white.opacity(0.08))
                            .frame(width: 36, height: 36)
                            .overlay(Image(systemName: "music.note").font(.caption).foregroundStyle(.secondary))
                    }
                    Text(track.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Text(track.artist)
                    .font(.system(size: 13))
                    .foregroundStyle(.white.opacity(0.65))
                    .lineLimit(1)
                    .frame(width: 210, alignment: .leading)

                Text(track.album)
                    .font(.system(size: 13))
                    .foregroundStyle(.white.opacity(0.65))
                    .lineLimit(1)
                    .frame(width: 220, alignment: .leading)

                Text(formatTrackTime(track.durationSec))
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(.white.opacity(0.55))
                    .frame(width: 54, alignment: .trailing)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct SquareMixCard: View {
    let item: YtLibraryItem

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .topLeading) {
                if let url = item.artworkURL {
                    AsyncImage(url: url) { phase in
                        if case .success(let img) = phase {
                            img.resizable().scaledToFill()
                        } else {
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(Color.white.opacity(0.08))
                        }
                    }
                    .aspectRatio(1, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                } else {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(Color.white.opacity(0.08))
                        .aspectRatio(1, contentMode: .fit)
                        .overlay(Image(systemName: "music.note.list").font(.largeTitle).foregroundStyle(.secondary))
                }

                Image(systemName: "play.circle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(.white.opacity(0.9), .black.opacity(0.45))
                    .padding(8)
            }
            Text(item.title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
            if !item.subtitle.isEmpty {
                Text(item.subtitle)
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.58))
                    .lineLimit(1)
            }
        }
    }
}

// MARK: - Local Music

public struct LocalMusicView: View {
    @Bindable var engine: BitChordAudioEngine
    var library: BitChordLibraryStore
    var onOpenFiles: () -> Void
    var onPlayNow: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack {
                    Text("Local Music")
                        .font(.system(size: 32, weight: .bold))
                        .tracking(-0.4)
                    Spacer()
                    Button(action: onOpenFiles) {
                        Label("Add Files", systemImage: "square.and.arrow.up")
                    }
                    .buttonStyle(.bordered)
                    if !library.tracks.isEmpty {
                        Button {
                            engine.setQueue(library.tracks, startIndex: 0)
                            if !engine.isPlaying { engine.togglePlayPause() }
                            onPlayNow()
                        } label: {
                            Label("Play All", systemImage: "play.fill")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(keyRed)
                    }
                }

                VStack(spacing: 6) {
                    Image(systemName: "externaldrive.fill")
                        .font(.title2)
                        .foregroundStyle(.secondary)
                    Text("Select MP3, FLAC, ALAC, WAV, AIFF, or AAC files")
                        .font(.system(size: 14, weight: .medium))
                    Text("Decoded bit-exact through BitChord CoreAudio.")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(24)
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(style: StrokeStyle(lineWidth: 1, dash: [5]))
                        .foregroundStyle(Color.white.opacity(0.15))
                )
                .onTapGesture { onOpenFiles() }

                if library.tracks.isEmpty {
                    VStack(spacing: 6) {
                        Text("No local tracks yet")
                            .font(.headline)
                        Text("Use Add Files to import audio files into BitChord.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(32)
                    .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(library.tracks.enumerated()), id: \.element.id) { idx, track in
                            SearchTrackRow(track: track, onPlay: {
                                engine.setQueue(library.tracks, startIndex: idx)
                                if !engine.isPlaying { engine.togglePlayPause() }
                                onPlayNow()
                            }, onQueue: {
                                engine.enqueue(track)
                            })
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            Divider().opacity(0.15)
                        }
                    }
                    .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }
}

// MARK: - Stats

public struct StatsView: View {
    var stats: BitChordStatsStore
    @StateObject private var vm = StatsViewModel()

    public var body: some View {
        let summary = stats.summary(for: vm.window)
        let maxHour = max(1, summary.hourlyMinutes.max() ?? 1)

        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack {
                    Text("Listening Stats")
                        .font(.system(size: 32, weight: .bold))
                        .tracking(-0.4)
                    Spacer()
                    HStack(spacing: 4) {
                        ForEach(BitChordStatsWindow.allCases, id: \.self) { w in
                            Button {
                                vm.window = w
                            } label: {
                                Text(w.rawValue)
                                    .font(.system(size: 12, weight: .semibold))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(vm.window == w ? Color.white : Color.clear, in: Capsule())
                                    .foregroundStyle(vm.window == w ? Color.black : Color.white.opacity(0.7))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(4)
                    .background(Color.white.opacity(0.06), in: Capsule())
                    .overlay(Capsule().stroke(cardBorder, lineWidth: 1))

                    if !stats.history.isEmpty {
                        Button {
                            stats.clear()
                        } label: {
                            Label("Reset", systemImage: "trash")
                                .font(.system(size: 12, weight: .semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(Color.white.opacity(0.06), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }

                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 4), spacing: 12) {
                    kpiCard(icon: "clock", label: "Listening Time", value: "\(summary.totalMinutes) min", sub: "\(summary.totalPlays) plays")
                    kpiCard(icon: "music.note", label: "Unique Songs", value: "\(summary.uniqueTracks)", sub: "Tracks heard")
                    kpiCard(icon: "person.2", label: "Unique Artists", value: "\(summary.uniqueArtists)", sub: "Artists explored")
                    kpiCard(icon: "sparkles", label: "Listening Vibe", value: summary.timePersona, sub: summary.peakHour.map { "Peak at \($0 % 12 == 0 ? 12 : $0 % 12) \($0 >= 12 ? "PM" : "AM")" } ?? "Peak at —")
                }

                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Label("Time of Day", systemImage: "chart.bar")
                            .font(.system(size: 16, weight: .semibold))
                        Spacer()
                        Text("Minutes by hour")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    HStack(alignment: .bottom, spacing: 6) {
                        ForEach(0..<24, id: \.self) { hr in
                            let mins = summary.hourlyMinutes[hr]
                            let frac = mins > 0 ? max(0.1, Double(mins) / Double(maxHour)) : 0.06
                            VStack(spacing: 4) {
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(mins > 0 ? keyRed.opacity(0.85) : Color.white.opacity(0.09))
                                    .frame(height: max(6, CGFloat(frac) * 100))
                                if hr % 6 == 0 {
                                    Text("\(hr)h")
                                        .font(.system(size: 10))
                                        .foregroundStyle(.secondary)
                                } else {
                                    Text(" ").font(.system(size: 10))
                                }
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                    .frame(height: 124, alignment: .bottom)
                }
                .padding(18)
                .background(cardBG, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(cardBorder, lineWidth: 1))

                if summary.totalPlays > 0 {
                    HStack(alignment: .top, spacing: 16) {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Top Artists")
                                .font(.system(size: 16, weight: .semibold))
                            ForEach(Array(summary.topArtists.prefix(6).enumerated()), id: \.offset) { idx, item in
                                HStack {
                                    Text("\(idx + 1)").foregroundStyle(.secondary).frame(width: 20, alignment: .trailing)
                                    Text(item.artist).lineLimit(1)
                                    Spacer()
                                    Text("\(item.plays) plays · \(item.minutes)m")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(10)
                                .background(Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))
                            }
                        }
                        .padding(18)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(cardBG, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(cardBorder, lineWidth: 1))

                        VStack(alignment: .leading, spacing: 10) {
                            Text("Top Songs")
                                .font(.system(size: 16, weight: .semibold))
                            ForEach(Array(summary.topTracks.prefix(6).enumerated()), id: \.offset) { idx, item in
                                HStack {
                                    Text("\(idx + 1)").foregroundStyle(.secondary).frame(width: 20, alignment: .trailing)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(item.title).lineLimit(1)
                                        Text(item.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                    Spacer()
                                    Text("\(item.plays) plays · \(item.minutes)m")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(10)
                                .background(Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))
                            }
                        }
                        .padding(18)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(cardBG, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(cardBorder, lineWidth: 1))
                    }
                }

                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 8) {
                                Image(systemName: "heart.circle.fill")
                                    .foregroundStyle(keyRed)
                                Text("User-Centric Singer Budget")
                                    .font(.system(size: 16, weight: .semibold))
                                Text("100% Direct · 0% Platform Cut")
                                    .font(.system(size: 10, weight: .semibold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Color.green.opacity(0.18), in: Capsule())
                                    .foregroundStyle(Color.green)
                            }
                            Text("Unlike pro-rata streaming pools, your monthly budget splits strictly among the singers you actually listened to.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        HStack(spacing: 6) {
                            ForEach(["INR", "USD"], id: \.self) { cur in
                                Button {
                                    vm.currency = cur
                                    vm.budgetAmount = cur == "INR" ? 199 : 5
                                } label: {
                                    Text(cur == "INR" ? "₹ INR" : "$ USD")
                                        .font(.system(size: 11, weight: .semibold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(vm.currency == cur ? Color.white : Color.clear, in: Capsule())
                                        .foregroundStyle(vm.currency == cur ? .black : .white.opacity(0.7))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(3)
                        .background(Color.white.opacity(0.06), in: Capsule())
                        TextField("199", value: $vm.budgetAmount, format: .number)
                            .textFieldStyle(.roundedBorder)
                            .frame(width: 72)
                    }

                    if summary.topArtists.isEmpty {
                        Text("Listen to songs in this window to see your direct singer payout breakdown.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        let totalWeight = max(1, summary.topArtists.reduce(0) { $0 + max($1.minutes, $1.plays) })
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 10)], spacing: 10) {
                            ForEach(Array(summary.topArtists.prefix(6).enumerated()), id: \.offset) { _, a in
                                let share = Double(max(a.minutes, a.plays)) / Double(totalWeight)
                                let payout = vm.budgetAmount * share
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(a.artist).font(.system(size: 13, weight: .medium)).lineLimit(1)
                                        Text("\(Int((share * 100).rounded()))% of your listening")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Text(vm.currency == "INR" ? "₹\(Int(payout.rounded()))" : String(format: "$%.2f", payout))
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(keyRed)
                                }
                                .padding(10)
                                .background(Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))
                            }
                        }
                    }
                }
                .padding(18)
                .background(cardBG, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }

    private func kpiCard(icon: String, label: String, value: String, sub: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 13))
                    .foregroundStyle(.secondary)
                Text(label)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            Text(value)
                .font(.system(size: 22, weight: .bold))
                .lineLimit(1)
            Text(sub)
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
    }
}

// MARK: - Preferences Store & Addons / Settings

@MainActor
public final class BitChordPreferencesStore: ObservableObject {
    @Published public var searchQuery = ""
    @Published public var playFromAddons = true
    @Published public var directSourceStream = true
    @Published public var trackLengthToleranceSec = 5
    @Published public var addonTab = 0
    @Published public var beatportEnabled = true
    @Published public var beatportQuality = "FLAC Lossless"
    @Published public var amazonEnabled = true
    @Published public var amazonQuality = "FLAC Best Available"
    @Published public var muzoEnabled = true
    @Published public var muzoQuality = "Lossless (FLAC, up to 24-bit)"
    @Published public var youtubeAddonEnabled = true
    @Published public var youtubeAddonQuality = "256 kbps Opus"

    @Published public var discordConnected = false
    @Published public var discordRichPresence = true
    @Published public var spotifyCanvas = true
    @Published public var scrobbleClientId = ""
    @Published public var scrobbleClientHash = ""
    @Published public var scrobblePassphrase = ""

    @Published public var partyActive = false
    @Published public var partyCode = "BC-8429"
    @Published public var partyJoinCode = ""
    @Published public var partyDisplayName = ""
    @Published public var partyServer = ""
    @Published public var partyAutoplay = true
    @Published public var partyHostOnly = false

    @Published public var offlineCacheLimit = "2 GB"
    @Published public var downloadQuality = "Lossless FLAC"
    @Published public var wifiOnlyDownloads = false

    @Published public var autoplay = true
    @Published public var automix = true
    @Published public var gaplessPlayback = true
    @Published public var crossfadeEnabled = false
    @Published public var crossfadeSeconds: Double = 5
    @Published public var normalizeVolume = false
    @Published public var protectOutro = false

    @Published public var musicOnlyPlayback = true
    @Published public var excludeExplicit = false
    @Published public var hideVideoTracks = false
    @Published public var storefrontRegion = "India (IN)"

    @Published public var dynamicArtworkGlow = true
    @Published public var compactSidebar = false
    @Published public var showLyricsByDefault = true
    @Published public var reduceMotion = false

    @Published public var menuBarPlayer = true
    @Published public var globalMediaKeys = true
    @Published public var launchAtLogin = false
    @Published public var trackNotifications = true

    public init() {}

    public var enabledAddonsCount: Int {
        var count = 11
        if beatportEnabled { count += 1 }
        if amazonEnabled { count += 1 }
        if muzoEnabled { count += 1 }
        if youtubeAddonEnabled { count += 1 }
        return count
    }
}

private struct SettingsBackHeader: View {
    let title: String
    let subtitle: String?
    let onBack: () -> Void

    init(title: String, subtitle: String? = nil, onBack: @escaping () -> Void) {
        self.title = title
        self.subtitle = subtitle
        self.onBack = onBack
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Button(action: onBack) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.85))
                        .frame(width: 30, height: 30)
                        .background(Color.white.opacity(0.08), in: Circle())
                }
                .buttonStyle(.plain)

                Text(title)
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)
                    .foregroundStyle(.white)
            }
            if let subtitle {
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(.white.opacity(0.6))
            }
        }
    }
}

public struct AddonsView: View {
    var addonStore: BitChordAddonStore
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void
    @StateObject private var vm = AddonsViewModel()

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Addons", onBack: onBack)

                HStack(spacing: 4) {
                    addonTabButton(index: 0, icon: nil, title: "Installed (\(15 + addonStore.sources.count))")
                    addonTabButton(index: 1, icon: "storefront", title: "Extension Store (28)")
                    addonTabButton(index: 2, icon: "folder", title: "Repositories (2)")
                }
                .padding(4)
                .background(Color.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(cardBorder, lineWidth: 1))

                if prefs.addonTab == 0 {
                    installedTab
                } else if prefs.addonTab == 1 {
                    storeTab
                } else {
                    repositoriesTab
                }
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 780, alignment: .leading)
        }
    }

    private func addonTabButton(index: Int, icon: String?, title: String) -> some View {
        let active = prefs.addonTab == index
        return Button {
            prefs.addonTab = index
        } label: {
            HStack(spacing: 6) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 12))
                }
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .background(active ? keyRed : Color.clear, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .foregroundStyle(active ? .white : .white.opacity(0.75))
        }
        .buttonStyle(.plain)
    }

    private var installedTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(spacing: 0) {
                addonToggleRow(
                    title: "Play From Addons",
                    subtitle: "When an addon has a song, play it from there, in the best quality it offers. YouTube Music plays the rest.",
                    isOn: $prefs.playFromAddons
                )
                Divider().opacity(0.2)
                addonToggleRow(
                    title: "Direct Source Stream",
                    subtitle: "Wait for your addons before a song starts, so it plays from one from the first note. Off, a song starts on whichever answers first, and a better copy takes over mid-song.",
                    isOn: $prefs.directSourceStream
                )
                Divider().opacity(0.2)
                HStack {
                    Text("Track Length Tolerance")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.white)
                    Spacer()
                    Picker("", selection: $prefs.trackLengthToleranceSec) {
                        Text("3 s").tag(3)
                        Text("5 s (default)").tag(5)
                        Text("10 s").tag(10)
                        Text("15 s").tag(15)
                    }
                    .labelsHidden()
                    .frame(width: 140)
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 14)
            }
            .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

            Text("How far an addon's copy may run from the song's length and still count as the same recording. Larger accepts more matches; smaller is stricter. The default is 5 seconds. When a song plays from YouTube, the addons keep looking, and a lossless copy, or one clearly better than YouTube's, takes over. Upgrade Quality and Revert to Original in the song's menu do it by hand.")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.55))
                .padding(.horizontal, 4)

            Text("YOUR ADDONS")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.white.opacity(0.5))
                .padding(.top, 8)

            VStack(spacing: 0) {
                builtinAddonRow(
                    name: "Beatport",
                    domain: "bitchord-ext.local",
                    status: "Working · v1.0.2 · 14ms",
                    kindLabel: "Local JS sandbox extension",
                    healthy: true,
                    quality: $prefs.beatportQuality,
                    qualities: ["FLAC Lossless", "WAV 24-bit", "320 kbps AAC"],
                    enabled: $prefs.beatportEnabled
                )
                Divider().opacity(0.2)
                builtinAddonRow(
                    name: "Amazon Music",
                    domain: "bitchord-ext.local",
                    status: "Working · v2.3.21 · 15ms",
                    kindLabel: "Local JS sandbox extension",
                    healthy: true,
                    quality: $prefs.amazonQuality,
                    qualities: ["FLAC Best Available", "Ultra HD (24-bit)", "HD (16-bit)"],
                    enabled: $prefs.amazonEnabled
                )
                Divider().opacity(0.2)
                builtinAddonRow(
                    name: "Muzo Data",
                    domain: "bitchord-addon.local",
                    status: "Degraded · Slow (3.2s avg)",
                    kindLabel: "Outdated addon",
                    healthy: false,
                    quality: $prefs.muzoQuality,
                    qualities: ["Lossless (FLAC, up to 24-bit)", "320 kbps MP3"],
                    enabled: $prefs.muzoEnabled
                )
                Divider().opacity(0.2)
                builtinAddonRow(
                    name: "YouTube Music",
                    domain: "bitchord-ext.local",
                    status: "Working · v2.4.9 · 16ms",
                    kindLabel: "Local JS sandbox extension",
                    healthy: true,
                    quality: $prefs.youtubeAddonQuality,
                    qualities: ["256 kbps Opus", "160 kbps Opus"],
                    enabled: $prefs.youtubeAddonEnabled
                )

                ForEach(addonStore.sources) { source in
                    Divider().opacity(0.2)
                    HStack(spacing: 12) {
                        Circle()
                            .fill(source.lastHealthy == false ? Color.orange : Color.green)
                            .frame(width: 8, height: 8)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(source.name)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.white)
                            Text(source.urlString)
                                .font(.system(size: 11))
                                .foregroundStyle(.white.opacity(0.55))
                            if let ms = source.lastLatencyMs {
                                Text("Working · \(Int(ms.rounded()))ms")
                                    .font(.system(size: 11))
                                    .foregroundStyle(.white.opacity(0.5))
                            }
                        }
                        Spacer()
                        Button("Probe") {
                            Task { await addonStore.probeSource(id: source.id) }
                        }
                        .buttonStyle(.bordered)
                        Button(role: .destructive) {
                            addonStore.remove(id: source.id)
                        } label: {
                            Image(systemName: "trash")
                        }
                        .buttonStyle(.borderless)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 14)
                }
            }
            .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
        }
    }

    private func addonToggleRow(title: String, subtitle: String, isOn: Binding<Bool>) -> some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.white)
                Text(subtitle)
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.58))
            }
            Spacer()
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .tint(.green)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
    }

    private func builtinAddonRow(
        name: String,
        domain: String,
        status: String,
        kindLabel: String,
        healthy: Bool,
        quality: Binding<String>,
        qualities: [String],
        enabled: Binding<Bool>
    ) -> some View {
        HStack(spacing: 12) {
            Circle()
                .fill(healthy ? Color.green : Color.clear)
                .frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white)
                Text(domain)
                    .font(.system(size: 11))
                    .foregroundStyle(.white.opacity(0.5))
                Text(status)
                    .font(.system(size: 11))
                    .foregroundStyle(healthy ? .white.opacity(0.55) : Color.orange.opacity(0.85))
                Text(kindLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(.white.opacity(0.45))
            }
            Spacer()
            Picker("", selection: quality) {
                ForEach(qualities, id: \.self) { q in
                    Text(q).tag(q)
                }
            }
            .labelsHidden()
            .frame(width: 190)

            Image(systemName: "slider.horizontal.3")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.5))
            Image(systemName: "chevron.up")
                .font(.system(size: 11))
                .foregroundStyle(.white.opacity(0.45))
            Image(systemName: "chevron.down")
                .font(.system(size: 11))
                .foregroundStyle(.white.opacity(0.45))
            Image(systemName: "trash")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.45))

            Toggle("", isOn: enabled)
                .labelsHidden()
                .toggleStyle(.switch)
                .tint(.green)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
    }

    private var storeTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 12)], spacing: 12) {
                storeCard(name: "Qobuz Hi-Res", domain: "bitchord-ext.local", desc: "24-bit / 192 kHz FLAC studio masters", badge: "v1.4.0")
                storeCard(name: "Tidal Direct", domain: "bitchord-ext.local", desc: "FLAC & Dolby Atmos stream resolver", badge: "v2.1.0")
                storeCard(name: "Deezer FLAC", domain: "bitchord-ext.local", desc: "16-bit / 44.1 kHz lossless catalog", badge: "v1.8.2")
                storeCard(name: "JioSaavn HD", domain: "bitchord-ext.local", desc: "320 kbps AAC Indian regional catalog", badge: "v1.3.5")
            }
        }
    }

    private func storeCard(name: String, domain: String, desc: String, badge: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(name)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.white)
                Spacer()
                Text(badge)
                    .font(.system(size: 10, weight: .semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color.white.opacity(0.08), in: Capsule())
            }
            Text(desc)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.6))
            HStack {
                Text(domain)
                    .font(.system(size: 11))
                    .foregroundStyle(.white.opacity(0.45))
                Spacer()
                Button("Install") {
                    addonStore.addSource(name: name, urlString: "https://\(domain)")
                    prefs.addonTab = 0
                }
                .buttonStyle(.borderedProminent)
                .tint(keyRed)
            }
        }
        .padding(16)
        .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))
    }

    private var repositoriesTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("BitChord Official Extensions")
                            .font(.system(size: 14, weight: .semibold))
                        Text("Built-in verified JS sandbox extensions")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.5))
                    }
                    Spacer()
                    Text("Verified")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.green)
                }
                .padding(16)
                Divider().opacity(0.2)
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Community Lossless Index")
                            .font(.system(size: 14, weight: .semibold))
                        Text("Self-hosted Subsonic & Navidrome endpoints")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.5))
                    }
                    Spacer()
                    Text("Active")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.green)
                }
                .padding(16)
            }
            .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))

            VStack(alignment: .leading, spacing: 10) {
                Text("Add Custom Source URL")
                    .font(.system(size: 14, weight: .semibold))
                HStack(spacing: 8) {
                    TextField("Source Name", text: $vm.name)
                        .textFieldStyle(.roundedBorder)
                    TextField("https://example.com", text: $vm.urlString)
                        .textFieldStyle(.roundedBorder)
                    Button("Add") {
                        addonStore.addSource(name: vm.name, urlString: vm.urlString)
                        vm.name = ""
                        vm.urlString = ""
                        prefs.addonTab = 0
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(keyRed)
                    .disabled(URL(string: vm.urlString.trimmingCharacters(in: .whitespacesAndNewlines)) == nil)
                }
            }
            .padding(16)
            .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))
        }
    }
}

// MARK: - Settings Hub

public struct NativeSettingsView: View {
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    var addonStore: BitChordAddonStore
    @ObservedObject var prefs: BitChordPreferencesStore
    var onNavigate: (BitChordMacSection) -> Void

    public var body: some View {
        let q = prefs.searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Settings")
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.4)

                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.white.opacity(0.45))
                    TextField("Search settings", text: $prefs.searchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13))
                    if !prefs.searchQuery.isEmpty {
                        Button {
                            prefs.searchQuery = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.white.opacity(0.45))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Color.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(cardBorder, lineWidth: 1))

                if q.isEmpty || "account integrations youtube spotify discord".contains(q) || "listen together party".contains(q) {
                    Text("ACCOUNTS")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.48))
                        .padding(.top, 4)

                    VStack(spacing: 0) {
                        if q.isEmpty || "account integrations youtube spotify discord".contains(q) {
                            settingsHubRow(
                                icon: "person",
                                title: "Account & Integrations",
                                trailing: "YouTube Music, Spotify, Discord and more"
                            ) {
                                onNavigate(.accounts)
                            }
                            if q.isEmpty || "listen together party".contains(q) {
                                Divider().opacity(0.2)
                            }
                        }
                        if q.isEmpty || "listen together party".contains(q) {
                            settingsHubRow(
                                icon: "person.2",
                                title: "Listen Together",
                                trailing: prefs.partyActive ? "Active · \(prefs.partyCode)" : "Listen in sync with friends"
                            ) {
                                onNavigate(.listenTogether)
                            }
                        }
                    }
                    .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
                }

                VStack(spacing: 0) {
                    if q.isEmpty || "addons extensions lossless".contains(q) {
                        settingsHubRow(icon: "puzzlepiece.extension", title: "Addons", trailing: "\(prefs.enabledAddonsCount + addonStore.sources.count) on") {
                            onNavigate(.addons)
                        }
                        Divider().opacity(0.2)
                    }
                    if q.isEmpty || "downloads offline cache".contains(q) {
                        settingsHubRow(icon: "arrow.down.to.line", title: "Downloads", trailing: "Offline playback") {
                            onNavigate(.downloadsSettings)
                        }
                        Divider().opacity(0.2)
                    }
                    if q.isEmpty || "playback autoplay crossfade automix eq".contains(q) {
                        settingsHubRow(icon: "play.circle", title: "Playback", trailing: "Autoplay, crossfade, Automix") {
                            onNavigate(.playbackSettings)
                        }
                        Divider().opacity(0.2)
                    }
                    if q.isEmpty || "content preference music-only".contains(q) {
                        settingsHubRow(icon: "video", title: "Content Preference", trailing: "Music-only playback") {
                            onNavigate(.contentSettings)
                        }
                        Divider().opacity(0.2)
                    }
                    if q.isEmpty || "appearance theme artwork".contains(q) {
                        settingsHubRow(icon: "paintpalette", title: "Appearance", trailing: "Theme and artwork") {
                            onNavigate(.appearanceSettings)
                        }
                        Divider().opacity(0.2)
                    }
                    if q.isEmpty || "desktop menu bar".contains(q) {
                        settingsHubRow(icon: "desktopcomputer", title: "Desktop", trailing: "Menu bar") {
                            onNavigate(.desktopSettings)
                        }
                    }
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }

    private func settingsHubRow(icon: String, title: String, trailing: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white.opacity(0.65))
                    .frame(width: 24)
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.white)
                Spacer()
                Text(trailing)
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.5))
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.4))
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 15)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Cards & Rows

private struct RadioStationCard: View {
    let station: CuratedRadioStation
    let isCurrent: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(isCurrent ? Color.green : keyRed)
                            .frame(width: 8, height: 8)
                        Text(station.name)
                            .font(.headline)
                            .lineLimit(1)
                    }
                    Text(station.tagline)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Text(station.genre)
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                }
                Spacer()
                Image(systemName: isCurrent ? "waveform" : "play.circle.fill")
                    .font(.title2)
                    .foregroundStyle(keyRed)
            }
            .padding(14)
            .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

private struct TrackTileButton: View {
    let track: BitChordTrack
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: "music.note")
                    .font(.title3)
                    .frame(width: 36, height: 36)
                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(track.title).font(.body.weight(.medium)).lineLimit(1)
                    Text(track.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                Text(track.formatName)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            .padding(10)
            .background(cardBG, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(cardBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

private struct SearchTrackRow: View {
    let track: BitChordTrack
    let onPlay: () -> Void
    let onQueue: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            if let artURL = track.artworkURL {
                AsyncImage(url: artURL) { phase in
                    if case .success(let image) = phase {
                        image.resizable().scaledToFill()
                    } else {
                        Color.secondary.opacity(0.2)
                    }
                }
                .frame(width: 40, height: 40)
                .clipShape(RoundedRectangle(cornerRadius: 6))
            } else {
                Image(systemName: track.formatName == "STREAM" ? "dot.radiowaves.left.and.right" : "music.note")
                    .frame(width: 40, height: 40)
                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 6))
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(track.title).font(.body.weight(.medium)).lineLimit(1)
                Text(track.artist + (track.album.isEmpty ? "" : " · \(track.album)"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer()

            Text(track.formatName)
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)

            Button(action: onQueue) {
                Image(systemName: "text.badge.plus")
            }
            .buttonStyle(.borderless)
            .help("Add to Queue")

            Button(action: onPlay) {
                Image(systemName: "play.fill")
            }
            .buttonStyle(.borderedProminent)
            .tint(keyRed)
        }
        .padding(.vertical, 2)
    }
}

// MARK: - Spotify & Account Integrations

@MainActor
private final class SpotifyViewModel: ObservableObject {
    @Published var selectedPlaylist: SpotifyPlaylistInfo?
    @Published var playlistTracks: [BitChordTrack] = []
    @Published var isLoadingTracks = false
    @Published var tracksError: String?
}

public struct SpotifyView: View {
    @Bindable var engine: BitChordAudioEngine
    var accounts: BitChordAccountStore
    var onPlayNow: () -> Void
    @StateObject private var vm = SpotifyViewModel()

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .center, spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color(red: 0.11, green: 0.84, blue: 0.38).opacity(0.18))
                            .frame(width: 48, height: 48)
                        Image(systemName: "music.note.list")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(Color(red: 0.11, green: 0.84, blue: 0.38))
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Spotify")
                            .font(.system(size: 32, weight: .bold))
                        Text(accounts.spotifyConnected ? "Connected as \(accounts.spotifyUser?.name ?? "Spotify")" : "Sign in to view your playlists and Liked Songs")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if accounts.spotifyConnected {
                        Button("Refresh") {
                            Task { await accounts.refreshSpotifyWithBearer() }
                        }
                        .buttonStyle(.bordered)
                    } else {
                        #if os(macOS)
                        Button {
                            NativeWebAuthController.shared.openSpotifySignIn(accounts: accounts)
                        } label: {
                            Label("Sign In to Spotify", systemImage: "person.badge.plus")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.11, green: 0.84, blue: 0.38))
                        #endif
                    }
                }

                if !accounts.spotifyConnected {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Connect your Spotify account")
                            .font(.headline)
                        Text("Sign in to Spotify to load your playlists, Liked Songs, and match tracks to BitChord playback.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        #if os(macOS)
                        Button("Sign In with Spotify") {
                            NativeWebAuthController.shared.openSpotifySignIn(accounts: accounts)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.11, green: 0.84, blue: 0.38))
                        #endif
                    }
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))
                } else if let playlist = vm.selectedPlaylist {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Button {
                                vm.selectedPlaylist = nil
                                vm.playlistTracks = []
                            } label: {
                                Label("All Playlists", systemImage: "chevron.left")
                            }
                            .buttonStyle(.bordered)
                            Text(playlist.name)
                                .font(.title2.weight(.bold))
                            Spacer()
                        }

                        if vm.isLoadingTracks {
                            ProgressView("Loading tracks…")
                                .padding(.vertical, 24)
                        } else if let err = vm.tracksError {
                            Text(err).foregroundStyle(.red)
                        } else {
                            ForEach(vm.playlistTracks) { track in
                                SearchTrackRow(track: track, onPlay: {
                                    playCatalogMatch(track, engine: engine, onPlayNow: onPlayNow)
                                }, onQueue: {
                                    Task {
                                        let hits = await BitChordSearchService.searchCatalog(query: "\(track.title) \(track.artist)", limit: 1)
                                        if let first = hits.first { engine.enqueue(first) }
                                    }
                                })
                                Divider().opacity(0.2)
                            }
                        }
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), spacing: 14)], spacing: 14) {
                        ForEach(accounts.spotifyPlaylists) { playlist in
                            Button {
                                vm.selectedPlaylist = playlist
                                vm.isLoadingTracks = true
                                vm.tracksError = nil
                                Task {
                                    do {
                                        vm.playlistTracks = try await accounts.fetchSpotifyPlaylistTracks(playlistId: playlist.id)
                                    } catch {
                                        vm.tracksError = error.localizedDescription
                                    }
                                    vm.isLoadingTracks = false
                                }
                            } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    if let imgURL = playlist.imageURL {
                                        AsyncImage(url: imgURL) { phase in
                                            if case .success(let img) = phase {
                                                img.resizable().scaledToFill()
                                            } else {
                                                Color.white.opacity(0.08)
                                            }
                                        }
                                        .frame(height: 150)
                                        .frame(maxWidth: .infinity)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    } else {
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .fill(Color.white.opacity(0.08))
                                            .frame(height: 150)
                                            .overlay(Image(systemName: "music.note.list").font(.largeTitle).foregroundStyle(.secondary))
                                    }
                                    Text(playlist.name)
                                        .font(.headline)
                                        .lineLimit(1)
                                    Text(playlist.owner ?? "Spotify")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                .padding(12)
                                .background(cardBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(cardBorder, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(28)
            .padding(.bottom, 76)
        }
    }
}

public struct AccountIntegrationsView: View {
    var accounts: BitChordAccountStore
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void
    var onNavigate: (BitChordMacSection) -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Account & Integrations", onBack: onBack)

                VStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 14) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .fill(Color(red: 1.0, green: 0.0, blue: 0.2))
                                    .frame(width: 30, height: 30)
                                Image(systemName: "play.circle.fill")
                                    .font(.system(size: 16))
                                    .foregroundStyle(.white)
                            }
                            Text("YouTube Music")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                            Spacer()
                            if accounts.ytConnected {
                                Text(accounts.ytActiveChannel?.name ?? "Connected")
                                    .font(.system(size: 13))
                                    .foregroundStyle(.white.opacity(0.6))
                            } else {
                                #if os(macOS)
                                Button("Continue with Google") {
                                    NativeWebAuthController.shared.openYouTubeSignIn(accounts: accounts, addSession: false)
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(keyRed)
                                #endif
                            }
                        }

                        if accounts.ytConnected, let channel = accounts.ytActiveChannel {
                            HStack(spacing: 12) {
                                if let avatarURL = channel.avatarURL {
                                    AsyncImage(url: avatarURL) { phase in
                                        if case .success(let img) = phase {
                                            img.resizable().scaledToFill()
                                        } else {
                                            Circle().fill(Color.white.opacity(0.1))
                                        }
                                    }
                                    .frame(width: 40, height: 40)
                                    .clipShape(Circle())
                                } else {
                                    Circle()
                                        .fill(Color.white.opacity(0.1))
                                        .frame(width: 40, height: 40)
                                        .overlay(Text(String(channel.name.prefix(1))).font(.headline))
                                }

                                VStack(alignment: .leading, spacing: 2) {
                                    Text(channel.name)
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(.white)
                                    if let handle = channel.handle, !handle.isEmpty {
                                        Text(handle)
                                            .font(.system(size: 12))
                                            .foregroundStyle(.white.opacity(0.55))
                                    }
                                }
                                Spacer()
                                HStack(spacing: 6) {
                                    accountQuickPill("Playlists") { onNavigate(.allPlaylists) }
                                    accountQuickPill("History") { onNavigate(.recentlyPlayed) }
                                    accountQuickPill("Stats") { onNavigate(.stats) }
                                }
                            }
                            .padding(.top, 2)
                        }
                    }
                    .padding(18)

                    Divider().opacity(0.2)

                    HStack(spacing: 14) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(Color(red: 0.11, green: 0.84, blue: 0.38))
                                .frame(width: 30, height: 30)
                            Image(systemName: "waveform.circle.fill")
                                .font(.system(size: 16))
                                .foregroundStyle(.white)
                        }
                        Text("Spotify")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white)
                        Spacer()
                        if accounts.spotifyConnected {
                            Text("Signed in as \(accounts.spotifyUser?.name ?? "Spotify")")
                                .font(.system(size: 12))
                                .foregroundStyle(.white.opacity(0.55))
                            Button {
                                accounts.disconnectSpotify()
                            } label: {
                                Text("Disconnect")
                                    .font(.system(size: 12, weight: .semibold))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 5)
                                    .background(Color.white.opacity(0.1), in: Capsule())
                                    .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                        } else {
                            #if os(macOS)
                            Button("Sign In") {
                                NativeWebAuthController.shared.openSpotifySignIn(accounts: accounts)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(Color(red: 0.11, green: 0.84, blue: 0.38))
                            #endif
                        }
                    }
                    .padding(18)

                    Divider().opacity(0.2)

                    Button {
                        prefs.discordConnected.toggle()
                    } label: {
                        HStack(spacing: 14) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .fill(Color(red: 0.35, green: 0.4, blue: 0.95))
                                    .frame(width: 30, height: 30)
                                Image(systemName: "gamecontroller.fill")
                                    .font(.system(size: 14))
                                    .foregroundStyle(.white)
                            }
                            Text("Discord")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                            Spacer()
                            Text(prefs.discordConnected ? "Connected · Rich Presence On" : "Not connected")
                                .font(.system(size: 12))
                                .foregroundStyle(prefs.discordConnected ? .green : .white.opacity(0.55))
                            Image(systemName: "chevron.right")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.white.opacity(0.4))
                        }
                        .padding(18)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

                VStack(spacing: 0) {
                    integrationToggleRow(
                        icon: "clock.arrow.circlepath",
                        title: "Share Listening Activity to YouTube",
                        subtitle: "Songs you play here go to your YouTube Music history and shape its recommendations.",
                        isOn: Binding(
                            get: { accounts.ytShareHistory },
                            set: { accounts.ytShareHistory = $0 }
                        )
                    )
                    Divider().opacity(0.2)
                    integrationToggleRow(
                        icon: "sparkles",
                        title: "YouTube Premium Audio",
                        subtitle: "I have Premium: stream the higher-quality ~256 kbps Opus instead of the standard 160 kbps. Applies from the next song.",
                        isOn: Binding(
                            get: { accounts.ytPremiumAudio },
                            set: { accounts.ytPremiumAudio = $0 }
                        )
                    )
                    Divider().opacity(0.2)
                    integrationToggleRow(
                        icon: "film",
                        title: "Spotify Canvas",
                        subtitle: "Spotify's looping clip behind the lyrics. Not on metered connections or with reduced motion.",
                        isOn: $prefs.spotifyCanvas
                    )
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

                Text("Scrobbling")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.white.opacity(0.75))
                    .padding(.top, 4)

                VStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 14) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(Color(red: 0.85, green: 0.12, blue: 0.18))
                                    .frame(width: 28, height: 28)
                                Text("as")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Last.fm Scrobbling")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.white)
                                Text("Send Now Playing and scrobbles to your Last.fm profile.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(.white.opacity(0.55))
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { accounts.lastfmEnabled },
                                set: { accounts.lastfmEnabled = $0 }
                            ))
                            .labelsHidden()
                            .toggleStyle(.switch)
                            .tint(.green)
                        }

                        VStack(spacing: 10) {
                            HStack(spacing: 10) {
                                TextField("Last.fm Client Key", text: $prefs.scrobbleClientId)
                                    .textFieldStyle(.plain)
                                    .font(.system(size: 12))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 9)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                                TextField("Last.fm Client Secret", text: $prefs.scrobbleClientHash)
                                    .textFieldStyle(.plain)
                                    .font(.system(size: 12))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 9)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                            }
                            HStack(spacing: 10) {
                                TextField(
                                    "Last.fm Username",
                                    text: Binding(
                                        get: { accounts.lastfmUsername },
                                        set: { accounts.lastfmUsername = $0 }
                                    )
                                )
                                .textFieldStyle(.plain)
                                .font(.system(size: 12))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))

                                SecureField("Passphrase", text: $prefs.scrobblePassphrase)
                                    .textFieldStyle(.plain)
                                    .font(.system(size: 12))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 9)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))

                                Button {
                                    accounts.lastfmEnabled = true
                                } label: {
                                    Text(accounts.lastfmEnabled && !accounts.lastfmUsername.isEmpty ? "Connected" : "Connect")
                                        .font(.system(size: 12, weight: .semibold))
                                        .padding(.horizontal, 18)
                                        .padding(.vertical, 8)
                                        .background(keyRed, in: Capsule())
                                        .foregroundStyle(.white)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(18)

                    Divider().opacity(0.2)

                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 14) {
                            Image(systemName: "dot.radiowaves.left.and.right")
                                .font(.system(size: 16))
                                .foregroundStyle(.white.opacity(0.65))
                                .frame(width: 28)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("ListenBrainz Scrobbling")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.white)
                                Text("Open-source scrobbling to listenbrainz.org with your user token.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(.white.opacity(0.55))
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { accounts.listenbrainzEnabled },
                                set: { accounts.listenbrainzEnabled = $0 }
                            ))
                            .labelsHidden()
                            .toggleStyle(.switch)
                            .tint(.green)
                        }

                        if accounts.listenbrainzEnabled {
                            SecureField(
                                "ListenBrainz User Token",
                                text: Binding(
                                    get: { accounts.listenbrainzToken },
                                    set: { accounts.listenbrainzToken = $0 }
                                )
                            )
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                    .padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }

    private func accountQuickPill(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(Color.white.opacity(0.09), in: Capsule())
                .foregroundStyle(.white)
        }
        .buttonStyle(.plain)
    }

    private func integrationToggleRow(icon: String, title: String, subtitle: String, isOn: Binding<Bool>) -> some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.system(size: 16))
                .foregroundStyle(.white.opacity(0.6))
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.white)
                Text(subtitle)
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.55))
            }
            Spacer()
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .tint(.green)
        }
        .padding(18)
    }
}

// MARK: - Listen Together

public struct ListenTogetherView: View {
    var accounts: BitChordAccountStore
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(
                    title: "Listen Together",
                    subtitle: "Listen to the same music at the same moment with up to five devices. Anyone in the party can play, pause and skip.",
                    onBack: onBack
                )

                VStack(spacing: 0) {
                    if prefs.partyActive {
                        VStack(alignment: .leading, spacing: 14) {
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text("Party Active · \(prefs.partyCode)")
                                        .font(.system(size: 16, weight: .bold))
                                        .foregroundStyle(.white)
                                    Text("1 of 5 devices connected")
                                        .font(.system(size: 12))
                                        .foregroundStyle(.white.opacity(0.6))
                                }
                                Spacer()
                                Button {
                                    #if os(macOS)
                                    NSPasteboard.general.clearContents()
                                    NSPasteboard.general.setString("bitchord://party/\(prefs.partyCode)", forType: .string)
                                    #endif
                                } label: {
                                    Label("Copy Invite Link", systemImage: "link")
                                        .font(.system(size: 12, weight: .semibold))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                        .background(Color.white.opacity(0.1), in: Capsule())
                                        .foregroundStyle(.white)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    prefs.partyActive = false
                                } label: {
                                    Text("Leave Party")
                                        .font(.system(size: 12, weight: .semibold))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 6)
                                        .background(keyRed, in: Capsule())
                                        .foregroundStyle(.white)
                                }
                                .buttonStyle(.plain)
                            }

                            Divider().opacity(0.2)

                            Toggle("AutoPlay related tracks", isOn: $prefs.partyAutoplay)
                                .toggleStyle(.switch)
                                .tint(.green)
                            Toggle("Only I control the music", isOn: $prefs.partyHostOnly)
                                .toggleStyle(.switch)
                                .tint(.green)
                        }
                        .padding(18)
                    } else {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("Start a Party")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.white)
                                Text("Whatever you're playing comes with you.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(.white.opacity(0.55))
                            }
                            Spacer()
                            Button {
                                prefs.partyCode = "BC-\(Int.random(in: 1000...9999))"
                                prefs.partyActive = true
                            } label: {
                                Text("Start")
                                    .font(.system(size: 13, weight: .semibold))
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 7)
                                    .background(keyRed, in: Capsule())
                                    .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(18)

                        Divider().opacity(0.2)

                        HStack(spacing: 10) {
                            Text("Join with a Code")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.white)
                            Spacer()
                            TextField("ABC123", text: $prefs.partyJoinCode)
                                .textFieldStyle(.plain)
                                .font(.system(size: 12, design: .monospaced))
                                .multilineTextAlignment(.center)
                                .frame(width: 100)
                                .padding(.vertical, 7)
                                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))

                            Button {
                                let code = prefs.partyJoinCode.trimmingCharacters(in: .whitespacesAndNewlines)
                                if !code.isEmpty {
                                    prefs.partyCode = code.uppercased()
                                    prefs.partyActive = true
                                }
                            } label: {
                                Text("Join")
                                    .font(.system(size: 13, weight: .semibold))
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 7)
                                    .background(keyRed.opacity(prefs.partyJoinCode.isEmpty ? 0.45 : 1), in: Capsule())
                                    .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(18)
                    }
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

                Text("YOU")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.5))
                    .padding(.top, 4)

                VStack(spacing: 0) {
                    HStack {
                        Text("Name in parties")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(.white)
                        Spacer()
                        TextField(accounts.ytActiveChannel?.name ?? "Your YouTube name", text: $prefs.partyDisplayName)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .frame(width: 220)
                            .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                    }
                    .padding(18)

                    Divider().opacity(0.2)

                    HStack {
                        Text("Party server")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(.white)
                        Spacer()
                        TextField("BitChord's server", text: $prefs.partyServer)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .frame(width: 220)
                            .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                    }
                    .padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

                Text("Leave the server empty to use BitChord's. Anyone joining your party uses the server it's on.")
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.55))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}

// MARK: - Additional Settings Subpages

public struct DownloadsSettingsView: View {
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Downloads", subtitle: "Manage offline playback cache and download quality.", onBack: onBack)

                VStack(spacing: 0) {
                    HStack {
                        Text("Download Quality")
                            .font(.system(size: 14, weight: .medium))
                        Spacer()
                        Picker("", selection: $prefs.downloadQuality) {
                            Text("Lossless FLAC").tag("Lossless FLAC")
                            Text("256 kbps Opus").tag("256 kbps Opus")
                            Text("160 kbps Opus").tag("160 kbps Opus")
                        }
                        .labelsHidden()
                        .frame(width: 170)
                    }
                    .padding(18)
                    Divider().opacity(0.2)
                    HStack {
                        Text("Offline Cache Limit")
                            .font(.system(size: 14, weight: .medium))
                        Spacer()
                        Picker("", selection: $prefs.offlineCacheLimit) {
                            Text("512 MB").tag("512 MB")
                            Text("2 GB").tag("2 GB")
                            Text("8 GB").tag("8 GB")
                            Text("Unlimited").tag("Unlimited")
                        }
                        .labelsHidden()
                        .frame(width: 140)
                    }
                    .padding(18)
                    Divider().opacity(0.2)
                    Toggle("Download over Wi-Fi only", isOn: $prefs.wifiOnlyDownloads)
                        .toggleStyle(.switch)
                        .tint(.green)
                        .padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}

public struct PlaybackSettingsView: View {
    @Bindable var engine: BitChordAudioEngine
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Playback", subtitle: "Autoplay, crossfade, Automix, and CoreAudio output.", onBack: onBack)

                VStack(spacing: 0) {
                    Toggle("Autoplay related songs", isOn: $prefs.autoplay)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Automix seamless transitions", isOn: $prefs.automix)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Gapless Playback", isOn: $prefs.gaplessPlayback)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    VStack(alignment: .leading, spacing: 10) {
                        Toggle("Crossfade between tracks", isOn: $prefs.crossfadeEnabled)
                            .toggleStyle(.switch).tint(.green)
                        if prefs.crossfadeEnabled {
                            HStack {
                                Text("\(Int(prefs.crossfadeSeconds)) s")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                                Slider(value: $prefs.crossfadeSeconds, in: 1...12, step: 1)
                            }
                        }
                    }
                    .padding(18)
                    Divider().opacity(0.2)
                    Toggle("Normalize Volume", isOn: $prefs.normalizeVolume)
                        .toggleStyle(.switch).tint(.green).padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))

                Text("COREAUDIO ENGINE")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.5))

                VStack(spacing: 0) {
                    #if os(macOS)
                    Toggle(
                        "Exclusive Hog Mode",
                        isOn: Binding(
                            get: { engine.exclusiveMode },
                            set: { _ = engine.setExclusiveMode($0) }
                        )
                    )
                    .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    #endif
                    Toggle(
                        "Bauer Stereophonic Crossfeed",
                        isOn: Binding(
                            get: { engine.crossfeed },
                            set: { engine.setCrossfeed($0) }
                        )
                    )
                    .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    HStack {
                        Text("10-Band EQ Preset")
                            .font(.system(size: 14, weight: .medium))
                        Spacer()
                        Picker("", selection: Binding(
                            get: { engine.activeEQPreset.id },
                            set: { id in
                                switch id {
                                case EQPreset.airPodsPro2.id:
                                    engine.applyEQPreset(.airPodsPro2, enabled: true)
                                case EQPreset.airPodsMax.id:
                                    engine.applyEQPreset(.airPodsMax, enabled: true)
                                default:
                                    engine.applyEQPreset(.flat, enabled: false)
                                }
                            }
                        )) {
                            Text("Flat (Bypassed)").tag(EQPreset.flat.id)
                            Text(EQPreset.airPodsPro2.name).tag(EQPreset.airPodsPro2.id)
                            Text(EQPreset.airPodsMax.name).tag(EQPreset.airPodsMax.id)
                        }
                        .labelsHidden()
                        .frame(width: 170)
                    }
                    .padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}

public struct ContentPreferenceView: View {
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Content Preference", subtitle: "Control audio-only matching and regional storefront.", onBack: onBack)

                VStack(spacing: 0) {
                    Toggle("Music-only playback (prefer studio audio over music videos)", isOn: $prefs.musicOnlyPlayback)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Hide explicit tracks", isOn: $prefs.excludeExplicit)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    HStack {
                        Text("Storefront Region")
                            .font(.system(size: 14, weight: .medium))
                        Spacer()
                        Picker("", selection: $prefs.storefrontRegion) {
                            Text("India (IN)").tag("India (IN)")
                            Text("United States (US)").tag("United States (US)")
                            Text("United Kingdom (GB)").tag("United Kingdom (GB)")
                            Text("Global").tag("Global")
                        }
                        .labelsHidden()
                        .frame(width: 170)
                    }
                    .padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}

public struct AppearanceSettingsView: View {
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Appearance", subtitle: "Theme, artwork glow, and Now Playing presentation.", onBack: onBack)

                VStack(spacing: 0) {
                    Toggle("Dynamic Artwork Glow in Now Playing", isOn: $prefs.dynamicArtworkGlow)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Show Lyrics Panel by default", isOn: $prefs.showLyricsByDefault)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Reduce Motion", isOn: $prefs.reduceMotion)
                        .toggleStyle(.switch).tint(.green).padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}

public struct DesktopSettingsView: View {
    @ObservedObject var prefs: BitChordPreferencesStore
    var onBack: () -> Void

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SettingsBackHeader(title: "Desktop", subtitle: "Menu bar controls, media keys, and macOS behavior.", onBack: onBack)

                VStack(spacing: 0) {
                    Toggle("Show BitChord in Menu Bar", isOn: $prefs.menuBarPlayer)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Global Media Keys", isOn: $prefs.globalMediaKeys)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Track Change Notifications", isOn: $prefs.trackNotifications)
                        .toggleStyle(.switch).tint(.green).padding(18)
                    Divider().opacity(0.2)
                    Toggle("Launch at Login", isOn: $prefs.launchAtLogin)
                        .toggleStyle(.switch).tint(.green).padding(18)
                }
                .background(cardBG, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(cardBorder, lineWidth: 1))
            }
            .padding(28)
            .padding(.bottom, 76)
            .frame(maxWidth: 740, alignment: .leading)
        }
    }
}
#endif
