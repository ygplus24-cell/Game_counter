package com.pluszone.gamecounter;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "FloatingBubble")
public class FloatingBubblePlugin extends Plugin {
    private static FloatingBubblePlugin activeInstance;
    private static final String PREFS = "pz_bubble_prefs";
    private static final String KEY_PENDING = "pending_actions";
    private static final String KEY_ENABLED = "bubble_enabled";
    private static final String KEY_TIMERS = "has_active_timers";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean bubbleEnabled = true;
    private volatile boolean hasActiveTimers = false;

    @Override
    public void load() {
        activeInstance = this;
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        bubbleEnabled = sp.getBoolean(KEY_ENABLED, true);
        hasActiveTimers = sp.getBoolean(KEY_TIMERS, false);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
        if (hasActiveTimers || (bubbleEnabled && canOverlay)) {
            mainHandler.post(() -> {
                if (bubbleEnabled && canOverlay) {
                    BubbleController.getInstance(getContext()).showLast();
                }
                FloatingBubbleService.startMonitor(getContext(), null, bubbleEnabled && canOverlay);
            });
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).hide();
            if (!FloatingBubbleService.isAlarmRinging()) {
                FloatingBubbleService.stop(getContext());
            }
        });
    }

    public static void dispatchAction(Context ctx, String type, String stationId, String actId, Object value) {
        if ("stop".equals(type)) {
            FloatingBubbleService.stopAlarm(ctx);
        }

        JSONObject obj = new JSONObject();
        try {
            obj.put("type", type);
            obj.put("stationId", stationId);
            obj.put("actId", actId);
            if (value != null) obj.put("value", value);
        } catch (JSONException ignored) {}

        if (activeInstance != null && activeInstance.getBridge() != null) {
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    if (activeInstance != null && activeInstance.getBridge() != null) {
                        if (activeInstance.getBridge().getWebView() != null) {
                            activeInstance.getBridge().getWebView().onResume();
                            activeInstance.getBridge().getWebView().resumeTimers();
                        }
                        JSObject js = JSObject.fromJSONObject(obj);
                        activeInstance.notifyListeners("bubbleAction", js);
                    }
                } catch (Exception ignored) {}
            });
            return;
        }

        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String existing = sp.getString(KEY_PENDING, "[]");
        try {
            JSONArray arr = new JSONArray(existing);
            arr.put(obj);
            sp.edit().putString(KEY_PENDING, arr.toString()).apply();
        } catch (JSONException ignored) {}

        if (!"stop".equals(type)) {
            Intent launch = new Intent(ctx, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            ctx.startActivity(launch);
        }
    }

    @PluginMethod
    public void hasPermission(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(getContext())) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        JSObject ret = new JSObject();
        boolean ignored = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            String pkg = getContext().getPackageName();
            ignored = pm != null && pm.isIgnoringBatteryOptimizations(pkg);
            if (!ignored) {
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                            Uri.parse("package:" + pkg));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(intent);
                } catch (Exception ignoredEx) {}
            }
        }
        ret.put("ignored", ignored);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncBackgroundAlarms(PluginCall call) {
        boolean timers = Boolean.TRUE.equals(call.getBoolean("hasActiveTimers", false));
        boolean bEnabled = Boolean.TRUE.equals(call.getBoolean("bubbleEnabled", true));
        boolean soundOn = Boolean.TRUE.equals(call.getBoolean("soundOn", true));
        String alertSoundUri = call.getString("alertSoundUri", "");
        String alertsJson = call.getString("alertsJson", "[]");
        String snapshotJson = call.getString("snapshotJson", "[]");

        hasActiveTimers = timers;
        bubbleEnabled = bEnabled;

        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_TIMERS, timers)
                .putBoolean(KEY_ENABLED, bEnabled)
                .apply();

        AlarmScheduler.sync(getContext(), alertsJson, alertSoundUri, soundOn);

        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).setSnapshot(snapshotJson);
            call.resolve();
        });
    }

    @PluginMethod
    public void stopAlarmSound(PluginCall call) {
        FloatingBubbleService.stopAlarm(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        String data = call.getString("data", "[]");
        bubbleEnabled = enabled;
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_ENABLED, enabled).apply();
        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).setSnapshot(data);
            if (!enabled && !hasActiveTimers) {
                FloatingBubbleService.stop(getContext());
                BubbleController.getInstance(getContext()).hide();
            } else if (!enabled) {
                BubbleController.getInstance(getContext()).hide();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void show(PluginCall call) {
        String data = call.getString("data", "[]");
        bubbleEnabled = true;
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_ENABLED, true).apply();
        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).show(data);
            FloatingBubbleService.startMonitor(getContext(), data, true);
            call.resolve();
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        mainHandler.post(() -> {
            if (!hasActiveTimers) {
                FloatingBubbleService.stop(getContext());
            }
            BubbleController.getInstance(getContext()).hide();
            call.resolve();
        });
    }

    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data", "[]");
        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).update(data);
            call.resolve();
        });
    }

    @PluginMethod
    public void isShown(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("shown", BubbleController.getInstance(getContext()).isShown());
        call.resolve(ret);
    }

    @PluginMethod
    public void drainPendingActions(PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = sp.getString(KEY_PENDING, "[]");
        sp.edit().remove(KEY_PENDING).apply();
        JSObject ret = new JSObject();
        try {
            ret.put("actions", new JSArray(raw));
        } catch (JSONException e) {
            ret.put("actions", new JSArray());
        }
        call.resolve(ret);
    }
}
