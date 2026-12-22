export function to12h(t: string | null | undefined): string | null {
  if (!t) return null;
  const parts = t.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return t;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function formatRupees(paise: number): string {
  const val = (Number(paise) || 0) / 100;
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: val % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function formatDateLabel(ymd: string | null | undefined): string | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const parsed = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const diff = Math.round((parsed.getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function initialsOf(name: string | null | undefined): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatRoleLabel(role: string | null | undefined): string {
  if (!role) return "User";
  return role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function makeEventId(): string {
  return `desk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function buildSeatRows(bus: {
  capacity?: number | null;
  seatLayout?: string | null;
  totalRows?: number | null;
  seatMap?: { layout?: string; rows?: number; backBench?: boolean; removed?: string[] } | null;
}) {
  const layout = bus.seatMap?.layout || bus.seatLayout || "2x2";
  const [lStr, rStr] = layout.split("x");
  const leftCount = Math.max(1, Number(lStr) || 2);
  const rightCount = Math.max(1, Number(rStr) || 2);
  const perRow = leftCount + rightCount;
  const backBench = bus.seatMap?.backBench ?? true;
  const rowsCount =
    bus.seatMap?.rows ||
    bus.totalRows ||
    Math.max(4, Math.ceil(Math.max(12, Number(bus.capacity) || 40) / perRow));
  const removed = new Set((bus.seatMap?.removed || []).map((s) => s.toUpperCase()));
  const letters = ["A", "B", "C", "D", "E", "F"];
  const allSeats: string[] = [];
  const rows = [];
  for (let r = 1; r <= rowsCount; r++) {
    const isLast = backBench && r === rowsCount;
    const left = letters.slice(0, leftCount).map((ch) => {
      const code = `${r}${ch}`;
      const exists = !removed.has(code);
      if (exists) allSeats.push(code);
      return { code, exists };
    });
    const middle = isLast
      ? (() => {
          const code = `${r}M`;
          const exists = !removed.has(code);
          if (exists) allSeats.push(code);
          return { code, exists };
        })()
      : null;
    const right = letters.slice(leftCount, leftCount + rightCount).map((ch) => {
      const code = `${r}${ch}`;
      const exists = !removed.has(code);
      if (exists) allSeats.push(code);
      return { code, exists };
    });
    rows.push({ row: r, left, middle, right });
  }
  return { rows, allSeats };
}
