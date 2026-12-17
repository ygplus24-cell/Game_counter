package com.pluszone.gamecounter;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;

public class FloatingBubbleService extends Service {
    private static final String CHANNEL_ID = "pz_floating_bubble";
    private static final String URGENT_CHANNEL_ID = "pz_alarm_urgent";
    private static final int NOTIFICATION_ID = 4401;
    private static final int ALARM_NOTIFICATION_ID = 4402;
    private static final String PREFS = "pz_bubble_prefs";

    public static final String ACTION_SHOW = "com.pluszone.gamecounter.action.SHOW_BUBBLE";
    public static final String ACTION_HIDE = "com.pluszone.gamecounter.action.HIDE_BUBBLE";
    public static final String ACTION_START_MONITOR = "com.pluszone.gamecounter.action.START_MONITOR";
    public static final String ACTION_TRIGGER_ALARM = "com.pluszone.gamecounter.action.TRIGGER_ALARM";
    public static final String ACTION_STOP_ALARM = "com.pluszone.gamecounter.action.STOP_ALARM";
    public static final String EXTRA_DATA = "data";
    public static final String EXTRA_SHOW_BUBBLE = "show_bubble";

    private static volatile boolean alarmRinging = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer alarmPlayer;
    private final Runnable safetyStopRunnable = this::stopAlarmLoopAndClear;

    public static boolean isAlarmRinging() {
        return alarmRinging;
    }

    public static void start(Context context, String dataJson) {
        startMonitor(context, dataJson, true);
    }

    public static void startMonitor(Context context, String dataJson, boolean showBubbleOverlay) {
        boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context);
        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean hasTimers = sp.getBoolean("has_active_timers", false);
        boolean bubbleOn = sp.getBoolean("bubble_enabled", true);
        if (!hasTimers && !(showBubbleOverlay && bubbleOn && canOverlay)) {
            return;
        }
        Intent intent = new Intent(context, FloatingBubbleService.class);
        intent.setAction(ACTION_START_MONITOR);
        intent.putExtra(EXTRA_SHOW_BUBBLE, showBubbleOverlay && bubbleOn && canOverlay);
        if (dataJson != null) {
            intent.putExtra(EXTRA_DATA, dataJson);
        }
        startCompat(context, intent);
    }

    public static void stop(Context context) {
        try {
            Intent intent = new Intent(context, FloatingBubbleService.class);
            intent.setAction(ACTION_HIDE);
            context.stopService(intent);
        } catch (Exception ignored) {}
    }

    public static void stopAlarm(Context context) {
        Intent intent = new Intent(context, FloatingBubbleService.class);
        intent.setAction(ACTION_STOP_ALARM);
        startCompat(context, intent);
    }

    private static void startCompat(Context context, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels();
        promoteToForeground(buildOngoingNotification());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_HIDE.equals(action)) {
            stopAlarmLoopAndClear();
            BubbleController.getInstance(this).hide();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_STOP_ALARM.equals(action)) {
            stopAlarmLoopAndClear();
            SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean hasTimers = sp.getBoolean("has_active_timers", false);
            boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
            boolean bubbleOn = sp.getBoolean("bubble_enabled", true);
            if (!hasTimers && !(bubbleOn && canOverlay)) {
                stopForegroundCompat();
                stopSelf();
                return START_NOT_STICKY;
            }
            promoteToForeground(buildOngoingNotification());
            return START_STICKY;
        }

        if (ACTION_TRIGGER_ALARM.equals(action)) {
            promoteToForeground(buildOngoingNotification());
            handleAlarmTrigger(intent);
            return START_STICKY;
        }

        promoteToForeground(buildOngoingNotification());
        boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
        SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean wantBubble = (intent == null || intent.getBooleanExtra(EXTRA_SHOW_BUBBLE, true))
                && sp.getBoolean("bubble_enabled", true) && canOverlay;

        String data = intent != null ? intent.getStringExtra(EXTRA_DATA) : null;
        if (wantBubble) {
            if (data != null) {
                BubbleController.getInstance(this).show(data);
            } else {
                BubbleController.getInstance(this).showLast();
            }
        } else {
            if (data != null) {
                BubbleController.getInstance(this).setSnapshot(data);
            }
            BubbleController.getInstance(this).hide();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopAlarmLoopAndClear();
        BubbleController.getInstance(this).hide();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void handleAlarmTrigger(Intent intent) {
        String title = intent != null ? intent.getStringExtra("title") : null;
        String body = intent != null ? intent.getStringExtra("body") : null;
        String soundUri = intent != null ? intent.getStringExtra("soundUri") : null;
        String stationId = intent != null ? intent.getStringExtra("stationId") : null;
        String actId = intent != null ? intent.getStringExtra("actId") : null;
        boolean soundOn = intent == null || intent.getBooleanExtra("soundOn", true);

        if (title == null || title.isEmpty()) title = "PlusZone Timer";
        if (body == null || body.isEmpty()) body = "Time is up";

        postUrgentAlarmNotification(title, body, stationId, actId);
        if (stationId != null && !stationId.isEmpty()) {
            BubbleController.getInstance(this).markStationAlarm(stationId);
        }
        if (soundOn) {
            startAlarmLoop(soundUri);
        }
        startVibrationLoop();
    }

    private void startAlarmLoop(String uriStr) {
        stopMediaPlayer();
        alarmRinging = true;
        handler.removeCallbacks(safetyStopRunnable);
        handler.postDelayed(safetyStopRunnable, 180000L);

        Uri chosen = null;
        try {
            if (uriStr != null && !uriStr.isEmpty()) chosen = Uri.parse(uriStr);
        } catch (Exception ignored) {}
        if (chosen == null) chosen = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (chosen == null) chosen = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

        if (tryStartMediaPlayer(chosen)) return;
        try {
            int rawResId = getResources().getIdentifier("alarm", "raw", getPackageName());
            if (rawResId != 0) {
                Uri rawUri = Uri.parse("android.resource://" + getPackageName() + "/" + rawResId);
                tryStartMediaPlayer(rawUri);
            }
        } catch (Exception ignored) {}
    }

    private boolean tryStartMediaPlayer(Uri uri) {
        if (uri == null) return false;
        MediaPlayer mp = null;
        try {
            mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            mp.setDataSource(this, uri);
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            alarmPlayer = mp;
            return true;
        } catch (Exception ignored) {
            if (mp != null) {
                try { mp.release(); } catch (Exception ignored2) {}
            }
            return false;
        }
    }

    private void stopMediaPlayer() {
        if (alarmPlayer != null) {
            try {
                if (alarmPlayer.isPlaying()) alarmPlayer.stop();
            } catch (Exception ignored) {}
            try {
                alarmPlayer.release();
            } catch (Exception ignored) {}
            alarmPlayer = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void startVibrationLoop() {
        try {
            Vibrator vib = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vib == null || !vib.hasVibrator()) return;
            long[] pattern = new long[]{0, 450, 200, 450, 250};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                vib.vibrate(VibrationEffect.createWaveform(pattern, 0), attrs);
            } else {
                vib.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void stopVibration() {
        try {
            Vibrator vib = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vib != null) vib.cancel();
        } catch (Exception ignored) {}
    }

    private void stopAlarmLoopAndClear() {
        alarmRinging = false;
        handler.removeCallbacks(safetyStopRunnable);
        stopMediaPlayer();
        stopVibration();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ALARM_NOTIFICATION_ID);
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Active Timer & Floating Bubble",
                        NotificationManager.IMPORTANCE_LOW
                );
                ch.setShowBadge(false);
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }
            if (nm.getNotificationChannel(URGENT_CHANNEL_ID) == null) {
                NotificationChannel uch = new NotificationChannel(
                        URGENT_CHANNEL_ID,
                        "Urgent Timer Alarms",
                        NotificationManager.IMPORTANCE_HIGH
                );
                uch.enableVibration(true);
                uch.setVibrationPattern(new long[]{0, 450, 200, 450, 200, 450});
                uch.setSound(null, null); // MediaPlayer handles continuous USAGE_ALARM audio loop
                nm.createNotificationChannel(uch);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void postUrgentAlarmNotification(String title, String body, String stationId, String actId) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent openPi = PendingIntent.getActivity(this, ALARM_NOTIFICATION_ID, openIntent, piFlags);

        Intent stopIntent = new Intent(this, AlarmReceiver.class);
        stopIntent.setAction(AlarmReceiver.ACTION_STOP_ALARM);
        if (stationId != null) stopIntent.putExtra("stationId", stationId);
        if (actId != null) stopIntent.putExtra("actId", actId);
        PendingIntent stopPi = PendingIntent.getBroadcast(this, ALARM_NOTIFICATION_ID + 1, stopIntent, piFlags);

        int iconRes = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.ic_lock_idle_alarm;

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, URGENT_CHANNEL_ID)
                : new Notification.Builder(this);

        nb.setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(iconRes)
                .setOngoing(true)
                .setAutoCancel(false)
                .setCategory(Notification.CATEGORY_ALARM)
                .setContentIntent(openPi)
                .addAction(android.R.drawable.ic_media_pause, "Stop alarm", stopPi);

        nm.notify(ALARM_NOTIFICATION_ID, nb.build());
    }

    @SuppressWarnings("deprecation")
    private Notification buildOngoingNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean hasTimers = sp.getBoolean("has_active_timers", false);
        String bodyText = hasTimers
                ? "Monitoring timers in background \u2014 alarm will ring when time's up"
                : "Floating + button active over other apps";

        int iconRes = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.ic_input_add;

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder.setContentTitle("PlusZone Game Counter")
                .setContentText(bodyText)
                .setSmallIcon(iconRes)
                .setOngoing(true)
                .setContentIntent(pi);

        return builder.build();
    }

    private void promoteToForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }
}
