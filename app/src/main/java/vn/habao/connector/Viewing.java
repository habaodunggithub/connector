package vn.habao.connector;

import java.io.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Lets the page look into files on the machines, as desktop/files.cjs does. The page gets an address that only
 * it knows and reads from there what it needs: a film from the middle, or the last bytes of a large table.
 */
final class Viewing {
    private static final int HEAD = 65536;
    /** sshd gives a connection ten channels. A film that waits for its viewer keeps one. */
    private static final int CHANNELS = 6;
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private final Machines machines;
    private final Map<String, Entry> known = new ConcurrentHashMap<>();
    private final Semaphore channels = new Semaphore(CHANNELS);

    Viewing(Machines machines) { this.machines = machines; }

    private static final class Entry {
        String machine, path;
        volatile long size;
        volatile Object stamp; // names a state of the file; NULL when it may not be changed, null from an old helper
        volatile boolean closed;
        final Set<Machines.Link> reading = ConcurrentHashMap.newKeySet();
    }

    /** What to answer to a request for (a part of) a file. */
    static final class Part {
        final int status;
        final String type;
        final Map<String, String> headers;
        final InputStream body;
        Part(int status, String type, Map<String, String> headers, InputStream body) {
            this.status = status;
            this.type = type;
            this.headers = headers;
            this.body = body;
        }
    }

    private Machines.Link link(Entry entry, long offset) throws IOException, JSONException {
        JSONObject request = new JSONObject().put("op", "fetch").put("path", entry.path).put("offset", offset);
        Machines.Link link;
        try { link = machines.open(entry.machine, request); }
        catch (Machines.Refusal ex) { throw ex; }
        catch (IOException lost) { link = machines.open(entry.machine, request); } // The connection had ended while the phone slept.
        link.out().close();
        return link;
    }

    private static JSONObject about(Machines.Link link) throws IOException, JSONException {
        try { return Machines.header(link.in()).getJSONObject("file"); }
        catch (Machines.Refusal ex) {
            // A helper from before copying existed takes the request for one about a session.
            if (Pattern.compile("session has changed|unknown request", Pattern.CASE_INSENSITIVE).matcher(ex.getMessage()).find())
                throw new Machines.Refusal("Update Connector on the other machine first. On a computer, run install.sh there again, or install.cmd on Windows.");
            throw ex;
        }
    }

    /** The name of the file for the page, its size, and its first bytes, which tell what it is. */
    JSONObject open(String machine, String path) throws IOException, JSONException {
        if (!path.startsWith("/") || path.length() > 4096) throw new Machines.Refusal("This file could not be opened.");
        Entry entry = new Entry();
        entry.machine = machine;
        entry.path = path;
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        try (Machines.Link link = link(entry, 0)) {
            JSONObject about = about(link);
            entry.size = about.getLong("size");
            entry.stamp = about.opt("stamp");
            byte[] buffer = new byte[16384];
            for (int n; head.size() < HEAD && (n = link.in().read(buffer, 0, Math.min(buffer.length, HEAD - head.size()))) != -1; ) head.write(buffer, 0, n);
            if (head.size() < Math.min(HEAD, entry.size)) throw new IOException("The file did not arrive in one piece. Try again.");
        }
        String token = UUID.randomUUID().toString();
        known.put(token, entry);
        return new JSONObject().put("token", token).put("url", "open/" + token).put("size", entry.size).putOpt("stamp", entry.stamp)
                .put("head", Base64.getEncoder().encodeToString(head.toByteArray()));
    }

    void close(String token) {
        Entry entry = known.remove(token);
        if (entry == null) return;
        entry.closed = true;
        for (Machines.Link link : entry.reading) link.close();
    }
    void closeAll() { for (String token : known.keySet()) close(token); }

    private Entry entry(String token) throws IOException {
        Entry entry = known.get(token);
        if (entry == null) throw new Machines.Refusal("This file is no longer here. Open it again.");
        return entry;
    }

    /**
     * Puts `data` in the place of the file. When somebody else changed it since it was opened, the machine refuses,
     * and this answers {changed: true}; with `force` that other change is given up.
     */
    JSONObject save(String token, byte[] data, boolean force) throws IOException, JSONException {
        Entry entry = entry(token);
        if (force) try (Machines.Link link = link(entry, 0)) { entry.stamp = about(link).opt("stamp"); }
        if (entry.stamp == null || entry.stamp == JSONObject.NULL) throw new Machines.Refusal("You may not change this.");
        String sum;
        try {
            StringBuilder digits = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(data)) digits.append(String.format("%02x", b));
            sum = digits.toString();
        } catch (NoSuchAlgorithmException ex) { throw new IOException(ex); }
        JSONObject request = new JSONObject().put("op", "replace").put("path", entry.path).put("stamp", entry.stamp).put("size", data.length).put("sha256", sum);
        try (Machines.Link link = machines.open(entry.machine, request)) {
            try (OutputStream out = link.out()) { out.write(data); }
            catch (IOException refused) {} // The answer says why.
            entry.stamp = Machines.answer(link.in()).get("stamp");
            entry.size = data.length;
        } catch (Machines.Refusal ex) {
            if (ex.getMessage().contains("has changed on the computer")) return new JSONObject().put("changed", true);
            throw ex;
        }
        return new JSONObject().put("size", entry.size).put("stamp", entry.stamp);
    }

    /** The part that `range` asks for, or all of the file when it is empty. */
    Part part(String token, String range) {
        Map<String, String> headers = new HashMap<>(Map.of("Cache-Control", "no-store"));
        Entry entry = known.get(token);
        if (entry == null) return new Part(404, "text/plain", headers, new ByteArrayInputStream(new byte[0]));
        long start = 0, end = entry.size;
        Matcher asked = RANGE.matcher(range);
        boolean some = asked.matches() && !(asked.group(1).isEmpty() && asked.group(2).isEmpty());
        if (some) {
            start = asked.group(1).isEmpty() ? Math.max(0, end - Long.parseLong(asked.group(2))) : Long.parseLong(asked.group(1));
            if (!asked.group(1).isEmpty() && !asked.group(2).isEmpty()) end = Math.min(end, Long.parseLong(asked.group(2)) + 1);
            if (start >= end) {
                headers.put("Content-Range", "bytes */" + entry.size);
                return new Part(416, "text/plain", headers, new ByteArrayInputStream(new byte[0]));
            }
            headers.put("Content-Range", "bytes " + start + "-" + (end - 1) + "/" + entry.size);
        }
        headers.put("Accept-Ranges", "bytes");
        // Chromium looks at the bytes of the other kinds itself.
        String type = entry.path.toLowerCase(Locale.ROOT).endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
        return new Part(some ? 206 : 200, type, headers, new Bytes(entry, start, end));
    }

    /**
     * The bytes of a file from `start` to `end`. The WebView treats every answer as the whole file and steps over
     * what is before a range by itself, so this begins at 0 for it, and only asks the machine once it is read.
     */
    private final class Bytes extends InputStream {
        private final Entry entry;
        private final long start, end;
        private long at; // stepped over, before the first byte is read
        private long left = -1;
        private Machines.Link link;
        private boolean closed;

        Bytes(Entry entry, long start, long end) {
            this.entry = entry;
            this.start = start;
            this.end = end;
        }

        @Override public int available() { return (int) Math.min(Integer.MAX_VALUE, left < 0 ? entry.size - at : left); }

        @Override public long skip(long n) throws IOException {
            if (left < 0) {
                long step = Math.max(0, Math.min(n, entry.size - at));
                at += step;
                return step;
            }
            byte[] rest = new byte[(int) Math.min(n, 16384)];
            return Math.max(0, read(rest, 0, rest.length));
        }

        private synchronized void begin() throws IOException {
            if (closed || entry.closed) throw new IOException("closed");
            long from = at > 0 ? at : start;
            left = Math.max(0, end - from);
            if (left == 0) return;
            try {
                if (!channels.tryAcquire(30, TimeUnit.SECONDS)) throw new IOException("busy");
            } catch (InterruptedException ex) { throw new InterruptedIOException(); }
            try {
                link = link(entry, from);
                entry.reading.add(link);
                if (about(link).getLong("size") != entry.size) throw new Machines.Refusal("The file has changed. Open it again.");
            } catch (IOException | JSONException ex) {
                if (link != null) end();
                else channels.release();
                throw new IOException(ex);
            }
        }

        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            if (left < 0) begin();
            if (left == 0 || length == 0) return left == 0 ? -1 : 0;
            int n = link.in().read(buffer, offset, (int) Math.min(length, left));
            if (n < 0) throw new EOFException("The file did not arrive in one piece. Try again.");
            left -= n;
            if (left == 0) end();
            return n;
        }

        @Override public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 255;
        }

        private synchronized void end() {
            if (link == null) return;
            entry.reading.remove(link);
            link.close();
            link = null;
            channels.release();
        }

        @Override public void close() {
            closed = true;
            end();
        }
    }
}
