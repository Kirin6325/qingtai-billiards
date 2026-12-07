package cn.qingtai.billiards;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class GitHubUpdates {
    private static final String API_HOST = "api.github.com";
    private static final String VERSION = "(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}";
    private static final int MAX_APK_BYTES = 32 * 1024 * 1024;
    private final String repository;

    GitHubUpdates(String repository) {
        if (!repository.matches("[A-Za-z0-9-]+/[A-Za-z0-9_.-]+") || repository.endsWith("/.") || repository.endsWith("/..")) {
            throw new IllegalArgumentException("Invalid GitHub repository");
        }
        this.repository = repository;
    }

    String releasesPage() { return "https://github.com/" + repository + "/releases/latest"; }

    Candidate latest(String installedVersion) throws IOException, JSONException {
        HttpsURLConnection connection = open(new URL("https://" + API_HOST + "/repos/" + repository + "/releases/latest"),
            "application/vnd.github+json", false);
        JSONObject release;
        try (InputStream input = connection.getInputStream(); ByteArrayOutputStream json = new ByteArrayOutputStream()) {
            copy(input, json, 512 * 1024, null);
            release = new JSONObject(new String(json.toByteArray(), StandardCharsets.UTF_8));
        } finally {
            connection.disconnect();
        }
        return selectRelease(release, installedVersion);
    }

    Candidate selectRelease(JSONObject release, String installedVersion) throws IOException, JSONException {
        String tag = release.getString("tag_name");
        if (release.optBoolean("draft") || release.optBoolean("prerelease") || !tag.matches("v" + VERSION)) {
            throw new UpdateFailure("这份发布不是可安装的正式版本。");
        }
        String version = tag.substring(1);
        if (compareVersions(version, installedVersion) <= 0) return null;
        String filename = "Qingtai-" + version + ".apk";
        JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (!filename.equals(asset.optString("name")) || !"uploaded".equals(asset.optString("state"))) continue;
            String digest = asset.optString("digest");
            long size = asset.optLong("size", -1);
            if (!digest.matches("sha256:[0-9a-fA-F]{64}") || size <= 0 || size > MAX_APK_BYTES) {
                throw new UpdateFailure("发布包缺少有效的校验信息或大小超出限制。");
            }
            return new Candidate(version, size, digest.substring(7).toLowerCase(Locale.ROOT));
        }
        throw new UpdateFailure("这个版本的 APK 还没有上传完成。");
    }

    private static int compareVersions(String left, String right) throws IOException {
        if (!left.matches(VERSION) || !right.matches(VERSION)) throw new UpdateFailure("当前版本号无效。");
        String[] a = left.split("\\.");
        String[] b = right.split("\\.");
        for (int i = 0; i < a.length; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order;
        }
        return 0;
    }

    void download(Candidate release, File destination) throws IOException {
        URL url = new URL("https://github.com/" + repository + "/releases/download/v" + release.version + "/Qingtai-" + release.version + ".apk");
        HttpsURLConnection connection = open(url, "application/octet-stream", true);
        MessageDigest digest = sha256();
        try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(destination)) {
            long size = copy(input, output, release.size, digest);
            if (size != release.size || !release.digest.equals(hex(digest.digest()))) {
                throw new UpdateFailure("APK 校验失败，请重新检查更新。");
            }
        } finally {
            connection.disconnect();
        }
    }

    static boolean matches(File artifact, Candidate candidate) throws IOException {
        if (!artifact.isFile() || artifact.length() != candidate.size) return false;
        MessageDigest digest = sha256();
        try (InputStream input = new FileInputStream(artifact)) {
            return copy(input, null, candidate.size, digest) == candidate.size && candidate.digest.equals(hex(digest.digest()));
        }
    }

    private HttpsURLConnection open(URL initial, String accept, boolean download) throws IOException {
        URL url = initial;
        for (int redirect = 0; redirect <= 5; redirect++) {
            String host = url.getHost().toLowerCase(Locale.ROOT);
            boolean api = API_HOST.equals(host);
            if (!allowedHost(host, download) || !"https".equalsIgnoreCase(url.getProtocol()) || url.getUserInfo() != null
                || (url.getPort() != -1 && url.getPort() != 443)) {
                throw new UpdateFailure("更新地址不属于 GitHub 的 HTTPS 下载服务。");
            }
            HttpsURLConnection connection = (HttpsURLConnection)url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(15_000);
            connection.setRequestProperty("Accept", accept);
            connection.setRequestProperty("User-Agent", "Qingtai-Android-Updater");
            if (api) connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            boolean keep = false;
            try {
                int code = connection.getResponseCode();
                if (code == 200) {
                    keep = true;
                    return connection;
                }
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new UpdateFailure("GitHub 下载重定向缺少地址。");
                    url = new URL(url, location);
                } else if (code == 429 || "0".equals(connection.getHeaderField("X-RateLimit-Remaining"))) {
                    throw new UpdateFailure("GitHub 请求暂时受限，请稍后重试。");
                } else if (code == 404) {
                    throw new UpdateFailure("GitHub 上暂时没有可读取的发布版本。");
                } else {
                    throw new UpdateFailure("GitHub 返回 HTTP " + code + "，请稍后重试。");
                }
            } finally {
                if (!keep) connection.disconnect();
            }
        }
        throw new UpdateFailure("GitHub 下载重定向次数过多。");
    }

    private static boolean allowedHost(String host, boolean download) {
        return API_HOST.equals(host) || download && ("github.com".equals(host) || "release-assets.githubusercontent.com".equals(host)
            || "objects.githubusercontent.com".equals(host) || "github-releases.githubusercontent.com".equals(host));
    }

    private static long copy(InputStream input, OutputStream output, long limit, MessageDigest digest) throws IOException {
        byte[] buffer = new byte[8192];
        long total = 0;
        for (int count; (count = input.read(buffer)) != -1;) {
            total += count;
            if (total > limit) throw new UpdateFailure("下载内容超出预期大小。");
            if (output != null) output.write(buffer, 0, count);
            if (digest != null) digest.update(buffer, 0, count);
        }
        return total;
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private static String hex(byte[] bytes) {
        final String digits = "0123456789abcdef";
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(digits.charAt((value & 255) >>> 4)).append(digits.charAt(value & 15));
        return result.toString();
    }

    static final class Candidate {
        final String version;
        final long size;
        final String digest;

        Candidate(String version, long size, String digest) {
            this.version = version;
            this.size = size;
            this.digest = digest;
        }
    }

    static final class UpdateFailure extends IOException {
        UpdateFailure(String message) { super(message); }
    }
}
