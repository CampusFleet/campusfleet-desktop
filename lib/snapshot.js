/**
 * Pure sanitizer turning /api/client-state JSON into a compact, PII-lean offline snapshot.
 * Deliberately strips student rosters, emails, phones, and internal trip codes.
 */

const MAX_SNAPSHOT_BYTES = 256 * 1024;

function str(value, maxLen = 120) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function sanitizeClientState(raw, savedAt = new Date().toISOString()) {
  if (!raw || typeof raw !== "object") return null;
  const payload = raw.data && typeof raw.data === "object" ? raw.data : raw;
  const scope = payload.scope === "manage" ? "manage" : "basic";

  const busMap = new Map();
  const buses = Array.isArray(payload.buses)
    ? payload.buses.slice(0, 120).map((b) => {
        const busNumber = num(b?.busNumber ?? b?.bus_number);
        if (b?.id != null && busNumber != null) busMap.set(String(b.id), busNumber);
        return {
          busNumber,
          registrationNo: str(b?.registrationNo ?? b?.registration_no, 32),
          capacity: num(b?.capacity),
          status: str(b?.status, 32),
        };
      })
    : [];

  const shiftMap = new Map();
  const shifts = Array.isArray(payload.shifts)
    ? payload.shifts.slice(0, 40).map((s) => {
        const name = str(s?.name, 80);
        if (s?.id != null && name) shiftMap.set(String(s.id), name);
        return {
          name,
          direction: str(s?.direction, 32),
          startTime: str(s?.startTime ?? s?.start_time, 16),
          endTime: str(s?.endTime ?? s?.end_time, 16),
        };
      })
    : [];

  const routeMap = new Map();
  const routes = Array.isArray(payload.routes)
    ? payload.routes.slice(0, 80).map((r) => {
        const name = str(r?.name, 100);
        if (r?.id != null && name) routeMap.set(String(r.id), name);
        return {
          name,
          routeKind: str(r?.routeKind ?? r?.route_kind, 24),
          stopCount: Array.isArray(r?.stops) ? r.stops.length : Array.isArray(r?.routeStops) ? r.routeStops.length : null,
        };
      })
    : [];

  const stops = Array.isArray(payload.stops)
    ? payload.stops.slice(0, 150).map((st) => ({
        name: str(st?.name, 80),
        landmark: str(st?.landmark, 80),
      }))
    : [];

  const trips = Array.isArray(payload.trips)
    ? payload.trips.slice(0, 80).map((t) => ({
        date: str(t?.tripDate ?? t?.trip_date, 16),
        status: str(t?.status, 32),
        busNumber:
          num(t?.busNumber ?? t?.bus?.busNumber ?? t?.bus?.bus_number) ??
          (t?.busId != null ? busMap.get(String(t.busId)) ?? null : null),
        routeName:
          str(t?.routeName ?? t?.route?.name, 100) ||
          (t?.routeId != null ? routeMap.get(String(t.routeId)) || "" : ""),
        shiftName:
          str(t?.shiftName ?? t?.shift?.name, 80) ||
          (t?.shiftId != null ? shiftMap.get(String(t.shiftId)) || "" : ""),
      }))
    : [];

  const snapshot = {
    version: 1,
    scope,
    savedAt,
    counts: {
      buses: buses.length,
      routes: routes.length,
      shifts: shifts.length,
      stops: stops.length,
      trips: trips.length,
    },
    buses,
    shifts,
    routes,
    stops,
    trips,
  };

  if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > MAX_SNAPSHOT_BYTES) {
    snapshot.stops = snapshot.stops.slice(0, 60);
    snapshot.trips = snapshot.trips.slice(0, 40);
    snapshot.routes = snapshot.routes.slice(0, 40);
  }

  return snapshot;
}

module.exports = { sanitizeClientState, MAX_SNAPSHOT_BYTES };
