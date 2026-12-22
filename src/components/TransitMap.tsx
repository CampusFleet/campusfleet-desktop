import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export interface MapStop {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  isMine?: boolean;
}

export interface MapBus {
  id: string | number;
  label: string;
  latitude: number;
  longitude: number;
  stale?: boolean;
}

export interface MapPinItem {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}

export interface TransitMapHandle {
  focusPoint: (lat: number, lng: number, zoom?: number) => void;
  fitAll: () => void;
}

const isValid = (lat?: number | null, lng?: number | null): lat is number =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export const TransitMap = forwardRef<
  TransitMapHandle,
  {
    isDark: boolean;
    stops?: MapStop[];
    buses?: MapBus[];
    haltPins?: MapPinItem[];
    homeCoords?: { latitude: number; longitude: number } | null;
    routeColor?: string | null;
    height?: string;
    onMapClick?: (coords: { latitude: number; longitude: number }) => void;
    onBusClick?: (bus: MapBus) => void;
    onStopClick?: (stop: MapStop) => void;
  }
>(function TransitMap(
  { isDark, stops = [], buses = [], haltPins = [], homeCoords, routeColor, height = "100%", onMapClick, onBusClick, onStopClick },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const styleRef = useRef<string>(isDark ? DARK_STYLE : LIGHT_STYLE);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  const validStops = useMemo(() => stops.filter((s) => isValid(s.latitude, s.longitude)), [stops]);
  const validBuses = useMemo(() => buses.filter((b) => isValid(b.latitude, b.longitude)), [buses]);
  const validHalts = useMemo(() => haltPins.filter((h) => isValid(h.latitude, h.longitude)), [haltPins]);
  const hasHome = Boolean(homeCoords && isValid(homeCoords.latitude, homeCoords.longitude));

  const fitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts: Array<[number, number]> = [
      ...validStops.map((s): [number, number] => [s.longitude, s.latitude]),
      ...validBuses.map((b): [number, number] => [b.longitude, b.latitude]),
      ...validHalts.map((h): [number, number] => [h.longitude, h.latitude]),
      ...(hasHome && homeCoords ? ([[homeCoords.longitude, homeCoords.latitude]] as Array<[number, number]>) : []),
    ];
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.flyTo({ center: pts[0], zoom: 15, duration: 400 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
    pts.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 450 });
  };

  useImperativeHandle(ref, () => ({
    focusPoint: (lat, lng, zoom = 15.5) => {
      if (isValid(lat, lng)) mapRef.current?.flyTo({ center: [lng, lat], zoom, duration: 400 });
    },
    fitAll,
  }));

  const drawRoute = async (map: MapLibreMap) => {
    if (!map.isStyleLoaded()) return;
    const srcId = "cf-route-src";
    let coords: Array<[number, number]> = validStops.map((s) => [s.longitude, s.latitude]);

    if (validStops.length >= 2) {
      const qs = validStops.map((s) => `${s.latitude.toFixed(5)},${s.longitude.toFixed(5)}`).join(";");
      const res = await window.campusfleetDesktop.api<{ success?: boolean; coordinates?: Array<[number, number]> }>(
        `/api/geo/directions?mode=drive&coords=${encodeURIComponent(qs)}`
      );
      if (res.ok && Array.isArray(res.data?.coordinates) && res.data.coordinates.length >= 2) {
        coords = res.data.coordinates.map(([lat, lng]) => [lng, lat]);
      }
    }

    const geo = {
      type: "FeatureCollection" as const,
      features:
        coords.length >= 2
          ? [{ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: coords } }]
          : [],
    };
    const existing = map.getSource(srcId) as GeoJSONSource | undefined;
    if (existing) {
      existing.setData(geo);
    } else {
      map.addSource(srcId, { type: "geojson", data: geo });
      map.addLayer({
        id: "cf-route-casing",
        type: "line",
        source: srcId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": isDark ? "#0c0c0f" : "#ffffff", "line-width": 8, "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "cf-route-line",
        type: "line",
        source: srcId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": routeColor || (isDark ? "#a78bfa" : "#7c3aed"), "line-width": 4.5, "line-opacity": 0.95 },
      });
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initCenter: [number, number] = validBuses[0]
      ? [validBuses[0].longitude, validBuses[0].latitude]
      : validStops[0]
        ? [validStops[0].longitude, validStops[0].latitude]
        : hasHome && homeCoords
          ? [homeCoords.longitude, homeCoords.latitude]
          : [79.5145, 29.2209];

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleRef.current,
      center: initCenter,
      zoom: 13,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
    map.on("load", () => {
      void drawRoute(map);
      fitAll();
    });
    map.on("click", (e: MapMouseEvent) => {
      onMapClickRef.current?.({ latitude: e.lngLat.lat, longitude: e.lngLat.lng });
    });
    mapRef.current = map;
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const desired = isDark ? DARK_STYLE : LIGHT_STYLE;
    if (styleRef.current !== desired) {
      styleRef.current = desired;
      map.setStyle(desired);
      map.once("style.load", () => void drawRoute(map));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    void drawRoute(map);
    // Clear and re-add HTML markers
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const s of validStops) {
      const el = document.createElement("div");
      el.className = `cf-map-stop${s.isMine ? " mine" : ""}`;
      el.title = s.name;
      el.onclick = (ev) => {
        ev.stopPropagation();
        onStopClick?.(s);
      };
      markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat([s.longitude, s.latitude]).addTo(map));
    }

    if (hasHome && homeCoords) {
      const el = document.createElement("div");
      el.className = "cf-map-home";
      el.textContent = "H";
      el.title = "Home";
      markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat([homeCoords.longitude, homeCoords.latitude]).addTo(map));
    }

    for (const h of validHalts) {
      const el = document.createElement("div");
      el.className = "cf-map-halt";
      el.textContent = `Wait: ${h.label}`;
      markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat([h.longitude, h.latitude]).addTo(map));
    }

    for (const b of validBuses) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `cf-map-bus${b.stale ? " stale" : ""}`;
      el.textContent = b.label;
      el.onclick = (ev) => {
        ev.stopPropagation();
        onBusClick?.(b);
      };
      markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat([b.longitude, b.latitude]).addTo(map));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validStops, validBuses, validHalts, homeCoords?.latitude, homeCoords?.longitude, routeColor]);

  return <div ref={containerRef} style={{ width: "100%", height, minHeight: 200, position: "relative" }} />;
});
