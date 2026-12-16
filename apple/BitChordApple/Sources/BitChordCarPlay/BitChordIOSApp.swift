import BitChordAppleUI
import BitChordCore
import SwiftUI

@MainActor
public final class BitChordSharedPlayback {
    public static let shared = BitChordSharedPlayback()
    public let engine = BitChordAudioEngine()
    public let library = BitChordLibraryStore()

    private init() {
        BitChordNowPlayingController.shared.attach(to: engine)
    }
}

#if os(iOS)
public struct BitChordIOSRootView: View {
    @State private var showQuickJump = false
    private let shared = BitChordSharedPlayback.shared

    public init() {}

    public var body: some View {
        BitChordMacRootView(
            engine: shared.engine,
            showQuickJump: $showQuickJump
        )
        .onAppear {
            BitChordNowPlayingController.shared.attach(to: shared.engine)
        }
    }
}
#endif
