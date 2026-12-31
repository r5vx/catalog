package app.catalog.tv;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Catalog on a TV: Catalog's own pages, from the computer running Catalog in the same house,
 * shown full screen, with the remote driving them.
 *
 * Four jobs on top of showing the pages:
 *  - Finding that computer. It answers a "CATALOG_DISCOVER" broadcast on UDP 41734
 *    (electron/main.cjs); the setup screen (assets/setup.html) asks through `CatalogTV`.
 *  - Video. Febbox's video servers only serve a page that says it's Febbox (the Referer),
 *    which is what the desktop app does too. Requests that leave the house get that
 *    header added here, and are allowed back into the page.
 *  - The remote. Back goes back; play/pause and fast-forward/rewind reach the player.
 *  - Full screen. The player's full-screen button asks the page to fill the TV.
 */
public class MainActivity extends Activity {
	private static final String PREFS = "catalog";
	private static final String KEY_SERVER = "server";
	/** The computer's name as it answered the search ("Living room laptop"): how it's known again at a new address. */
	private static final String KEY_NAME = "serverName";
	private static final int DISCOVERY_PORT = 41734;
	private static final String SETUP_PAGE = "file:///android_asset/setup.html";

	private WebView web;
	private FrameLayout root;
	private View fullscreenView;
	private WebChromeClient.CustomViewCallback fullscreenDone;
	/** "http://192.168.1.23:4173" — requests there are Catalog's own and are left alone. */
	private volatile String serverOrigin;
	/** YouTube's own TV app over Catalog (YouTubeView.java), and the app updating itself (SelfUpdate.java). */
	private YouTubeView youtube;
	private SelfUpdate selfUpdate;
	/** The TV's refresh rate matched to the video's frame rate while one plays (FrameRate.java). */
	private FrameRate frameRate;
	/** The page to open again after the web view's page process was stopped (see rendererGone). */
	private static String reopen = null;
	/** When that last happened: twice within a minute opens the start page instead. */
	private static long lastRecovery = 0;
	private boolean recovering = false;

	@Override
	protected void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

		root = new FrameLayout(this);
		root.setBackgroundColor(Color.parseColor("#111614"));
		web = new WebView(this);
		root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
		setContentView(root);

		WebSettings settings = web.getSettings();
		settings.setJavaScriptEnabled(true);
		settings.setDomStorageEnabled(true);
		settings.setMediaPlaybackRequiresUserGesture(false);
		settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
		settings.setLoadWithOverviewMode(true);
		settings.setUseWideViewPort(true);
		// Catalog switches to its TV layout and remote controls when it sees this.
		settings.setUserAgentString(settings.getUserAgentString() + " CatalogTV/1");

		web.setBackgroundColor(Color.parseColor("#111614"));
		web.setWebViewClient(new Pages());
		web.setWebChromeClient(new FullScreen());
		web.addJavascriptInterface(new Bridge(), "CatalogTV");
		youtube = new YouTubeView(this, root, new Runnable() {
			public void run() {
				web.requestFocus();
			}
		});
		selfUpdate = new SelfUpdate(this, web);
		frameRate = new FrameRate(this, web);

		String saved = prefs().getString(KEY_SERVER, null);
		String again = reopen;
		reopen = null;
		if (saved != null && again != null) open(again);
		else if (saved != null) open(saved);
		else web.loadUrl(SETUP_PAGE);
	}

	/*
	 * Android stops the web view's page process when the TV runs short of memory, or when it
	 * crashes. With no one handling that, Android closed the whole app with it (a Fire TV playing
	 * JoJo on Aniwave, 2026-11-29: stops to load, then Catalog closed). Now the
	 * screen is made again and the same page opens (a video starts from the place it saved); a
	 * second time within a minute, the start page instead, so a page that can't load can't loop.
	 */
	void rendererGone(boolean crashed) {
		if (recovering) return;
		recovering = true;
		String url = web.getUrl();
		long now = System.currentTimeMillis();
		boolean again = now - lastRecovery < 60 * 1000;
		lastRecovery = now;
		reopen = !again && url != null && isServerUrl(url) ? url : null;
		// The page tells the owner why it was reopened (tvPlayback.ts noteTvReopened).
		if (reopen != null) reopen = reopen + (reopen.contains("?") ? "&" : "?") + "tvReopened=" + (crashed ? "crash" : "memory");
		frameRate.restore();
		youtube.dropAfterCrash();
		root.removeView(web);
		recreate();
	}

	@Override
	protected void onDestroy() {
		super.onDestroy();
		// (Its page process may already be gone: see rendererGone.)
		try {
			web.destroy();
		} catch (Exception e) {
			// nothing more to free
		}
	}

	private SharedPreferences prefs() {
		return getSharedPreferences(PREFS, Context.MODE_PRIVATE);
	}

	/** scheme://host[:port] in one canonical form: lower case, default port left out. */
	private static String originOf(Uri uri) {
		String scheme = uri.getScheme();
		String host = uri.getHost();
		if (scheme == null || host == null || host.isEmpty()) return null;
		scheme = scheme.toLowerCase(java.util.Locale.ROOT);
		host = host.toLowerCase(java.util.Locale.ROOT);
		int port = uri.getPort();
		if (port == -1) {
			if ("http".equals(scheme)) port = 80;
			else if ("https".equals(scheme)) port = 443;
		}
		if (host.contains(":") && !host.startsWith("[")) host = "[" + host + "]";
		boolean bare = ("http".equals(scheme) && port == 80) || ("https".equals(scheme) && port == 443);
		return scheme + "://" + host + (bare || port == -1 ? "" : ":" + port);
	}

	private void open(String url) {
		Uri uri = Uri.parse(url);
		String origin = originOf(uri);
		String scheme = uri.getScheme();
		serverOrigin = origin != null ? origin : (scheme != null ? scheme.toLowerCase(java.util.Locale.ROOT) + "://" + uri.getAuthority() : null);
		web.loadUrl(url);
	}

	/** A typed or found address as http(s)://host[:port], or null when it isn't one. */
	private static String httpBase(String raw) {
		if (raw == null) return null;
		String text = raw.trim();
		if (text.isEmpty() || text.matches(".*\\s.*")) return null;
		if (!text.contains("://")) text = "http://" + text;
		Uri uri = Uri.parse(text);
		String scheme = uri.getScheme();
		if (scheme == null) return null;
		scheme = scheme.toLowerCase(java.util.Locale.ROOT);
		if (!scheme.equals("http") && !scheme.equals("https")) return null;
		String host = uri.getHost();
		// No user name/password in the address, and no path, query or fragment: just the computer.
		if (host == null || host.isEmpty() || uri.getUserInfo() != null) return null;
		String path = uri.getPath();
		if ((path != null && !path.isEmpty() && !path.equals("/")) || uri.getQuery() != null || uri.getFragment() != null) return null;
		return originOf(uri);
	}

	/** Whether a URL is Catalog's own server (the origin last opened). */
	private boolean isServerUrl(String url) {
		String origin = serverOrigin;
		if (url == null || origin == null) return false;
		Uri uri = Uri.parse(url);
		String scheme = uri.getScheme();
		if (scheme == null) return false;
		String here = originOf(uri);
		return here != null && origin.equals(here);
	}

	/** Only Catalog's own pages and the setup screen may be the web view's main page. */
	private boolean allowedPage(String url) {
		return url != null && (url.startsWith(SETUP_PAGE) || isServerUrl(url));
	}

	private boolean onSetupPage() {
		String url = web.getUrl();
		return url != null && url.startsWith(SETUP_PAGE);
	}

	/** Catalog's pages on its server, or the setup page: where the JS bridge may be used. */
	private boolean onTrustedPage() {
		String url = web.getUrl();
		return url != null && (url.startsWith(SETUP_PAGE) || isServerUrl(url));
	}

	/* ------------------------------------------------------------ pages and video */

	private class Pages extends WebViewClient {
		/** A link to another site never replaces Catalog in this web view (which carries the TV bridge). */
		@Override
		public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
			if (!request.isForMainFrame()) return false;
			String url = request.getUrl().toString();
			if (allowedPage(url)) return false;
			openExternal(url);
			return true;
		}

		@Override
		@SuppressWarnings("deprecation")
		public boolean shouldOverrideUrlLoading(WebView view, String url) {
			if (allowedPage(url)) return false;
			openExternal(url);
			return true;
		}

		@Override
		public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
			if (!"GET".equals(request.getMethod()) || request.isForMainFrame()) return null;
			String url = request.getUrl().toString();
			if (!url.startsWith("http")) return null;
			if (isServerUrl(url)) return null;
			if (!looksLikeVideo(request)) return null;
			try {
				return asFebbox(request);
			} catch (Exception e) {
				return null; // let the page try it as normal
			}
		}

		@Override
		public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
			// The computer is off, or its address changed: back to setup, saying so.
			if (request.isForMainFrame() && !request.getUrl().toString().startsWith("file:")) {
				String tried = prefs().getString(KEY_SERVER, "");
				view.loadUrl(SETUP_PAGE + "?unreachable=" + Uri.encode(tried));
			}
		}

		/** The page process stopped (Android 8+): see rendererGone. */
		@Override
		public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
			rendererGone(detail.didCrash());
			return true;
		}
	}

	/** A link to another site opens in the TV's browser instead of silently doing nothing. */
	private void openExternal(String url) {
		if (url == null || !(url.startsWith("http://") || url.startsWith("https://") || url.startsWith("mailto:"))) return;
		try {
			android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(url));
			intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
			if (intent.resolveActivity(getPackageManager()) != null) startActivity(intent);
		} catch (Exception e) {
			// no browser on this device
		}
	}

	/** Posters, fonts and the like don't care who's asking; video and playlists do. */
	private static boolean looksLikeVideo(WebResourceRequest request) {
		String host = request.getUrl().getHost();
		if (host == null) return false;
		if (host.endsWith("tmdb.org") || host.endsWith("anilist.co") || host.endsWith("googleapis.com")
				|| host.endsWith("gstatic.com") || host.endsWith("aniskip.com")) return false;
		Map<String, String> headers = request.getRequestHeaders();
		String accept = headers == null ? null : headers.get("Accept");
		return accept == null || !(accept.startsWith("image/") || accept.startsWith("text/css") || accept.contains("text/html"));
	}

	/** Fetches it with Febbox as the asking page, and lets the Catalog page read the answer. */
	private WebResourceResponse asFebbox(WebResourceRequest request) throws Exception {
		HttpURLConnection conn = (HttpURLConnection) new URL(request.getUrl().toString()).openConnection();
		conn.setInstanceFollowRedirects(true);
		conn.setConnectTimeout(15000);
		conn.setReadTimeout(30000);
		Map<String, String> asked = request.getRequestHeaders();
		if (asked != null) {
			for (Map.Entry<String, String> h : asked.entrySet()) {
				String name = h.getKey();
				if (name.equalsIgnoreCase("Referer") || name.equalsIgnoreCase("Origin") || name.equalsIgnoreCase("Host")) continue;
				conn.setRequestProperty(name, h.getValue());
			}
		}
		conn.setRequestProperty("Referer", "https://www.febcloud.com/");
		conn.setRequestProperty("Origin", "https://www.febcloud.com");

		int status = conn.getResponseCode();
		Map<String, String> headers = new HashMap<>();
		for (Map.Entry<String, List<String>> h : conn.getHeaderFields().entrySet()) {
			if (h.getKey() == null || h.getValue().isEmpty()) continue;
			String name = h.getKey();
			if (name.toLowerCase().startsWith("access-control-")) continue;
			headers.put(name, h.getValue().get(0));
		}
		String origin = serverOrigin;
		headers.put("Access-Control-Allow-Origin", origin != null ? origin : "*");
		headers.put("Access-Control-Allow-Credentials", "true");

		String type = conn.getContentType();
		String mime = "application/octet-stream";
		String charset = null;
		if (type != null) {
			String[] parts = type.split(";");
			mime = parts[0].trim();
			for (String part : parts) {
				part = part.trim();
				if (part.toLowerCase().startsWith("charset=")) charset = part.substring(8);
			}
		}
		InputStream body = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
		// Android only accepts 1xx/2xx/4xx/5xx here; redirects were already followed.
		if (status >= 300 && status < 400) status = 200;
		String reason = conn.getResponseMessage();
		if (reason == null || reason.isEmpty()) reason = status < 400 ? "OK" : "Error";
		return new WebResourceResponse(mime, charset, status, reason, headers, body);
	}

	/* ------------------------------------------------------------ full screen */

	private class FullScreen extends WebChromeClient {
		@Override
		public void onShowCustomView(View view, CustomViewCallback callback) {
			if (fullscreenView != null) {
				callback.onCustomViewHidden();
				return;
			}
			fullscreenView = view;
			fullscreenDone = callback;
			root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
		}

		@Override
		public void onHideCustomView() {
			if (fullscreenView == null) return;
			root.removeView(fullscreenView);
			fullscreenView = null;
			if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
			fullscreenDone = null;
		}
	}

	/* ------------------------------------------------------------ the remote */

	@Override
	public boolean dispatchKeyEvent(KeyEvent event) {
		int code = event.getKeyCode();
		boolean down = event.getAction() == KeyEvent.ACTION_DOWN;

		// YouTube showing: the remote is YouTube's (Back on its home screen returns to Catalog).
		if (youtube.showing()) {
			if (youtube.key(event)) return true;
			return super.dispatchKeyEvent(event);
		}

		if (code == KeyEvent.KEYCODE_BACK) {
			if (!down) return true;
			// Holding Back must not keep pressing Back (it closed the whole app from a sub-screen).
			if (event.getRepeatCount() > 0) return true;
			if (fullscreenView != null) {
				web.evaluateJavascript("document.exitFullscreen && document.exitFullscreen()", null);
				return true;
			}
			// Catalog decides first (on a screen from its menu, Back opens the menu, as on Netflix):
			// "handled", "exit", or anything else for going back a page.
			web.evaluateJavascript(
				"(function(){try{return window.__catalogTv&&window.__catalogTv.back?window.__catalogTv.back():'default'}catch(e){return 'default'}})()",
				new ValueCallback<String>() {
					@Override
					public void onReceiveValue(String answer) {
						if ("\"handled\"".equals(answer)) return;
						if ("\"exit\"".equals(answer)) {
							finish();
							return;
						}
						if (web.canGoBack()) web.goBack();
						else finish();
					}
				});
			return true;
		}

		// Fast-forward and rewind: one press scans until play/pause stops it, so the button's
		// repeats while it's held aren't passed on.
		if (code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || code == KeyEvent.KEYCODE_MEDIA_REWIND) {
			if (down && event.getRepeatCount() == 0) {
				int direction = code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD ? 1 : -1;
				web.evaluateJavascript("window.__catalogTv && window.__catalogTv.scan(" + direction + ")", null);
			}
			return true;
		}

		String call = null;
		switch (code) {
			case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
			case KeyEvent.KEYCODE_MEDIA_PLAY:
			case KeyEvent.KEYCODE_MEDIA_PAUSE:
				call = "playPause()";
				break;
			case KeyEvent.KEYCODE_MENU:
				call = "menu()";
				break;
		}
		if (call != null) {
			if (down) web.evaluateJavascript("window.__catalogTv && window.__catalogTv." + call, null);
			return true;
		}
		return super.dispatchKeyEvent(event);
	}

	/** When the app was last left for the home screen or another app. */
	private long leftAt = 0;

	@Override
	protected void onStop() {
		super.onStop();
		leftAt = System.currentTimeMillis();
	}

	@Override
	protected void onRestart() {
		super.onRestart();
		// Back after half an hour or more: it starts again at "Who's watching?", like Netflix.
		String saved = prefs().getString(KEY_SERVER, null);
		if (saved != null && leftAt > 0 && System.currentTimeMillis() - leftAt > 30 * 60 * 1000) {
			youtube.close();
			open(saved);
		}
	}

	@Override
	protected void onPause() {
		super.onPause();
		// Leaving the app pauses whatever was playing (not while being made again: see rendererGone).
		if (!recovering) web.evaluateJavascript("document.querySelectorAll('video').forEach(function (v) { v.pause(); })", null);
		youtube.pause();
		frameRate.restore();
	}

	/* ------------------------------------------------------------ for setup.html */

	private class Bridge {
		/** Computers on this Wi-Fi running Catalog, as JSON: [{"name": "...", "url": "http://..."}]. */
		@JavascriptInterface
		public String discover() {
			Set<String> found = new LinkedHashSet<>();
			StringBuilder json = new StringBuilder("[");
			WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
			WifiManager.MulticastLock lock = wifi != null ? wifi.createMulticastLock("catalog") : null;
			try {
				if (lock != null) lock.acquire();
			} catch (Exception e) {
				lock = null; // looking still works on most TVs without it
			}
			try (DatagramSocket socket = new DatagramSocket()) {
				socket.setBroadcast(true);
				socket.setSoTimeout(600);
				byte[] ask = "CATALOG_DISCOVER".getBytes(StandardCharsets.UTF_8);
				for (InetAddress target : broadcastAddresses(wifi)) {
					socket.send(new DatagramPacket(ask, ask.length, target, DISCOVERY_PORT));
				}
				long until = System.currentTimeMillis() + 2500;
				byte[] buffer = new byte[2048];
				while (System.currentTimeMillis() < until) {
					DatagramPacket reply = new DatagramPacket(buffer, buffer.length);
					try {
						socket.receive(reply);
					} catch (SocketTimeoutException e) {
						continue;
					}
					String text = new String(reply.getData(), 0, reply.getLength(), StandardCharsets.UTF_8);
					// {"app":"catalog","name":"Living room laptop","port":4173}
					if (!text.contains("\"app\":\"catalog\"")) continue;
					String name = pick(text, "name");
					String port = pickNumber(text, "port");
					String url = "http://" + reply.getAddress().getHostAddress() + ":" + (port != null ? port : "4173");
					if (found.add(url)) {
						if (json.length() > 1) json.append(',');
						json.append("{\"name\":").append(quote(name != null ? name : "Catalog"))
							.append(",\"url\":").append(quote(url)).append('}');
					}
				}
			} catch (Exception ignored) {
				// No Wi-Fi, or broadcasts blocked: the setup page offers typing the address.
			} finally {
				if (lock != null && lock.isHeld()) lock.release();
			}
			return json.append(']').toString();
		}

		@JavascriptInterface
		public void connect(final String url) {
			runOnUiThread(new Runnable() {
				public void run() {
					// Only the setup screen may point the TV at a computer, and only at an http(s) one.
					if (!onSetupPage()) return;
					String base = httpBase(url);
					if (base == null) return;
					// (An address typed by hand: which computer that is isn't known.)
					prefs().edit().putString(KEY_SERVER, base).remove(KEY_NAME).apply();
					open(base);
				}
			});
		}

		/** A computer the search found: its name is kept too, so it's known again if the router gives it another address. */
		@JavascriptInterface
		public void connectNamed(final String url, final String name) {
			runOnUiThread(new Runnable() {
				public void run() {
					if (!onSetupPage()) return;
					String base = httpBase(url);
					if (base == null) return;
					prefs().edit().putString(KEY_SERVER, base).putString(KEY_NAME, name != null ? name : "").apply();
					open(base);
				}
			});
		}

		@JavascriptInterface
		public String savedName() {
			return prefs().getString(KEY_NAME, "");
		}

		/** Back to choosing a computer (from Catalog's settings on the TV). */
		@JavascriptInterface
		public void forget() {
			runOnUiThread(new Runnable() {
				public void run() {
					if (!onTrustedPage()) return;
					prefs().edit().remove(KEY_SERVER).apply();
					serverOrigin = null;
					web.loadUrl(SETUP_PAGE);
				}
			});
		}

		@JavascriptInterface
		public String saved() {
			return prefs().getString(KEY_SERVER, "");
		}

		/** This app's version (AndroidManifest versionCode): Catalog offers an update when it has a newer one. */
		@JavascriptInterface
		public int appVersion() {
			try {
				return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
			} catch (Exception e) {
				return 0;
			}
		}

		@JavascriptInterface
		public boolean openTwitch(final int profile) {
			if (android.os.Build.VERSION.SDK_INT < 28 || profile < 0) return false;
			runOnUiThread(new Runnable() {
				public void run() {
				if (web.getUrl() == null || serverOrigin == null) return;
				Uri uri = Uri.parse(web.getUrl());
				String here = originOf(uri);
				if (here == null || !serverOrigin.equals(here)) return;
				if (!"/tv/twitch".equals(uri.getPath()) && !"/twitch".equals(uri.getPath())) return;
				String key = java.util.UUID.nameUUIDFromBytes((serverOrigin + "/" + profile).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
				android.content.Intent launch = new android.content.Intent(MainActivity.this, TwitchActivity.class);
				launch.putExtra("store", key);
				startActivity(launch);
				}
			});
			return true;
		}

		/** YouTube's own TV app, over Catalog (YouTubeView.java). */
		@JavascriptInterface
		public void openYouTube() {
			runOnUiThread(new Runnable() {
				public void run() {
					if (!isServerUrl(web.getUrl())) return;
					youtube.open();
				}
			});
		}

		/**
		 * Puts the TV on the refresh rate that suits a video of `fps` frames a second (FrameRate.java):
		 * "switching" (the page waits for `__catalogTv.displayChanged()`), "same", "unsupported" or "off".
		 */
		@JavascriptInterface
		public String matchFrameRate(final double fps) {
			return frameRate.match(fps);
		}

		/** The TV's own refresh rate again (leaving the player). */
		@JavascriptInterface
		public void restoreFrameRate() {
			frameRate.restore();
		}

		/** Whether this TV matches the frame rate (Settings on the TV; on unless turned off). */
		@JavascriptInterface
		public boolean frameRateMatching() {
			return frameRate.enabled();
		}

		@JavascriptInterface
		public void setFrameRateMatching(boolean on) {
			frameRate.setEnabled(on);
		}

		/** Whether Fire TV already lets Catalog install its own update (Install unknown apps → Catalog → On). */
		@JavascriptInterface
		public boolean canInstall() {
			return android.os.Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
		}

		/** Installs the TV app from `url` over this one (SelfUpdate.java). */
		@JavascriptInterface
		public void installUpdate(final String url) {
			runOnUiThread(new Runnable() {
				public void run() {
					String origin = serverOrigin;
					// Only Catalog's own page may install, and only this computer's TV app over itself.
					if (origin == null || !isServerUrl(web.getUrl())) return;
					if (url == null || !url.equals(origin + "/catalog-tv.apk")) return;
					selfUpdate.install(url);
				}
			});
		}
	}

	/** The Wi-Fi's own broadcast address, plus the everyone-address as a fallback. */
	private static Set<InetAddress> broadcastAddresses(WifiManager wifi) throws Exception {
		Set<InetAddress> out = new LinkedHashSet<>();
		if (wifi != null && wifi.getDhcpInfo() != null) {
			int ip = wifi.getDhcpInfo().ipAddress;
			int mask = wifi.getDhcpInfo().netmask;
			if (ip != 0 && mask != 0) {
				int broadcast = (ip & mask) | ~mask;
				byte[] quads = new byte[4];
				for (int k = 0; k < 4; k++) quads[k] = (byte) ((broadcast >> (k * 8)) & 0xFF);
				out.add(InetAddress.getByAddress(quads));
			}
		}
		out.add(InetAddress.getByName("255.255.255.255"));
		return out;
	}

	private static String pick(String json, String key) {
		String marker = "\"" + key + "\":\"";
		int at = json.indexOf(marker);
		if (at < 0) return null;
		int start = at + marker.length();
		int end = json.indexOf('"', start);
		return end < 0 ? null : json.substring(start, end);
	}

	private static String pickNumber(String json, String key) {
		String marker = "\"" + key + "\":";
		int at = json.indexOf(marker);
		if (at < 0) return null;
		int start = at + marker.length();
		int end = start;
		while (end < json.length() && Character.isDigit(json.charAt(end))) end++;
		return end > start ? json.substring(start, end) : null;
	}

	private static String quote(String text) {
		return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
	}
}
