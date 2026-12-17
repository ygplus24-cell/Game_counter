package com.pluszone.gamecounter;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.text.InputType;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

public class BubbleController {
    private static BubbleController instance;
    private final Context ctx;
    private final WindowManager wm;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private View fabView;
    private View panelView;
    private ScrollView panelScrollView;
    private WindowManager.LayoutParams fabParams;
    private boolean shown = false;
    private boolean panelOpen = false;
    private JSONArray stations = new JSONArray();
    private String lastJson = "[]";
    private long snapshotAt = System.currentTimeMillis();
    private final List<ClockBinding> clockBindings = new ArrayList<>();
    private final Map<String, String> draftInputs = new HashMap<>();
    private final Map<String, Long> stationLastCueAt = new HashMap<>();
    private Ringtone fallbackRingtone;

    private static class ClockBinding {
        TextView clockView;
        TextView leftView;
        Button decBtn;
        long baseElapsedMs;
        long baseLeftMs;
        boolean running;
        boolean alarm;
    }

    private final Runnable tickRunnable = new Runnable() {
        @Override
        public void run() {
            if (panelOpen && panelView != null) {
                updateClockLabels();
                handler.postDelayed(this, 1000);
            }
        }
    };

    private final Runnable alarmMonitorRunnable = new Runnable() {
        @Override
        public void run() {
            if (!shown) return;
            checkBubbleAlarms();
            if (needsAlarmMonitor()) {
                handler.postDelayed(this, 1000);
            }
        }
    };

    private BubbleController(Context context) {
        this.ctx = context.getApplicationContext();
        this.wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
    }

    public static synchronized BubbleController getInstance(Context context) {
        if (instance == null) {
            instance = new BubbleController(context);
        }
        return instance;
    }

    public boolean isShown() {
        return shown;
    }

    private int dp(int v) {
        return Math.round(v * ctx.getResources().getDisplayMetrics().density);
    }

    private int overlayType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        return WindowManager.LayoutParams.TYPE_PHONE;
    }

    private int clampX(int x) {
        DisplayMetrics dm = ctx.getResources().getDisplayMetrics();
        int maxX = Math.max(0, dm.widthPixels - dp(64));
        return Math.max(0, Math.min(maxX, x));
    }

    private int clampY(int y) {
        DisplayMetrics dm = ctx.getResources().getDisplayMetrics();
        int minY = dp(24);
        int maxY = Math.max(minY, dm.heightPixels - dp(88));
        return Math.max(minY, Math.min(maxY, y));
    }

    public void show(String dataJson) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) return;
        parseData(dataJson);
        if (shown) {
            refreshFab();
            if (panelOpen) rebuildPanelContent();
            return;
        }

        SharedPreferences sp = ctx.getSharedPreferences("pz_bubble_pos", Context.MODE_PRIVATE);
        int x = clampX(sp.getInt("x", dp(8)));
        int y = clampY(sp.getInt("y", dp(180)));

        fabParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT
        );
        fabParams.gravity = Gravity.TOP | Gravity.START;
        fabParams.x = x;
        fabParams.y = y;

        fabView = buildFabView();
        wm.addView(fabView, fabParams);
        shown = true;
        restartAlarmMonitor();
    }

    public void showLast() {
        show(lastJson);
    }

    public void setSnapshot(String dataJson) {
        parseData(dataJson);
        if (shown) {
            refreshFab();
            if (panelOpen) rebuildPanelContent();
            restartAlarmMonitor();
        }
    }

    public void update(String dataJson) {
        parseData(dataJson);
        if (!shown) return;
        refreshFab();
        if (panelOpen) rebuildPanelContent();
        restartAlarmMonitor();
    }

    public void markStationAlarm(String stationId) {
        if (stationId == null || stationId.isEmpty()) return;
        try {
            for (int i = 0; i < stations.length(); i++) {
                JSONObject st = stations.optJSONObject(i);
                if (st != null && stationId.equals(st.optString("id"))) {
                    st.put("alarm", true);
                    st.put("stationAlertRemainMs", 0);
                }
            }
        } catch (Exception ignored) {}
        if (shown) {
            refreshFab();
            if (panelOpen) rebuildPanelContent();
            restartAlarmMonitor();
        }
    }

    public void hide() {
        handler.removeCallbacks(alarmMonitorRunnable);
        stopFallbackRingtone();
        closePanel();
        if (shown && fabView != null) {
            try { wm.removeView(fabView); } catch (Exception ignored) {}
            fabView = null;
        }
        shown = false;
    }

    private void parseData(String json) {
        try {
            if (json != null) {
                stations = new JSONArray(json);
                lastJson = json;
                snapshotAt = System.currentTimeMillis();
                for (int i = 0; i < stations.length(); i++) {
                    JSONObject st = stations.optJSONObject(i);
                    if (st != null && !isStationDueNow(st, 0)) {
                        stationLastCueAt.remove(st.optString("id"));
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private boolean isStationDueNow(JSONObject st, long nowDelta) {
        if (st == null) return false;
        if (st.optBoolean("alarm", false)) return true;
        long rem = st.optLong("stationAlertRemainMs", -1);
        return rem >= 0 && nowDelta >= rem;
    }

    private boolean needsAlarmMonitor() {
        if (!shown) return false;
        for (int i = 0; i < stations.length(); i++) {
            JSONObject st = stations.optJSONObject(i);
            if (st == null) continue;
            if (st.optBoolean("alarm", false) || st.optLong("stationAlertRemainMs", -1) >= 0) {
                return true;
            }
        }
        return false;
    }

    private void restartAlarmMonitor() {
        handler.removeCallbacks(alarmMonitorRunnable);
        if (needsAlarmMonitor()) {
            handler.postDelayed(alarmMonitorRunnable, 1000);
        }
    }

    private void stopFallbackRingtone() {
        try {
            if (fallbackRingtone != null && fallbackRingtone.isPlaying()) {
                fallbackRingtone.stop();
            }
        } catch (Exception ignored) {}
        fallbackRingtone = null;
    }

    private void triggerBackgroundAlarmCue(boolean playFallbackRingtone) {
        try {
            Vibrator vib = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (vib != null && vib.hasVibrator()) {
                long[] pattern = new long[]{0, 350, 150, 350, 150, 350};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build();
                    vib.vibrate(VibrationEffect.createWaveform(pattern, -1), attrs);
                } else {
                    vib.vibrate(pattern, -1);
                }
            }
        } catch (Exception ignored) {}

        if (playFallbackRingtone) {
            try {
                stopFallbackRingtone();
                Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                if (uri != null) {
                    Ringtone rt = RingtoneManager.getRingtone(ctx, uri);
                    if (rt != null) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            rt.setAudioAttributes(new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ALARM)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build());
                        }
                        rt.play();
                        fallbackRingtone = rt;
                        handler.postDelayed(this::stopFallbackRingtone, 3000);
                    }
                }
            } catch (Exception ignored) {}
        }
    }

    private void checkBubbleAlarms() {
        long now = System.currentTimeMillis();
        long delta = Math.max(0, now - snapshotAt);
        boolean newlyDue = false;
        boolean cueDue = false;
        boolean soundFallbackNeeded = false;

        for (int i = 0; i < stations.length(); i++) {
            JSONObject st = stations.optJSONObject(i);
            if (st == null) continue;
            String stId = st.optString("id");
            boolean wasStaticAlarm = st.optBoolean("alarm", false);
            boolean dueNow = isStationDueNow(st, delta);
            if (!dueNow) continue;

            Long prevCue = stationLastCueAt.get(stId);
            if (prevCue == null) {
                stationLastCueAt.put(stId, now);
                if (!wasStaticAlarm) newlyDue = true;
                cueDue = true;
            } else if (now - prevCue >= 60000) {
                stationLastCueAt.put(stId, now);
                cueDue = true;
            }
            if (st.optBoolean("soundOn", true) && !st.optBoolean("nativeNotifGranted", true)) {
                soundFallbackNeeded = true;
            }
        }

        if (newlyDue) {
            refreshFab();
            if (panelOpen) rebuildPanelContent();
        }
        if (cueDue) {
            triggerBackgroundAlarmCue(soundFallbackNeeded);
        }
    }

    private View buildFabView() {
        FrameLayout root = new FrameLayout(ctx);
        int sz = dp(56);

        TextView btn = new TextView(ctx);
        btn.setText("+");
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(26);
        btn.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.parseColor("#2E9E5B"));
        bg.setStroke(dp(2), Color.WHITE);
        btn.setBackground(bg);

        FrameLayout.LayoutParams btnLp = new FrameLayout.LayoutParams(sz, sz);
        btnLp.setMargins(dp(4), dp(4), dp(4), dp(4));
        root.addView(btn, btnLp);

        TextView badge = new TextView(ctx);
        badge.setTag("badge");
        badge.setTextColor(Color.WHITE);
        badge.setTextSize(11);
        badge.setGravity(Gravity.CENTER);
        GradientDrawable bBg = new GradientDrawable();
        bBg.setShape(GradientDrawable.OVAL);
        bBg.setColor(Color.parseColor("#D9433B"));
        bBg.setStroke(dp(2), Color.WHITE);
        badge.setBackground(bBg);
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.TOP | Gravity.END);
        root.addView(badge, badgeLp);

        root.setOnTouchListener(new View.OnTouchListener() {
            int startX, startY;
            float touchX, touchY;
            boolean moved;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = fabParams.x;
                        startY = fabParams.y;
                        touchX = e.getRawX();
                        touchY = e.getRawY();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(e.getRawX() - touchX);
                        int dy = Math.round(e.getRawY() - touchY);
                        if (Math.hypot(dx, dy) > dp(10)) moved = true;
                        fabParams.x = clampX(startX + dx);
                        fabParams.y = clampY(startY + dy);
                        wm.updateViewLayout(fabView, fabParams);
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (!moved && e.getActionMasked() == MotionEvent.ACTION_UP) {
                            togglePanel();
                        } else {
                            ctx.getSharedPreferences("pz_bubble_pos", Context.MODE_PRIVATE)
                                    .edit().putInt("x", fabParams.x).putInt("y", fabParams.y).apply();
                        }
                        return true;
                }
                return false;
            }
        });

        updateBadgeView(badge);
        return root;
    }

    private void refreshFab() {
        if (fabView == null) return;
        TextView badge = fabView.findViewWithTag("badge");
        if (badge != null) updateBadgeView(badge);
    }

    private void updateBadgeView(TextView badge) {
        int alarms = 0;
        long delta = Math.max(0, System.currentTimeMillis() - snapshotAt);
        for (int i = 0; i < stations.length(); i++) {
            JSONObject st = stations.optJSONObject(i);
            if (isStationDueNow(st, delta)) alarms++;
        }
        if (alarms > 0) {
            badge.setVisibility(View.VISIBLE);
            badge.setText(String.valueOf(alarms));
        } else {
            badge.setVisibility(View.GONE);
        }
    }

    private void togglePanel() {
        if (panelOpen) closePanel();
        else openPanel();
    }

    private void openPanel() {
        if (panelOpen) return;
        panelOpen = true;
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                dp(340),
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
                PixelFormat.TRANSLUCENT
        );
        lp.gravity = Gravity.CENTER;
        panelView = buildPanelContainer();
        panelView.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_OUTSIDE) {
                closePanel();
                return true;
            }
            return false;
        });
        rebuildPanelContent();
        wm.addView(panelView, lp);
        handler.postDelayed(tickRunnable, 1000);
    }

    private void closePanel() {
        panelOpen = false;
        handler.removeCallbacks(tickRunnable);
        clockBindings.clear();
        if (panelView != null) {
            try { wm.removeView(panelView); } catch (Exception ignored) {}
            panelView = null;
        }
        panelScrollView = null;
    }

    private View buildPanelContainer() {
        LinearLayout box = new LinearLayout(ctx);
        box.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(Color.WHITE);
        bg.setStroke(dp(1), Color.parseColor("#C6E6D1"));
        box.setBackground(bg);
        box.setPadding(dp(10), dp(10), dp(10), dp(10));
        return box;
    }

    private void updateClockLabels() {
        long nowDelta = Math.max(0, System.currentTimeMillis() - snapshotAt);
        for (ClockBinding cb : clockBindings) {
            long elapsed = cb.baseElapsedMs + (cb.running ? nowDelta : 0);
            long sec = elapsed / 1000;
            if (cb.clockView != null) {
                cb.clockView.setText(String.format(" %02d:%02d ", sec / 60, sec % 60));
            }
            if (cb.decBtn != null) {
                cb.decBtn.setEnabled(elapsed >= 60000);
            }
            if (cb.leftView != null && cb.baseLeftMs >= 0) {
                long rem = Math.max(0, cb.baseLeftMs - (cb.running ? nowDelta : 0)) / 1000;
                cb.leftView.setText(String.format(" left %02d:%02d ", rem / 60, rem % 60));
            }
        }
    }

    private void rebuildPanelContent() {
        if (!(panelView instanceof LinearLayout)) return;
        int prevScrollY = panelScrollView != null ? panelScrollView.getScrollY() : 0;
        LinearLayout root = (LinearLayout) panelView;
        root.removeAllViews();
        clockBindings.clear();

        LinearLayout header = new LinearLayout(ctx);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = new TextView(ctx);
        title.setText("Quick Add");
        title.setTextSize(15);
        title.setTextColor(Color.parseColor("#1F7A44"));
        header.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        Button topClose = new Button(ctx);
        topClose.setText("\u00d7");
        topClose.setTextSize(16);
        topClose.setOnClickListener(v -> closePanel());
        header.addView(topClose);
        root.addView(header);

        ScrollView sv = new ScrollView(ctx);
        panelScrollView = sv;
        LinearLayout list = new LinearLayout(ctx);
        list.setOrientation(LinearLayout.VERTICAL);
        long nowDelta = Math.max(0, System.currentTimeMillis() - snapshotAt);

        for (int i = 0; i < stations.length(); i++) {
            JSONObject st = stations.optJSONObject(i);
            if (st == null) continue;
            String stId = st.optString("id");
            String actId = st.optString("actId");
            String kind = st.optString("kind", "game");
            boolean alarm = isStationDueNow(st, nowDelta);
            boolean blocked = st.optBoolean("blocked", false);

            LinearLayout row = new LinearLayout(ctx);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setPadding(dp(8), dp(8), dp(8), dp(8));
            GradientDrawable rbg = new GradientDrawable();
            rbg.setCornerRadius(dp(10));
            rbg.setColor(Color.parseColor(alarm ? "#FBDAD7" : "#F6FBF7"));
            rbg.setStroke(dp(1), Color.parseColor(alarm ? "#D9433B" : "#C6E6D1"));
            row.setBackground(rbg);

            LinearLayout top = new LinearLayout(ctx);
            top.setOrientation(LinearLayout.HORIZONTAL);
            top.setGravity(Gravity.CENTER_VERTICAL);
            TextView stName = new TextView(ctx);
            stName.setText(st.optString("name"));
            stName.setTextColor(Color.parseColor("#22302A"));
            stName.setTextSize(14);
            top.addView(stName, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

            Button cycleBtn = new Button(ctx);
            cycleBtn.setText("\u27f3 " + st.optString("actName"));
            cycleBtn.setAllCaps(false);
            cycleBtn.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "cycle", stId, actId, null));
            top.addView(cycleBtn);
            row.addView(top);

            if (alarm) {
                Button stopBtn = new Button(ctx);
                stopBtn.setText("TIME'S UP - Stop");
                stopBtn.setBackgroundColor(Color.parseColor("#D9433B"));
                stopBtn.setTextColor(Color.WHITE);
                stopBtn.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "stop", stId, actId, null));
                row.addView(stopBtn);
            }

            LinearLayout ctrl = new LinearLayout(ctx);
            ctrl.setOrientation(LinearLayout.HORIZONTAL);
            ctrl.setGravity(Gravity.CENTER_VERTICAL);
            if (blocked) {
                TextView msg = new TextView(ctx);
                msg.setText("Tap the player in the app");
                ctrl.addView(msg);
            } else if ("game".equals(kind)) {
                int count = st.optInt("count", 0);
                Button dec = new Button(ctx);
                dec.setText("\u2212");
                dec.setEnabled(count > 0);
                dec.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "dec", stId, actId, null));
                TextView cnt = new TextView(ctx);
                cnt.setText("  " + count + "  ");
                cnt.setTextSize(16);
                cnt.setTextColor(Color.parseColor("#22302A"));
                Button inc = new Button(ctx);
                inc.setText("+");
                inc.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "inc", stId, actId, null));
                ctrl.addView(dec);
                ctrl.addView(cnt);
                ctrl.addView(inc);
            } else {
                String tStatus = st.optString("timerStatus", "idle");
                boolean isRunning = "running".equals(tStatus);
                long baseElapsed = st.optLong("elapsedMs", 0);
                long elapsed = baseElapsed + (isRunning ? nowDelta : 0);
                long sec = elapsed / 1000;

                Button tDec = new Button(ctx);
                tDec.setText("\u2212");
                tDec.setEnabled(!"idle".equals(tStatus) && elapsed >= 60000);
                tDec.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "adjust", stId, actId, -1));
                ctrl.addView(tDec);

                TextView clk = new TextView(ctx);
                clk.setText(String.format(" %02d:%02d ", sec / 60, sec % 60));
                clk.setTextSize(16);
                clk.setTextColor(Color.parseColor(alarm ? "#D9433B" : (isRunning ? "#2E9E5B" : ("paused".equals(tStatus) ? "#2F7FD8" : "#22302A"))));
                ctrl.addView(clk);

                Button tInc = new Button(ctx);
                tInc.setText("+");
                tInc.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "adjust", stId, actId, 1));
                ctrl.addView(tInc);

                TextView pl = null;
                long baseLeft = st.optLong("paidLeftMs", -1);
                if (baseLeft >= 0) {
                    long rem = Math.max(0, baseLeft - (isRunning ? nowDelta : 0)) / 1000;
                    pl = new TextView(ctx);
                    pl.setText(String.format(" left %02d:%02d ", rem / 60, rem % 60));
                    ctrl.addView(pl);
                }

                ClockBinding binding = new ClockBinding();
                binding.clockView = clk;
                binding.leftView = pl;
                binding.decBtn = !"idle".equals(tStatus) ? tDec : null;
                binding.baseElapsedMs = baseElapsed;
                binding.baseLeftMs = baseLeft;
                binding.running = isRunning;
                binding.alarm = alarm;
                clockBindings.add(binding);

                Button tBtn = new Button(ctx);
                tBtn.setText("idle".equals(tStatus) ? "Start" : (isRunning ? "Pause" : "Resume"));
                tBtn.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "timer", stId, actId, null));
                ctrl.addView(tBtn);

                if (isRunning || "paused".equals(tStatus)) {
                    Button finBtn = new Button(ctx);
                    finBtn.setText("Finish");
                    finBtn.setTextColor(Color.parseColor("#A32019"));
                    finBtn.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "timer", stId, actId, "finish"));
                    ctrl.addView(finBtn);
                }
            }
            row.addView(ctrl);

            if (!blocked && "time".equals(kind) && !"idle".equals(st.optString("timerStatus", "idle"))) {
                LinearLayout adj = new LinearLayout(ctx);
                adj.setOrientation(LinearLayout.HORIZONTAL);
                int[] deltas = {-1, 1, 5};
                for (int d : deltas) {
                    Button db = new Button(ctx);
                    db.setText((d > 0 ? "+" : "") + d);
                    db.setOnClickListener(v -> FloatingBubblePlugin.dispatchAction(ctx, "adjust", stId, actId, d));
                    adj.addView(db);
                }
                EditText customIn = new EditText(ctx);
                customIn.setHint("min");
                customIn.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_SIGNED);
                String savedDraft = draftInputs.get(stId);
                if (savedDraft != null) customIn.setText(savedDraft);
                customIn.setOnFocusChangeListener((v, hasFocus) -> {
                    if (!hasFocus) draftInputs.put(stId, customIn.getText().toString());
                });
                adj.addView(customIn, new LinearLayout.LayoutParams(dp(54), LinearLayout.LayoutParams.WRAP_CONTENT));
                Button applyBtn = new Button(ctx);
                applyBtn.setText("Apply");
                applyBtn.setOnClickListener(v -> {
                    try {
                        String raw = customIn.getText().toString().trim();
                        draftInputs.remove(stId);
                        int val = Integer.parseInt(raw);
                        FloatingBubblePlugin.dispatchAction(ctx, "adjust", stId, actId, val);
                    } catch (Exception ignored) {}
                });
                adj.addView(applyBtn);
                row.addView(adj);
            }

            LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            rlp.setMargins(0, dp(6), 0, 0);
            list.addView(row, rlp);
        }

        sv.addView(list);
        LinearLayout.LayoutParams svLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(320));
        root.addView(sv, svLp);
        if (prevScrollY > 0) {
            sv.post(() -> sv.scrollTo(0, prevScrollY));
        }

        LinearLayout foot = new LinearLayout(ctx);
        foot.setOrientation(LinearLayout.HORIZONTAL);
        Button openBtn = new Button(ctx);
        openBtn.setText("Open counter");
        openBtn.setOnClickListener(v -> {
            closePanel();
            Intent launch = new Intent(ctx, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            ctx.startActivity(launch);
        });
        Button closeBtn = new Button(ctx);
        closeBtn.setText("Close");
        closeBtn.setOnClickListener(v -> closePanel());
        foot.addView(openBtn, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        foot.addView(closeBtn, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(foot);
    }
}
