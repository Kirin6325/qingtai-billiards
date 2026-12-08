package cn.qingtai.billiards;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String LOCAL_PAGE = "file:///android_asset/index.html";
    private static final String ASSET_ROOT = "file:///android_asset/";
    private static final String BRIDGE = "CueAndroid";
    private static final int BACKGROUND = Color.rgb(16, 26, 22);
    private WebView web;
    private InAppUpdater updater;
    private final ExecutorService scans = Executors.newSingleThreadExecutor();
    private final AtomicBoolean scanning = new AtomicBoolean();
    private final SecureRandom random = new SecureRandom();
    private boolean foreground;
    private boolean updateHome;
    private boolean returnToRooms;
    private volatile String guestHost;
    private volatile RoomServer room;
    private RoomDiscovery discovery;
    private int roomVersion;
    private String safeAreaScript = "";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updater = new InAppUpdater(this);
        configureWindow();
        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " QingtaiApk/" + updater.installedVersion());
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setSupportMultipleWindows(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (guestHost != null && request.isForMainFrame() && "qingtai://home".equals(request.getUrl().toString())) {
                    loadLocal();
                    return true;
                }
                return !allowed(request.getUrl());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return allowed(request.getUrl()) ? null : new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (guestHost != null && request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "连不上房主。请确认双方连接同一个局域网，再重新搜索。", Toast.LENGTH_LONG).show();
                    loadLocal();
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (allowed(Uri.parse(url))) applySafeArea();
                if (LOCAL_PAGE.equals(url)) {
                    if (returnToRooms) {
                        returnToRooms = false;
                        view.evaluateJavascript("window.cueOpenLanJoin && window.cueOpenLanJoin()", null);
                    }
                    updater.refreshBadge();
                    view.evaluateJavascript("window.cueReportUpdateHome && window.cueReportUpdateHome()", null);
                }
            }
        });
        FrameLayout viewport = new FrameLayout(this);
        viewport.setBackgroundColor(BACKGROUND);
        viewport.addView(web, new FrameLayout.LayoutParams(-1, -1));
        viewport.setOnApplyWindowInsetsListener((view, insets) -> {
            recordSafeArea(insets);
            return insets;
        });
        setContentView(viewport);
        hideSystemBars();
        viewport.requestApplyInsets();
        loadLocal();
    }

    private void configureWindow() {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setBackgroundDrawable(new ColorDrawable(BACKGROUND));
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams layout = window.getAttributes();
            layout.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(layout);
        }
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false);
    }

    private void recordSafeArea(WindowInsets insets) {
        DisplayCutout cutout = Build.VERSION.SDK_INT >= 28 ? insets.getDisplayCutout() : null;
        int left = cutout == null ? 0 : cutout.getSafeInsetLeft();
        int top = cutout == null ? 0 : cutout.getSafeInsetTop();
        int right = cutout == null ? 0 : cutout.getSafeInsetRight();
        int bottom = cutout == null ? 0 : cutout.getSafeInsetBottom();
        int keyboard = 0;
        if (Build.VERSION.SDK_INT >= 29) {
            Insets gestures = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.mandatorySystemGestures())
                : insets.getMandatorySystemGestureInsets();
            left = Math.max(left, gestures.left);
            top = Math.max(top, gestures.top);
            right = Math.max(right, gestures.right);
            bottom = Math.max(bottom, gestures.bottom);
        }
        if (Build.VERSION.SDK_INT >= 30) keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
        float density = getResources().getDisplayMetrics().density;
        String[] sides = {"left", "top", "right", "bottom", "keyboard"};
        int[] pixels = {left, top, right, bottom, keyboard};
        StringBuilder script = new StringBuilder("(() => { const css = document.documentElement?.style; if (!css) return;");
        for (int i = 0; i < sides.length; i++) {
            int cssPixels = (int) Math.ceil(pixels[i] / density);
            script.append("css.setProperty('--native-").append(sides[i]).append("','").append(cssPixels).append("px');");
        }
        String next = script.append("})()").toString();
        if (next.equals(safeAreaScript)) return;
        safeAreaScript = next;
        applySafeArea();
    }

    private void applySafeArea() {
        if (!safeAreaScript.isEmpty()) web.evaluateJavascript(safeAreaScript, null);
    }

    private boolean allowed(Uri url) {
        String remoteHost = guestHost;
        if (remoteHost == null) return url.toString().startsWith(ASSET_ROOT);
        return "http".equals(url.getScheme()) && remoteHost.equals(url.getHost()) && url.getPort() == RoomServer.PORT;
    }

    private void loadLocal() {
        returnToRooms = guestHost != null;
        guestHost = null;
        updateHome = false;
        web.getSettings().setBlockNetworkLoads(true);
        web.addJavascriptInterface(new Bridge(), BRIDGE);
        web.loadUrl(LOCAL_PAGE);
    }

    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
                return;
            }
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            hideSystemBars();
            if (updater != null) updater.maybeShowPrompt();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        hideSystemBars();
        updater.onForeground();
    }

    @Override protected void onPause() {
        foreground = false;
        super.onPause();
    }

    boolean isUpdateForeground() { return foreground && guestHost == null && !isFinishing() && !isDestroyed(); }

    boolean canShowUpdatePrompt() {
        return isUpdateForeground() && updateHome && hasWindowFocus() && LOCAL_PAGE.equals(web.getUrl());
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == InAppUpdater.INSTALL_PERMISSION_REQUEST) updater.returnedFromPermission();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("Boolean(window.cueBack && window.cueBack())", handled -> {
            if (isDestroyed() || "true".equals(handled)) return;
            if (guestHost != null) loadLocal();
            else super.onBackPressed();
        });
    }

    @Override protected void onDestroy() {
        stopRoom();
        scans.shutdownNow();
        updater.close();
        web.destroy();
        super.onDestroy();
    }

    private void stopRoom() {
        roomVersion++;
        if (discovery != null) discovery.close();
        discovery = null;
        RoomServer current = room;
        room = null;
        if (current != null) current.close();
    }

    private void event(String type, String literal) {
        if (guestHost == null && !isFinishing() && !isDestroyed()) {
            web.evaluateJavascript("window.cueNativeEvent && window.cueNativeEvent(" + JSONObject.quote(type) + "," + literal + ")", null);
        }
    }

    void showUpdateBadge(String installed, String available, boolean ready) {
        if (guestHost == null && LOCAL_PAGE.equals(web.getUrl()) && !isFinishing() && !isDestroyed()) {
            web.evaluateJavascript("window.cueUpdateBadge && window.cueUpdateBadge(" + JSONObject.quote(installed) + ","
                + JSONObject.quote(available) + "," + ready + ")", null);
        }
    }

    private void startRoom(String mode) {
        stopRoom();
        int version = roomVersion;
        String code = Integer.toString(100000 + random.nextInt(900000));
        try {
            RoomServer hosting = new RoomServer(RoomServer.PORT, code, new RoomServer.Listener() {
                @Override public InputStream asset(String name) throws IOException { return getAssets().open(name); }

                @Override public void event(String type, String value) {
                    runOnUiThread(() -> {
                        if (version == roomVersion) MainActivity.this.event(type, JSONObject.quote(value));
                    });
                }
            });
            room = hosting;
            try {
                discovery = new RoomDiscovery(code, mode, hosting::hasFreeSeat);
            } catch (IOException | SecurityException unavailable) {
                // Joining by browser link or IP is still available.
            }
            event("hosting", new JSONArray().put(code).put(new JSONArray(localAddresses())).put(discovery != null).toString());
        } catch (IOException | SecurityException failed) {
            event("error", JSONObject.quote("无法开房。请检查局域网访问权限或 8765 端口是否已占用。"));
        }
    }

    private static List<String> localAddresses() {
        LinkedHashSet<String> result = new LinkedHashSet<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces == null) return new ArrayList<>();
            List<NetworkInterface> ordered = Collections.list(interfaces);
            ordered.sort((a, b) -> Boolean.compare(preferred(b.getName()), preferred(a.getName())));
            for (NetworkInterface network : ordered) {
                if (!network.isUp() || network.isLoopback()) continue;
                Enumeration<InetAddress> addresses = network.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    InetAddress address = addresses.nextElement();
                    if (address instanceof Inet4Address && RoomDiscovery.isLocalAddress(address.getHostAddress())) result.add(address.getHostAddress());
                }
            }
        } catch (IOException | SecurityException unavailable) { }
        return new ArrayList<>(result);
    }

    private static boolean preferred(String name) {
        return name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("eth");
    }

    public final class Bridge {
        @JavascriptInterface public void setUpdateHome(boolean atHome) {
            runOnUiThread(() -> {
                if (guestHost != null || !LOCAL_PAGE.equals(web.getUrl()) || isDestroyed()) return;
                updateHome = atHome;
                if (atHome) updater.maybeShowPrompt();
            });
        }

        @JavascriptInterface public void openUpdates() {
            runOnUiThread(() -> {
                if (guestHost == null && LOCAL_PAGE.equals(web.getUrl()) && !isFinishing() && !isDestroyed()) updater.show();
            });
        }

        @JavascriptInterface public void startRoom(String mode) {
            if (RoomDiscovery.validMode(mode)) runOnUiThread(() -> MainActivity.this.startRoom(mode));
        }
        @JavascriptInterface public void stopRoom() { runOnUiThread(MainActivity.this::stopRoom); }

        @JavascriptInterface public boolean scanRooms(int request) {
            if (guestHost != null || !scanning.compareAndSet(false, true)) return false;
            try {
                scans.execute(() -> {
                    JSONArray rooms = new JSONArray();
                    boolean completed = false;
                    try {
                        for (RoomDiscovery.Advertisement result : RoomDiscovery.scan()) {
                            rooms.put(new JSONArray().put(result.code).put(result.address).put(result.mode).put(result.available));
                        }
                        completed = true;
                    } catch (IOException | SecurityException unavailable) {
                        // Manual joining remains available when broadcast fails.
                    } finally {
                        scanning.set(false);
                    }
                    String result = new JSONArray().put(request).put(rooms).put(completed).toString();
                    runOnUiThread(() -> event("room-list", result));
                });
                return true;
            } catch (RejectedExecutionException stopped) {
                scanning.set(false);
                return false;
            }
        }

        @JavascriptInterface public void publish(String value) {
            RoomServer current = room;
            if (current != null && value != null && value.length() <= 16000) current.publish(value);
        }

        @JavascriptInterface public boolean joinRoom(String address, String code) {
            if (!RoomDiscovery.isLocalAddress(address) || !RoomDiscovery.validCode(code)) return false;
            runOnUiThread(() -> {
                stopRoom();
                updateHome = false;
                guestHost = address;
                web.removeJavascriptInterface(BRIDGE);
                web.getSettings().setBlockNetworkLoads(false);
                web.loadUrl("http://" + address + ":" + RoomServer.PORT + "/play?room=" + code);
            });
            return true;
        }

        @JavascriptInterface public void copyRoomLink(String url) {
            runOnUiThread(() -> {
                ClipboardManager clipboard = (ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("青台局域网房间", url));
            });
        }
    }
}
