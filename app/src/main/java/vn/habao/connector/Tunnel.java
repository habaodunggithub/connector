package vn.habao.connector;

import com.jcraft.jsch.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

/**
 * Loopback listeners for a paired computer. Each local connection gets its own SSH channel.
 */
final class Tunnel implements Closeable {
    interface Dial { Session open() throws Exception; }

    private final Dial dial;
    private final boolean windows;
    private final List<ServerSocket> doors = new CopyOnWriteArrayList<>();
    private final Set<Socket> clients = ConcurrentHashMap.newKeySet();
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final Semaphore channels;
    private Session session;
    private volatile boolean closed;

    Tunnel(Dial dial, boolean windows) {
        this.dial = dial;
        this.windows = windows;
        // sshd allows ten in one connection. On Windows it takes a while to notice that one has ended.
        channels = new Semaphore(windows ? 7 : 9);
    }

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

    int openLocal(int port) throws Exception {
        connected();
        return door(0, port).getLocalPort();
    }

    private ServerSocket door(int here, int there) throws IOException {
        ServerSocket door = new ServerSocket();
        try {
            door.setReuseAddress(true);
            door.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), here));
            doors.add(door);
            threads.execute(() -> accept(door, there));
            return door;
        } catch (RejectedExecutionException ex) {
            door.close();
            throw new IOException("The tunnel is closed.", ex);
        } catch (IOException ex) {
            door.close();
            throw ex;
        }
    }

    private void accept(ServerSocket door, int there) {
        while (!closed) {
            Socket link;
            try { link = door.accept(); } catch (IOException ex) { return; }
            clients.add(link);
            try {
                threads.execute(() -> join(link, there));
            } catch (RejectedExecutionException ex) {
                clients.remove(link);
                try { link.close(); } catch (IOException ignored) {}
                return;
            }
        }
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
            byte[] ahead;
            InputStream down;
            OutputStream up;
            for (int left = 5; ; left--) {
                Session through = connected();
                channel = (ChannelExec) through.openChannel("exec");
                ahead = Links.ask(channel, "{\"op\":\"tunnel\",\"port\":" + port + "}", windows, false);
                down = channel.getInputStream();
                up = channel.getOutputStream();
                try {
                    channel.connect(9000);
                    break;
                } catch (JSchException full) { // Nothing was sent yet, so it may be tried again.
                    if (left == 0 || !through.isConnected()) throw full;
                    Thread.sleep(150);
                }
            }
            Links.first(up, ahead);
            final OutputStream there = up;
            final ChannelExec used = channel;
            threads.execute(() -> {
                try { pump(browser.getInputStream(), there); }
                catch (IOException ignored) {}
                finally { used.disconnect(); }
            });
            pump(down, browser.getOutputStream());
        } catch (Exception ignored) {
            // The browser sees a closed connection and says so.
        } finally {
            clients.remove(link);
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
        for (Socket link : clients) try { link.close(); } catch (IOException ignored) {}
        new Thread(() -> { // Not on the main thread: this writes to the network.
            synchronized (this) { if (session != null) session.disconnect(); }
        }).start();
    }
}
