package app.liverelay.camera;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.Locale;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextureView video;
    private ImageView mascot;
    private LinearLayout controls;
    private TextView status, metrics;
    private EditText link, pin, nickname;
    private LinearLayout identity;
    private Button send, stop;
    private CameraStream capture;
    private CameraPublisher publisher;
    private Invite pending;
    private boolean scanning;
    private int generation;
    private static final int MINT = 0xffaff1ca, INK = 0xff0d3025;

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private LinearLayout.LayoutParams row() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1,-2);
        p.setMargins(0,dp(4),0,dp(4));
        return p;
    }
    private TextView label(String value, int size, int color) {
        TextView t = new TextView(this);
        t.setText(value); t.setTextSize(size); t.setTextColor(color);
        return t;
    }
    private Button button(String text, int color, View.OnClickListener click) {
        Button b = new Button(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color); bg.setCornerRadius(dp(16));
        b.setBackground(bg); b.setTextColor(INK); b.setAllCaps(false);
        b.setText(text); b.setOnClickListener(click); b.setMinHeight(dp(46));
        return b;
    }
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xff091b15);
        video = new TextureView(this);
        video.setAlpha(0);
        root.addView(video, new FrameLayout.LayoutParams(-1,-1));
        root.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob) -> {
            float ratio = (float)(r-l) / Math.max(1,b-t) / (16f/9);
            video.setScaleX(Math.min(1, 1/ratio));
            video.setScaleY(Math.min(1, ratio));
        });
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_VERTICAL);
        panel.setPadding(dp(20),dp(14),dp(20),dp(14));
        panel.setBackgroundColor(0xeb102e25);
        TextView name = label("Live Relay   /   Camera", 20, MINT);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        panel.addView(name,row());
        status = label("สแกน QR จาก Live Stream\nหรือวางลิงก์จากทีมควบคุม",15,Color.WHITE);
        panel.addView(status,row());
        controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.addView(button("สแกน QR",MINT,v -> requestCamera(null)),row());
        link = new EditText(this);
        link.setHint("วางลิงก์กล้อง");
        link.setHintTextColor(0xffb1c6bb);
        link.setSingleLine(true); link.setTextSize(14);
        link.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        link.setSaveEnabled(false);
        link.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        controls.addView(link,row());
        controls.addView(button("ตรวจลิงก์",0xffe3ede8,v -> acceptLink(link.getText().toString())),row());
        panel.addView(controls,row());
        identity = new LinearLayout(this);
        identity.setOrientation(LinearLayout.VERTICAL);
        nickname = field("ชื่อเล่นกล้อง (ไม่บังคับ)", 32, InputType.TYPE_CLASS_TEXT);
        nickname.setTag("nickname");
        pin = field("PIN ห้อง 6 หลัก", 6, InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        pin.setTag("pin");
        identity.setVisibility(View.GONE);
        panel.addView(identity,row());
        send = button("เริ่มส่งภาพ",MINT,v -> {
            if (!pin.getText().toString().matches("[0-9]{6}")) {
                pin.setError("กรุณากรอก PIN ห้องให้ครบ 6 หลัก");
                pin.requestFocus();
                return;
            }
            requestCamera(pending);
        });
        send.setVisibility(View.GONE); panel.addView(send,row());
        metrics = label("ส่งเฉพาะภาพ • ไม่เปิดไมค์",13,0xffd7efe1);
        panel.addView(metrics,row());
        stop = button("หยุดส่งภาพ",0xffffced9,v -> finishSession("หยุดแล้ว • ใช้ QR ใหม่เพื่อเชื่อมต่อ"));
        stop.setVisibility(View.GONE); panel.addView(stop,row());
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(panel);
        root.addView(scroll,new FrameLayout.LayoutParams(dp(292),-1,Gravity.END));
        mascot = new ImageView(this);
        mascot.setImageResource(R.drawable.otter);
        FrameLayout.LayoutParams icon = new FrameLayout.LayoutParams(dp(104),dp(104),Gravity.CENTER);
        icon.rightMargin=dp(145);
        mascot.setTranslationX(-dp(145));
        root.addView(mascot,icon);
        video.setSurfaceTextureListener(new TextureView.SurfaceTextureListener(){
            public void onSurfaceTextureAvailable(SurfaceTexture s,int w,int h) {}
            public void onSurfaceTextureSizeChanged(SurfaceTexture s,int w,int h) {}
            public void onSurfaceTextureUpdated(SurfaceTexture s) {
                if (capture != null) { video.setAlpha(1); mascot.setVisibility(View.GONE); }
            }
            public boolean onSurfaceTextureDestroyed(SurfaceTexture s) {
                if (capture != null) finishSession("ปิดกล้องแล้ว");
                mascot.setVisibility(View.VISIBLE);
                return true;
            }
        });
        root.setOnApplyWindowInsetsListener((v,i) -> {
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(),
                    i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
    }

    private EditText field(String title, int limit, int type) {
        TextView label = label(title,14,Color.WHITE);
        EditText field = new EditText(this);
        field.setId(View.generateViewId());
        label.setLabelFor(field.getId());
        field.setSingleLine(true);
        field.setInputType(type);
        field.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(limit)});
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setSaveEnabled(false);
        identity.addView(label);
        identity.addView(field,row());
        return field;
    }
    private void requestCamera(Invite invite) {
        pending = invite;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA},1);
        } else begin();
    }
    @Override public void onRequestPermissionsResult(int code,String[] perms,int[] grants) {
        super.onRequestPermissionsResult(code,perms,grants);
        if (code != 1) return;
        if (grants.length == 0 || grants[0] != PackageManager.PERMISSION_GRANTED) {
            finishSession("ต้องอนุญาตกล้องเพื่อส่งภาพ");
        } else begin();
    }
    private void acceptLink(String raw) {
        try {
            Invite invite = Invite.parse(raw,BuildConfig.DEBUG);
            finishSession("ส่งภาพให้ " + invite.host + " เท่านั้น\nตรวจชื่อเซิร์ฟเวอร์ก่อนเริ่ม");
            pending = invite;
            identity.setVisibility(View.VISIBLE);
            controls.setVisibility(View.GONE); send.setVisibility(View.VISIBLE);
            stop.setText("ยกเลิก"); stop.setVisibility(View.VISIBLE);
        } catch (IllegalArgumentException e) { status.setText("ลิงก์ไม่ถูกต้อง โปรดใช้ QR จาก Live Stream"); }
    }
    private void begin() {
        if (!video.isAvailable()) { finishSession("กล้องยังไม่พร้อม ลองใหม่อีกครั้ง"); return; }
        controls.setVisibility(View.GONE); send.setVisibility(View.GONE); stop.setVisibility(View.VISIBLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        int epoch = ++generation;
        if (pending == null) {
            scanning = true;
            status.setText("วาง QR ตรงกลางภาพ");
            stop.setText("ยกเลิก");
            openCamera(false,epoch);
            main.postDelayed(this::scan,600);
            return;
        }
        identity.setVisibility(View.GONE);
        stop.setText("หยุดส่งภาพ");
        status.setText("กำลังเชื่อมต่อ " + pending.host);
        publisher = new CameraPublisher(this,pending,new CameraPublisher.Listener() {
            public void ready(int delay) {
                if (generation != epoch) return;
                status.setText("เชื่อมต่อแล้ว • บัฟเฟอร์ " + delay + " วิ");
                openCamera(true,epoch);
            }
            public void report(JSONObject m) {
                if (generation != epoch) return;
                String kind = switch(m.optString("network")) {
                    case "wifi" -> "Wi-Fi";
                    case "cellular" -> "เครือข่ายมือถือ";
                    case "ethernet" -> "LAN";
                    default -> "เครือข่าย";
                };
                int fps = m.optInt("fps");
                status.setText(m.isNull("ageMs") ? "กำลังเปิดกล้อง" : m.optInt("ageMs") >= 2000
                        ? "ภาพขาดช่วง • ตรวจสัญญาณ" : "กำลังส่งภาพให้ทีมควบคุม");
                metrics.setText(String.format(Locale.US,"%s  •  %.2f Mbps  •  %d fps\nRTT %s ms  •  Jitter %d ms",
                    kind,m.optInt("kbps")/1000.0,fps,m.isNull("rttMs")?"—":m.optString("rttMs"),m.optInt("jitterMs")));
            }
            public void retryPin(String reason) {
                if (generation != epoch) return;
                Invite retry = pending;
                finishSession(reason);
                pending = retry;
                controls.setVisibility(View.GONE);
                identity.setVisibility(View.VISIBLE);
                send.setVisibility(View.VISIBLE);
                stop.setText("ยกเลิก");
                stop.setVisibility(View.VISIBLE);
                pin.requestFocus();
            }
            public void ended(String reason) { if (generation == epoch) finishSession(reason); }
        });
        publisher.start(pin.getText().toString(),nickname.getText().toString().trim());
        pin.setText("");
    }
    private void openCamera(boolean publish,int epoch) {
        CameraPublisher target = publisher;
        capture = new CameraStream(new CameraStream.Listener() {
            public boolean frame(byte[] data) { return target != null && target.send(data); }
            public void failure(String message) {
                main.post(() -> { if (epoch == generation) finishSession(message); });
            }
        });
        video.setAlpha(1);
        capture.start(this,video.getSurfaceTexture(),publish);
    }
    private void scan() {
        if (!scanning || !video.isAvailable()) return;
        Bitmap frame = video.getBitmap(640,360);
        if (frame != null) {
            int[] pixels = new int[640*360];
            frame.getPixels(pixels,0,640,0,0,640,360);
            frame.recycle();
            try {
                BinaryBitmap image = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(640,360,pixels)));
                acceptLink(new QRCodeReader().decode(image).getText());
            } catch (com.google.zxing.ReaderException ignored) {}
        }
        if (scanning) main.postDelayed(this::scan,450);
    }
    private void finishSession(String message) {
        ++generation;
        main.removeCallbacksAndMessages(null);
        scanning = false; pending = null;
        if (capture != null) capture.close();
        if (publisher != null) publisher.close();
        capture = null; publisher = null;
        video.setAlpha(0); mascot.setVisibility(View.VISIBLE);
        link.setText("");
        pin.setText(""); pin.setError(null); identity.setVisibility(View.GONE);
        status.setText(message); metrics.setText("ส่งเฉพาะภาพ • ไม่เปิดไมค์");
        controls.setVisibility(View.VISIBLE);
        send.setVisibility(View.GONE); stop.setVisibility(View.GONE);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
    @Override protected void onStop() {
        if (scanning || publisher != null) finishSession("หยุดส่งภาพเมื่อออกจากแอป");
        super.onStop();
    }
}
