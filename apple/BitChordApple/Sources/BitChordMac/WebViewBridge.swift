#if os(macOS)
import BitChordCore
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WebKit

private final class BitChordSchemeHandler: NSObject, WKURLSchemeHandler, @unchecked Sendable {
    private let distDirectory: URL

    init(distDirectory: URL) {
        self.distDirectory = distDirectory
        super.init()
    }

    nonisolated func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        var relativePath = url.path
        if relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }
        if relativePath.isEmpty || relativePath == "index.html" {
            relativePath = "index.html"
        }

        var fileURL = distDirectory.appendingPathComponent(relativePath).standardizedFileURL
        let distPath = distDirectory.standardizedFileURL.path
        if !fileURL.path.hasPrefix(distPath) {
            urlSchemeTask.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }

        var isDir: ObjCBool = false
        if !FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDir) || isDir.boolValue {
            if fileURL.pathExtension.isEmpty {
                fileURL = distDirectory.appendingPathComponent("index.html")
            } else {
                let notFound = HTTPURLResponse(
                    url: url,
                    statusCode: 404,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "text/plain"]
                )!
                urlSchemeTask.didReceive(notFound)
                urlSchemeTask.didReceive(Data("Not Found".utf8))
                urlSchemeTask.didFinish()
                return
            }
        }

        do {
            let data = try Data(contentsOf: fileURL)
            let mimeType = Self.mimeType(for: fileURL.pathExtension)
            let response = HTTPURLResponse(
                url: url,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mimeType,
                    "Content-Length": "\(data.count)",
                    "Access-Control-Allow-Origin": "*",
                    "Cache-Control": "no-cache"
                ]
            )!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    nonisolated func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    nonisolated private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "wasm": return "application/wasm"
        default:
            if let ut = UTType(filenameExtension: ext), let mime = ut.preferredMIMEType {
                return mime
            }
            return "application/octet-stream"
        }
    }
}

public struct BitChordWebView: NSViewRepresentable {
    private let engine: BitChordAudioEngine
    private let initialURL: URL?

    public init(engine: BitChordAudioEngine, initialURL: URL? = nil) {
        self.engine = engine
        self.initialURL = initialURL
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator(engine: engine)
    }

    public func makeNSView(context: Context) -> WKWebView {
        Self.buildWebView(coordinator: context.coordinator, initialURL: initialURL)
    }

    @MainActor
    public static func makeAppKitWebView(
        engine: BitChordAudioEngine,
        initialURL: URL? = nil
    ) -> (webView: WKWebView, coordinator: Coordinator) {
        let coordinator = Coordinator(engine: engine)
        let webView = buildWebView(coordinator: coordinator, initialURL: initialURL)
        return (webView, coordinator)
    }

    @MainActor
    private static func buildWebView(coordinator: Coordinator, initialURL: URL?) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(coordinator, name: "bitchordBridge")
        config.userContentController.addUserScript(WKUserScript(
            source: Self.bridgeShimScript,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        ))
        config.mediaTypesRequiringUserActionForPlayback = []

        let distDir = Self.distDirectoryURL()
        if let distDir {
            config.setURLSchemeHandler(BitChordSchemeHandler(distDirectory: distDir), forURLScheme: "bitchord")
        }

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = coordinator
        coordinator.webView = webView

        if let initialURL {
            webView.load(URLRequest(url: initialURL))
        } else if distDir != nil, let appURL = URL(string: "bitchord://app/") {
            webView.load(URLRequest(url: appURL))
        } else if let devURL = URL(string: "http://localhost:5173") {
            webView.load(URLRequest(url: devURL))
        } else {
            webView.loadHTMLString(Self.fallbackHTML(message: "Could not locate web/app/dist or dev server."), baseURL: nil)
        }
        return webView
    }

    public func updateNSView(_ nsView: WKWebView, context: Context) {}

    private static func distDirectoryURL() -> URL? {
        let sourceRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()

        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let candidates = [
            Bundle.main.resourceURL?.appendingPathComponent("web"),
            sourceRoot.appendingPathComponent("web/app/dist"),
            cwd.appendingPathComponent("web/app/dist"),
            cwd.appendingPathComponent("../../web/app/dist").standardizedFileURL
        ]
        return candidates.compactMap { $0 }.first { dir in
            FileManager.default.fileExists(atPath: dir.appendingPathComponent("index.html").path)
        }
    }

    private static let bridgeShimScript = """
    (() => {
      if (window.__bitchordNativeBridgeInstalled) return;
      window.__bitchordNativeBridgeInstalled = true;

      const settingsKey = 'bitchord:nativeDesktopSettings';
      const savedPlaybackKey = 'bitchord:nativeSavedPlayback';
      const readJson = (k, fallback) => {
        try { const raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
      };
      const writeJson = (k, v) => {
        try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
      };

      window.bitchordDesktop = {
        platform: 'darwin',
        settings: {
          async get() { return readJson(settingsKey, { closeToTray: true }); },
          async set(change) {
            const next = { ...readJson(settingsKey, { closeToTray: true }), ...(change || {}) };
            writeJson(settingsKey, next);
            return next;
          }
        },
        playback: {
          async get() { return readJson(savedPlaybackKey, null); },
          async set(state) { writeJson(savedPlaybackKey, state); return state; },
          saveNow(state) { writeJson(savedPlaybackKey, state); },
          updateThumbar() {},
          updateNowPlaying() {},
          onThumbarAction() { return () => {}; },
          onRemoteSeek() { return () => {}; }
        },
        power: {
          async state() { return { onBattery: false, hidden: document.hidden }; },
          onChange() { return () => {}; }
        },
        deepLinks: {
          onAction() { return () => {}; }
        }
      };

      const pendingDirect = new Map();
      let seq = 0;

      window.__bitchordNativeCallback = (id, envelope) => {
        if (pendingDirect.has(id)) {
          const entry = pendingDirect.get(id);
          pendingDirect.delete(id);
          if (envelope && envelope.ok === false) {
            entry.reject(new Error(envelope.error?.message || 'Native bridge error'));
          } else {
            entry.resolve(envelope ? envelope.result : null);
          }
          return;
        }
        window.postMessage({
          channel: 'bitchord-bridge',
          protocol: 1,
          direction: 'to-page',
          id,
          ...(envelope || { ok: false, error: { code: 'internal', message: 'Empty bridge response' } })
        }, '*');
      };

      window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || data.channel !== 'bitchord-bridge' || data.direction !== 'to-extension') return;
        if (typeof data.id !== 'string' || typeof data.method !== 'string') return;
        try {
          window.webkit.messageHandlers.bitchordBridge.postMessage({
            id: data.id,
            method: data.method,
            params: data.params || {}
          });
        } catch (err) {
          window.postMessage({
            channel: 'bitchord-bridge',
            protocol: 1,
            direction: 'to-page',
            id: data.id,
            ok: false,
            error: { code: 'internal', message: String(err) }
          }, '*');
        }
      });

      window.bitchordNativeBridge = {
        call(method, params = {}) {
          return new Promise((resolve, reject) => {
            const id = 'nat_' + (++seq);
            pendingDirect.set(id, { resolve, reject });
            try {
              window.webkit.messageHandlers.bitchordBridge.postMessage({ id, method, params });
            } catch (err) {
              pendingDirect.delete(id);
              reject(err);
            }
          });
        }
      };
    })();
    """

    private static func fallbackHTML(message: String) -> String {
        """
        <!doctype html>
        <html>
          <head>
            <meta charset="utf-8" />
            <style>
              body {
                margin: 0;
                min-height: 100vh;
                display: grid;
                place-items: center;
                background: #141416;
                color: #f4f4f6;
                font-family: -apple-system, BlinkMacSystemFont, sans-serif;
              }
              .card {
                max-width: 480px;
                padding: 24px;
                border-radius: 14px;
                background: #1e1e22;
                border: 1px solid #2e2e34;
              }
              h2 { margin: 0 0 8px; font-size: 18px; }
              p { margin: 0; color: #a1a1aa; font-size: 13px; line-height: 1.5; }
            </style>
          </head>
          <body>
            <div class="card">
              <h2>BitChord Web View Unavailable</h2>
              <p>\(message)</p>
            </div>
          </body>
        </html>
        """
    }

    @MainActor
    public final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        private let engine: BitChordAudioEngine
        weak var webView: WKWebView?
        private let addonSourcesKey = "bitchord.mac.addonSources"

        init(engine: BitChordAudioEngine) {
            self.engine = engine
            super.init()
        }

        public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            webView.loadHTMLString(
                BitChordWebView.fallbackHTML(message: error.localizedDescription),
                baseURL: nil
            )
        }

        public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            webView.loadHTMLString(
                BitChordWebView.fallbackHTML(message: error.localizedDescription),
                baseURL: nil
            )
        }

        public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "bitchordBridge",
                  let body = message.body as? [String: Any],
                  let method = body["method"] as? String else {
                return
            }
            let requestId = body["id"] as? String ?? ""
            let params = body["params"] as? [String: Any] ?? [:]

            Task { @MainActor in
                let envelope = await self.handleBridgeCall(method: method, params: params)
                self.reply(id: requestId, envelope: envelope)
            }
        }

        private func ok(_ result: Any) -> [String: Any] {
            ["ok": true, "result": result]
        }

        private func err(_ code: String, _ message: String) -> [String: Any] {
            ["ok": false, "error": ["code": code, "message": message]]
        }

        private func performHttpFetch(params: [String: Any]) async -> [String: Any] {
            guard let urlStr = params["url"] as? String, let url = URL(string: urlStr) else {
                return err("internal", "Invalid URL")
            }
            var request = URLRequest(url: url)
            request.httpMethod = (params["method"] as? String ?? "GET").uppercased()
            request.timeoutInterval = 25
            if let headers = params["headers"] as? [String: String] {
                for (k, v) in headers {
                    request.setValue(v, forHTTPHeaderField: k)
                }
            }
            if request.value(forHTTPHeaderField: "User-Agent") == nil {
                request.setValue(
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    forHTTPHeaderField: "User-Agent"
                )
            }
            if let bodyStr = params["body"] as? String {
                if (params["bodyEncoding"] as? String) == "base64" {
                    request.httpBody = Data(base64Encoded: bodyStr)
                } else {
                    request.httpBody = bodyStr.data(using: .utf8)
                }
            }

            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                let http = response as? HTTPURLResponse
                var respHeaders: [String: String] = [:]
                if let all = http?.allHeaderFields {
                    for (k, v) in all {
                        respHeaders[String(describing: k).lowercased()] = String(describing: v)
                    }
                }
                let contentType = respHeaders["content-type"] ?? ""
                let isText = contentType.isEmpty
                    || contentType.contains("text/")
                    || contentType.contains("json")
                    || contentType.contains("xml")
                    || contentType.contains("javascript")
                let bodyText: String
                let encoding: String
                if isText, let utf8 = String(data: data, encoding: .utf8) {
                    bodyText = utf8
                    encoding = "text"
                } else {
                    bodyText = data.base64EncodedString()
                    encoding = "base64"
                }
                return ok([
                    "status": http?.statusCode ?? 200,
                    "headers": respHeaders,
                    "body": bodyText,
                    "bodyEncoding": encoding,
                    "url": http?.url?.absoluteString ?? urlStr
                ])
            } catch {
                return err("network", error.localizedDescription)
            }
        }

        private func handleBridgeCall(method: String, params: [String: Any]) async -> [String: Any] {
            switch method {
            case "ping":
                return ok([
                    "version": "2.0.0",
                    "protocol": 1,
                    "browser": "chromium",
                    "capabilities": ["yt", "addon", "lyrics", "audio"]
                ])

            case "yt.fetch", "lyrics.fetch", "webdav.request":
                return await performHttpFetch(params: params)

            case "addon.fetch":
                let res = await performHttpFetch(params: params)
                if let isOk = res["ok"] as? Bool, isOk, var result = res["result"] as? [String: Any] {
                    result["authed"] = false
                    return ok(result)
                }
                return res

            case "addon.checkAuth":
                return ok(["verified": false, "expiresAt": NSNull(), "problem": NSNull()])

            case "addon.loadSources":
                if let data = UserDefaults.standard.data(forKey: addonSourcesKey),
                   let arr = try? JSONSerialization.jsonObject(with: data) as? [Any] {
                    return ok(["sources": arr])
                }
                return ok(["sources": NSNull()])

            case "addon.saveSources":
                if let sources = params["sources"],
                   let data = try? JSONSerialization.data(withJSONObject: sources) {
                    UserDefaults.standard.set(data, forKey: addonSourcesKey)
                }
                return ok([:])

            case "addon.listPackages":
                return ok(["packages": []])

            case "lyrics.permissions":
                let origins = params["origins"] as? [String] ?? []
                return ok(["granted": origins])

            case "lyrics.requestPermissions":
                return ok([:])

            case "yt.authState", "yt.selectChannel", "yt.setConnected":
                return ok([
                    "browserSignedIn": false,
                    "connected": false,
                    "signedIn": false,
                    "accounts": [],
                    "active": NSNull(),
                    "problem": NSNull()
                ])

            case "spotify.authState", "spotify.setConnected":
                return ok([
                    "browserSignedIn": false,
                    "connected": false,
                    "signedIn": false,
                    "user": NSNull(),
                    "problem": NSNull()
                ])

            case "discord.state", "discord.disconnect", "discord.setEnabled":
                return ok([
                    "available": false,
                    "connected": false,
                    "enabled": false,
                    "user": NSNull(),
                    "gateway": "off",
                    "problem": NSNull()
                ])

            case "audio.status", "audio.restore":
                engine.refreshDeviceDiagnostics()
                return ok(audioStatusPayload())

            case "audio.listDevices":
                engine.refreshDeviceDiagnostics()
                return ok(["devices": [[
                    "deviceId": 0,
                    "deviceName": engine.diagnostics.deviceName,
                    "transportType": engine.diagnostics.isAirPods ? "bluetooth" : "built-in",
                    "isDefault": true,
                    "isBluetooth": engine.diagnostics.isAirPods,
                    "isAirPods": engine.diagnostics.isAirPods,
                    "supportedSampleRates": [44100, 48000, 96000, 192000]
                ]]])

            case "audio.setExclusiveMode":
                let enabled = params["enabled"] as? Bool ?? false
                _ = engine.setExclusiveMode(enabled)
                return ok(audioStatusPayload())

            case "audio.setSampleRate":
                engine.refreshDeviceDiagnostics(sourceRate: params["sampleRateHz"] as? Double)
                return ok(audioStatusPayload())

            case "audio.setNativeVolume":
                let vol = params["volume"] as? Double ?? engine.volume
                engine.setVolume(vol)
                return ok(nativePlaybackPayload())

            case "audio.setNativeEq":
                let eqEnabled = params["eqEnabled"] as? Bool ?? false
                let bands = params["eqBands"] as? [Double] ?? [Double](repeating: 0, count: 10)
                engine.applyEQBands(bands, enabled: eqEnabled)
                return ok(nativePlaybackPayload())

            case "audio.playNative":
                let title = params["title"] as? String ?? "Lossless Stream"
                let artist = params["artist"] as? String ?? "BitChord"
                let rate = params["sampleRateHz"] as? Double ?? 48000
                let duration = params["durationSec"] as? Double ?? 0
                let urlString = params["url"] as? String
                let track = BitChordTrack(
                    id: urlString ?? UUID().uuidString,
                    title: title,
                    artist: artist,
                    durationSec: duration,
                    sampleRateHz: rate,
                    bitDepth: 24,
                    formatName: "FLAC",
                    sourceName: "BitChordMac",
                    streamURL: urlString.flatMap(URL.init(string:))
                )
                engine.configureAudioGraph()
                engine.loadAndPrepare(track: track)
                if !engine.isPlaying { engine.togglePlayPause() }
                return ok(nativePlaybackPayload())

            case "audio.pauseNative", "audio.resumeNative":
                engine.togglePlayPause()
                return ok(nativePlaybackPayload())

            case "audio.seekNative":
                let pos = params["positionSec"] as? Double ?? 0
                engine.seek(to: pos)
                return ok(nativePlaybackPayload())

            case "audio.stopNative":
                engine.stop()
                return ok(nativePlaybackPayload())

            case "audio.playbackState":
                return ok(nativePlaybackPayload())

            case "audio.crossfade":
                let duration = params["durationSec"] as? Double ?? 3.0
                engine.scheduleEqualPowerCrossfade(durationSec: duration)
                return ok(["crossfading": engine.isCrossfading])

            default:
                return err("unsupported", "Unsupported bridge method: \(method)")
            }
        }

        private func audioStatusPayload() -> [String: Any] {
            [
                "supported": true,
                "platform": "darwin",
                "deviceId": 0,
                "deviceName": engine.diagnostics.deviceName,
                "transportType": engine.diagnostics.isAirPods ? "bluetooth" : "built-in",
                "isBluetooth": engine.diagnostics.isAirPods,
                "isAirPods": engine.diagnostics.isAirPods,
                "nominalSampleRateHz": engine.diagnostics.outputSampleRateHz,
                "supportedSampleRates": [44100, 48000, 96000, 192000],
                "exclusiveMode": engine.exclusiveMode,
                "hardwareVolume": NSNull(),
                "error": NSNull()
            ]
        }

        private func nativePlaybackPayload() -> [String: Any] {
            [
                "active": engine.currentTrack != nil,
                "playing": engine.isPlaying,
                "positionSec": engine.positionSec,
                "durationSec": engine.durationSec,
                "sampleRateHz": engine.currentTrack?.sampleRateHz ?? 48000,
                "channels": 2,
                "bitExact": engine.diagnostics.bitExact,
                "eqEnabled": engine.eqEnabled,
                "decoder": "ffmpeg-coreaudio",
                "error": NSNull()
            ]
        }

        private func reply(id: String, envelope: [String: Any]) {
            guard !id.isEmpty,
                  let data = try? JSONSerialization.data(withJSONObject: envelope),
                  let json = String(data: data, encoding: .utf8),
                  let escapedId = try? JSONSerialization.data(withJSONObject: id),
                  let idJson = String(data: escapedId, encoding: .utf8) else {
                return
            }
            webView?.evaluateJavaScript("window.__bitchordNativeCallback?.(\(idJson), \(json));", completionHandler: nil)
        }
    }
}
#endif
