import Foundation
import SwiftRs
import Tauri

#if os(iOS)
import AVFoundation
import MediaPlayer
import ObjectiveC.runtime
import Photos
import UIKit
import WebKit
#if canImport(Network)
import Network
#endif

private struct OpenLoginSheetArgs: Decodable {
  let url: String
  let initScript: String
  let proxyUrl: String?
  let resetSession: Bool?
}

private struct LoginSheetResponse: Encodable {
  let extractedRaw: String?
  let cookies: String?
  let loggedOut: Bool
}

private struct CookieReadResponse: Encodable {
  let cookies: String?
}

private struct SessionWorkerArgs: Decodable {
  let url: String
  let initScript: String
  let evalScript: String?
  let evalOnly: Bool?
  let proxyUrl: String?
  let timeoutMs: UInt64?
}

private struct SessionWorkerResponse: Encodable {
  let rawJson: String
  let cookies: String?
}

private struct SaveGalleryArgs: Decodable {
  let filePath: String
  let filename: String
  let mimeType: String
}

private struct SaveGalleryResponse: Encodable {
  let savedLocation: String
}

private struct ShareFileArgs: Decodable {
  let filePath: String
  let mimeType: String
}

private struct ToggleFlagArgs: Decodable {
  let enabled: Bool
}

private enum BooruImmersiveState {
  static var enabled = false
  static weak var rootVC: UIViewController?
  static var swizzled = false
}

private extension UIViewController {
  @objc func bp_prefersStatusBarHidden() -> Bool {
    if self === BooruImmersiveState.rootVC && BooruImmersiveState.enabled {
      return true
    }
    return bp_prefersStatusBarHidden()
  }

  @objc func bp_prefersHomeIndicatorAutoHidden() -> Bool {
    if self === BooruImmersiveState.rootVC && BooruImmersiveState.enabled {
      return true
    }
    return bp_prefersHomeIndicatorAutoHidden()
  }

  static func bpInstallImmersiveSwizzleIfNeeded() {
    guard !BooruImmersiveState.swizzled else { return }
    BooruImmersiveState.swizzled = true
    if let orig = class_getInstanceMethod(
      UIViewController.self, #selector(getter: UIViewController.prefersStatusBarHidden)),
      let repl = class_getInstanceMethod(
        UIViewController.self, #selector(UIViewController.bp_prefersStatusBarHidden))
    {
      method_exchangeImplementations(orig, repl)
    }
    if let orig2 = class_getInstanceMethod(
      UIViewController.self, #selector(getter: UIViewController.prefersHomeIndicatorAutoHidden)),
      let repl2 = class_getInstanceMethod(
        UIViewController.self, #selector(UIViewController.bp_prefersHomeIndicatorAutoHidden))
    {
      method_exchangeImplementations(orig2, repl2)
    }
  }
}

private final class VolumeKeyMonitor {
  private var observation: NSKeyValueObservation?
  private var hiddenVolumeView: MPVolumeView?
  private var baselineVolume: Float = 0.5
  private var suppressingReset = false

  func start(hostView: UIView?, onDirection: @escaping (String) -> Void) {
    stop()
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.ambient, options: [.mixWithOthers])
      try session.setActive(true)
    } catch {
      return
    }

    let volumeView = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
    volumeView.alpha = 0.001
    hostView?.addSubview(volumeView)
    hiddenVolumeView = volumeView

    let current = session.outputVolume
    let clamped = min(max(current, 0.12), 0.88)
    baselineVolume = clamped
    if abs(current - clamped) > 0.01 {
      resetSlider(to: clamped)
    }

    observation = session.observe(\.outputVolume, options: [.new]) { [weak self] _, change in
      guard let self = self, let nextVal = change.newValue else { return }
      if self.suppressingReset { return }
      let diff = nextVal - self.baselineVolume
      if abs(diff) < 0.005 { return }
      let dir = diff > 0 ? "up" : "down"
      onDirection(dir)
      self.resetSlider(to: self.baselineVolume)
    }
  }

  private func resetSlider(to value: Float) {
    guard let slider = hiddenVolumeView?.subviews.first(where: { $0 is UISlider }) as? UISlider
    else { return }
    suppressingReset = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { [weak self] in
      slider.value = value
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
        self?.suppressingReset = false
      }
    }
  }

  func stop() {
    observation?.invalidate()
    observation = nil
    hiddenVolumeView?.removeFromSuperview()
    hiddenVolumeView = nil
    suppressingReset = false
  }
}

private let blockedAdDomains: [String] = [
  "magsrv.com",
  "tsyndicate.com",
  "tybacogytygogi.com",
  "rokavitynagejy.com",
  "smartfloralab.com",
  "bkcdn.net",
  "gamingadlt.com",
  "moneygrubbingwhore.com",
]

private func isBlockedAdHost(_ host: String) -> Bool {
  let lower = host.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
  return blockedAdDomains.contains { ad in lower == ad || lower.hasSuffix(".\(ad)") }
}

private func isLoginNavigationAllowed(_ url: URL) -> Bool {
  guard url.scheme?.lowercased() == "https",
    let rawHost = url.host
  else {
    return false
  }
  let host = rawHost.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
  if host.isEmpty || isBlockedAdHost(host) {
    return false
  }
  if host == "challenges.cloudflare.com" {
    return true
  }
  return host == "rule34.xxx" || host.hasSuffix(".rule34.xxx")
}

private func readRule34CookiesFromStore(_ completion: @escaping (String?) -> Void) {
  WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
    var parts: [String] = []
    for c in cookies {
      let domain = c.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
      if domain == "rule34.xxx" || domain.hasSuffix(".rule34.xxx") {
        let name = c.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let val = c.value.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty && !val.isEmpty {
          parts.append("\(name)=\(val)")
        }
      }
    }
    completion(parts.isEmpty ? nil : parts.joined(separator: "; "))
  }
}

private func configureDataStoreProxy(_ rawProxy: String?) {
  #if canImport(Network)
  if #available(iOS 17.0, *) {
    let store = WKWebsiteDataStore.default()
    guard let trimmed = rawProxy?.trimmingCharacters(in: .whitespacesAndNewlines),
      !trimmed.isEmpty,
      let parsed = URL(string: trimmed),
      let host = parsed.host,
      let port = parsed.port,
      let rawPort = UInt16(exactly: port),
      let nwPort = NWEndpoint.Port(rawValue: rawPort)
    else {
      store.proxyConfigurations = []
      return
    }
    let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: nwPort)
    var config: ProxyConfiguration
    if parsed.scheme?.lowercased() == "socks5" {
      config = ProxyConfiguration(socksv5Proxy: endpoint)
    } else {
      config = ProxyConfiguration(httpCONNECTProxy: endpoint)
    }
    if let user = parsed.user, let password = parsed.password {
      config.applyCredential(username: user, password: password)
    }
    store.proxyConfigurations = [config]
  }
  #endif
}

private final class LoginSheetViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
  private let targetUrl: URL
  private let initScript: String
  private let onFinish: (String?, Bool) -> Void
  private var webView: WKWebView!
  private var extractedRaw: String?
  private var loggedOut = false
  private var finished = false
  private var doneItem: UIBarButtonItem!

  init(targetUrl: URL, initScript: String, onFinish: @escaping (String?, Bool) -> Void) {
    self.targetUrl = targetUrl
    self.initScript = initScript
    self.onFinish = onFinish
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    overrideUserInterfaceStyle = .dark
    view.backgroundColor = UIColor(red: 4 / 255, green: 4 / 255, blue: 5 / 255, alpha: 1)
    title = "Rule34.xxx · BooruPlane"

    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = UIColor(red: 15 / 255, green: 15 / 255, blue: 18 / 255, alpha: 1)
    appearance.titleTextAttributes = [
      .foregroundColor: UIColor(red: 237 / 255, green: 237 / 255, blue: 240 / 255, alpha: 1)
    ]
    navigationController?.navigationBar.standardAppearance = appearance
    navigationController?.navigationBar.scrollEdgeAppearance = appearance
    navigationController?.navigationBar.tintColor = UIColor(
      red: 228 / 255, green: 228 / 255, blue: 233 / 255, alpha: 1)

    doneItem = UIBarButtonItem(
      title: "Готово", style: .done, target: self, action: #selector(handleClose))
    navigationItem.rightBarButtonItem = doneItem

    let contentController = WKUserContentController()
    if !initScript.isEmpty {
      let script = WKUserScript(
        source: initScript,
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
      )
      contentController.addUserScript(script)
    }

    let config = WKWebViewConfiguration()
    config.userContentController = contentController
    config.websiteDataStore = WKWebsiteDataStore.default()
    config.allowsInlineMediaPlayback = true

    webView = WKWebView(frame: .zero, configuration: config)
    webView.translatesAutoresizingMaskIntoConstraints = false
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = UIColor(red: 4 / 255, green: 4 / 255, blue: 5 / 255, alpha: 1)
    webView.scrollView.backgroundColor = webView.backgroundColor

    view.addSubview(webView)
    NSLayoutConstraint.activate([
      webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])

    webView.load(URLRequest(url: targetUrl))
  }

  @objc private func handleClose() {
    dismiss(animated: true) { [weak self] in
      self?.finishOnce()
    }
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isBeingDismissed || navigationController?.isBeingDismissed == true {
      finishOnce()
    }
  }

  private func finishOnce() {
    guard !finished else { return }
    finished = true
    webView?.stopLoading()
    onFinish(extractedRaw, loggedOut)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    return nil
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }
    let host = url.host?.lowercased() ?? ""
    if url.scheme?.lowercased() == "https",
      host == "rule34.xxx" || host == "www.rule34.xxx",
      url.path.hasPrefix("/__booruplane_auth__/")
    {
      let action = String(url.path.dropFirst("/__booruplane_auth__/".count))
      let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
      switch action {
      case "extract":
        if let raw = components?.queryItems?.first(where: { $0.name == "raw" })?.value?
          .trimmingCharacters(in: .whitespacesAndNewlines),
          !raw.isEmpty
        {
          extractedRaw = raw
          loggedOut = false
          doneItem.title = "Готово ✓"
          doneItem.tintColor = UIColor(red: 52 / 255, green: 211 / 255, blue: 153 / 255, alpha: 1)
        }
      case "logged-out":
        loggedOut = true
        extractedRaw = nil
      case "win-close":
        handleClose()
      default:
        break
      }
      decisionHandler(.cancel)
      return
    }

    if navigationAction.targetFrame?.isMainFrame == false {
      decisionHandler(isBlockedAdHost(host) ? .cancel : .allow)
      return
    }

    decisionHandler(isLoginNavigationAllowed(url) ? .allow : .cancel)
  }
}

private final class SessionWorkerCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
  var webView: WKWebView?
  private var pendingCallback: ((String) -> Void)?

  func ensureWebView(initScript: String, hostView: UIView?) -> WKWebView {
    if let existing = webView {
      existing.configuration.userContentController.removeAllUserScripts()
      if !initScript.isEmpty {
        existing.configuration.userContentController.addUserScript(
          WKUserScript(source: initScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
      }
      return existing
    }

    let ucc = WKUserContentController()
    if !initScript.isEmpty {
      ucc.addUserScript(
        WKUserScript(source: initScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
      )
    }
    let config = WKWebViewConfiguration()
    config.userContentController = ucc
    config.websiteDataStore = WKWebsiteDataStore.default()

    let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
    wv.isHidden = true
    wv.alpha = 0.01
    wv.navigationDelegate = self
    wv.uiDelegate = self
    hostView?.addSubview(wv)
    webView = wv
    return wv
  }

  func setCallback(_ cb: ((String) -> Void)?) {
    pendingCallback = cb
  }

  func destroy() {
    pendingCallback = nil
    webView?.stopLoading()
    webView?.removeFromSuperview()
    webView = nil
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    return nil
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }
    let host = url.host?.lowercased() ?? ""
    if url.scheme?.lowercased() == "https",
      host == "rule34.xxx" || host == "www.rule34.xxx",
      url.path == "/__booruplane_rpc__/result"
    {
      let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
      let rawData = components?.queryItems?.first(where: { $0.name == "data" })?.value ?? ""
      let cb = pendingCallback
      pendingCallback = nil
      cb?(rawData)
      decisionHandler(.cancel)
      return
    }

    if navigationAction.targetFrame?.isMainFrame == false {
      decisionHandler(isBlockedAdHost(host) ? .cancel : .allow)
      return
    }

    decisionHandler(isLoginNavigationAllowed(url) ? .allow : .cancel)
  }
}

class BooruMobilePlugin: Plugin {
  private let worker = SessionWorkerCoordinator()
  private let volumeMonitor = VolumeKeyMonitor()
  private weak var mainWebView: WKWebView?

  @objc public override func load(webview: WKWebView) {
    super.load(webview: webview)
    mainWebView = webview
    DispatchQueue.main.async { [weak self] in
      webview.allowsBackForwardNavigationGestures = false
      // Prevent UIKit/WKWebView from automatically shrinking the scrollView viewport
      // by safeAreaInsets (top + bottom ~93pt) when HTML uses viewport-fit=cover and
      // CSS env(safe-area-inset-*), which otherwise leaves a solid black gap below
      // fixed bottom bars and fullscreen dialogs on iOS.
      webview.scrollView.contentInsetAdjustmentBehavior = .never
      webview.scrollView.automaticallyAdjustsScrollIndicatorInsets = false
      webview.scrollView.contentInset = .zero
      webview.scrollView.scrollIndicatorInsets = .zero
      if let superview = webview.superview {
        webview.frame = superview.bounds
      }
      UIViewController.bpInstallImmersiveSwizzleIfNeeded()
      BooruImmersiveState.rootVC = self?.manager.viewController
    }
  }

  private func dispatchWindowEvent(_ eventName: String, detailJson: String?) {
    let js: String
    if let detailJson = detailJson {
      js = "window.dispatchEvent(new CustomEvent('\(eventName)', { detail: \(detailJson) }));"
    } else {
      js = "window.dispatchEvent(new CustomEvent('\(eventName)'));"
    }
    DispatchQueue.main.async { [weak self] in
      self?.mainWebView?.evaluateJavaScript(js, completionHandler: nil)
    }
  }

  @objc public func openLoginSheet(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenLoginSheetArgs.self)
    guard let url = URL(string: args.url.trimmingCharacters(in: .whitespacesAndNewlines)) else {
      invoke.reject("Invalid login url")
      return
    }

    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      let presentSheet = {
        configureDataStoreProxy(args.proxyUrl)
        guard let presenter = invoke.presentingViewController() ?? self.manager.viewController else {
          invoke.reject("No active iOS view controller to present login sheet")
          return
        }
        let vc = LoginSheetViewController(targetUrl: url, initScript: args.initScript) {
          extractedRaw, loggedOut in
          readRule34CookiesFromStore { cookies in
            invoke.resolve(
              LoginSheetResponse(
                extractedRaw: extractedRaw,
                cookies: cookies,
                loggedOut: loggedOut
              )
            )
          }
        }
        let nav = UINavigationController(rootViewController: vc)
        nav.modalPresentationStyle = .fullScreen
        presenter.present(nav, animated: true)
      }

      if args.resetSession == true {
        self.worker.destroy()
        WKWebsiteDataStore.default().removeData(
          ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
          modifiedSince: .distantPast
        ) {
          presentSheet()
        }
      } else {
        presentSheet()
      }
    }
  }

  @objc public func readRule34Cookies(_ invoke: Invoke) throws {
    DispatchQueue.main.async {
      readRule34CookiesFromStore { cookies in
        invoke.resolve(CookieReadResponse(cookies: cookies))
      }
    }
  }

  @objc public func clearRule34Session(_ invoke: Invoke) throws {
    DispatchQueue.main.async { [weak self] in
      self?.worker.destroy()
      WKWebsiteDataStore.default().removeData(
        ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
        modifiedSince: .distantPast
      ) {
        invoke.resolve()
      }
    }
  }

  @objc public func runSessionWorker(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SessionWorkerArgs.self)
    let evalOnly = args.evalOnly ?? false
    let timeoutSec = Double(min(max(args.timeoutMs ?? 16000, 2000), 45000)) / 1000.0

    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      configureDataStoreProxy(args.proxyUrl)

      let wv: WKWebView
      if evalOnly {
        guard let existing = self.worker.webView else {
          invoke.reject("Session worker is not initialized")
          return
        }
        wv = existing
      } else {
        let hostView = self.manager.viewController?.view
        wv = self.worker.ensureWebView(initScript: args.initScript, hostView: hostView)
      }

      var resolved = false
      let timeoutItem = DispatchWorkItem { [weak self] in
        guard !resolved else { return }
        resolved = true
        self?.worker.destroy()
        invoke.reject(
          "Cloudflare требует проверку или превышен таймаут. Нажмите «Войти / Пройти проверку Cloudflare»."
        )
      }

      self.worker.setCallback { rawJson in
        guard !resolved else { return }
        resolved = true
        timeoutItem.cancel()
        readRule34CookiesFromStore { cookies in
          invoke.resolve(SessionWorkerResponse(rawJson: rawJson, cookies: cookies))
        }
      }

      DispatchQueue.main.asyncAfter(deadline: .now() + timeoutSec, execute: timeoutItem)

      if evalOnly {
        guard let script = args.evalScript, !script.isEmpty else {
          if !resolved {
            resolved = true
            timeoutItem.cancel()
            invoke.reject("Missing evalScript for session worker")
          }
          return
        }
        wv.evaluateJavaScript(script, completionHandler: nil)
      } else {
        guard let url = URL(string: args.url.trimmingCharacters(in: .whitespacesAndNewlines)) else {
          if !resolved {
            resolved = true
            timeoutItem.cancel()
            invoke.reject("Invalid worker url")
          }
          return
        }
        wv.load(URLRequest(url: url))
      }
    }
  }

  @objc public func saveMediaToGallery(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SaveGalleryArgs.self)
    let fileUrl = URL(fileURLWithPath: args.filePath)
    guard FileManager.default.fileExists(atPath: fileUrl.path) else {
      invoke.reject("Файл не найден: \(args.filePath)")
      return
    }
    let isVideo = args.mimeType.lowercased().hasPrefix("video/")

    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
      guard status == .authorized || status == .limited else {
        invoke.reject("Нет доступа к Фото. Разрешите доступ в настройках iOS.")
        return
      }
      PHPhotoLibrary.shared().performChanges({
        if isVideo {
          PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileUrl)
        } else {
          PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: fileUrl)
        }
      }) { success, error in
        if success {
          invoke.resolve(SaveGalleryResponse(savedLocation: "Photos/\(args.filename)"))
        } else {
          invoke.reject(
            "Не удалось сохранить в Фото: \(error?.localizedDescription ?? "неизвестная ошибка")"
          )
        }
      }
    }
  }

  @objc public func shareFile(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShareFileArgs.self)
    let fileUrl = URL(fileURLWithPath: args.filePath)
    guard FileManager.default.fileExists(atPath: fileUrl.path) else {
      invoke.reject("Файл не найден: \(args.filePath)")
      return
    }

    DispatchQueue.main.async { [weak self] in
      guard let presenter = invoke.presentingViewController() ?? self?.manager.viewController else {
        invoke.reject("No active view controller to present share sheet")
        return
      }
      let activityVC = UIActivityViewController(activityItems: [fileUrl], applicationActivities: nil)
      if let pop = activityVC.popoverPresentationController {
        pop.sourceView = presenter.view
        pop.sourceRect = CGRect(
          x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
        pop.permittedArrowDirections = []
      }
      presenter.present(activityVC, animated: true) {
        invoke.resolve()
      }
    }
  }

  @objc public func setImmersiveMode(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ToggleFlagArgs.self)
    DispatchQueue.main.async { [weak self] in
      UIViewController.bpInstallImmersiveSwizzleIfNeeded()
      let vc = self?.manager.viewController
      BooruImmersiveState.rootVC = vc
      BooruImmersiveState.enabled = args.enabled
      vc?.setNeedsStatusBarAppearanceUpdate()
      vc?.setNeedsUpdateOfHomeIndicatorAutoHidden()
      invoke.resolve()
    }
  }

  @objc public func setVolumeKeyPaging(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ToggleFlagArgs.self)
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        invoke.resolve()
        return
      }
      if args.enabled {
        self.volumeMonitor.start(hostView: self.manager.viewController?.view) { [weak self] dir in
          self?.dispatchWindowEvent("bp:volume-key", detailJson: "{\"direction\":\"\(dir)\"}")
        }
      } else {
        self.volumeMonitor.stop()
      }
      invoke.resolve()
    }
  }

  @objc public func setBackInterceptor(_ invoke: Invoke) throws {
    invoke.resolve()
  }

  @objc public func exitApp(_ invoke: Invoke) throws {
    invoke.resolve()
  }
}

@_cdecl("init_plugin_booru_mobile")
public func initPlugin() -> Plugin {
  return BooruMobilePlugin()
}
#else
class BooruMobilePlugin: Plugin {}

@_cdecl("init_plugin_booru_mobile")
public func initPlugin() -> Plugin {
  return BooruMobilePlugin()
}
#endif
