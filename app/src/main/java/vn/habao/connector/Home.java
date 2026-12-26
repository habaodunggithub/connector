package vn.habao.connector;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.*;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Ways into a session from the phone's home screen: a widget, the menu of the app's icon, and icons
 * of single sessions. They show the names from the last time the app was open, and connect to nothing.
 */
public final class Home extends AppWidgetProvider {
    private static final String KEY = "sessions";
    private static final int[] CELLS = {R.id.cell0, R.id.cell1, R.id.cell2, R.id.cell3};
    private static final int[] FIELDS = {R.drawable.h0, R.drawable.h1, R.drawable.h2, R.drawable.h3, R.drawable.h4};

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("MainActivity", Context.MODE_PRIVATE); // The one of the app's screen.
    }

    /** `list` holds {name, hue}, at most as many as the widget has room for. */
    static void remember(Context context, String list) {
        if (list.equals(store(context).getString(KEY, "[]"))) return;
        store(context).edit().putString(KEY, list).apply();
        refresh(context);
    }

    static void refresh(Context context) {
        AppWidgetManager widgets = AppWidgetManager.getInstance(context);
        if (widgets != null)
            for (int id : widgets.getAppWidgetIds(new ComponentName(context, Home.class))) draw(context, widgets, id);
        List<ShortcutInfo> shortcuts = new ArrayList<>();
        JSONArray sessions = sessions(context);
        for (int i = 0; i < sessions.length(); i++) shortcuts.add(shortcut(context, sessions.optJSONObject(i).optString("name")));
        ShortcutManager manager = context.getSystemService(ShortcutManager.class);
        try { if (manager != null) manager.setDynamicShortcuts(shortcuts); }
        catch (IllegalStateException | IllegalArgumentException ignored) {} // Locked, or more than the phone takes.
    }

    /** Asks the home screen for an icon of one session. False when it cannot have one. */
    static boolean pin(Context context, String name) {
        ShortcutManager manager = context.getSystemService(ShortcutManager.class);
        return manager != null && manager.isRequestPinShortcutSupported()
                && manager.requestPinShortcut(shortcut(context, name), null);
    }

    /** The session an intent asks for, or null. */
    static String wanted(Intent intent) {
        Uri uri = intent.getData();
        return uri != null && "connector".equals(uri.getScheme()) ? uri.getSchemeSpecificPart() : null;
    }

    private static String activeMachine(Context context) {
        try { return MainActivity.machineId(new JSONObject(store(context).getString("host", ""))); }
        catch (JSONException ex) { return ""; }
    }

    private static JSONArray sessions(Context context) {
        try { return new JSONArray(store(context).getString(KEY, "[]")); }
        catch (JSONException ex) { return new JSONArray(); }
    }

    private static Intent open(Context context, String name) {
        Intent intent = new Intent(Intent.ACTION_VIEW).setClass(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return name == null ? intent : intent.setData(Uri.fromParts("connector", name, activeMachine(context)));
    }

    private static ShortcutInfo shortcut(Context context, String name) {
        return new ShortcutInfo.Builder(context, "session:" + activeMachine(context) + ":" + name).setShortLabel(name)
                .setIcon(Icon.createWithResource(context, R.mipmap.icon)).setIntent(open(context, name)).build();
    }

    private static void draw(Context context, AppWidgetManager widgets, int id) {
        JSONArray sessions = sessions(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget);
        Bundle size = widgets.getAppWidgetOptions(id);
        boolean low = size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 200) < 110;
        int count = Math.min(sessions.length(), low ? 2 : 4), flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        for (int i = 0; i < CELLS.length; i++) {
            views.setViewVisibility(CELLS[i], i < count ? View.VISIBLE : View.GONE);
            if (i >= count) continue;
            JSONObject session = sessions.optJSONObject(i);
            String name = session.optString("name");
            views.setTextViewText(CELLS[i], name);
            views.setInt(CELLS[i], "setBackgroundResource", FIELDS[Math.floorMod(session.optInt("hue"), FIELDS.length)]);
            views.setOnClickPendingIntent(CELLS[i], PendingIntent.getActivity(context, i, open(context, name), flags));
        }
        views.setViewVisibility(R.id.second, count > 2 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.first, count > 0 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.empty, count > 0 ? View.GONE : View.VISIBLE);
        boolean vietnamese = store(context).getString("options", "").contains("\"lang\":\"vi\"");
        views.setTextViewText(R.id.empty, vietnamese ? "Mở Connector để hiện các phiên ở đây" : "Open Connector to show your sessions here");
        views.setOnClickPendingIntent(R.id.empty, PendingIntent.getActivity(context, 9, open(context, null), flags));
        widgets.updateAppWidget(id, views);
    }

    @Override public void onUpdate(Context context, AppWidgetManager widgets, int[] ids) {
        for (int id : ids) draw(context, widgets, id);
    }
    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager widgets, int id, Bundle size) {
        draw(context, widgets, id);
    }
}
