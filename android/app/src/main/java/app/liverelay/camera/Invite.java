package app.liverelay.camera;

import java.net.URI;
import java.nio.ByteBuffer;

final class Invite {
    final String url, key, host;
    private Invite(String url, String key, String host) {
        this.url = url;
        this.key = key;
        this.host = host;
    }

    static Invite parse(String link, boolean debug) {
        URI uri = URI.create(link.trim());
        String host = uri.getHost();
        boolean secure = "https".equals(uri.getScheme());
        boolean local = "127.0.0.1".equals(host) || "localhost".equals(host) || "10.0.2.2".equals(host);
        if (host == null || uri.getPort() == 0 || uri.getPort() > 65535 || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                || !"/camera".equals(uri.getRawPath()) || uri.getRawFragment() == null
                || !uri.getRawFragment().matches("[a-zA-Z0-9_-]{32}")
                || (!secure && !(debug && local && "http".equals(uri.getScheme())))) {
            throw new IllegalArgumentException("Invalid camera invitation");
        }
        return new Invite((secure ? "wss://" : "ws://") + uri.getRawAuthority() + "/v1/publish",
                uri.getRawFragment(), uri.getRawAuthority());
    }

    static byte[] packet(long ptsMs, ByteBuffer frame) {
        if (ptsMs < 0 || ptsMs > 0xffffffffL || frame.remaining() + 4 > 512 * 1024)
            throw new IllegalArgumentException("Invalid frame");
        return ByteBuffer.allocate(4 + frame.remaining()).putInt((int) ptsMs).put(frame).array();
    }
}
