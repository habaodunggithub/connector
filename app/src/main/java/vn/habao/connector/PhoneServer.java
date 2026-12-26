package vn.habao.connector;

import java.io.*;
import java.net.InetSocketAddress;
import java.security.KeyPair;
import java.security.PublicKey;
import java.time.Duration;
import java.util.Base64;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.apache.sshd.common.config.keys.PublicKeyEntry;
import org.apache.sshd.common.keyprovider.KeyPairProvider;
import org.apache.sshd.common.session.SessionContext;
import org.apache.sshd.common.util.OsUtils;
import org.apache.sshd.common.util.io.PathUtils;
import org.apache.sshd.core.CoreModuleProperties;
import org.apache.sshd.server.Environment;
import org.apache.sshd.server.ExitCallback;
import org.apache.sshd.server.SshServer;
import org.apache.sshd.server.auth.pubkey.UserAuthPublicKeyFactory;
import org.apache.sshd.server.channel.ChannelSession;
import org.apache.sshd.server.command.Command;
import org.apache.sshd.server.forward.RejectAllForwardingFilter;
import org.json.JSONException;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * Lets paired machines open the files of this phone over SSH. Each request is one command, as on a
 * computer. There is no shell, no password and no forwarding, and it only listens on Tailscale.
 */
final class PhoneServer {
    static final int PORT = 8823;
    static final String USER = "connector";
    private final KeyPair hostKey;
    private final Guests guests;
    private final PhoneFiles files;
    private final Consumer<Boolean> busy;
    private final AtomicInteger working = new AtomicInteger();
    private ExecutorService workers;
    private SshServer server;

    /** `busy` hears when the first request starts and when the last one has ended. */
    PhoneServer(KeyPair hostKey, File home, Guests guests, PhoneFiles files, Consumer<Boolean> busy) {
        this.hostKey = hostKey;
        this.guests = guests;
        this.files = files;
        this.busy = busy;
        PathUtils.setUserHomeFolderResolver(home::toPath); // A phone has none, and the library asks for one.
    }

    static String write(PublicKey key) { return PublicKeyEntry.toString(key); }

    synchronized void start(String ip, int port) throws IOException {
        stop();
        SshServer next = SshServer.setUpDefaultServer();
        next.setHost(ip);
        next.setPort(port);
        next.setKeyPairProvider(KeyPairProvider.wrap(hostKey));
        next.setUserAuthFactories(Collections.singletonList(UserAuthPublicKeyFactory.INSTANCE));
        next.setPublickeyAuthenticator((user, key, session) -> USER.equals(user) && guests.allows(write(key), address(session)));
        next.setForwardingFilter(RejectAllForwardingFilter.INSTANCE);
        next.setShellFactory(null);
        next.setSubsystemFactories(Collections.emptyList());
        next.setCommandFactory((channel, command) -> new Request(command, address(channel.getSession())));
        CoreModuleProperties.AUTH_TIMEOUT.set(next, Duration.ofSeconds(20));
        CoreModuleProperties.MAX_CONCURRENT_SESSIONS.set(next, 8); // for one device
        next.start();
        workers = Executors.newCachedThreadPool();
        server = next;
    }

    synchronized boolean isOpen() { return server != null && server.isOpen(); }

    synchronized void stop() {
        if (server == null) return;
        try { server.stop(true); }
        catch (IOException ignored) {}
        workers.shutdownNow();
        server = null;
    }

    /** Ends what a machine that lost its access has open. */
    synchronized void drop(String ip) {
        if (server != null) server.getActiveSessions().stream().filter(s -> address(s).equals(ip)).forEach(s -> s.close(true));
    }

    private static String address(SessionContext session) {
        return session.getRemoteAddress() instanceof InetSocketAddress from && from.getAddress() != null
                ? from.getAddress().getHostAddress() : "";
    }

    private final class Request implements Command {
        private final String command, caller;
        private InputStream in;
        private OutputStream out;
        private ExitCallback done;

        Request(String command, String caller) {
            this.command = command;
            this.caller = caller;
        }
        @Override public void setInputStream(InputStream in) { this.in = in; }
        @Override public void setOutputStream(OutputStream out) { this.out = out; }
        @Override public void setErrorStream(OutputStream err) {}
        @Override public void setExitCallback(ExitCallback done) { this.done = done; }
        @Override public void destroy(ChannelSession channel) {}

        @Override public void start(ChannelSession channel, Environment env) {
            workers.execute(() -> {
                if (working.getAndIncrement() == 0) busy.accept(true);
                try { answer(); }
                catch (IOException ignored) {} // The other side has gone.
                finally {
                    if (working.decrementAndGet() == 0) busy.accept(false);
                    done.onExit(0);
                }
            });
        }

        private void answer() throws IOException {
            JSONObject request;
            try {
                if (!command.matches("connector [A-Za-z0-9_-]{1,65536}={0,2}")) throw new IllegalArgumentException();
                request = new JSONObject(new String(Base64.getUrlDecoder().decode(command.substring(10)), UTF_8));
            } catch (IllegalArgumentException | JSONException ex) {
                out.write("{\"error\":\"Invalid SSH request.\"}\n".getBytes(UTF_8));
                out.flush();
                return;
            }
            files.serve(request, caller, in, out);
        }
    }

    static { OsUtils.setAndroid(System.getProperty("java.vendor", "").contains("Android")); }
}
