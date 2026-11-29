package com.cervezasfinas.www;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.community.database.sqlite.CapacitorSQLitePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CapacitorSQLitePlugin.class);
        registerPlugin(WallpaperPlugin.class);
        registerPlugin(DirectCallPlugin.class);
        registerPlugin(NativeGpsPlugin.class);
        registerPlugin(OfflineMapPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
