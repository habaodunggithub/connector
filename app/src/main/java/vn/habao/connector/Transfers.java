package vn.habao.connector;

import java.io.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * What is being copied between the machines, as desktop/queue.cjs keeps it. It is written down, so a
 * large copy goes on after the network was gone, after a pause, and after the phone closed the app.
 */
final class Transfers {
    private static final int AT_ONCE = 2, KEPT = 40;
    private static final int[] WAITS = {2, 5, 15, 30, 60, 60, 60, 60}; // seconds before the next try
    /** Said by a machine about a copy that can simply go on. */
    private static final Pattern PASSING = Pattern.compile("one piece|partial copy|did not arrive as it was sent", Pattern.CASE_INSENSITIVE);
    private final File file;
    private final Machines machines;
    private final Consumer<JSONObject> changed;
    private final ExecutorService workers = Executors.newCachedThreadPool();
    private final Map<String, Copying> running = new HashMap<>();
    private List<JSONObject> jobs = new ArrayList<>(), finished = new ArrayList<>(), leftovers = new ArrayList<>(), backups = new ArrayList<>();
    private long told;
    private int[] waits = WAITS;

    Transfers(File file, Machines machines, Consumer<JSONObject> changed) {
        this.file = file;
        this.machines = machines;
        this.changed = changed;
        if (file.exists()) try {
            JSONObject data = new JSONObject(new String(Files.readAllBytes(file.toPath()), UTF_8));
            jobs = items(data, "jobs");
            finished = items(data, "finished");
            leftovers = items(data, "leftovers");
            backups = items(data, "backups");
            // Nothing starts by itself when the app opens: the person may be on a mobile network now.
            for (JSONObject job : jobs) if (!job.optString("state").equals("failed")) job.put("state", "paused").put("rate", 0);
        } catch (IOException | JSONException ex) { file.renameTo(new File(file + ".broken")); }
    }

    void hurry() { waits = new int[] {0, 0, 0}; } // for the tests

    private static List<JSONObject> items(JSONObject data, String name) throws JSONException {
        List<JSONObject> all = new ArrayList<>();
        JSONArray list = data.getJSONArray(name);
        for (int i = 0; i < list.length(); i++) all.add(list.getJSONObject(i));
        return all;
    }

    private void save() {
        try {
            File draft = new File(file + ".tmp");
            Files.write(draft.toPath(), new JSONObject().put("jobs", new JSONArray(jobs)).put("finished", new JSONArray(finished))
                    .put("leftovers", new JSONArray(leftovers)).put("backups", new JSONArray(backups)).toString().getBytes(UTF_8));
            Files.move(draft.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException | JSONException ignored) {} // A full phone. The copies themselves say so.
    }

    /** A picture of now, which later changes leave alone. */
    synchronized JSONObject list() throws JSONException {
        Calendar day = Calendar.getInstance();
        for (int part : new int[] {Calendar.HOUR_OF_DAY, Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND}) day.set(part, 0);
        List<JSONObject> today = new ArrayList<>();
        for (JSONObject item : finished) if (item.optLong("time") >= day.getTimeInMillis()) today.add(item);
        return new JSONObject(new JSONObject().put("jobs", new JSONArray(jobs)).put("finished", new JSONArray(today))
                .put("backups", new JSONArray(backups)).toString());
    }

    synchronized boolean isActive() {
        for (JSONObject job : jobs) if (job.optString("state").matches("running|waiting")) return true;
        return false;
    }

    /** Progress is told a few times a second, everything else at once. */
    private synchronized void tell(boolean now) {
        long time = System.nanoTime() / 1_000_000;
        if (!now && time - told < 300) return;
        told = time;
        if (now) save();
        try { changed.accept(list()); } catch (JSONException ignored) {}
    }

    private JSONObject find(String id) throws Machines.Refusal {
        for (JSONObject job : jobs) if (job.optString("id").equals(id)) return job;
        throw new Machines.Refusal("This copy has already ended.");
    }

    private static String number() {
        StringBuilder hex = new StringBuilder();
        SecureRandom random = new SecureRandom();
        for (int i = 0; i < 16; i++) hex.append(Character.forDigit(random.nextInt(16), 16));
        return hex.toString();
    }

    synchronized void add(JSONArray items) throws JSONException {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i), job = new JSONObject().put("id", number()).put("state", "waiting").put("done", 0).put("total", 0);
            for (String key : new String[] {"from", "to", "path", "folder", "name"}) job.put(key, item.getString(key));
            job.put("cut", item.optBoolean("cut")).put("directory", item.optBoolean("directory"));
            for (String key : new String[] {"as", "backup"}) if (item.has(key)) job.put(key, item.getString(key));
            jobs.add(job);
        }
        next();
    }

    /** Starts what may run now, and tells how things stand. */
    private synchronized void next() {
        for (JSONObject job : jobs) {
            if (running.size() >= AT_ONCE) break;
            String id = job.optString("id");
            if (job.optString("state").equals("waiting") && !running.containsKey(id)) run(id, job);
        }
        tell(true);
    }

    private void set(JSONObject job, Object... pairs) {
        try { for (int i = 0; i < pairs.length; i += 2) job.put((String) pairs[i], pairs[i + 1]); }
        catch (JSONException ignored) {} // Only a number that is none.
    }

    /** What the copying thread reads, while this class goes on writing in its own. */
    private static JSONObject copyOf(JSONObject job) {
        try { return new JSONObject(job.toString()); }
        catch (JSONException ex) { throw new IllegalStateException(ex); }
    }

    /** The speed over the last seconds. */
    private static final class Pace {
        private final ArrayDeque<long[]> marks = new ArrayDeque<>();
        long rate;
        void at(long done, boolean checking) {
            long now = System.nanoTime() / 1_000_000;
            if (checking) marks.clear();
            else if (marks.isEmpty() || now - marks.getLast()[0] > 250) {
                while (!marks.isEmpty() && now - marks.getFirst()[0] >= 4000) marks.removeFirst();
                marks.add(new long[] {now, done});
            }
            if (!marks.isEmpty() && now - marks.getFirst()[0] > 700) rate = 1000 * (done - marks.getFirst()[1]) / (now - marks.getFirst()[0]);
        }
    }

    private void run(String id, JSONObject job) {
        Pace pace = new Pace();
        int[] failures = {0};
        Copying[] now = {null};
        Copying.Progress progress = (done, total, checking) -> {
            synchronized (this) {
                if (running.get(id) != now[0]) return;
                if (done > job.optLong("done")) failures[0] = 0;
                pace.at(done, checking);
                job.remove("error");
                set(job, "done", done, "total", total, "checking", checking, "rate", pace.rate);
                tell(false);
            }
        };
        now[0] = new Copying(machines, copyOf(job), progress);
        running.put(id, now[0]);
        job.remove("error");
        set(job, "state", "running", "rate", 0, "checking", true);
        workers.execute(() -> {
            for (;;) {
                Copying copying = now[0];
                try {
                    JSONObject result = copying.run();
                    synchronized (this) {
                        if (running.get(id) == copying) finish(job, result);
                    }
                    break;
                } catch (Exception ex) {
                    synchronized (this) {
                        if (running.get(id) != copying || copying.isStopped()) break;
                        boolean passes = ex instanceof Machines.Refusal ? PASSING.matcher(ex.getMessage()).find()
                                : ex instanceof IOException || ex instanceof JSONException;
                        if (!passes || failures[0] >= waits.length) {
                            set(job, "state", "failed", "error", ex instanceof IOException ? ex.getMessage() : "The copy could not go on.", "rate", 0);
                            break;
                        }
                        set(job, "error", "Waiting for the network", "rate", 0);
                        pace.rate = 0;
                        tell(true);
                        try { wait(1000L * waits[failures[0]++] + 1); } // hasNetwork() ends it early.
                        catch (InterruptedException closing) { return; }
                        if (running.get(id) != copying) break;
                        now[0] = new Copying(machines, copyOf(job), progress);
                        running.put(id, now[0]);
                    }
                }
            }
            synchronized (this) {
                if (running.get(id) == now[0]) running.remove(id);
                next();
            }
            sweep();
        });
    }

    /** The network is there again, so what waits for it need not wait longer. */
    synchronized void hasNetwork() { notifyAll(); }

    private void finish(JSONObject job, JSONObject result) throws JSONException {
        jobs.remove(job);
        JSONObject item = new JSONObject();
        for (String key : new String[] {"id", "name", "from", "to", "folder", "cut", "directory", "total"}) item.put(key, job.get(key));
        item.put("saved", result.getString("saved")).put("skipped", result.getJSONArray("skipped").length()).put("time", System.currentTimeMillis());
        // A cut whose original had to stay is worth a word.
        item.put("stayed", job.getBoolean("cut") && !job.getString("from").equals(job.getString("to")) && !result.getBoolean("trashed"));
        finished.add(0, item);
        while (finished.size() > KEPT) finished.remove(finished.size() - 1);
        for (JSONObject backup : backups) if (backup.getString("id").equals(job.optString("backup")))
            backup.put("last", System.currentTimeMillis()).put("saved", result.getString("saved"));
    }

    private void stop(JSONObject job, String state) {
        set(job, "state", state, "rate", 0);
        Copying copying = running.remove(job.optString("id"));
        if (copying != null) workers.execute(copying::stop); // Closing a link may wait for the network.
        notifyAll();
    }

    synchronized void pause(String id) throws IOException {
        stop(find(id), "paused");
        next();
    }

    synchronized void resume(String id) throws IOException {
        JSONObject job = find(id);
        if (running.containsKey(id)) return;
        job.remove("error");
        set(job, "state", "waiting");
        next();
    }

    synchronized void cancel(String id) throws IOException, JSONException {
        JSONObject job = find(id);
        stop(job, "cancelled");
        jobs.remove(job);
        leftovers.add(new JSONObject().put("id", id).put("to", job.getString("to")).put("folder", job.getString("folder")));
        next();
        workers.execute(this::sweep);
    }

    /** Removes what had arrived of cancelled copies. A machine that is off now gets another chance later. */
    void sweep() {
        List<JSONObject> todo;
        synchronized (this) { todo = new ArrayList<>(leftovers); }
        for (JSONObject item : todo) {
            try { Copying.discard(machines, item.getString("to"), item.getString("folder"), item.getString("id")); }
            catch (Machines.Refusal ex) {
                synchronized (this) { set(item, "tries", item.optInt("tries") + 1); }
                if (item.optInt("tries") < 4) continue;
            } catch (IOException | JSONException ex) { continue; }
            synchronized (this) {
                leftovers.remove(item);
                save();
            }
        }
    }

    /** A machine that was removed takes its copies and backups with it. */
    synchronized void forget(String machine) {
        for (JSONObject job : new ArrayList<>(jobs)) if (concerns(job, machine)) stop(job, "cancelled");
        for (List<JSONObject> list : List.of(jobs, leftovers, backups)) list.removeIf(item -> concerns(item, machine));
        next();
    }
    private static boolean concerns(JSONObject item, String machine) {
        return item.optString("from").equals(machine) || item.optString("to").equals(machine);
    }

    // Backups: a folder that is copied to another machine under the day's date, whenever it is asked for.

    synchronized void addBackup(JSONObject wanted) throws JSONException {
        boolean known = false;
        JSONObject backup = new JSONObject().put("id", number());
        for (String key : new String[] {"from", "path", "name", "to"}) backup.put(key, wanted.getString(key));
        for (JSONObject item : backups)
            known |= concerns(item, backup.getString("to")) && item.getString("from").equals(backup.getString("from"))
                    && item.getString("to").equals(backup.getString("to")) && item.getString("path").equals(backup.getString("path"));
        if (!known) backups.add(backup);
        tell(true);
    }

    synchronized void removeBackup(String id) {
        backups.removeIf(item -> item.optString("id").equals(id));
        tell(true);
    }

    void runBackup(String id) throws IOException, JSONException {
        JSONObject backup = null;
        synchronized (this) {
            for (JSONObject item : backups) if (item.getString("id").equals(id)) backup = new JSONObject(item.toString());
            if (backup == null) throw new Machines.Refusal("This backup is no longer set up.");
            for (JSONObject job : jobs) if (job.optString("backup").equals(id)) throw new Machines.Refusal("This backup is already running.");
        }
        String to = backup.getString("to"), name = "Connector backups";
        String home = machines.ask(to, new JSONObject().put("op", "browse").put("path", "~")).getJSONObject("directory").getString("path");
        try { machines.ask(to, new JSONObject().put("op", "mkdir").put("path", home).put("name", name)); }
        catch (Machines.Refusal there) {} // The next request says when it is not that.
        String folder = home + "/" + name;
        machines.ask(to, new JSONObject().put("op", "browse").put("path", folder));
        String day = new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
        add(new JSONArray().put(backup.put("folder", folder).put("as", backup.getString("name") + " " + day).put("directory", true).put("backup", id)));
    }

    synchronized void close() {
        for (Copying copying : running.values()) copying.stop();
        running.clear();
        workers.shutdownNow();
        save();
    }
}
