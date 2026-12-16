#if os(iOS) && canImport(CarPlay)
import BitChordCore
import CarPlay
import UIKit

@MainActor
public final class BitChordCarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var interfaceController: CPInterfaceController?
    private var libraryTemplate: CPListTemplate?
    private var queueTemplate: CPListTemplate?
    private var coordinator: BitChordCarPlayCoordinator?

    public func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didConnect interfaceController: CPInterfaceController
    ) {
        self.interfaceController = interfaceController

        let engine = BitChordSharedPlayback.shared.engine
        let library = BitChordSharedPlayback.shared.library
        let coord = BitChordCarPlayCoordinator(engine: engine, library: library)
        self.coordinator = coord

        BitChordNowPlayingController.shared.attach(to: engine)

        let libTemplate = CPListTemplate(title: "Library", sections: buildCPSections(from: coord.librarySections(), isQueue: false))
        libTemplate.tabTitle = "Library"
        libTemplate.tabImage = UIImage(systemName: "music.note.house")

        let qTemplate = CPListTemplate(title: "Up Next", sections: buildCPSections(from: coord.queueSections(), isQueue: true))
        qTemplate.tabTitle = "Queue"
        qTemplate.tabImage = UIImage(systemName: "list.bullet")

        let nowPlaying = CPNowPlayingTemplate.shared
        nowPlaying.isUpNextButtonEnabled = true
        nowPlaying.isAlbumArtistButtonEnabled = false

        self.libraryTemplate = libTemplate
        self.queueTemplate = qTemplate

        let tabBar = CPTabBarTemplate(templates: [libTemplate, qTemplate, nowPlaying])
        interfaceController.setRootTemplate(tabBar, animated: true, completion: nil)
    }

    public func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didDisconnectInterfaceController interfaceController: CPInterfaceController
    ) {
        self.interfaceController = nil
        self.libraryTemplate = nil
        self.queueTemplate = nil
        self.coordinator = nil
    }

    public func refreshTemplates() {
        guard let coord = coordinator else { return }
        libraryTemplate?.updateSections(buildCPSections(from: coord.librarySections(), isQueue: false))
        queueTemplate?.updateSections(buildCPSections(from: coord.queueSections(), isQueue: true))
    }

    private func buildCPSections(from sections: [CarPlayBrowseSection], isQueue: Bool) -> [CPListSection] {
        sections.map { section in
            let cpItems = section.items.map { item -> CPListItem in
                let listItem = CPListItem(text: item.title, detailText: item.subtitle)
                listItem.isPlaying = isQueue && item.queueIndex == coordinator?.engine.currentQueueIndex
                listItem.handler = { [weak self] _, completion in
                    Task { @MainActor in
                        guard let self, let coord = self.coordinator else {
                            completion()
                            return
                        }
                        let played = isQueue
                            ? coord.selectQueueItem(item)
                            : coord.selectLibraryItem(item)
                        self.refreshTemplates()
                        if played {
                            self.interfaceController?.pushTemplate(
                                CPNowPlayingTemplate.shared,
                                animated: true,
                                completion: { _, _ in completion() }
                            )
                        } else {
                            completion()
                        }
                    }
                }
                return listItem
            }
            return CPListSection(items: cpItems, header: section.header, sectionIndexTitle: nil)
        }
    }
}
#endif
