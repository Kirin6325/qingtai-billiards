package cn.qingtai.billiards;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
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
    private AlertDialog dialog;
    private TextView statusView;
    private Button checkButton;
    private Button installButton;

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

    void onForeground() {
        long now = System.currentTimeMillis();
        long lastCheck = settings.getLong(LAST_CHECK, 0);
        if (now < lastCheck || now - lastCheck >= AUTO_INTERVAL) check();
    }

    void show() {
        if (closed || dialog != null) return;
        ScrollView scroll = new ScrollView(activity);
        LinearLayout body = new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        int inset = Math.round(22 * activity.getResources().getDisplayMetrics().density);
        body.setPadding(inset, inset / 2, inset, 0);
        scroll.addView(body);

        TextView version = new TextView(activity);
        version.setText("当前版本  v" + installedVersion());
        body.addView(version);
        statusView = new TextView(activity);
        statusView.setPadding(0, inset / 3, 0, inset / 3);
        statusView.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        body.addView(statusView);
        Switch autoDownload = new Switch(activity);
        autoDownload.setText("发现新版时自动下载");
        autoDownload.setChecked(settings.getBoolean(AUTO_DOWNLOAD, false));
        autoDownload.setOnCheckedChangeListener((view, enabled) -> {
            settings.edit().putBoolean(AUTO_DOWNLOAD, enabled).apply();
            if (enabled && candidate != null && !ready && !busy) download(false);
        });
        body.addView(autoDownload);
        checkButton = button(body, "检查更新", view -> check());
        installButton = button(body, "下载并安装", view -> {
            if (ready && cached.isFile()) startInstaller();
            else download(true);
        });
        button(body, "在浏览器打开 Gitee 发布页", view -> openReleasePage(ReleaseUpdates.Source.GITEE));
        button(body, "在浏览器打开 GitHub 发布页", view -> openReleasePage(ReleaseUpdates.Source.GITHUB));
        dialog = new AlertDialog.Builder(activity).setTitle("软件更新").setView(scroll)
            .setNegativeButton("关闭", null).create();
        dialog.setOnDismissListener(ignored -> {
            dialog = null;
            statusView = null;
            checkButton = null;
            installButton = null;
        });
        refresh();
        dialog.show();
    }

    private Button button(LinearLayout body, String text, View.OnClickListener action) {
        Button button = new Button(activity);
        button.setText(text);
        button.setOnClickListener(action);
        body.addView(button);
        return button;
    }

    private void check() {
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
                    refresh();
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
                    if (installWhenReady && dialog != null && dialog.isShowing()) startInstaller();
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
        });
    }

    private void complete(Runnable result) {
        activity.runOnUiThread(() -> {
            if (closed) return;
            busy = false;
            result.run();
        });
    }

    void refreshBadge() {
        activity.showUpdateBadge(installedVersion(), candidate == null ? "" : candidate.version, ready && cached.isFile());
    }

    private void refresh() {
        if (dialog != null) {
            statusView.setText(status);
            checkButton.setEnabled(!busy);
            installButton.setVisibility(candidate == null ? View.GONE : View.VISIBLE);
            installButton.setEnabled(!busy);
            installButton.setText(ready && cached.isFile() ? "安装更新" : "下载并安装");
        }
        refreshBadge();
    }

    void close() {
        closed = true;
        worker.shutdownNow();
        if (dialog != null) dialog.dismiss();
    }
}
