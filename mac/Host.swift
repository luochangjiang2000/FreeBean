import AppKit
import WebKit

private let languageLock = NSLock()
private var chinese = (UserDefaults.standard.string(forKey: "language") ?? Locale.preferredLanguages.first ?? "en").hasPrefix("zh")
private var useChinese: Bool {
    get { languageLock.withLock { chinese } }
    set { languageLock.withLock { chinese = newValue } }
}
func tr(_ zh: String, _ en: String) -> String { useChinese ? zh : en }

struct HostError: LocalizedError {
    let message: String
    init(_ zh: String, _ en: String) { message = tr(zh, en) }
    var errorDescription: String? { message }
}

// Keep system paths and arbitrary metadata out of UI errors and shared screenshots.
private func fileError(_ error: Error) -> String {
    if error is LibraryError || error is HostError { return error.localizedDescription }
    if error is DecodingError { return LibraryError.metadata.localizedDescription }
    return tr("无法处理本机文件，请检查目录、权限和剩余空间。",
              "Cannot access the file. Check the folder, permissions and free space.")
}

func trusted(_ message: WKScriptMessage, view: WKWebView?, home: URL?) -> Bool {
    guard let home, let view else { return false }
    return home.isFileURL && message.frameInfo.isMainFrame && message.webView === view
        && message.frameInfo.request.url == home && view.url == home
}

/// The page sends IDs, never paths. The export directory requires native confirmation.
/// Keep WK IPC messages small even for long recordings. Operations are serialized on
/// a worker queue; UI requests such as folder selection stay on the main thread.
final class Host: NSObject, WKScriptMessageHandlerWithReply {
    weak var view: WKWebView?
    weak var radio: Radio?
    var home: URL?
    private let queue = DispatchQueue(label: "cc.tokenmind.freebean.library", qos: .userInitiated)
    private let key = "exportFolder"
    private let trial = CommandLine.arguments.contains("--try-first-run")
    private var folder: URL?
    private let files = Transfers()
    private var choosing = false

    override init() {
        super.init()
        if !trial, let path = UserDefaults.standard.string(forKey: key), path.hasPrefix("/") {
            folder = URL(fileURLWithPath: path, isDirectory: true)
        }
    }

    typealias Reply = (Any?, String?) -> Void

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping Reply) {
        guard trusted(message, view: view, home: home), let window = view?.window,
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return reply(nil, tr("无效的本机请求", "Invalid local request"))
        }
        if op == "language" {
            if let lang = body["lang"] as? String, ["zh", "en"].contains(lang) {
                useChinese = lang == "zh"
                if !trial { UserDefaults.standard.set(lang, forKey: "language") }
            }
            return reply(true, nil)
        }
        if op == "cancelDelete" { radio?.cancelDelete(); return reply(true, nil) }
        if op == "confirmDelete", let radio, let ids = body["ids"] as? [Int],
           let unverified = body["unverified"] as? [Int] {
            return radio.confirmDelete(ids: ids, unverified: Set(unverified), window: window, reply: reply)
        }
        guard !choosing else { return reply(nil, tr("请先完成目录选择", "Finish selecting the folder first")) }
        if op == "choose" {
            choosing = true
            let count = body["count"] as? Int ?? 0
            chooseFolder(window, count: count, reply: reply)
            return
        }
        if op == "locate", let folder, let ids = body["ids"] as? [Int],
           !ids.isEmpty, ids.allSatisfy({ $0 > 0 && $0 < Int(UInt32.max) }) {
            queue.async {
                do {
                    guard folder.resolvingSymlinksInPath().standardizedFileURL.path == folder.standardizedFileURL.path,
                          FileManager.default.fileExists(atPath: folder.path) else { throw HostError("文件夹已改变，请重新选择。","Folder changed. Please choose again.") }
                    let library = BeanLibrary(root: folder)
                    let urls = try ids.map { try library.audioURL(id: $0) }
                    DispatchQueue.main.async {
                        NSWorkspace.shared.activateFileViewerSelecting(urls)
                        reply(true, nil)
                    }
                } catch {
                    let detail = fileError(error)
                    DispatchQueue.main.async { reply(nil, detail) }
                }
            }
            return
        }
        if op == "reveal" {
            guard let folder, let properties = try? folder.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey]),
                  properties.isDirectory == true, properties.isPackage != true,
                  folder.resolvingSymlinksInPath().standardizedFileURL.path == folder.standardizedFileURL.path,
                  NSWorkspace.shared.open(folder) else {
                return reply(nil, tr("请重新选择导出目录", "Please select the export folder again"))
            }
            return reply(true, nil)
        }
        dispatch(op, body: body, reply: reply)
    }

    private func chooseFolder(_ window: NSWindow, count: Int, reply: @escaping Reply) {
        let remember = NSButton(checkboxWithTitle: tr("下次启动时记住这个位置", "Remember this folder next time"),
                                target: nil, action: nil)
        remember.state = .on
        let preview = tr("首次使用体验：位置仅本次有效，不改变原有设置。",
                         "Preview: this folder is used only for this session.")
        let music = FileManager.default.urls(for: .musicDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Music", isDirectory: true)
        let name = tr("自在豆录音", "FreeBean Recordings")
        let suggested = music.appendingPathComponent(name, isDirectory: true)
        let initialSession = radio?.connectedSession
        let finish: (URL?, Bool) -> Void = { [self] url, create in
            guard let url, url.isFileURL, count <= 0 || initialSession == radio?.connectedSession else {
                choosing = false
                return reply(["cancelled": true], nil)
            }
            let persist = remember.state == .on
            let candidate = create ? url.standardizedFileURL : url.resolvingSymlinksInPath().standardizedFileURL
            queue.async { [self] in
                do {
                    let fm = FileManager.default
                    if create && !fm.fileExists(atPath: candidate.path) {
                        // Only the suggested subfolder may be created here. Never recreate a missing mount.
                        guard music.resolvingSymlinksInPath().standardizedFileURL.path == music.standardizedFileURL.path
                        else { throw HostError("请手动选择文件夹。", "Please pick a folder manually.") }
                        try fm.createDirectory(at: candidate, withIntermediateDirectories: false,
                                               attributes: [.posixPermissions: 0o700])
                    }
                    guard fm.isWritableFile(atPath: candidate.path) else {
                        throw HostError("该位置无法写入，请换一个文件夹。", "Choose a writable folder.")
                    }
                    let result = try files.handle("list", [:], root: candidate)
                    DispatchQueue.main.async { [self] in
                        choosing = false
                        guard count <= 0 || initialSession == radio?.connectedSession else {
                            return reply(["cancelled": true], nil)
                        }
                        radio?.cancelDelete()
                        folder = candidate
                        if !trial {
                            if persist { UserDefaults.standard.set(candidate.path, forKey: key) }
                            else { UserDefaults.standard.removeObject(forKey: key) }
                        }
                        reply(result, nil)
                    }
                } catch {
                    let detail = fileError(error)
                    DispatchQueue.main.async { [self] in
                        choosing = false
                        reply(nil, detail)
                    }
                }
            }
        }

        func browse() {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.directoryURL = folder ?? music
            panel.prompt = count > 0 ? tr("导出到这里", "Export Here") : tr("选择导出目录", "Choose Export Folder")
            if trial { panel.message = preview }
            else {
                panel.accessoryView = remember
                panel.isAccessoryViewDisclosed = true
            }
            panel.beginSheetModal(for: window) { result in finish(result == .OK ? panel.url : nil, false) }
        }

        guard count > 0 else { return browse() }
        let alert = NSAlert()
        alert.messageText = tr("导出 \(count) 条录音", "Export \(count) recording\(count == 1 ? "" : "s")")
        alert.informativeText = tr("保存到「音乐 / \(name)」\n\n音频和标记一起保存，设备原件保留。",
                                   "Save to Music / \(name)\n\nAudio and marks are saved together. Originals stay on your recorder.")
        if trial { alert.informativeText += "\n\n" + preview }
        else { alert.accessoryView = remember }
        alert.addButton(withTitle: tr("导出", "Export"))
        alert.addButton(withTitle: tr("其他文件夹…", "Other Folder…"))
        alert.addButton(withTitle: tr("取消", "Cancel")).keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for: window) { result in
            switch result {
            case .alertFirstButtonReturn: finish(suggested, true)
            case .alertSecondButtonReturn: browse()
            default: finish(nil, false)
            }
        }
    }

    private func dispatch(_ op: String, body: [String: Any], reply: @escaping Reply) {
        let session = radio?.connectedSession
        queue.async { [files, folder, weak radio] in
            do {
                let result = try files.handle(op, body, root: folder)
                DispatchQueue.main.async { [weak radio] in
                    if op == "verify", let id = body["id"] as? Int, let session {
                        radio?.verifiedCopy(id, session: session)
                    }
                    reply(result, nil)
                }
            } catch {
                files.clear()
                let detail = fileError(error)
                DispatchQueue.main.async {
                    if op == "list" {
                        reply(["folder": "", "records": [], "unavailable": true] as [String: Any], nil)
                    } else { reply(nil, detail) }
                }
            }
        }
    }
}

private final class Transfers {
    private let limit = 512 * 1024 * 1024
    private let partSize = 384 * 1024 // divisible by 3 so concatenated base64 has no interior padding
    private var data = Data()
    private var root: URL?
    private var mode = ""
    private var offset = 0

    func clear() {
        data = Data()
        offset = 0
        root = nil
        mode = ""
    }

    func handle(_ op: String, _ body: [String: Any], root: URL?) throws -> Any {
        if op == "clear" { clear(); return true }
        if op == "list", root == nil { return ["folder": "", "records": []] as [String: Any] }
        guard let root, let attrs = try? root.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey, .isSymbolicLinkKey]),
              attrs.isDirectory == true, attrs.isPackage != true, attrs.isSymbolicLink != true,
              root.resolvingSymlinksInPath().standardizedFileURL.path == root.standardizedFileURL.path else {
            throw HostError("请先选择有效的导出目录", "Please choose an available export folder")
        }
        let library = BeanLibrary(root: root)
        let invalid = HostError("文件传输中断，请重新操作", "Transfer interrupted. Please try again.")
        if op == "list" { return ["folder": root.path, "records": try library.list()] as [String: Any] }
        if op == "write" {
            guard let text = body["base64"] as? String, text.utf8.count <= partSize * 4 / 3,
                  let bytes = Data(base64Encoded: text), !bytes.isEmpty,
                  let pos = body["offset"] as? Int else { throw invalid }
            if pos == 0 { clear(); mode = "write"; self.root = root }
            guard mode == "write", self.root == root, pos == data.count, data.count + bytes.count <= limit else { throw invalid }
            data.append(bytes)
            return data.count
        }
        if op == "read" {
            guard self.root == root, mode == "read", offset < data.count else { throw invalid }
            let next = min(offset + partSize, data.count)
            let value = data[offset..<next].base64EncodedString()
            offset = next
            let more = offset < data.count
            if !more { clear() }
            return ["chunk": value, "more": more] as [String: Any]
        }
        guard let id = body["id"] as? Int, id > 0, id < Int(UInt32.max) else { throw invalid }
        switch op {
        case "save":
            defer { clear() }
            guard mode == "write", self.root == root, body["length"] as? Int == data.count,
                  let ms = body["ms"] as? Int, let marks = body["marks"] as? [Int] else { throw invalid }
            return try library.save(id: id, ms: ms, marks: marks, data: data)
        case "verify":
            return try library.verify(id: id)
        case "audio":
            clear()
            data = try library.audioData(id: id)
            guard !data.isEmpty, data.count <= limit else { throw invalid }
            mode = "read"
            self.root = root
            return try handle("read", [:], root: root)
        default:
            throw invalid
        }
    }
}
