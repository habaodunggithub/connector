package vn.habao.connector;

import java.io.*;
import org.json.JSONException;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Every machine, this phone included, takes the same requests. */
interface Machines {
    /** One request on its way: bytes may follow it, and its answer comes back. */
    interface Link extends Closeable {
        InputStream in();
        OutputStream out();
        @Override void close();
    }

    /** What the other machine says it will not or cannot do, in its own words. */
    final class Refusal extends IOException {
        Refusal(String message) { super(message); }
    }

    Link open(String id, JSONObject request) throws IOException;

    default JSONObject ask(String id, JSONObject request) throws IOException, JSONException {
        try (Link link = open(id, request)) {
            link.out().close();
            return answer(link.in());
        }
    }

    static JSONObject answer(InputStream in) throws IOException, JSONException {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        for (int n; (n = in.read(buffer)) != -1; ) {
            text.write(buffer, 0, n);
            if (text.size() > 8 << 20) throw new Refusal("The answer is too long.");
        }
        if (text.size() == 0) throw new IOException("The machine ended the request without an answer.");
        return check(text.toString("UTF-8"));
    }

    static JSONObject check(String text) throws IOException, JSONException {
        JSONObject answer = new JSONObject(text);
        if (answer.has("error")) throw new Refusal(answer.getString("error"));
        return answer;
    }

    /** The line before the bytes of a file. */
    static JSONObject header(InputStream in) throws IOException, JSONException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1 && c != '\n')
            if (line.size() < 65536) line.write(c);
        if (c == -1 && line.size() == 0) throw new IOException("The machine ended the request without an answer.");
        return check(new String(line.toByteArray(), UTF_8));
    }
}
