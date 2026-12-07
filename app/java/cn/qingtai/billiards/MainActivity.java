package cn.qingtai.billiards;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.View;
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
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String LOCAL_PAGE = "file:///android_asset/index.html";
    private static final String ASSET_ROOT = "file:///android_asset/";
    private static final String BRIDGE = "CueAndroid";
    private WebView web;
    private InAppUpdater updater;
    private boolean foreground;
    private boolean updateHome;
    private volatile String guestHost;
    private volatile RoomServer room;
    private int roomVersion;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updater = new InAppUpdater(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(16, 26, 22));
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
                    Toast.makeText(MainActivity.this, "连不上房主。请核对 IP，并确认双方连接同一个局域网。", Toast.LENGTH_LONG).show();
                    loadLocal();
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (LOCAL_PAGE.equals(url)) {
                    updater.refreshBadge();
                    view.evaluateJavascript("window.cueReportUpdateHome && window.cueReportUpdateHome()", null);
                }
            }
        });
        FrameLayout viewport = new FrameLayout(this);
        viewport.setBackgroundColor(Color.rgb(16, 26, 22));
        viewport.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 28) viewport.setOnApplyWindowInsetsListener((view, insets) -> {
            DisplayCutout cutout = insets.getDisplayCutout();
            if (cutout == null) view.setPadding(0, 0, 0, 0);
            else view.setPadding(cutout.getSafeInsetLeft(), cutout.getSafeInsetTop(), cutout.getSafeInsetRight(), cutout.getSafeInsetBottom());
            return insets;
        });
        setContentView(viewport);
        hideSystemBars();
        loadLocal();
    }

    private boolean allowed(Uri url) {
        String remoteHost = guestHost;
        if (remoteHost == null) return url.toString().startsWith(ASSET_ROOT);
        return "http".equals(url.getScheme()) && remoteHost.equals(url.getHost()) && url.getPort() == RoomServer.PORT;
    }

    private void loadLocal() {
        guestHost = null;
        updateHome = false;
        web.getSettings().setBlockNetworkLoads(true);
        web.addJavascriptInterface(new Bridge(), BRIDGE);
        web.loadUrl(LOCAL_PAGE);
    }

    private void hideSystemBars() {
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
        updater.close();
        web.destroy();
        super.onDestroy();
    }

    private void stopRoom() {
        roomVersion++;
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

    private void startRoom() {
        stopRoom();
        int version = roomVersion;
        try {
            room = new RoomServer(RoomServer.PORT, new RoomServer.Listener() {
                @Override public InputStream asset(String name) throws IOException { return getAssets().open(name); }

                @Override public void event(String type, String value) {
                    runOnUiThread(() -> {
                        if (version == roomVersion) MainActivity.this.event(type, JSONObject.quote(value));
                    });
                }
            });
            event("hosting", new JSONArray(localAddresses()).toString());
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
                    if (address instanceof Inet4Address && isLocalAddress(address.getHostAddress())) result.add(address.getHostAddress());
                }
            }
        } catch (IOException | SecurityException unavailable) { }
        return new ArrayList<>(result);
    }

    private static boolean preferred(String name) {
        return name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("eth");
    }

    private static boolean isLocalAddress(String value) {
        if (value == null || !value.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) return false;
        String[] parts = value.split("\\.");
        for (String part : parts) if (Integer.parseInt(part) > 255) return false;
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        return a == 10 || a == 192 && b == 168 || a == 172 && b >= 16 && b <= 31
            || a == 169 && b == 254 || a == 100 && b >= 64 && b <= 127;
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

        @JavascriptInterface public void startRoom() { runOnUiThread(MainActivity.this::startRoom); }
        @JavascriptInterface public void stopRoom() { runOnUiThread(MainActivity.this::stopRoom); }

        @JavascriptInterface public void publish(String value) {
            RoomServer current = room;
            if (current != null && value != null && value.length() <= 16000) current.publish(value);
        }

        @JavascriptInterface public boolean joinRoom(String address) {
            if (!isLocalAddress(address)) return false;
            runOnUiThread(() -> {
                stopRoom();
                updateHome = false;
                guestHost = address;
                web.removeJavascriptInterface(BRIDGE);
                web.getSettings().setBlockNetworkLoads(false);
                web.loadUrl("http://" + address + ":" + RoomServer.PORT + "/play");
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
