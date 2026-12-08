package cn.qingtai.billiards;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

final class HotBundle {
    static final int MAX_BYTES = 512 * 1024;
    private static final String VERSION = "(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}";
    private static final String[] ASSETS = {"index.html", "style.css", "physics.js", "rules.js", "view.js", "game.js"};
    private static final String[] PAYLOAD = {"version.txt", "notes.txt", "index.html", "style.css", "physics.js", "rules.js", "view.js", "game.js"};

    final String version;
    final String notes;
    private final byte[] archive;
    private final Map<String, byte[]> assets;

    private HotBundle(String version, String notes, byte[] archive, Map<String, byte[]> assets) {
        this.version = version;
        this.notes = notes;
        this.archive = archive;
        this.assets = assets;
    }

    static HotBundle verify(byte[] archive, PublicKey key, int apkCode, String apkVersion) throws IOException {
        if (archive.length > MAX_BYTES) throw new IOException("Oversized game update");
        Map<String, byte[]> outer = unzip(archive, "payload.zip", "payload.sig");
        byte[] payload = outer.get("payload.zip");
        try {
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(key);
            verifier.update(payload);
            if (!verifier.verify(outer.get("payload.sig"))) throw new IOException("Invalid game update signature");
        } catch (GeneralSecurityException invalid) {
            throw new IOException("Cannot verify game update", invalid);
        }

        Map<String, byte[]> files = unzip(payload, PAYLOAD);
        String[] version = new String(files.remove("version.txt"), StandardCharsets.UTF_8).split("\n", -1);
        if (version.length != 4 || !version[0].equals("qingtai-hot-v1") || !version[1].equals(Integer.toString(apkCode))
            || !version[3].isEmpty() || !newer(version[2], apkVersion)) {
            throw new IOException("Game update does not match the APK");
        }
        String notes = new String(files.remove("notes.txt"), StandardCharsets.UTF_8).trim();
        if (notes.length() > 2400) throw new IOException("Oversized game update notes");
        return new HotBundle(version[2], notes, archive, files);
    }

    static PublicKey publicKey(InputStream encoded) throws IOException {
        try {
            return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(read(encoded, 2048)));
        } catch (GeneralSecurityException invalid) {
            throw new IOException("Invalid game update public key", invalid);
        }
    }

    static boolean newer(String candidate, String baseline) {
        if (!candidate.matches(VERSION) || !baseline.matches(VERSION)) return false;
        String[] a = candidate.split("\\.");
        String[] b = baseline.split("\\.");
        for (int i = 0; i < a.length; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order > 0;
        }
        return false;
    }

    static boolean isGameAsset(String name) { return Arrays.asList(ASSETS).contains(name); }

    InputStream asset(String name) throws IOException {
        byte[] bytes = assets.get(name);
        if (bytes == null) throw new IOException("Unknown game asset");
        return new ByteArrayInputStream(bytes);
    }

    byte[] archive() { return archive; }

    private static Map<String, byte[]> unzip(byte[] archive, String... allowed) throws IOException {
        Map<String, byte[]> files = new HashMap<>();
        int remaining = MAX_BYTES;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(archive))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                String name = entry.getName();
                if (entry.isDirectory() || !Arrays.asList(allowed).contains(name) || files.containsKey(name)) {
                    throw new IOException("Unexpected game update file");
                }
                byte[] bytes = read(zip, remaining);
                remaining -= bytes.length;
                if (bytes.length == 0) throw new IOException("Empty game update file");
                files.put(name, bytes);
            }
        }
        if (files.size() != allowed.length) throw new IOException("Incomplete game update");
        return files;
    }

    static byte[] read(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int count; (count = input.read(buffer)) != -1;) {
            if (count > limit - output.size()) throw new IOException("Oversized game update file");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }
}
