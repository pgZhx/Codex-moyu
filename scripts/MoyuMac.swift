import AppKit
import Foundation
import WebKit

// The host operates on an application instance, never on window titles, text,
// browser history or another profile. A PID alone is not a reusable focus token.
private typealias Object = [String: Any]
private enum Failure: Error { case input, missingApp, staleWindow, operation }

private func kind(_ app: NSRunningApplication) -> String? {
    guard let bundle = app.bundleURL?.lastPathComponent,
          let name = app.executableURL?.lastPathComponent else { return nil }
    switch (bundle, name) {
    case ("Codex.app", "Codex"), ("Codex.app", "ChatGPT"): return "codex"
    case ("Antigravity.app", "Antigravity"): return "antigravity"
    case ("Microsoft Edge.app", "Microsoft Edge"), ("Google Chrome.app", "Google Chrome"): return "edge"
    default: return nil
    }
}

private func foregroundPID() -> pid_t {
    NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
}

private func describe(_ app: NSRunningApplication) -> Object? {
    guard !app.isTerminated, let application = kind(app),
          let bundle = app.bundleURL?.path, let path = app.executableURL?.path,
          let launched = app.launchDate else { return nil }
    return [
        "pid": Int(app.processIdentifier), "hwnd": String(app.processIdentifier),
        "startedAt": String(Int64(launched.timeIntervalSince1970 * 1000)),
        "application": application, "bundle": bundle, "path": path, "isMinimized": app.isHidden,
        "isForeground": foregroundPID() == app.processIdentifier
    ]
}

private func instance(_ input: Object, browser: Bool, verify: Bool) throws -> NSRunningApplication {
    guard let number = input["pid"] as? Int, let pid = Int32(exactly: number), pid > 0,
          let app = NSRunningApplication(processIdentifier: pid), let token = describe(app),
          let name = token["application"] as? String, (name == "edge") == browser else { throw Failure.missingApp }
    if verify {
        for field in ["application", "startedAt", "path", "hwnd"] {
            guard let expected = input[field] as? String, token[field] as? String == expected else { throw Failure.staleWindow }
        }
    }
    return app
}

private func waitFor(_ check: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(0.6)
    while !check() && Date() < end {
        RunLoop.current.run(until: Date().addingTimeInterval(0.025))
    }
    return check()
}

private func windowAction(_ action: String, _ input: Object) throws -> Object {
    switch action {
    case "Discover", "DiscoverAntigravity":
        let source = action == "Discover" ? "codex" : "antigravity"
        let windows = NSWorkspace.shared.runningApplications.filter { kind($0) == source }.compactMap(describe)
        return ["foregroundHwnd": String(foregroundPID()), "windows": windows]
    case "DiscoverEdge", "HideEdge":
        let app = try instance(input, browser: true, verify: false)
        let owned = app.processIdentifier == foregroundPID()
        if action == "DiscoverEdge" {
            guard let window = describe(app) else { throw Failure.staleWindow }
            return ["foregroundOwned": owned, "windows": [window]]
        }
        if !app.isHidden { _ = app.hide() }
        return ["ok": waitFor { app.isTerminated || app.isHidden }, "wasForeground": owned, "count": 1]
    case "Inspect", "InspectEdge", "Focus", "FocusEdge":
        let app = try instance(input, browser: action.hasSuffix("Edge"), verify: true)
        if action.hasPrefix("Focus") {
            if app.isHidden { _ = app.unhide() }
            _ = app.activate(options: [.activateIgnoringOtherApps])
            let focused = waitFor { foregroundPID() == app.processIdentifier && !app.isHidden }
            return ["ok": focused, "reason": focused ? "focused" : "macos-focus-denied"]
        }
        return ["ok": true, "isForeground": app.processIdentifier == foregroundPID(), "isMinimized": app.isHidden]
    default: throw Failure.input
    }
}

// Local WebKit content only. JSON lines share the same stdio bridge as Windows.
// No network listener, server, third-party SDK or navigation to entertainment sites.
private final class Panel: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    let node: String
    let script: String
    let html: String
    let initialAppearance: String
    let version: String
    var window: NSWindow!
    var web: WKWebView!
    let process = Process()
    let input = Pipe()
    let output = Pipe()
    var pending = Data()
    var dirty = false
    var busy = false
    var quitting = false
    var shown = false

    init(_ args: [String]) throws {
        guard args.count == 6 else { throw Failure.input }
        node = args[2]
        script = args[3]
        let template = try String(contentsOfFile: args[4], encoding: .utf8)
        // WKWebView renders in another process. Supply packaged fonts and artwork
        // as data URLs and keep the page offline, with no file-system access.
        let fonts = URL(fileURLWithPath: args[4]).deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("fonts", isDirectory: true)
        let faces = [("MoyuSerif-Regular.ttf", "Moyu Serif", "100 549"),
                     ("MoyuSerif-Bold.ttf", "Moyu Serif", "550 900"),
                     ("AnthropicSerif.ttf", "Moyu Anthropic", "300 800")]
        var rules = ""
        for (file, family, weight) in faces {
            guard let data = try? Data(contentsOf: fonts.appendingPathComponent(file)) else { continue }
            rules += "@font-face{font-family:'\(family)';font-weight:\(weight);font-display:swap;"
            rules += "src:url(data:font/ttf;base64,\(data.base64EncodedString())) format('truetype')}\n"
        }
        let art = fonts.deletingLastPathComponent().appendingPathComponent("art", isDirectory: true)
        for (file, name) in [("fish.png", "poster"), ("tide.png", "day"), ("tide-night.png", "night"),
                             ("studio.png", "silk"), ("studio-night.png", "dusk")] {
            guard let data = try? Data(contentsOf: art.appendingPathComponent(file)) else { continue }
            rules += ":root{--\(name):url(data:image/png;base64,\(data.base64EncodedString()))}\n"
        }
        let sheet = try? Data(contentsOf: art.appendingPathComponent("swim.png"))
        let preference = ProcessInfo.processInfo.environment["CODEX_MOYU_APPEARANCE"] ?? "system"
        let mode = ["light", "dark"].contains(preference) ? preference : "system"
        initialAppearance = mode
        html = template.replacingOccurrences(of: "/*BUNDLED_FONTS*/", with: rules)
            .replacingOccurrences(of: "/*INITIAL_APPEARANCE*/", with: mode)
            .replacingOccurrences(of: "/*SWIM_PNG*/", with: sheet?.base64EncodedString() ?? "")
        version = args[5]
        super.init()
    }

    private func menu() {
        let menu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "退出 Codex Moyu", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        menu.addItem(appItem)
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "编辑")
        for (title, action, key) in [("撤销", "undo:", "z"), ("剪切", "cut:", "x"),
                                    ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        editItem.submenu = edit
        menu.addItem(editItem)
        let windowItem = NSMenuItem()
        let windows = NSMenu(title: "窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowItem.submenu = windows
        menu.addItem(windowItem)
        NSApp.mainMenu = menu
    }

    private func setAppearance(_ mode: String) {
        switch mode {
        case "light": window.appearance = NSAppearance(named: .aqua)
        case "dark": window.appearance = NSAppearance(named: .darkAqua)
        default: window.appearance = nil
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        menu()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "moyu")
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 928, height: 630),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Codex Moyu  ·  " + version
        window.contentMinSize = NSSize(width: 710, height: 480)
        window.delegate = self
        window.isReleasedWhenClosed = false
        setAppearance(initialAppearance)
        window.contentView = web
        window.center()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [script, "serve"]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let bytes = handle.availableData
            if bytes.isEmpty { handle.readabilityHandler = nil }
            DispatchQueue.main.async { self?.deliver(bytes) }
        }
        do { try process.run() } catch {
            let alert = NSAlert()
            alert.messageText = "无法启动面板，请检查 Node.js 和解压目录。"
            alert.runModal()
            NSApp.terminate(nil)
            return
        }
        web.loadHTMLString(html, baseURL: nil)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? "about:blank"
        let initial = !shown && url == "about:blank" && navigationAction.navigationType == .other
        if initial { shown = true }
        decisionHandler(initial ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "moyu", message.frameInfo.isMainFrame, let line = message.body as? String,
              line.utf8.count <= 262144, !line.contains("\n"), !line.contains("\r"),
              let data = line.data(using: .utf8), let object = try? JSONSerialization.jsonObject(with: data) as? Object else { return }
        if let state = object["panelState"] as? Object {
            dirty = state["dirty"] as? Bool ?? false
            busy = state["busy"] as? Bool ?? false
            return
        }
        if object["action"] as? String == "appearance", let choice = object["data"] as? Object,
           let mode = choice["appearance"] as? String { setAppearance(mode) }
        guard process.isRunning, object["action"] is String else { deliver(Data()); return }
        do { try input.fileHandleForWriting.write(contentsOf: Data((line + "\n").utf8)) }
        catch { deliver(Data()) }
    }

    func deliver(_ bytes: Data) {
        if quitting { return }
        if bytes.isEmpty {
            busy = false
            web.evaluateJavaScript("window.moyuDisconnected?.()", completionHandler: nil)
            return
        }
        pending.append(bytes)
        while let end = pending.firstIndex(of: 10) {
            let encoded = pending[..<end].base64EncodedString()
            pending.removeSubrange(...end)
            web.evaluateJavaScript("window.moyuReceive('" + encoded + "')", completionHandler: nil)
        }
    }

    func confirmClose() -> Bool {
        if quitting || (!dirty && !busy) { return true }
        let alert = NSAlert()
        alert.messageText = busy ? "请等待当前操作完成。" : "有未保存的更改"
        alert.informativeText = busy ? "操作完成后可以关闭面板。" : "关闭后将放弃尚未保存的网站和偏好。"
        alert.addButton(withTitle: "返回面板")
        if !busy { alert.addButton(withTitle: "放弃并关闭") }
        return alert.runModal() == .alertSecondButtonReturn
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard confirmClose() else { return false }
        quitting = true
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        confirmClose() ? .terminateNow : .terminateCancel
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        output.fileHandleForReading.readabilityHandler = nil
        try? input.fileHandleForWriting.close()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "moyu")
    }
}

do {
    let args = CommandLine.arguments
    guard args.count >= 2 else { throw Failure.input }
    if args[1] == "Panel" {
        let app = NSApplication.shared
        let delegate = try Panel(args)
        _ = app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    } else {
        guard args.count == 3, let data = args[2].data(using: .utf8),
              let input = try JSONSerialization.jsonObject(with: data) as? Object else { throw Failure.input }
        let response = try windowAction(args[1], input)
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: response))
    }
} catch {
    FileHandle.standardError.write(Data("无法确认 macOS 应用实例或执行窗口操作。\n".utf8))
    exit(1)
}
