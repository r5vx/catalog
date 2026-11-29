package app.catalog.tv;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.net.Uri;
import android.webkit.*;
import android.widget.Toast;
import java.io.InputStream;
import java.util.Scanner;

/** A separate process so the Twitch WebView can select its profile before Chromium starts. */
public class TwitchActivity extends Activity {
	private WebView web;
	private String filter = "";
	private static String store;

	@Override public void onCreate(Bundle state) {
		super.onCreate(state);
		String key = getIntent().getStringExtra("store");
		if (android.os.Build.VERSION.SDK_INT < 28 || key == null || !key.matches("[a-f0-9-]{36}")) { finish(); return; }
		if (store != null && !store.equals(key)) {
			Toast.makeText(this, "Close Twitch and reopen it for this profile", Toast.LENGTH_LONG).show();
			finish();
			return;
		}
		if (store == null) {
			WebView.setDataDirectorySuffix("twitch-" + key);
			store = key;
		}
		try (InputStream file = getAssets().open("twitch.js"); Scanner reader = new Scanner(file, "UTF-8")) {
			filter = reader.useDelimiter("\\A").next();
		} catch (Exception ignored) {}
		web = new WebView(this);
		setContentView(web);
		web.getSettings().setJavaScriptEnabled(true);
		web.getSettings().setDomStorageEnabled(true);
		web.getSettings().setAllowContentAccess(false);
		web.getSettings().setAllowFileAccess(false);
		web.getSettings().setUseWideViewPort(true);
		web.setWebViewClient(new WebViewClient() {
			@Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return !allowed(url); }
			@Override public void onPageFinished(WebView view, String url) {
				if (allowed(url)) view.evaluateJavascript(filter, null);
			}
			// Its page process stopped (short of memory): back to Catalog instead of a crash.
			@Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
				if (web != null) { ((android.view.ViewGroup) web.getParent()).removeView(web); web.destroy(); web = null; }
				finish();
				return true;
			}
		});
		web.setWebChromeClient(new WebChromeClient());
		web.loadUrl("https://www.twitch.tv/");
		web.requestFocus();
	}

	private boolean allowed(String url) {
		Uri uri = Uri.parse(url);
		String host = uri.getHost();
		return "https".equals(uri.getScheme()) && host != null && (host.equals("twitch.tv") || host.endsWith(".twitch.tv"));
	}

	@Override public void onBackPressed() {
		if (web != null && web.canGoBack()) web.goBack(); else finish();
	}

	@Override protected void onPause() {
		if (web != null) web.onPause();
		super.onPause();
	}

	@Override protected void onResume() {
		super.onResume();
		if (web != null) web.onResume();
	}

	@Override protected void onDestroy() {
		if (web != null) { CookieManager.getInstance().flush(); web.destroy(); }
		super.onDestroy();
		// Only this private Twitch process. The Catalog screen runs in the main process.
		if (isFinishing()) android.os.Process.killProcess(android.os.Process.myPid());
	}
}
