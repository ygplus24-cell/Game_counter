package com.pluszone.gamecounter;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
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
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean bubbleEnabled = true;

    @Override
    public void load() {
        activeInstance = this;
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        bubbleEnabled = sp.getBoolean(KEY_ENABLED, true);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (bubbleEnabled && (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext()))) {
            mainHandler.post(() -> {
                BubbleController.getInstance(getContext()).showLast();
                FloatingBubbleService.start(getContext(), null);
            });
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        mainHandler.post(() -> {
            FloatingBubbleService.stop(getContext());
            BubbleController.getInstance(getContext()).hide();
        });
    }

    public static void dispatchAction(Context ctx, String type, String stationId, String actId, Object value) {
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

        Intent launch = new Intent(ctx, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        ctx.startActivity(launch);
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
    public void setConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        String data = call.getString("data", "[]");
        bubbleEnabled = enabled;
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_ENABLED, enabled).apply();
        mainHandler.post(() -> {
            BubbleController.getInstance(getContext()).setSnapshot(data);
            if (!enabled) {
                FloatingBubbleService.stop(getContext());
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
            FloatingBubbleService.start(getContext(), data);
            call.resolve();
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        mainHandler.post(() -> {
            FloatingBubbleService.stop(getContext());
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
