import AppKit
import WebKit

// Give list shortcuts to the page, but keep standard text editing in the search field.
final class LibraryView: WKWebView {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if event.type == .keyDown, flags == .command, let key = event.charactersIgnoringModifiers,
           ["f", "a", "r"].contains(key), window?.attachedSheet == nil {
            evaluateJavaScript("window.listShortcut?.('\(key)')")
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
}

final class FreeBean: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var home: URL?
    private var closing = false
    private let radio = Radio()
    private let host = Host()
    private var title: String { tr("自在豆 FreeBean", "FreeBean") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let id = Bundle.main.bundleIdentifier,
           let other = NSRunningApplication.runningApplications(withBundleIdentifier: id)
            .first(where: { $0.processIdentifier < getpid() }) {
            other.activate()
            NSApp.terminate(nil)
            return
        }
        NSApp.appearance = NSAppearance(named: .aqua)
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: tr("隐藏", "Hide ") + title, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: tr("退出", "Quit ") + title, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = appMenu
        let edit = NSMenu(title: tr("编辑", "Edit"))
        edit.addItem(withTitle: tr("剪切", "Cut"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: tr("拷贝", "Copy"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: tr("粘贴", "Paste"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: tr("全选", "Select All"), action: #selector(NSResponder.selectAll(_:)), keyEquivalent: "a")
        menu.addItem(withTitle: edit.title, action: nil, keyEquivalent: "").submenu = edit
        let windowMenu = NSMenu(title: tr("窗口", "Window"))
        windowMenu.addItem(withTitle: tr("最小化", "Minimize"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: tr("关闭", "Close"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        menu.addItem(withTitle: windowMenu.title, action: nil, keyEquivalent: "").submenu = windowMenu
        NSApp.mainMenu = menu

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1040, height: 730),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 840, height: 560)
        window.title = title
        window.center()
        window.setFrameAutosaveName("FreeBean")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        guard let page = Bundle.main.url(forResource: "index", withExtension: "html"),
              let file = Bundle.main.url(forResource: "bridge", withExtension: "js"),
              let script = try? String(contentsOf: file, encoding: .utf8) else {
            return fail(tr("程序资源不完整，请重新安装。", "App resources are missing. Please reinstall FreeBean."))
        }
        home = page
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let controller = config.userContentController
        controller.addUserScript(WKUserScript(source: "window.initialLocale = '" + tr("zh", "en") + "';\n" + script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(radio, contentWorld: .page, name: "bean")
        controller.addScriptMessageHandler(host, contentWorld: .page, name: "host")
        let web = LibraryView(frame: window.contentView!.bounds, configuration: config)
        radio.view = web
        radio.home = page
        host.view = web
        host.home = page
        host.radio = radio
        web.navigationDelegate = self
        window.contentView = web
        web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let ok = action.targetFrame?.isMainFrame == true && action.request.url == home && action.request.httpMethod == "GET"
        decisionHandler(ok ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail(tr("窗口进程已退出，请重新打开应用并刷新列表。", "The window stopped responding. Reopen FreeBean and refresh the list."))
    }

    private func fail(_ text: String) {
        guard !closing else { return }
        closing = true
        radio.close()
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: tr("关闭", "Close"))
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        closing = true
        radio.close()
    }
}

let app = NSApplication.shared
let controller = FreeBean()
app.delegate = controller
app.setActivationPolicy(.regular)
app.run()
