package cn.qingtai.billiards;

import android.os.Build;
import android.os.SystemClock;
import android.os.Vibrator;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.webkit.JavascriptInterface;
import java.util.function.BooleanSupplier;

/** The LAN page gets only this restricted interface, never the local update bridge. */
public final class HapticManager {
    private final View view;
    private final BooleanSupplier active;
    private long last, lastTurn, lastFull;
    private int priority;

    HapticManager(View view, BooleanSupplier active) {
        this.view = view;
        this.active = active;
    }

    @JavascriptInterface public float refreshRate() {
        android.view.Display d = view.getDisplay();
        return d == null ? 0 : d.getRefreshRate();
    }

    @JavascriptInterface public void haptic(String event, double intensity) {
        if (event == null || !Double.isFinite(intensity) || intensity < 0 || intensity > 1) return;
        int rank = "turn".equals(event) ? 5 : "strike".equals(event) ? 4 : "contact".equals(event) ? 3 :
            "pot".equals(event) ? 2 : "full".equals(event) ? 1 : 0;
        if (rank == 0) return;
        long issued = SystemClock.uptimeMillis();
        view.post(() -> {
            long now = SystemClock.uptimeMillis();
            if (now-issued > 80 || !active.getAsBoolean() || !view.isHapticFeedbackEnabled() ||
                now-last < 55 || (now-last < 140 && rank <= priority) ||
                (rank == 5 && now-lastTurn < 600) || (rank == 1 && now-lastFull < 450)) return;
            try {
                Vibrator motor = view.getContext().getSystemService(Vibrator.class);
                if (motor == null || !motor.hasVibrator()) return;
                int type = HapticFeedbackConstants.KEYBOARD_TAP;
                if (Build.VERSION.SDK_INT >= 30 && (rank == 5 || rank == 4 && intensity >= .75))
                    type = HapticFeedbackConstants.CONFIRM;
                else if (Build.VERSION.SDK_INT >= 27 && (rank < 4 || intensity <= .2))
                    type = HapticFeedbackConstants.CLOCK_TICK;
                // No ignore-setting flags or raw vibration fallback.
                if (view.performHapticFeedback(type)) {
                    last = now;
                    priority = rank;
                    if (rank == 5) lastTurn = now;
                    if (rank == 1) lastFull = now;
                }
            } catch (RuntimeException unsupported) { /* silent on restricted devices */ }
        });
    }
}
