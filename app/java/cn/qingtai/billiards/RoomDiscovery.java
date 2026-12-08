package cn.qingtai.billiards;

import java.io.Closeable;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

final class RoomDiscovery implements Closeable {
    static final int PORT = 8766;
    private static final String PROBE = "QINGTAI-LAN/1 FIND ";
    private static final String OFFER = "QINGTAI-LAN/1 ROOM ";
    private static final Pattern NONCE = Pattern.compile("[a-f0-9]{32}");
    private static final Pattern CODE = Pattern.compile("[1-9][0-9]{5}");

    static final class Advertisement {
        final String address;
        final String code;
        final String mode;
        final boolean available;

        Advertisement(String address, String code, String mode, boolean available) {
            this.address = address;
            this.code = code;
            this.mode = mode;
            this.available = available;
        }
    }

    private final DatagramSocket socket;

    RoomDiscovery(String code, String mode, BooleanSupplier available) throws IOException {
        socket = new DatagramSocket(PORT, InetAddress.getByName("0.0.0.0"));
        Thread thread = new Thread(() -> respond(code, mode, available), "qingtai-discovery");
        thread.start();
    }

    private void respond(String code, String mode, BooleanSupplier available) {
        DatagramPacket packet = new DatagramPacket(new byte[128], 128);
        try {
            while (!socket.isClosed()) {
                packet.setLength(packet.getData().length);
                socket.receive(packet);
                if (!(packet.getAddress() instanceof Inet4Address) || !isLocalAddress(packet.getAddress().getHostAddress())) continue;
                String query = read(packet);
                if (!query.startsWith(PROBE)) continue;
                String nonce = query.substring(PROBE.length());
                if (!NONCE.matcher(nonce).matches()) continue;
                try {
                    send(socket, OFFER + nonce + " " + code + " " + mode + (available.getAsBoolean() ? " 1" : " 0"),
                        (InetSocketAddress) packet.getSocketAddress());
                } catch (IOException unavailable) {
                    // The network can change between receipt of the probe and the reply.
                }
            }
        } catch (IOException stopped) {
            close();
        }
    }

    static List<Advertisement> scan() throws IOException {
        String nonce = UUID.randomUUID().toString().replace("-", "");
        String prefix = OFFER + nonce + " ";
        Map<String, Advertisement> found = new LinkedHashMap<>();
        try (DatagramSocket search = new DatagramSocket(0, InetAddress.getByName("0.0.0.0"))) {
            search.setBroadcast(true);
            search.setSoTimeout(350);
            Set<InetAddress> destinations = broadcasts();
            DatagramPacket reply = new DatagramPacket(new byte[128], 128);
            for (int round = 0; round < 2 && !Thread.currentThread().isInterrupted(); round++) {
                boolean sent = false;
                for (InetAddress destination : destinations) {
                    try {
                        send(search, PROBE + nonce, new InetSocketAddress(destination, PORT));
                        sent = true;
                    } catch (IOException unavailable) {
                        // A different interface may still be able to send the probe.
                    }
                }
                if (!sent) throw new IOException("No LAN broadcast route");
                long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(350);
                while (System.nanoTime() < end && found.size() < 32) {
                    try {
                        reply.setLength(reply.getData().length);
                        search.receive(reply);
                    } catch (SocketTimeoutException complete) {
                        break;
                    }
                    String address = reply.getAddress().getHostAddress();
                    if (reply.getPort() != PORT || !isLocalAddress(address)) continue;
                    String response = read(reply);
                    if (!response.startsWith(prefix)) continue;
                    String[] fields = response.substring(prefix.length()).split(" ", -1);
                    if (fields.length != 3 || !validCode(fields[0]) || !validMode(fields[1])
                        || !(fields[2].equals("0") || fields[2].equals("1"))) continue;
                    found.put(fields[0] + "/" + address, new Advertisement(address, fields[0], fields[1], fields[2].equals("1")));
                }
            }
        }
        return new ArrayList<>(found.values());
    }

    private static Set<InetAddress> broadcasts() throws IOException {
        Set<InetAddress> destinations = new LinkedHashSet<>();
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        for (NetworkInterface network : interfaces == null ? Collections.<NetworkInterface>emptyList() : Collections.list(interfaces)) {
            if (!network.isUp() || network.isLoopback()) continue;
            for (InterfaceAddress address : network.getInterfaceAddresses()) {
                if (address.getBroadcast() != null && isLocalAddress(address.getAddress().getHostAddress())) {
                    destinations.add(address.getBroadcast());
                }
            }
        }
        destinations.add(InetAddress.getByName("255.255.255.255"));
        return destinations;
    }

    private static String read(DatagramPacket packet) {
        return new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.US_ASCII);
    }

    private static void send(DatagramSocket socket, String text, InetSocketAddress destination) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.US_ASCII);
        socket.send(new DatagramPacket(bytes, bytes.length, destination));
    }

    static boolean validCode(String code) { return code != null && CODE.matcher(code).matches(); }

    static boolean validMode(String mode) { return "pool".equals(mode) || "snooker".equals(mode); }

    static boolean isLocalAddress(String value) {
        if (value == null || !value.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) return false;
        String[] parts = value.split("\\.");
        for (String part : parts) if (Integer.parseInt(part) > 255) return false;
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        return a == 10 || a == 192 && b == 168 || a == 172 && b >= 16 && b <= 31
            || a == 169 && b == 254 || a == 100 && b >= 64 && b <= 127;
    }

    @Override public void close() { socket.close(); }
}
