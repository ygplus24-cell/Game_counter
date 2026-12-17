package com.pluszone.gamecounter;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class AlarmScheduler {
    private static final String PREFS = "pz_native_alarms";
    private static final String KEY_IDS = "scheduled_ids";

    private static int pendingFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return flags;
    }

    public static void cancelAll(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = sp.getString(KEY_IDS, "[]");
        if (am != null) {
            try {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    int id = arr.optInt(i, 0);
                    if (id == 0) continue;
                    Intent intent = new Intent(ctx, AlarmReceiver.class);
                    intent.setAction(AlarmReceiver.ACTION_ALARM_FIRE);
                    PendingIntent pi = PendingIntent.getBroadcast(
                            ctx, id, intent, pendingFlags());
                    am.cancel(pi);
                    pi.cancel();
                }
            } catch (Exception ignored) {}
        }
        sp.edit().putString(KEY_IDS, "[]").apply();
    }

    public static void sync(Context ctx, String alertsJson, String soundUri, boolean soundOn) {
        cancelAll(ctx);
        if (alertsJson == null || alertsJson.isEmpty()) return;

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        List<Integer> scheduledIds = new ArrayList<>();
        long now = System.currentTimeMillis();

        try {
            JSONArray arr = new JSONArray(alertsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", (obj.optString("key", "alarm") + i).hashCode());
                long triggerAt = obj.optLong("triggerAt", 0);
                if (triggerAt <= now) triggerAt = now + 500;

                Intent intent = new Intent(ctx, AlarmReceiver.class);
                intent.setAction(AlarmReceiver.ACTION_ALARM_FIRE);
                intent.putExtra("id", id);
                intent.putExtra("key", obj.optString("key", ""));
                intent.putExtra("sessionId", obj.optString("sessionId", ""));
                intent.putExtra("itemKey", obj.optString("itemKey", ""));
                intent.putExtra("stationId", obj.optString("stationId", ""));
                intent.putExtra("actId", obj.optString("actId", ""));
                intent.putExtra("title", obj.optString("title", "PlusZone Timer"));
                intent.putExtra("body", obj.optString("body", "Time is up"));
                intent.putExtra("soundUri", soundUri == null ? "" : soundUri);
                intent.putExtra("soundOn", soundOn);

                PendingIntent pi = PendingIntent.getBroadcast(ctx, id, intent, pendingFlags());

                Intent showIntent = new Intent(ctx, MainActivity.class);
                showIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent showPi = PendingIntent.getActivity(ctx, id + 1, showIntent, pendingFlags());

                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(triggerAt, showPi);
                        am.setAlarmClock(info, pi);
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                        am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                    } else {
                        am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                    }
                    scheduledIds.add(id);
                } catch (SecurityException secEx) {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                        } else {
                            am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                        }
                        scheduledIds.add(id);
                    } catch (Exception ignored) {}
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}

        JSONArray saved = new JSONArray();
        for (Integer id : scheduledIds) saved.put(id);
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_IDS, saved.toString()).apply();
    }
}
