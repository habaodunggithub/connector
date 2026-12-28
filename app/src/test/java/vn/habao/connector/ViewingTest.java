package vn.habao.connector;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.*;

import java.io.*;
import java.nio.file.*;
import java.nio.file.Files; // not the one of this package
import java.util.*;
import org.json.JSONObject;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

/** Looking into files of a computer, with its real helper. */
public class ViewingTest {
    @Rule public TemporaryFolder place = new TemporaryFolder();
    private int asked, lost;
    private final Set<Process> running = new HashSet<>();
    private final Viewing viewing = new Viewing((id, request) -> {
        asked++;
        if (lost-- > 0) throw new IOException("The machine could not be reached.");
        ProcessBuilder start = new ProcessBuilder("python3", "-I", new File("../host/connector.py").getAbsolutePath()).redirectError(new File("/dev/null"));
        start.environment().put("HOME", place.getRoot().toString());
        start.environment().put("SSH_ORIGINAL_COMMAND", "connector " + Base64.getUrlEncoder().encodeToString(request.toString().getBytes(UTF_8)));
        Process helper = start.start();
        running.add(helper);
        return new Machines.Link() {
            @Override public InputStream in() { return helper.getInputStream(); }
            @Override public OutputStream out() { return helper.getOutputStream(); }
            @Override public void close() { helper.destroy(); running.remove(helper); }
        };
    });

    private Path file(byte[] data) throws IOException { return Files.write(place.getRoot().toPath().resolve("tệp.bin"), data); }
    private static String read(Path file) throws IOException { return new String(Files.readAllBytes(file), UTF_8); }
    private static byte[] some(int size) {
        byte[] data = new byte[size];
        new Random(size).nextBytes(data);
        return data;
    }
    private static byte[] all(Viewing.Part part) throws IOException { try (InputStream in = part.body) { return in.readAllBytes(); } }

    @Test public void readsTheWholeAndParts() throws Exception {
        byte[] data = some(300_000);
        JSONObject open = viewing.open("computer", file(data).toString());
        String token = open.getString("token");
        assertEquals(data.length, open.getLong("size"));
        assertArrayEquals(Arrays.copyOf(data, 65536), Base64.getDecoder().decode(open.getString("head")));
        assertArrayEquals(data, all(viewing.part(token, "")));

        Viewing.Part part = viewing.part(token, "bytes=100000-100099");
        assertEquals(206, part.status);
        assertEquals("bytes 100000-100099/300000", part.headers.get("Content-Range"));
        assertArrayEquals(Arrays.copyOfRange(data, 100000, 100100), all(part));
        assertArrayEquals(Arrays.copyOfRange(data, 299990, 300000), all(viewing.part(token, "bytes=-10")));
        assertArrayEquals(Arrays.copyOfRange(data, 299000, 300000), all(viewing.part(token, "bytes=299000-")));
        assertEquals(416, viewing.part(token, "bytes=300000-").status);
        assertEquals(0, running.size());
    }

    /** The WebView steps over what is before a range. That must not be read, and not be left out twice. */
    @Test public void stepsOverWithoutReading() throws Exception {
        byte[] data = some(200_000);
        String token = viewing.open("computer", file(data).toString()).getString("token");
        asked = 0;
        InputStream in = viewing.part(token, "bytes=150000-150009").body;
        assertEquals(200_000, in.available());
        assertEquals(150_000, in.skip(150_000));
        assertEquals(0, asked);
        assertArrayEquals(Arrays.copyOfRange(data, 150000, 150010), in.readAllBytes());
        assertEquals(1, asked);
    }

    @Test public void savesOnlyWhatNobodyElseChanged() throws Exception {
        Path file = file("một\n".getBytes(UTF_8));
        String token = viewing.open("computer", file.toString()).getString("token");
        assertEquals(5, viewing.save(token, "hai\n\n".getBytes(UTF_8), false).getInt("size"));
        assertEquals("hai\n\n", read(file));
        assertEquals("hai\n\n", new String(all(viewing.part(token, "")), UTF_8));
        Files.write(file, "somebody else".getBytes(UTF_8));
        assertTrue(viewing.save(token, "ba".getBytes(UTF_8), false).getBoolean("changed"));
        assertEquals("somebody else", read(file));
        viewing.save(token, "ba".getBytes(UTF_8), true);
        assertEquals("ba", read(file));
    }

    @Test public void endsWithTheFile() throws Exception {
        byte[] data = some(3_000_000);
        Path file = file(data);
        lost = 1; // The connection had ended. The second try has a new one.
        String token = viewing.open("computer", file.toString()).getString("token");
        InputStream in = viewing.part(token, "").body;
        assertTrue(in.read() >= 0);
        assertEquals(1, running.size());
        viewing.close(token);
        assertEquals(0, running.size());
        assertThrows(IOException.class, in::readAllBytes);
        assertEquals(404, viewing.part(token, "").status);

        // Every channel comes back, however a stream ends.
        token = viewing.open("computer", file.toString()).getString("token");
        for (int i = 0; i < 20; i++) try (InputStream part = viewing.part(token, "bytes=" + i * 1000 + "-").body) { assertTrue(part.read() >= 0); }
        Files.write(file, some(10));
        for (int i = 0; i < 8; i++) try (InputStream part = viewing.part(token, "").body) { assertThrows(IOException.class, part::read); }
        assertEquals(0, running.size());
        assertThrows(Machines.Refusal.class, () -> viewing.open("computer", "/there/is/none"));
    }
}
