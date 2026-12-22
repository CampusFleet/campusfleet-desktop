import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BusFront, ChevronLeft, ChevronRight, LocateFixed, RefreshCw, Siren } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Modal } from "../components/ui";
import { TransitMap, type MapBus, type MapPinItem, type MapStop, type TransitMapHandle } from "../components/TransitMap";
import { buildSeatRows, makeEventId } from "../lib/format";
import type { CrewDutyResponse, DesktopUser, DutyHalt, DutyPassenger } from "../lib/types";

export function CrewDutyView({ user }: { user: DesktopUser }) {
  const [duty, setDuty] = useState<CrewDutyResponse | null>(null);
  const [tripId, setTripId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const canMark = ["conductor", "transport_manager", "transport_admin", "admin"].includes(user.role);
  const canDrive = ["driver", "transport_manager", "transport_admin", "admin"].includes(user.role);

  const load = useCallback(async (overrideId?: string | null) => {
    setLoading(true);
    try {
      const target = overrideId ?? tripId;
      const qs = target ? `?tripId=${encodeURIComponent(target)}` : "";
      const res = await window.campusfleetDesktop.api(`/api/crew/duty${qs}`);
      if (res.ok && res.data?.success) setDuty(res.data as CrewDutyResponse);
    } finally {
      setLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  const trip = duty?.trip ?? null;

  const tripAction = async (action: "START" | "SET_STOP" | "END", stopIndex?: number) => {
    if (!trip) return;
    const res = await window.campusfleetDesktop.api("/api/crew/trip", {
      method: "POST",
      body: { tripId: trip.id, action, ...(typeof stopIndex === "number" ? { stopIndex } : {}) },
    });
    if (!res.ok || !res.data?.success) {
      setMsg({ tone: "danger", text: res.data?.error || "Could not update trip." });
      return;
    }
    setMsg({ tone: "success", text: `Trip updated (${action}).` });
    void load(trip.id);
  };

  const mark = async (rider: DutyPassenger, status: "BOARDED" | "ABSENT") => {
    if (!trip) return;
    const res = await window.campusfleetDesktop.api("/api/crew/attendance", {
      method: "POST",
      body: {
        clientEventId: makeEventId(),
        tripId: trip.id,
        studentId: rider.studentId,
        status,
        method: "MANUAL_SELECT",
        recordedAt: new Date().toISOString(),
      },
    });
    if (!res.ok || !res.data?.success) {
      setMsg({ tone: "danger", text: res.data?.error || "Could not mark attendance." });
      return;
    }
    setDuty((prev) =>
      prev ? { ...prev, manifest: prev.manifest.map((p) => (p.studentId === rider.studentId ? { ...p, status } : p)) } : prev
    );
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (duty?.manifest ?? []).filter(
      (p) => !q || p.fullName.toLowerCase().includes(q) || p.boardingStopName.toLowerCase().includes(q) || (p.seat || "").toLowerCase().includes(q)
    );
  }, [duty?.manifest, query]);

  return (
    <div className="content">
      <div className="content-inner">
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        {duty && duty.trips.length > 1 ? (
          <div className="row-wrap">
            {duty.trips.map((t) => (
              <Button
                key={t.id}
                variant={trip?.id === t.id ? "primary" : "secondary"}
                onClick={() => {
                  setTripId(t.id);
                  void load(t.id);
                }}
              >
                Bus {t.bus.busNumber} · {t.shift?.name || t.status}
              </Button>
            ))}
          </div>
        ) : null}

        {!trip ? (
          <div className="card">
            <EmptyState
              icon={<BusFront size={26} />}
              title="No trip assigned today"
              description="Refresh once daily dispatch publishes your assignment."
              action={<Button variant="secondary" loading={loading} onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>}
            />
          </div>
        ) : (
          <>
            <div className="card">
              <div className="space-between">
                <div>
                  <div className="row">
                    <Badge tone={trip.status === "IN_PROGRESS" ? "green" : "brand"} dot={trip.status === "IN_PROGRESS"}>{trip.status}</Badge>
                    {duty?.busLocation ? <Badge tone="green" dot>GPS live</Badge> : null}
                  </div>
                  <div style={{ fontSize: 28, fontWeight: 800, marginTop: 6 }}>Bus {trip.bus.busNumber}</div>
                  <div className="muted">{trip.route?.name || "Route not set"} · {trip.bus.registrationNo}</div>
                </div>
                {canDrive ? (
                  <div className="row-wrap">
                    {trip.status === "SCHEDULED" || trip.status === "DELAYED" ? (
                      <Button variant="primary" size="lg" onClick={() => void tripAction("START")}>Start trip</Button>
                    ) : trip.status === "IN_PROGRESS" ? (
                      <>
                        <Button variant="secondary" disabled={trip.currentStopIndex <= 0} onClick={() => void tripAction("SET_STOP", trip.currentStopIndex - 1)}>
                          <ChevronLeft size={15} /> Prev
                        </Button>
                        <Button variant="primary" onClick={() => void tripAction("SET_STOP", trip.currentStopIndex + 1)}>
                          Next stop <ChevronRight size={15} />
                        </Button>
                        <Button variant="danger" onClick={() => void tripAction("END")}>End trip</Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="card">
              <div className="space-between">
                <h3 className="card-title">Manifest ({filtered.length})</h3>
                <input className="input" style={{ maxWidth: 280 }} placeholder="Search rider, stop, seat…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <div className="table-wrap">
                <table className="cf-table">
                  <thead>
                    <tr><th>Rider</th><th>Stop</th><th>Seat</th><th>Status</th>{canMark ? <th style={{ textAlign: "right" }}>Action</th> : null}</tr>
                  </thead>
                  <tbody>
                    {filtered.map((r) => (
                      <tr key={r.reservationId}>
                        <td style={{ fontWeight: 600 }}>{r.fullName}{r.kind === "TEACHER" ? " (Staff)" : ""}</td>
                        <td className="muted">{r.boardingStopName}</td>
                        <td className="tabular">{r.seat || "—"}</td>
                        <td><Badge tone={r.status === "BOARDED" ? "green" : r.status === "ABSENT" ? "red" : "neutral"}>{r.status}</Badge></td>
                        {canMark ? (
                          <td style={{ textAlign: "right" }}>
                            <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                              <Button variant={r.status === "BOARDED" ? "success" : "secondary"} onClick={() => void mark(r, "BOARDED")}>Boarded</Button>
                              <Button variant={r.status === "ABSENT" ? "danger" : "secondary"} onClick={() => void mark(r, "ABSENT")}>Absent</Button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function CrewMapView({ isDark }: { isDark: boolean }) {
  const mapRef = useRef<TransitMapHandle | null>(null);
  const [duty, setDuty] = useState<CrewDutyResponse | null>(null);

  useEffect(() => {
    const load = async () => {
      const res = await window.campusfleetDesktop.api("/api/crew/duty");
      if (res.ok && res.data?.success) setDuty(res.data as CrewDutyResponse);
    };
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, []);

  const trip = duty?.trip ?? null;
  const stops = useMemo<MapStop[]>(
    () =>
      (trip?.route?.stops ?? [])
        .filter((s) => typeof s.latitude === "number" && typeof s.longitude === "number")
        .map((s) => ({ id: s.stopId, name: s.name, latitude: s.latitude!, longitude: s.longitude! })),
    [trip?.route?.stops]
  );
  const buses = useMemo<MapBus[]>(
    () => (trip && duty?.busLocation ? [{ id: trip.bus.id, label: `Bus ${trip.bus.busNumber}`, latitude: duty.busLocation.latitude, longitude: duty.busLocation.longitude }] : []),
    [trip, duty?.busLocation]
  );
  const halts = useMemo<MapPinItem[]>(
    () => (duty?.haltRequests ?? []).map((h) => ({ id: h.studentId, label: h.studentName || "Student", latitude: h.latitude, longitude: h.longitude })),
    [duty?.haltRequests]
  );

  return (
    <div className="content-flush">
      <div style={{ width: 290, borderRight: "1px solid var(--border)", padding: 16, overflowY: "auto", background: "var(--card)", display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="space-between">
          <strong>{trip ? `Bus ${trip.bus.busNumber}` : "No trip"}</strong>
          <Button variant="ghost" onClick={() => mapRef.current?.fitAll()}><LocateFixed size={14} /> Fit</Button>
        </div>
        {stops.map((s) => (
          <button key={s.id} type="button" className="nav-item" onClick={() => mapRef.current?.focusPoint(s.latitude, s.longitude, 16)}>
            <span className="truncate">{s.name}</span>
          </button>
        ))}
      </div>
      <div style={{ flex: 1 }}>
        <TransitMap ref={mapRef} isDark={isDark} stops={stops} buses={buses} haltPins={halts} />
      </div>
    </div>
  );
}

export function CrewSeatsView({ user }: { user: DesktopUser }) {
  const [duty, setDuty] = useState<CrewDutyResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const canMark = ["conductor", "transport_manager", "transport_admin", "admin"].includes(user.role);

  useEffect(() => {
    void window.campusfleetDesktop.api("/api/crew/duty").then((res) => {
      if (res.ok && res.data?.success) setDuty(res.data as CrewDutyResponse);
    });
  }, []);

  const trip = duty?.trip ?? null;
  const layout = useMemo(() => (trip ? buildSeatRows(trip.bus) : { rows: [], allSeats: [] }), [trip]);
  const teacherSet = useMemo(() => new Set(layout.allSeats.slice(0, Math.max(0, Number(trip?.bus.teacherSeatsCount) || 0))), [layout.allSeats, trip?.bus.teacherSeatsCount]);
  const bySeat = useMemo(() => {
    const m = new Map<string, DutyPassenger>();
    for (const p of duty?.manifest ?? []) if (p.seat && p.status !== "ABSENT") m.set(p.seat.toUpperCase(), p);
    return m;
  }, [duty?.manifest]);

  const assign = async (rider: DutyPassenger, seat: string) => {
    if (!trip) return;
    setSelected(null);
    const res = await window.campusfleetDesktop.api("/api/crew/attendance", {
      method: "POST",
      body: { clientEventId: makeEventId(), tripId: trip.id, studentId: rider.studentId, status: "BOARDED", seat, method: "SEAT_MAP_SELECT", recordedAt: new Date().toISOString() },
    });
    if (res.ok && res.data?.success) {
      setDuty((prev) => prev ? { ...prev, manifest: prev.manifest.map((p) => (p.studentId === rider.studentId ? { ...p, seat, status: "BOARDED" } : p)) } : prev);
    }
  };

  if (!trip) {
    return (
      <div className="content"><div className="card"><EmptyState icon={<BusFront size={24} />} title="No active trip" description="Select a trip in Duty to view its seats." /></div></div>
    );
  }

  const occupant = selected ? bySeat.get(selected) : undefined;

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 680 }}>
        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Bus {trip.bus.busNumber} seat map</h3>
            <div className="row-wrap">
              <Badge tone="neutral">Open</Badge>
              <Badge tone="brand">Staff</Badge>
              <Badge tone="amber">Assigned</Badge>
              <Badge tone="green">Boarded</Badge>
            </div>
          </div>
          <div className="seat-grid">
            {layout.rows.map((r) => (
              <div key={r.row} className="seat-row">
                <div className="seat-side">
                  {r.left.map((c) => c.exists ? (
                    <button key={c.code} type="button" onClick={() => setSelected(c.code)} className={`seat-cell${bySeat.get(c.code)?.status === "BOARDED" ? " boarded" : bySeat.has(c.code) ? " assigned" : teacherSet.has(c.code) ? " teacher" : ""}`}>
                      {c.code}
                    </button>
                  ) : <div key={c.code} style={{ width: 44 }} />)}
                </div>
                <div className="seat-aisle">
                  {r.middle?.exists ? (
                    <button type="button" onClick={() => setSelected(r.middle!.code)} className={`seat-cell${bySeat.get(r.middle.code)?.status === "BOARDED" ? " boarded" : bySeat.has(r.middle.code) ? " assigned" : ""}`}>
                      {r.middle.code}
                    </button>
                  ) : null}
                </div>
                <div className="seat-side">
                  {r.right.map((c) => c.exists ? (
                    <button key={c.code} type="button" onClick={() => setSelected(c.code)} className={`seat-cell${bySeat.get(c.code)?.status === "BOARDED" ? " boarded" : bySeat.has(c.code) ? " assigned" : teacherSet.has(c.code) ? " teacher" : ""}`}>
                      {c.code}
                    </button>
                  ) : <div key={c.code} style={{ width: 44 }} />)}
                </div>
              </div>
            ))}
          </div>
        </div>

        {selected ? (
          <Modal title={`Seat ${selected}`} onClose={() => setSelected(null)}>
            {occupant ? (
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{occupant.fullName}</div>
                <div className="text-sm muted">{occupant.boardingStopName} · {occupant.status}</div>
                {canMark && occupant.status !== "BOARDED" ? (
                  <Button variant="success" style={{ marginTop: 12 }} onClick={() => void assign(occupant, selected)}>Mark boarded</Button>
                ) : null}
              </div>
            ) : canMark ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(duty?.manifest ?? []).filter((p) => p.status !== "BOARDED" && p.status !== "ABSENT").slice(0, 30).map((r) => (
                  <button key={r.reservationId} type="button" className="nav-item" onClick={() => void assign(r, selected)}>
                    <strong>{r.fullName}</strong> <span className="muted" style={{ marginLeft: 8 }}>{r.boardingStopName}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="muted">Seat is open.</div>
            )}
          </Modal>
        ) : null}
      </div>
    </div>
  );
}

export function CrewHaltsView() {
  const [tripId, setTripId] = useState<string | null>(null);
  const [halts, setHalts] = useState<DutyHalt[]>([]);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const dRes = await window.campusfleetDesktop.api("/api/crew/duty");
    const tid = dRes.data?.trip?.id || null;
    setTripId(tid);
    if (tid) {
      const hRes = await window.campusfleetDesktop.api(`/api/dispatch/halt-requests?tripId=${encodeURIComponent(tid)}`);
      if (hRes.ok && hRes.data?.success) setHalts(Array.isArray(hRes.data.requests) ? hRes.data.requests : []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sendSos = async (type: "MEDICAL" | "BREAKDOWN" | "TRAFFIC") => {
    if (!tripId) return;
    const res = await window.campusfleetDesktop.api("/api/crew/sos", {
      method: "POST",
      body: { tripId, type, note: note.trim() || undefined },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || "Could not send alert." });
    else {
      setNote("");
      setMsg({ tone: "success", text: `${type} alert sent to transport office.` });
    }
  };

  const act = async (studentId: string, status: "APPROVED" | "REJECTED" | "COMPLETED") => {
    if (!tripId) return;
    const res = await window.campusfleetDesktop.api("/api/dispatch/halt-requests", {
      method: "PATCH",
      body: { tripId, studentId, status },
    });
    if (res.ok) setHalts((prev) => prev.map((h) => (h.studentId === studentId ? { ...h, status } : h)));
  };

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 760 }}>
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <div className="card" style={{ background: "var(--danger-soft)", borderColor: "var(--danger-border)" }}>
          <div className="row"><Siren size={17} /><h3 className="card-title">Emergency &amp; incidents</h3></div>
          <input className="input" placeholder="Landmark or details…" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row-wrap">
            <Button variant="danger" onClick={() => void sendSos("MEDICAL")}>Medical SOS</Button>
            <Button variant="danger" onClick={() => void sendSos("BREAKDOWN")}>Breakdown</Button>
            <Button variant="secondary" onClick={() => void sendSos("TRAFFIC")}>Traffic delay</Button>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title">Wait-for-me requests ({halts.length})</h3>
          {halts.length === 0 ? (
            <div className="text-sm muted">No pending halt requests.</div>
          ) : (
            halts.map((h) => (
              <div key={h.studentId} className="space-between" style={{ padding: "10px 0", borderTop: "1px solid var(--border)" }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{h.studentName}</div>
                  <div className="text-xs muted tabular">{h.latitude.toFixed(4)}, {h.longitude.toFixed(4)}</div>
                </div>
                <div className="row">
                  <Badge tone={h.status === "APPROVED" ? "green" : "brand"}>{h.status}</Badge>
                  {h.status === "PENDING" ? (
                    <>
                      <Button variant="success" onClick={() => void act(h.studentId, "APPROVED")}>Wait</Button>
                      <Button variant="danger" onClick={() => void act(h.studentId, "REJECTED")}>Reject</Button>
                    </>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
