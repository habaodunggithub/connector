package vn.habao.connector;

import java.io.*;
import java.util.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * Carries one file or folder from a machine to another, the bytes passing through this phone. The
 * steps are those of desktop/transfer.cjs. Run it again with the same id after it failed or was
 * stopped: what already arrived is not sent again.
 */
final class Copying {
    interface Progress { void at(long done, long total, boolean checking); }
    static final class Stopped extends IOException {}

    private final Machines machines;
    private final JSONObject job; // id, from, to, path, folder and maybe as, cut
    private final Progress progress;
    private final Set<Machines.Link> open = new HashSet<>();
    private volatile boolean stopped;
    private long done, total;

    Copying(Machines machines, JSONObject job, Progress progress) {
        this.machines = machines;
        this.job = job;
        this.progress = progress;
    }

    /** Ends every link at once, also in the middle of a file. */
    void stop() {
        stopped = true;
        List<Machines.Link> links;
        synchronized (open) { links = new ArrayList<>(open); }
        links.forEach(Machines.Link::close);
    }
    boolean isStopped() { return stopped; }

    private Machines.Link open(String id, JSONObject request) throws IOException {
        if (stopped) throw new Stopped();
        Machines.Link link = machines.open(id, request);
        synchronized (open) { open.add(link); }
        if (stopped) {
            close(link);
            throw new Stopped();
        }
        return link;
    }
    private void close(Machines.Link link) {
        synchronized (open) { open.remove(link); }
        link.close();
    }

    private JSONObject ask(String id, JSONObject request) throws IOException, JSONException {
        Machines.Link link = open(id, request);
        try {
            link.out().close();
            return Machines.answer(link.in());
        } catch (Machines.Refusal ex) {
            // A helper from before copying existed takes the request for one about a session.
            if (ex.getMessage().matches("(?i).*(session has changed|unknown request).*"))
                throw new Machines.Refusal("Update Connector on the other machine first. On a computer, run install.sh there again, or install.cmd on Windows.");
            throw ex;
        } finally { close(link); }
    }

    private JSONObject staged(String op) throws JSONException {
        return new JSONObject().put("op", op).put("directory", job.getString("folder")).put("id", job.getString("id"));
    }

    private JSONObject tree() throws IOException, JSONException {
        return ask(job.getString("from"), new JSONObject().put("op", "tree").put("path", job.getString("path"))).getJSONObject("tree");
    }

    /** Returns {saved, skipped, trashed}. */
    JSONObject run() throws IOException, JSONException {
        String from = job.getString("from"), to = job.getString("to"), path = job.getString("path");
        boolean cut = job.optBoolean("cut");
        if (cut && from.equals(to)) {
            JSONObject moved = ask(from, new JSONObject().put("op", "moveItem").put("path", path).put("to", job.getString("folder")));
            return new JSONObject().put("saved", moved.getString("path")).put("skipped", new JSONArray()).put("trashed", false);
        }
        JSONObject tree = tree();
        JSONArray entries = tree.getJSONArray("entries");
        JSONObject stage = ask(to, staged("stage")), have = stage.getJSONObject("have");
        String old = tree.getString("name"), name = job.optString("as").isEmpty() ? old : job.getString("as");
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            if (entry.optBoolean("directory")) continue;
            total += entry.getLong("size");
            done += Math.min(have.optLong(name + entry.getString("path").substring(old.length())), entry.getLong("size"));
        }
        if (total - done > stage.getLong("free")) throw new Machines.Refusal("The other machine does not have enough free space.");

        String parent = path.replaceAll("/+$", "");
        parent = parent.substring(0, parent.lastIndexOf('/') + 1);
        JSONArray folders = new JSONArray(), files = new JSONArray();
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            String target = name + entry.getString("path").substring(old.length()), source = parent + entry.getString("path");
            if (entry.optBoolean("directory")) {
                folders.put(target);
                continue;
            }
            progress.at(done, total, true);
            JSONObject digest = ask(from, new JSONObject().put("op", "digest").put("path", source));
            long size = digest.getLong("size"), offset = have.optLong(target);
            if (size != entry.getLong("size")) throw new Machines.Refusal("The file has changed. Start the copy again.");
            files.put(new JSONObject().put("path", target).put("size", size).put("sha256", digest.getString("sha256")));
            if (!have.has(target) || offset < size) carry(source, target, offset, size);
        }

        progress.at(done, total, true);
        byte[] manifest = new JSONObject().put("name", name).put("directories", folders).put("files", files).toString().getBytes(UTF_8);
        String saved = send(staged("commit").put("length", manifest.length), new ByteArrayInputStream(manifest), false).getString("saved");
        boolean trashed = false;
        // The original goes to the trash only when all of it was copied and nothing changed meanwhile.
        if (cut && tree.getJSONArray("skipped").length() == 0 && tree().toString().equals(tree.toString())) {
            ask(from, new JSONObject().put("op", "trash").put("path", path));
            trashed = true;
        }
        return new JSONObject().put("saved", saved).put("skipped", tree.getJSONArray("skipped")).put("trashed", trashed);
    }

    private void carry(String source, String target, long offset, long size) throws IOException, JSONException {
        Machines.Link link = open(job.getString("from"), new JSONObject().put("op", "fetch").put("path", source).put("offset", offset));
        try {
            link.out().close();
            Machines.header(link.in());
            send(staged("deposit").put("path", target).put("offset", offset).put("length", size - offset), link.in(), true);
        } finally { close(link); }
    }

    /** Sends a request with the bytes that belong to it. The answer decides, for the machine counts them itself. */
    private JSONObject send(JSONObject request, InputStream source, boolean counted) throws IOException, JSONException {
        Machines.Link link = open(job.getString("to"), request);
        try {
            IOException problem = null;
            byte[] buffer = new byte[1 << 15];
            try (OutputStream out = link.out()) {
                for (int n; (n = source.read(buffer)) != -1; ) {
                    out.write(buffer, 0, n);
                    if (!counted) continue;
                    done += n;
                    progress.at(done, total, false);
                }
            } catch (IOException ex) { problem = ex; }
            if (stopped) throw new Stopped();
            try { return Machines.answer(link.in()); }
            catch (Machines.Refusal ex) { throw ex; }
            catch (IOException ex) { throw problem == null ? ex : problem; }
        } finally { close(link); }
    }

    /** Removes what had arrived of a copy that was given up. */
    static void discard(Machines machines, String to, String folder, String id) throws IOException, JSONException {
        machines.ask(to, new JSONObject().put("op", "discard").put("directory", folder).put("id", id));
    }
}
