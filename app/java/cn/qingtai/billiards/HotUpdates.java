package cn.qingtai.billiards;

import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.PublicKey;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

final class HotUpdates {
    private static final long CHECK_INTERVAL = TimeUnit.MINUTES.toMillis(3);
    private final MainActivity activity;
    private final int apkCode;
    private final String apkVersion;
    private final SharedPreferences settings;
    private final String attemptedKey;
    private final String acknowledgedKey;
    private final AtomicFile savedPack;
    private final PublicKey key;
    private final ReleaseUpdates releases = new ReleaseUpdates();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private long nextCheck;
    private boolean busy;
    private boolean closed;
    private HotBundle good;
    private HotBundle pending;
    private HotBundle trial;

    HotUpdates(MainActivity activity, int apkCode, String apkVersion) {
        this.activity = activity;
        this.apkCode = apkCode;
        this.apkVersion = apkVersion;
        settings = activity.getSharedPreferences("game_updates", 0);
        attemptedKey = "attempted_" + apkCode;
        acknowledgedKey = "read_notes_" + apkCode;
        savedPack = new AtomicFile(new File(activity.getFilesDir(), "qingtai-game.qtp"));
        PublicKey trusted = null;
        try (InputStream input = activity.getAssets().open("hot-update-public.der")) {
            trusted = HotBundle.publicKey(input);
        } catch (IOException unavailable) {
            // The APK assets remain usable even when no verification key is available.
        }
        key = trusted;
        if (key != null) {
            try (InputStream input = savedPack.openRead()) {
                good = verify(HotBundle.read(input, HotBundle.MAX_BYTES));
            } catch (IOException unavailable) {
                // A first install or incompatible stored pack uses the bundled game.
            }
        }
    }

    HotBundle active() { return trial != null ? trial : good; }
    HotBundle unread() {
        return good != null && !good.version.equals(settings.getString(acknowledgedKey, "")) ? good : null;
    }

    void acknowledge(String version) {
        if (good != null && good.version.equals(version)) settings.edit().putString(acknowledgedKey, version).commit();
    }
    boolean hasPending() { return pending != null && trial == null; }
    boolean testing() { return trial != null; }

    void check(boolean manual) {
        long now = SystemClock.elapsedRealtime();
        if (key == null || closed || busy || hasPending() || testing() || !manual && now < nextCheck) return;
        busy = true;
        nextCheck = now + CHECK_INTERVAL;
        String attempted = settings.getString(attemptedKey, apkVersion);
        String minimum = good != null && HotBundle.newer(good.version, attempted) ? good.version : attempted;
        worker.execute(() -> {
            HotBundle result = newerPack(minimum);
            activity.runOnUiThread(() -> {
                busy = false;
                if (closed || result == null) return;
                pending = result;
                activity.maybeApplyHotUpdate();
            });
        });
    }

    private HotBundle newerPack(String minimum) {
        for (ReleaseUpdates.Source source : ReleaseUpdates.Source.values()) {
            if (Thread.currentThread().isInterrupted()) return null;
            try {
                HotBundle pack = verify(releases.gamePack(source));
                if (HotBundle.newer(pack.version, minimum)) return pack;
            } catch (IOException | SecurityException unavailable) {
                // Try the other source and otherwise keep playing the local version.
            }
        }
        return null;
    }

    private HotBundle verify(byte[] bytes) throws IOException { return HotBundle.verify(bytes, key, apkCode, apkVersion); }

    boolean beginTrial() {
        if (!hasPending()) return false;
        HotBundle candidate = pending;
        pending = null;
        // Record the attempt before loading any new code. If the process dies, the stable pack stays active.
        if (!settings.edit().putString(attemptedKey, candidate.version).commit()) return false;
        trial = candidate;
        return true;
    }

    boolean finishTrial() {
        if (trial == null) return false;
        FileOutputStream output = null;
        try {
            output = savedPack.startWrite();
            output.write(trial.archive());
            savedPack.finishWrite(output);
            output = null;
            try (InputStream committed = savedPack.openRead()) {
                if (!Arrays.equals(HotBundle.read(committed, HotBundle.MAX_BYTES), trial.archive())) return false;
            }
            good = trial;
            trial = null;
            return true;
        } catch (IOException failed) {
            if (output != null) savedPack.failWrite(output);
            return false;
        }
    }

    void abandonTrial() { trial = null; }

    void close() {
        closed = true;
        worker.shutdownNow();
    }
}
