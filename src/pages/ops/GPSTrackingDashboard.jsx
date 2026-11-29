import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/supabaseClient';
import { Helmet } from 'react-helmet-async';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { MapContainer, TileLayer, Marker, Popup, Polyline, CircleMarker, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import {
    MapPin,
    Navigation,
    User,
    Clock,
    Route as RouteIcon,
    Calendar,
    RefreshCw,
    Store,
    Activity,
    Layers,
} from 'lucide-react';
import { getTodayMexico } from '@/lib/dateUtils';

// Fix Leaflet Default Icon issue in React
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

const createCustomIcon = (color) =>
    new L.Icon({
        iconUrl: `https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-${color}.png`,
        shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
        popupAnchor: [1, -34],
        shadowSize: [41, 41],
    });

const USER_TRAIL_COLORS = [
    '#38bdf8', // sky
    '#34d399', // emerald
    '#fbbf24', // amber
    '#f472b6', // pink
    '#a78bfa', // violet
    '#22d3ee', // cyan
    '#fb923c', // orange
    '#a3e635', // lime
];

function calcDistanceKm(lat1, lon1, lat2, lon2) {
    const toRad = (v) => (v * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function FitMapToPoints({ points }) {
    const map = useMap();
    useEffect(() => {
        if (!points || points.length === 0) return;
        const valid = points.filter(
            (p) =>
                Number.isFinite(Number(p.lat)) &&
                Number.isFinite(Number(p.lng)) &&
                !(Number(p.lat) === 0 && Number(p.lng) === 0)
        );
        if (valid.length === 0) return;
        if (valid.length === 1) {
            map.setView([Number(valid[0].lat), Number(valid[0].lng)], 15);
            return;
        }
        const bounds = L.latLngBounds(valid.map((p) => [Number(p.lat), Number(p.lng)]));
        map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
    }, [points, map]);
    return null;
}

const GPSTrackingDashboard = () => {
    const [selectedDate, setSelectedDate] = useState(() => getTodayMexico());
    const [selectedRole, setSelectedRole] = useState('all');
    const [selectedRoute, setSelectedRoute] = useState('all');
    const [selectedUserId, setSelectedUserId] = useState('all');
    const [showTrails, setShowTrails] = useState(true);
    const [showVisits, setShowVisits] = useState(true);
    const [showBreadcrumbs, setShowBreadcrumbs] = useState(true);

    const [profiles, setProfiles] = useState({});
    const [userRoutesMap, setUserRoutesMap] = useState({});
    const [rawLocations, setRawLocations] = useState([]);
    const [dayVisits, setDayVisits] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchTrackingData = useCallback(async () => {
        setLoading(true);
        try {
            // Usar select('*') evita errores 400 si alguna columna opcional (ej. full_name/route) no existe en profiles
            // Nota: PostgrestFilterBuilder es thenable (no Promise nativo), por eso usamos .then(..., fallback) en lugar de .catch()
            const [profilesRes, employeesRes, salesRoutesRes, internalRoutesRes] = await Promise.all([
                supabase.from('profiles').select('*'),
                supabase
                    .from('employees')
                    .select('active_profile_id, full_name, email')
                    .then((res) => res, () => ({ data: [] })),
                supabase
                    .from('supervisor_allowed_sales_routes')
                    .select('supervisor_id, sales_route')
                    .then((res) => res, () => ({ data: [] })),
                supabase
                    .from('supervisor_allowed_routes')
                    .select('supervisor_id, internal_route')
                    .then((res) => res, () => ({ data: [] })),
            ]);

            if (profilesRes.error) {
                console.warn('[GPSTrackingDashboard] profiles select error:', profilesRes.error);
            }

            const empNameByProfileId = {};
            const empNameByEmail = {};
            ((employeesRes && employeesRes.data) || []).forEach((emp) => {
                if (emp?.active_profile_id && emp?.full_name) {
                    empNameByProfileId[emp.active_profile_id] = String(emp.full_name).trim();
                }
                if (emp?.email && emp?.full_name) {
                    empNameByEmail[String(emp.email).toLowerCase().trim()] = String(emp.full_name).trim();
                }
            });

            const routesByUser = {};
            const addRoute = (uid, r) => {
                if (!uid || !r) return;
                const clean = String(r).trim();
                if (!clean) return;
                if (!routesByUser[uid]) routesByUser[uid] = new Set();
                routesByUser[uid].add(clean);
            };

            (salesRoutesRes.data || []).forEach((row) => addRoute(row.supervisor_id, row.sales_route));
            (internalRoutesRes.data || []).forEach((row) => addRoute(row.supervisor_id, row.internal_route));

            const profMap = {};
            (profilesRes.data || []).forEach((p) => {
                const rawRouteStr = p.route || p.ruta || '';
                if (rawRouteStr) {
                    String(rawRouteStr)
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .forEach((r) => addRoute(p.id, r));
                }
                const assignedRoutes = routesByUser[p.id] ? Array.from(routesByUser[p.id]) : [];
                const cleanEmail = p.email ? String(p.email).toLowerCase().trim() : '';
                const resolvedName =
                    (p.name && String(p.name).trim()) ||
                    (empNameByProfileId[p.id] && String(empNameByProfileId[p.id]).trim()) ||
                    (cleanEmail && empNameByEmail[cleanEmail]) ||
                    (p.full_name && String(p.full_name).trim()) ||
                    (p.nombre && String(p.nombre).trim()) ||
                    (p.email && String(p.email).split('@')[0]) ||
                    `Usuario ${String(p.id).slice(0, 6)}`;

                profMap[p.id] = {
                    ...p,
                    displayName: resolvedName,
                    normalizedRole: String(p.role || '').toLowerCase().trim(),
                    routes: assignedRoutes,
                };
            });

            const finalUserRoutesMap = {};
            Object.keys(routesByUser).forEach((uid) => {
                finalUserRoutesMap[uid] = Array.from(routesByUser[uid]);
            });
            setProfiles(profMap);
            setUserRoutesMap(finalUserRoutesMap);

            // Rango horario del día seleccionado (hora de México UTC-6)
            const startIso = `${selectedDate}T00:00:00-06:00`;
            const endIso = `${selectedDate}T23:59:59.999-06:00`;

            const [locRes, visitsRes] = await Promise.all([
                supabase
                    .from('user_locations')
                    .select('*')
                    .gte('timestamp', startIso)
                    .lte('timestamp', endIso)
                    .order('timestamp', { ascending: true })
                    .limit(10000),
                supabase
                    .from('visits')
                    .select('id, user_id, client_id, client_code, business_name, cliente_nombre, ruta, fecha, hora, motivo, notes, lat, lng, photo_fachada, created_at')
                    .eq('fecha', selectedDate)
                    .order('created_at', { ascending: true }),
            ]);

            setRawLocations(locRes.data || []);
            setDayVisits(visitsRes.data || []);
        } catch (error) {
            console.error('Error fetching GPS tracking data:', error);
        } finally {
            setLoading(false);
        }
    }, [selectedDate]);

    useEffect(() => {
        fetchTrackingData();

        const channel = supabase
            .channel('public:user_locations_trail')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_locations' }, (payload) => {
                const newLoc = payload.new;
                if (!newLoc?.timestamp) return;
                const locDateMex = new Date(newLoc.timestamp).toLocaleDateString('en-CA', {
                    timeZone: 'America/Mexico_City',
                });
                if (locDateMex === selectedDate) {
                    setRawLocations((prev) => [...prev, newLoc]);
                }
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [fetchTrackingData, selectedDate]);

    const availableRoutes = useMemo(() => {
        const set = new Set();
        Object.values(userRoutesMap).forEach((arr) => arr.forEach((r) => set.add(r)));
        dayVisits.forEach((v) => {
            if (v.ruta) set.add(String(v.ruta).trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }, [userRoutesMap, dayVisits]);

    const roleMatches = useCallback(
        (roleStr) => {
            if (selectedRole === 'all') return true;
            const r = String(roleStr || '').toLowerCase().trim();
            if (selectedRole === 'asesor-dinamico') {
                return ['asesor-dinamico', 'asesor_dinamico', 'asesor dinamico', 'asesor', 'vendedor'].includes(r);
            }
            if (selectedRole === 'instalador') {
                return ['instalador', 'installer'].includes(r);
            }
            return r === selectedRole;
        },
        [selectedRole]
    );

    const userMatchesRoute = useCallback(
        (userId, visitRoute = null) => {
            if (selectedRoute === 'all') return true;
            const target = String(selectedRoute).trim().toLowerCase();
            if (visitRoute && String(visitRoute).trim().toLowerCase() === target) return true;
            const assigned = userRoutesMap[userId] || profiles[userId]?.routes || [];
            return assigned.some((r) => String(r).trim().toLowerCase() === target);
        },
        [selectedRoute, userRoutesMap, profiles]
    );

    const availableUsers = useMemo(() => {
        const activeIds = new Set([
            ...rawLocations.map((l) => l.user_id),
            ...dayVisits.map((v) => v.user_id),
            ...Object.keys(profiles),
        ]);

        return Array.from(activeIds)
            .map((uid) => profiles[uid])
            .filter(Boolean)
            .filter((p) => roleMatches(p.normalizedRole))
            .filter((p) => {
                if (selectedRoute === 'all') return true;
                const hasVisitOnRoute = dayVisits.some(
                    (v) =>
                        v.user_id === p.id &&
                        String(v.ruta || '').trim().toLowerCase() === String(selectedRoute).trim().toLowerCase()
                );
                return hasVisitOnRoute || userMatchesRoute(p.id);
            })
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
    }, [rawLocations, dayVisits, profiles, roleMatches, selectedRoute, userMatchesRoute]);

    const userTrails = useMemo(() => {
        const byUser = {};

        const ensureUser = (uid) => {
            if (!uid) return null;
            if (!byUser[uid]) {
                const prof = profiles[uid];
                byUser[uid] = {
                    userId: uid,
                    profile: prof || {
                        id: uid,
                        displayName: `Usuario ${String(uid).slice(0, 6)}`,
                        role: 'campo',
                        normalizedRole: 'campo',
                        routes: userRoutesMap[uid] || [],
                    },
                    gpsPoints: [],
                    visits: [],
                };
            }
            return byUser[uid];
        };

        rawLocations.forEach((loc) => {
            const lat = Number(loc.latitude);
            const lng = Number(loc.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
            const bucket = ensureUser(loc.user_id);
            if (!bucket) return;
            bucket.gpsPoints.push({
                id: loc.id || `${loc.user_id}-${loc.timestamp}`,
                lat,
                lng,
                accuracy: Number(loc.accuracy || 0),
                speedKmh: loc.speed && Number(loc.speed) > 0 ? Math.round(Number(loc.speed) * 3.6) : 0,
                timestamp: loc.timestamp,
                timeLabel: new Date(loc.timestamp).toLocaleTimeString('es-MX', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                    timeZone: 'America/Mexico_City',
                }),
                source: 'gps',
            });
        });

        dayVisits.forEach((v) => {
            const bucket = ensureUser(v.user_id);
            if (!bucket) return;
            const lat = Number(v.lat);
            const lng = Number(v.lng);
            const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
            bucket.visits.push({
                ...v,
                lat: hasCoords ? lat : null,
                lng: hasCoords ? lng : null,
                hasCoords,
                clientLabel: v.business_name || v.cliente_nombre || v.client_code || 'Cliente visitado',
                timeLabel:
                    v.hora ||
                    (v.created_at
                        ? new Date(v.created_at).toLocaleTimeString('es-MX', {
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: false,
                              timeZone: 'America/Mexico_City',
                          })
                        : '--:--'),
            });
        });

        return Object.values(byUser)
            .filter((item) => {
                if (selectedUserId !== 'all' && item.userId !== selectedUserId) return false;
                if (!roleMatches(item.profile.normalizedRole)) return false;
                if (selectedRoute !== 'all') {
                    const hasVisitInRoute = item.visits.some(
                        (v) => String(v.ruta || '').trim().toLowerCase() === String(selectedRoute).trim().toLowerCase()
                    );
                    if (!hasVisitInRoute && !userMatchesRoute(item.userId)) return false;
                }
                return item.gpsPoints.length > 0 || item.visits.some((v) => v.hasCoords);
            })
            .map((item, idx) => {
                const combinedChronological = [
                    ...item.gpsPoints.map((p) => ({
                        ...p,
                        sortTime: new Date(p.timestamp).getTime() || 0,
                    })),
                    ...item.visits
                        .filter((v) => v.hasCoords)
                        .map((v) => ({
                            id: `visit-pt-${v.id}`,
                            lat: v.lat,
                            lng: v.lng,
                            accuracy: 15,
                            speedKmh: 0,
                            timestamp: v.created_at || `${selectedDate}T${v.hora || '12:00'}:00-06:00`,
                            timeLabel: v.timeLabel,
                            source: 'visit',
                            clientLabel: v.clientLabel,
                            sortTime: v.created_at ? new Date(v.created_at).getTime() : 0,
                        })),
                ].sort((a, b) => a.sortTime - b.sortTime);

                let distanceKm = 0;
                for (let i = 1; i < combinedChronological.length; i++) {
                    const prev = combinedChronological[i - 1];
                    const curr = combinedChronological[i];
                    const segKm = calcDistanceKm(prev.lat, prev.lng, curr.lat, curr.lng);
                    if (segKm < 80) {
                        distanceKm += segKm;
                    }
                }

                const latestPoint = combinedChronological[combinedChronological.length - 1] || null;
                const firstPoint = combinedChronological[0] || null;
                const routesSet = new Set([
                    ...(item.profile.routes || []),
                    ...item.visits.map((v) => v.ruta).filter(Boolean),
                ]);

                return {
                    ...item,
                    color: USER_TRAIL_COLORS[idx % USER_TRAIL_COLORS.length],
                    pathPoints: combinedChronological,
                    distanceKm: Number(distanceKm.toFixed(2)),
                    latestPoint,
                    firstPoint,
                    routesList: Array.from(routesSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
                };
            });
    }, [
        rawLocations,
        dayVisits,
        profiles,
        userRoutesMap,
        selectedUserId,
        selectedRoute,
        selectedDate,
        roleMatches,
        userMatchesRoute,
    ]);

    const allVisibleMapPoints = useMemo(() => {
        const pts = [];
        userTrails.forEach((u) => {
            u.pathPoints.forEach((p) => pts.push({ lat: p.lat, lng: p.lng }));
        });
        return pts;
    }, [userTrails]);

    const summaryStats = useMemo(() => {
        let totalGpsPoints = 0;
        let totalVisits = 0;
        let totalKm = 0;
        userTrails.forEach((u) => {
            totalGpsPoints += u.gpsPoints.length;
            totalVisits += u.visits.length;
            totalKm += u.distanceKm;
        });
        return {
            activeUsers: userTrails.length,
            totalGpsPoints,
            totalVisits,
            totalKm: totalKm.toFixed(2),
        };
    }, [userTrails]);

    const getRoleMarkerColor = (role) => {
        const r = String(role || '').toLowerCase();
        if (r.includes('asesor') || r.includes('vendedor')) return 'blue';
        if (r.includes('supervisor')) return 'gold';
        if (r.includes('conquista')) return 'red';
        if (r.includes('autoventa')) return 'green';
        if (r.includes('chofer')) return 'blue';
        if (r.includes('preventa')) return 'orange';
        if (r.includes('instalador') || r.includes('installer')) return 'violet';
        return 'grey';
    };

    return (
        <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6 flex flex-col gap-4">
            <Helmet>
                <title>Mapa de Movimientos y Rastreo GPS - Cervezas Finas</title>
            </Helmet>

            {/* Estilos locales de Popup Leaflet para asegurar contraste uniforme oscuro-claro */}
            <style>{`
                .gps-trail-map .leaflet-popup-content-wrapper {
                    background: linear-gradient(145deg, #0f172a 0%, #1e293b 100%) !important;
                    color: #f8fafc !important;
                    border: 1px solid rgba(148, 163, 184, 0.25) !important;
                    border-radius: 14px !important;
                    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.55) !important;
                }
                .gps-trail-map .leaflet-popup-tip {
                    background: #1e293b !important;
                }
                .gps-trail-map .leaflet-popup-content {
                    color: #f8fafc !important;
                    margin: 12px 14px !important;
                }
                .gps-trail-map .leaflet-popup-close-button {
                    color: #cbd5e1 !important;
                }
                .gps-trail-map .leaflet-popup-close-button:hover {
                    color: #ffffff !important;
                }
            `}</style>

            {/* Encabezado y Barra de Filtros Cuadrada */}
            <header className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
                <div className="min-w-0">
                    <h1 className="text-xl md:text-2xl font-black text-white flex items-center gap-2.5 tracking-tight">
                        <span className="p-2 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 shrink-0">
                            <Navigation className="h-5 w-5" />
                        </span>
                        <span className="bg-clip-text text-transparent bg-gradient-to-r from-sky-400 via-blue-400 to-emerald-400">
                            Mapa de Movimientos y Recorridos GPS
                        </span>
                    </h1>
                    <p className="text-slate-400 text-xs md:text-sm mt-1">
                        Historial de desplazamientos, trazos y visitas filtrable por Usuario, Ruta, Rol y Fecha.
                    </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-2">
                    <div className="flex items-center gap-2 bg-slate-950 border border-slate-700 rounded-xl px-3 h-10">
                        <Calendar className="h-4 w-4 text-sky-400 shrink-0" />
                        <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => setSelectedDate(e.target.value)}
                            className="bg-transparent text-xs md:text-sm text-slate-100 focus:outline-none w-full"
                        />
                    </div>

                    <Select
                        value={selectedRoute}
                        onValueChange={(val) => {
                            setSelectedRoute(val);
                            setSelectedUserId('all');
                        }}
                    >
                        <SelectTrigger className="h-10 w-full lg:w-[165px] bg-slate-950 border-slate-700 text-xs md:text-sm text-slate-100 rounded-xl">
                            <SelectValue placeholder="Ruta" />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700 text-slate-100 max-h-72">
                            <SelectItem value="all">📍 Todas las Rutas</SelectItem>
                            {availableRoutes.map((route) => (
                                <SelectItem key={route} value={route}>
                                    Ruta {route}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>

                    <Select
                        value={selectedRole}
                        onValueChange={(val) => {
                            setSelectedRole(val);
                            setSelectedUserId('all');
                        }}
                    >
                        <SelectTrigger className="h-10 w-full lg:w-[170px] bg-slate-950 border-slate-700 text-xs md:text-sm text-slate-100 rounded-xl">
                            <SelectValue placeholder="Rol" />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700 text-slate-100">
                            <SelectItem value="all">👥 Todos los Roles</SelectItem>
                            <SelectItem value="asesor-dinamico">Asesor Dinámico</SelectItem>
                            <SelectItem value="supervisor">Supervisor</SelectItem>
                            <SelectItem value="conquista">Conquista</SelectItem>
                            <SelectItem value="autoventa">Autoventa</SelectItem>
                            <SelectItem value="chofer">Reparto (Chofer)</SelectItem>
                            <SelectItem value="preventa">Preventa</SelectItem>
                            <SelectItem value="instalador">Instaladores</SelectItem>
                        </SelectContent>
                    </Select>

                    <Select value={selectedUserId} onValueChange={setSelectedUserId}>
                        <SelectTrigger className="h-10 col-span-2 sm:col-span-1 w-full lg:w-[225px] bg-slate-950 border-slate-700 text-xs md:text-sm text-slate-100 rounded-xl">
                            <SelectValue placeholder="Usuario" />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700 text-slate-100 max-h-72">
                            <SelectItem value="all">👤 Todos ({availableUsers.length})</SelectItem>
                            {availableUsers.map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                    {u.displayName} {u.routes?.length ? `· (${u.routes.slice(0, 2).join(', ')})` : ''}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>

                    <Button
                        variant="outline"
                        size="sm"
                        onClick={fetchTrackingData}
                        disabled={loading}
                        className="h-10 bg-sky-600/20 border-sky-500/40 text-sky-300 hover:bg-sky-600/30 hover:text-white rounded-xl px-4 gap-1.5"
                    >
                        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                        Actualizar
                    </Button>
                </div>
            </header>

            {/* Fila Cuadrada de 4 KPIs + Barra de Capas */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-4 py-3 flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
                        <User className="h-5 w-5" />
                    </div>
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Usuarios Activos</p>
                        <p className="text-xl font-black text-white leading-tight">{summaryStats.activeUsers}</p>
                    </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-4 py-3 flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-400 shrink-0">
                        <RouteIcon className="h-5 w-5" />
                    </div>
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Distancia Total</p>
                        <p className="text-xl font-black text-emerald-400 leading-tight">{summaryStats.totalKm} km</p>
                    </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-4 py-3 flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-indigo-500/15 text-indigo-400 shrink-0">
                        <Activity className="h-5 w-5" />
                    </div>
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Puntos GPS</p>
                        <p className="text-xl font-black text-indigo-300 leading-tight">{summaryStats.totalGpsPoints}</p>
                    </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-4 py-3 flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400 shrink-0">
                        <Store className="h-5 w-5" />
                    </div>
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Visitas del Día</p>
                        <p className="text-xl font-black text-amber-300 leading-tight">{summaryStats.totalVisits}</p>
                    </div>
                </div>

                <div className="col-span-2 lg:col-span-1 bg-slate-900/90 border border-slate-800 rounded-xl px-3.5 py-2.5 flex flex-col justify-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                        <Layers className="h-3.5 w-3.5 text-sky-400" /> Capas del Mapa
                    </span>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <button
                            type="button"
                            onClick={() => setShowTrails((v) => !v)}
                            className={`px-2 py-1 rounded-lg border font-semibold transition ${
                                showTrails
                                    ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                                    : 'bg-slate-950 border-slate-800 text-slate-500'
                            }`}
                        >
                            📈 Trazo
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowBreadcrumbs((v) => !v)}
                            className={`px-2 py-1 rounded-lg border font-semibold transition ${
                                showBreadcrumbs
                                    ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-300'
                                    : 'bg-slate-950 border-slate-800 text-slate-500'
                            }`}
                        >
                            🔵 Puntos
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowVisits((v) => !v)}
                            className={`px-2 py-1 rounded-lg border font-semibold transition ${
                                showVisits
                                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                    : 'bg-slate-950 border-slate-800 text-slate-500'
                            }`}
                        >
                            🏪 Visitas
                        </button>
                    </div>
                </div>
            </div>

            {/* Grid Principal Cuadrado: Mapa y Sidebar exactamente de la misma altura en escritorio */}
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_370px] gap-4 items-stretch">
                {/* Mapa Interactivo */}
                <div className="gps-trail-map rounded-2xl overflow-hidden border border-slate-800 shadow-2xl relative h-[480px] lg:h-[620px] z-0 bg-slate-900">
                    {loading && (
                        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm z-50">
                            <div className="text-sky-400 flex flex-col items-center gap-2">
                                <Navigation className="h-8 w-8 animate-spin" />
                                <span className="text-sm font-semibold">Cargando recorridos GPS...</span>
                            </div>
                        </div>
                    )}

                    <MapContainer
                        center={[19.4326, -99.1332]}
                        zoom={11}
                        style={{ height: '100%', width: '100%', zIndex: 1 }}
                    >
                        <TileLayer
                            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                        />

                        {allVisibleMapPoints.length > 0 && <FitMapToPoints points={allVisibleMapPoints} />}

                        {userTrails.map((trail) => {
                            const polylinePositions = trail.pathPoints.map((p) => [p.lat, p.lng]);
                            const markerColor = getRoleMarkerColor(trail.profile.normalizedRole);

                            return (
                                <React.Fragment key={trail.userId}>
                                    {showTrails && polylinePositions.length >= 2 && (
                                        <Polyline
                                            positions={polylinePositions}
                                            pathOptions={{
                                                color: trail.color,
                                                weight: 4,
                                                opacity: 0.9,
                                            }}
                                        />
                                    )}

                                    {showBreadcrumbs &&
                                        trail.gpsPoints.map((pt, idx) => (
                                            <CircleMarker
                                                key={pt.id || `${trail.userId}-pt-${idx}`}
                                                center={[pt.lat, pt.lng]}
                                                radius={idx === 0 ? 7 : 4.5}
                                                pathOptions={{
                                                    color: '#0f172a',
                                                    weight: 1.5,
                                                    fillColor: idx === 0 ? '#22c55e' : trail.color,
                                                    fillOpacity: 0.95,
                                                }}
                                            >
                                                <Popup>
                                                    <div className="text-slate-100 text-xs space-y-1.5 min-w-[175px]">
                                                        <div className="font-bold text-sm text-sky-300">
                                                            {idx === 0 ? '🟢 Inicio de Recorrido' : `📍 Punto GPS #${idx + 1}`}
                                                        </div>
                                                        <div className="font-bold text-white">{trail.profile.displayName}</div>
                                                        <div className="text-slate-300">
                                                            Hora: <strong className="text-white">{pt.timeLabel}</strong>
                                                        </div>
                                                        {pt.speedKmh > 0 && (
                                                            <div className="text-slate-300">
                                                                Velocidad: <strong className="text-emerald-300">{pt.speedKmh} km/h</strong>
                                                            </div>
                                                        )}
                                                        {pt.accuracy > 0 && (
                                                            <div className="text-slate-400">
                                                                Precisión: ±{Math.round(pt.accuracy)} m
                                                            </div>
                                                        )}
                                                    </div>
                                                </Popup>
                                            </CircleMarker>
                                        ))}

                                    {showVisits &&
                                        trail.visits
                                            .filter((v) => v.hasCoords)
                                            .map((visit, vIdx) => (
                                                <CircleMarker
                                                    key={`visit-${visit.id || vIdx}`}
                                                    center={[visit.lat, visit.lng]}
                                                    radius={8}
                                                    pathOptions={{
                                                        color: '#ffffff',
                                                        weight: 2,
                                                        fillColor: '#10b981',
                                                        fillOpacity: 1,
                                                    }}
                                                >
                                                    <Popup>
                                                        <div className="text-slate-100 text-xs space-y-1.5 min-w-[200px]">
                                                            <div className="font-bold text-emerald-400 text-sm">
                                                                🏪 Visita #{vIdx + 1}: {visit.clientLabel}
                                                            </div>
                                                            <div className="text-slate-200">
                                                                Asesor: <strong className="text-white">{trail.profile.displayName}</strong>
                                                            </div>
                                                            {visit.ruta && (
                                                                <div className="text-slate-300">
                                                                    Ruta: <strong className="text-amber-300">{visit.ruta}</strong>
                                                                </div>
                                                            )}
                                                            <div className="text-slate-300">
                                                                Hora: <strong className="text-white">{visit.timeLabel}</strong> · {visit.motivo || 'Visita'}
                                                            </div>
                                                            {visit.notes && (
                                                                <div className="italic text-slate-300 border-t border-slate-700 pt-1.5 mt-1">
                                                                    "{visit.notes}"
                                                                </div>
                                                            )}
                                                            {visit.photo_fachada && (
                                                                <a
                                                                    href={visit.photo_fachada}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    className="inline-block mt-1 text-sky-400 hover:text-sky-300 underline font-semibold"
                                                                >
                                                                    Ver foto de fachada
                                                                </a>
                                                            )}
                                                        </div>
                                                    </Popup>
                                                </CircleMarker>
                                            ))}

                                    {trail.latestPoint && (
                                        <Marker
                                            position={[trail.latestPoint.lat, trail.latestPoint.lng]}
                                            icon={createCustomIcon(markerColor)}
                                        >
                                            <Popup>
                                                <div className="p-0.5 text-slate-100 min-w-[215px] max-w-[270px] space-y-2">
                                                    <div className="flex items-center gap-2 border-b border-slate-700/80 pb-2">
                                                        <span className="p-1.5 rounded-lg bg-sky-500/20 text-sky-400">
                                                            <User className="h-4 w-4" />
                                                        </span>
                                                        <div className="min-w-0">
                                                            <h3 className="font-bold text-sm text-white truncate">
                                                                {trail.profile.displayName}
                                                            </h3>
                                                            <span className="inline-block text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700">
                                                                {trail.profile.role || 'Campo'}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {trail.routesList.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                            {trail.routesList.slice(0, 4).map((r) => (
                                                                <span
                                                                    key={r}
                                                                    className="text-[10px] font-semibold bg-slate-800 text-slate-200 border border-slate-700 px-1.5 py-0.5 rounded"
                                                                >
                                                                    Ruta {r}
                                                                </span>
                                                            ))}
                                                            {trail.routesList.length > 4 && (
                                                                <span className="text-[10px] font-semibold text-amber-300 px-1 py-0.5">
                                                                    +{trail.routesList.length - 4} más
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}

                                                    <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-950/70 rounded-lg p-2 border border-slate-800">
                                                        <div>
                                                            <span className="text-slate-400 block">Último GPS</span>
                                                            <strong className="text-white flex items-center gap-1">
                                                                <Clock className="h-3 w-3 text-sky-400" />
                                                                {trail.latestPoint.timeLabel}
                                                            </strong>
                                                        </div>
                                                        <div>
                                                            <span className="text-slate-400 block">Recorrido</span>
                                                            <strong className="text-emerald-400">{trail.distanceKm} km</strong>
                                                        </div>
                                                        <div>
                                                            <span className="text-slate-400 block">Puntos GPS</span>
                                                            <strong className="text-indigo-300">{trail.gpsPoints.length}</strong>
                                                        </div>
                                                        <div>
                                                            <span className="text-slate-400 block">Visitas</span>
                                                            <strong className="text-amber-300">{trail.visits.length}</strong>
                                                        </div>
                                                    </div>
                                                </div>
                                            </Popup>
                                        </Marker>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </MapContainer>
                </div>

                {/* Panel Lateral Exactamente Cuadrado con el Mapa */}
                <aside className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3 h-[480px] lg:h-[620px]">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 shrink-0">
                        <div>
                            <h2 className="text-xs font-extrabold text-white uppercase tracking-wider">
                                Personal y Rutas ({userTrails.length})
                            </h2>
                            <p className="text-[11px] text-slate-400">
                                Haz clic para enfocar y ver la bitácora por hora
                            </p>
                        </div>
                        {selectedUserId !== 'all' && (
                            <button
                                type="button"
                                onClick={() => setSelectedUserId('all')}
                                className="text-xs text-sky-400 hover:text-sky-300 underline font-semibold shrink-0"
                            >
                                Ver todos
                            </button>
                        )}
                    </div>

                    <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 space-y-2.5">
                        {userTrails.length === 0 ? (
                            <div className="text-center py-14 px-3 text-slate-400 text-sm space-y-2">
                                <MapPin className="h-8 w-8 mx-auto text-slate-600" />
                                <p className="font-semibold text-slate-200">
                                    Sin movimientos registrados en {selectedDate}.
                                </p>
                                <p className="text-xs text-slate-400 leading-relaxed">
                                    Selecciona otra fecha, ruta o usuario. Los recorridos offline se sincronizan al conectarse a Wi-Fi o datos.
                                </p>
                            </div>
                        ) : (
                            userTrails.map((trail) => {
                                const isSelected = selectedUserId === trail.userId;
                                return (
                                    <div
                                        key={trail.userId}
                                        onClick={() => setSelectedUserId(isSelected ? 'all' : trail.userId)}
                                        className={`cursor-pointer rounded-xl border p-3 transition ${
                                            isSelected
                                                ? 'bg-sky-950/50 border-sky-500/70 ring-1 ring-sky-500/40'
                                                : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
                                        }`}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <span
                                                    className="w-3 h-3 rounded-full shrink-0 ring-2 ring-white/20"
                                                    style={{ backgroundColor: trail.color }}
                                                />
                                                <div className="min-w-0">
                                                    <h3 className="text-sm font-bold text-white leading-tight truncate">
                                                        {trail.profile.displayName}
                                                    </h3>
                                                    <span className="text-[10px] uppercase font-bold tracking-wider text-sky-400">
                                                        {trail.profile.role || 'Campo'}
                                                    </span>
                                                </div>
                                            </div>
                                            <span className="text-xs font-extrabold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 rounded-full shrink-0">
                                                {trail.distanceKm} km
                                            </span>
                                        </div>

                                        {trail.routesList.length > 0 && (
                                            <div className="mt-2 flex flex-wrap gap-1">
                                                {trail.routesList.slice(0, 5).map((r) => (
                                                    <span
                                                        key={r}
                                                        className="text-[10px] font-semibold bg-slate-800/90 text-slate-200 border border-slate-700/70 px-2 py-0.5 rounded"
                                                    >
                                                        Ruta {r}
                                                    </span>
                                                ))}
                                                {trail.routesList.length > 5 && (
                                                    <span className="text-[10px] font-semibold text-amber-300 px-1 py-0.5">
                                                        +{trail.routesList.length - 5} más
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[11px] bg-slate-900/90 border border-slate-800/80 rounded-lg p-2">
                                            <div>
                                                <span className="text-slate-400 block text-[10px]">Puntos GPS</span>
                                                <strong className="text-indigo-300">{trail.gpsPoints.length}</strong>
                                            </div>
                                            <div>
                                                <span className="text-slate-400 block text-[10px]">Visitas</span>
                                                <strong className="text-amber-300">{trail.visits.length}</strong>
                                            </div>
                                            <div>
                                                <span className="text-slate-400 block text-[10px]">Horario</span>
                                                <strong className="text-slate-100">
                                                    {trail.firstPoint?.timeLabel || '--'}–{trail.latestPoint?.timeLabel || '--'}
                                                </strong>
                                            </div>
                                        </div>

                                        {isSelected && trail.pathPoints.length > 0 && (
                                            <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-1 max-h-52 overflow-y-auto custom-scrollbar pr-1">
                                                <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300 mb-1.5">
                                                    Bitácora Cronológica ({trail.pathPoints.length} eventos)
                                                </p>
                                                {trail.pathPoints.map((ev, i) => (
                                                    <div
                                                        key={`${ev.id}-${i}`}
                                                        className="flex items-center justify-between text-[11px] bg-slate-900/80 border border-slate-800/60 px-2.5 py-1.5 rounded-lg"
                                                    >
                                                        <span className="truncate max-w-[215px] text-slate-200">
                                                            {ev.source === 'visit'
                                                                ? `🏪 Visita: ${ev.clientLabel}`
                                                                : i === 0
                                                                ? '🟢 Inicio de ruta GPS'
                                                                : `📍 Punto (${ev.lat.toFixed(4)}, ${ev.lng.toFixed(4)})`}
                                                        </span>
                                                        <span className="font-mono text-sky-300 shrink-0 ml-2 font-semibold">
                                                            {ev.timeLabel}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </aside>
            </div>
        </div>
    );
};

export default GPSTrackingDashboard;
