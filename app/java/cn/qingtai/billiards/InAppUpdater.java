package cn.qingtai.billiards;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

final class InAppUpdater {
    static final int INSTALL_PERMISSION_REQUEST = 720;
    private static final long AUTO_INTERVAL = TimeUnit.HOURS.toMillis(6);
    private static final String LAST_CHECK = "last_check";
    private static final String AUTO_DOWNLOAD = "auto_download";
    private static final String PENDING_PROMPT = "pending_prompt_version";
    private static final String SHOWN_PROMPT = "shown_prompt_version";
    private final MainActivity activity;
    private final PackageManager packages;
    private final PackageInfo installed;
    private final File cached;
    private final SharedPreferences settings;
    private final ReleaseUpdates updates = new ReleaseUpdates();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private ReleaseUpdates.Candidate candidate;
    private boolean busy;
    private boolean ready;
    private boolean closed;
    private String status = "优先从 Gitee 检查更新，失败时会尝试 GitHub。";
    private boolean openingPrompt;

    InAppUpdater(MainActivity activity) {
        this.activity = activity;
        packages = activity.getPackageManager();
        settings = activity.getSharedPreferences("updates", 0);
        cached = UpdatePackageProvider.cachedApk(activity);
        try {
            installed = packages.getPackageInfo(activity.getPackageName(), signatureFlags());
        } catch (PackageManager.NameNotFoundException missing) {
            throw new IllegalStateException(missing);
        }
    }

    String installedVersion() { return installed.versionName; }
    int installedCode() { return installed.versionCode; }

    void onForeground() {
        long now = System.currentTimeMillis();
        long lastCheck = settings.getLong(LAST_CHECK, 0);
        boolean pending = candidate == null && !settings.getString(PENDING_PROMPT, "").isEmpty();
        if (pending || now < lastCheck || now - lastCheck >= AUTO_INTERVAL) check(true);
    }

    void command(String command) {
        if (closed || !activity.isUpdateWindowOpen()) return;
        switch (command) {
            case "check": activity.checkGameUpdates(); check(false); break;
            case "install": requestInstall(); break;
            case "auto-on": setAutoDownload(true); break;
            case "auto-off": setAutoDownload(false); break;
            case "gitee": openReleasePage(ReleaseUpdates.Source.GITEE); break;
            case "github": openReleasePage(ReleaseUpdates.Source.GITHUB); break;
            default: break;
        }
    }

    private void setAutoDownload(boolean enabled) {
        settings.edit().putBoolean(AUTO_DOWNLOAD, enabled).apply();
        refresh();
        if (enabled && candidate != null && !ready && !busy) download(false);
    }

    void maybeShowPrompt() {
        if (candidate == null || busy || closed || openingPrompt || !activity.canShowUpdatePrompt()
            || !candidate.version.equals(settings.getString(PENDING_PROMPT, ""))
            || candidate.version.equals(settings.getString(SHOWN_PROMPT, ""))) return;
        String version = candidate.version;
        openingPrompt = true;
        activity.showApkPrompt(version, shown -> {
            openingPrompt = false;
            if (!closed && "true".equals(shown) && version.equals(settings.getString(PENDING_PROMPT, ""))) {
                settings.edit().putString(SHOWN_PROMPT, version).remove(PENDING_PROMPT).apply();
            }
        });
    }

    private String notesText() {
        return candidate.notes.isEmpty() ? "暂无更新说明。" : candidate.notes;
    }

    private void requestInstall() {
        if (busy || candidate == null) return;
        if (ready && cached.isFile()) startInstaller();
        else download(true);
    }

    private void check(boolean automatic) {
        if (closed || busy) return;
        busy = true;
        status = "正在检查发布版本…";
        settings.edit().putLong(LAST_CHECK, System.currentTimeMillis()).apply();
        refresh();
        worker.execute(() -> {
            try {
                ReleaseUpdates.Candidate latest = updates.latest(installedVersion());
                boolean availableOnDisk = latest != null && ReleaseUpdates.matches(cached, latest);
                if (availableOnDisk) verifyPackage(cached, latest);
                complete(() -> {
                    candidate = latest;
                    ready = availableOnDisk;
                    status = latest == null ? "已是最新版。" : latest.source.label + " 有新版  v" + latest.version
                        + (ready ? "，已下载，等待安装。" : "。安装时需要确认系统提示。");
                    if (latest == null) settings.edit().remove(PENDING_PROMPT).apply();
                    else if (automatic && !latest.version.equals(settings.getString(SHOWN_PROMPT, ""))) {
                        settings.edit().putString(PENDING_PROMPT, latest.version).apply();
                    }
                    refresh();
                    activity.maybeShowUpdates();
                    if (latest != null && !ready && settings.getBoolean(AUTO_DOWNLOAD, false)) download(false);
                });
            } catch (IOException | RuntimeException failure) {
                fail(failure, "暂时无法检查更新。联网后可手动重试。");
            }
        });
    }

    private void download(boolean installWhenReady) {
        if (closed || busy || candidate == null) return;
        ReleaseUpdates.Candidate release = candidate;
        busy = true;
        ready = false;
        status = "正在下载并校验  v" + release.version + "…";
        refresh();
        worker.execute(() -> {
            File temporary = null;
            try {
                ReleaseUpdates.Source downloadedFrom = null;
                if (!ReleaseUpdates.matches(cached, release)) {
                    temporary = File.createTempFile("qingtai-update-", ".apk", cached.getParentFile());
                    downloadedFrom = updates.download(release, temporary);
                    verifyPackage(temporary, release);
                    if (!temporary.renameTo(cached)) throw new IOException("Unable to store the APK");
                } else {
                    verifyPackage(cached, release);
                }
                String source = downloadedFrom == null ? "" : "（" + downloadedFrom.label + "）";
                complete(() -> {
                    ready = true;
                    status = "v" + release.version + " 已下载并通过校验" + source + "。";
                    refresh();
                    if (installWhenReady && activity.isUpdateForeground() && activity.isUpdateWindowOpen()) {
                        startInstaller();
                    } else activity.maybeShowUpdates();
                });
            } catch (IOException | RuntimeException failure) {
                fail(failure, "下载未完成，请联网后重试。");
            } finally {
                if (temporary != null && temporary.isFile()) temporary.delete();
            }
        });
    }

    private void verifyPackage(File file, ReleaseUpdates.Candidate release) throws IOException {
        PackageInfo update = packages.getPackageArchiveInfo(file.getAbsolutePath(), signatureFlags());
        if (update == null || !installed.packageName.equals(update.packageName) || !release.version.equals(update.versionName)
            || versionCode(update) <= versionCode(installed)) {
            throw new ReleaseUpdates.UpdateFailure("下载的安装包不适用于当前版本。");
        }
        Set<Signature> trusted = signatures(installed);
        if (trusted.isEmpty() || !trusted.equals(signatures(update))) {
            throw new ReleaseUpdates.UpdateFailure("安装包签名与当前应用不一致，无法升级。");
        }
    }

    private static int signatureFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static Set<Signature> signatures(PackageInfo info) {
        Signature[] values = Build.VERSION.SDK_INT >= 28
            ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners()) : info.signatures;
        return values == null ? new HashSet<>() : new HashSet<>(Arrays.asList(values));
    }

    private void startInstaller() {
        if (!ready || !cached.isFile()) return;
        try {
            if (Build.VERSION.SDK_INT >= 26 && !packages.canRequestPackageInstalls()) {
                status = "请在系统设置中允许青台安装应用，然后返回。";
                refresh();
                Intent permission = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + installed.packageName));
                activity.startActivityForResult(permission, INSTALL_PERMISSION_REQUEST);
                return;
            }
            Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE, UpdatePackageProvider.apkUri(activity));
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(install);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            status = "设备未开放应用内安装。请在浏览器打开发布页，从 APK 文件安装。";
            refresh();
        }
    }

    void returnedFromPermission() {
        if (Build.VERSION.SDK_INT >= 26 && packages.canRequestPackageInstalls()) startInstaller();
        else {
            status = "APK 已下载。允许青台安装应用后可以继续。";
            refresh();
        }
    }

    private void openReleasePage(ReleaseUpdates.Source source) {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(source.releasesPage())));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            status = "用设备浏览器打开 " + source.releasesPage();
            refresh();
        }
    }

    private void fail(Exception failure, String fallback) {
        complete(() -> {
            status = failure instanceof ReleaseUpdates.UpdateFailure ? failure.getMessage() : fallback;
            refresh();
            activity.maybeShowUpdates();
        });
    }

    private void complete(Runnable result) {
        activity.runOnUiThread(() -> {
            if (closed) return;
            busy = false;
            result.run();
        });
    }

    void refresh() {
        activity.showUpdateState(candidate == null ? "" : candidate.version,
            candidate == null ? "" : notesText(), status, busy, ready && cached.isFile(), settings.getBoolean(AUTO_DOWNLOAD, false));
    }

    void close() {
        closed = true;
        worker.shutdownNow();
    }
}
