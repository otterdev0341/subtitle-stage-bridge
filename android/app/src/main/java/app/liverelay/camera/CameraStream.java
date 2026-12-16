package app.liverelay.camera;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.*;
import android.media.*;
import android.os.*;
import android.util.Range;
import android.util.Size;
import android.view.Surface;
import java.nio.ByteBuffer;
import java.util.*;

/** All camera and encoder callbacks are serialized on one handler. No audio or file sink. */
final class CameraStream implements AutoCloseable {
    interface Listener {
        boolean frame(byte[] data);
        void failure(String message);
    }
    private final HandlerThread thread = new HandlerThread("relay-vp8");
    private final Handler handler;
    private final Listener listener;
    private CameraDevice device;
    private CameraCaptureSession capture;
    private Surface preview, input;
    private MediaCodec codec;
    private volatile boolean closed;
    private long firstUs = -1, lastMs = -1;
    private boolean needKey = true;

    CameraStream(Listener listener) {
        this.listener = listener;
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    @SuppressLint("MissingPermission")
    void start(Context context, SurfaceTexture texture, boolean publish) {
        handler.post(() -> {
            if (closed) return;
            try {
                CameraManager manager = context.getSystemService(CameraManager.class);
                String id = null;
                for (String name : manager.getCameraIdList()) {
                    Integer facing = manager.getCameraCharacteristics(name).get(CameraCharacteristics.LENS_FACING);
                    if (id == null) id = name;
                    if (Objects.equals(facing, CameraCharacteristics.LENS_FACING_BACK)) { id = name; break; }
                }
                if (id == null) throw new IllegalStateException("Missing camera");
                CameraCharacteristics info = manager.getCameraCharacteristics(id);
                Size[] sizes = Objects.requireNonNull(info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP))
                        .getOutputSizes(SurfaceTexture.class);
                Size size = Arrays.stream(sizes).filter(s -> s.getWidth() <= 1280 && s.getHeight() <= 720)
                        .max(Comparator.comparingInt(s -> s.getWidth() * s.getHeight())).orElseThrow(IllegalStateException::new);
                texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
                preview = new Surface(texture);
                if (publish) encode(size);
                manager.openCamera(id, new CameraDevice.StateCallback() {
                    @Override public void onOpened(CameraDevice camera) {
                        if (closed) { camera.close(); return; }
                        device = camera;
                        configure(info);
                    }
                    @Override public void onDisconnected(CameraDevice c) { c.close(); fail("กล้องหลุดการเชื่อมต่อ"); }
                    @Override public void onError(CameraDevice c, int error) { c.close(); fail("กล้องไม่พร้อมใช้งาน"); }
                }, handler);
            } catch (Exception e) { fail("เปิดกล้องหรือเริ่มตัวเข้ารหัส VP8 ไม่สำเร็จ"); }
        });
    }

    private void configure(CameraCharacteristics info) {
        List<Surface> surfaces = input == null ? Collections.singletonList(preview) : Arrays.asList(preview, input);
        try {
            device.createCaptureSession(surfaces, new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession session) {
                    if (closed) { session.close(); return; }
                    capture = session;
                    try {
                        CaptureRequest.Builder b = device.createCaptureRequest(
                                input == null ? CameraDevice.TEMPLATE_PREVIEW : CameraDevice.TEMPLATE_RECORD);
                        for (Surface s : surfaces) b.addTarget(s);
                        Range<Integer>[] rates = info.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
                        if (rates != null) Arrays.stream(rates).filter(r -> r.getUpper() <= 30)
                                .min(Comparator.comparingInt(r -> Math.abs(24-r.getUpper())*100 - r.getLower()))
                                .ifPresent(r -> b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, r));
                        session.setRepeatingRequest(b.build(), null, handler);
                    } catch (Exception e) { fail("เริ่มส่งเฟรมจากกล้องไม่ได้"); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession s) { fail("กล้องไม่รองรับขนาดภาพนี้"); }
            }, handler);
        } catch (Exception e) { fail("เชื่อมต่อกล้องไม่ได้"); }
    }

    private void encode(Size size) throws Exception {
        String mime = MediaFormat.MIMETYPE_VIDEO_VP8;
        MediaFormat format = MediaFormat.createVideoFormat(mime, size.getWidth(), size.getHeight());
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        format.setInteger(MediaFormat.KEY_BIT_RATE, 1800000);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 24);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        codec = MediaCodec.createEncoderByType(mime);
        codec.setCallback(new MediaCodec.Callback() {
            public void onInputBufferAvailable(MediaCodec c, int index) {}
            public void onOutputFormatChanged(MediaCodec c, MediaFormat f) {}
            public void onError(MediaCodec c, MediaCodec.CodecException error) { fail("ตัวเข้ารหัสหยุดทำงาน"); }
            public void onOutputBufferAvailable(MediaCodec c, int index, MediaCodec.BufferInfo info) {
                if (closed) return;
                try {
                    if (info.size <= 0 || (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) return;
                    boolean key = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                    if (needKey && !key) return;
                    if (firstUs < 0) firstUs = info.presentationTimeUs;
                    long ms = Math.max(lastMs + 1, (info.presentationTimeUs - firstUs) / 1000);
                    ByteBuffer bytes = Objects.requireNonNull(c.getOutputBuffer(index));
                    bytes.position(info.offset).limit(info.offset + info.size);
                    needKey = info.size + 4 > 512 * 1024 || !listener.frame(Invite.packet(ms, bytes));
                    lastMs = ms;
                    if (needKey) {
                        Bundle params = new Bundle();
                        params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0);
                        c.setParameters(params);
                    }
                } catch (RuntimeException e) { fail("ส่งเฟรมไม่ได้"); }
                finally { c.releaseOutputBuffer(index, false); }
            }
        }, handler);
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        input = codec.createInputSurface();
        codec.start();
    }

    private void fail(String message) {
        if (!closed) listener.failure(message);
    }

    @Override public void close() {
        if (closed) return;
        closed = true;
        handler.post(() -> {
            if (capture != null) capture.close();
            if (device != null) device.close();
            if (codec != null) codec.release();
            if (input != null) input.release();
            if (preview != null) preview.release();
            thread.quitSafely();
        });
    }
}
