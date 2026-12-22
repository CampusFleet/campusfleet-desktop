import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, Download, HardDrive, LogOut, MessageSquare, RefreshCw, Send, Trash2 } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Segmented } from "../components/ui";
import { formatRoleLabel, initialsOf } from "../lib/format";
import type { DesktopUser, ThemeMode } from "../lib/types";

interface Conversation {
  id: string;
  name?: string;
  title?: string;
  lastMessageText?: string | null;
  unreadCount?: number;
}

interface ChatMsg {
  id: string;
  senderName: string;
  text: string;
  mine?: boolean;
  poll?: { question: string; totalVotes?: number; options: Array<{ id: string; text: string; votes?: number }> } | null;
}

export function ChatView() {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [busNotice, setBusNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const loadConvs = useCallback(async () => {
    const res = await window.campusfleetDesktop.api("/api/chat/conversations");
    if (res.ok && res.data?.success) {
      const list = Array.isArray(res.data.conversations) ? (res.data.conversations as Conversation[]) : [];
      setConvs(list);
      if (res.data.busNotice) setBusNotice(String(res.data.busNotice));
      setActive((prev) => prev || list[0] || null);
    }
  }, []);

  const loadMsgs = useCallback(async (id: string) => {
    const res = await window.campusfleetDesktop.api(`/api/chat/messages?conversationId=${encodeURIComponent(id)}`);
    if (res.ok && res.data?.success) {
      setMessages(Array.isArray(res.data.messages) ? (res.data.messages as ChatMsg[]) : []);
    }
  }, []);

  useEffect(() => {
    void loadConvs();
  }, [loadConvs]);

  useEffect(() => {
    if (!active) return;
    void loadMsgs(active.id);
    const t = setInterval(() => void loadMsgs(active.id), 10_000);
    return () => clearInterval(t);
  }, [active, loadMsgs]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !draft.trim() || sending) return;
    setSending(true);
    try {
      const res = await window.campusfleetDesktop.api("/api/chat/messages", {
        method: "POST",
        body: { conversationId: active.id, text: draft.trim() },
      });
      if (res.ok && res.data?.success && res.data.message) {
        setDraft("");
        setMessages((prev) => [...prev, res.data.message as ChatMsg]);
      }
    } finally {
      setSending(false);
    }
  };

  const vote = async (messageId: string, optionId: string) => {
    const res = await window.campusfleetDesktop.api("/api/chat/polls", {
      method: "POST",
      body: { messageId, optionId },
    });
    if (res.ok && res.data?.success && res.data.poll) {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, poll: res.data.poll } : m)));
    }
  };

  return (
    <div className="chat-shell">
      <div className="chat-list">
        {busNotice ? <Alert tone="info">{busNotice}</Alert> : null}
        {convs.length === 0 ? (
          <EmptyState icon={<MessageSquare size={22} />} title="No chats" description="Transit groups appear here." />
        ) : (
          convs.map((c) => {
            const isSel = active?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                className={`nav-item${isSel ? " active" : ""}`}
                style={{ flexDirection: "column", alignItems: "flex-start", padding: "10px 12px", minHeight: 54, gap: 2 }}
                onClick={() => setActive(c)}
              >
                <div className="space-between" style={{ width: "100%" }}>
                  <span className="truncate" style={{ fontWeight: 600 }}>{c.name || c.title || "Group chat"}</span>
                  {c.unreadCount ? <Badge tone="brand">{c.unreadCount}</Badge> : null}
                </div>
                {c.lastMessageText ? (
                  <span className="text-xs muted truncate" style={{ width: "100%" }}>{c.lastMessageText}</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>

      <div className="chat-thread">
        {!active ? (
          <EmptyState icon={<MessageSquare size={24} />} title="Select a conversation" description="Pick a group on the left to read and send messages." />
        ) : (
          <>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--border)", background: "var(--card)", fontWeight: 600 }}>
              {active.name || active.title || "Chat"}
            </div>
            <div className="chat-messages">
              {messages.map((m) => (
                <div key={m.id} className={`chat-bubble ${m.mine ? "mine" : "other"}`}>
                  {!m.mine ? (
                    <div className="text-xs" style={{ fontWeight: 700, color: "var(--primary)", marginBottom: 2 }}>
                      {m.senderName}
                    </div>
                  ) : null}
                  <div>{m.text}</div>
                  {m.poll?.options?.length ? (
                    <div style={{ marginTop: 8 }}>
                      {m.poll.question ? <div style={{ fontWeight: 600, fontSize: 13 }}>{m.poll.question}</div> : null}
                      {m.poll.options.map((o) => {
                        const total = Math.max(1, m.poll?.totalVotes ?? m.poll!.options.reduce((s, x) => s + (x.votes ?? 0), 0));
                        const pct = Math.round(((o.votes ?? 0) / total) * 100);
                        return (
                          <button key={o.id} type="button" className="poll-opt" onClick={() => void vote(m.id, o.id)}>
                            <span>{o.text}</span>
                            <span className="tabular">{o.votes ?? 0} ({pct}%)</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <form className="chat-composer" onSubmit={(e) => void send(e)}>
              <input className="input" placeholder="Write a message…" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <Button type="submit" variant="primary" disabled={sending || !draft.trim()}>
                <Send size={15} /> Send
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

interface AlertItem {
  id: string;
  title: string;
  message: string;
  isRead?: boolean;
  createdAt?: string;
}

export function AlertsView() {
  const [items, setItems] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.campusfleetDesktop.api("/api/notifications?audience=all");
      if (res.ok && res.data?.success) {
        const list = Array.isArray(res.data.notifications) ? res.data.notifications : Array.isArray(res.data.items) ? res.data.items : [];
        setItems(list as AlertItem[]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markAll = async () => {
    const res = await window.campusfleetDesktop.api("/api/notifications", {
      method: "PATCH",
      body: { all: true, audience: "all" },
    });
    if (res.ok) setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
  };

  return (
    <div className="content">
      <div className="content-inner">
        <div className="space-between">
          <div className="row">
            <Badge tone="brand">{items.filter((x) => !x.isRead).length} unread</Badge>
          </div>
          <div className="row">
            <Button variant="secondary" loading={loading} onClick={() => void load()}>
              <RefreshCw size={14} /> Refresh
            </Button>
            {items.some((x) => !x.isRead) ? (
              <Button variant="ghost" onClick={() => void markAll()}>
                <CheckCheck size={15} /> Mark all read
              </Button>
            ) : null}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="card">
            <EmptyState icon={<Bell size={24} />} title="No alerts yet" description="Bus updates, seat notices, and dispatch alerts appear here." />
          </div>
        ) : (
          items.map((a) => (
            <div
              key={a.id}
              className="card"
              style={a.isRead ? undefined : { background: "var(--brand-soft)", borderColor: "var(--brand-border)" }}
            >
              <div className="space-between">
                <span style={{ fontWeight: 600 }}>{a.title}</span>
                {a.createdAt ? (
                  <span className="text-xs muted">
                    {new Date(a.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                ) : null}
              </div>
              <div className="text-sm muted">{a.message}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SettingsView({
  user,
  themeMode,
  onSetTheme,
  onSignOut,
}: {
  user: DesktopUser;
  themeMode: ThemeMode;
  onSetTheme: (m: ThemeMode) => void;
  onSignOut: () => void;
}) {
  const [snapMsg, setSnapMsg] = useState("Offline snapshot caches fleet buses, routes, and trips on this computer.");
  const [snapSavedAt, setSnapSavedAt] = useState<string | null>(null);

  useEffect(() => {
    void window.campusfleetDesktop.getOfflineSnapshot().then((s) => {
      if (s?.savedAt) setSnapSavedAt(new Date(s.savedAt).toLocaleString("en-IN"));
    });
  }, []);

  const refreshSnap = async () => {
    const snap = await window.campusfleetDesktop.refreshOfflineSnapshot();
    if (snap?.savedAt) {
      setSnapSavedAt(new Date(snap.savedAt).toLocaleString("en-IN"));
      setSnapMsg("Offline snapshot refreshed.");
    } else {
      setSnapMsg("Could not refresh snapshot right now.");
    }
  };

  const clearSnap = async () => {
    await window.campusfleetDesktop.clearOfflineSnapshot();
    setSnapSavedAt(null);
    setSnapMsg("Offline snapshot cleared.");
  };

  return (
    <div className="content">
      <div className="content-inner" style={{ maxWidth: 720 }}>
        <div className="card">
          <div className="row" style={{ gap: 14 }}>
            {user.photoUrl ? (
              <img src={user.photoUrl} alt="" className="avatar" style={{ width: 52, height: 52 }} />
            ) : (
              <div className="avatar" style={{ width: 52, height: 52, fontSize: 16 }}>{initialsOf(user.fullName)}</div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{user.fullName}</div>
              <div className="text-sm muted">{user.email}</div>
              <div style={{ marginTop: 6 }}>
                <Badge tone="brand">{formatRoleLabel(user.role)}</Badge>
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title">Appearance</h3>
          <Segmented<ThemeMode>
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            value={themeMode}
            onChange={onSetTheme}
          />
        </div>

        <div className="card">
          <div className="row">
            <HardDrive size={17} />
            <h3 className="card-title">Offline snapshot cache</h3>
          </div>
          <p className="text-sm muted" style={{ margin: 0 }}>
            {snapMsg} {snapSavedAt ? `Last saved: ${snapSavedAt}.` : ""}
          </p>
          <div className="row-wrap">
            <Button variant="secondary" onClick={() => void refreshSnap()}>
              <RefreshCw size={14} /> Refresh now
            </Button>
            <Button variant="danger" onClick={() => void clearSnap()}>
              <Trash2 size={14} /> Clear cache
            </Button>
          </div>
        </div>

        <div className="card">
          <div className="row">
            <Download size={17} />
            <h3 className="card-title">Desktop app updates</h3>
          </div>
          <p className="text-sm muted" style={{ margin: 0 }}>
            CampusFleet Desktop v{window.campusfleetDesktop.version} ({window.campusfleetDesktop.platform}).
          </p>
          <div>
            <Button variant="secondary" onClick={() => void window.campusfleetDesktop.checkUpdates()}>
              Check for updates
            </Button>
          </div>
        </div>

        <div className="card">
          <Button variant="danger" size="lg" block onClick={onSignOut}>
            <LogOut size={16} /> Sign out
          </Button>
        </div>
      </div>
    </div>
  );
}
