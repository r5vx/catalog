import UIKit
import WebKit

@MainActor
final class TwitchViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
	private let web: WKWebView

	init(store: UUID) {
		web = WebViews.twitch(store: store)
		super.init(nibName: nil, bundle: nil)
	}
	required init?(coder: NSCoder) { fatalError() }
	override func loadView() { view = web }
	override func viewDidLoad() {
		super.viewDidLoad()
		title = "Twitch"
		navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(close))
		navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Back", style: .plain, target: self, action: #selector(back))
		web.navigationDelegate = self
		web.uiDelegate = self
		web.load(URLRequest(url: URL(string: "https://www.twitch.tv/")!))
	}
	@objc private func close() { dismiss(animated: true) }
	@objc private func back() { if web.canGoBack { web.goBack() } }
	private func allows(_ url: URL?) -> Bool {
		guard url?.scheme == "https", let host = url?.host?.lowercased() else { return false }
		return host == "twitch.tv" || host.hasSuffix(".twitch.tv")
	}
	func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
		if navigationAction.targetFrame?.isMainFrame == false { return .allow }
		return allows(navigationAction.request.url) ? .allow : .cancel
	}
	func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
		if allows(navigationAction.request.url) { web.load(navigationAction.request) }
		return nil
	}
}
