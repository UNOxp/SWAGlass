package org.unoxp.swaglass;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.Surface;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

public final class SWAGlassActivity extends Activity implements SensorEventListener {
    private static final float MAX_ANGLE = 35f;
    private static final long SEND_INTERVAL_NANOS = 32_000_000L;

    private final float[] deviceMatrix = new float[9];
    private final float[] screenMatrix = new float[9];
    private final float[] neutralMatrix = new float[9];
    private final float[] tilt = new float[2];

    private WebView web;
    private SensorManager sensors;
    private Sensor motionSensor;
    private boolean usingRotationVector;
    private boolean resumed;
    private boolean registered;
    private boolean tiltEnabled = true;
    private boolean pageReady;
    private boolean needsNeutral = true;
    private int displayRotation = -1;
    private long lastSample;
    private long lastSend;
    private float smoothPitch;
    private float smoothRoll;
    private float sentPitch = Float.NaN;
    private float sentRoll = Float.NaN;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensors != null) {
            motionSensor = sensors.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
            if (motionSensor == null) motionSensor = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            usingRotationVector = motionSensor != null;
            if (motionSensor == null) motionSensor = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
            if (motionSensor == null) motionSensor = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(231, 237, 244));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        if (Build.VERSION.SDK_INT >= 21) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }
        web.addJavascriptInterface(new Controls(), "SWAGlassNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageReady = false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                sentPitch = Float.NaN;
                sentRoll = Float.NaN;
            }
        });
        setContentView(web);
        web.loadUrl("file:///android_asset/web/index.html");
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        web.onResume();
        updateSensorRegistration();
    }

    @Override
    protected void onPause() {
        resumed = false;
        updateSensorRegistration();
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        pageReady = false;
        setContentView(new FrameLayout(this));
        web.destroy();
        super.onDestroy();
    }

    private void updateSensorRegistration() {
        boolean active = resumed && tiltEnabled && motionSensor != null;
        if (active && !registered) {
            registered = sensors.registerListener(this, motionSensor, SensorManager.SENSOR_DELAY_GAME);
        } else if (!active && registered) {
            sensors.unregisterListener(this);
            registered = false;
            lastSample = 0L;
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!registered) return;

        final int rotation = getWindowManager().getDefaultDisplay().getRotation();
        if (rotation != displayRotation) {
            displayRotation = rotation;
            needsNeutral = true;
        }
        if (!readScreenMatrix(event, rotation)) return;

        if (needsNeutral) {
            System.arraycopy(screenMatrix, 0, neutralMatrix, 0, screenMatrix.length);
            needsNeutral = false;
            smoothPitch = 0f;
            smoothRoll = 0f;
            sentPitch = Float.NaN;
            sentRoll = Float.NaN;
        }

        if (usingRotationVector) {
            readRotationTilt();
        } else {
            readGravityTilt();
        }

        float age = lastSample == 0L ? 0.02f : (event.timestamp - lastSample) * 1e-9f;
        lastSample = event.timestamp;
        float blend = 1f - (float) Math.exp(-Math.max(0f, age) / 0.075f);
        smoothPitch += (limit(tilt[0]) - smoothPitch) * blend;
        smoothRoll += (limit(tilt[1]) - smoothRoll) * blend;

        if (!pageReady || event.timestamp - lastSend < SEND_INTERVAL_NANOS) return;
        if (Math.abs(smoothPitch - sentPitch) < 0.08f && Math.abs(smoothRoll - sentRoll) < 0.08f) return;
        lastSend = event.timestamp;
        sentPitch = smoothPitch;
        sentRoll = smoothRoll;
        web.evaluateJavascript(
            "if(typeof window.swaglassTilt==='function'){window.swaglassTilt("
                + Float.toString(sentPitch) + "," + Float.toString(sentRoll) + ");}",
            null);
    }

    private boolean readScreenMatrix(SensorEvent event, int rotation) {
        if (usingRotationVector) {
            SensorManager.getRotationMatrixFromVector(deviceMatrix, event.values);
        } else {
            final float x = event.values[0];
            final float y = event.values[1];
            final float z = event.values[2];
            final float length = (float) Math.sqrt(x * x + y * y + z * z);
            if (length < 1f) return false;
            deviceMatrix[6] = x / length;
            deviceMatrix[7] = y / length;
            deviceMatrix[8] = z / length;
        }

        switch (rotation) {
            case Surface.ROTATION_90:
                SensorManager.remapCoordinateSystem(deviceMatrix, SensorManager.AXIS_Y,
                    SensorManager.AXIS_MINUS_X, screenMatrix);
                break;
            case Surface.ROTATION_180:
                SensorManager.remapCoordinateSystem(deviceMatrix, SensorManager.AXIS_MINUS_X,
                    SensorManager.AXIS_MINUS_Y, screenMatrix);
                break;
            case Surface.ROTATION_270:
                SensorManager.remapCoordinateSystem(deviceMatrix, SensorManager.AXIS_MINUS_Y,
                    SensorManager.AXIS_X, screenMatrix);
                break;
            default:
                System.arraycopy(deviceMatrix, 0, screenMatrix, 0, deviceMatrix.length);
                break;
        }
        return true;
    }

    private void readRotationTilt() {
        // Project the new screen normal onto the frame saved at calibration.
        final float normalX = screenMatrix[2];
        final float normalY = screenMatrix[5];
        final float normalZ = screenMatrix[8];
        final float horizontal = neutralMatrix[0] * normalX + neutralMatrix[3] * normalY + neutralMatrix[6] * normalZ;
        final float vertical = neutralMatrix[1] * normalX + neutralMatrix[4] * normalY + neutralMatrix[7] * normalZ;
        final float depth = neutralMatrix[2] * normalX + neutralMatrix[5] * normalY + neutralMatrix[8] * normalZ;
        tilt[0] = (float) Math.toDegrees(Math.atan2(vertical, depth));
        tilt[1] = (float) Math.toDegrees(Math.atan2(horizontal, depth));
    }

    private void readGravityTilt() {
        // With gravity alone, use the shortest rotation between the two measured directions.
        final float x = neutralMatrix[6];
        final float y = neutralMatrix[7];
        final float z = neutralMatrix[8];
        final float currentX = screenMatrix[6];
        final float currentY = screenMatrix[7];
        final float currentZ = screenMatrix[8];
        final float crossX = y * currentZ - z * currentY;
        final float crossY = z * currentX - x * currentZ;
        final float crossZ = x * currentY - y * currentX;
        final float crossLength = (float) Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
        final float dot = x * currentX + y * currentY + z * currentZ;
        final float degreesPerUnit = crossLength > 0.00001f
            ? (float) Math.toDegrees(Math.atan2(crossLength, dot)) / crossLength : 0f;
        tilt[0] = crossX * degreesPerUnit;
        tilt[1] = -crossY * degreesPerUnit;
    }

    private static float limit(float angle) {
        return Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle));
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }

    private final class Controls {
        @JavascriptInterface
        public boolean hasTilt() {
            return motionSensor != null;
        }

        @JavascriptInterface
        public void calibrateTilt() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    needsNeutral = true;
                }
            });
        }

        @JavascriptInterface
        public void setTiltEnabled(final boolean enabled) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (tiltEnabled == enabled) return;
                    tiltEnabled = enabled;
                    needsNeutral = true;
                    updateSensorRegistration();
                }
            });
        }

        @JavascriptInterface
        public void haptic() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (!resumed) return;
                    final int effect = Build.VERSION.SDK_INT >= 21
                        ? HapticFeedbackConstants.CLOCK_TICK : HapticFeedbackConstants.VIRTUAL_KEY;
                    web.performHapticFeedback(effect);
                }
            });
        }
    }
}
