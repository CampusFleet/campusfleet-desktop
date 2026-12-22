import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bug, BusFront, Cpu, LocateFixed, Plus, ReceiptIndianRupee, RefreshCw, ShieldAlert, Trash2, Users } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Field, Modal, Segmented, Stat } from "../components/ui";
import { TransitMap, type MapBus, type MapStop, type TransitMapHandle } from "../components/TransitMap";
import { formatDateLabel, formatRoleLabel, to12h } from "../lib/format";
import type { DesktopUser, DutyTrip } from "../lib/types";

export function ManagerFleetView({ isDark }: { isDark: boolean }) {
  const mapRef = useRef<TransitMapHandle | null>(null);
  const [trips, setTrips] = useState<DutyTrip[]>([]);
  const [gps, setGps] = useState<Record<number, any>>({});
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.campusfleetDesktop.api("/api/crew/duty");
      if (res.ok && res.data?.success) {
        const list = Array.isArray(res.data.trips) ? (res.data.trips as DutyTrip[]) : [];
        setTrips(list);
        const ids = Array.from(new Set(list.map((t) => t.bus.id))).slice(0, 20);
        await Promise.all(
          ids.map(async (id) => {
            const g = await window.campusfleetDesktop.api(`/api/telematics/live?busId=${id}`);
            setGps((prev) => ({ ...prev, [id]: g.ok && g.data?.success ? g.data.liveLocation ?? null : null }));
          })
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const mapBuses = useMemo<MapBus[]>(() => {
    const out: MapBus[] = [];
    const seen = new Set<number>();
    for (const t of trips) {
      if (seen.has(t.bus.id)) continue;
      seen.add(t.bus.id);
      const loc = gps[t.bus.id];
      if (loc && typeof loc.latitude === "number" && typeof loc.longitude === "number") {
        out.push({ id: t.bus.id, label: `Bus ${t.bus.busNumber}`, latitude: loc.latitude, longitude: loc.longitude, stale: Boolean(loc.isStale) });
      }
    }
    return out;
  }, [trips, gps]);

  return (
    <div className="content-flush">
      <div style={{ width: 340, borderRight: "1px solid var(--border)", padding: 14, overflowY: "auto", background: "var(--card)", display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="space-between">
          <Badge tone={mapBuses.length > 0 ? "green" : "neutral"} dot={mapBuses.length > 0}>{mapBuses.length} live</Badge>
          <div className="row">
            <Button variant="ghost" onClick={() => mapRef.current?.fitAll()}><LocateFixed size={14} /></Button>
            <Button variant="secondary" loading={loading} onClick={() => void load()}><RefreshCw size={14} /></Button>
          </div>
        </div>
        {trips.length === 0 ? (
          <EmptyState icon={<BusFront size={22} />} title="No trips today" description="Daily runs appear here once scheduled." />
        ) : (
          trips.map((t) => {
            const loc = gps[t.bus.id];
            return (
              <button
                key={t.id}
                type="button"
                className="card"
                style={{ padding: 12, textAlign: "left", cursor: "pointer", gap: 4 }}
                onClick={() => loc && mapRef.current?.focusPoint(loc.latitude, loc.longitude, 15.5)}
              >
                <div className="space-between">
                  <strong>Bus {t.bus.busNumber}</strong>
                  <Badge tone={t.status === "IN_PROGRESS" ? "green" : "neutral"}>{t.status}</Badge>
                </div>
                <div className="text-xs muted truncate">{t.route?.name || "Route not set"}</div>
                <div className="text-xs" style={{ color: loc ? (loc.isStale ? "var(--warning)" : "var(--success)") : "var(--muted)", fontWeight: 600 }}>
                  {loc ? `${loc.isStale ? "Stale" : "Live"} · ${Math.round(loc.speedKmh ?? 0)} km/h · ${loc.ageSeconds ?? 0}s ago` : "No GPS fix"}
                </div>
              </button>
            );
          })
        )}
      </div>
      <div style={{ flex: 1 }}>
        <TransitMap ref={mapRef} isDark={isDark} buses={mapBuses} />
      </div>
    </div>
  );
}

export function ManagerSecurityView() {
  const [tab, setTab] = useState<"seats" | "face">("seats");
  const [seats, setSeats] = useState<any[]>([]);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [sRes, iRes] = await Promise.all([
      window.campusfleetDesktop.api("/api/transport-manager/seat-alerts?limit=60"),
      window.campusfleetDesktop.api("/api/transport-manager/incidents?limit=60"),
    ]);
    if (sRes.ok && sRes.data?.success) setSeats(Array.isArray(sRes.data.alerts) ? sRes.data.alerts : []);
    if (iRes.ok && iRes.data?.success) setIncidents(Array.isArray(iRes.data.incidents) ? iRes.data.incidents : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchSeat = async (id: string, resolutionKind: string) => {
    const res = await window.campusfleetDesktop.api(`/api/transport-manager/seat-alerts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { status: "RESOLVED", resolutionKind },
    });
    if (res.ok && res.data?.success) {
      setMsg("Seat alert resolved.");
      void load();
    }
  };

  const patchInc = async (id: string, falseAlert: boolean) => {
    const res = await window.campusfleetDesktop.api(`/api/transport-manager/incidents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { status: "RESOLVED", ...(falseAlert ? { falseAlert: true } : {}) },
    });
    if (res.ok && res.data?.success) {
      setMsg("Face alert resolved.");
      void load();
    }
  };

  return (
    <div className="content">
      <div className="content-inner">
        <div className="space-between">
          <Segmented options={[{ value: "seats", label: `Seat alerts (${seats.filter((a) => a.status !== "RESOLVED").length})` }, { value: "face", label: `Face camera (${incidents.filter((i) => i.status !== "RESOLVED").length})` }]} value={tab} onChange={setTab} />
          <Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
        </div>
        {msg ? <Alert tone="success">{msg}</Alert> : null}
        {tab === "seats" ? (
          seats.length === 0 ? <div className="card"><EmptyState icon={<ShieldAlert size={24} />} title="No seat alerts" description="Camera seat checks appear here." /></div> : (
            seats.map((a) => (
              <div key={a.id} className="card">
                <div className="space-between">
                  <strong>Bus {a.busNumber ?? "?"} · {String(a.alertKind || "").replace(/_/g, " ")}</strong>
                  <Badge tone={a.status === "RESOLVED" ? "green" : "amber"}>{a.status}</Badge>
                </div>
                <div className="text-sm muted">Seats: {(a.seats || []).join(", ") || "—"} · {a.channel} · {a.routeName || ""}</div>
                {a.status !== "RESOLVED" ? (
                  <div className="row-wrap">
                    <Button variant="secondary" onClick={() => void patchSeat(a.id, "NON_HUMAN_OBJECT")}>Non-human</Button>
                    <Button variant="success" onClick={() => void patchSeat(a.id, "OTHER")}>Resolve</Button>
                  </div>
                ) : null}
              </div>
            ))
          )
        ) : incidents.length === 0 ? <div className="card"><EmptyState icon={<ShieldAlert size={24} />} title="No face-camera alerts" description="Security incidents appear here." /></div> : (
          incidents.map((inc) => (
            <div key={inc.id} className="card">
              <div className="space-between">
                <strong>Bus {inc.busNumber ?? inc.busId ?? "?"} · {String(inc.incidentType || "Alert").replace(/_/g, " ")}</strong>
                <Badge tone={inc.status === "RESOLVED" ? "green" : "amber"}>{inc.status}</Badge>
              </div>
              <div className="text-sm muted">{inc.severity} · {inc.stopName || "Stop unknown"}</div>
              {inc.status !== "RESOLVED" ? (
                <div className="row-wrap">
                  <Button variant="secondary" onClick={() => void patchInc(inc.id, true)}>False alert</Button>
                  <Button variant="success" onClick={() => void patchInc(inc.id, false)}>Resolve</Button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function ManagerPaymentsView() {
  const [items, setItems] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/payments/approvals?status=PENDING");
    if (res.ok && res.data?.success) setItems(Array.isArray(res.data.submissions) ? res.data.submissions : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const checkRazorpay = async (submissionId: string) => {
    setMsg(null);
    const res = await window.campusfleetDesktop.api("/api/payments/approvals", {
      method: "POST",
      body: { submissionId, action: "REVERIFY_RAZORPAY" },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || "Could not verify payment." });
    else {
      setMsg({ tone: "success", text: res.data.message || "Payment confirmed." });
      void load();
    }
  };

  return (
    <div className="content">
      <div className="content-inner">
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Pending fee submissions ({items.length})</h3>
            <Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
          </div>
          {items.length === 0 ? (
            <EmptyState icon={<ReceiptIndianRupee size={24} />} title="All caught up" description="No pending Razorpay transactions need attention." />
          ) : (
            <div className="table-wrap">
              <table className="cf-table">
                <thead><tr><th>Student</th><th>Amount</th><th>Reference</th><th>Status</th><th style={{ textAlign: "right" }}>Action</th></tr></thead>
                <tbody>
                  {items.map((sub) => {
                    const txn = sub.transaction_id || sub.reference_no || "";
                    return (
                      <tr key={sub.id}>
                        <td style={{ fontWeight: 600 }}>{sub.student_name || "Student"}</td>
                        <td className="tabular">{sub.amount != null ? `₹${sub.amount}` : "—"}</td>
                        <td className="text-xs muted">{txn || "—"}</td>
                        <td><Badge tone="amber">{sub.status}</Badge></td>
                        <td style={{ textAlign: "right" }}>
                          {txn.startsWith("pay_") ? (
                            <Button variant="secondary" onClick={() => void checkRazorpay(sub.id)}>Check Razorpay</Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const ROLE_OPTIONS: Record<string, string[]> = {
  super_admin: ["super_admin", "admin", "developer", "student"],
  admin: ["transport_engineer", "transport_admin", "transport_manager", "teacher", "driver", "conductor", "student"],
  transport_admin: ["transport_manager", "teacher", "driver", "conductor", "student"],
};

export function AdminUsersView({ user }: { user: DesktopUser }) {
  const [users, setUsers] = useState<any[]>([]);
  const [campuses, setCampuses] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<any | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/admin/users");
    if (res.ok && Array.isArray(res.data?.users)) {
      setUsers(res.data.users);
      setCampuses(Array.isArray(res.data.campuses) ? res.data.campuses : []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grantable = ROLE_OPTIONS[user.role] || [];
  const filtered = users.filter((u) => !query.trim() || `${u.fullName} ${u.email} ${u.role}`.toLowerCase().includes(query.toLowerCase()));

  const updateRole = async (u: any, role: string) => {
    const res = await window.campusfleetDesktop.api("/api/admin/update-role", {
      method: "POST",
      body: { userId: u.id, role, campusId: u.campusId || null },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || "Could not update role." });
    else {
      setMsg({ tone: "success", text: `Updated ${u.fullName} to ${formatRoleLabel(role)}.` });
      setEditing(null);
      void load();
    }
  };

  const setCampus = async (u: any, campusId: string) => {
    const res = await window.campusfleetDesktop.api("/api/super-admin/user-campus", {
      method: "POST",
      body: { userId: u.id, campusId },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || "Could not assign campus." });
    else {
      setMsg({ tone: "success", text: `Updated campus for ${u.fullName}.` });
      setEditing(null);
      void load();
    }
  };

  return (
    <div className="content">
      <div className="content-inner">
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Accounts &amp; roles ({filtered.length})</h3>
            <input className="input" style={{ maxWidth: 300 }} placeholder="Search name, email, role…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table className="cf-table">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Campus</th><th style={{ textAlign: "right" }}>Action</th></tr></thead>
              <tbody>
                {filtered.slice(0, 120).map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.fullName}</td>
                    <td className="muted">{u.email}</td>
                    <td><Badge tone="brand">{formatRoleLabel(u.role)}</Badge></td>
                    <td className="muted">{u.campus || "Unassigned"}</td>
                    <td style={{ textAlign: "right" }}>
                      {u.id !== user.id && grantable.length > 0 ? <Button variant="secondary" onClick={() => setEditing(u)}>Manage</Button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {editing ? (
          <Modal title={editing.fullName} onClose={() => setEditing(null)}>
            <div className="text-sm muted">{editing.email}</div>
            <div><strong>Change role</strong></div>
            <div className="row-wrap">
              {grantable.map((r) => (
                <Button key={r} variant={editing.role === r ? "primary" : "secondary"} onClick={() => void updateRole(editing, r)}>
                  {formatRoleLabel(r)}
                </Button>
              ))}
            </div>
            {user.role === "super_admin" && campuses.length > 0 ? (
              <>
                <div><strong>Assign campus</strong></div>
                <div className="row-wrap">
                  {campuses.map((c) => (
                    <Button key={c.id} variant={editing.campusId === c.id ? "primary" : "secondary"} onClick={() => void setCampus(editing, c.id)}>
                      {c.name}
                    </Button>
                  ))}
                </div>
              </>
            ) : null}
          </Modal>
        ) : null}
      </div>
    </div>
  );
}

export function AdminZonesView({ user }: { user: DesktopUser }) {
  const [tab, setTab] = useState<"zones" | "payroll">("zones");
  const [zones, setZones] = useState<any[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [fee, setFee] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const [z, p] = await Promise.all([
      window.campusfleetDesktop.api(`/api/zones${user.campusId ? `?campusId=${encodeURIComponent(user.campusId)}` : ""}`),
      window.campusfleetDesktop.api("/api/staff/salary/admin"),
    ]);
    if (z.ok) setZones(Array.isArray(z.data?.zones) ? z.data.zones : []);
    if (p.ok && p.data?.success) {
      setStaff(Array.isArray(p.data.staffList) ? p.data.staffList : []);
      setStats(p.data.stats || null);
    }
  }, [user.campusId]);

  useEffect(() => {
    void load();
  }, [load]);

  const addZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await window.campusfleetDesktop.api("/api/zones", {
      method: "POST",
      body: { campusId: user.campusId, code: code.trim().toUpperCase(), name: name.trim(), semesterFee: Number(fee) },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || "Could not save zone." });
    else {
      setCode("");
      setName("");
      setFee("");
      setMsg({ tone: "success", text: "Fee zone saved." });
      void load();
    }
  };

  return (
    <div className="content">
      <div className="content-inner">
        <Segmented options={[{ value: "zones", label: "Fee zones" }, { value: "payroll", label: "Staff payroll" }]} value={tab} onChange={setTab} />
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        {tab === "zones" ? (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <div className="card">
              <h3 className="card-title">Add fee zone</h3>
              <form onSubmit={(e) => void addZone(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <Field label="Code"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ZONE_A" /></Field>
                <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Haldwani City" /></Field>
                <Field label="Semester fee (₹)"><input className="input" type="number" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="12000" /></Field>
                <Button type="submit" variant="primary" disabled={!user.campusId}>Save zone</Button>
              </form>
            </div>
            <div className="card">
              <h3 className="card-title">Zones ({zones.length})</h3>
              <table className="cf-table">
                <thead><tr><th>Code</th><th>Name</th><th style={{ textAlign: "right" }}>Fee / sem</th></tr></thead>
                <tbody>
                  {zones.map((z) => (
                    <tr key={z.id}>
                      <td><Badge tone="brand">{z.code}</Badge></td>
                      <td style={{ fontWeight: 600 }}>{z.name}</td>
                      <td className="tabular" style={{ textAlign: "right" }}>₹{Number(z.semesterFee).toLocaleString("en-IN")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <>
            {stats ? (
              <div className="grid-3">
                <Stat label="Total staff" value={stats.totalStaffCount} color="var(--primary)" />
                <Stat label="Monthly obligation (₹)" value={Math.round(stats.totalMonthlyObligation).toLocaleString("en-IN")} />
                <Stat label="Disbursed this month (₹)" value={Math.round(stats.disbursedThisMonth).toLocaleString("en-IN")} color="var(--success)" />
              </div>
            ) : null}
            <div className="card">
              <table className="cf-table">
                <thead><tr><th>Staff</th><th>Role</th><th>Net payable</th><th>Payout</th></tr></thead>
                <tbody>
                  {staff.map((s) => (
                    <tr key={s.staffId}>
                      <td style={{ fontWeight: 600 }}>{s.fullName}</td>
                      <td className="muted">{formatRoleLabel(s.role)}</td>
                      <td className="tabular">₹{Number(s.netPayable).toLocaleString("en-IN")}</td>
                      <td><Badge tone={s.isPayoutConfigured ? "green" : "amber"}>{s.isPayoutConfigured ? "Ready" : "Setup needed"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function SuperAdminCampusesView({ user, isDark }: { user: DesktopUser; isDark: boolean }) {
  const isSuper = user.role === "super_admin";
  const [campuses, setCampuses] = useState<any[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [lat, setLat] = useState("29.2209");
  const [lng, setLng] = useState("79.5145");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/campus");
    if (res.ok && res.data?.success) setCampuses(Array.isArray(res.data.campuses) ? res.data.campuses : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const mapStops = useMemo<MapStop[]>(
    () => campuses.map((c) => ({ id: c.id, name: `${c.name} (${c.code})`, latitude: c.latitude, longitude: c.longitude, isMine: c.id === editingId })),
    [campuses, editingId]
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await window.campusfleetDesktop.api("/api/campus", {
      method: editingId ? "PATCH" : "POST",
      body: { ...(editingId ? { id: editingId } : {}), name, code: code.toUpperCase(), latitude: Number(lat), longitude: Number(lng) },
    });
    if (!res.ok || !res.data?.success) setMsg({ tone: "danger", text: res.data?.error || res.data?.message || "Could not save campus." });
    else {
      setEditingId(null);
      setName("");
      setCode("");
      setMsg({ tone: "success", text: "Campus saved." });
      void load();
    }
  };

  return (
    <div className="content-flush">
      <div style={{ width: 380, borderRight: "1px solid var(--border)", padding: 16, overflowY: "auto", background: "var(--card)", display: "flex", flexDirection: "column", gap: 12 }}>
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <form onSubmit={(e) => void save(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <strong>{editingId ? "Edit campus" : "Add campus (click map for pin)"}</strong>
          <input className="input" placeholder="Campus name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="input" placeholder="Code (e.g. GEHU-BMT)" value={code} onChange={(e) => setCode(e.target.value)} />
          <div className="grid-2">
            <input className="input tabular" placeholder="Lat" value={lat} onChange={(e) => setLat(e.target.value)} />
            <input className="input tabular" placeholder="Lng" value={lng} onChange={(e) => setLng(e.target.value)} />
          </div>
          <div className="row">
            <Button type="submit" variant="primary" style={{ flex: 1 }}><Plus size={14} /> Save</Button>
            {editingId ? <Button type="button" variant="secondary" onClick={() => setEditingId(null)}>Cancel</Button> : null}
          </div>
        </form>

        {campuses.map((c) => (
          <div key={c.id} className="card" style={{ padding: 12, gap: 6 }}>
            <div className="space-between">
              <strong>{c.name}</strong>
              <Badge tone="brand">{c.code}</Badge>
            </div>
            <div className="text-xs muted tabular">{Number(c.latitude).toFixed(4)}, {Number(c.longitude).toFixed(4)}</div>
            <div className="row">
              <Button variant="secondary" onClick={() => { setEditingId(c.id); setName(c.name); setCode(c.code); setLat(String(c.latitude)); setLng(String(c.longitude)); }}>Edit</Button>
              {isSuper ? (
                <Button variant="danger" onClick={() => void window.campusfleetDesktop.api(`/api/campus?id=${encodeURIComponent(c.id)}`, { method: "DELETE" }).then(() => load())}>
                  <Trash2 size={14} />
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <div style={{ flex: 1 }}>
        <TransitMap isDark={isDark} stops={mapStops} onMapClick={(c) => { setLat(c.latitude.toFixed(6)); setLng(c.longitude.toFixed(6)); }} />
      </div>
    </div>
  );
}

export function SuperAdminTripsView() {
  const [data, setData] = useState<any>(null);
  const [title, setTitle] = useState("");
  const [tripDate, setTripDate] = useState(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const [departureTime, setDepartureTime] = useState("09:00");
  const [originCampusId, setOriginCampusId] = useState("");
  const [destinationCampusId, setDestinationCampusId] = useState("");
  const [riderQuery, setRiderQuery] = useState("");
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [selectedTeachers, setSelectedTeachers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/super-admin/trips");
    if (res.ok && res.data?.success) {
      setData(res.data);
      const c = res.data.campuses || [];
      if (!originCampusId && c[0]) setOriginCampusId(c[0].id);
      if (!destinationCampusId && c[1]) setDestinationCampusId(c[1].id);
    }
  }, [originCampusId, destinationCampusId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleId = (list: string[], setList: (next: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const scheduleTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!title.trim() || !originCampusId || !destinationCampusId || originCampusId === destinationCampusId) {
      setMsg({ tone: "danger", text: "Enter a trip title and choose two different campuses." });
      return;
    }
    if (selectedStudents.length + selectedTeachers.length === 0) {
      setMsg({ tone: "danger", text: "Select at least one student or teacher." });
      return;
    }
    setBusy(true);
    try {
      const res = await window.campusfleetDesktop.api("/api/super-admin/trips", {
        method: "POST",
        body: {
          title: title.trim(),
          tripDate: tripDate.trim(),
          departureTime: departureTime.trim(),
          originCampusId,
          destinationCampusId,
          studentIds: selectedStudents,
          teacherIds: selectedTeachers,
          overrideMode: "SMART",
          rsvpRequired: true,
        },
      });
      if (!res.ok || !res.data?.success) {
        setMsg({ tone: "danger", text: res.data?.error || "Could not schedule trip." });
        return;
      }
      setTitle("");
      setSelectedStudents([]);
      setSelectedTeachers([]);
      setMsg({ tone: "success", text: "Inter-campus trip scheduled and RSVP invites queued." });
      void load();
    } finally {
      setBusy(false);
    }
  };

  const campuses: any[] = data?.campuses ?? [];
  const students: any[] = data?.students ?? [];
  const teachers: any[] = data?.teachers ?? [];
  const q = riderQuery.trim().toLowerCase();
  const visibleStudents = students.filter((s) => !q || `${s.full_name || s.fullName || ""} ${s.email || ""}`.toLowerCase().includes(q)).slice(0, 18);
  const visibleTeachers = teachers.filter((t) => !q || `${t.full_name || t.fullName || ""} ${t.email || ""}`.toLowerCase().includes(q)).slice(0, 12);
  const trips = data?.trips ?? [];

  return (
    <div className="content">
      <div className="content-inner">
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <form className="card" onSubmit={(e) => void scheduleTrip(e)}>
          <h3 className="card-title">Schedule occasional inter-campus trip</h3>
          <div className="grid-4">
            <Field label="Title">
              <input className="input" placeholder="e.g. Tech Fest Shuttle" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="Date">
              <input className="input tabular" value={tripDate} onChange={(e) => setTripDate(e.target.value)} />
            </Field>
            <Field label="Departure">
              <input className="input tabular" value={departureTime} onChange={(e) => setDepartureTime(e.target.value)} />
            </Field>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <Button type="submit" variant="primary" block loading={busy}>Create &amp; send RSVPs</Button>
            </div>
          </div>

          <div className="grid-2">
            <Field label="Origin campus">
              <select className="select" value={originCampusId} onChange={(e) => setOriginCampusId(e.target.value)}>
                <option value="">Choose origin…</option>
                {campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Destination campus">
              <select className="select" value={destinationCampusId} onChange={(e) => setDestinationCampusId(e.target.value)}>
                <option value="">Choose destination…</option>
                {campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>

          <Field label={`Riders (${selectedStudents.length} students, ${selectedTeachers.length} teachers selected)`}>
            <input className="input" placeholder="Search students or teachers…" value={riderQuery} onChange={(e) => setRiderQuery(e.target.value)} />
          </Field>
          <div className="row-wrap">
            {visibleStudents.map((s) => {
              const active = selectedStudents.includes(s.id);
              return (
                <Button key={s.id} type="button" variant={active ? "primary" : "secondary"} onClick={() => toggleId(selectedStudents, setSelectedStudents, s.id)}>
                  {s.full_name || s.fullName || s.email}
                </Button>
              );
            })}
            {visibleTeachers.map((t) => {
              const active = selectedTeachers.includes(t.id);
              return (
                <Button key={t.id} type="button" variant={active ? "primary" : "secondary"} onClick={() => toggleId(selectedTeachers, setSelectedTeachers, t.id)}>
                  {t.full_name || t.fullName || t.email} (Staff)
                </Button>
              );
            })}
          </div>
        </form>

        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Occasional inter-campus trips ({trips.length})</h3>
            <Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
          </div>
          <table className="cf-table">
            <thead><tr><th>Title</th><th>Route</th><th>Date</th><th>Departure</th><th>Status</th></tr></thead>
            <tbody>
              {trips.map((t: any, i: number) => (
                <tr key={t.id || i}>
                  <td style={{ fontWeight: 600 }}>{t.title}</td>
                  <td className="muted">{t.originCampusName} → {t.destinationCampusName}</td>
                  <td>{formatDateLabel(t.tripDate) || t.tripDate}</td>
                  <td className="tabular">{to12h(t.departureTime)}</td>
                  <td><Badge tone="brand">{t.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function EngineerHardwareView({ user }: { user: DesktopUser }) {
  const [tab, setTab] = useState<"locks" | "sources" | "esp32" | "rfid">("locks");
  const [locks, setLocks] = useState({ faceId: true, rfid: true, staticQr: true });
  const [sources, setSources] = useState<any[]>([]);
  const [gateDevices, setGateDevices] = useState<any[]>([]);
  const [pairMac, setPairMac] = useState("");
  const [pairBusId, setPairBusId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [rfidUid, setRfidUid] = useState("");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const [s, g, src] = await Promise.all([
      window.campusfleetDesktop.api("/api/fleet/settings"),
      window.campusfleetDesktop.api("/api/gate/devices"),
      user.role === "transport_engineer" ? window.campusfleetDesktop.api("/api/transport-admin/data-sources") : Promise.resolve({ ok: false, data: null }),
    ]);
    if (s.ok && s.data?.settings?.validationLocks) setLocks(s.data.settings.validationLocks);
    if (g.ok && Array.isArray(g.data?.devices)) setGateDevices(g.data.devices);
    if (src.ok && Array.isArray(src.data?.rows)) setSources(src.data.rows);
  }, [user.role]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveLocks = async () => {
    const res = await window.campusfleetDesktop.api("/api/fleet/settings", {
      method: "POST",
      body: { ...(user.campusId ? { campusId: user.campusId } : {}), validationLocks: locks },
    });
    setMsg(res.ok && res.data?.success ? { tone: "success", text: "Boarding locks updated." } : { tone: "danger", text: res.data?.error || "Could not save locks." });
  };

  return (
    <div className="content">
      <div className="content-inner">
        <Segmented options={[{ value: "locks", label: "Boarding locks" }, { value: "sources", label: "Location sources" }, { value: "esp32", label: "ESP32 devices" }, { value: "rfid", label: "RFID mapping" }]} value={tab} onChange={setTab} />
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        {issuedKey ? <Alert tone="warning" title="Copy one-time device key now">{issuedKey}</Alert> : null}

        {tab === "locks" ? (
          <div className="card" style={{ maxWidth: 520 }}>
            <h3 className="card-title">Validation locks</h3>
            {(["faceId", "rfid", "staticQr"] as const).map((k) => (
              <label key={k} className="space-between" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)", cursor: "pointer" }}>
                <span>{k === "faceId" ? "Face ID camera" : k === "rfid" ? "RFID smart card" : "Bus QR poster / screen"}</span>
                <input type="checkbox" checked={locks[k]} onChange={(e) => setLocks((p) => ({ ...p, [k]: e.target.checked }))} />
              </label>
            ))}
            <div><Button variant="primary" onClick={() => void saveLocks()}>Save boarding locks</Button></div>
          </div>
        ) : tab === "sources" ? (
          <div className="card">
            <h3 className="card-title">Bus location sources ({sources.length})</h3>
            <table className="cf-table">
              <thead><tr><th>Bus</th><th>Source</th></tr></thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.busId}>
                    <td style={{ fontWeight: 600 }}>Bus {s.busNumber}</td>
                    <td className="row-wrap">
                      {["AUTO", "MDVR", "PHONE", "HARDWARE"].map((m) => (
                        <Button key={m} variant={s.locationSource === m ? "primary" : "secondary"} onClick={() => void window.campusfleetDesktop.api("/api/transport-admin/data-sources", { method: "PUT", body: { busId: s.busId, locationSource: m } }).then(() => load())}>
                          {m}
                        </Button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === "esp32" ? (
          <div className="card">
            <h3 className="card-title">Pair ESP32 reader</h3>
            <div className="row">
              <input className="input" placeholder="MAC AA:BB:CC:DD:EE:FF" value={pairMac} onChange={(e) => setPairMac(e.target.value)} />
              <input className="input" placeholder="Bus ID" style={{ maxWidth: 120 }} value={pairBusId} onChange={(e) => setPairBusId(e.target.value)} />
              <Button variant="primary" onClick={async () => {
                const res = await window.campusfleetDesktop.api("/api/gate/devices", { method: "POST", body: { mac: pairMac, busId: Number(pairBusId), kind: "ESP32_RFID" } });
                if (res.ok && res.data?.deviceKey) { setIssuedKey(res.data.deviceKey); setPairMac(""); void load(); }
                else setMsg({ tone: "danger", text: res.data?.error || "Pairing failed." });
              }}>
                <Cpu size={14} /> Pair
              </Button>
            </div>
            <table className="cf-table">
              <thead><tr><th>MAC</th><th>Kind</th><th>Bus</th><th>Status</th><th /></tr></thead>
              <tbody>
                {gateDevices.map((d) => (
                  <tr key={d.id}>
                    <td className="tabular">{d.device_mac}</td>
                    <td>{d.kind}</td>
                    <td>{d.busNumber != null ? `Bus ${d.busNumber}` : "—"}</td>
                    <td><Badge tone={d.online ? "green" : "neutral"} dot={d.online}>{d.online ? "Online" : "Offline"}</Badge></td>
                    <td style={{ textAlign: "right" }}><Button variant="danger" onClick={() => void window.campusfleetDesktop.api(`/api/gate/devices?id=${encodeURIComponent(d.id)}`, { method: "DELETE" }).then(() => load())}>Revoke</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card" style={{ maxWidth: 520 }}>
            <h3 className="card-title">Pair student RFID card</h3>
            <Field label="Student ID"><input className="input" value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="Student UUID or ID" /></Field>
            <Field label="Card UID (blank to unlink)"><input className="input" value={rfidUid} onChange={(e) => setRfidUid(e.target.value)} placeholder="23BDEB2C" /></Field>
            <Button variant="primary" onClick={async () => {
              const res = await window.campusfleetDesktop.api("/api/telematics/rfid/map", { method: "POST", body: { studentId, rfidCardId: rfidUid.trim() || null } });
              setMsg(res.ok && res.data?.success ? { tone: "success", text: res.data.message || "RFID updated." } : { tone: "danger", text: res.data?.message || res.data?.error || "Failed." });
            }}>
              Save RFID mapping
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function DeveloperErrorsView() {
  const [filter, setFilter] = useState<"open" | "fixed" | "ignored">("open");
  const [groups, setGroups] = useState<any[]>([]);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api(`/api/developer/errors?status=${filter}&days=14`);
    if (res.ok && res.data?.success) setGroups(Array.isArray(res.data.groups) ? res.data.groups : []);
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = async (fingerprint: string, status: string) => {
    const res = await window.campusfleetDesktop.api("/api/developer/errors", { method: "PATCH", body: { fingerprint, status } });
    if (res.ok) setGroups((prev) => prev.filter((g) => g.fingerprint !== fingerprint));
  };

  return (
    <div className="content">
      <div className="content-inner">
        <div className="space-between">
          <Segmented options={[{ value: "open", label: "Open" }, { value: "fixed", label: "Fixed" }, { value: "ignored", label: "Ignored" }]} value={filter} onChange={setFilter} />
          <Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
        </div>
        {groups.length === 0 ? (
          <div className="card"><EmptyState icon={<Bug size={24} />} title={`No ${filter} errors`} description="Everything looks healthy." /></div>
        ) : (
          groups.map((g) => (
            <div key={g.fingerprint} className="card">
              <div className="space-between">
                <div className="row">
                  <Badge tone="brand">{g.kind}</Badge>
                  <Badge tone="red">{g.count}×</Badge>
                  <span className="text-xs muted">{g.path}</span>
                </div>
                <div className="row">
                  {filter !== "fixed" ? <Button variant="success" onClick={() => void setStatus(g.fingerprint, "fixed")}>Mark fixed</Button> : null}
                  {filter !== "ignored" ? <Button variant="secondary" onClick={() => void setStatus(g.fingerprint, "ignored")}>Ignore</Button> : <Button variant="secondary" onClick={() => void setStatus(g.fingerprint, "open")}>Reopen</Button>}
                </div>
              </div>
              <div style={{ fontWeight: 600 }}>{g.message}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
