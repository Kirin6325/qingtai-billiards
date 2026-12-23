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
import android.view.Display;
import android.view.DisplayCutout;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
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
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String BRIDGE = "CueAndroid";
    private static final int BACKGROUND = Color.rgb(16, 26, 22);
    private WebView web;
    private InAppUpdater updater;
    private HotUpdates hotUpdates;
    private volatile LocalGame localGame;
    private int pageNumber;
    private boolean preparingHotUpdate;
    private boolean updateWindowOpen;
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
        hotUpdates = new HotUpdates(this, updater.installedCode(), updater.installedVersion());
        configureWindow();
        web = new WebView(this);
        web.setSoundEffectsEnabled(false);
        web.addJavascriptInterface(new HapticManager(web, () -> foreground && web.hasWindowFocus()), "CueTouch");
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
                Uri url = request.getUrl();
                String remote = guestHost;
                if (remote != null && allowedGuest(url, remote)) return null;
                LocalGame game = localGame;
                String asset = remote == null && game != null ? game.filename(url) : null;
                if (asset != null && "GET".equals(request.getMethod())) {
                    try {
                        String mime = asset.endsWith(".js") ? "application/javascript" : asset.endsWith(".css") ? "text/css" : "text/html";
                        return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Content-Security-Policy",
                            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'"),
                            game.asset(asset));
                    } catch (IOException unavailable) {
                        // A missing file also prevents the new bundle from reporting a healthy start.
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (guestHost != null && request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "连不上房主。请确认双方连接同一个局域网，再重新搜索。", Toast.LENGTH_LONG).show();
                    loadLocal();
                } else if (request.isForMainFrame() && viewingLocalPage() && localGame.page.equals(request.getUrl().toString())) {
                    rollbackHotUpdate();
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (allowed(Uri.parse(url))) applySafeArea();
                if (viewingLocalPage() && localGame.page.equals(url)) {
                    if (returnToRooms) {
                        returnToRooms = false;
                        view.evaluateJavascript("window.cueOpenLanJoin && window.cueOpenLanJoin()", null);
                    }
                    updater.refresh();
                    view.evaluateJavascript("window.cueReportUpdateHome && window.cueReportUpdateHome();"
                        + "window.cueReportContentReady && window.cueReportContentReady()", null);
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
        LocalGame game = localGame;
        return remoteHost == null ? game != null && game.filename(url) != null : allowedGuest(url, remoteHost);
    }

    private static boolean allowedGuest(Uri url, String host) {
        return "http".equals(url.getScheme()) && host.equals(url.getHost()) && url.getPort() == RoomServer.PORT && url.getUserInfo() == null;
    }

    private boolean viewingLocalPage() {
        return guestHost == null && localGame != null && localGame.page.equals(web.getUrl());
    }

    private void loadLocal() {
        returnToRooms = guestHost != null;
        guestHost = null;
        updateHome = false;
        updateWindowOpen = false;
        LocalGame game = new LocalGame(hotUpdates.active(), hotUpdates.testing());
        localGame = game;
        // All requests outside the current local game or selected LAN host are intercepted.
        web.getSettings().setBlockNetworkLoads(false);
        web.addJavascriptInterface(new Bridge(), BRIDGE);
        web.loadUrl(game.page);
        if (hotUpdates.testing()) web.postDelayed(() -> {
            if (!isDestroyed() && localGame == game) rollbackHotUpdate();
        }, 9000);
    }

    private final class LocalGame {
        final HotBundle pack;
        final String directory;
        final String page;

        LocalGame(HotBundle pack, boolean trial) {
            this.pack = pack;
            directory = (trial ? "/trial/" : "/game/") + (++pageNumber) + "/";
            page = "https://" + LOCAL_HOST + directory + "index.html";
        }

        String filename(Uri url) {
            String path = url.getPath();
            if (!"https".equals(url.getScheme()) || !LOCAL_HOST.equals(url.getHost()) || url.getPort() != -1 || url.getUserInfo() != null
                || url.getEncodedQuery() != null || path == null || !path.startsWith(directory)) return null;
            String file = path.substring(directory.length());
            return HotBundle.isGameAsset(file) ? file : null;
        }

        InputStream asset(String name) throws IOException { return pack == null ? getAssets().open(name) : pack.asset(name); }
    }

    void maybeApplyHotUpdate() {
        if (preparingHotUpdate || !hotUpdates.hasPending() || hotUpdates.unread() != null || !canShowUpdatePrompt() || room != null) return;
        preparingHotUpdate = true;
        LocalGame current = localGame;
        web.evaluateJavascript("Boolean(window.cueLockHomeForUpdate && window.cueLockHomeForUpdate())", locked -> {
            preparingHotUpdate = false;
            if (!"true".equals(locked) || isDestroyed() || current != localGame || !viewingLocalPage()) return;
            if (canShowUpdatePrompt() && room == null && hotUpdates.beginTrial()) loadLocal();
            else unlockHome();
        });
    }

    void maybeShowUpdates() {
        if (!canShowUpdatePrompt()) return;
        HotBundle unread = hotUpdates.unread();
        if (unread != null) {
            web.evaluateJavascript("window.cueShowHotUpdate && window.cueShowHotUpdate(" + JSONObject.quote(unread.version)
                + "," + JSONObject.quote(unread.notes) + ")", null);
        } else if (hotUpdates.hasPending()) {
            maybeApplyHotUpdate();
        } else updater.maybeShowPrompt();
    }

    void showApkPrompt(String version, ValueCallback<String> shown) {
        web.evaluateJavascript("Boolean(window.cueShowApkUpdate && window.cueShowApkUpdate(" + JSONObject.quote(version) + "))", shown);
    }

    private void unlockHome() {
        web.evaluateJavascript("window.cueUnlockHomeForUpdate && window.cueUnlockHomeForUpdate()", null);
    }

    private void rollbackHotUpdate() {
        if (!hotUpdates.testing()) return;
        hotUpdates.abandonTrial();
        loadLocal();
    }

    String gameVersion() {
        HotBundle pack = hotUpdates.active();
        return pack == null ? updater.installedVersion() : pack.version;
    }

    void checkGameUpdates() { hotUpdates.check(true); }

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

    // Request high refresh only for this activity. Never switch resolution
    // or change the system-wide refresh setting.
    private void requestGameRefreshRate() {
        if (web == null) return;
        Display display = web.getDisplay();
        if (display == null) return;
        Display.Mode current = display.getMode();
        Display.Mode best = current;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() != current.getPhysicalWidth()
                || mode.getPhysicalHeight() != current.getPhysicalHeight()) continue;
            float hz = mode.getRefreshRate();
            if (hz > best.getRefreshRate() && (best.getRefreshRate() < 119.5f || hz <= 120.5f)) best = mode;
            else if (best.getRefreshRate() > 120.5f && hz >= 119.5f && hz < best.getRefreshRate()) best = mode;
        }
        Window window = getWindow();
        WindowManager.LayoutParams params = window.getAttributes();
        // On modern Android the system chooses a compatible mode. Older
        // releases require an actual supported rate and display mode.
        float rate = Build.VERSION.SDK_INT >= 34 ? 120f : best.getRefreshRate();
        int modeId = Build.VERSION.SDK_INT >= 30 ? 0 : best.getModeId();
        if (params.preferredRefreshRate != rate || params.preferredDisplayModeId != modeId) {
            params.preferredRefreshRate = rate;
            params.preferredDisplayModeId = modeId;
            window.setAttributes(params);
        }
        if (Build.VERSION.SDK_INT >= 35) web.setRequestedFrameRate(rate);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            requestGameRefreshRate();
            hideSystemBars();
            if (hotUpdates != null && web != null) maybeShowUpdates();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        requestGameRefreshRate();
        hideSystemBars();
        updater.onForeground();
        hotUpdates.check(false);
        maybeShowUpdates();
    }

    @Override protected void onPause() {
        foreground = false;
        super.onPause();
    }

    boolean isUpdateForeground() { return foreground && guestHost == null && !isFinishing() && !isDestroyed(); }

    boolean canShowUpdatePrompt() {
        return isUpdateForeground() && updateHome && hasWindowFocus() && viewingLocalPage() && !updateWindowOpen && !hotUpdates.testing();
    }

    boolean isUpdateWindowOpen() { return updateWindowOpen && updateHome && viewingLocalPage(); }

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
        hotUpdates.close();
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

    void showUpdateState(String available, String notes, String status, boolean busy, boolean ready, boolean auto) {
        if (!viewingLocalPage() || isFinishing() || isDestroyed()) return;
        try {
            HotBundle pack = hotUpdates.active();
            JSONObject state = new JSONObject().put("game", gameVersion()).put("apk", updater.installedVersion())
                .put("available", available).put("apkNotes", notes).put("gameNotes", pack == null ? "" : pack.notes)
                .put("status", status).put("busy", busy).put("ready", ready).put("auto", auto);
            web.evaluateJavascript("window.cueUpdateState && window.cueUpdateState(" + state + ")", null);
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private void startRoom(String mode) {
        if (!viewingLocalPage() || hotUpdates.testing()) return;
        LocalGame game = localGame;
        stopRoom();
        int version = roomVersion;
        String code = Integer.toString(100000 + random.nextInt(900000));
        try {
            RoomServer hosting = new RoomServer(RoomServer.PORT, code, new RoomServer.Listener() {
                @Override public String gameVersion() { return game.pack == null ? updater.installedVersion() : game.pack.version; }
                @Override public InputStream asset(String name) throws IOException { return game.asset(name); }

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
                if (!viewingLocalPage() || isDestroyed()) return;
                updateHome = atHome;
                if (atHome) maybeShowUpdates();
            });
        }

        @JavascriptInterface public void contentReady(String url) {
            runOnUiThread(() -> {
                if (isDestroyed() || !viewingLocalPage() || !localGame.page.equals(url) || !hotUpdates.testing()) return;
                if (!hotUpdates.finishTrial()) {
                    rollbackHotUpdate();
                    return;
                }
                unlockHome();
                updater.refresh();
                maybeShowUpdates();
            });
        }

        @JavascriptInterface public void updateWindow(boolean open, String acknowledgedVersion) {
            runOnUiThread(() -> {
                if (!viewingLocalPage() || isFinishing() || isDestroyed() || hotUpdates.testing()) return;
                updateWindowOpen = open;
                if (open) updater.refresh();
                else {
                    hotUpdates.acknowledge(acknowledgedVersion);
                    maybeShowUpdates();
                }
            });
        }

        @JavascriptInterface public void updateCommand(String command) {
            runOnUiThread(() -> {
                if (isUpdateForeground() && isUpdateWindowOpen()) updater.command(command);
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
