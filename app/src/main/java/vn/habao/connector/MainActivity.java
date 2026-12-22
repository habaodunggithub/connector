package vn.habao.connector;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import java.io.*;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private WebView view;
    private SshConnection connection;
    private JSONObject host;
    private boolean destroyed;
    private volatile String bars = "[0,0]";
    private static final String ORIGIN = "https://connector.invalid/";

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(getAssets().open("host.json")))) {
            host = new JSONObject(reader.readLine());
        } catch (Exception e) { throw new IllegalStateException("Run tools/configure.py before building", e); }
        view = new WebView(this);
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.addView(view);
        view.setBackgroundColor(getColor(R.color.background));
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                // The page draws behind the system bars and pads itself. Only the keyboard resizes it.
                Insets area = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout());
                int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
                v.setPadding(area.left, 0, area.right, keyboard);
                bars = "[" + area.top + "," + (keyboard > 0 ? 0 : area.bottom) + "]";
                emit("bars", bars);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        connection = new SshConnection(getApplicationContext(), host, this::emit);
        WebSettings settings = view.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setJavaScriptEnabled(true);
        settings.setTextZoom(100);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                String file = uri.getLastPathSegment();
                if (uri.toString().equals(ORIGIN + file) && file != null &&
                        file.matches("[a-zA-Z0-9_-]+\\.(html|js|css|woff2)")) {
                    String mime = file.endsWith(".html") ? "text/html" : file.endsWith(".js")
                            ? "text/javascript" : file.endsWith(".css") ? "text/css" : "font/woff2";
                    try { return new WebResourceResponse(mime, null, getAssets().open(file)); }
                    catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain", "utf-8", null);
            }
        });
        view.addJavascriptInterface(new Bridge(), "Connector");
        view.loadUrl(ORIGIN + "index.html");
    }

    private final class Bridge {
        @JavascriptInterface public String folders() {
            return getPreferences(MODE_PRIVATE).getString(host.optString("ip") + "_pins", "[]");
        }
        @JavascriptInterface public void saveFolders(String pins) {
            getPreferences(MODE_PRIVATE).edit().putString(host.optString("ip") + "_pins", pins).apply();
        }
        @JavascriptInterface public String bars() { return bars; }
        @JavascriptInterface public boolean night() { return isNight(getResources().getConfiguration()); }
        @JavascriptInterface public String options() { return getPreferences(MODE_PRIVATE).getString("options", "{}"); }
        @JavascriptInterface public void saveOptions(String options) {
            getPreferences(MODE_PRIVATE).edit().putString("options", options).apply();
        }
        /** Matches the system bar icons to what the page draws behind them. */
        @JavascriptInterface public void look(boolean dark, String background) {
            runOnUiThread(() -> barIcons(dark, android.graphics.Color.parseColor(background)));
        }
        @JavascriptInterface public void paste() {
            runOnUiThread(() -> {
                ClipData clip = getSystemService(ClipboardManager.class).getPrimaryClip();
                CharSequence text = clip == null || clip.getItemCount() == 0 ? null
                        : clip.getItemAt(0).coerceToText(MainActivity.this);
                emit("paste", text == null ? "" : text.toString());
            });
        }
        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class)
                    .setPrimaryClip(ClipData.newPlainText("Connector", text)));
        }
        @JavascriptInterface public void tick() {
            runOnUiThread(() -> view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP));
        }
        @JavascriptInterface public String config() { return host.toString(); }
        @JavascriptInterface public void request(String data) { connection.request(data); }
        @JavascriptInterface public void send(String data) { connection.send(data); }
        @JavascriptInterface public void resize(int cols, int rows) { connection.resize(cols, rows); }
        @JavascriptInterface public void hideKeyboard() { runOnUiThread(() ->
            getSystemService(android.view.inputmethod.InputMethodManager.class)
                .hideSoftInputFromWindow(view.getWindowToken(), 0)); }
        @JavascriptInterface public void openApp(String target) {
            runOnUiThread(() -> {
                String pkg = target.equals("tailscale") ? "com.tailscale.ipn" : "com.termux";
                Intent intent = getPackageManager().getLaunchIntentForPackage(pkg);
                if (intent != null) startActivity(intent);
                else emit("notice", "Không tìm thấy ứng dụng trên điện thoại.");
            });
        }
        @JavascriptInterface public void leave() { runOnUiThread(MainActivity.this::finish); }
    }

    private static boolean isNight(Configuration config) {
        return (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    @SuppressWarnings("deprecation")
    private void barIcons(boolean dark, int background) {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            getWindow().setStatusBarColor(background);
            getWindow().setNavigationBarColor(background);
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0
                    : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        emit("night", String.valueOf(isNight(config)));
    }

    private void emit(String type, String value) {
        runOnUiThread(() -> {
            if (!destroyed) view.evaluateJavascript("window.receive?.(" + JSONObject.quote(type)
                    + "," + JSONObject.quote(value) + ")", null);
        });
    }

    @Override public void onBackPressed() { emit("back", ""); }
    @Override protected void onResume() { super.onResume(); emit("resume", ""); }
    @Override protected void onDestroy() {
        destroyed = true;
        connection.close();
        view.destroy();
        super.onDestroy();
    }
}
