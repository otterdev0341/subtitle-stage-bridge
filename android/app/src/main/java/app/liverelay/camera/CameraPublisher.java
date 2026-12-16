package app.liverelay.camera;

import android.content.Context;
import android.net.*;
import android.os.Handler;
import android.os.Looper;
import java.util.concurrent.TimeUnit;
import okhttp3.*;
import okio.ByteString;
import org.json.JSONObject;

final class CameraPublisher extends WebSocketListener implements AutoCloseable {
    interface Listener {
        void ready(int delay);
        void report(JSONObject data);
        void ended(String reason);
        void retryPin(String reason);
    }
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(8, TimeUnit.SECONDS).pingInterval(5, TimeUnit.SECONDS).build();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ConnectivityManager connectivity;
    private final Listener listener;
    private final Invite invite;
    private volatile String credentials;
    private volatile WebSocket socket;
    private volatile boolean closed;
    private boolean ready;
    private final ConnectivityManager.NetworkCallback changes = new ConnectivityManager.NetworkCallback() {
        @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) { changed(); }
        @Override public void onLost(Network network) { changed(); }
        private void changed() {
            if (ready && !closed) socket.send("{\"type\":\"network\",\"network\":\"" + networkKind() + "\"}");
        }
    };
    CameraPublisher(Context context, Invite invite, Listener listener) {
        this.invite = invite;
        this.listener = listener;
        connectivity = context.getSystemService(ConnectivityManager.class);
    }
    void start(String pin, String nickname) {
        if (!pin.matches("[0-9]{6}")) throw new IllegalArgumentException("PIN required");
        credentials = "{\"key\":" + JSONObject.quote(invite.key) + ",\"pin\":" + JSONObject.quote(pin)
                + ",\"nickname\":" + JSONObject.quote(nickname);
        socket = CLIENT.newWebSocket(new Request.Builder().url(invite.url).build(), this);
        main.postDelayed(() -> { if (!closed && !ready) listener.ended("เชื่อมต่อหมดเวลา"); }, 12000);
    }
    private String networkKind() {
        NetworkCapabilities c = connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        if (c == null) return "offline";
        if (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
        if (c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "cellular";
        if (c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
        return "other";
    }
    @Override public void onOpen(WebSocket ws, Response response) {
        if (closed) { ws.cancel(); return; }
        String hello = credentials;
        credentials = null;
        if (hello == null) { ws.cancel(); return; }
        ws.send(hello + ",\"monitor\":true,\"network\":\"" + networkKind() + "\"}");
    }
    @Override public void onMessage(WebSocket ws, String text) {
        if (text.length() > 2048) { ws.cancel(); return; }
        main.post(() -> {
            if (closed) return;
            try {
                JSONObject msg = new JSONObject(text);
                if ("ready".equals(msg.optString("type")) && !ready && "vp8".equals(msg.optString("codec"))) {
                    ready = true;
                    connectivity.registerDefaultNetworkCallback(changes, main);
                    listener.ready(msg.getInt("delay"));
                } else if ("network".equals(msg.optString("type")) && ready) listener.report(msg);
            } catch (Exception e) { listener.ended("อ่านข้อมูลเซิร์ฟเวอร์ไม่ได้"); }
        });
    }
    boolean send(byte[] packet) {
        WebSocket active = socket;
        return !closed && active != null && active.queueSize() < 512 * 1024 && active.send(ByteString.of(packet));
    }
    @Override public void onClosing(WebSocket ws, int code, String reason) {
        ws.close(1000, null);
        main.post(() -> {
            if (closed) return;
            if (code == 4401 || code == 4409) {
                listener.retryPin(code == 4401 ? "PIN ไม่ถูกต้อง กรุณากรอกใหม่" : "อีกกล้องกำลังตรวจ PIN กรุณาลองอีกครั้ง");
            } else listener.ended(code == 4429 ? "กรอก PIN ผิดหลายครั้ง กรุณารอ 5 นาที"
                    : code == 1008 ? "QR หมดอายุหรือถูกใช้แล้ว" : "ทีมควบคุมปิดการเชื่อมต่อ");
        });
    }
    @Override public void onFailure(WebSocket ws, Throwable error, Response response) {
        main.post(() -> { if (!closed) listener.ended("การเชื่อมต่อขาดหาย ตรวจอินเทอร์เน็ตแล้วสแกนใหม่"); });
    }
    @Override public void close() {
        closed = true;
        credentials = null;
        main.removeCallbacksAndMessages(null);
        if (ready) {
            try { connectivity.unregisterNetworkCallback(changes); } catch (IllegalArgumentException ignored) {}
        }
        if (socket != null) socket.cancel();
    }
}
