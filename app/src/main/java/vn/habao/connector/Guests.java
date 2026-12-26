package vn.habao.connector;

import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import java.util.function.BiPredicate;
import java.util.function.Consumer;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * The machines that may open this phone. They are let in the way `connector pair` lets a phone in
 * on a computer (host/manage.py): the phone shows a code, and both sides prove that they know it.
 */
final class Guests {
    // No vowels and no letters that Vietnamese keyboards turn into accents, so typing the code is safe.
    private static final String LETTERS = "BCGHKLMNPQTV3479";
    private static final int MINUTES = 5;
    private final Consumer<String> store;
    private JSONArray known; // of {key, ip, name}
    private volatile ServerSocket waiting;

    Guests(String stored, Consumer<String> store) {
        this.store = store;
        try { known = new JSONArray(stored); }
        catch (JSONException ex) { known = new JSONArray(); }
    }

    /** A key counts only together with the address it was paired from. */
    synchronized boolean allows(String key, String ip) {
        for (int i = 0; i < known.length(); i++) {
            JSONObject guest = known.optJSONObject(i);
            if (guest.optString("key").equals(key) && guest.optString("ip").equals(ip)) return true;
        }
        return false;
    }

    /** One per address, as {ip, name, current}. */
    synchronized JSONObject list(String caller) throws JSONException {
        Map<String, JSONObject> found = new LinkedHashMap<>();
        for (int i = 0; i < known.length(); i++) {
            JSONObject guest = known.getJSONObject(i);
            String ip = guest.getString("ip");
            found.put(ip, new JSONObject().put("ip", ip).put("name", guest.optString("name")).put("current", ip.equals(caller)));
        }
        return new JSONObject().put("allowed", new JSONArray(found.values()));
    }

    synchronized boolean isEmpty() { return known.length() == 0; }

    synchronized boolean remove(String ip) {
        JSONArray kept = new JSONArray();
        for (int i = 0; i < known.length(); i++)
            if (!known.optJSONObject(i).optString("ip").equals(ip)) kept.put(known.opt(i));
        boolean gone = kept.length() < known.length();
        known = kept;
        store.accept(known.toString());
        return gone;
    }

    private synchronized void allow(String key, String ip, String name) throws JSONException {
        JSONArray kept = new JSONArray();
        for (int i = 0; i < known.length(); i++) // The same machine, paired before.
            if (!known.getJSONObject(i).getString("key").equals(key)) kept.put(known.get(i));
        known = kept.put(new JSONObject().put("key", key).put("ip", ip).put("name", name));
        store.accept(known.toString());
    }

    void stop() {
        ServerSocket open = waiting;
        if (open != null) try { open.close(); } catch (IOException ignored) {}
    }

    /**
     * Shows a code and waits for the machine that knows it. `approve` gets its name and address and
     * decides. Returns whether one was let in; stop() ends it with a SocketException.
     */
    boolean receive(JSONObject host, Consumer<String> show, BiPredicate<String, String> approve) throws IOException, JSONException {
        StringBuilder made = new StringBuilder();
        SecureRandom random = new SecureRandom();
        for (int i = 0; i < 16; i++) made.append(LETTERS.charAt(random.nextInt(LETTERS.length())));
        String secret = made.toString(), ip = host.getString("ip");
        long end = System.nanoTime() + MINUTES * 60_000_000_000L;
        try (ServerSocket server = new ServerSocket(0, 5, InetAddress.getByName(ip))) { // Only reachable through Tailscale.
            waiting = server;
            show.accept(ip + ":" + server.getLocalPort() + "/" + String.join("-", secret.split("(?<=\\G.{4})")));
            for (int wrong = 0; wrong < 5; ) {
                server.setSoTimeout((int) Math.max(1, (end - System.nanoTime()) / 1_000_000));
                try (Socket link = server.accept()) {
                    link.setSoTimeout(10000);
                    String from = link.getInetAddress().getHostAddress();
                    if (!isTailnet(from)) continue;
                    JSONObject request = new JSONObject(line(link.getInputStream()));
                    String key = request.getString("key");
                    if (!key.matches("ssh-rsa [A-Za-z0-9+/]{500,900}={0,2}")) continue;
                    OutputStream out = link.getOutputStream();
                    if (!MessageDigest.isEqual(request.getString("mac").getBytes(UTF_8), Pairing.seal(secret, "phone", key).getBytes(UTF_8))) {
                        wrong++;
                        out.write((new JSONObject().put("error", "The code is wrong or has expired.") + "\n").getBytes(UTF_8));
                        continue;
                    }
                    String name = request.optString("name").replaceAll("[^\\p{L}\\p{N}_ .-]", "").trim();
                    name = name.isEmpty() ? from : name.substring(0, Math.min(40, name.length()));
                    if (!approve.test(name, from)) {
                        out.write((new JSONObject().put("error", "The phone refused this machine.") + "\n").getBytes(UTF_8));
                        return false;
                    }
                    allow(key, from, name);
                    String data = host.toString();
                    out.write((new JSONObject().put("host", data).put("mac", Pairing.seal(secret, "computer", key, data)) + "\n").getBytes(UTF_8));
                    return true;
                } catch (SocketTimeoutException ex) {
                    if (System.nanoTime() >= end) throw new IOException("The code has expired. Show a new one.");
                } catch (IOException | JSONException ex) {
                    if (server.isClosed()) throw ex;
                }
            }
        } finally { waiting = null; }
        throw new IOException("Too many wrong codes. Show a new one.");
    }

    /** Up to the end of the line and no further than 4 KB, whatever the other side sends. */
    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != -1 && c != '\n'; ) {
            if (text.size() >= 4096) throw new IOException();
            text.write(c);
        }
        return text.toString("UTF-8");
    }

    static boolean isTailnet(String ip) { return ip.matches("100\\.(6[4-9]|[789]\\d|1[01]\\d|12[0-7])\\.\\d{1,3}\\.\\d{1,3}"); }
}
