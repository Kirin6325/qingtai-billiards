package cn.qingtai.billiards;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

final class RoomServer implements Closeable {
    static final int PORT = 8765;
    private static final long GUEST_TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(35);
    private static final byte[] EMPTY = new byte[0];

    interface Listener {
        String gameVersion();
        InputStream asset(String name) throws IOException;
        void event(String type, String value);
    }

    private final ServerSocket listenerSocket;
    private final Listener listener;
    private final String code;
    private final Thread acceptThread;
    private final ThreadPoolExecutor clients = new ThreadPoolExecutor(3, 3, 0, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(12));
    private volatile byte[] snapshot = EMPTY;
    private String guest;
    private long lastSeen;

    RoomServer(int port, String code, Listener listener) throws IOException {
        this.listener = listener;
        this.code = code;
        listenerSocket = new ServerSocket();
        try {
            listenerSocket.setReuseAddress(true);
            listenerSocket.bind(new InetSocketAddress("0.0.0.0", port));
            listenerSocket.setSoTimeout(1000);
        } catch (IOException error) {
            listenerSocket.close();
            throw error;
        }
        acceptThread = new Thread(this::acceptClients, "qingtai-lan");
        acceptThread.start();
    }

    void publish(String value) { snapshot = utf8(value); }

    private void acceptClients() {
        while (!listenerSocket.isClosed()) {
            expireGuest();
            try {
                Socket socket = listenerSocket.accept();
                try {
                    clients.execute(() -> serve(socket));
                } catch (RejectedExecutionException busy) {
                    socket.close();
                }
            } catch (java.net.SocketTimeoutException retry) {
                // Periodically release idle guest seats.
            } catch (IOException stopped) {
                if (!listenerSocket.isClosed()) listener.event("error", "局域网监听失败，请重新开房。");
                close();
            }
        }
    }

    private void serve(Socket socket) {
        try (Socket connection = socket) {
            connection.setSoTimeout(2500);
            InputStream input = new BufferedInputStream(connection.getInputStream());
            OutputStream output = connection.getOutputStream();
            String[] request = line(input).split(" ");
            if (request.length != 3) return;

            int length = 0;
            String key = "";
            String joinCode = "";
            String protocol = "";
            boolean endHeaders = false;
            for (int i = 0; i < 40; i++) {
                String header = line(input);
                if (header.isEmpty()) { endHeaders = true; break; }
                int split = header.indexOf(':');
                if (split < 0) return;
                String name = header.substring(0, split).toLowerCase(Locale.ROOT);
                String value = header.substring(split + 1).trim();
                if (name.equals("x-cue-protocol")) protocol = value;
                if (name.equals("x-room-key")) key = value;
                if (name.equals("x-room-code")) joinCode = value;
                if (name.equals("content-length")) length = Integer.parseInt(value);
            }
            if (!endHeaders || length < 0 || length > 2048) return;

            String method = request[0];
            String path = request[1].split("\\?", 2)[0];
            if (method.equals("GET") && !path.startsWith("/room/")) {
                serveAsset(output, path);
                return;
            }
            if (!protocol.equals("2/2/" + listener.gameVersion())) {
                reply(output, "426 Upgrade Required", "text/plain", EMPTY);
                return;
            }
            if (path.equals("/room/join") && method.equals("POST")) {
                replyToJoin(output, key, joinCode);
                return;
            }
            if (!authorize(key)) {
                reply(output, "403 Forbidden", "text/plain", EMPTY);
                return;
            }
            if (path.equals("/room/frame") && method.equals("GET")) {
                byte[] current = snapshot;
                reply(output, current.length == 0 ? "204 No Content" : "200 OK", "application/json", current);
            } else if (path.equals("/room/action") && method.equals("POST")) {
                byte[] body = new byte[length];
                for (int offset = 0; offset < length;) {
                    int received = input.read(body, offset, length - offset);
                    if (received < 0) throw new EOFException();
                    offset += received;
                }
                listener.event("action", new String(body, StandardCharsets.UTF_8));
                reply(output, "204 No Content", "text/plain", EMPTY);
            } else if (path.equals("/room/leave") && method.equals("POST")) {
                leave(key);
                reply(output, "204 No Content", "text/plain", EMPTY);
            } else {
                reply(output, "404 Not Found", "text/plain", EMPTY);
            }
        } catch (IOException | NumberFormatException closedConnection) {
            // A client can be suspended, leave Wi-Fi, or cancel an in-flight request.
        }
    }

    private void serveAsset(OutputStream output, String path) throws IOException {
        String filename;
        String mime;
        switch (path) {
            case "/":
                output.write(utf8("HTTP/1.1 302 Found\r\nLocation: /play\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
                return;
            case "/play": filename = "index.html"; mime = "text/html; charset=utf-8"; break;
            case "/style.css": filename = "style.css"; mime = "text/css; charset=utf-8"; break;
            case "/physics.js": case "/rules.js": case "/view.js": case "/game.js":
                filename = path.substring(1); mime = "application/javascript; charset=utf-8"; break;
            default: reply(output, "404 Not Found", "text/plain", EMPTY); return;
        }
        try (InputStream asset = listener.asset(filename); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[4096];
            int count;
            while ((count = asset.read(bytes)) != -1) buffer.write(bytes, 0, count);
            reply(output, "200 OK", mime, buffer.toByteArray());
        }
    }

    private synchronized void replyToJoin(OutputStream output, String key, String joinCode) throws IOException {
        expireGuest();
        if (!code.equals(joinCode) && (guest == null || !guest.equals(key))) {
            reply(output, "403 Forbidden", "text/plain", EMPTY);
            return;
        }
        if (guest != null && !guest.equals(key)) {
            reply(output, "409 Conflict", "text/plain", EMPTY);
            return;
        }
        lastSeen = System.nanoTime();
        if (guest == null) {
            guest = UUID.randomUUID().toString();
            listener.event("connected", "");
        }
        reply(output, "200 OK", "text/plain", utf8(guest));
    }

    synchronized boolean hasFreeSeat() {
        expireGuest();
        return guest == null;
    }

    private synchronized boolean authorize(String key) {
        expireGuest();
        if (guest == null || !guest.equals(key)) return false;
        lastSeen = System.nanoTime();
        return true;
    }

    private synchronized void leave(String key) {
        if (guest != null && guest.equals(key)) clearGuest();
    }

    private synchronized void expireGuest() {
        if (guest != null && System.nanoTime() - lastSeen >= GUEST_TIMEOUT_NANOS) clearGuest();
    }

    private void clearGuest() {
        guest = null;
        listener.event("disconnected", "");
    }

    private static String line(InputStream input) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        while (buffer.size() < 2048) {
            int next = input.read();
            if (next < 0) throw new EOFException();
            if (next == '\n') return new String(buffer.toByteArray(), StandardCharsets.US_ASCII);
            if (next != '\r') buffer.write(next);
        }
        throw new IOException("Request line too long");
    }

    private static void reply(OutputStream output, String status, String mime, byte[] body) throws IOException {
        output.write(utf8("HTTP/1.1 " + status + "\r\nContent-Type: " + mime + "\r\nContent-Length: " + body.length
            + "\r\nCache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\r\n"));
        output.write(body);
    }

    private static byte[] utf8(String value) { return value.getBytes(StandardCharsets.UTF_8); }

    @Override public void close() {
        try { listenerSocket.close(); } catch (IOException ignored) { }
        clients.shutdown();
    }
}
