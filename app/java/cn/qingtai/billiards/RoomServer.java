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
    private volatile Socket stream;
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

    synchronized void publish(String value) { snapshot = utf8(value); notifyAll(); }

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
            String protocol = "", upgrade = "", nonce = "", channel = "", origin = "", host = "", version = "";
            boolean endHeaders = false;
            for (int i = 0; i < 40; i++) {
                String header = line(input);
                if (header.isEmpty()) { endHeaders = true; break; }
                int split = header.indexOf(':');
                if (split < 0) return;
                String name = header.substring(0, split).toLowerCase(Locale.ROOT);
                String value = header.substring(split + 1).trim();
                if (name.equals("upgrade")) upgrade = value;
                if (name.equals("origin")) origin = value;
                if (name.equals("host")) host = value;
                if (name.equals("sec-websocket-version")) version = value;
                if (name.equals("sec-websocket-key")) nonce = value;
                if (name.equals("sec-websocket-protocol")) channel = value;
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
            if (method.equals("GET") && path.equals("/room/live")) {
                String prefix = "cue.3.3." + listener.gameVersion() + ".";
                if (!upgrade.equalsIgnoreCase("websocket") || !version.equals("13") ||
                    !origin.equals("http://" + host) || !nonce.matches("[A-Za-z0-9+/]{22}==") ||
                    !channel.startsWith(prefix) || !authorize(channel.substring(prefix.length()))) {
                    reply(output, "403 Forbidden", "text/plain", EMPTY);
                    return;
                }
                live(connection, input, output, nonce, channel, channel.substring(prefix.length()));
                return;
            }
            if (!protocol.equals("3/3/" + listener.gameVersion())) {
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

    // RFC 6455, no compression. The game sends short unfragmented text commands.
    private static String acceptKey(String nonce) throws IOException {
        byte[] hash;
        try {
            hash = java.security.MessageDigest.getInstance("SHA-1")
                .digest(utf8(nonce + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
        } catch (java.security.NoSuchAlgorithmException e) { throw new IOException(e); }
        // java.util.Base64 requires API 26. The handshake digest is exactly 20 bytes.
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        StringBuilder encoded = new StringBuilder();
        int bits = 0, count = 0;
        for (byte b : hash) {
            bits = (bits << 8) | (b & 255);
            count += 8;
            while (count >= 6) {
                count -= 6;
                encoded.append(alphabet.charAt((bits >>> count) & 63));
            }
        }
        return encoded.append(alphabet.charAt((bits << 2) & 63)).append('=').toString();
    }

    private static void send(OutputStream out, int opcode, byte[] body) throws IOException {
        synchronized (out) {
            out.write(128 | opcode);
            if (body.length >= 126) {
                out.write(126);
                out.write(body.length >>> 8);
            }
            out.write(body.length);
            out.write(body);
            out.flush();
        }
    }

    private synchronized void dropStream() {
        Socket old = stream;
        stream = null;
        notifyAll();
        if (old != null) try { old.close(); } catch (IOException ignored) {}
    }

    private void live(Socket socket, InputStream in, OutputStream out, String nonce, String channel, String token) throws IOException {
        socket.setTcpNoDelay(true);
        socket.setSoTimeout(6500);
        synchronized (this) {
            if (!authorize(token) || listenerSocket.isClosed()) return;
            dropStream();
            stream = socket;
        }
        try {
            out.write(utf8("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + acceptKey(nonce) + "\r\nSec-WebSocket-Protocol: " + channel + "\r\n\r\n"));
            // Coalesce snapshots while blocked on a slow guest. Never block the WebView.
            Thread writer = new Thread(() -> {
                byte[] sent = EMPTY;
                try {
                    while (stream == socket) {
                        synchronized (this) {
                            while (sent == snapshot && stream == socket) wait(1000);
                            if (stream != socket) return;
                            sent = snapshot;
                        }
                        send(out, 1, sent);
                    }
                } catch (IOException | InterruptedException ended) {
                    try { socket.close(); } catch (IOException ignored) {}
                }
            }, "cue-stream");
            writer.start();
            java.io.DataInputStream data = new java.io.DataInputStream(in);
            while (stream == socket) {
                int op = data.readUnsignedByte(), n = data.readUnsignedByte();
                if ((n & 128) == 0 || (op != 129 && op != 136 && op != 137 && op != 138)) return;
                n &= 127;
                if (n == 127 || (op != 129 && n > 125)) return;
                if (n == 126) n = data.readUnsignedShort();
                if (n > 2048) return;
                byte[] mask = new byte[4], body = new byte[n];
                data.readFully(mask);
                data.readFully(body);
                for (int i=0;i<n;i++) body[i] ^= mask[i%4];
                if (stream != socket || !authorize(token)) return;
                if (op == 136) { send(out, 8, body); return; }
                if (op == 137) send(out, 10, body);
                if (op == 129) {
                    String action = new String(body, StandardCharsets.UTF_8);
                    if (action.startsWith("ping:")) send(out, 1, body);
                    else listener.event("action", action);
                }
            }
        } finally {
            synchronized (this) { if (stream == socket) dropStream(); }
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
        dropStream();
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
        dropStream();
        clients.shutdown();
    }
}
