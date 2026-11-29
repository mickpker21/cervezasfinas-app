// src/lib/offlineMapService.js
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { PMTiles } from 'pmtiles';
import { logger } from './logger';

export const OFFLINE_MAPS_BASE_URL =
  import.meta.env.VITE_OFFLINE_MAPS_URL || 'https://cervezasfinas.com/maps';
export const OFFLINE_MAPS_MANIFEST_URL = `${OFFLINE_MAPS_BASE_URL}/manifest.json`;

const STORAGE_KEY = 'cf_offline_pmtiles_v1';

const OfflineMapNative = Capacitor.isNativePlatform() ? registerPlugin('OfflineMap') : null;

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

class NativePMTilesSource {
  constructor(relativePath, version = 1) {
    this.relativePath = relativePath;
    this.version = version;
  }

  getKey() {
    return `native-pmtiles://${this.relativePath}?v=${this.version}`;
  }

  async getBytes(offset, length) {
    const res = await OfflineMapNative.readRange({
      relativePath: this.relativePath,
      offset: Number(offset),
      length: Number(length),
    });
    const buffer = res?.data ? base64ToArrayBuffer(res.data) : new ArrayBuffer(0);
    return { data: buffer };
  }
}

export function getInstalledOfflineMaps() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveInstalledOfflineMaps(map) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function extractClientLatLng(client) {
  if (!client) return null;
  let coords = client.coords ?? client;
  if (typeof coords === 'string') {
    try {
      coords = JSON.parse(coords);
    } catch {
      const sep = coords.includes(',') ? ',' : coords.includes(';') ? ';' : null;
      if (sep) {
        const [a, b] = coords.split(sep).map(Number);
        if (Number.isFinite(a) && Number.isFinite(b) && !(a === 0 && b === 0)) {
          return { lat: a, lng: b };
        }
      }
      return null;
    }
  }
  if (Array.isArray(coords) && coords.length >= 2) {
    const lat = Number(coords[0]);
    const lng = Number(coords[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
      return { lat, lng };
    }
  }
  if (typeof coords === 'object') {
    const lat = Number(coords.lat ?? coords.latitude ?? coords.latitud ?? coords.Lat);
    const lng = Number(coords.lng ?? coords.longitude ?? coords.longitud ?? coords.Lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
      return { lat, lng };
    }
  }
  return null;
}

function pointInBbox(lat, lng, bbox, padDeg = 0.05) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return true;
  const [minLng, minLat, maxLng, maxLat] = bbox.map(Number);
  return (
    lng >= minLng - padDeg &&
    lng <= maxLng + padDeg &&
    lat >= minLat - padDeg &&
    lat <= maxLat + padDeg
  );
}

/**
 * Consulta el manifest.json alojado en https://cervezasfinas.com/maps/manifest.json
 */
export async function fetchOfflineMapsManifest() {
  const resp = await fetch(`${OFFLINE_MAPS_MANIFEST_URL}?t=${Date.now()}`, {
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} al consultar catálogo de mapas`);
  }
  const data = await resp.json();
  return Array.isArray(data?.regions) ? data.regions : [];
}

/**
 * Determina qué regiones PMTiles necesita la tablet según las coordenadas de sus clientes.
 */
export function detectNeededRegions(clients = [], regions = []) {
  if (!regions.length) return [];
  const points = (clients || []).map(extractClientLatLng).filter(Boolean);
  if (points.length === 0) return regions;

  const matched = regions.filter((region) => {
    if (!Array.isArray(region.bbox) || region.bbox.length !== 4) return true;
    return points.some((pt) => pointInBbox(pt.lat, pt.lng, region.bbox));
  });

  return matched.length > 0 ? matched : regions;
}

/**
 * Verifica si una región ya está descargada en la tablet y coincide con la versión actual.
 */
export async function isRegionUpToDate(region) {
  if (!region?.id || !region?.file) return false;
  const installed = getInstalledOfflineMaps()[region.id];
  if (!installed || Number(installed.version || 0) < Number(region.version || 1)) {
    return false;
  }

  if (OfflineMapNative && Capacitor.isNativePlatform()) {
    try {
      const info = await OfflineMapNative.fileInfo({ relativePath: region.file });
      if (!info?.exists || !info?.sizeBytes) return false;
      if (region.sizeBytes && info.sizeBytes < Math.floor(region.sizeBytes * 0.9)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Descarga una región .pmtiles al almacenamiento interno de la tablet usando el plugin nativo.
 */
export async function downloadOfflineMapRegion(region, onProgress = null) {
  if (!OfflineMapNative || !Capacitor.isNativePlatform()) {
    throw new Error('La descarga local de archivos PMTiles aplica únicamente en la app Android.');
  }

  const fileUrl = region.url || `${OFFLINE_MAPS_BASE_URL}/${region.file}`;
  let sub = null;
  try {
    if (typeof onProgress === 'function') {
      sub = await OfflineMapNative.addListener('offlineMapProgress', (ev) => {
        if (ev?.regionId === region.id) {
          onProgress(ev);
        }
      });
    }

    const result = await OfflineMapNative.downloadFile({
      url: fileUrl,
      relativePath: region.file,
      regionId: region.id,
    });

    const current = getInstalledOfflineMaps();
    current[region.id] = {
      id: region.id,
      name: region.name || region.id,
      file: region.file,
      version: Number(region.version || 1),
      sizeBytes: Number(result?.sizeBytes || region.sizeBytes || 0),
      bbox: region.bbox || null,
      downloadedAt: new Date().toISOString(),
    };
    saveInstalledOfflineMaps(current);
    return current[region.id];
  } finally {
    if (sub) {
      sub.remove().catch(() => {});
    }
  }
}

export async function removeOfflineMapRegion(regionId) {
  const current = getInstalledOfflineMaps();
  const entry = current[regionId];
  if (entry?.file && OfflineMapNative && Capacitor.isNativePlatform()) {
    await OfflineMapNative.deleteFile({ relativePath: entry.file }).catch(() => {});
  }
  delete current[regionId];
  saveInstalledOfflineMaps(current);
}

/**
 * Sincroniza automáticamente los mapas PMTiles necesarios para los clientes del usuario.
 * - Solo descarga en Wi-Fi (si requireWifi=true).
 * - Si ya existe la versión actual en disco, la omite sin descargar nada.
 */
export async function syncOfflineMapsForClients(clients = [], { requireWifi = true } = {}) {
  if (!OfflineMapNative || !Capacitor.isNativePlatform()) {
    return { skipped: true, reason: 'not-native' };
  }

  if (requireWifi) {
    try {
      const status = await Network.getStatus();
      if (!status.connected || status.connectionType !== 'wifi') {
        logger.info('SYNC', 'PMTiles sync skipped (requires Wi-Fi)', {
          connectionType: status.connectionType,
        });
        return { skipped: true, reason: 'no-wifi' };
      }
    } catch {
      // Si falla la consulta de red, continuar con precaución
    }
  }

  try {
    const regions = await fetchOfflineMapsManifest();
    if (!regions.length) return { skipped: true, reason: 'empty-manifest' };

    const needed = detectNeededRegions(clients, regions);
    let downloadedCount = 0;
    let upToDateCount = 0;

    for (const region of needed) {
      const ready = await isRegionUpToDate(region);
      if (ready) {
        upToDateCount++;
        continue;
      }
      await downloadOfflineMapRegion(region);
      downloadedCount++;
    }

    logger.info('SYNC', 'PMTiles offline sync finished', {
      downloadedCount,
      upToDateCount,
    });
    return { skipped: false, downloadedCount, upToDateCount };
  } catch (err) {
    logger.warn('SYNC', 'PMTiles manifest/download unavailable', { error: err?.message });
    return { skipped: true, reason: err?.message || 'error' };
  }
}

const pmtilesCache = new Map();

/**
 * Devuelve una instancia PMTiles lista para protomaps-leaflet si existe un mapa descargado en la tablet.
 */
export async function getLocalPMTilesForCoord(lat = null, lng = null) {
  if (!OfflineMapNative || !Capacitor.isNativePlatform()) return null;

  const installedList = Object.values(getInstalledOfflineMaps());
  if (!installedList.length) return null;

  let chosen = null;
  if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    chosen = installedList.find((r) => pointInBbox(Number(lat), Number(lng), r.bbox, 0.2));
  }
  if (!chosen) {
    chosen = installedList[0];
  }
  if (!chosen?.file) return null;

  try {
    const info = await OfflineMapNative.fileInfo({ relativePath: chosen.file });
    if (!info?.exists) return null;

    const cacheKey = `${chosen.file}@${chosen.version || 1}`;
    if (!pmtilesCache.has(cacheKey)) {
      const source = new NativePMTilesSource(chosen.file, chosen.version || 1);
      pmtilesCache.set(cacheKey, new PMTiles(source));
    }
    return {
      pmtiles: pmtilesCache.get(cacheKey),
      region: chosen,
    };
  } catch {
    return null;
  }
}
