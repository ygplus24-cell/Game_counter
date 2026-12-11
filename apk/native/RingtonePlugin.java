package com.pluszone.gamecounter;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

@CapacitorPlugin(name = "Ringtone")
public class RingtonePlugin extends Plugin {

    @PluginMethod
    public void pick(PluginCall call) {
        String currentUri = call.getString("currentUri", "");
        Intent intent = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE,
                RingtoneManager.TYPE_RINGTONE | RingtoneManager.TYPE_NOTIFICATION | RingtoneManager.TYPE_ALARM);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Choose alert sound");
        if (currentUri != null && !currentUri.isEmpty()) {
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(currentUri));
        } else {
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI,
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
        }
        startActivityForResult(call, intent, "onRingtonePicked");
    }

    @ActivityCallback
    private void onRingtonePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
        if (uri == null) {
            ret.put("cancelled", false);
            ret.put("uri", "");
            ret.put("title", "Default");
            call.resolve(ret);
            return;
        }
        Ringtone rt = RingtoneManager.getRingtone(getContext(), uri);
        String title = rt != null ? rt.getTitle(getContext()) : "Selected sound";
        ret.put("cancelled", false);
        ret.put("uri", uri.toString());
        ret.put("title", title != null ? title : "Selected sound");
        call.resolve(ret);
    }

    @PluginMethod
    public void ensureChannel(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String channelId = "alarm-" + Integer.toHexString((uriStr == null ? "" : uriStr).hashCode());

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(channelId) == null) {
                NotificationChannel ch = new NotificationChannel(
                        channelId,
                        "Game Timer Alarms",
                        NotificationManager.IMPORTANCE_HIGH
                );
                ch.enableVibration(true);
                ch.setVibrationPattern(new long[]{0, 300, 150, 300, 150, 300});
                Uri soundUri = (uriStr != null && !uriStr.isEmpty())
                        ? Uri.parse(uriStr)
                        : RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                ch.setSound(soundUri, attrs);
                nm.createNotificationChannel(ch);
            }
        }

        JSObject ret = new JSObject();
        ret.put("channelId", channelId);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteOldChannels(PluginCall call) {
        String keep = call.getString("keep", "");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                List<NotificationChannel> list = nm.getNotificationChannels();
                for (NotificationChannel ch : list) {
                    String id = ch.getId();
                    if (id.startsWith("alarm-") && !id.equals(keep)) {
                        nm.deleteNotificationChannel(id);
                    }
                }
            }
        }
        call.resolve();
    }
}
