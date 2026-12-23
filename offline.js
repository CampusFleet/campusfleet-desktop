// Offline page logic (served as cf-shell://local/offline.js; no inline script so the CSP can forbid it).
// Data comes only from window.campusfleetOffline (preload.js) and is written with textContent.
(function () {
  const api = /** @type {any} */ (window).campusfleetOffline;
  const statusLine = document.getElementById("status-line");
  const retryBtn = document.getElementById("retry-btn");
  const clearBtn = document.getElementById("clear-btn");
  const emptyCard = document.getElementById("empty-card");
  const snapshotView = document.getElementById("snapshot-view");
  const metaHeading = document.getElementById("meta-heading");
  const statsGrid = document.getElementById("stats-grid");
  const searchInput = /** @type {HTMLInputElement} */ (document.getElementById("search-input"));
  const shiftsList = document.getElementById("shifts-list");
  const routesList = document.getElementById("routes-list");
  const busesList = document.getElementById("buses-list");
  const tripsList = document.getElementById("trips-list");

  let currentSnapshot = null;
  let countdown = 10;

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function addRow(list, title, subtitle) {
    const li = document.createElement("li");
    const t = document.createElement("div");
    t.style.fontWeight = "600";
    t.textContent = title;
    li.appendChild(t);
    if (subtitle) {
      const s = document.createElement("div");
      s.className = "sub";
      s.textContent = subtitle;
      li.appendChild(s);
    }
    list.appendChild(li);
  }

  function renderEmptyList(list, text) {
    const li = document.createElement("li");
    li.className = "sub";
    li.textContent = text;
    list.appendChild(li);
  }

  function formatSaved(iso) {
    if (!iso) return "unknown time";
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "unknown time";
    return new Date(ms).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  }

  function renderSnapshot(snap) {
    currentSnapshot = snap;
    if (!snap) {
      emptyCard.classList.remove("hidden");
      snapshotView.classList.add("hidden");
      updateStatus();
      return;
    }
    emptyCard.classList.add("hidden");
    snapshotView.classList.remove("hidden");
    metaHeading.textContent = snap.scope === "manage"
      ? "Saved fleet summary"
      : "Saved transit schedule";

    clearNode(statsGrid);
    const statPairs = [
      ["Buses", snap.counts?.buses ?? 0],
      ["Routes", snap.counts?.routes ?? 0],
      ["Shifts", snap.counts?.shifts ?? 0],
      ["Stops", snap.counts?.stops ?? 0],
      ["Trips", snap.counts?.trips ?? 0],
    ];
    for (const [label, value] of statPairs) {
      const box = document.createElement("div");
      box.className = "stat";
      const v = document.createElement("div");
      v.className = "stat-val";
      v.textContent = String(value);
      const l = document.createElement("div");
      l.className = "stat-lbl";
      l.textContent = label;
      box.appendChild(v);
      box.appendChild(l);
      statsGrid.appendChild(box);
    }
    renderLists();
    updateStatus();
  }

  function renderLists() {
    const snap = currentSnapshot;
    if (!snap) return;
    const q = (searchInput.value || "").trim().toLowerCase();
    const match = (s) => !q || String(s || "").toLowerCase().includes(q);

    clearNode(shiftsList);
    const shifts = (snap.shifts || []).filter((s) => match(s.name + " " + s.direction + " " + s.startTime));
    if (!shifts.length) renderEmptyList(shiftsList, "No shifts in snapshot.");
    for (const s of shifts.slice(0, 30)) {
      addRow(shiftsList, s.name || "Shift", [s.startTime && s.endTime ? s.startTime + " – " + s.endTime : s.startTime, s.direction].filter(Boolean).join(" · "));
    }

    clearNode(routesList);
    const routes = (snap.routes || []).filter((r) => match(r.name + " " + r.routeKind));
    if (!routes.length) renderEmptyList(routesList, "No routes in snapshot.");
    for (const r of routes.slice(0, 40)) {
      addRow(routesList, r.name || "Route", [r.routeKind, r.stopCount != null ? r.stopCount + " stops" : ""].filter(Boolean).join(" · "));
    }

    clearNode(busesList);
    const buses = (snap.buses || []).filter((b) => match("bus " + b.busNumber + " " + b.registrationNo + " " + b.status));
    if (!buses.length) renderEmptyList(busesList, "No buses in snapshot.");
    for (const b of buses.slice(0, 50)) {
      const label = b.busNumber != null ? "Bus " + b.busNumber : "Bus";
      addRow(busesList, label, [b.registrationNo, b.capacity != null ? b.capacity + " seats" : "", b.status].filter(Boolean).join(" · "));
    }

    clearNode(tripsList);
    const trips = (snap.trips || []).filter((t) => match("bus " + t.busNumber + " " + t.routeName + " " + t.shiftName + " " + t.status));
    if (!trips.length) renderEmptyList(tripsList, "No trips in snapshot.");
    for (const t of trips.slice(0, 40)) {
      const label = [t.busNumber != null ? "Bus " + t.busNumber : "Trip", t.shiftName].filter(Boolean).join(" · ");
      addRow(tripsList, label, [t.routeName, t.date, t.status].filter(Boolean).join(" · "));
    }
  }

  function updateStatus() {
    const savedText = currentSnapshot?.savedAt ? "Last saved " + formatSaved(currentSnapshot.savedAt) + " · " : "";
    statusLine.textContent = savedText + "Retrying in " + countdown + "s…";
  }

  let reconnecting = false;
  async function tryReconnect() {
    if (reconnecting) return;
    reconnecting = true;
    statusLine.textContent = "Reconnecting…";
    let ok = false;
    try {
      ok = api?.retryOnline ? await api.retryOnline() : false;
    } catch {
      ok = false;
    }
    reconnecting = false;
    if (!ok) {
      countdown = 10;
      updateStatus();
    }
  }

  retryBtn.addEventListener("click", () => void tryReconnect());
  clearBtn.addEventListener("click", async () => {
    if (api?.clearSnapshot) await api.clearSnapshot();
    renderSnapshot(null);
  });
  searchInput.addEventListener("input", renderLists);

  if (api?.getSnapshot) {
    void api.getSnapshot().then(renderSnapshot);
  } else {
    renderSnapshot(null);
  }
  if (api?.onSnapshotUpdated) {
    api.onSnapshotUpdated(renderSnapshot);
  }

  setInterval(() => {
    if (reconnecting) return;
    countdown -= 1;
    if (countdown <= 0) {
      countdown = 10;
      void tryReconnect();
    } else {
      updateStatus();
    }
  }, 1000);
})();
