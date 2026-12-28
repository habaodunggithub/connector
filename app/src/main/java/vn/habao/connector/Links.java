package vn.habao.connector;

import com.jcraft.jsch.*;
import java.io.*;
import java.util.Base64;
import java.util.Map;
import java.util.concurrent.*;
import java.util.function.Function;
import org.json.JSONException;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Keeps one SSH connection to each machine that is in use. Requests to this phone take no network. */
final class Links implements Machines {
    static final String HERE = "here";
    private final Callable<? extends Identity> identity;
    private final Function<String, JSONObject> profile;
    private final PhoneFiles files;
    private final Map<String, Session> open = new ConcurrentHashMap<>();
    private final Map<String, Object> doors = new ConcurrentHashMap<>();
    private final ExecutorService local = Executors.newCachedThreadPool();

    /** `profile` gives the paired machine with an id, or null. */
    Links(Callable<? extends Identity> identity, Function<String, JSONObject> profile, PhoneFiles files) {
        this.identity = identity;
        this.profile = profile;
        this.files = files;
    }

    static Session dial(Identity identity, JSONObject paired) throws JSchException, JSONException {
        JSch client = new JSch();
        client.addIdentity(identity, null);
        String ip = paired.getString("ip");
        int port = paired.getInt("port");
        String knownHost = (port == 22 ? ip : "[" + ip + "]:" + port) + " " + paired.getString("key") + "\n";
        client.setKnownHosts(new ByteArrayInputStream(knownHost.getBytes(UTF_8)));
        Session next = client.getSession(paired.getString("user"), ip, port);
        next.setConfig("StrictHostKeyChecking", "yes");
        next.setConfig("server_host_key", "ecdsa-sha2-nistp256");
        next.setConfig("kex", "ecdh-sha2-nistp256");
        next.setConfig("PreferredAuthentications", "publickey");
        next.setConfig("PubkeyAcceptedAlgorithms", "rsa-sha2-512,rsa-sha2-256");
        next.setServerAliveInterval(12000);
        next.setServerAliveCountMax(2);
        next.connect(9000);
        return next;
    }

    /** One line for the person when a machine does not let this phone in or cannot be reached. */
    static IOException explain(Exception ex) {
        String message = String.valueOf(ex.getMessage());
        if (message.toLowerCase().contains("auth fail"))
            return new Refusal("The machine does not accept this phone. Pair it again.");
        if (message.contains("HostKey") || message.contains("host key"))
            return new Refusal("The SSH key of the machine has changed. If you know why, pair again.");
        return new IOException("The machine could not be reached.", ex);
    }

    private Session session(String id) throws IOException {
        synchronized (doors.computeIfAbsent(id, key -> new Object())) { // Nobody dials a machine twice at the same time.
            Session known = open.get(id);
            if (known != null && known.isConnected()) return known;
            JSONObject paired = profile.apply(id);
            if (paired == null) throw new Refusal("This machine is no longer paired.");
            try {
                Session next = dial(identity.call(), paired);
                open.put(id, next);
                return next;
            } catch (Exception ex) { throw explain(ex); }
        }
    }

    static boolean windows(JSONObject paired) { return paired != null && paired.optString("platform").equals("windows"); }

    /**
     * Gives a channel its request, before it connects. sshd on Windows gives every request of a connection the
     * command of the first one, so there the request goes ahead of the data: write what this returns, if anything,
     * as soon as the channel is connected.
     */
    static byte[] ask(ChannelExec channel, String request, boolean windows, boolean terminal) {
        String command = "connector " + Base64.getUrlEncoder().encodeToString(request.getBytes(UTF_8));
        channel.setCommand(windows ? "connector -" : command);
        return windows ? (command + (terminal ? "\r" : "\n")).getBytes(UTF_8) : null;
    }

    static void first(OutputStream out, byte[] ahead) throws IOException {
        if (ahead == null) return;
        out.write(ahead);
        out.flush();
    }

    @Override public Link open(String id, JSONObject request) throws IOException {
        if (id.equals(HERE)) return here(request);
        String text = request.toString();
        if (text.getBytes(UTF_8).length > 49000) throw new Refusal("The request is too long."); // 65536 once encoded
        Session session = session(id);
        try {
            ChannelExec channel = (ChannelExec) session.openChannel("exec");
            byte[] ahead = ask(channel, text, windows(profile.apply(id)), false);
            InputStream in = channel.getInputStream();
            OutputStream out = channel.getOutputStream();
            channel.connect(9000);
            first(out, ahead);
            return link(in, out, channel::disconnect);
        } catch (JSchException ex) {
            // Whatever is wrong with it, the next request starts with a new connection.
            if (open.remove(id, session)) session.disconnect();
            throw explain(ex);
        }
    }

    private static Link link(InputStream in, OutputStream out, Runnable end) {
        return new Link() {
            @Override public InputStream in() { return in; }
            @Override public OutputStream out() { return out; }
            @Override public void close() { end.run(); }
        };
    }

    private Link here(JSONObject request) throws IOException {
        PipedOutputStream out = new PipedOutputStream(), answer = new PipedOutputStream();
        PipedInputStream source = new PipedInputStream(out, 1 << 17), in = new PipedInputStream(answer, 1 << 17);
        Future<?> work = local.submit(() -> {
            try (answer; source) { files.serve(request, HERE, source, answer); }
            catch (IOException ignored) {} // Nobody waits for the answer any more.
        });
        return link(in, out, () -> {
            try { in.close(); out.close(); } catch (IOException ignored) {}
            work.cancel(true);
        });
    }

    /** Milliseconds to the SSH server and back: the time in which it opens an empty channel. */
    double latency(String id) throws IOException {
        if (id.equals(HERE)) return 0;
        Session session = session(id);
        long start = System.nanoTime();
        try {
            Channel channel = session.openChannel("session");
            channel.connect(8000);
            double time = (System.nanoTime() - start) / 1e6;
            channel.disconnect();
            return time;
        } catch (JSchException ex) {
            if (open.remove(id, session)) session.disconnect();
            throw explain(ex);
        }
    }

    void close(String id) {
        Session old = open.remove(id);
        if (old != null) old.disconnect();
    }

    void closeAll() { for (String id : open.keySet()) close(id); }
}
