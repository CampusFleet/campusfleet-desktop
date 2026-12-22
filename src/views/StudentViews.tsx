import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BusFront, CreditCard, LocateFixed, MapPin, Phone, PlusCircle, QrCode, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Alert, Badge, Button, EmptyState, Field, Segmented } from "../components/ui";
import { TransitMap, type MapBus, type MapStop, type TransitMapHandle } from "../components/TransitMap";
import { formatDateLabel, formatRupees, haversineKm, to12h } from "../lib/format";
import type { PublicRide, RideLive, ViewId } from "../lib/types";

export function StudentHomeView({ onNavigate }: { onNavigate: (v: ViewId) => void }) {
  const [ride, setRide] = useState<PublicRide | null>(null);
  const [live, setLive] = useState<RideLive | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, lRes] = await Promise.all([
        window.campusfleetDesktop.api("/api/students/ride"),
        window.campusfleetDesktop.api("/api/students/ride/live"),
      ]);
      if (rRes.ok && rRes.data?.success) setRide(rRes.data.ride as PublicRide);
      if (lRes.ok && lRes.data?.success) setLive(lRes.data.live as RideLive);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const myStop = ride?.stops.find((s) => s.id === ride.myStopId) ?? null;

  return (
    <div className="content">
      <div className="content-inner">
        {ride?.interCampusNotice ? (
          <Alert tone="info" title={`Inter-campus trip: ${ride.interCampusNotice.title}`}>
            {[ride.interCampusNotice.originCampusName, ride.interCampusNotice.destinationCampusName].filter(Boolean).join(" → ")}
          </Alert>
        ) : null}

        {ride?.paymentPending ? (
          <Alert tone="warning" title="Pay to unlock your bus details">
            {ride.paymentPending.shiftName || "Upcoming ride"} · {formatRupees(ride.paymentPending.shortPaise)} due.{" "}
            <button type="button" className="btn btn-primary" style={{ marginLeft: 8 }} onClick={() => onNavigate("wallet")}>
              Open wallet
            </button>
          </Alert>
        ) : null}

        {!ride?.hasRide ? (
          <div className="card">
            <EmptyState
              icon={<BusFront size={26} />}
              title="No ride scheduled right now"
              description="Refresh once your next shift is published, or check your pass and wallet."
              action={
                <div className="row-wrap">
                  <Button variant="primary" onClick={() => void load()} loading={loading}>
                    <RefreshCw size={14} /> Refresh
                  </Button>
                  <Button variant="secondary" onClick={() => onNavigate("pass")}>Open pass</Button>
                  <Button variant="secondary" onClick={() => onNavigate("wallet")}>Wallet</Button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <div className="card">
              <div className="space-between">
                <Badge tone="brand">{[ride.shiftName, formatDateLabel(ride.tripDate)].filter(Boolean).join(" · ") || "Next ride"}</Badge>
                {live?.bus ? <Badge tone="green" dot>Live GPS</Badge> : null}
              </div>
              <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: -0.5 }}>
                {ride.busNumber ? `Bus ${ride.busNumber}` : "Bus not assigned"}
              </div>
              <div className="muted" style={{ fontWeight: 600 }}>{ride.routeName || "Route not set"}</div>
              <div className="grid-2">
                <div className="stat">
                  <div className="stat-lbl">Departs</div>
                  <div className="stat-val" style={{ fontSize: 20 }}>{to12h(ride.departureTime) || "Not set"}</div>
                </div>
                <div className="stat">
                  <div className="stat-lbl">At your stop</div>
                  <div className="stat-val" style={{ fontSize: 20 }}>{to12h(myStop?.plannedTime) || "Not set"}</div>
                </div>
              </div>
              <div className="row" style={{ background: "var(--subtle)", padding: 12, borderRadius: 12, border: "1px solid var(--border)" }}>
                <MapPin size={16} />
                <div style={{ flex: 1 }}>
                  <div className="text-xs muted">Pickup stop</div>
                  <div style={{ fontWeight: 600 }}>{myStop?.name || "Not set"}</div>
                </div>
              </div>
              {ride.conductor?.name ? (
                <div className="space-between" style={{ background: "var(--subtle)", padding: 12, borderRadius: 12, border: "1px solid var(--border)" }}>
                  <div>
                    <div className="text-xs muted">Conductor</div>
                    <div style={{ fontWeight: 600 }}>{ride.conductor.name}</div>
                  </div>
                  {ride.conductor.phone ? (
                    <Button variant="secondary" onClick={() => void window.campusfleetDesktop.openExternal(`tel:${ride.conductor!.phone}`)}>
                      <Phone size={14} /> Call
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="row-wrap">
                <Button variant="primary" onClick={() => onNavigate("radar")}>Open live map</Button>
                <Button variant="secondary" onClick={() => onNavigate("pass")}><QrCode size={15} /> Backup pass</Button>
                <Button variant="secondary" onClick={() => onNavigate("leave-early")}>Leave early</Button>
              </div>
            </div>

            <div className="card">
              <h3 className="card-title">Stops on your route ({ride.stops.length})</h3>
              <div className="table-wrap">
                <table className="cf-table">
                  <thead>
                    <tr><th>#</th><th>Stop</th><th style={{ textAlign: "right" }}>Time</th></tr>
                  </thead>
                  <tbody>
                    {ride.stops.map((s, i) => {
                      const mine = s.id === ride.myStopId;
                      return (
                        <tr key={s.id} style={mine ? { background: "var(--brand-soft)" } : undefined}>
                          <td className="tabular muted">{s.order ?? i + 1}</td>
                          <td style={{ fontWeight: mine ? 700 : 400 }}>{s.name}{mine ? " (Your stop)" : ""}</td>
                          <td className="tabular" style={{ textAlign: "right" }}>{to12h(s.plannedTime) || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudentRadarView({ isDark }: { isDark: boolean }) {
  const mapRef = useRef<TransitMapHandle | null>(null);
  const [ride, setRide] = useState<PublicRide | null>(null);
  const [live, setLive] = useState<RideLive | null>(null);

  const load = useCallback(async () => {
    const [rRes, lRes] = await Promise.all([
      window.campusfleetDesktop.api("/api/students/ride"),
      window.campusfleetDesktop.api("/api/students/ride/live"),
    ]);
    if (rRes.ok && rRes.data?.success) setRide(rRes.data.ride as PublicRide);
    if (lRes.ok && lRes.data?.success) setLive(lRes.data.live as RideLive);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 12_000);
    return () => clearInterval(t);
  }, [load]);

  const stops = useMemo<MapStop[]>(
    () =>
      (ride?.stops ?? [])
        .filter((s) => typeof s.latitude === "number" && typeof s.longitude === "number")
        .map((s) => ({ id: s.id, name: s.name, latitude: s.latitude!, longitude: s.longitude!, isMine: s.id === ride?.myStopId })),
    [ride?.stops, ride?.myStopId]
  );

  const buses = useMemo<MapBus[]>(
    () =>
      live?.bus
        ? [{ id: ride?.busId ?? "bus", label: ride?.busNumber ? `Bus ${ride.busNumber}` : "Bus", latitude: live.bus.latitude, longitude: live.bus.longitude, stale: live.bus.ageSeconds > 180 }]
        : [],
    [live?.bus, ride?.busId, ride?.busNumber]
  );

  const myStop = ride?.stops.find((s) => s.id === ride.myStopId);
  const etaMins =
    live?.bus && myStop && typeof myStop.latitude === "number" && typeof myStop.longitude === "number"
      ? Math.max(1, Math.round((haversineKm(live.bus.latitude, live.bus.longitude, myStop.latitude, myStop.longitude) / Math.max(12, live.bus.speedKmh || 22)) * 60))
      : null;

  return (
    <div className="content-flush">
      <div style={{ width: 320, borderRight: "1px solid var(--border)", padding: 16, overflowY: "auto", background: "var(--card)", display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="space-between">
          <Badge tone={live?.bus ? "green" : "neutral"} dot={Boolean(live?.bus)}>{live?.bus ? "Live GPS" : live?.status || "Idle"}</Badge>
          <Button variant="ghost" onClick={() => mapRef.current?.fitAll()}><LocateFixed size={14} /> Fit</Button>
        </div>
        <div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{ride?.busNumber ? `Bus ${ride.busNumber}` : "No active bus"}</div>
          <div className="text-sm muted">{ride?.routeName || "Route not set"}</div>
        </div>
        {etaMins ? (
          <div className="stat">
            <div className="stat-val">~{etaMins} min</div>
            <div className="stat-lbl">estimated arrival</div>
          </div>
        ) : null}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {stops.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`nav-item${s.isMine ? " active" : ""}`}
              onClick={() => mapRef.current?.focusPoint(s.latitude, s.longitude, 16)}
            >
              <MapPin size={14} /> <span className="truncate">{s.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <TransitMap ref={mapRef} isDark={isDark} stops={stops} buses={buses} homeCoords={ride?.home} routeColor={ride?.routeColor} />
      </div>
    </div>
  );
}

export function StudentPassView() {
  const [pass, setPass] = useState<any>(null);
  const [bus, setBus] = useState<any>(null);
  const [colours, setColours] = useState<{ serverNow: number; from: number; colours: string[] } | null>(null);
  const [offset, setOffset] = useState(0);
  const [shade, setShade] = useState("#ede9fe");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await window.campusfleetDesktop.api("/api/students/pass-token");
    if (!res.ok || !res.data?.success) {
      setError(res.data?.error || "Could not load your pass.");
      return;
    }
    setPass(res.data.pass);
    setBus(res.data.bus);
    if (res.data.colours?.colours?.length) {
      setColours(res.data.colours);
      setOffset(Number(res.data.colours.serverNow) - Date.now());
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 45_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!colours?.colours?.length) return;
    const t = setInterval(() => {
      const idx = Math.floor((Date.now() + offset) / 1000) - colours.from;
      if (idx >= 0 && idx < colours.colours.length) setShade(colours.colours[idx]);
    }, 1000);
    return () => clearInterval(t);
  }, [colours, offset]);

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 460, alignItems: "center" }}>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div className="card" style={{ background: shade, color: "#0f172a", width: "100%", alignItems: "center", textAlign: "center", padding: 28 }}>
          <Badge tone="brand">Live backup pass</Badge>
          <div style={{ fontSize: 28, fontWeight: 900 }}>{bus?.busNumber ? `Bus ${bus.busNumber}` : "No bus assigned"}</div>
          {bus?.shiftName ? <div style={{ fontWeight: 600 }}>{bus.shiftName}</div> : null}
          <div style={{ background: "#ffffff", padding: 18, borderRadius: 16, margin: "8px 0" }}>
            {pass ? <QRCodeSVG value={JSON.stringify(pass)} size={210} /> : <span className="muted">Loading pass…</span>}
          </div>
          <p className="text-xs" style={{ color: "#1e293b", margin: 0 }}>
            Background shade changes every second as an anti-screenshot check.
          </p>
          <Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
        </div>
      </div>
    </div>
  );
}

export function StudentWalletView() {
  const [plan, setPlan] = useState<any>(null);
  const [walletData, setWalletData] = useState<any>(null);
  const [amount, setAmount] = useState("500");
  const [msg, setMsg] = useState<{ tone: "info" | "danger" | "success"; text: string } | null>(null);

  const load = useCallback(async () => {
    const [pRes, wRes] = await Promise.all([
      window.campusfleetDesktop.api("/api/students/plan"),
      window.campusfleetDesktop.api("/api/students/wallet"),
    ]);
    if (pRes.ok && pRes.data?.success) setPlan(pRes.data.plan);
    if (wRes.ok && wRes.data?.success) setWalletData(wRes.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pay = async (purpose: string, extra?: Record<string, unknown>) => {
    setMsg(null);
    const res = await window.campusfleetDesktop.api("/api/payments/razorpay/create-link", {
      method: "POST",
      body: { purpose, callbackPath: purpose === "WALLET_TOPUP" ? "/portal/wallet" : "/portal/plan", ...(extra || {}) },
    });
    if (!res.ok || !res.data?.short_url) {
      setMsg({ tone: "danger", text: res.data?.error || "Could not create Razorpay link." });
      return;
    }
    await window.campusfleetDesktop.openExternal(String(res.data.short_url));
    setMsg({ tone: "info", text: "Razorpay checkout opened in your browser. Click Refresh once paid." });
  };

  const w = walletData?.wallet;
  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 820 }}>
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <div className="grid-2">
          <div className="card">
            <Badge tone={plan?.passActive ? "green" : "brand"}>Pass &amp; Plan</Badge>
            <div style={{ fontSize: 22, fontWeight: 700 }}>
              {plan?.passActive ? "Semester pass active" : plan?.mode === "PER_TRIP" ? "Pay per trip" : "Not active yet"}
            </div>
            {walletData?.pass ? (
              <div className="text-sm muted tabular">
                Due: {formatRupees(walletData.pass.feeDuePaise)} · Wallet: {formatRupees(walletData.pass.fromWalletPaise)} · Pay now: {formatRupees(walletData.pass.payNowPaise)}
              </div>
            ) : null}
            {!plan?.passActive && plan?.passEnabled ? (
              <Button variant="primary" onClick={() => void pay((walletData?.pass?.fromWalletPaise ?? 0) > 0 ? "PASS_TOPUP" : "PASS")}>
                <CreditCard size={15} /> Pay semester pass
              </Button>
            ) : null}
          </div>

          <div className="card">
            <Badge tone="brand">Wallet Balance</Badge>
            <div className="stat-val" style={{ fontSize: 34 }}>{formatRupees(w?.walletBalancePaise ?? 0)}</div>
            <div className="row">
              <input className="input" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="500" />
              <Button variant="secondary" onClick={() => void pay("WALLET_TOPUP", { amountRupees: Number(amount) })}>
                <PlusCircle size={15} /> Add money
              </Button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="space-between">
            <h3 className="card-title">Wallet ledger</h3>
            <Button variant="ghost" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
          </div>
          {!w?.ledger?.length ? (
            <div className="text-sm muted">No wallet transactions yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="cf-table">
                <thead><tr><th>Event</th><th>Note</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
                <tbody>
                  {w.ledger.slice(0, 30).map((item: any) => (
                    <tr key={item.id}>
                      <td style={{ fontWeight: 600 }}>{String(item.kind).replace(/_/g, " ")}</td>
                      <td className="muted">{item.note || "—"}</td>
                      <td className="tabular" style={{ textAlign: "right", fontWeight: 700, color: item.amountPaise >= 0 ? "var(--success)" : "var(--danger)" }}>
                        {item.amountPaise >= 0 ? "+" : ""}{formatRupees(item.amountPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function StudentLeaveEarlyView() {
  const [state, setState] = useState<any>(null);
  const [shiftId, setShiftId] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/students/early-departure");
    if (res.ok && res.data?.success) {
      setState(res.data);
      if (!shiftId && res.data.options?.[0]?.shiftId) setShiftId(res.data.options[0].shiftId);
    }
  }, [shiftId]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const res = await window.campusfleetDesktop.api("/api/students/early-departure", {
      method: "POST",
      body: { shiftId, reason: reason.trim() },
    });
    if (!res.ok || !res.data?.success) {
      setMsg({ tone: "danger", text: res.data?.error || "Could not submit request." });
      return;
    }
    setReason("");
    setState(res.data);
    setMsg({ tone: "success", text: "Leave-early request sent to your teacher." });
  };

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 720 }}>
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <div className="card">
          <h3 className="card-title">Request an earlier bus</h3>
          {state?.options?.length ? (
            <form onSubmit={(e) => void submit(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <Segmented
                options={state.options.map((o: any) => ({ value: o.shiftId, label: `${o.shiftName} (${to12h(o.departs)})` }))}
                value={shiftId}
                onChange={setShiftId}
              />
              <Field label="Reason">
                <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Short reason for leaving early…" />
              </Field>
              <div><Button type="submit" variant="primary" disabled={reason.trim().length < 5}>Send request</Button></div>
            </form>
          ) : (
            <div className="text-sm muted">{state?.blocked || "No earlier shifts available today."}</div>
          )}
        </div>

        <div className="card">
          <h3 className="card-title">Today&apos;s requests</h3>
          {!state?.today?.length ? (
            <div className="text-sm muted">No requests today.</div>
          ) : (
            state.today.map((r: any) => (
              <div key={r.id} className="space-between" style={{ padding: "10px 0", borderTop: "1px solid var(--border)" }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{r.shiftName || "Earlier shift"} {r.departs ? `· ${to12h(r.departs)}` : ""}</div>
                  <div className="text-xs muted">{r.reason}</div>
                </div>
                <Badge tone={r.status === "APPROVED" ? "green" : r.status === "REJECTED" ? "red" : "amber"}>{r.status}</Badge>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
