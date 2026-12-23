package vn.habao.connector;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.view.*;
import android.webkit.*;
import android.widget.*;

/** A small browser over the app for pages that run on the computer. It cannot reach the app itself. */
final class WebPanel {
    private final Activity activity;
    private final AppLock.Text text;
    private final LinearLayout panel;
    private final TextView title;
    private final ProgressBar progress;
    private final Runnable closed;
    private WebView web;

    WebPanel(Activity activity, FrameLayout pages, AppLock.Text text, Runnable closed) {
        this.activity = activity;
        this.text = text;
        this.closed = closed;
        panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(0xFF0A0B0C);
        panel.setClickable(true); // Nothing reaches the page below.
        panel.setVisibility(View.GONE);
        LinearLayout bar = new LinearLayout(activity);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        title = new TextView(activity);
        title.setTextColor(0xFFF0F2F3);
        title.setTextSize(15);
        title.setSingleLine();
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        bar.addView(button("✕", "Close", "Đóng", this::close));
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.addView(button("↻", "Reload", "Tải lại", () -> { if (web != null) web.reload(); }));
        panel.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));
        progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        panel.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        pages.addView(panel);
    }

    private int dp(int n) { return Math.round(n * activity.getResources().getDisplayMetrics().density); }

    private TextView button(String face, String english, String vietnamese, Runnable act) {
        TextView b = new TextView(activity);
        b.setText(face);
        b.setTextSize(20);
        b.setTextColor(0xFFF0F2F3);
        b.setGravity(Gravity.CENTER);
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(56), ViewGroup.LayoutParams.MATCH_PARENT));
        b.setOnClickListener(v -> act.run());
        b.setTag(new String[] {english, vietnamese});
        return b;
    }

    boolean isOpen() { return web != null; }
    void bars(int top, int bottom) { panel.setPadding(0, top, 0, bottom); }

    private static boolean here(Uri uri) {
        return "http".equals(uri.getScheme()) && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
    }

    @SuppressLint("SetJavaScriptEnabled")
    void open(int port, String path) {
        if (web != null) close();
        LinearLayout bar = (LinearLayout) panel.getChildAt(0);
        for (int i = 0; i < bar.getChildCount(); i++)
            if (bar.getChildAt(i).getTag() instanceof String[] names)
                bar.getChildAt(i).setContentDescription(text.of(names[0], names[1]));
        web = new WebView(activity);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE); // Always what the computer serves now.
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (here(uri)) return false;
                if (req.isForMainFrame() && req.hasGesture()
                        && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())))
                    try { activity.startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) {}
                return req.isForMainFrame();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int percent) {
                progress.setProgress(percent);
                progress.setVisibility(percent < 100 ? View.VISIBLE : View.INVISIBLE);
            }
            @Override public void onReceivedTitle(WebView v, String name) { title.setText(name); }
        });
        title.setText("localhost:" + port);
        panel.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        panel.setVisibility(View.VISIBLE);
        web.loadUrl("http://localhost:" + port + (path.startsWith("/") ? path : "/"));
    }

    /** Android's Back: through the pages first, then out. */
    boolean back() {
        if (web == null) return false;
        if (web.canGoBack()) web.goBack();
        else close();
        return true;
    }

    void close() {
        if (web == null) return;
        panel.setVisibility(View.GONE);
        panel.removeView(web);
        web.destroy();
        web = null;
        closed.run();
    }
}
