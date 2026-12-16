package app.liverelay.camera;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;

/** Emulator-only end-to-end check. Never runs the camera on a user's hardware. */
public final class RelayInstrument extends Instrumentation {
    private String invite;
    private int duration;
    private String status;
    private boolean streaming, retry;
    private Activity activity;

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        invite = args.getString("invite");
        duration = Math.min(120000,Integer.parseInt(args.getString("duration","2700")));
        start();
    }

    private <T extends View> T find(View view, Class<T> kind, String text) {
        if (kind.isInstance(view) && (text == null ||
                ((TextView)view).getText().toString().contains(text))) return kind.cast(view);
        if (view instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); ++i) {
                T result = find(group.getChildAt(i), kind, text);
                if (result != null) return result;
            }
        }
        return null;
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        int code = Activity.RESULT_CANCELED;
        try {
            if (!android.os.Build.HARDWARE.startsWith("ranchu") || invite == null) {
                throw new IllegalStateException("Pass an emulator invite via android-smoke.mjs");
            }
            activity = startActivitySync(new Intent(getTargetContext(), MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View root = activity.findViewById(android.R.id.content);
            for (int i=0; i<50 && !find(root,TextureView.class,null).isAvailable(); ++i) SystemClock.sleep(100);
            runOnMainSync(() -> {
                find(root, EditText.class, null).setText(invite);
                find(root, Button.class, "ตรวจลิงก์").performClick();
                ((EditText)root.findViewWithTag("nickname")).setText("Stage A");
                ((EditText)root.findViewWithTag("pin")).setText("999999");
                find(root, Button.class, "เริ่มส่งภาพ").performClick();
            });
            for (int i=0; i<50 && !retry; ++i) {
                SystemClock.sleep(150);
                runOnMainSync(() -> {
                    EditText field = root.findViewWithTag("pin");
                    retry = field.isShown() && field.getText().length()==0
                            && find(root,TextView.class,"PIN ไม่ถูกต้อง") != null;
                });
            }
            if (!retry) throw new IllegalStateException("PIN retry unavailable");
            runOnMainSync(() -> {
                ((EditText)root.findViewWithTag("pin")).setText("012345");
                find(root, Button.class, "เริ่มส่งภาพ").performClick();
            });
            for (int i=0; i<30 && !streaming; ++i) {
                SystemClock.sleep(500);
                runOnMainSync(() -> {
                    TextView stats = find(root,TextView.class,"Mbps");
                    streaming = stats != null && stats.getText().toString().matches("(?s).*• +[1-9][0-9]* fps.*RTT [0-9]+ ms.*");
                    TextView msg = find(root,TextView.class,"");
                    status = stats != null ? stats.getText().toString() : msg.getText().toString();
                });
            }
            if (streaming) {
                SystemClock.sleep(duration);
                code = Activity.RESULT_OK;
            }
            result.putString("metrics", status);
        } catch (Exception e) { result.putString("error", e.getClass().getSimpleName()); }
        finally {
            if (activity != null) runOnMainSync(() -> activity.finish());
            finish(code, result);
        }
    }
}
