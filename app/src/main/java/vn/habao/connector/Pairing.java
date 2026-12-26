package vn.habao.connector;

import java.io.*;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * Answers the code shown by `connector pair`: the phone sends its public key and gets the
 * computer's address and host key. Each side proves with the code that it is the right one.
 */
final class Pairing {
    private static final Pattern CODE = Pattern.compile(
            "(?:CONNECTOR:)?(100\\.(\\d{1,3})\\.\\d{1,3}\\.\\d{1,3}):(\\d{1,5})/([A-Z0-9-]{16,24})");
    private volatile Socket socket;

    /** `name` is how the other side will call this phone. */
    JSONObject run(String text, String key, String name) throws IOException, JSONException {
        Matcher code = CODE.matcher(text.replaceAll("\\s", "").toUpperCase(Locale.ROOT));
        if (!code.matches() || Integer.parseInt(code.group(3)) > 65535)
            throw new IOException("This is not a Connector code.");
        int second = Integer.parseInt(code.group(2));
        if (second < 64 || second > 127) throw new IOException("This is not a Tailscale address.");
        String ip = code.group(1), secret = code.group(4).replace("-", "");
        String line;
        try (Socket link = new Socket()) {
            socket = link;
            link.connect(new InetSocketAddress(ip, Integer.parseInt(code.group(3))), 9000);
            link.setSoTimeout(180000); // Someone has to answer on the computer.
            link.getOutputStream().write((new JSONObject().put("key", key).put("name", name)
                    .put("mac", seal(secret, "phone", key)) + "\n").getBytes(UTF_8));
            line = new BufferedReader(new InputStreamReader(link.getInputStream(), UTF_8)).readLine();
        } catch (IOException ex) {
            throw new IOException("The computer did not answer. Check Tailscale on both devices, then run connector pair again.");
        } finally { socket = null; }
        if (line == null) throw new IOException("The computer stopped pairing. Run connector pair again.");
        JSONObject answer = new JSONObject(line);
        if (answer.has("error")) throw new IOException(answer.getString("error"));
        String data = answer.getString("host");
        JSONObject host = new JSONObject(data);
        if (!MessageDigest.isEqual(seal(secret, "computer", key, data).getBytes(UTF_8),
                answer.getString("mac").getBytes(UTF_8)) || !ip.equals(host.getString("ip"))
                || !host.getString("key").matches("ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+"))
            throw new IOException("The answer did not come from the computer that shows the code.");
        return host;
    }

    void cancel() {
        Socket link = socket;
        if (link != null) try { link.close(); } catch (IOException ignored) {}
    }

    static String seal(String secret, String... parts) throws IOException {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(UTF_8), "HmacSHA256"));
            StringBuilder hex = new StringBuilder();
            for (byte b : mac.doFinal(String.join("\n", parts).getBytes(UTF_8)))
                hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (java.security.GeneralSecurityException ex) { throw new IOException(ex); }
    }
}
