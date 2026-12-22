package vn.habao.connector;

import android.content.Context;
import android.util.Base64;
import com.jcraft.jsch.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.function.BiConsumer;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class SshConnection {
    private final Context context;
    private final JSONObject host;
    private final BiConsumer<String, String> emit;
    private final ExecutorService control = Executors.newSingleThreadExecutor();
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private Session session;
    private DeviceIdentity identity;
    private volatile ChannelExec terminal;
    private volatile OutputStream input;
    private volatile boolean closed;

    SshConnection(Context context, JSONObject host, BiConsumer<String, String> emit) {
        this.context = context;
        this.host = host;
        this.emit = emit;
    }

    private void connect() throws Exception {
        if (session != null && session.isConnected()) return;
        JSch client = new JSch();
        if (identity == null) identity = new DeviceIdentity(context);
        client.addIdentity(identity, null);
        String ip = host.getString("ip");
        int port = host.getInt("port");
        String knownHost = (port == 22 ? ip : "[" + ip + "]:" + port) + " " + host.getString("key") + "\n";
        client.setKnownHosts(new ByteArrayInputStream(knownHost.getBytes(UTF_8)));
        Session next = client.getSession(host.getString("user"), ip, port);
        next.setConfig("StrictHostKeyChecking", "yes");
        next.setConfig("server_host_key", "ecdsa-sha2-nistp256");
        next.setConfig("kex", "ecdh-sha2-nistp256");
        next.setConfig("PreferredAuthentications", "publickey");
        next.setConfig("PubkeyAcceptedAlgorithms", "rsa-sha2-512,rsa-sha2-256");
        next.setServerAliveInterval(12000);
        next.setServerAliveCountMax(2);
        next.connect(9000);
        session = next;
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
                connect();
                channel = (ChannelExec) session.openChannel("exec");
                String command = "connector " + Base64.encodeToString(raw.getBytes(UTF_8),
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
                } else {
                    channel.connect(7000);
                    String result = readResponse(output, channel);
                    emit.accept("result", new JSONObject(result).toString());
                }
            } catch (Exception ex) {
                disconnect();
                String msg = String.valueOf(ex.getMessage());
                if (msg.contains("Auth fail") || msg.contains("auth fail"))
                    msg = "Máy chủ từ chối khóa SSH. Hãy kiểm tra IP Tailscale của điện thoại và ghép lại khóa qua USB.";
                else if (msg.contains("HostKey") || msg.contains("host key"))
                    msg = "Khóa máy chủ không khớp. Hãy kiểm tra lại máy Linux.";
                else if (ex instanceof org.json.JSONException)
                    msg = "Máy chủ không trả về dữ liệu Connector. Hãy kiểm tra cấu hình SSH.";
                else msg = "Không kết nối được SSH. Kiểm tra Tailscale và máy chủ. " + msg;
                emit.accept("failure", msg);
            } finally {
                if (channel != null) channel.disconnect();
            }
        });
    }

    private static String readResponse(InputStream output, ChannelExec channel) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 15000;
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if (output.available() > 0) {
                int n = output.read(buf);
                if (n < 0) break;
                data.write(buf, 0, n);
                if (data.size() > 2097152) throw new IOException("Phản hồi quá lớn.");
            } else if (channel.isEOF() || channel.isClosed()) {
                break;
            } else Thread.sleep(15);
        }
        if (!channel.isEOF() && !channel.isClosed()) throw new IOException("Quá thời gian chờ.");
        return data.toString("UTF-8");
    }

    private void readTerminal(ChannelExec active, InputStream output) {
        byte[] buf = new byte[16384];
        try {
            int n;
            while ((n = output.read(buf)) != -1 && terminal == active)
                emit.accept("output", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
        } catch (IOException ignored) {
            // A lost network and a normal tmux exit both return to the session list.
        } finally {
            synchronized (this) {
                if (closed) return;
                control.execute(() -> {
                    if (terminal == active) {
                        detach();
                        emit.accept("ended", "");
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
        detach();
        if (session != null) session.disconnect();
        session = null;
    }

    synchronized void close() {
        closed = true;
        control.execute(this::disconnect);
        control.shutdown();
        writer.shutdownNow();
    }
}
