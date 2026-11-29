import React, { useEffect, useState } from 'react';
import { TileLayer, useMap } from 'react-leaflet';
import { leafletLayer } from 'protomaps-leaflet';
import { getLocalPMTilesForCoord } from '@/lib/offlineMapService';

/**
 * Capa de mapa inteligente para react-leaflet:
 * - En tablets Android con mapa .pmtiles descargado, renderiza vectores locales 100% offline.
 * - En web/PC o sin archivo local, usa OpenStreetMap estándar.
 */
const SmartTileLayer = ({ centerLat = null, centerLng = null, flavor = 'light' }) => {
    const map = useMap();
    const [usingLocalOffline, setUsingLocalOffline] = useState(false);

    useEffect(() => {
        let cancelled = false;
        let activeLayer = null;

        const attachLocalIfAvailable = async () => {
            try {
                const found = await getLocalPMTilesForCoord(centerLat, centerLng);
                if (cancelled || !found?.pmtiles || !map) {
                    if (!cancelled) setUsingLocalOffline(false);
                    return;
                }

                activeLayer = leafletLayer({
                    url: found.pmtiles,
                    flavor,
                    lang: 'es',
                    maxDataZoom: 15,
                    attribution: '&copy; OpenStreetMap contributors (Offline)',
                });
                activeLayer.addTo(map);
                setUsingLocalOffline(true);
            } catch (err) {
                console.warn('[SmartTileLayer] Fallback a OSM online:', err?.message);
                if (!cancelled) setUsingLocalOffline(false);
            }
        };

        attachLocalIfAvailable();

        return () => {
            cancelled = true;
            if (activeLayer && map) {
                try {
                    map.removeLayer(activeLayer);
                } catch {
                    // ignore if map already unmounted
                }
            }
        };
    }, [map, centerLat, centerLng, flavor]);

    if (usingLocalOffline) {
        return null;
    }

    return (
        <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
    );
};

export default SmartTileLayer;
