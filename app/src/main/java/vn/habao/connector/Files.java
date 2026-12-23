package vn.habao.connector;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.*;

/** Copies of files on their way to the computer or from it. The page knows them by a short id. */
final class Files {
    static final long LARGEST = 200L << 20;
    private final Context context;
    private final File folder;
    private final AtomicInteger serial = new AtomicInteger();
    private final ConcurrentHashMap<String, JSONObject> known = new ConcurrentHashMap<>();

    Files(Context context) {
        this.context = context;
        folder = new File(context.getCacheDir(), "files");
        folder.mkdirs();
        File[] old = folder.listFiles();
        if (old != null) for (File f : old) f.delete();
    }

    /** Reads what was picked or shared right away, because the permission for it does not last. */
    JSONArray take(List<Uri> uris) throws IOException, JSONException {
        JSONArray taken = new JSONArray();
        ContentResolver resolver = context.getContentResolver();
        for (Uri uri : uris) {
            // Another app could name a private file of this one. Only what a provider hands out counts.
            if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) continue;
            String name = "file";
            try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
            } catch (RuntimeException ignored) {} // A provider that does not tell the name.
            String id = "file-" + serial.incrementAndGet();
            try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(file(id))) {
                if (in == null) throw new IOException();
                if (copy(in, out, LARGEST + 1) > LARGEST) throw new IOException("Files can be up to 200 MB.");
            } catch (SecurityException ex) { throw new IOException(ex); }
            taken.put(remember(id, name, String.valueOf(resolver.getType(uri)), file(id).length()));
        }
        return taken;
    }

    private JSONObject remember(String id, String name, String type, long size) throws JSONException {
        JSONObject about = new JSONObject().put("id", id).put("name", name).put("type", type).put("size", size);
        known.put(id, about);
        return about;
    }

    /** Takes a file from the computer; `about` is what the computer says of it. */
    JSONObject receive(JSONObject about, InputStream in) throws IOException, JSONException {
        String id = "file-" + serial.incrementAndGet();
        long size = about.getLong("size");
        try (OutputStream out = new FileOutputStream(file(id))) {
            if (copy(in, out, size) != size) throw new EOFException();
        } catch (IOException ex) {
            file(id).delete();
            throw ex;
        }
        return remember(id, about.getString("name"), about.getString("type"), size);
    }

    File file(String id) { return new File(folder, id); }
    JSONObject about(String id) { return known.get(id); }
    void forget(String id) { if (known.remove(id) != null) file(id).delete(); }

    /** Puts a copy in the gallery, or in the downloads when it is no picture. */
    void save(String id) throws IOException {
        if (Build.VERSION.SDK_INT < 29) throw new IOException("Saving files needs Android 10 or newer.");
        JSONObject about = known.get(id);
        if (about == null) throw new IOException("This file is no longer here. Open it again.");
        String type = about.optString("type");
        boolean picture = type.startsWith("image/");
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, about.optString("name"));
        values.put(MediaStore.MediaColumns.MIME_TYPE, type);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                (picture ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS) + "/Connector");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = null;
        try {
            uri = resolver.insert(picture ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                    : MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            try (InputStream in = new FileInputStream(file(id)); OutputStream out = resolver.openOutputStream(uri)) {
                copy(in, out, LARGEST);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
        } catch (IOException | RuntimeException ex) {
            if (uri != null) resolver.delete(uri, null, null);
            throw new IOException("The file could not be saved on the phone.");
        }
    }

    /** Copies at most `limit` bytes and returns how many there were. */
    private static long copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buf = new byte[32768];
        long total = 0;
        int n;
        while (total < limit && (n = in.read(buf, 0, (int) Math.min(buf.length, limit - total))) != -1) {
            out.write(buf, 0, n);
            total += n;
        }
        return total;
    }
}
