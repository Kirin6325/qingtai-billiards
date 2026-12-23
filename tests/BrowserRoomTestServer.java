package cn.qingtai.billiards;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;

public final class BrowserRoomTestServer {
    public static void main(String[] args) throws Exception {
        Path assets = Paths.get(args[0]);
        try (RoomServer room = new RoomServer(RoomServer.PORT, "432198", new RoomServer.Listener() {
            public String gameVersion() { return "0.11.0"; }
            public InputStream asset(String name) throws IOException { return Files.newInputStream(assets.resolve(name)); }
            public void event(String type, String value) { System.out.println(type + "\t" + value); }
        }); BufferedReader snapshots = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            System.out.println("ready");
            for (String frame; (frame = snapshots.readLine()) != null;) room.publish(frame);
        }
    }
}
