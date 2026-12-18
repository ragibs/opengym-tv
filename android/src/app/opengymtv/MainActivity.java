package app.opengymtv;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * openGym TV: opens the TV page full screen and keeps the screen on. The page follows the
 * workout by itself, so nothing here needs a remote. If the page can't load (Wi-Fi still coming
 * up after the TV wakes), it tries again every 10 seconds.
 */
public class MainActivity extends Activity {
    // The TV page: TV_URL when the app was built (android/build.sh writes it into res/values).
    private String url;
    private static final long RETRY_MS = 10000;

    private WebView web;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable retry = new Runnable() {
        @Override public void run() { if (web != null) web.loadUrl(url); }
    };

    @Override
    protected void onCreate(Bundle saved) {
        url = getString(R.string.tv_url);
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 12, 11));
        web.setFocusable(false); // nothing to select with the remote

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // the exercise clips autoplay
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // Tell the server which device this is, so pairing can name it (e.g. "SkyworthDigital 4K Google TV Stick").
        String device = (Build.MODEL != null && Build.MANUFACTURER != null && !Build.MODEL.toLowerCase().contains(Build.MANUFACTURER.toLowerCase())
                ? Build.MANUFACTURER + " " + Build.MODEL : String.valueOf(Build.MODEL)).replace("(", "").replace(")", "").trim();
        s.setUserAgentString(s.getUserAgentString() + " openGymTV/1.1 (" + device + ")");

        // The screen's pairing lives in a cookie: keep it.
        CookieManager.getInstance().setAcceptCookie(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    view.loadData("<html><body style=\"background:#0b0c0b;color:#a3a7a0;font:5vh sans-serif;display:grid;place-items:center;height:100vh;margin:0\">Connecting to openGym TV\u2026</body></html>", "text/html", "utf-8");
                    handler.removeCallbacks(retry);
                    handler.postDelayed(retry, RETRY_MS);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return false; // stay inside the app
            }
        });

        setContentView(web);
        hideSystemBars();
        if (saved == null) web.loadUrl(url); else web.restoreState(saved);
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemBars();
        web.onResume();
        web.resumeTimers();
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(retry);
        web.destroy();
        super.onDestroy();
    }
}
