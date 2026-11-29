package com.cervezasfinas.www;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Plugin nativo para descarga y lectura aleatoria (Range O(1)) de archivos PMTiles offline
 * sin cargar archivos grandes en la memoria RAM del WebView.
 */
@CapacitorPlugin(name = "OfflineMap")
public class OfflineMapPlugin extends Plugin {

    private File resolveSafeMapFile(String relativePath) throws IllegalArgumentException {
        if (relativePath == null || relativePath.trim().isEmpty()) {
            throw new IllegalArgumentException("relativePath es requerido");
        }
        String cleanName = new File(relativePath).getName();
        if (cleanName.isEmpty() || cleanName.contains("..")) {
            throw new IllegalArgumentException("Nombre de archivo inválido");
        }
        File baseDir = new File(getContext().getFilesDir(), "offline-maps");
        if (!baseDir.exists()) {
            baseDir.mkdirs();
        }
        return new File(baseDir, cleanName);
    }

    @PluginMethod
    public void fileInfo(PluginCall call) {
        try {
            String relativePath = call.getString("relativePath");
            File target = resolveSafeMapFile(relativePath);
            JSObject res = new JSObject();
            res.put("exists", target.exists() && target.isFile() && target.length() > 0);
            res.put("sizeBytes", target.exists() ? target.length() : 0);
            res.put("absolutePath", target.getAbsolutePath());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Error consultando archivo offline: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        try {
            String relativePath = call.getString("relativePath");
            File target = resolveSafeMapFile(relativePath);
            boolean deleted = !target.exists() || target.delete();
            JSObject res = new JSObject();
            res.put("deleted", deleted);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Error eliminando archivo offline: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void readRange(PluginCall call) {
        try {
            String relativePath = call.getString("relativePath");
            Long offsetObj = call.getLong("offset", 0L);
            Integer lengthObj = call.getInt("length", 0);
            long offset = offsetObj != null ? offsetObj : 0L;
            int length = lengthObj != null ? lengthObj : 0;

            if (offset < 0 || length <= 0 || length > 8 * 1024 * 1024) {
                call.reject("Rango inválido: offset=" + offset + ", length=" + length);
                return;
            }

            File target = resolveSafeMapFile(relativePath);
            if (!target.exists()) {
                call.reject("Archivo no encontrado: " + relativePath);
                return;
            }

            try (RandomAccessFile raf = new RandomAccessFile(target, "r")) {
                long fileLen = raf.length();
                if (offset >= fileLen) {
                    JSObject empty = new JSObject();
                    empty.put("data", "");
                    empty.put("bytesRead", 0);
                    call.resolve(empty);
                    return;
                }
                int toRead = (int) Math.min(length, fileLen - offset);
                byte[] buffer = new byte[toRead];
                raf.seek(offset);
                raf.readFully(buffer);

                JSObject res = new JSObject();
                res.put("data", Base64.encodeToString(buffer, Base64.NO_WRAP));
                res.put("bytesRead", toRead);
                call.resolve(res);
            }
        } catch (Exception e) {
            call.reject("Error leyendo rango PMTiles: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void downloadFile(PluginCall call) {
        final String urlStr = call.getString("url");
        final String relativePath = call.getString("relativePath");
        final String regionId = call.getString("regionId", relativePath);

        if (urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("url es requerido");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            File tmpFile = null;
            try {
                File target = resolveSafeMapFile(relativePath);
                tmpFile = new File(target.getParentFile(), target.getName() + ".tmp");
                if (tmpFile.exists()) {
                    tmpFile.delete();
                }

                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(true);
                conn.connect();

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("HTTP " + code + " al descargar mapa offline");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                long lastNotifyBytes = 0L;

                try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536);
                     FileOutputStream out = new FileOutputStream(tmpFile)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        if (downloaded - lastNotifyBytes >= 512 * 1024) {
                            lastNotifyBytes = downloaded;
                            JSObject prog = new JSObject();
                            prog.put("regionId", regionId);
                            prog.put("downloadedBytes", downloaded);
                            prog.put("totalBytes", totalBytes);
                            prog.put("percent", totalBytes > 0 ? (int) ((downloaded * 100L) / totalBytes) : -1);
                            notifyListeners("offlineMapProgress", prog);
                        }
                    }
                    out.flush();
                }

                if (target.exists()) {
                    target.delete();
                }
                if (!tmpFile.renameTo(target)) {
                    call.reject("No se pudo guardar el archivo descargado en " + target.getName());
                    return;
                }

                JSObject doneProg = new JSObject();
                doneProg.put("regionId", regionId);
                doneProg.put("downloadedBytes", downloaded);
                doneProg.put("totalBytes", downloaded);
                doneProg.put("percent", 100);
                notifyListeners("offlineMapProgress", doneProg);

                JSObject res = new JSObject();
                res.put("sizeBytes", target.length());
                res.put("absolutePath", target.getAbsolutePath());
                call.resolve(res);
            } catch (Exception e) {
                if (tmpFile != null && tmpFile.exists()) {
                    tmpFile.delete();
                }
                call.reject("Error descargando mapa offline: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }
}
