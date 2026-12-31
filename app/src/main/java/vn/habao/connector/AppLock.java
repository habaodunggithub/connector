package vn.habao.connector;

import android.app.Activity;
import android.app.KeyguardManager;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricManager.Authenticators;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;

/** Asks for the fingerprint or the phone's screen lock before the terminals can be seen or used. */
final class AppLock {
    interface Text { String of(String english, String vietnamese); }

    static final int REQUEST = 7;
    private static final long GRACE = 60000; // A short visit to another app does not lock.
    private final Activity activity;
    private final View content;
    private final Text text;
    private final Runnable opened;
    private final LinearLayout cover;
    private final ImageView logo;
    private final TextView button;
    private final GradientDrawable shape = new GradientDrawable();
    private boolean asked;
    private long left;
    private volatile boolean locked;

    AppLock(Activity activity, FrameLayout root, View content, Text text, Runnable opened) {
        this.activity = activity;
        this.content = content;
        this.text = text;
        this.opened = opened;
        float dp = activity.getResources().getDisplayMetrics().density;
        cover = new LinearLayout(activity);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.CENTER);
        logo = new ImageView(activity);
        logo.setImageResource(R.mipmap.icon_mark);
        cover.addView(logo, new LinearLayout.LayoutParams((int) (190 * dp), (int) (190 * dp)));
        button = new TextView(activity);
        button.setTextSize(16);
        button.setGravity(Gravity.CENTER);
        button.setPadding((int) (34 * dp), 0, (int) (34 * dp), 0);
        button.setBackground(shape);
        button.setOnClickListener(v -> ask());
        cover.addView(button, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, (int) (52 * dp)));
        cover.setVisibility(View.GONE);
        root.addView(cover);
    }

    static boolean available(Activity activity) {
        return activity.getSystemService(KeyguardManager.class).isDeviceSecure();
    }

    boolean isLocked() { return locked; }

    void lock(boolean dark, boolean ascii, int background) {
        locked = true;
        asked = false;
        button.setText(text.of("Unlock", "Mở khóa"));
        button.setTextColor(dark ? 0xFF1A1D20 : 0xFFFFFFFF);
        shape.setColor(ascii ? 0xFFE2E6EE : dark ? 0xFFF3F6F6 : 0xFF2A2C2E);
        shape.setCornerRadius(ascii ? 0 : 26 * cover.getResources().getDisplayMetrics().density);
        button.setTypeface(ascii ? android.graphics.Typeface.MONOSPACE : android.graphics.Typeface.DEFAULT);
        if (ascii) logo.setColorFilter(0xFFE2E6EE);
        else logo.clearColorFilter();
        cover.setBackgroundColor(background);
        content.setVisibility(View.INVISIBLE);
        cover.setVisibility(View.VISIBLE);
    }

    private void unlock() {
        if (!locked) return;
        locked = false;
        left = 0;
        cover.setVisibility(View.GONE);
        content.setVisibility(View.VISIBLE);
        opened.run();
    }

    boolean isDue() { return !locked && left > 0 && SystemClock.elapsedRealtime() - left > GRACE; }

    void resumed() { if (locked && !asked) ask(); }

    void stopped() { if (!locked) left = SystemClock.elapsedRealtime(); }

    @SuppressWarnings("deprecation")
    private void ask() {
        asked = true;
        String title = text.of("Unlock Connector", "Mở khóa Connector");
        if (!available(activity)) { unlock(); return; } // The screen lock was removed meanwhile.
        if (Build.VERSION.SDK_INT < 30) {
            activity.startActivityForResult(activity.getSystemService(KeyguardManager.class)
                    .createConfirmDeviceCredentialIntent(title, null), REQUEST);
            return;
        }
        new BiometricPrompt.Builder(activity).setTitle(title)
                .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL)
                .build().authenticate(new CancellationSignal(), activity.getMainExecutor(),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                                unlock();
                            }
                        });
    }

    void answered(int result) { if (result == Activity.RESULT_OK) unlock(); }
}
