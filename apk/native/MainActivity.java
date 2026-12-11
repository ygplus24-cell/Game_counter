package com.pluszone.gamecounter;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RingtonePlugin.class);
        registerPlugin(FloatingBubblePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
