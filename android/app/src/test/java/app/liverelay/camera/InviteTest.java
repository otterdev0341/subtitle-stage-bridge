package app.liverelay.camera;

import java.nio.ByteBuffer;
import org.junit.Test;
import static org.junit.Assert.*;

public class InviteTest {
    private static final String KEY = "0123456789abcdef0123456789abcdef";

    @Test public void acceptsOnlyCameraInvitesAndKeepsKeyOffUrl() {
        Invite invite = Invite.parse("https://cam.example:8443/camera#" + KEY, false);
        assertEquals("wss://cam.example:8443/v1/publish", invite.url);
        assertEquals(KEY, invite.key);
        for (String bad : new String[]{"http://cam.example/camera#", "https://a@b/camera#",
                "https://a/camera?q=1#", "https://a/camera/#", "https://a/camera#a"}) {
            assertThrows(IllegalArgumentException.class, () -> Invite.parse(bad + KEY, true));
        }
        String local = "http://127.0.0.1:5000/camera#" + KEY;
        assertThrows(IllegalArgumentException.class, () -> Invite.parse(local, false));
        assertEquals("ws://127.0.0.1:5000/v1/publish", Invite.parse(local, true).url);
    }

    @Test public void prefixesRelativeTimeAndRespectsBufferSlice() {
        ByteBuffer bytes = ByteBuffer.wrap(new byte[]{9,2,3,4}, 1, 2);
        assertArrayEquals(new byte[]{1,2,3,4,2,3}, Invite.packet(0x01020304, bytes));
        assertThrows(IllegalArgumentException.class, () -> Invite.packet(-1, bytes));
        assertThrows(IllegalArgumentException.class, () -> Invite.packet(0, ByteBuffer.allocate(512 * 1024)));
    }
}
