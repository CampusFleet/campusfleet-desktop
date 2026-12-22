import { useCallback, useEffect, useState } from "react";
import { BusFront, TicketCheck } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Stat } from "../components/ui";
import { TransitMap } from "../components/TransitMap";
import { to12h } from "../lib/format";

export function TeacherHomeView() {
  const [data, setData] = useState<any>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void window.campusfleetDesktop.api("/api/teacher/today-arrivals").then((res) => {
      if (res.ok && res.data?.success) setData(res.data);
    });
  }, []);

  const list = (data?.arrivals ?? []).filter((r: any) => !query.trim() || `${r.studentName} ${r.className} ${r.busName}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="content">
      <div className="content-inner">
        <div className="grid-3">
          <Stat label="Boarded" value={data?.stats?.totalBoarded ?? 0} color="var(--success)" />
          <Stat label="Pending" value={data?.stats?.pending ?? 0} color="var(--warning)" />
          <Stat label="Enrolled" value={data?.stats?.totalEnrolled ?? 0} color="var(--primary)" />
        </div>
        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Today&apos;s arrivals ({list.length})</h3>
            <input className="input" style={{ maxWidth: 260 }} placeholder="Search student or class…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table className="cf-table">
              <thead><tr><th>Student</th><th>Class</th><th>Bus</th><th>Time</th><th>Status</th></tr></thead>
              <tbody>
                {list.map((r: any) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.studentName}</td>
                    <td className="muted">{r.className}</td>
                    <td>{/^trip\s+/i.test(r.busName || "") ? "Assigned" : r.busName}</td>
                    <td className="tabular">{r.boardingTime || "—"}</td>
                    <td><Badge tone={r.status === "Present" ? "green" : "neutral"}>{r.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TeacherGatePassesView() {
  const [items, setItems] = useState<any[]>([]);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/teacher/early-departures");
    if (res.ok && res.data?.success) setItems(Array.isArray(res.data.requests) ? res.data.requests : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const review = async (requestId: string, status: "APPROVED" | "REJECTED") => {
    const res = await window.campusfleetDesktop.api("/api/teacher/early-departures", {
      method: "PATCH",
      body: { requestId, status, remarks: remarks[requestId] || "" },
    });
    if (res.ok && res.data?.success) {
      setMsg(`Request ${status.toLowerCase()}.`);
      void load();
    }
  };

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 820 }}>
        {msg ? <Alert tone="success">{msg}</Alert> : null}
        {items.length === 0 ? (
          <div className="card"><EmptyState icon={<TicketCheck size={24} />} title="No gate pass requests" description="Leave-early requests appear here." /></div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="card">
              <div className="space-between">
                <div style={{ fontWeight: 700 }}>{item.studentName || "Student"} · {item.className}</div>
                <Badge tone={item.status === "APPROVED" ? "green" : item.status === "REJECTED" ? "red" : "amber"}>{item.status}</Badge>
              </div>
              <div className="text-sm">{item.reason}</div>
              {item.status === "PENDING" ? (
                <div className="row">
                  <input className="input" placeholder="Optional remark…" value={remarks[item.id] || ""} onChange={(e) => setRemarks((p) => ({ ...p, [item.id]: e.target.value }))} />
                  <Button variant="success" onClick={() => void review(item.id, "APPROVED")}>Approve</Button>
                  <Button variant="danger" onClick={() => void review(item.id, "REJECTED")}>Reject</Button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function TeacherScheduleView() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    void window.campusfleetDesktop.api("/api/teacher/schedule-shift").then((res) => {
      if (res.ok && res.data?.success) setData(res.data);
    });
  }, []);

  return (
    <div className="content">
      <div className="content-inner">
        <div className="grid-2">
          <div className="card">
            <h3 className="card-title">Assigned classes ({data?.classes?.length ?? 0})</h3>
            {(data?.classes ?? []).map((c: any) => (
              <div key={c.id} style={{ padding: "8px 0", borderTop: "1px solid var(--border)" }}>
                <div style={{ fontWeight: 600 }}>{c.name}</div>
                <div className="text-xs muted">{c.activeCommuters ?? 0} commuters / {c.studentCount ?? 0} enrolled</div>
              </div>
            ))}
          </div>
          <div className="card">
            <h3 className="card-title">Daily shifts</h3>
            {(data?.shifts ?? []).map((s: any) => (
              <div key={s.id} style={{ padding: "8px 0", borderTop: "1px solid var(--border)" }}>
                <div style={{ fontWeight: 600 }}>{s.name}</div>
                <div className="text-xs muted">{to12h(s.start_time)} – {to12h(s.end_time)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TeacherCommuteView({ isDark }: { isDark: boolean }) {
  const [ride, setRide] = useState<any>(null);
  const [live, setLive] = useState<any>(null);

  useEffect(() => {
    void Promise.all([
      window.campusfleetDesktop.api("/api/teacher/ride"),
      window.campusfleetDesktop.api("/api/teacher/ride/live"),
    ]).then(([r, l]) => {
      if (r.ok && r.data?.success) setRide(r.data.ride);
      if (l.ok && l.data?.success) setLive(l.data.live);
    });
  }, []);

  if (!ride?.hasRide) {
    return (
      <div className="content"><div className="card"><EmptyState icon={<BusFront size={24} />} title="No staff bus today" description="Your assigned staff bus appears here." /></div></div>
    );
  }

  return (
    <div className="content">
      <div className="content-inner">
        <div className="card" style={{ padding: 0, overflow: "hidden", height: 320 }}>
          <TransitMap
            isDark={isDark}
            stops={(ride.stops ?? []).filter((s: any) => typeof s.latitude === "number").map((s: any) => ({ id: s.id, name: s.name, latitude: s.latitude, longitude: s.longitude, isMine: s.id === ride.myStopId }))}
            buses={live?.bus ? [{ id: ride.busId ?? "bus", label: `Bus ${ride.busNumber}`, latitude: live.bus.latitude, longitude: live.bus.longitude }] : []}
          />
        </div>
        <div className="card">
          <div style={{ fontSize: 28, fontWeight: 800 }}>Bus {ride.busNumber}</div>
          <div className="muted">{ride.routeName} · Departs {to12h(ride.departureTime)}</div>
        </div>
      </div>
    </div>
  );
}
