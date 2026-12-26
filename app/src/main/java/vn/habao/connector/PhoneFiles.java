package vn.habao.connector;

import java.io.*;
import java.net.URLConnection;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.nio.channels.FileChannel;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.CodingErrorAction;
import java.nio.file.*;
import java.nio.file.Files; // not the one of this package
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

/**
 * The files of this phone, asked for with the same requests that connector.py answers on a computer.
 * As there, nothing is replaced, and what is deleted goes to a trash folder. It uses no Android
 * classes, so that it can be tested on a computer.
 */
final class PhoneFiles {
    /** What the person or the other machine may read as it is. */
    static final class Refused extends IOException {
        Refused(String message) { super(message); }
    }
    /** Requests that are not about files, such as the state of the phone. Null means it knows none. */
    interface More { JSONObject answer(JSONObject request, String caller) throws Exception; }

    private static final int PAGE = 100, MANY = 20000;
    private static final long LARGEST = 200L << 20, OTHER_DISK = 1L << 30;
    private static final String TRASH = ".local/share/Trash";
    private final Path home;
    private final Supplier<List<File>> disks; // the shared storage and any SD card
    private final BooleanSupplier allowed;
    private final More more;
    private final Consumer<Path> arrived;

    /** `allowed` tells whether Android lets this app see the files. `arrived` hears of each new one. */
    PhoneFiles(File home, Supplier<List<File>> disks, BooleanSupplier allowed, More more, Consumer<Path> arrived) {
        this.home = home.toPath();
        this.disks = disks;
        this.allowed = allowed;
        this.more = more;
        this.arrived = arrived;
    }

    /** Answers one request. `source` holds the bytes that follow it, `sink` takes the answer. */
    void serve(JSONObject request, String caller, InputStream source, OutputStream sink) throws IOException {
        JSONObject answer;
        try {
            String op = request.optString("op");
            if (!op.matches("status|usage|access|revoke") && !allowed.getAsBoolean())
                throw new Refused(caller.equals(Links.HERE) ? "Connector may not see the files of this phone yet."
                        : "Connector may not see the files of this phone yet. Allow it in the app there.");
            if (op.equals("fetch") || op.equals("get")) {
                send(request, op.equals("get"), sink);
                return;
            }
            answer = handle(op, request, caller, source);
        } catch (Exception ex) {
            answer = new JSONObject(Map.of("error", reason(ex)));
        }
        sink.write((answer + "\n").getBytes(UTF_8));
        sink.flush();
    }

    private static String reason(Exception ex) {
        if (ex instanceof Refused) return ex.getMessage();
        if (ex instanceof AccessDeniedException) return "You may not change this.";
        if (ex instanceof FileAlreadyExistsException) return "This name is already taken in the folder.";
        if (ex instanceof JSONException || ex instanceof ClassCastException) return "Invalid request.";
        return "The phone could not do that.";
    }

    private JSONObject handle(String op, JSONObject request, String caller, InputStream source) throws Exception {
        switch (op) {
            case "browse": return new JSONObject().put("directory", browse(request));
            case "mkdir": return new JSONObject().put("directory", makeFolder(request));
            case "read": return new JSONObject().put("file", read(request));
            case "put": case "putInFolder": return put(request, source);
            case "renameItem": case "moveItem": case "trash": return change(op, request);
            case "untrash": return untrash(request);
            case "tree": return tree(request);
            case "digest":
                try (InputStream in = regular(request)) {
                    long size = Files.size(absolute(request.optString("path")));
                    return new JSONObject().put("size", size).put("sha256", sha256(in));
                }
            case "stage": return stage(request);
            case "deposit": return deposit(request, source);
            case "commit": return commit(request, source);
            case "discard":
                Path stage = stagePath(request);
                if (Files.isDirectory(stage, NOFOLLOW_LINKS)) erase(stage);
                return new JSONObject().put("discarded", true);
            default:
                JSONObject answer = more.answer(request, caller);
                if (answer == null) throw new Refused("Unknown request.");
                return answer;
        }
    }

    // Paths

    private Set<Path> disks() {
        Set<Path> all = new LinkedHashSet<>(Set.of(home));
        for (File disk : disks.get()) all.add(disk.toPath());
        return all;
    }

    private Path absolute(String raw) throws Refused {
        if (raw.equals("~")) return home;
        if (raw.startsWith("~/")) raw = home + raw.substring(1);
        if (!raw.startsWith("/") || raw.indexOf('\0') >= 0) throw new Refused("Start the path with / or ~/.");
        return Paths.get(raw);
    }

    private static boolean exists(Path path) { return Files.exists(path, NOFOLLOW_LINKS); }

    private Path folder(String raw) throws IOException {
        Path path = absolute(raw);
        try { path = path.toRealPath(); }
        catch (AccessDeniedException ex) { throw new Refused("You may not open this folder."); }
        catch (IOException ex) { throw new Refused("This folder no longer exists. Refresh the list."); }
        if (!Files.isDirectory(path)) throw new Refused("This path is not a folder.");
        if (!Files.isReadable(path)) throw new Refused("You may not open this folder.");
        return path;
    }

    private static String checkName(Object raw, String problem) throws Refused {
        String name = raw instanceof String ? (String) raw : "";
        if (name.trim().isEmpty() || name.equals(".") || name.equals("..") || name.contains("/") || name.indexOf('\0') >= 0)
            throw new Refused(problem);
        return name;
    }

    // Looking around

    private record Entry(String name, boolean directory, boolean link, long size, long modified) {}

    private JSONObject browse(JSONObject request) throws IOException, JSONException {
        boolean hidden = request.optBoolean("hidden"), newest = request.optString("sort").equals("new");
        String query = request.optString("query");
        int offset = request.optInt("offset");
        if (offset < 0) throw new Refused("Invalid position.");
        Path path = absolute(request.optString("path", "~"));
        List<Entry> all = above(path);
        if (all.isEmpty()) {
            path = folder(request.optString("path", "~"));
            all = entries(path);
        }
        String wanted = query.toLowerCase(Locale.ROOT);
        all.removeIf(e -> !hidden && e.name.startsWith(".") || !e.name.toLowerCase(Locale.ROOT).contains(wanted));
        Comparator<Entry> order = Comparator.comparing(e -> !e.directory);
        if (newest) order = order.thenComparing(e -> -e.modified);
        all.sort(order.thenComparing(e -> e.name.toLowerCase(Locale.ROOT)).thenComparing(e -> e.name));
        JSONArray page = new JSONArray();
        for (Entry e : all.subList(Math.min(offset, all.size()), Math.min(offset + PAGE, all.size())))
            page.put(new JSONObject().put("name", e.name).put("directory", e.directory).put("link", e.link)
                    .put("size", e.size).put("modified", e.modified));
        int folders = (int) all.stream().filter(Entry::directory).count();
        return new JSONObject().put("path", path.toString()).put("entries", page).put("folders", folders)
                .put("files", all.size() - folders).put("offset", offset).put("hidden", hidden).put("query", query)
                .put("sort", newest ? "new" : "name").put("uploadHere", true);
    }

    private static List<Entry> entries(Path path) throws IOException {
        List<Entry> all = new ArrayList<>();
        try (DirectoryStream<Path> listing = Files.newDirectoryStream(path)) {
            for (Path item : listing) {
                boolean directory = Files.isDirectory(item), link = false;
                long size = 0, modified = 0;
                try {
                    BasicFileAttributes info = Files.readAttributes(item, BasicFileAttributes.class, NOFOLLOW_LINKS);
                    link = info.isSymbolicLink();
                    size = info.size();
                    modified = info.lastModifiedTime().toMillis() / 1000;
                } catch (IOException ignored) {} // It went away, or Android hides it. Its name is still worth showing.
                all.add(new Entry(item.getFileName().toString(), directory, link, size, modified));
            }
        } catch (AccessDeniedException ex) {
            throw new Refused("You may not open this folder.");
        } catch (DirectoryIteratorException ex) { throw ex.getCause(); }
        return all;
    }

    /** Android shows nobody the folders above its disks. They hold the way to the SD card, so they are made up here. */
    private List<Entry> above(Path path) {
        Set<String> names = new TreeSet<>();
        Path plain = path.normalize();
        if (!Files.isReadable(plain)) for (Path disk : disks())
            if (disk.startsWith(plain) && !disk.equals(plain)) names.add(disk.getName(plain.getNameCount()).toString());
        List<Entry> all = new ArrayList<>();
        for (String name : names) all.add(new Entry(name, true, false, 0, 0));
        return all;
    }

    private JSONObject makeFolder(JSONObject request) throws IOException, JSONException {
        Path parent = folder(request.optString("path"));
        String name = checkName(request.opt("name"), "A folder name cannot be . or .. or contain /.");
        try { Files.createDirectory(parent.resolve(name)); }
        catch (AccessDeniedException ex) { throw new Refused("You may not create folders here."); }
        return browse(new JSONObject().put("path", parent.resolve(name).toString())
                .put("hidden", request.optBoolean("hidden")).put("sort", request.optString("sort")));
    }

    private InputStream regular(JSONObject request) throws IOException {
        Path path = absolute(request.optString("path"));
        if (exists(path) && !Files.isRegularFile(path)) throw new Refused("Only regular files can be shown.");
        try { return Files.newInputStream(path); }
        catch (AccessDeniedException ex) { throw new Refused("You may not read this file."); }
        catch (IOException ex) { throw new Refused("This file could not be opened."); }
    }

    /** The start of a text file. The phone has no editor for its own files, so there is never a stamp. */
    private JSONObject read(JSONObject request) throws IOException, JSONException {
        byte[] data = new byte[65536];
        int length = 0;
        boolean truncated;
        try (InputStream in = regular(request)) {
            for (int n; length < data.length && (n = in.read(data, length, data.length - length)) != -1; ) length += n;
            truncated = in.read() != -1;
        }
        for (int i = 0; i < length; i++)
            if (data[i] == 0) return new JSONObject().put("text", JSONObject.NULL).put("truncated", false);
        String text = UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPLACE)
                .onUnmappableCharacter(CodingErrorAction.REPLACE).decode(ByteBuffer.wrap(data, 0, length)).toString();
        return new JSONObject().put("text", text).put("truncated", truncated);
    }

    // Changing files

    /** Renames, but never onto something that exists. */
    private static void rename(Path old, Path next) throws IOException {
        // The storage of a phone takes "a" and "A" for the same name.
        boolean itself = old.getParent().equals(next.getParent())
                && old.getFileName().toString().equalsIgnoreCase(next.getFileName().toString());
        if (exists(next) && !(itself && Files.isSameFile(old, next))) throw new FileAlreadyExistsException(next.toString());
        Files.move(old, next, StandardCopyOption.ATOMIC_MOVE);
    }

    /** The file or folder itself. The disks stay where they are, with everything above them. */
    private Path movable(JSONObject request) throws IOException {
        Path path = absolute(request.optString("path"));
        if (path.getFileName() == null || path.getFileName().toString().matches("\\.{0,2}"))
            throw new Refused("This folder has to stay where it is.");
        try { path = path.getParent().toRealPath().resolve(path.getFileName()); }
        catch (IOException ex) { throw new Refused("It is no longer there. Refresh the list."); }
        for (Path disk : disks()) if (disk.startsWith(path)) throw new Refused("This folder has to stay where it is.");
        if (!exists(path)) throw new Refused("It is no longer there. Refresh the list.");
        return path;
    }

    private JSONObject change(String op, JSONObject request) throws IOException, JSONException {
        Path path = movable(request), next;
        if (op.equals("trash")) return trash(path);
        if (op.equals("renameItem")) {
            next = path.resolveSibling(checkName(request.opt("name"), "A name cannot be . or .. or contain /."));
            if (!next.equals(path)) rename(path, next);
        } else next = move(path, folder(request.optString("to")));
        return new JSONObject().put("old", path.toString()).put("path", next.toString());
    }

    private Path move(Path path, Path folder) throws IOException, JSONException {
        if (folder.startsWith(path)) throw new Refused("A folder cannot go into itself.");
        Path next = folder.resolve(path.getFileName());
        try {
            rename(path, next);
            return next;
        } catch (AtomicMoveNotSupportedException otherDisk) {
            // Copied below. The original is let go of only when the copy is complete.
        }
        long weight = 0;
        try (Stream<Path> all = Files.walk(path)) {
            for (Iterator<Path> i = all.iterator(); i.hasNext(); ) {
                Path item = i.next();
                if (Files.isRegularFile(item, NOFOLLOW_LINKS)) weight += Files.size(item);
            }
        } catch (UncheckedIOException ex) { throw ex.getCause(); }
        if (weight > OTHER_DISK) throw new Refused("More than 1 GB cannot go to another disk from the phone.");
        Path draft = Files.createDirectory(folder.resolve(".moving-" + UUID.randomUUID()));
        try {
            Path copy = draft.resolve("item");
            Files.walkFileTree(path, new SimpleFileVisitor<>() {
                private Path to(Path from) { return copy.resolve(path.relativize(from).toString()); }
                @Override public FileVisitResult preVisitDirectory(Path from, BasicFileAttributes info) throws IOException {
                    Files.createDirectory(from.equals(path) ? copy : to(from));
                    return FileVisitResult.CONTINUE;
                }
                @Override public FileVisitResult visitFile(Path from, BasicFileAttributes info) throws IOException {
                    Files.copy(from, from.equals(path) ? copy : to(from), NOFOLLOW_LINKS);
                    return FileVisitResult.CONTINUE;
                }
            });
            rename(copy, next);
        } finally { erase(draft); }
        trash(path); // Not erased: should anything have been missed, it is in the trash.
        return next;
    }

    /** Only for what this class made itself, or for a trash that the person empties. */
    private static void erase(Path path) throws IOException {
        Files.walkFileTree(path, new SimpleFileVisitor<>() {
            @Override public FileVisitResult visitFile(Path file, BasicFileAttributes info) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult postVisitDirectory(Path folder, IOException problem) throws IOException {
                if (problem != null) throw problem;
                Files.delete(folder);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    /** Each disk has a trash of its own, as file managers on Linux keep it. The dot hides it from the gallery. */
    private JSONObject trash(Path path) throws IOException, JSONException {
        Path disk = null;
        for (Path one : disks()) if (path.startsWith(one) && (disk == null || one.startsWith(disk))) disk = one;
        if (disk == null) throw new Refused("Only files on the storage of the phone can be deleted.");
        Path can = disk.resolve(TRASH);
        if (path.startsWith(can) || can.startsWith(path)) throw new Refused("This is the trash itself.");
        Files.createDirectories(can.resolve("files"));
        Files.createDirectories(can.resolve("info"));
        String[] parts = split(path.getFileName().toString());
        String said = URLEncoder.encode(path.toString(), "UTF-8").replace("+", "%20").replace("%2F", "/");
        String date = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT).format(new Date());
        for (int i = 1; i < 10000; i++) {
            String name = parts[0] + (i > 1 ? "." + i : "") + parts[1];
            Path note = can.resolve("info").resolve(name + ".trashinfo"), item = can.resolve("files").resolve(name);
            try { Files.write(note, ("[Trash Info]\nPath=" + said + "\nDeletionDate=" + date + "\n").getBytes(UTF_8), StandardOpenOption.CREATE_NEW); }
            catch (FileAlreadyExistsException taken) { continue; }
            try { rename(path, item); }
            catch (FileAlreadyExistsException taken) {
                Files.delete(note);
                continue;
            } catch (IOException ex) {
                Files.delete(note);
                throw ex;
            }
            return new JSONObject().put("old", path.toString()).put("trashed", item.toString());
        }
        throw new IOException();
    }

    private JSONObject untrash(JSONObject request) throws IOException, JSONException {
        Path item = absolute(request.optString("path")).normalize();
        Path can = null;
        for (Path disk : disks()) if (disk.resolve(TRASH).resolve("files").equals(item.getParent())) can = disk.resolve(TRASH);
        if (can == null) throw new Refused("This is not in the trash.");
        Path note = can.resolve("info").resolve(item.getFileName() + ".trashinfo"), path = null;
        try {
            for (String line : Files.readAllLines(note))
                if (line.startsWith("Path=")) path = Paths.get(URLDecoder.decode(line.substring(5).trim().replace("+", "%2B"), "UTF-8"));
            if (path == null) throw new IOException();
            rename(item, path);
            Files.delete(note);
        } catch (FileAlreadyExistsException ex) {
            throw new Refused("Something else has this name now. It is still in the trash.");
        } catch (IOException ex) { throw new Refused("It could not be put back. It is still in the trash."); }
        return new JSONObject().put("old", item.toString()).put("path", path.toString());
    }

    /** How much the trash of all disks holds. */
    long trashSize() {
        long[] total = {0};
        for (Path disk : disks()) try {
            Files.walkFileTree(disk.resolve(TRASH), new SimpleFileVisitor<>() {
                @Override public FileVisitResult visitFile(Path file, BasicFileAttributes info) {
                    total[0] += info.size();
                    return FileVisitResult.CONTINUE;
                }
                @Override public FileVisitResult visitFileFailed(Path file, IOException problem) { return FileVisitResult.CONTINUE; }
            });
        } catch (IOException ignored) {}
        return total[0];
    }

    /** This is the only thing here that erases files of the person. No other machine can ask for it. */
    void emptyTrash() throws IOException {
        for (Path disk : disks()) if (Files.isDirectory(disk.resolve(TRASH), NOFOLLOW_LINKS)) erase(disk.resolve(TRASH));
    }

    // Single files from and to an app that does not copy in pieces

    /** The name without its ending, and the ending. A leading dot starts no ending. */
    private static String[] split(String name) {
        int dot = name.lastIndexOf('.');
        return dot <= 0 || name.substring(0, dot).matches("\\.*") ? new String[] {name, ""}
                : new String[] {name.substring(0, dot), name.substring(dot)};
    }

    private JSONObject put(JSONObject request, InputStream source) throws IOException, JSONException {
        long size = request.optLong("size", -1);
        if (size < 0 || size > LARGEST) throw new Refused("Files can be up to 200 MB.");
        String raw = request.optString("name");
        String name = checkName(raw.substring(raw.lastIndexOf('/') + 1), "A name cannot be . or .. or contain /.");
        Path folder;
        if (request.optString("op").equals("putInFolder")) folder = folder(request.optString("directory"));
        else folder = Files.createDirectories(home.resolve("Download/Connector"));
        Path draft = folder.resolve(".arriving-" + UUID.randomUUID());
        try {
            try (FileChannel out = FileChannel.open(draft, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                receive(source, out, size);
            }
            Path saved = place(draft, folder, name, "-", "");
            return new JSONObject().put("saved", saved.toString()).put("text", saved.toString());
        } finally { Files.deleteIfExists(draft); }
    }

    private static void receive(InputStream source, FileChannel out, long length) throws IOException {
        byte[] buffer = new byte[1 << 16];
        for (long left = length; left > 0; ) {
            int n = source.read(buffer, 0, (int) Math.min(left, buffer.length));
            if (n < 0) throw new Refused("The file did not arrive in one piece. Send it again.");
            for (ByteBuffer bytes = ByteBuffer.wrap(buffer, 0, n); bytes.hasRemaining(); )
                try { out.write(bytes); }
                catch (IOException ex) {
                    boolean full = String.valueOf(ex.getMessage()).contains("ENOSPC") || String.valueOf(ex.getMessage()).contains("No space");
                    throw new Refused(full ? "The disk is full." : "The file could not be saved on the phone.");
                }
            left -= n;
        }
    }

    /** Gives a finished file or folder its name, or the next one that is free. */
    private Path place(Path draft, Path folder, String name, String before, String after) throws IOException {
        String[] parts = Files.isDirectory(draft) ? new String[] {name, ""} : split(name);
        for (int i = 1; i < 10000; i++) {
            Path saved = folder.resolve(parts[0] + (i > 1 ? before + i + after : "") + parts[1]);
            try { rename(draft, saved); }
            catch (FileAlreadyExistsException taken) { continue; }
            arrived.accept(saved);
            return saved;
        }
        throw new FileAlreadyExistsException(name);
    }

    /** One line about a file, then the file. `get` is for apps that take only small ones. */
    private void send(JSONObject request, boolean small, OutputStream sink) throws Exception {
        Path path = absolute(request.optString("path"));
        long offset = small ? 0 : request.optLong("offset");
        regular(request).close(); // Tells what is wrong with it, if anything is.
        try (SeekableByteChannel file = Files.newByteChannel(path)) {
            long size = file.size();
            if (offset < 0 || offset > size) throw new Refused("The file has changed. Start the copy again.");
            JSONObject about = new JSONObject().put("size", size);
            if (small) {
                if (size > LARGEST) throw new Refused("Files can be up to 200 MB.");
                String type = URLConnection.guessContentTypeFromName(path.getFileName().toString());
                about.put("name", path.getFileName().toString()).put("type", type == null ? "application/octet-stream" : type);
            }
            sink.write((new JSONObject().put("file", about) + "\n").getBytes(UTF_8));
            InputStream in = Channels.newInputStream(file.position(offset));
            byte[] buffer = new byte[1 << 16];
            for (long left = size - offset; left > 0; ) {
                int n = in.read(buffer, 0, (int) Math.min(left, buffer.length));
                if (n < 0) break; // It shrank meanwhile. The other side notices.
                sink.write(buffer, 0, n);
                left -= n;
            }
            sink.flush();
        }
    }

    // Copies in pieces. connector.py explains the steps.

    private JSONObject tree(JSONObject request) throws IOException, JSONException {
        Path path = absolute(request.optString("path"));
        if (path.getFileName() == null || path.getFileName().toString().matches("\\.{0,2}"))
            throw new Refused("Choose a file or a folder.");
        if (!exists(path)) throw new Refused("It is no longer there. Refresh the list.");
        JSONArray entries = new JSONArray(), skipped = new JSONArray();
        add(path, path.getFileName().toString(), entries, skipped);
        return new JSONObject().put("tree", new JSONObject().put("name", path.getFileName().toString())
                .put("entries", entries).put("skipped", skipped));
    }

    private static void add(Path path, String relative, JSONArray entries, JSONArray skipped) throws IOException, JSONException {
        if (entries.length() + skipped.length() >= MANY) throw new Refused("There are too many files. Copy a smaller folder.");
        if (Files.isRegularFile(path, NOFOLLOW_LINKS) && Files.isReadable(path)) {
            entries.put(new JSONObject().put("path", relative).put("size", Files.size(path)));
            return;
        }
        List<Path> children = new ArrayList<>();
        if (!Files.isDirectory(path, NOFOLLOW_LINKS)) {
            skipped.put(relative); // A link could lead anywhere, a pipe never ends.
            return;
        }
        try (DirectoryStream<Path> listing = Files.newDirectoryStream(path)) { for (Path child : listing) children.add(child); }
        catch (IOException | DirectoryIteratorException ex) {
            skipped.put(relative);
            return;
        }
        Collections.sort(children);
        entries.put(new JSONObject().put("path", relative).put("directory", true));
        for (Path child : children) add(child, relative + "/" + child.getFileName(), entries, skipped);
    }

    private static String sha256(InputStream in) throws IOException {
        try {
            MessageDigest total = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[1 << 17];
            for (int n; (n = in.read(buffer)) != -1; ) total.update(buffer, 0, n);
            StringBuilder hex = new StringBuilder();
            for (byte b : total.digest()) hex.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException ex) { throw new IOException(ex); }
    }

    private Path stagePath(JSONObject request) throws IOException {
        String id = request.optString("id");
        if (!id.matches("[0-9a-f]{16,32}")) throw new Refused("Invalid request.");
        return folder(request.optString("directory")).resolve(".connector-" + id);
    }

    /** A path below the staging folder, which can lead nowhere else. */
    private static Path inside(Path stage, String relative) throws IOException {
        String[] parts = relative.split("/", -1);
        for (String part : parts)
            if (part.isEmpty() || part.equals(".") || part.equals("..") || part.indexOf('\0') >= 0) throw new Refused("Invalid request.");
        Path folder = stage;
        for (int i = 0; i < parts.length - 1; i++) {
            folder = folder.resolve(parts[i]);
            try { Files.createDirectory(folder); }
            catch (FileAlreadyExistsException ex) {
                if (!Files.isDirectory(folder, NOFOLLOW_LINKS)) throw new Refused("Invalid request.");
            }
        }
        return folder.resolve(parts[parts.length - 1]);
    }

    private JSONObject stage(JSONObject request) throws IOException, JSONException {
        Path stage = stagePath(request);
        try { Files.createDirectory(stage); }
        catch (FileAlreadyExistsException ex) {
            if (!Files.isDirectory(stage, NOFOLLOW_LINKS)) throw new Refused("Invalid request.");
        }
        JSONObject have = new JSONObject();
        for (Path file : filesIn(stage)) have.put(stage.relativize(file).toString(), Files.size(file));
        return new JSONObject().put("have", have).put("free", stage.toFile().getUsableSpace());
    }

    private static List<Path> filesIn(Path folder) throws IOException {
        List<Path> files = new ArrayList<>();
        Files.walkFileTree(folder, new SimpleFileVisitor<>() {
            @Override public FileVisitResult visitFile(Path file, BasicFileAttributes info) {
                files.add(file);
                return FileVisitResult.CONTINUE;
            }
        });
        return files;
    }

    private JSONObject deposit(JSONObject request, InputStream source) throws IOException, JSONException {
        Path stage = stagePath(request);
        long offset = request.optLong("offset", -1), length = request.optLong("length", -1);
        if (offset < 0 || length < 0) throw new Refused("Invalid request.");
        if (!Files.isDirectory(stage)) throw new Refused("The copy was discarded. Start it again.");
        Path file = inside(stage, request.optString("path"));
        FileChannel opened;
        try { opened = FileChannel.open(file, StandardOpenOption.WRITE, StandardOpenOption.CREATE, NOFOLLOW_LINKS); }
        catch (IOException ex) { throw new Refused("The file could not be saved on the phone."); }
        try (FileChannel out = opened) {
            if (out.size() != offset) {
                for (Path other : filesIn(file.getParent())) // The storage of a phone takes "a" and "A" for the same name.
                    if (!other.equals(file) && other.toString().equalsIgnoreCase(file.toString()) && Files.isSameFile(other, file))
                        throw new Refused("Two of these files differ only in capital letters. The phone cannot keep both in one folder.");
                throw new Refused("The partial copy has changed. Resume it again.");
            }
            out.position(offset);
            receive(source, out, length);
        }
        return new JSONObject().put("size", offset + length);
    }

    private JSONObject commit(JSONObject request, InputStream source) throws IOException, JSONException {
        Path stage = stagePath(request);
        int length = request.optInt("length");
        if (length <= 0 || length > 8 << 20) throw new Refused("Invalid request.");
        byte[] text = new byte[length];
        new DataInputStream(source).readFully(text);
        JSONObject manifest = new JSONObject(new String(text, UTF_8));
        String name = checkName(manifest.opt("name"), "Invalid request.");
        if (!Files.isDirectory(stage)) throw new Refused("The copy was discarded. Start it again.");
        JSONArray folders = manifest.getJSONArray("directories"), files = manifest.getJSONArray("files");
        for (int i = 0; i < folders.length(); i++) Files.createDirectories(inside(stage, below(name, folders.getString(i))));
        Set<Path> expected = new HashSet<>();
        for (int i = 0; i < files.length(); i++) {
            JSONObject item = files.getJSONObject(i);
            Path file = inside(stage, below(name, item.getString("path")));
            expected.add(file);
            boolean good = Files.isRegularFile(file, NOFOLLOW_LINKS) && Files.size(file) == item.getLong("size");
            if (good) try (InputStream in = Files.newInputStream(file)) { good = sha256(in).equals(item.getString("sha256")); }
            if (!good) {
                Files.deleteIfExists(file); // So that the next try sends it whole.
                throw new Refused("A file did not arrive as it was sent. Resume the copy.");
            }
        }
        // Left from an earlier try, and since gone at the source.
        for (Path file : filesIn(stage)) if (!expected.contains(file)) Files.delete(file);
        Path saved = place(stage.resolve(name), stage.getParent(), name, " (", ")");
        erase(stage);
        return new JSONObject().put("saved", saved.toString());
    }

    private static String below(String name, String relative) throws Refused {
        if (!relative.equals(name) && !relative.startsWith(name + "/")) throw new Refused("Invalid request.");
        return relative;
    }
}
