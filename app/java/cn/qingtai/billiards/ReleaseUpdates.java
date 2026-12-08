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
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ReleaseUpdates {
    private static final String VERSION = "(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}";
    private static final int MAX_APK_BYTES = 32 * 1024 * 1024;
    private static final Pattern GITEE_CHECKSUM = Pattern.compile("(?m)^<!-- qingtai-apk: ([0-9]{1,9}) ([a-f0-9]{64}) -->\\r?$");
    private static final Pattern NOTES_TITLE = Pattern.compile("(?m)^(#{1,6})[ \\t]+(?:本次)?更新日志[ \\t]*#*[ \\t]*$");
    private static final Pattern NOTES_HEADING = Pattern.compile("(?m)^(#{1,6})[ \\t]+");

    enum Source {
        GITEE("Gitee", "https://gitee.com", "https://gitee.com/api/v5", "gsn6325/qingtai-billiards"),
        GITHUB("GitHub", "https://github.com", "https://api.github.com", "Kirin6325/qingtai-billiards");

        final String label;
        final String webRoot;
        final String apiRoot;
        final String repository;

        Source(String label, String webRoot, String apiRoot, String repository) {
            this.label = label;
            this.webRoot = webRoot;
            this.apiRoot = apiRoot;
            this.repository = repository;
        }

        String releasesPage() { return webRoot + "/" + repository + "/releases/latest"; }
    }

    Candidate latest(String installedVersion) throws IOException {
        try {
            return latest(Source.GITEE, installedVersion);
        } catch (IOException | JSONException unavailable) {
            try {
                return latest(Source.GITHUB, installedVersion);
            } catch (IOException | JSONException backupFailed) {
                UpdateFailure failure = new UpdateFailure("暂时无法从 Gitee 和 GitHub 检查更新，请联网后重试。");
                failure.addSuppressed(unavailable);
                failure.addSuppressed(backupFailed);
                throw failure;
            }
        }
    }

    byte[] gamePack(Source source) throws IOException {
        String root = source == Source.GITEE ? source.webRoot + '/' + source.repository + "/raw/main/"
            : "https://raw.githubusercontent.com/" + source.repository + "/main/";
        HttpsURLConnection connection = open(source, new URL(root + "updates/latest.qtp"), "application/octet-stream", true);
        try (InputStream input = connection.getInputStream()) {
            return HotBundle.read(input, HotBundle.MAX_BYTES);
        } finally {
            connection.disconnect();
        }
    }

    Candidate latest(Source source, String installedVersion) throws IOException, JSONException {
        String accept = source == Source.GITHUB ? "application/vnd.github+json" : "application/json";
        HttpsURLConnection connection = open(source, new URL(source.apiRoot + "/repos/" + source.repository + "/releases/latest"), accept, false);
        JSONObject release;
        try (InputStream input = connection.getInputStream(); ByteArrayOutputStream json = new ByteArrayOutputStream()) {
            copy(input, json, 512 * 1024, null);
            release = new JSONObject(new String(json.toByteArray(), StandardCharsets.UTF_8));
        } finally {
            connection.disconnect();
        }
        return selectRelease(source, release, installedVersion);
    }

    Candidate selectRelease(Source source, JSONObject release, String installedVersion) throws IOException, JSONException {
        String tag = release.getString("tag_name");
        if (release.optBoolean("draft") || release.optBoolean("prerelease") || !tag.matches("v" + VERSION)) {
            throw new UpdateFailure("这份发布不是可安装的正式版本。");
        }
        String version = tag.substring(1);
        if (compareVersions(version, installedVersion) <= 0) return null;
        String filename = "Qingtai-" + version + ".apk";
        String body = release.optString("body", "");
        JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (!filename.equals(asset.optString("name"))) continue;
            if (source == Source.GITEE) return giteeCandidate(body, version);
            if (!"uploaded".equals(asset.optString("state"))) continue;
            String digest = asset.optString("digest");
            long size = asset.optLong("size", -1);
            if (!digest.matches("sha256:[0-9a-fA-F]{64}") || size <= 0 || size > MAX_APK_BYTES) {
                throw new UpdateFailure("发布包缺少有效的校验信息或大小超出限制。");
            }
            return new Candidate(source, version, size, digest.substring(7).toLowerCase(Locale.ROOT), releaseNotes(body));
        }
        throw new UpdateFailure("这个版本的 APK 还没有上传完成。");
    }

    private static Candidate giteeCandidate(String body, String version) throws IOException {
        Matcher match = GITEE_CHECKSUM.matcher(body);
        if (!match.find()) throw new UpdateFailure("Gitee 的安装包还在同步校验信息。");
        int size = Integer.parseInt(match.group(1));
        String digest = match.group(2);
        if (size <= 0 || size > MAX_APK_BYTES || match.find()) throw new UpdateFailure("Gitee 的安装包校验信息无效。");
        return new Candidate(Source.GITEE, version, size, digest, releaseNotes(body));
    }

    static String releaseNotes(String body) {
        String notes = body.replace("\r\n", "\n").replace('\r', '\n').replaceAll("(?s)<!--.*?(?:-->|\\z)", "");
        Matcher title = NOTES_TITLE.matcher(notes);
        if (title.find()) {
            notes = notes.substring(title.end());
            Matcher next = NOTES_HEADING.matcher(notes);
            while (next.find()) {
                if (next.group(1).length() > title.group(1).length()) continue;
                notes = notes.substring(0, next.start());
                break;
            }
        }
        notes = notes.replaceAll("(?m)^[ \\t]*\\*\\*完整的更新日志\\*\\*.*$", "")
            .replaceAll("(?m)^[ \\t]*[-*][ \\t]+", "• ").replace("**", "").replace("`", "").trim();
        notes = NOTES_HEADING.matcher(notes).replaceAll("");
        int length = notes.codePointCount(0, notes.length());
        return length <= 2400 ? notes : notes.substring(0, notes.offsetByCodePoints(0, 2400)).trim() + "…";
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

    Source download(Candidate release, File destination) throws IOException {
        try {
            downloadFrom(release.source, release, destination);
            return release.source;
        } catch (IOException unavailable) {
            if (release.source == Source.GITHUB) throw unavailable;
            try {
                downloadFrom(Source.GITHUB, release, destination);
                return Source.GITHUB;
            } catch (IOException backupFailed) {
                backupFailed.addSuppressed(unavailable);
                throw backupFailed;
            }
        }
    }

    private void downloadFrom(Source source, Candidate release, File destination) throws IOException {
        String path = "/releases/download/v" + release.version + "/Qingtai-" + release.version + ".apk";
        URL url = new URL(source.webRoot + "/" + source.repository + path);
        HttpsURLConnection connection = open(source, url, "application/octet-stream", true);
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

    private HttpsURLConnection open(Source source, URL initial, String accept, boolean download) throws IOException {
        URL url = initial;
        for (int redirect = 0; redirect <= 5; redirect++) {
            String host = url.getHost().toLowerCase(Locale.ROOT);
            if (!allowedHost(source, host, download) || !"https".equalsIgnoreCase(url.getProtocol()) || url.getUserInfo() != null
                || (url.getPort() != -1 && url.getPort() != 443)) {
                throw new UpdateFailure("更新地址不属于 " + source.label + " 的 HTTPS 下载服务。");
            }
            HttpsURLConnection connection = (HttpsURLConnection)url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(source == Source.GITEE ? 5000 : 10_000);
            connection.setReadTimeout(source == Source.GITEE ? 9000 : 15_000);
            connection.setRequestProperty("Accept", accept);
            connection.setRequestProperty("User-Agent", "Qingtai-Android-Updater");
            if ("api.github.com".equals(host)) connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            boolean keep = false;
            try {
                int code = connection.getResponseCode();
                if (code == 200) {
                    keep = true;
                    return connection;
                }
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new UpdateFailure(source.label + " 下载重定向缺少地址。");
                    url = new URL(url, location);
                } else if (code == 429 || "0".equals(connection.getHeaderField("X-RateLimit-Remaining"))) {
                    throw new UpdateFailure(source.label + " 请求暂时受限，请稍后重试。");
                } else if (code == 404) {
                    throw new UpdateFailure(source.label + " 上暂时没有可读取的发布版本。");
                } else {
                    throw new UpdateFailure(source.label + " 返回 HTTP " + code + "，请稍后重试。");
                }
            } finally {
                if (!keep) connection.disconnect();
            }
        }
        throw new UpdateFailure(source.label + " 下载重定向次数过多。");
    }

    private static boolean allowedHost(Source source, String host, boolean download) {
        if (source == Source.GITEE) return "gitee.com".equals(host) || download && ("foruda.gitee.com".equals(host)
            || "raw.giteeusercontent.com".equals(host));
        return "api.github.com".equals(host) || download && ("github.com".equals(host) || "release-assets.githubusercontent.com".equals(host)
            || "objects.githubusercontent.com".equals(host) || "github-releases.githubusercontent.com".equals(host)
            || "raw.githubusercontent.com".equals(host));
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
        final Source source;
        final String version;
        final long size;
        final String digest;
        final String notes;

        Candidate(Source source, String version, long size, String digest, String notes) {
            this.source = source;
            this.version = version;
            this.size = size;
            this.digest = digest;
            this.notes = notes;
        }
    }

    static final class UpdateFailure extends IOException {
        UpdateFailure(String message) { super(message); }
    }
}
