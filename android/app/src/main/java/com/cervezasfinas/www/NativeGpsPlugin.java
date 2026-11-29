package com.cervezasfinas.www;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "NativeGps",
    permissions = {
        @Permission(
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            },
            alias = "location"
        )
    }
)
public class NativeGpsPlugin extends Plugin {

    private LocationListener continuousListener = null;
    private Location lastFix = null;
    private int lastSatellitesVisible = 0;
    private int lastSatellitesUsed = 0;
    private GnssStatus.Callback gnssCallback = null;

    private boolean hasLocationPermission() {
        Context ctx = getContext();
        if (ctx == null) return false;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject locationToJS(Location loc, String providerOverride) {
        JSObject coords = new JSObject();
        coords.put("latitude", loc.getLatitude());
        coords.put("longitude", loc.getLongitude());
        coords.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : 50.0);
        coords.put("altitude", loc.hasAltitude() ? loc.getAltitude() : 0.0);
        coords.put("speed", loc.hasSpeed() ? loc.getSpeed() : 0.0);
        coords.put("heading", loc.hasBearing() ? loc.getBearing() : 0.0);

        JSObject res = new JSObject();
        res.put("timestamp", loc.getTime());
        res.put("provider", providerOverride != null ? providerOverride : loc.getProvider());
        res.put("satellitesVisible", lastSatellitesVisible);
        res.put("satellitesUsed", lastSatellitesUsed);
        res.put("coords", coords);
        return res;
    }

    private boolean isValidLoc(Location loc) {
        if (loc == null) return false;
        double lat = loc.getLatitude();
        double lng = loc.getLongitude();
        return !Double.isNaN(lat) && !Double.isNaN(lng) && (lat != 0.0 || lng != 0.0);
    }

    @SuppressLint("MissingPermission")
    private void ensureGnssStatusMonitor(LocationManager lm) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N || lm == null || gnssCallback != null) {
            return;
        }
        try {
            gnssCallback = new GnssStatus.Callback() {
                @Override
                public void onSatelliteStatusChanged(@NonNull GnssStatus status) {
                    int total = status.getSatelliteCount();
                    int used = 0;
                    for (int i = 0; i < total; i++) {
                        if (status.usedInFix(i)) {
                            used++;
                        }
                    }
                    lastSatellitesVisible = total;
                    lastSatellitesUsed = used;
                }
            };
            lm.registerGnssStatusCallback(gnssCallback, new Handler(Looper.getMainLooper()));
        } catch (Exception ignored) {
            gnssCallback = null;
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        boolean hasGpsHardware = ctx != null && ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS);
        boolean gpsProviderEnabled = false;
        boolean networkProviderEnabled = false;
        long lastGpsAgeMs = -1;

        if (lm != null) {
            try { gpsProviderEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
            try { networkProviderEnabled = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) {}
            if (hasLocationPermission()) {
                ensureGnssStatusMonitor(lm);
                try {
                    Location l = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                    if (isValidLoc(l)) {
                        lastGpsAgeMs = Math.max(0L, System.currentTimeMillis() - l.getTime());
                    }
                } catch (Exception ignored) {}
            }
        }

        JSObject out = new JSObject();
        out.put("hasGpsHardware", hasGpsHardware);
        out.put("gpsProviderEnabled", gpsProviderEnabled);
        out.put("networkProviderEnabled", networkProviderEnabled);
        out.put("hasPermission", hasLocationPermission());
        out.put("satellitesVisible", lastSatellitesVisible);
        out.put("satellitesUsed", lastSatellitesUsed);
        out.put("lastGpsAgeMs", lastGpsAgeMs);
        call.resolve(out);
    }

    @PluginMethod
    public void getHardwareLocation(PluginCall call) {
        if (!hasLocationPermission()) {
            requestPermissionForAlias("location", call, "hardwareLocationPermissionCallback");
            return;
        }
        fetchHardwareLocationInternal(call);
    }

    @PermissionCallback
    private void hardwareLocationPermissionCallback(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED || hasLocationPermission()) {
            fetchHardwareLocationInternal(call);
        } else {
            call.reject("PERMISSION_DENIED");
        }
    }

    @SuppressLint("MissingPermission")
    private void fetchHardwareLocationInternal(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("CONTEXT_UNAVAILABLE");
            return;
        }

        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("LOCATION_MANAGER_UNAVAILABLE");
            return;
        }

        final boolean hasGpsHardware = ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS);
        boolean tmpGpsEnabled = false;
        boolean tmpNetEnabled = false;
        try { tmpGpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
        try { tmpNetEnabled = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) {}
        final boolean gpsEnabled = tmpGpsEnabled;
        final boolean netEnabled = tmpNetEnabled;

        if (!gpsEnabled && !netEnabled) {
            call.reject("LOCATION_DISABLED");
            return;
        }

        ensureGnssStatusMonitor(lm);

        long maxAgeMs = call.getInt("maxAgeMs", 180000);
        long timeoutMs = call.getInt("timeoutMs", 20000);
        long now = System.currentTimeMillis();

        // 1. Revisar caché nativa directa de Android (GPS físico, Passive y última de red)
        Location bestRecent = null;
        String[] providers = new String[]{
            LocationManager.GPS_PROVIDER,
            LocationManager.PASSIVE_PROVIDER,
            LocationManager.NETWORK_PROVIDER
        };
        for (String p : providers) {
            try {
                Location candidate = lm.getLastKnownLocation(p);
                if (isValidLoc(candidate)) {
                    long age = now - candidate.getTime();
                    if (age <= maxAgeMs) {
                        if (bestRecent == null || candidate.getTime() > bestRecent.getTime()) {
                            bestRecent = candidate;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        if (isValidLoc(lastFix) && (now - lastFix.getTime()) <= maxAgeMs) {
            if (bestRecent == null || lastFix.getTime() > bestRecent.getTime()) {
                bestRecent = lastFix;
            }
        }

        if (bestRecent != null) {
            call.resolve(locationToJS(bestRecent, bestRecent.getProvider()));
            return;
        }

        if (!hasGpsHardware && !netEnabled) {
            call.reject("NO_GPS_HARDWARE");
            return;
        }

        // 2. Escuchar directamente el chip GPS físico (bypassea Google Play Services FusedLocation)
        Handler mainHandler = new Handler(Looper.getMainLooper());
        final boolean[] settled = {false};
        final LocationListener[] activeListenerRef = {null};

        Runnable timeoutTask = () -> {
            if (settled[0]) return;
            settled[0] = true;
            if (activeListenerRef[0] != null) {
                try { lm.removeUpdates(activeListenerRef[0]); } catch (Exception ignored) {}
            }
            // Último intento con getLastKnownLocation GPS aunque tenga > maxAgeMs (hasta 45 min)
            try {
                Location fallbackGps = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (isValidLoc(fallbackGps) && (System.currentTimeMillis() - fallbackGps.getTime()) <= 45 * 60 * 1000L) {
                    call.resolve(locationToJS(fallbackGps, "gps_cached"));
                    return;
                }
            } catch (Exception ignored) {}

            if (!hasGpsHardware) {
                call.reject("NO_GPS_HARDWARE");
            } else {
                call.reject("TIMEOUT_NO_SATELLITES:visibles=" + lastSatellitesVisible + ",usados=" + lastSatellitesUsed);
            }
        };

        LocationListener oneShotListener = new LocationListener() {
            @Override
            public void onLocationChanged(@NonNull Location location) {
                if (settled[0] || !isValidLoc(location)) return;
                settled[0] = true;
                mainHandler.removeCallbacks(timeoutTask);
                lastFix = location;
                try { lm.removeUpdates(this); } catch (Exception ignored) {}
                call.resolve(locationToJS(location, location.getProvider()));
            }

            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(@NonNull String provider) {}
            @Override public void onProviderDisabled(@NonNull String provider) {}
        };
        activeListenerRef[0] = oneShotListener;

        mainHandler.post(() -> {
            try {
                if (gpsEnabled) {
                    lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, oneShotListener, Looper.getMainLooper());
                }
                if (netEnabled) {
                    lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 1000L, 0f, oneShotListener, Looper.getMainLooper());
                }
                if (!gpsEnabled) {
                    lm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 1000L, 0f, oneShotListener, Looper.getMainLooper());
                }
                mainHandler.postDelayed(timeoutTask, timeoutMs);
            } catch (Exception e) {
                if (!settled[0]) {
                    settled[0] = true;
                    mainHandler.removeCallbacks(timeoutTask);
                    call.reject("HARDWARE_GPS_ERROR: " + e.getMessage());
                }
            }
        });
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void startHardwareWatch(PluginCall call) {
        if (!hasLocationPermission()) {
            call.resolve(new JSObject().put("started", false).put("reason", "NO_PERMISSION"));
            return;
        }
        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        if (lm == null) {
            call.resolve(new JSObject().put("started", false).put("reason", "NO_LOCATION_MANAGER"));
            return;
        }

        ensureGnssStatusMonitor(lm);

        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (continuousListener != null) {
                    lm.removeUpdates(continuousListener);
                    continuousListener = null;
                }
                continuousListener = new LocationListener() {
                    @Override
                    public void onLocationChanged(@NonNull Location location) {
                        if (!isValidLoc(location)) return;
                        lastFix = location;
                        notifyListeners("nativeLocation", locationToJS(location, location.getProvider()));
                    }
                    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
                    @Override public void onProviderEnabled(@NonNull String provider) {}
                    @Override public void onProviderDisabled(@NonNull String provider) {}
                };

                boolean gpsEnabled = false;
                try { gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
                if (gpsEnabled) {
                    lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5000L, 5f, continuousListener, Looper.getMainLooper());
                }
                try {
                    if (lm.isProviderEnabled(LocationManager.PASSIVE_PROVIDER)) {
                        lm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 5000L, 5f, continuousListener, Looper.getMainLooper());
                    }
                } catch (Exception ignored) {}

                call.resolve(new JSObject().put("started", true).put("gpsEnabled", gpsEnabled));
            } catch (Exception e) {
                call.resolve(new JSObject().put("started", false).put("reason", e.getMessage()));
            }
        });
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void stopHardwareWatch(PluginCall call) {
        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        if (lm != null) {
            if (continuousListener != null) {
                try { lm.removeUpdates(continuousListener); } catch (Exception ignored) {}
                continuousListener = null;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && gnssCallback != null) {
                try { lm.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
                gnssCallback = null;
            }
        }
        call.resolve();
    }

    @Override
    @SuppressLint("MissingPermission")
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        if (lm != null) {
            if (continuousListener != null) {
                try { lm.removeUpdates(continuousListener); } catch (Exception ignored) {}
                continuousListener = null;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && gnssCallback != null) {
                try { lm.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
                gnssCallback = null;
            }
        }
    }
}
