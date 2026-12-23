package vn.habao.connector;

import android.util.Base64;
import com.jcraft.jsch.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * Ports of the computer under the same numbers on this phone, while a page of it is open. Each
 * connection of the browser gets its own SSH channel, in an SSH connection apart from the terminal.
 */
final class Tunnel implements Closeable {
    interface Dial { Session open() throws Exception; }

    private final Dial dial;
    private final List<ServerSocket> doors = new ArrayList<>();
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final Semaphore channels = new Semaphore(9); // sshd allows ten in one connection.
    private Session session;
    private volatile boolean closed;

    Tunnel(Dial dial) { this.dial = dial; }

    /** Opens the port of the page, and others its scripts may ask for. Returns the page's port here. */
    int open(int port, List<Integer> others) throws Exception {
        connected(); // Fail now rather than in the page.
        ServerSocket door;
        try { door = door(port, port); }
        catch (IOException taken) { door = door(0, port); }
        for (int other : others)
            if (other != port) try { door(other, other); } catch (IOException ignored) {} // In use on the phone.
        return door.getLocalPort();
    }

    private ServerSocket door(int here, int there) throws IOException {
        ServerSocket door = new ServerSocket();
        try {
            door.setReuseAddress(true);
            door.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), here));
        } catch (IOException ex) {
            door.close();
            throw ex;
        }
        doors.add(door);
        threads.execute(() -> {
            while (!closed) try {
                Socket link = door.accept();
                threads.execute(() -> join(link, there));
            } catch (IOException | RejectedExecutionException ex) { return; }
        });
        return door;
    }

    private synchronized Session connected() throws Exception {
        if (closed) throw new IOException();
        if (session == null || !session.isConnected()) session = dial.open();
        return session;
    }

    private void join(Socket link, int port) {
        ChannelExec channel = null;
        boolean counted = false;
        try (Socket browser = link) {
            channels.acquire();
            counted = true;
            channel = (ChannelExec) connected().openChannel("exec");
            channel.setCommand("connector " + Base64.encodeToString(
                    ("{\"op\":\"tunnel\",\"port\":" + port + "}").getBytes(UTF_8), Base64.NO_WRAP | Base64.URL_SAFE));
            InputStream down = channel.getInputStream();
            OutputStream up = channel.getOutputStream();
            channel.connect(9000);
            final ChannelExec used = channel;
            threads.execute(() -> {
                try { pump(browser.getInputStream(), up); }
                catch (IOException ignored) {}
                finally { used.disconnect(); }
            });
            pump(down, browser.getOutputStream());
        } catch (Exception ignored) {
            // The browser sees a closed connection and says so.
        } finally {
            if (channel != null) channel.disconnect();
            if (counted) channels.release();
        }
    }

    private static void pump(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[32768];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
            out.flush();
        }
    }

    @Override public void close() {
        closed = true;
        for (ServerSocket door : doors) try { door.close(); } catch (IOException ignored) {}
        threads.shutdownNow();
        new Thread(() -> { // Not on the main thread: this writes to the network.
            synchronized (this) { if (session != null) session.disconnect(); }
        }).start();
    }
}
