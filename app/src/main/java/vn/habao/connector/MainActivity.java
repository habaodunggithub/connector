package vn.habao.connector;

import android.annotation.SuppressLint;
import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private WebView view;
    private volatile SshConnection connection;
    private SharedPreferences store;
    private volatile JSONObject host; // the paired computer, or null
    private AppLock lock;
    private Files files;
    private Hub hub;
    private final java.util.function.BiConsumer<String, String> emitter = this::emit;
    private WebPanel web;
    private String wanted; // session chosen on the home screen, until the page takes it
    private android.net.ConnectivityManager.NetworkCallback network;
    private JSONArray arrived; // picked or shared files the page has not taken yet
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private static final int PICK = 8;
    private final List<String> held = new ArrayList<>(), waiting = new ArrayList<>(); // requests made while locked, and wishes
    private PermissionRequest camera;
    private boolean destroyed;
    private volatile String bars = "[0,0]";
    private static final String ORIGIN = "https://connector.invalid/";
    private static final String OPENED = "open/"; // Files on the machines, which Viewing.java reads.
    /** The page, and the readers it loads when it needs them. */
    private static final String ASSETS = "((reading|pdf/[a-z_]+)/)?[a-zA-Z0-9_-]+\\.(html|js|css|woff2|webp|png|wasm|bcmap|pfb|ttf|icc)";
    private static final String GUIDE = "https://github.com/habaodunggithub/connector#install";

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = getPreferences(MODE_PRIVATE);
        hub = Hub.of(this);
        try {
            host = new JSONObject(store.getString("host", ""));
            if (host.optBoolean("here")) host = hub.here(); // It may have a new name.
        }
        catch (JSONException notPaired) { host = null; }
        startScreen();
        view = new WebView(this);
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        android.widget.FrameLayout pages = new android.widget.FrameLayout(this);
        pages.addView(view);
        root.addView(pages);
        files = new Files(this);
        web = new WebPanel(this, pages, this::say, () -> {
            connection.closeWeb();
            emit("webClosed", "");
        });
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
                web.bars(area.top, keyboard > 0 ? 0 : area.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        connection = new SshConnection(host, this::remember, this::emit, files, hub);
        hub.show(emitter);
        hub.keep();
        WebSettings settings = view.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setJavaScriptEnabled(true);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(false); // The person opened the film to see it.
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                // The page starts over after pairing. It never goes anywhere else.
                return !req.getUrl().toString().equals(ORIGIN + "index.html");
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                String file = uri.getLastPathSegment();
                JSONObject about = file == null ? null : files.about(file);
                if (uri.toString().startsWith(ORIGIN + OPENED) && file != null) return part(file, req.getRequestHeaders());
                if (about != null && uri.toString().equals(ORIGIN + file))
                    try {
                        return new WebResourceResponse(about.optString("type"), null, new FileInputStream(files.file(file)));
                    } catch (IOException ignored) {}
                String asset = uri.getPath() == null ? "" : uri.getPath().substring(1);
                if (uri.toString().equals(ORIGIN + asset) && asset.matches(ASSETS))
                    try { return new WebResourceResponse(mime(asset), null, getAssets().open(asset)); }
                    catch (IOException ignored) {}
                return new WebResourceResponse("text/plain", "utf-8", null);
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            /** Nothing, in place of a large grey arrow, until the first picture of a film is there. */
            @Override public android.graphics.Bitmap getDefaultVideoPoster() {
                return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888);
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                // Only the camera, to scan the code of a computer.
                if (!ORIGIN.startsWith(request.getOrigin().toString()) || request.getResources().length != 1
                        || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(request.getResources()[0])) {
                    request.deny();
                    return;
                }
                camera = request;
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) useCamera(true);
                else requestPermissions(new String[] {Manifest.permission.CAMERA}, 1);
            }
        });
        view.addJavascriptInterface(new Bridge(), "Connector");
        lock = new AppLock(this, root, pages, this::say, this::unlocked);
        // Opening the app again from the list of recent ones repeats its last intent.
        if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) asked(getIntent());
        network = new android.net.ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(android.net.Network now) { emit("network", ""); }
        };
        getSystemService(android.net.ConnectivityManager.class).registerDefaultNetworkCallback(network);
        if (lockWanted()) cover();
        else view.loadUrl(ORIGIN + "index.html");
    }

    private static String mime(String asset) {
        switch (asset.substring(asset.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "woff2": return "font/woff2";
            case "webp": return "image/webp";
            case "png": return "image/png";
            case "wasm": return "application/wasm";
            default: return "application/octet-stream";
        }
    }

    private WebResourceResponse part(String token, java.util.Map<String, String> headers) {
        String range = "";
        for (java.util.Map.Entry<String, String> header : headers.entrySet())
            if (header.getKey().equalsIgnoreCase("range")) range = header.getValue();
        Viewing.Part part = hub.viewing().part(token, range);
        return new WebResourceResponse(part.type, null, part.status, part.status == 206 ? "Partial Content" : part.status == 200 ? "OK" : "Not Found", part.headers, part.body);
    }

    private String say(String english, String vietnamese) {
        return "vi".equals(options().optString("lang")) ? vietnamese : english;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        asked(intent);
    }

    private void asked(Intent intent) {
        String session = Home.wanted(intent);
        if (session != null) {
            String machine = intent.getData().getFragment();
            if (machine == null ? hub.machines().length() > 1 : !machine.equals(machineId(host))) session = null;
        }
        if (session == null) shared(intent);
        else {
            synchronized (files) { wanted = session; }
            web.close();
            emit("wanted", "");
        }
    }

    /** Files another app shares. The page asks where they should go; nothing is sent before that. */
    @SuppressWarnings("deprecation")
    private void shared(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) uris.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
        else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) uris.addAll(many);
        } else return;
        bring(uris, true);
    }

    private void bring(List<Uri> uris, boolean shared) {
        disk.execute(() -> {
            try {
                JSONArray taken = files.take(uris);
                synchronized (files) { arrived = taken; }
                emit(shared ? "shared" : "picked", "");
            } catch (IOException | JSONException ex) {
                emit("picked", "");
                emit("notice", "Files can be up to 200 MB.".equals(ex.getMessage()) ? ex.getMessage()
                        : "The file could not be read on the phone.");
            }
        });
    }

    @SuppressLint("BatteryLife") // Without it Android closes the door as soon as the phone lies still.
    private void askFor(String what) {
        Uri own = Uri.fromParts("package", getPackageName(), null);
        try {
            if (what.equals("notices")) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 2);
            else if (what.equals("steady")) startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, own));
            else if (android.os.Build.VERSION.SDK_INT < 30)
                requestPermissions(new String[] {Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2);
            else startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, own));
        } catch (android.content.ActivityNotFoundException ex) {
            startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, own));
        }
    }

    private void useCamera(boolean allowed) {
        if (camera == null) return;
        if (allowed) camera.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else camera.deny();
        camera = null;
    }

    @Override public void onRequestPermissionsResult(int id, String[] names, int[] results) {
        if (id == 1) useCamera(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request == AppLock.REQUEST) lock.answered(result);
        if (request != PICK) return;
        List<Uri> uris = new ArrayList<>();
        ClipData many = data == null ? null : data.getClipData();
        for (int i = 0; many != null && i < many.getItemCount(); i++) uris.add(many.getItemAt(i).getUri());
        if (many == null && data != null) uris.add(data.getData());
        bring(uris, false);
    }

    private JSONObject options() {
        try { return new JSONObject(store.getString("options", "{}")); }
        catch (JSONException ex) { return new JSONObject(); }
    }

    private boolean lockWanted() {
        boolean wanted = host != null && options().optBoolean("lock", true) && AppLock.available(this);
        if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!wanted);
        return wanted;
    }

    /** Android draws the start screen before the app runs, so it has to know the theme from last time. */
    private void startScreen() {
        if (android.os.Build.VERSION.SDK_INT < 31) return;
        String theme = options().optString("theme", "light");
        getSystemService(android.app.UiModeManager.class).setApplicationNightMode(
                theme.equals("dark") || theme.equals("ascii") ? android.app.UiModeManager.MODE_NIGHT_YES
                : theme.equals("light") ? android.app.UiModeManager.MODE_NIGHT_NO
                : android.app.UiModeManager.MODE_NIGHT_AUTO);
    }

    /** Hides the terminals behind a page in the theme that was chosen in the app. */
    private void cover() {
        String theme = options().optString("theme", "light");
        boolean ascii = theme.equals("ascii");
        boolean dark = theme.equals("auto") ? isNight(getResources().getConfiguration()) : theme.equals("dark") || ascii;
        int background = ascii ? 0xFF17181A : dark ? 0xFF0A0B0C : 0xFFE3E8E9;
        lock.lock(dark, ascii, background);
        barIcons(dark, background);
    }

    private void unlocked() {
        if (view.getUrl() == null) view.loadUrl(ORIGIN + "index.html");
        synchronized (held) {
            held.forEach(connection::request);
            held.clear();
            waiting.forEach(hub::call);
            waiting.clear();
        }
        emit("resume", "");
    }

    static String machineId(JSONObject profile) {
        if (profile != null && profile.optBoolean("here")) return Links.HERE;
        return profile == null ? "" : profile.optString("ip") + ":" + profile.optInt("port", 22);
    }

    private void remember(JSONObject paired) {
        JSONObject known = hub.machines();
        String id = machineId(paired == null ? host : paired);
        // Going to a machine that is known changes nothing for the copies on their way to it.
        boolean knownAlready = paired != null && (paired.optBoolean("here") || paired.toString().equals(String.valueOf(known.opt(id))));
        if (paired == null) known.remove(id);
        else if (!knownAlready) try { known.put(id, paired); }
        catch (JSONException ignored) {}
        host = paired;
        SharedPreferences.Editor edit = store.edit().putString("machines", known.toString());
        (paired == null ? edit.remove("host") : edit.putString("host", paired.toString())).apply();
        if (!knownAlready) hub.changed(id, paired == null);
        synchronized (files) { wanted = null; }
        runOnUiThread(() -> web.close());
        Home.remember(this, "[]"); // Those of another computer.
    }

    private String pins() {
        JSONObject computer = host;
        return (computer == null ? "" : computer.optString("ip")) + "_pins";
    }

    private final class Bridge {
        /** Where folders were pinned before every machine had pins of its own, as a note. */
        @JavascriptInterface public String folders() {
            return store.getString(pins(), "[]");
        }
        @JavascriptInterface public String bars() { return bars; }
        @JavascriptInterface public boolean night() { return isNight(getResources().getConfiguration()); }
        @JavascriptInterface public String options() { return store.getString("options", "{}"); }
        @JavascriptInterface public void saveOptions(String options) {
            store.edit().putString("options", options).apply();
            runOnUiThread(() -> {
                startScreen();
                Home.refresh(MainActivity.this);
            });
        }
        /** Small things the page wants to know again next time. */
        @JavascriptInterface public String note(String name) { return store.getString("note-" + name, ""); }
        @JavascriptInterface public void keepNote(String name, String text) { store.edit().putString("note-" + name, text).apply(); }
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
        /** From now on the app is about this machine. The page starts over then. Nothing waits for the one before. */
        @JavascriptInterface public String use(String id) {
            JSONObject chosen = id.equals(Links.HERE) ? hub.here() : hub.machines().optJSONObject(id);
            if (chosen == null) return "This machine is no longer paired.";
            SshConnection before = connection;
            remember(chosen);
            connection = new SshConnection(chosen, MainActivity.this::remember, MainActivity.this::emit, files, hub);
            before.close();
            return "";
        }
        @JavascriptInterface public String config() { return host == null ? "{}" : host.toString(); }
        @JavascriptInterface public boolean canLock() { return AppLock.available(MainActivity.this); }
        @JavascriptInterface public void request(String data) {
            synchronized (held) {
                if (lock.isLocked()) held.add(data);
                else connection.request(data);
            }
        }
        /** A wish for Hub, which has every machine at hand. The event `answer` follows. */
        @JavascriptInterface public void call(String wish) {
            synchronized (held) {
                if (lock.isLocked()) waiting.add(wish);
                else hub.call(wish);
            }
        }
        /** Shows the page of Android where the person gives this app what it needs. */
        @JavascriptInterface public void allow(String what) { runOnUiThread(() -> askFor(what)); }
        @JavascriptInterface public void cancelPairing() { connection.cancelPairing(); }
        @JavascriptInterface public void send(String data) { if (!lock.isLocked()) connection.send(data); }
        @JavascriptInterface public void resize(int cols, int rows) { connection.resize(cols, rows); }
        @JavascriptInterface public void hideKeyboard() { runOnUiThread(this::hide); }
        @JavascriptInterface public void openApp(String target) {
            runOnUiThread(() -> {
                Intent intent = target.equals("guide") ? new Intent(Intent.ACTION_VIEW, Uri.parse(GUIDE))
                        : getPackageManager().getLaunchIntentForPackage(
                                target.equals("tailscale") ? "com.tailscale.ipn" : "com.termux");
                try {
                    if (intent == null) throw new android.content.ActivityNotFoundException();
                    startActivity(intent);
                } catch (android.content.ActivityNotFoundException ex) {
                    emit("notice", "This app is not on the phone.");
                }
            });
        }
        /** Lets the person choose files. The event `picked` follows, also when they chose none. */
        @JavascriptInterface public void pick() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("*/*")
                            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), PICK);
                } catch (android.content.ActivityNotFoundException ex) {
                    emit("picked", "");
                    emit("notice", "This app is not on the phone.");
                }
            });
        }
        /** The files that were picked or shared, once. */
        @JavascriptInterface public String arrived() {
            synchronized (files) {
                String list = arrived == null ? "[]" : arrived.toString();
                arrived = null;
                return list;
            }
        }
        @JavascriptInterface public void drop(String id) { files.forget(id); }
        @JavascriptInterface public void save(String id) {
            disk.execute(() -> {
                try {
                    files.save(id);
                    emit("saved", "");
                } catch (IOException ex) { emit("notice", ex.getMessage()); }
            });
        }
        /** What the home screen can offer: a list of {name, hue}. */
        @JavascriptInterface public void sessions(String list) {
            runOnUiThread(() -> Home.remember(MainActivity.this, list));
        }
        /** The session chosen on the home screen, once. */
        @JavascriptInterface public String wanted() {
            synchronized (files) {
                String session = wanted == null ? "" : wanted;
                wanted = null;
                return session;
            }
        }
        @JavascriptInterface public void pin(String session) {
            runOnUiThread(() -> {
                if (!Home.pin(MainActivity.this, session)) emit("notice", "The home screen of this phone takes no such icons.");
            });
        }
        /** A link from a terminal, for the phone's own browser. */
        @JavascriptInterface public void browse(String link) {
            Uri uri = Uri.parse(link);
            if (!java.util.Set.of("https", "http", "mailto").contains(String.valueOf(uri.getScheme()))) return;
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
                catch (android.content.ActivityNotFoundException ex) { emit("notice", "This app is not on the phone."); }
            });
        }
        @JavascriptInterface public void web(int port, String path) {
            runOnUiThread(() -> {
                hide();
                web.open(port, path);
                barIcons(true, 0xFF0A0B0C);
            });
        }
        private void hide() {
            getSystemService(android.view.inputmethod.InputMethodManager.class)
                    .hideSoftInputFromWindow(view.getWindowToken(), 0);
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

    @Override public void onBackPressed() { if (!web.back()) emit("back", ""); }
    @Override protected void onStart() {
        super.onStart();
        if (lockWanted() && lock.isDue()) cover();
    }
    @Override protected void onStop() { super.onStop(); lock.stopped(); }
    @Override protected void onResume() {
        super.onResume();
        if (lock.isLocked()) lock.resumed();
        else emit("resume", "");
    }
    @Override protected void onDestroy() {
        destroyed = true;
        getSystemService(android.net.ConnectivityManager.class).unregisterNetworkCallback(network);
        web.close();
        disk.shutdownNow();
        hub.hide(emitter);
        connection.close();
        view.destroy();
        super.onDestroy();
    }
}
