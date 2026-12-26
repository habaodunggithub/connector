package vn.habao.connector;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import org.json.JSONArray;
import org.json.JSONObject;

/** Keeps the app running while other machines may open this phone, or while files are on their way. */
public final class Keeper extends Service {
    private static final int NOTICE = 1;
    private static final String CHANNEL = "working";
    private static Keeper running;
    private static String shown = "";

    /** After a restart of the phone, or an update of the app, the door opens again by itself. */
    public static final class Awake extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) { Hub.of(context).keep(); }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        running = this;
        Hub hub = Hub.of(this);
        NotificationManager notices = getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel(CHANNEL, say(this, "Working in the background", "Chạy nền"), NotificationManager.IMPORTANCE_LOW));
        Notification notice = notice(this, shown = text(this, hub));
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTICE, notice);
        } catch (IllegalStateException ex) { // Android started it again by itself, but does not let it work now.
            stopSelf();
            return START_NOT_STICKY;
        }
        hub.attend();
        hub.keep();
        return START_STICKY;
    }

    @Override public void onDestroy() {
        running = null;
        Hub.of(this).unkept();
        super.onDestroy();
    }

    /** Brings the notice up to date with the copies. */
    static void update(Context context) {
        if (running == null) return;
        String text = text(context, Hub.of(context));
        if (text.equals(shown)) return;
        shown = text;
        context.getSystemService(NotificationManager.class).notify(NOTICE, notice(context, text));
    }

    private static String text(Context context, Hub hub) {
        JSONArray jobs = hub.copies().optJSONArray("jobs");
        long done = 0, total = 0;
        int count = 0;
        for (int i = 0; jobs != null && i < jobs.length(); i++) {
            JSONObject job = jobs.optJSONObject(i);
            if (!job.optString("state").matches("running|waiting")) continue;
            count++;
            done += job.optLong("done");
            total += job.optLong("total");
        }
        String percent = total > 0 ? " · " + 100 * done / total + "%" : "";
        if (count > 0) return say(context, count == 1 ? "Copying" : "Copying " + count + " items", count == 1 ? "Đang chép" : "Đang chép " + count + " mục") + percent;
        return say(context, "Paired machines can open this phone", "Các máy đã ghép mở được điện thoại này");
    }

    private static Notification notice(Context context, String text) {
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.notice).setContentTitle("Connector").setContentText(text)
                .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).build();
    }

    private static String say(Context context, String english, String vietnamese) {
        String options = context.getSharedPreferences("MainActivity", MODE_PRIVATE).getString("options", "{}");
        try { return "vi".equals(new JSONObject(options).optString("lang")) ? vietnamese : english; }
        catch (org.json.JSONException ex) { return english; }
    }
}
