package com.pluszone.gamecounter;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

public class AlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_ALARM_FIRE = "com.pluszone.gamecounter.action.ALARM_FIRE";
    public static final String ACTION_STOP_ALARM = "com.pluszone.gamecounter.action.STOP_ALARM_BROADCAST";
    private static final String FALLBACK_CHANNEL = "pz_alarm_urgent";
    private static final int FALLBACK_NOTIF_ID = 4402;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();

        if (ACTION_STOP_ALARM.equals(action)) {
            String stationId = intent.getStringExtra("stationId");
            String actId = intent.getStringExtra("actId");
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(FALLBACK_NOTIF_ID);
            dispatchToService(context, "com.pluszone.gamecounter.action.STOP_ALARM", intent);
            dispatchStopPlugin(context, stationId, actId);
            return;
        }

        if (ACTION_ALARM_FIRE.equals(action)) {
            acquireShortWakeLock(context);
            boolean startedService = dispatchToService(context, "com.pluszone.gamecounter.action.TRIGGER_ALARM", intent);
            if (!startedService) {
                postFallbackNotification(context, intent);
            }
        }
    }

    private void acquireShortWakeLock(Context ctx) {
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "pluszone:AlarmReceiverWakeLock"
                );
                wl.setReferenceCounted(false);
                wl.acquire(10000L);
            }
        } catch (Exception ignored) {}
    }

    private boolean dispatchToService(Context context, String serviceAction, Intent src) {
        try {
            Class<?> svcCls = Class.forName("com.pluszone.gamecounter.FloatingBubbleService");
            Intent svc = new Intent(context, svcCls);
            svc.setAction(serviceAction);
            if (src.getExtras() != null) {
                svc.putExtras(src.getExtras());
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc);
            } else {
                context.startService(svc);
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void dispatchStopPlugin(Context context, String stationId, String actId) {
        try {
            Class<?> pluginCls = Class.forName("com.pluszone.gamecounter.FloatingBubblePlugin");
            java.lang.reflect.Method m = pluginCls.getMethod(
                    "dispatchAction", Context.class, String.class, String.class, String.class, Object.class);
            m.invoke(null, context, "stop", stationId == null ? "" : stationId, actId == null ? "" : actId, null);
        } catch (Throwable ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void postFallbackNotification(Context ctx, Intent intent) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        if (title == null || title.isEmpty()) title = "PlusZone Timer";
        if (body == null || body.isEmpty()) body = "Time is up";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(FALLBACK_CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(
                    FALLBACK_CHANNEL,
                    "Urgent Timer Alarms",
                    NotificationManager.IMPORTANCE_HIGH
            );
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 450, 200, 450, 200, 450});
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (soundUri != null) {
                ch.setSound(soundUri, new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
            }
            nm.createNotificationChannel(ch);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(ctx, 4402, openIntent, piFlags);

        Intent stopIntent = new Intent(ctx, AlarmReceiver.class);
        stopIntent.setAction(ACTION_STOP_ALARM);
        PendingIntent stopPi = PendingIntent.getBroadcast(ctx, 4403, stopIntent, piFlags);

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(ctx, FALLBACK_CHANNEL)
                : new Notification.Builder(ctx);
        nb.setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(ctx.getApplicationInfo().icon != 0 ? ctx.getApplicationInfo().icon : android.R.drawable.ic_lock_idle_alarm)
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(android.R.drawable.ic_media_pause, "Stop alarm", stopPi);

        nm.notify(FALLBACK_NOTIF_ID, nb.build());
    }
}
