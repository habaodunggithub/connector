package vn.habao.connector;

import android.util.Base64;
import com.jcraft.jsch.*;
import java.io.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class SshConnection {
    private volatile JSONObject host; // null until paired
    private final Pairing pairing = new Pairing();
    private final Consumer<JSONObject> remember;
    private final Function<String, JSONObject> machine;
    private final BiConsumer<String, String> emit;
    private final Files files;
    private volatile Tunnel tunnel;
    private Tunnel databaseTunnel; // Managed on the control executor.
    private int databasePort;
    private final ExecutorService control = Executors.newSingleThreadExecutor();
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private Session session;
    private DeviceIdentity identity;
    private volatile ChannelExec terminal;
    private volatile OutputStream input;
    private volatile boolean closed;

    /** `remember` stores the paired computer, or forgets it when given null. */
    SshConnection(JSONObject host, Consumer<JSONObject> remember, Function<String, JSONObject> machine,
                  BiConsumer<String, String> emit, Files files) {
        this.host = host;
        this.remember = remember;
        this.machine = machine;
        this.emit = emit;
        this.files = files;
    }

    private DeviceIdentity identity() throws Exception {
        if (identity == null) identity = new DeviceIdentity();
        return identity;
    }

    /** Talks to `connector pair` on the computer. A failure leaves the present computer in place. */
    private JSONObject pair(String code) throws Exception {
        JSONObject answer = new JSONObject();
        try {
            JSONObject found = pairing.run(code, identity().publicKey());
            disconnect();
            host = found;
            remember.accept(found);
            return answer.put("paired", true);
        } catch (IOException | org.json.JSONException ex) {
            return answer.put("error", ex.getMessage());
        }
    }

    void cancelPairing() { pairing.cancel(); }

    private void connect() throws Exception {
        if (session == null || !session.isConnected()) session = dial();
    }

    private Session dial() throws Exception { return dial(host); }

    private Session dial(JSONObject paired) throws Exception {
        JSch client = new JSch();
        client.addIdentity(identity(), null);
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

    /** Makes a web page of the computer reachable on this phone and tells the port it got here. */
    private JSONObject web(JSONObject request) throws Exception {
        closeWeb();
        List<Integer> others = new ArrayList<>();
        JSONArray list = request.optJSONArray("others");
        for (int i = 0; list != null && i < list.length(); i++) others.add(list.getInt(i));
        Tunnel next = new Tunnel(this::dial);
        tunnel = next;
        return new JSONObject().put("web", next.open(request.getInt("port"), others));
    }

    void closeWeb() {
        Tunnel old = tunnel;
        tunnel = null;
        if (old != null) old.close();
    }

    private int openDatabaseTunnel() throws Exception {
        if (databaseTunnel != null) return databasePort;
        JSONObject paired = host;
        Tunnel next = new Tunnel(() -> dial(paired));
        try {
            databasePort = next.openLocal(5432);
            databaseTunnel = next;
            return databasePort;
        } catch (Exception ex) {
            next.close();
            throw ex;
        }
    }

    private void closeDatabaseTunnel() {
        if (databaseTunnel != null) databaseTunnel.close();
        databaseTunnel = null;
        databasePort = 0;
    }

    /** Check the paired host before opening a local listener for its PostgreSQL port. */
    private JSONObject databaseResult(String op, JSONObject result) throws Exception {
        if (result.has("error")) return result;
        JSONObject database = result.getJSONObject("database");
        boolean ready = database.optString("state").equals("ready") && database.optInt("port") == 5432;
        if (!ready) closeDatabaseTunnel();
        if (op.equals("databaseTunnel")) {
            if (!ready) return new JSONObject().put("error", "PostgreSQL is not ready on this machine.");
            try { openDatabaseTunnel(); }
            catch (Exception ex) {
                return new JSONObject().put("error", "Could not open the local database tunnel.");
            }
        }
        return result.put("localPort", databasePort);
    }

    /** Sends the bytes of a file after its request. The computer answers when it has them all. */
    private void upload(File file, OutputStream out) {
        long size = Math.max(1, file.length()), done = 0;
        int told = 0;
        byte[] buf = new byte[32768];
        try (InputStream in = new FileInputStream(file); OutputStream sink = out) {
            int n;
            while ((n = in.read(buf)) != -1) {
                sink.write(buf, 0, n);
                done += n;
                int percent = (int) (100 * done / size);
                if (percent >= told + 5) emit.accept("progress", String.valueOf(told = percent));
            }
        } catch (IOException ex) {
            // The computer refused and stopped listening. Its answer says why.
        }
    }

    /** One line about the file, then the file. An error is a line, too. */
    private JSONObject download(InputStream output) throws Exception {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        int c;
        while ((c = output.read()) != -1 && c != '\n')
            if (line.size() < 65536) line.write(c);
        JSONObject answer = new JSONObject(line.toString("UTF-8"));
        if (!answer.has("file")) return answer;
        try {
            return new JSONObject().put("file", files.receive(answer.getJSONObject("file"), output));
        } catch (IOException ex) {
            return new JSONObject().put("error", "The file did not arrive in one piece. Try again.");
        }
    }

    void request(String raw) {
        control.execute(() -> {
            ChannelExec channel = null;
            try {
                JSONObject request = new JSONObject(raw);
                String op = request.getString("op");
                if (op.equals("disconnect")) {
                    disconnect();
                    emit.accept("disconnected", "");
                    return;
                }
                if (op.equals("detach")) {
                    detach();
                    emit.accept("detached", "");
                    return;
                }
                if (op.equals("pair")) {
                    emit.accept("result", pair(request.getString("code")).toString());
                    return;
                }
                if (op.equals("switchMachine")) {
                    JSONObject selected = machine.apply(request.getString("id"));
                    if (selected == null) {
                        emit.accept("result", new JSONObject().put("error", "This machine is no longer paired.").toString());
                        return;
                    }
                    disconnect();
                    host = selected;
                    remember.accept(selected);
                    emit.accept("result", "{}");
                    return;
                }
                if (op.equals("forget")) {
                    disconnect();
                    host = null;
                    remember.accept(null);
                    emit.accept("result", "{}");
                    return;
                }
                if (op.equals("web")) {
                    emit.accept("result", web(request).toString());
                    return;
                }
                if (op.equals("closeDatabaseTunnel")) {
                    closeDatabaseTunnel();
                    emit.accept("result", "{\"localPort\":0}");
                    return;
                }
                if (op.equals("databaseTunnel")) request.put("op", "database");
                if (op.equals("saveDatabaseBackup")) request.put("op", "get");
                byte[] text = null;
                if (op.equals("write")) { // Too long for the command line of a request.
                    text = request.getString("text").getBytes(UTF_8);
                    request.remove("text");
                    request.put("size", text.length);
                }
                File sending = op.equals("put") ? files.file(request.getString("id")) : null;
                if (sending != null) request.put("size", sending.length());
                connect();
                channel = (ChannelExec) session.openChannel("exec");
                String command = "connector " + Base64.encodeToString(request.toString().getBytes(UTF_8),
                        Base64.NO_WRAP | Base64.URL_SAFE);
                channel.setCommand(command);
                InputStream output = channel.getInputStream();
                if (op.equals("attach")) {
                    detach();
                    channel.setPty(true);
                    channel.setPtyType("xterm-256color", request.getInt("cols"), request.getInt("rows"), 0, 0);
                    input = channel.getOutputStream();
                    channel.connect(7000);
                    terminal = channel;
                    emit.accept("attached", "");
                    final ChannelExec active = channel;
                    new Thread(() -> readTerminal(active, output), "tmux-output").start();
                    channel = null;
                } else if (op.equals("get") || op.equals("saveDatabaseBackup")) {
                    channel.connect(7000);
                    JSONObject result = download(output);
                    if (op.equals("saveDatabaseBackup") && result.has("file")) {
                        String id = result.getJSONObject("file").getString("id");
                        try {
                            files.save(id);
                            result = new JSONObject().put("saved", true);
                        } catch (IOException ex) {
                            result = new JSONObject().put("error", ex.getMessage());
                        } finally {
                            files.forget(id);
                        }
                    }
                    emit.accept("result", result.toString());
                } else {
                    OutputStream sink = sending == null && text == null ? null : channel.getOutputStream();
                    channel.connect(7000);
                    if (sending != null) upload(sending, sink);
                    if (text != null) try (OutputStream all = sink) { all.write(text); }
                    catch (IOException refused) {} // The answer says why.
                    // What was written may still be on its way over a slow network, and another disk takes its time.
                    long patience = switch (op) {
                        case "moveItem" -> 300000;
                        case "databaseBackup" -> 130000;
                        case "databaseStart" -> 85000;
                        case "windows" -> 8000;
                        default -> sink != null ? 90000 : 15000;
                    };
                    JSONObject result = new JSONObject(readResponse(output, channel, patience));
                    if (op.equals("database") || op.equals("databaseStart") || op.equals("databaseTunnel"))
                        result = databaseResult(op, result);
                    if (sending != null) files.forget(request.getString("id"));
                    emit.accept("result", result.toString());
                }
            } catch (Exception ex) {
                hangUp();
                String msg = String.valueOf(ex.getMessage());
                boolean lasting = true; // Trying again would not help.
                if (msg.contains("Auth fail") || msg.contains("auth fail"))
                    msg = "The computer does not accept this phone. Pair it again with connector pair.";
                else if (msg.contains("HostKey") || msg.contains("host key"))
                    msg = "The computer’s SSH key has changed. If you know why, pair again.";
                else if (ex instanceof org.json.JSONException)
                    msg = "The computer gave an unexpected answer. Run install.sh there again.";
                else {
                    msg = "The computer could not be reached. Check Tailscale on both devices, and that SSH is on there (connector on).\n" + msg;
                    lasting = false;
                }
                emit.accept(lasting ? "refused" : "failure", msg);
            } finally {
                if (channel != null) channel.disconnect();
            }
        });
    }

    private static String readResponse(InputStream output, ChannelExec channel, long patience) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + patience;
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if (output.available() > 0) {
                int n = output.read(buf);
                if (n < 0) break;
                data.write(buf, 0, n);
                if (data.size() > 2097152) throw new IOException("The answer is too long.");
            } else if (channel.isEOF() || channel.isClosed()) {
                break;
            } else Thread.sleep(15);
        }
        if (!channel.isEOF() && !channel.isClosed()) throw new IOException("The computer took too long to answer.");
        return data.toString("UTF-8");
    }

    private void readTerminal(ChannelExec active, InputStream output) {
        byte[] buf = new byte[16384];
        try {
            int n;
            while ((n = output.read(buf)) != -1 && terminal == active)
                emit.accept("output", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
        } catch (IOException ignored) {
            // The exit status below tells a lost network from a normal end of tmux.
        } finally {
            for (int i = 0; i < 20 && active.getExitStatus() == -1 && active.isConnected(); i++)
                try { Thread.sleep(25); } catch (InterruptedException ex) { break; }
            String how = active.getExitStatus() == -1 ? "lost" : "ended";
            synchronized (this) {
                if (closed) return;
                control.execute(() -> {
                    if (terminal == active) {
                        if (how.equals("lost")) hangUp();
                        else detach();
                        emit.accept(how, "");
                    }
                });
            }
        }
    }

    void send(String data) {
        ChannelExec active = terminal;
        if (active == null) return;
        OutputStream sink = input;
        writer.execute(() -> {
            if (active != terminal) return;
            try {
                sink.write(data.getBytes(UTF_8));
                sink.flush();
            } catch (IOException ex) { active.disconnect(); }
        });
    }

    void resize(int cols, int rows) {
        ChannelExec active = terminal;
        if (active != null) writer.execute(() -> {
            if (active == terminal) active.setPtySize(cols, rows, 0, 0);
        });
    }

    private void detach() {
        ChannelExec old = terminal;
        terminal = null;
        if (old != null) old.disconnect();
    }

    private void disconnect() {
        closeWeb();
        closeDatabaseTunnel();
        hangUp();
    }

    /** Ends the connection, but not an open web page: that has its own, and dials again by itself. */
    private void hangUp() {
        detach();
        if (session != null) session.disconnect();
        session = null;
    }

    synchronized void close() {
        closed = true;
        pairing.cancel();
        closeWeb();
        control.execute(this::disconnect);
        control.shutdown();
        writer.shutdownNow();
    }
}
