package vn.habao.connector;

import android.annotation.SuppressLint;
import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.*;
import android.os.*;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.File;
import java.io.IOException;
import java.net.*;
import java.nio.file.Path;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BiConsumer;
import org.json.*;

/**
 * The part of Connector that is there without its page: every machine of the network, the copies
 * between them, and the door through which others open this phone. Keeper keeps it alive.
 */
final class Hub {
    private static final String HOST_KEY = "connector-host-v1";
    @SuppressLint("StaticFieldLeak") private static Hub only; // Holds the application, not a page of it.
    private final Context context;
    private final SharedPreferences store;
    private final PhoneFiles files;
    private final Guests guests;
    private final Links links, carriers; // Copies travel on connections of their own, so that the page stays quick.
    private final Transfers transfers;
    private final Viewing viewing;
    private final ExecutorService workers = Executors.newCachedThreadPool();
    private final ExecutorService door = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
    private final PowerManager.WakeLock serving, copying;
    private DeviceIdentity identity;
    private PhoneServer server; // Used on `door`, as is `bound`.
    private volatile String bound = "", problem = "";
    private volatile BiConsumer<String, String> page;
    private volatile CompletableFuture<Boolean> decision;

    static synchronized Hub of(Context context) {
        if (only == null) only = new Hub(context.getApplicationContext());
        return only;
    }

    private Hub(Context context) {
        this.context = context;
        store = context.getSharedPreferences("MainActivity", Context.MODE_PRIVATE); // where the app has always kept them
        guests = new Guests(store.getString("guests", "[]"), text -> store.edit().putString("guests", text).apply());
        files = new PhoneFiles(Environment.getExternalStorageDirectory(), this::disks, this::seesFiles, this::about, this::arrived);
        links = new Links(this::identity, this::profile, files);
        carriers = new Links(this::identity, this::profile, files);
        PowerManager power = context.getSystemService(PowerManager.class);
        serving = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "connector:serving");
        copying = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "connector:copying");
        serving.setReferenceCounted(false);
        copying.setReferenceCounted(false);
        transfers = new Transfers(new File(context.getFilesDir(), "transfers.json"), carriers, this::copiesChanged);
        viewing = new Viewing(links);
        workers.execute(transfers::sweep);
        // Tailscale is a VPN to Android. Its address comes and goes with it.
        context.getSystemService(ConnectivityManager.class).registerNetworkCallback(new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_VPN).removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_TRUSTED).build(), new ConnectivityManager.NetworkCallback() {
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties now) { attend(); }
            @Override public void onLost(Network network) { attend(); }
            @Override public void onAvailable(Network network) {
                transfers.hasNetwork();
                attend();
            }
        });
        attend();
    }

    /** The page hears `answer`, `transfers` and what happens while a machine is let in. Null when it is gone. */
    void show(BiConsumer<String, String> page) { this.page = page; }
    void hide(BiConsumer<String, String> page) {
        if (this.page != page) return;
        this.page = null;
        viewing.closeAll();
    }
    Viewing viewing() { return viewing; }
    private void tell(String type, Object value) {
        BiConsumer<String, String> now = page;
        if (now != null) now.accept(type, value.toString());
    }

    synchronized DeviceIdentity identity() throws Exception {
        if (identity == null) identity = new DeviceIdentity();
        return identity;
    }

    String name() {
        String name = Settings.Global.getString(context.getContentResolver(), Settings.Global.DEVICE_NAME);
        return name == null || name.trim().isEmpty() ? Build.MODEL : name.trim();
    }

    // The machines

    private static JSONObject read(String text) {
        try { return new JSONObject(text); }
        catch (JSONException ex) { return new JSONObject(); }
    }

    /** Every paired machine by its id, with the one that the app shows now. */
    JSONObject machines() {
        JSONObject known = read(store.getString("machines", "{}")), current = read(store.getString("host", ""));
        if (current.has("ip")) try { known.put(MainActivity.machineId(current), current); }
        catch (JSONException ignored) {}
        return known;
    }
    /** This phone in the shape of a paired machine. Without an address it is never kept among those. */
    JSONObject here() {
        return new JSONObject(java.util.Map.of("here", true, "platform", "android", "host", name(),
                "home", Environment.getExternalStorageDirectory().toString()));
    }
    private JSONObject profile(String id) { return machines().optJSONObject(id); }

    void add(JSONObject found) throws JSONException {
        String id = MainActivity.machineId(found);
        store.edit().putString("machines", machines().put(id, found).toString()).apply();
        changed(id, false);
    }

    /** A machine was paired again or removed: what was open to it does not count any more. */
    void changed(String id, boolean gone) {
        links.close(id);
        carriers.close(id);
        if (gone) transfers.forget(id);
    }

    private JSONArray list() throws JSONException {
        JSONArray list = new JSONArray().put(new JSONObject().put("id", Links.HERE).put("label", name()).put("host", name())
                .put("ip", address()).put("platform", "android").put("here", true));
        JSONObject known = machines();
        for (Iterator<String> ids = known.keys(); ids.hasNext(); ) {
            String id = ids.next();
            JSONObject host = new JSONObject(known.getJSONObject(id).toString()).put("id", id);
            host.remove("key");
            list.put(host.put("label", host.optString("host").isEmpty() ? host.getString("ip") : host.getString("host")));
        }
        return list;
    }

    /** One wish of the page. `raw` is {n, op, args}; the event `answer` brings {n, result} or {n, error}. */
    void call(String raw) {
        workers.execute(() -> {
            JSONObject answer = new JSONObject();
            try {
                JSONObject wish = new JSONObject(raw);
                answer.put("n", wish.getInt("n"));
                try { answer.put("result", perform(wish.getString("op"), wish.getJSONObject("args"))); }
                catch (IOException ex) { answer.put("error", ex.getMessage()); }
                catch (JSONException ex) { answer.put("error", "The machine gave an unexpected answer."); }
            } catch (JSONException ignored) {}
            tell("answer", answer);
        });
    }

    private Object perform(String op, JSONObject args) throws IOException, JSONException {
        String id = args.optString("id");
        switch (op) {
            case "machines": return list();
            case "request": return ask(id, args.getJSONObject("body"));
            case "latency": return links.latency(id);
            case "openFile": return viewing.open(id, args.getString("path"));
            case "closeFile": viewing.close(args.getString("token")); break;
            case "saveFile":
                return viewing.save(args.getString("token"), Base64.getDecoder().decode(args.getString("data")), args.optBoolean("force"));
            case "remove":
                JSONObject known = machines();
                known.remove(id);
                store.edit().putString("machines", known.toString()).apply();
                changed(id, true);
                return list();
            case "transfers": return transfers.list();
            case "paste": transfers.add(args.getJSONArray("items")); break;
            case "pauseTransfer": transfers.pause(id); break;
            case "resumeTransfer": transfers.resume(id); break;
            case "cancelTransfer": transfers.cancel(id); break;
            case "addBackup": transfers.addBackup(args); break;
            case "removeBackup": transfers.removeBackup(id); break;
            case "runBackup": transfers.runBackup(id); break;
            case "sharing": return sharing();
            case "share":
                store.edit().putBoolean("sharing", args.getBoolean("on")).apply();
                attendNow();
                keep();
                return sharing();
            case "letIn": return letIn();
            case "stopLettingIn": guests.stop(); answer(false); break;
            case "answerGuest": answer(args.getBoolean("ok")); break;
            case "emptyTrash": files.emptyTrash(); return sharing();
            default: throw new Machines.Refusal("Unknown request.");
        }
        return JSONObject.NULL;
    }

    /** Asks a machine, but not for ever: one that went to sleep in the middle never ends its answer. */
    JSONObject ask(String id, JSONObject body) throws IOException, JSONException {
        String op = body.getString("op");
        int patience = op.equals("moveItem") ? 300 : op.equals("databaseBackup") ? 130 : 20;
        Machines.Link link = links.open(id, body);
        ScheduledFuture<?> enough = clock.schedule(link::close, patience, TimeUnit.SECONDS);
        try {
            link.out().close();
            return Machines.answer(link.in());
        } finally {
            enough.cancel(false);
            link.close();
        }
    }

    // What this phone tells about itself

    private JSONObject about(JSONObject request, String caller) throws Exception {
        switch (request.optString("op")) {
            case "usage": return new JSONObject().put("programs", new JSONArray()).put("machine", machine());
            case "status":
                return new JSONObject().put("sessions", new JSONArray()).put("system", glance()).put("net", new JSONObject()
                        .put("host", name()).put("ip", address()).put("state", "Running").put("peers", new JSONArray()).put("health", new JSONArray()));
            case "access": return guests.list(caller);
            case "revoke":
                String ip = request.optString("ip");
                if (ip.equals(caller)) throw new PhoneFiles.Refused("This is the device you are using now.");
                if (!guests.remove(ip)) throw new PhoneFiles.Refused("This device has no access any more.");
                door.execute(() -> { if (server != null) server.drop(ip); });
                return guests.list(caller);
            default: return null;
        }
    }

    private static JSONObject room(String name, File place) throws JSONException {
        long free = place.getUsableSpace();
        return new JSONObject().put("name", name).put("used", place.getTotalSpace() - free).put("free", free);
    }

    private JSONObject battery() throws JSONException {
        BatteryManager battery = context.getSystemService(BatteryManager.class);
        return new JSONObject().put("level", battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)).put("charging", battery.isCharging());
    }

    private ActivityManager.MemoryInfo memory() {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        context.getSystemService(ActivityManager.class).getMemoryInfo(memory);
        return memory;
    }

    private JSONObject glance() throws JSONException {
        ActivityManager.MemoryInfo memory = memory();
        JSONObject room = room("", Environment.getExternalStorageDirectory()), battery = battery();
        return new JSONObject().put("now", System.currentTimeMillis() / 1000)
                .put("memory", Math.round(100 - 100d * memory.availMem / memory.totalMem))
                .put("disk", Math.round(100d * room.getLong("used") / (room.getLong("used") + room.getLong("free"))))
                .put("battery", battery.getInt("level")).put("charging", battery.getBoolean("charging"));
    }

    /** In the shape of connector.py. Android tells apps nothing about the processor and the other programs. */
    private JSONObject machine() throws Exception {
        long down = TrafficStats.getTotalRxBytes(), up = TrafficStats.getTotalTxBytes(), start = SystemClock.elapsedRealtime();
        Thread.sleep(400);
        double time = (SystemClock.elapsedRealtime() - start) / 1000d;
        ActivityManager.MemoryInfo memory = memory();
        JSONObject home = room("Storage", Environment.getExternalStorageDirectory());
        JSONArray places = new JSONArray().put(home);
        for (File disk : disks()) if (!disk.equals(Environment.getExternalStorageDirectory())) places.put(room("SD card", disk));
        String maker = Build.MANUFACTURER.substring(0, 1).toUpperCase(Locale.ROOT) + Build.MANUFACTURER.substring(1);
        return new JSONObject().put("model", Build.MODEL.toLowerCase(Locale.ROOT).startsWith(Build.MANUFACTURER.toLowerCase(Locale.ROOT)) ? Build.MODEL : maker + " " + Build.MODEL)
                .put("os", "Android " + Build.VERSION.RELEASE).put("up", SystemClock.elapsedRealtime() / 1000)
                .put("memory", new JSONObject().put("total", memory.totalMem).put("used", memory.totalMem - memory.availMem))
                .put("disks", new JSONObject().put("home", home).put("places", places))
                .put("battery", battery())
                .put("net", new JSONObject().put("wifi", onWifi()).put("down", Math.max(0, (TrafficStats.getTotalRxBytes() - down) / time))
                        .put("up", Math.max(0, (TrafficStats.getTotalTxBytes() - up) / time)));
    }

    private boolean onWifi() {
        ConnectivityManager net = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities now = net.getNetworkCapabilities(net.getActiveNetwork()); // A VPN has the transports below it, too.
        return now != null && now.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
    }

    private List<File> disks() {
        List<File> disks = new ArrayList<>(List.of(Environment.getExternalStorageDirectory()));
        if (Build.VERSION.SDK_INT >= 30) for (StorageVolume volume : context.getSystemService(StorageManager.class).getStorageVolumes())
            if (!volume.isPrimary() && volume.getDirectory() != null && Environment.MEDIA_MOUNTED.equals(volume.getState())) disks.add(volume.getDirectory());
        return disks;
    }

    boolean seesFiles() {
        return Build.VERSION.SDK_INT >= 30 ? Environment.isExternalStorageManager()
                : context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    /** The gallery and the players of the phone should know about what arrived. */
    private void arrived(Path path) {
        workers.execute(() -> {
            List<String> all = new ArrayList<>();
            try (java.util.stream.Stream<Path> walk = java.nio.file.Files.walk(path)) {
                walk.filter(java.nio.file.Files::isRegularFile).forEach(file -> all.add(file.toString()));
            } catch (IOException | java.io.UncheckedIOException ignored) {}
            MediaScannerConnection.scanFile(context, all.toArray(new String[0]), null, null);
        });
    }

    // The door

    /** The Tailscale address of this phone, or "". Mobile networks use such numbers too, so only the VPN counts. */
    static String address() {
        try {
            for (NetworkInterface link : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!link.getName().startsWith("tun")) continue;
                for (InetAddress own : Collections.list(link.getInetAddresses()))
                    if (own instanceof Inet4Address && Guests.isTailnet(own.getHostAddress())) return own.getHostAddress();
            }
        } catch (SocketException | NullPointerException ignored) {} // No network at all.
        return "";
    }

    boolean isShared() { return store.getBoolean("sharing", false); }

    /** Opens or closes the door, whichever fits what is wanted and what is there. */
    void attend() { door.execute(this::attendHere); }
    private void attendNow() {
        try { door.submit(this::attendHere).get(15, TimeUnit.SECONDS); }
        catch (InterruptedException | ExecutionException | java.util.concurrent.TimeoutException ignored) {} // sharing() tells how it went.
    }
    private void attendHere() {
        String ip = isShared() ? address() : "";
        problem = "";
        try {
            if (server == null && !ip.isEmpty()) server = new PhoneServer(hostKey(), Environment.getExternalStorageDirectory(), guests, files, this::serving);
            if (ip.isEmpty()) { if (server != null) server.stop(); }
            else if (!server.isOpen() || !ip.equals(bound)) server.start(ip, PhoneServer.PORT);
            bound = ip;
        } catch (Exception ex) {
            bound = "";
            problem = "The phone could not open its door for other machines.";
            android.util.Log.w("Connector", problem, ex);
        }
    }

    @SuppressLint("WakelockTimeout") private void serving(boolean busy) {
        if (busy) serving.acquire();
        else serving.acquire(3000); // The next request usually follows at once.
    }

    private static KeyPair hostKey() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (!keys.containsAlias(HOST_KEY)) {
            KeyPairGenerator make = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            make.initialize(new KeyGenParameterSpec.Builder(HOST_KEY, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new java.security.spec.ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build());
            make.generateKeyPair();
        }
        return new KeyPair(keys.getCertificate(HOST_KEY).getPublicKey(), (PrivateKey) keys.getKey(HOST_KEY, null));
    }

    private JSONObject sharing() throws JSONException {
        return guests.list("").put("on", isShared()).put("address", address()).put("open", !bound.isEmpty()).put("problem", problem)
                .put("files", seesFiles()).put("trash", seesFiles() ? files.trashSize() : 0)
                .put("notices", Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
                .put("steady", context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName()));
    }

    /** Shows a code, waits for the machine that knows it, and asks the person before it gets in. */
    private boolean letIn() throws IOException, JSONException {
        attendNow();
        if (address().isEmpty()) throw new Machines.Refusal("Tailscale is off on this phone. Open it and turn it on first.");
        if (bound.isEmpty()) throw new Machines.Refusal(problem.isEmpty() ? "Let other machines in first." : problem);
        JSONObject host;
        try {
            host = new JSONObject().put("user", PhoneServer.USER).put("ip", bound).put("port", PhoneServer.PORT).put("host", name())
                    .put("home", Environment.getExternalStorageDirectory().toString()).put("key", PhoneServer.write(hostKey().getPublic())).put("platform", "android");
        } catch (Exception ex) { throw new IOException(ex); }
        return guests.receive(host, code -> tell("guestCode", code), (name, ip) -> {
            CompletableFuture<Boolean> asked = decision = new CompletableFuture<>();
            JSONObject guest = new JSONObject(Map.of("name", name, "ip", ip));
            tell("guestAsks", guest);
            try { return asked.get(3, TimeUnit.MINUTES); }
            catch (InterruptedException | ExecutionException | java.util.concurrent.TimeoutException ex) { return false; }
        });
    }
    private void answer(boolean ok) {
        CompletableFuture<Boolean> asked = decision;
        if (asked != null) asked.complete(ok);
    }

    // Staying alive

    private void copiesChanged(JSONObject list) {
        tell("transfers", list);
        keep();
        Keeper.update(context);
    }

    JSONObject copies() {
        try { return transfers.list(); }
        catch (JSONException ex) { return new JSONObject(); }
    }

    private boolean kept;
    /** Android ends an app that nobody looks at, unless a service says what it still does. */
    synchronized void keep() {
        boolean active = transfers != null && transfers.isActive(), needed = active || isShared();
        if (active && !copying.isHeld()) copying.acquire(6 * 3600_000L);
        if (!active && copying.isHeld()) copying.release();
        if (needed == kept) return;
        Intent keeper = new Intent(context, Keeper.class);
        try {
            if (needed) context.startForegroundService(keeper);
            else context.stopService(keeper);
            kept = needed;
        } catch (IllegalStateException ex) { // Not from the background. The next look at the app does it.
            android.util.Log.w("Connector", "No service now", ex);
        }
    }
    /** The service has ended, whoever ended it. */
    synchronized void unkept() { kept = false; }
}
