package vn.habao.connector;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.*;

import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.Identity;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.Session;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.nio.file.Files; // not the one of this package
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Stream;
import org.json.*;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

/** The phone's files, its SSH server and its copies, between two real folders and with the helper of a computer. */
public class TransfersTest {
    @Rule public TemporaryFolder place = new TemporaryFolder();
    private Path phone, computer;
    private PhoneFiles files;
    private Transfers transfers;
    private final List<AutoCloseable> open = new ArrayList<>();
    private final List<Path> arrived = new CopyOnWriteArrayList<>();
    private volatile long dropAfter; // the network goes after so many bytes of big.bin

    @Before public void prepare() throws Exception {
        phone = place.newFolder("phone").toPath();
        computer = place.newFolder("computer").toPath();
        files = new PhoneFiles(phone.toFile(), List::of, () -> true, (request, caller) -> null, arrived::add);
        write(phone.resolve("DCIM/Ảnh Tết/một.jpg"), 70_000);
        write(phone.resolve("DCIM/Ảnh Tết/big.bin"), 3_000_000);
        write(phone.resolve("DCIM/empty.txt"), 0);
        Files.createDirectories(phone.resolve("DCIM/nothing"));
        Files.createDirectories(computer.resolve("inbox"));
    }
    @After public void end() throws Exception { for (AutoCloseable item : open) item.close(); }

    private static void write(Path path, int size) throws IOException {
        byte[] data = new byte[size];
        new Random(size).nextBytes(data);
        Files.createDirectories(path.getParent());
        Files.write(path, data);
    }

    /** The phone as "here" and the real helper as "computer", which sshd would start in the same way. */
    private Machines machines() {
        Links links = new Links(() -> null, id -> null, files);
        return (id, request) -> {
            if (id.equals(Links.HERE)) return links.open(id, request);
            if (id.equals("off")) throw new IOException("The machine could not be reached.");
            Process helper = python(request);
            InputStream in = helper.getInputStream();
            if (request.optString("op").equals("fetch") && dropAfter > 0 && request.optString("path").endsWith("big.bin")) {
                in = new LimitedStream(in, dropAfter);
                dropAfter = 0;
            }
            InputStream output = in;
            return new Machines.Link() {
                @Override public InputStream in() { return output; }
                @Override public OutputStream out() { return helper.getOutputStream(); }
                @Override public void close() { helper.destroy(); }
            };
        };
    }
    private Process python(JSONObject request) throws IOException {
        ProcessBuilder start = new ProcessBuilder("python3", "-I", new File("../host/connector.py").getAbsolutePath())
                .redirectError(new File("/dev/null"));
        start.environment().put("HOME", computer.toString());
        start.environment().put("LC_ALL", "C.UTF-8");
        start.environment().put("SSH_ORIGINAL_COMMAND", "connector " + Base64.getUrlEncoder().encodeToString(request.toString().getBytes(UTF_8)));
        return start.start();
    }
    private static final class LimitedStream extends FilterInputStream {
        private long left;
        LimitedStream(InputStream in, long left) { super(in); this.left = left; }
        @Override public int read() throws IOException { return left-- > 0 ? super.read() : -1; }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = super.read(b, off, (int) Math.min(len, left));
            left -= n;
            return n;
        }
    }

    private void start(Machines machines) {
        transfers = new Transfers(new File(place.getRoot(), "transfers.json"), machines, list -> {});
        transfers.hurry();
        open.add(transfers::close);
    }
    private JSONObject job(String from, String to, String path, String folder, boolean cut) throws JSONException {
        return new JSONObject().put("from", from).put("to", to).put("path", path).put("folder", folder)
                .put("name", path.substring(path.lastIndexOf('/') + 1)).put("cut", cut).put("directory", true);
    }
    private JSONObject finished(int count) throws Exception {
        long end = System.nanoTime() + 30_000_000_000L;
        for (;;) {
            JSONObject list = transfers.list();
            JSONArray jobs = list.getJSONArray("jobs");
            for (int i = 0; i < jobs.length(); i++)
                if (!jobs.getJSONObject(i).getString("to").equals("off") && jobs.getJSONObject(i).getString("state").equals("failed")) throw new AssertionError(jobs.getJSONObject(i).toString());
            if (list.getJSONArray("finished").length() >= count) return list.getJSONArray("finished").getJSONObject(0);
            assertTrue("It takes too long: " + list, System.nanoTime() < end);
            Thread.sleep(20);
        }
    }
    private static Map<String, String> content(Path folder) throws IOException {
        Map<String, String> all = new TreeMap<>();
        try (Stream<Path> walk = Files.walk(folder)) {
            for (Path path : (Iterable<Path>) walk::iterator)
                all.put(folder.relativize(path).toString(), Files.isDirectory(path) ? "folder" : Arrays.hashCode(Files.readAllBytes(path)) + "");
        }
        return all;
    }

    @Test public void copiesBothWaysWithoutReplacing() throws Exception {
        start(machines());
        Map<String, String> before = content(phone.resolve("DCIM"));
        transfers.add(new JSONArray().put(job("here", "computer", phone + "/DCIM", computer + "/inbox", false)));
        assertEquals(computer + "/inbox/DCIM", finished(1).getString("saved"));
        assertEquals(before, content(computer.resolve("inbox/DCIM")));
        transfers.add(new JSONArray().put(job("computer", "here", computer + "/inbox/DCIM", phone.toString(), true)));
        assertEquals(phone + "/DCIM (2)", finished(2).getString("saved"));
        assertEquals(before, content(phone.resolve("DCIM (2)")));
        assertEquals(before, content(phone.resolve("DCIM")));
        assertFalse(Files.exists(computer.resolve("inbox/DCIM"))); // It was cut.
        assertEquals(List.of(phone.resolve("DCIM (2)")), arrived);
        assertEquals(Set.of("DCIM", "DCIM (2)"), content(phone).keySet().stream().filter(k -> !k.contains("/") && !k.isEmpty()).collect(java.util.stream.Collectors.toSet()));
    }

    @Test public void goesOnWhereTheNetworkStopped() throws Exception {
        write(computer.resolve("big.bin"), 5_000_000);
        dropAfter = 2_000_000;
        List<Long> offsets = new CopyOnWriteArrayList<>();
        Machines machines = machines();
        start((id, request) -> {
            if (request.optString("op").equals("deposit")) offsets.add(request.optLong("offset"));
            return machines.open(id, request);
        });
        transfers.add(new JSONArray().put(job("computer", "here", computer + "/big.bin", phone.toString(), false)));
        finished(1);
        assertEquals(2, offsets.size());
        assertTrue("It started again at " + offsets.get(1), offsets.get(1) > 1_990_000);
        assertArrayEquals(Files.readAllBytes(computer.resolve("big.bin")), Files.readAllBytes(phone.resolve("big.bin")));
    }

    @Test public void pausesResumesAndCancels() throws Exception {
        Machines machines = machines();
        CountDownLatch reached = new CountDownLatch(1), release = new CountDownLatch(1);
        start((id, request) -> {
            if (request.optString("op").equals("deposit") && release.getCount() > 0) {
                reached.countDown();
                try { release.await(); } catch (InterruptedException ex) { throw new IOException(ex); }
            }
            return machines.open(id, request);
        });
        transfers.add(new JSONArray().put(job("here", "computer", phone + "/DCIM", computer + "/inbox", false)));
        assertTrue(reached.await(10, TimeUnit.SECONDS));
        String id = transfers.list().getJSONArray("jobs").getJSONObject(0).getString("id");
        transfers.pause(id);
        release.countDown();
        assertEquals("paused", transfers.list().getJSONArray("jobs").getJSONObject(0).getString("state"));
        assertFalse(transfers.isActive());
        transfers.resume(id);
        finished(1);
        transfers.add(new JSONArray().put(job("here", "off", phone + "/DCIM", "/x", false)).put(job("here", "computer", phone + "/DCIM", computer + "/inbox", false)));
        finished(2);
        Thread.sleep(100);
        JSONObject failed = transfers.list().getJSONArray("jobs").getJSONObject(0);
        assertEquals("failed", failed.getString("state"));
        assertEquals("The machine could not be reached.", failed.getString("error"));
        transfers.cancel(failed.getString("id"));
        assertEquals(0, transfers.list().getJSONArray("jobs").length());
    }

    @Test public void backsUpUnderTheDate() throws Exception {
        start(machines());
        transfers.addBackup(new JSONObject().put("from", "here").put("to", "computer").put("path", phone + "/DCIM").put("name", "DCIM"));
        String id = transfers.list().getJSONArray("backups").getJSONObject(0).getString("id");
        transfers.runBackup(id);
        String day = java.time.LocalDate.now().toString();
        assertEquals(computer + "/Connector backups/DCIM " + day, finished(1).getString("saved"));
        assertTrue(transfers.list().getJSONArray("backups").getJSONObject(0).getLong("last") > 0);
    }

    @Test public void answersLikeTheHelperOfAComputer() throws Exception {
        write(phone.resolve("notes.md"), 0);
        Files.write(phone.resolve("notes.md"), "xin chào\n".getBytes(UTF_8));
        write(phone.resolve(".hidden"), 3);
        Files.createSymbolicLink(phone.resolve("link"), phone.resolve("DCIM"));
        Path twin = place.getRoot().toPath().resolve("computer");
        for (Map.Entry<String, String> e : content(phone).entrySet()) {
            Path from = phone.resolve(e.getKey()), to = twin.resolve(e.getKey());
            if (Files.exists(to, LinkOption.NOFOLLOW_LINKS)) continue;
            Files.copy(from, to, LinkOption.NOFOLLOW_LINKS);
            if (!Files.isSymbolicLink(from)) Files.setLastModifiedTime(to, Files.getLastModifiedTime(from));
        }
        Files.delete(twin.resolve("inbox"));
        Files.delete(twin.resolve("link"));
        Files.createSymbolicLink(twin.resolve("link"), twin.resolve("DCIM"));
        for (String text : new String[] {
                "{'op':'browse','path':'~'}", "{'op':'browse','path':'~','hidden':true,'query':'I'}", "{'op':'browse','path':'~/DCIM'}",
                "{'op':'browse','path':'~/none'}", "{'op':'browse','path':'~/notes.md'}", "{'op':'browse','path':'x'}", "{'op':'browse','path':'~','offset':-1}",
                "{'op':'tree','path':'~/DCIM'}", "{'op':'tree','path':'~/link'}", "{'op':'tree','path':'~/gone'}", "{'op':'tree','path':'/'}",
                "{'op':'digest','path':'~/DCIM/empty.txt'}", "{'op':'digest','path':'~/DCIM'}", "{'op':'digest','path':'~/no'}",
                "{'op':'mkdir','path':'~','name':'DCIM'}", "{'op':'mkdir','path':'~','name':'a/b'}", "{'op':'mkdir','path':'~/DCIM','name':'mới'}",
                "{'op':'renameItem','path':'~/notes.md','name':'DCIM'}", "{'op':'renameItem','path':'~/notes.md','name':'..'}", "{'op':'renameItem','path':'~/notes.md','name':'ghi chú.md'}",
                "{'op':'moveItem','path':'~/DCIM','to':'~/DCIM/mới'}", "{'op':'moveItem','path':'~','to':'~/DCIM'}", "{'op':'moveItem','path':'~/ghi chú.md','to':'~/DCIM'}",
                "{'op':'trash','path':'~/DCIM/ghi chú.md'}", "{'op':'trash','path':'~'}", "{'op':'trash','path':'~/.local/share/Trash'}",
                "{'op':'untrash','path':'~/.local/share/Trash/files/ghi chú.md'}", "{'op':'untrash','path':'~/DCIM/ghi chú.md'}",
                "{'op':'stage','directory':'~','id':'x'}", "{'op':'stage','directory':'~','id':'0123456789abcdef'}", "{'op':'discard','directory':'~','id':'0123456789abcdef'}",
                "{'op':'fetch','path':'~/DCIM/ghi chú.md','offset':4}", "{'op':'fetch','path':'~/DCIM/ghi chú.md','offset':99}", "{'op':'get','path':'~/DCIM/ghi chú.md'}",
        }) {
            JSONObject request = new JSONObject(text.replace('\'', '"'));
            String expected = read(python(request).getInputStream()), said = read(serve(request));
            assertEquals(text, plain(expected, twin), plain(said, phone));
        }
    }
    private String plain(String answer, Path home) throws JSONException {
        int end = answer.indexOf('\n');
        JSONObject first = new JSONObject(answer.substring(0, end));
        JSONObject inner = first.optJSONObject("directory");
        // What a folder weighs and how much room there is differ from disk to disk.
        JSONArray entries = inner == null ? new JSONArray() : inner.getJSONArray("entries");
        for (int i = 0; i < entries.length(); i++) {
            JSONObject e = entries.getJSONObject(i);
            if (e.getBoolean("directory") || e.getBoolean("link")) e.put("size", 0).put("modified", 0);
        }
        first.remove("free");
        // Files of the phone can only be read, and so it says nothing about changing them.
        if (first.has("file")) first.getJSONObject("file").remove("stamp");
        return sorted(first).replace(home.toString(), "~").replace("text/markdown", "application/octet-stream") + answer.substring(end);
    }
    private static String sorted(Object value) throws JSONException {
        if (value instanceof JSONArray list) {
            StringBuilder all = new StringBuilder("[");
            for (int i = 0; i < list.length(); i++) all.append(sorted(list.get(i))).append(", ");
            return all + "]";
        }
        if (!(value instanceof JSONObject object)) return String.valueOf(value);
        TreeMap<String, String> all = new TreeMap<>();
        for (Iterator<String> keys = object.keys(); keys.hasNext(); ) {
            String key = keys.next();
            all.put(key, sorted(object.get(key)));
        }
        return all.toString();
    }
    private InputStream serve(JSONObject request) throws IOException {
        ByteArrayOutputStream answer = new ByteArrayOutputStream();
        files.serve(request, "", new ByteArrayInputStream(new byte[0]), answer);
        return new ByteArrayInputStream(answer.toByteArray());
    }
    private static String read(InputStream in) throws IOException { return new String(in.readAllBytes(), UTF_8); }

    @Test public void letsInOnlyWhomThePersonLetIn() throws Exception {
        String ip = "127.0.0.1";
        KeyPairGenerator make = KeyPairGenerator.getInstance("EC");
        make.initialize(256);
        String[] stored = {"[]"};
        Guests guests = new Guests("[]", text -> stored[0] = text);
        PhoneServer server = new PhoneServer(make.generateKeyPair(), phone.toFile(), guests, files, busy -> {});
        KeyPair hostKey = make.generateKeyPair();
        server = new PhoneServer(hostKey, phone.toFile(), guests, files, busy -> {});
        int port;
        try (ServerSocket free = new ServerSocket(0)) { port = free.getLocalPort(); }
        server.start(ip, port);
        open.add(server::stop);

        com.jcraft.jsch.KeyPair own = com.jcraft.jsch.KeyPair.genKeyPair(new JSch(), com.jcraft.jsch.KeyPair.RSA, 2048);
        ByteArrayOutputStream secret = new ByteArrayOutputStream(), open = new ByteArrayOutputStream();
        own.writePrivateKey(secret);
        own.writePublicKey(open, "");
        JSch holder = new JSch();
        holder.addIdentity("test", secret.toByteArray(), null, null);
        Identity identity = holder.getIdentityRepository().getIdentities().get(0);
        String key = open.toString("UTF-8").trim();
        JSONObject profile = new JSONObject().put("ip", ip).put("port", port).put("user", PhoneServer.USER).put("key", PhoneServer.write(hostKey.getPublic()));
        Links links = new Links(() -> identity, id -> id.equals("phone") ? profile : null, null);
        this.open.add(links::closeAll);
        JSONObject browse = new JSONObject().put("op", "browse").put("path", "~");
        String refused = assertThrows(Machines.Refusal.class, () -> links.ask("phone", browse)).getMessage();
        assertEquals("The machine does not accept this phone. Pair it again.", refused);

        java.lang.reflect.Method allow = Guests.class.getDeclaredMethod("allow", String.class, String.class, String.class);
        allow.setAccessible(true);
        allow.invoke(guests, key, "100.64.0.9", "elsewhere"); // The right key from another address does not count.
        assertThrows(Machines.Refusal.class, () -> links.ask("phone", browse));
        allow.invoke(guests, key, ip, "laptop");
        assertEquals(phone.toString(), links.ask("phone", browse).getJSONObject("directory").getString("path"));
        assertTrue(links.latency("phone") > 0);
        assertTrue(stored[0].contains("laptop"));

        start(links("phone", links));
        transfers.add(new JSONArray().put(job("phone", "computer", phone + "/DCIM", computer + "/inbox", false)));
        finished(1);
        assertEquals(content(phone.resolve("DCIM")), content(computer.resolve("inbox/DCIM")));

        Session session = Links.dial(identity, profile);
        ChannelExec shell = (ChannelExec) session.openChannel("exec");
        shell.setCommand("id");
        InputStream said = shell.getInputStream();
        shell.connect();
        assertEquals("{\"error\":\"Invalid SSH request.\"}\n", read(said));
        assertThrows(JSchException.class, () -> session.openChannel("shell").connect(3000));
        assertThrows(JSchException.class, () -> session.getStreamForwarder("127.0.0.1", port).connect(3000));
        guests.remove(ip);
        server.drop(ip);
        Thread.sleep(200);
        assertFalse(session.isConnected());
        assertThrows(Machines.Refusal.class, () -> links.ask("phone", browse));
    }
    private Machines links(String name, Links links) {
        Machines others = machines();
        return (id, request) -> (id.equals(name) ? links : others).open(id, request);
    }
}
