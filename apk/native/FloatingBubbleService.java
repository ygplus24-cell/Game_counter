package com.pluszone.gamecounter;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;

public class FloatingBubbleService extends Service {
    private static final String CHANNEL_ID = "pz_floating_bubble";
    private static final int NOTIFICATION_ID = 4401;
    public static final String ACTION_SHOW = "com.pluszone.gamecounter.action.SHOW_BUBBLE";
    public static final String ACTION_HIDE = "com.pluszone.gamecounter.action.HIDE_BUBBLE";
    public static final String EXTRA_DATA = "data";

    public static void start(Context context, String dataJson) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            return;
        }
        Intent intent = new Intent(context, FloatingBubbleService.class);
        intent.setAction(ACTION_SHOW);
        if (dataJson != null) {
            intent.putExtra(EXTRA_DATA, dataJson);
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception ignored) {}
    }

    public static void stop(Context context) {
        try {
            Intent intent = new Intent(context, FloatingBubbleService.class);
            intent.setAction(ACTION_HIDE);
            context.stopService(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
        promoteToForeground();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_HIDE.equals(action)) {
            BubbleController.getInstance(this).hide();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        promoteToForeground();
        String data = intent != null ? intent.getStringExtra(EXTRA_DATA) : null;
        if (data != null) {
            BubbleController.getInstance(this).show(data);
        } else {
            BubbleController.getInstance(this).showLast();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        BubbleController.getInstance(this).hide();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Floating Quick Add Bubble",
                        NotificationManager.IMPORTANCE_LOW
                );
                ch.setShowBadge(false);
                ch.enableSound(false);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        int iconRes = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.ic_input_add;

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder.setContentTitle("PlusZone Game Counter")
                .setContentText("Floating + button active over other apps")
                .setSmallIcon(iconRes)
                .setOngoing(true)
                .setContentIntent(pi);

        return builder.build();
    }

    private void promoteToForeground() {
        Notification notification = buildNotification();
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
