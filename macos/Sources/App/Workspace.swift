import SwiftUI
import AppKit

/// 열린 저장소 창(=탭) 목록. macOS 기본 창 탭으로 여러 저장소·워크트리를 열어 두고 오간다.
/// 앱을 다시 켜면 지난번에 열어 둔 탭들을 복원한다.
@MainActor
final class Workspace {
    static let shared = Workspace()

    private static let tabsKey = "openTabs"
    private static let selectedKey = "selectedTab"
    private static let pinnedKey = "pinnedTabs"
    private final class Weak { weak var store: RepoStore?; init(_ s: RepoStore) { store = s } }
    private var stores: [Weak] = []
    var openRepositories: [RepoStore] { stores.compactMap(\.store).filter { $0.url != nil } }
    private var restoreTaken = false
    private var terminating = false
    var isTerminating: Bool { terminating }

    /// The tabs of the last window closed while Gitrochi keeps running, in their order (see closed(_:))
    fileprivate(set) var backgroundTabs: [BackgroundTab] = []
    /// Tabs closing in this turn of the run loop, and the repositories open before they started closing
    fileprivate var closingTabs: [BackgroundTab]?
    fileprivate var closingOrder: [URL] = []
    /// Windows still to attach while the background tabs open again
    fileprivate var restoreWindowsLeft = 0
    fileprivate struct Reveal {
        let path: String
        let action: ((RepoStore) -> Void)?
    }
    /// The tab the menu bar asked for, brought forward once it has opened
    fileprivate var revealing: Reveal?
    private let launchedAt = Date()

    /// 복원하느라 열어 달라고 한 뒤 아직 저장소 경로를 받지 못한 창 수
    private(set) var awaitingWindows = 0


    func expectWindow() { awaitingWindows += 1 }
    func windowArrived() { if awaitingWindows > 0 { awaitingWindows -= 1 } }

    // MARK: 창 묶기 — 실행할 때 깜빡임 없이 탭 복원

    /// 첫 창(복원 중에는 계속 이 탭이 보인다)
    private weak var hostWindow: NSWindow?
    private var duplicates = Set<ObjectIdentifier>()

    private var openWindow: (() -> Void)?
    func setWindowOpener(_ open: @escaping () -> Void) { openWindow = open }
    private var routeOpener: ((String) -> Void)?
    private var pendingRoutes: [AppRoute] = []
    private var requestedRoutes = Set<String>()
    private var routingStores = Set<ObjectIdentifier>()
    private var requestedSelection: String?
    /// Launched to open a folder or link: SwiftUI makes no window of its own then; the one ensureWindow opens a moment
    /// later is shown right away instead of waiting invisibly behind a splash
    private var openedByEvent = false
    var launchedByEvent: Bool { openedByEvent }
    func setRouteOpener(_ open: @escaping (String) -> Void) { routeOpener = open }

    func receive(_ url: URL) {
        do {
            let route = try url.isFileURL ? AppRoute(opening: url) : AppRoute(url: url)
            if RestoreState.shared.active, stores.isEmpty, hostWindow == nil { openedByEvent = true }
            requestedSelection = route.repo.path
            pendingRoutes.append(route)
            if let store = stores.compactMap(\.store).first(where: { $0.booted && $0.url?.resolvingSymlinksInPath().path == route.repo.path }) {
                Task { await applyPendingRoutes(to: store) }
            } else if let empty = stores.compactMap(\.store).first(where: { $0.booted && $0.url == nil && $0.loading == nil }) {
                // Reserve before scheduling: two links may arrive in the same run loop turn.
                empty.booted = false
                Task {
                    await empty.openInPlace(route.repo)
                    empty.booted = true
                    await applyPendingRoutes(to: empty)
                }
            } else if stores.compactMap(\.store).contains(where: { $0.booted }) {
                requestRouteWindow(route.repo.path)
            }
            // 첫 창이 아직 준비 중이면 RepoWindow.setUp 이 대기 중인 URL 을 받는다.
        } catch {
            // During launch the windows are still invisible behind the splash; a modal alert then would leave them so
            Task { @MainActor in
                while RestoreState.shared.active { try? await Task.sleep(for: .milliseconds(200)) }
                NSAlert(error: error).runModal()
            }
        }
    }

    func takeInitialRoute() -> AppRoute? { pendingRoutes.first }

    private func requestRouteWindow(_ path: String) {
        guard let routeOpener, requestedRoutes.insert(path).inserted else { return }
        expectWindow()
        routeOpener(path)
    }

    func applyPendingRoutes(to store: RepoStore) async {
        guard let path = store.url?.resolvingSymlinksInPath().path else { return }
        let key = ObjectIdentifier(store)
        guard routingStores.insert(key).inserted else { return }
        defer { routingStores.remove(key) }
        requestedRoutes.remove(path)
        var applied = false
        // Links arriving while a graph is generated stay queued for this same tab.
        while let index = pendingRoutes.firstIndex(where: { $0.repo.path == path }) {
            let route = pendingRoutes.remove(at: index)
            await store.applyAppRoute(route)
            applied = true
        }
        // During launch the windows are still hidden behind the splash; revealWindows shows this tab when it ends
        if applied, !RestoreState.shared.active {
            store.window?.tabGroup?.selectedWindow = store.window
            store.window?.makeKeyAndOrderFront(nil)
            NSApp.activate()
        }
        // 처음 읽는 동안 다른 저장소 링크가 도착했으면 나머지도 각 탭에서 연다.
        if let next = pendingRoutes.first {
            requestRouteWindow(next.repo.path)
        }
    }

    /// 저장소 창이 하나도 없으면 하나 연다(실행 직후 시스템이 첫 창을 건너뛰었을 때)
    func ensureWindow() {
        let any = hostWindow != nil || NSApp.windows.contains { $0.tabbingIdentifier == WindowTabbing.identifier }
        guard !any else { return }
        openWindow?()
    }

    /// A repository window is on screen (one still invisible behind the launch splash counts)
    var hasRepositoryWindow: Bool {
        NSApp.windows.contains { $0.tabbingIdentifier == WindowTabbing.identifier && $0.isVisible }
    }

    /// Selects the tab (other than except) already showing folder; false if there is none
    func bringForward(showing folder: URL, except: RepoStore) -> Bool {
        let path = folder.resolvingSymlinksInPath().path
        guard let other = stores.compactMap(\.store).first(where: { $0 !== except && $0.url?.resolvingSymlinksInPath().path == path }) else { return false }
        other.window?.tabGroup?.selectedWindow = other.window
        other.window?.makeKeyAndOrderFront(nil)
        return true
    }

    func isDuplicate(_ w: NSWindow?) -> Bool { w.map { duplicates.contains(ObjectIdentifier($0)) } ?? false }

    /// 창이 화면에 뜨기 전에 불린다.
    func attach(_ w: NSWindow) {
        RepositoryWindowLayout.configure(w)
        w.tabbingIdentifier = WindowTabbing.identifier
        w.tabbingMode = .preferred
        let launching = RestoreState.shared.active
        // after a launch by an opened folder or link the window is not hidden (see openedByEvent)
        if launching, !openedByEvent {
            // 스플래시가 떠 있는 동안 저장소 창은 보이지 않게 준비만 한다
            w.alphaValue = 0
            w.animationBehavior = .none
        }
        guard let host = hostWindow, host !== w else {
            hostWindow = w
            // 스플래시는 작업 창이 나타날 바로 그 자리 가운데에 띄운다(창 위치가 정해진 뒤)
            if launching, !openedByEvent { DispatchQueue.main.async { Splash.shared.show(centeredOn: w.frame) } }
            return
        }
        if awaitingWindows == 0 && Date().timeIntervalSince(launchedAt) < 1.5 && !restoreTaken {
            // 실행 직후 시스템이 하나 더 띄운 빈 창 — 보이지 않은 채로 닫는다
            duplicates.insert(ObjectIdentifier(w))
            w.alphaValue = 0
            DispatchQueue.main.async { w.close() }
            return
        }
        // The window joins the tab group on the next turn; until then keep it invisible so no separate window flashes up
        w.alphaValue = 0
        DispatchQueue.main.async {
            if host.tabbedWindows?.contains(w) != true { host.addTabbedWindow(w, ordered: .above) }
            if !launching {
                w.alphaValue = 1
                w.makeKeyAndOrderFront(nil)
                MainActor.assumeIsolated { self.backgroundWindowAttached() }
            }
        }
    }

    /// 스플래시를 끝내며 작업 창을 보여 준다: 마지막에 보던 탭(없으면 첫 탭)을 고르고 부드럽게 나타나게
    func revealWindows() {
        let windows = stores.compactMap { $0.store?.window } + [hostWindow].compactMap { $0 }
        let path = requestedSelection ?? UserDefaults.standard.string(forKey: Self.selectedKey)
        let target = stores.compactMap(\.store).first { $0.url?.resolvingSymlinksInPath().path == path }?.window ?? hostWindow
        for w in windows where w !== target {
            w.alphaValue = 1          // 뒤쪽 탭 — 선택되기 전엔 화면에 안 보인다
            w.animationBehavior = .default
        }
        guard let target else { Splash.shared.dismiss(revealing: nil); return }
        target.tabGroup?.selectedWindow = target
        target.makeKeyAndOrderFront(nil)
        // 스플래시는 늘 맨 위에 뜨지만, 준비하는 사이 다른 앱이 앞에 오면 창이 그 뒤에 숨는다.
        // 앱이 비활성이어도 창을 맨 앞으로 올리고(orderFrontRegardless) 활성화를 요청한다.
        target.orderFrontRegardless()
        NSApp.activate()
        target.animationBehavior = .default
        Splash.shared.dismiss(revealing: target)
    }

    /// 보고 있는 탭 기억(복원 중의 잠깐 선택은 기록하지 않음)
    func rememberSelected(_ store: RepoStore) {
        guard !RestoreState.shared.active, !terminating, let path = store.url?.path else { return }
        UserDefaults.standard.set(path, forKey: Self.selectedKey)
    }

    func detach(_ w: NSWindow) {
        duplicates.remove(ObjectIdentifier(w))
        if hostWindow === w {
            hostWindow = w.tabbedWindows?.first { $0 !== w }
                ?? NSApp.windows.first { $0 !== w && $0.tabbingIdentifier == WindowTabbing.identifier && $0.isVisible }
        }
    }

    private init() {
        NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.terminating = true }
        }
        TabMenuPin.shared.start()
    }

    func register(_ s: RepoStore) {
        stores.removeAll { $0.store == nil || $0.store === s }
        stores.append(Weak(s))
    }

    func unregister(_ s: RepoStore) {
        stores.removeAll { $0.store == nil || $0.store === s }
        persist()
    }

    func persist() {
        guard !terminating else { return }   // 종료하며 창이 닫히는 건 기록하지 않는다
        var seen = Set<String>()
        let paths = stores.compactMap { $0.store?.url?.path }.filter { seen.insert($0).inserted }
        UserDefaults.standard.set(paths, forKey: Self.tabsKey)
    }

    /// 첫 창만 한 번 받아 간다: 지난번 탭들의 경로. Later, a new window takes the tabs left in the background instead.
    func takeRestoreList() -> [URL] {
        guard !restoreTaken else { return takeBackgroundTabs() }
        restoreTaken = true
        let d = UserDefaults.standard
        var paths = d.stringArray(forKey: Self.tabsKey) ?? []
        if paths.isEmpty, let last = d.string(forKey: "lastRepository") { paths = [last] }
        let saved = Self.pinnedRestore(open: paths, pinned: d.stringArray(forKey: Self.pinnedKey))
        d.set(saved.pinned, forKey: Self.pinnedKey)
        paths = saved.restore
        var seen = Set<String>()
        return paths.filter { FileManager.default.fileExists(atPath: $0) && seen.insert($0).inserted }
            .map { URL(fileURLWithPath: $0, isDirectory: true) }
    }
}

// MARK: - Pinned tabs

extension Workspace {
    /// Which saved tabs open again at launch: the ones open when Gitrochi last saved its tabs that are pinned.
    /// `pinned` is nil until the first launch that knows about pinning; that launch pins every saved tab so nobody
    /// loses tabs on update. (Windows: pinnedRestore in entities/workspace/lib/pinned-tabs.ts)
    nonisolated static func pinnedRestore(open: [String], pinned: [String]?) -> (restore: [String], pinned: [String]) {
        let kept = pinned ?? open
        var restore: [String] = []
        for path in open where kept.contains(path) && !restore.contains(path) { restore.append(path) }
        return (restore, kept)
    }

    private var pinnedPaths: [String] {
        get { UserDefaults.standard.stringArray(forKey: Self.pinnedKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: Self.pinnedKey) }
    }

    /// Pins or unpins the tab's repository. A pin belongs to the repository: pinned tabs are the ones that open again
    /// at launch.
    func setPinned(_ store: RepoStore, _ on: Bool) {
        guard let path = store.url?.path else { return }
        pinnedPaths = pinnedPaths.filter { !RepoStore.samePath($0, path) } + (on ? [path] : [])
        showPin(store)
    }

    /// Marks a tab whose repository is pinned. The tab stays where it is: moving a window inside the system tab group
    /// leaves the tab bar's selection on another tab than the one shown, so only the next launch, which opens the
    /// pinned tabs alone, puts them together.
    func showPin(_ store: RepoStore) {
        let pinned = store.url.map { url in pinnedPaths.contains { RepoStore.samePath($0, url.path) } } ?? false
        store.tabPinned = pinned
        store.window?.tab.accessoryView = pinned ? Self.pinMark() : nil
    }

    /// The 12 pt pin beside a pinned tab's title, in the secondary tone: it says which tabs reopen, not a status
    private static func pinMark() -> NSView {
        let view = NSImageView(image: DesignSymbols.image("pin.fill") ?? NSImage())
        view.image?.isTemplate = true
        view.contentTintColor = .secondaryLabelColor
        view.imageScaling = .scaleProportionallyUpOrDown
        view.translatesAutoresizingMaskIntoConstraints = false
        view.widthAnchor.constraint(equalToConstant: 12).isActive = true
        view.heightAnchor.constraint(equalToConstant: 12).isActive = true
        view.setAccessibilityLabel(String(localized: "Pinned"))
        return view
    }
}

/// Adds Pin tab / Unpin tab to the system tab bar's context menu. AppKit builds that menu itself and offers no way to
/// extend it, so this waits for a menu to open and recognises it by the public action of its "Move Tab to New Window"
/// item; when AppKit changes the menu, the item simply doesn't appear.
@MainActor
private final class TabMenuPin: NSObject {
    static let shared = TabMenuPin()
    private var added: [NSMenuItem] = []
    private weak var window: NSWindow?

    func start() {
        NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated { self.opened(note.object as? NSMenu) }
        }
        NotificationCenter.default.addObserver(forName: NSMenu.didEndTrackingNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated { self.closed(note.object as? NSMenu) }
        }
    }

    private func opened(_ menu: NSMenu?) {
        guard let menu, added.isEmpty,
              let move = menu.items.first(where: { $0.action == #selector(NSWindow.moveTabToNewWindow(_:)) }) else { return }
        // AppKit points the menu's items at the tab that was clicked, which need not be the selected one
        let window = move.target as? NSWindow
        guard let window, let store = Workspace.shared.store(for: window), store.url != nil else { return }
        self.window = window
        let item = NSMenuItem(title: store.tabPinned ? String(localized: "Unpin tab") : String(localized: "Pin tab"),
                              action: #selector(toggle), keyEquivalent: "")
        item.target = self
        added = [item, .separator()]
        for (index, entry) in added.enumerated() { menu.insertItem(entry, at: index) }
    }

    private func closed(_ menu: NSMenu?) {
        guard let menu, !added.isEmpty else { return }
        // removed after the chosen item has run, which AppKit does after tracking ends
        let items = added
        added = []
        DispatchQueue.main.async { items.forEach { if $0.menu === menu { menu.removeItem($0) } } }
    }

    @objc private func toggle() {
        guard let window, let store = Workspace.shared.store(for: window) else { return }
        Workspace.shared.setPinned(store, !store.tabPinned)
    }
}

extension Workspace {
    /// The repository tab shown in this window
    func store(for window: NSWindow) -> RepoStore? {
        stores.compactMap(\.store).first { $0.window === window }
    }
}

// MARK: - Running in the menu bar (BackgroundMode)

extension Workspace {
    /// A tab closed with the last window while Gitrochi keeps running: its repository is listed in the menu bar and
    /// opens again from there, and its terminals keep running until it does
    struct BackgroundTab {
        let url: URL
        var terminals: [TerminalSession] = []
        var browsers: [BrowserSession] = []
        var layout: TerminalNode?
        var activeTerminal: UUID?
        var showTerminal = false
        /// A window was asked to open it
        var requested = false
    }

    /// What the menu bar lists as open: the tabs of the open windows, then the tabs left in the background
    var menuRepositories: [(url: URL, terminals: [TerminalSession])] {
        openRepositories.compactMap { store in store.url.map { ($0, store.terminals) } }
            + backgroundTabs.map { ($0.url, $0.terminals) }
    }

    /// Terminals that something runs in or that wait for input, open or in the background, that quitting ends: those the
    /// terminal host runs outlive it unless they are ended too
    func busyTerminalCount(hostedToo: Bool = false) -> Int {
        (openRepositories.flatMap(\.terminals) + backgroundTabs.flatMap(\.terminals)).filter { session in
            guard session.running, hostedToo || session.hostID == nil else { return false }
            let state = TerminalPanelLayout.tabActivity(agent: AgentCenter.shared.status(in: session)?.rawValue, shellBusy: session.busy)
            return state.busy || state.waiting
        }.count
    }

    /// A repository window (tab) closed. When the last one closes while Gitrochi keeps running, its tabs and their
    /// terminals stay in the background; otherwise the terminals end with the tab, as they always did. Which of the two
    /// is known once every tab of a closing window has closed, at the end of this turn of the run loop.
    func closed(_ store: RepoStore) {
        if BackgroundMode.keepRunning, !isTerminating {
            if closingTabs == nil {
                closingTabs = []
                closingOrder = openRepositories.compactMap(\.url)
                DispatchQueue.main.async { MainActor.assumeIsolated { self.settleClosing() } }
            }
            if let url = store.url {
                closingTabs?.append(BackgroundTab(url: url, terminals: store.terminals, browsers: store.browsers, layout: store.terminalLayout,
                                                  activeTerminal: store.activeTerminalID, showTerminal: store.showTerminal))
                store.releaseTerminals()
            }
        }
        unregister(store)
        store.close()
    }

    private func settleClosing() {
        guard let tabs = closingTabs else { return }
        closingTabs = nil
        let order = closingOrder
        closingOrder = []
        guard !hasRepositoryWindow, BackgroundMode.keepRunning, !isTerminating, !RestoreState.shared.active else {
            tabs.forEach { $0.terminals.forEach { $0.terminate() }; $0.browsers.forEach { $0.close() } }
            return
        }
        // the next window starts a tab group of its own rather than joining a closed one
        hostWindow = nil
        // only empty tabs closed (Home): nothing to keep, and the saved tabs stay as they are
        guard !tabs.isEmpty else { return }
        var kept: [BackgroundTab] = []
        for url in order + tabs.map(\.url) where !kept.contains(where: { $0.url == url }) {
            if let tab = tabs.first(where: { $0.url == url }) { kept.append(tab) }
        }
        backgroundTabs += kept
        // quitting from the menu bar and opening Gitrochi again brings these tabs back
        UserDefaults.standard.set(backgroundTabs.map(\.url.path), forKey: Self.tabsKey)
        BackgroundMode.shared.windowsClosed()
    }

    /// The tabs left in the background that no window was asked to open yet. The window taking them restores them as
    /// at launch; the tab the menu bar asked for comes forward once all of them have attached.
    func takeBackgroundTabs() -> [URL] {
        let urls = backgroundTabs.filter { !$0.requested }.map(\.url)
        for i in backgroundTabs.indices { backgroundTabs[i].requested = true }
        restoreWindowsLeft = max(0, urls.count - 1)
        return urls
    }

    /// A tab opened its repository: it takes back the terminals left running in the background, and comes forward if
    /// the menu bar asked for it
    func storeOpened(_ store: RepoStore) {
        guard let url = store.url else { return }
        if let i = backgroundTabs.firstIndex(where: { RepoStore.samePath($0.url.path, url.path) }) {
            let tab = backgroundTabs.remove(at: i)
            store.adoptTerminals(tab.terminals, browsers: tab.browsers, layout: tab.layout, active: tab.activeTerminal, shown: tab.showTerminal)
        }
        // and those the terminal host kept from an earlier run
        store.restoreHostTerminals()
        finishReveal()
    }

    /// Open Gitrochi: the windows come forward, and the tabs left in the background open again
    func reopen() {
        BackgroundMode.shared.windowWillOpen()
        if hasRepositoryWindow {
            openRemainingBackgroundTabs()
            (hostWindow ?? NSApp.windows.first { $0.tabbingIdentifier == WindowTabbing.identifier && $0.isVisible })?.makeKeyAndOrderFront(nil)
            return
        }
        // the tab that was in front when the window closed is in front again
        if let selected = UserDefaults.standard.string(forKey: Self.selectedKey),
           backgroundTabs.contains(where: { !$0.requested && RepoStore.samePath($0.url.path, selected) }) {
            revealing = Reveal(path: selected, action: nil)
        }
        openWindow?()
    }

    /// Brings the repository's tab forward, opening it (with the tabs left in the background) when it has no window,
    /// then runs action on it: the menu bar's repositories, terminals and scheduled runs
    func reveal(path: String, then action: ((RepoStore) -> Void)? = nil) {
        BackgroundMode.shared.windowWillOpen()
        if let store = openRepositories.first(where: { $0.url.map { RepoStore.samePath($0.path, path) } == true }) {
            bring(store)
            action?(store)
            return
        }
        revealing = Reveal(path: path, action: action)
        let index = backgroundTabs.firstIndex { RepoStore.samePath($0.url.path, path) }
        if hasRepositoryWindow {
            if let index { backgroundTabs[index].requested = true }
            routeOpener?(path)
        } else {
            if backgroundTabs.contains(where: { !$0.requested }) { openWindow?() }
            if index == nil { routeOpener?(path) }
        }
    }

    private func openRemainingBackgroundTabs() {
        for i in backgroundTabs.indices where !backgroundTabs[i].requested {
            backgroundTabs[i].requested = true
            routeOpener?(backgroundTabs[i].url.path)
        }
    }

    fileprivate func backgroundWindowAttached() {
        guard restoreWindowsLeft > 0 else { return }
        restoreWindowsLeft -= 1
        finishReveal()
    }

    private func finishReveal() {
        guard restoreWindowsLeft == 0, let reveal = revealing,
              let store = openRepositories.first(where: { $0.url.map { RepoStore.samePath($0.path, reveal.path) } == true }) else { return }
        revealing = nil
        bring(store)
        reveal.action?(store)
    }

    private func bring(_ store: RepoStore) {
        store.window?.tabGroup?.selectedWindow = store.window
        store.window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }
}

/// 창이 만들어지는 순간(화면에 뜨기 전)에 탭 묶음 설정을 해 두고, 창이 정말 닫힐 때를 알려 준다.
/// 뒤로 간 탭은 창이 숨겨질 뿐이라 onDisappear 대신 willClose 로만 정리한다.
struct WindowTabbing: NSViewRepresentable {
    static let identifier = "GitrochiRepository"
    let onAttach: (NSWindow) -> Void
    let onClose: () -> Void

    final class ProbeView: NSView {
        var onWindow: ((NSWindow) -> Void)?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let w = window, let f = onWindow {
                onWindow = nil
                f(w)
            }
        }
    }

    final class Coordinator {
        var token: NSObjectProtocol?
        deinit { if let token { NotificationCenter.default.removeObserver(token) } }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSView {
        let v = ProbeView()
        let coordinator = context.coordinator
        let onAttach = self.onAttach, onClose = self.onClose
        v.onWindow = { w in
            MainActor.assumeIsolated {
                Workspace.shared.attach(w)
                onAttach(w)
            }
            coordinator.token = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: w, queue: .main) { _ in
                MainActor.assumeIsolated {
                    Workspace.shared.detach(w)
                    onClose()
                }
            }
        }
        return v
    }

    func updateNSView(_ nsView: NSView, context: Context) {}
}

struct RepoStoreKey: FocusedValueKey {
    typealias Value = RepoStore
}

extension FocusedValues {
    var repoStore: RepoStore? {
        get { self[RepoStoreKey.self] }
        set { self[RepoStoreKey.self] = newValue }
    }
}

/// 앱 시작부터 스플래시가 끝날 때까지의 상태. 그동안 저장소 창은 투명하게 준비되고,
/// 스플래시 창이 로고 애니메이션과 진행 상황을 보여 준다.
@MainActor @Observable
final class RestoreState {
    static let shared = RestoreState()

    /// 앱이 켜질 때 true 로 시작해 작업 창을 보여 주면 false
    private(set) var active = true
    private(set) var total = 0
    private(set) var done = 0
    private(set) var current = ""
    private var planned = false
    private let launchedAt = Date()
    /// 로고 애니메이션이 한 호흡은 보이도록
    private let minimumSplash: TimeInterval = 1.3

    var step: String {
        guard planned else { return String(localized: "Preparing…") }
        if total <= 1 { return current.isEmpty ? String(localized: "Opening repository…") : String(localized: "Opening \(current)…") }
        return String(localized: "Opening tab \(min(done + 1, total))/\(total)\(current.isEmpty ? "…" : " · " + current)")
    }

    private init() {
        // 어떤 탭이 끝을 알리지 못해도 스플래시에 갇히지 않게
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(12))
            self.end()
        }
    }

    /// 첫 창이 복원할 탭 수를 정하면 부른다(복원할 게 없으면 0)
    func begin(total: Int) {
        self.total = total
        planned = true
        finishIfReady()
    }

    func finished(_ name: String) {
        guard active else { return }
        done += 1
        current = name
        finishIfReady()
    }

    private func finishIfReady() {
        guard active, planned, done >= total else { return }
        let wait = max(0, minimumSplash - Date().timeIntervalSince(launchedAt))
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(Int(wait * 1000)))
            self.end()
        }
    }

    private func end() {
        guard active else { return }
        active = false
        // 창 안의 로딩 화면이 내용으로 바뀐 뒤에 보여 준다
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(120))
            Workspace.shared.revealWindows()
        }
    }
}

/// 실행할 때 잠깐 뜨는 로고 창(테두리 없는 둥근 창)
@MainActor
final class Splash {
    static let shared = Splash()
    private var window: NSWindow?

    func show(centeredOn anchor: NSRect? = nil) {
        guard window == nil, RestoreState.shared.active else { return }
        let size = NSSize(width: 380, height: 360)
        let screen = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let area = (anchor?.isEmpty == false) ? anchor! : screen
        let frame = NSRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height)
        let w = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        w.isOpaque = false
        w.backgroundColor = .clear
        w.hasShadow = true
        w.isReleasedWhenClosed = false
        w.isMovableByWindowBackground = true
        w.animationBehavior = .none
        // 앱이 아직 앞으로 나오기 전이라도 다른 앱 창에 가려지지 않게
        w.level = .floating
        w.contentView = NSHostingView(rootView: SplashView())
        // 실행 중엔 메인 스레드가 바빠 페이드인이 밀리므로 바로 보이게 띄운다
        w.alphaValue = 1
        w.orderFrontRegardless()
        window = w
    }

    /// 스플래시는 사라지고 작업 창은 나타나게 동시에
    func dismiss(revealing target: NSWindow?) {
        let splash = window
        window = nil
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.35
            ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            target?.animator().alphaValue = 1
            splash?.animator().alphaValue = 0
        }, completionHandler: {
            splash?.orderOut(nil)
            if let target, target.alphaValue < 1 { target.alphaValue = 1 }
        })
    }
}

private struct SplashView: View {
    var body: some View {
        LoadingView(title: "Gitrochi", step: RestoreState.shared.step)
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Color.white.opacity(0.12)))
    }
}
