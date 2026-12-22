import { useEffect, useState } from "react";
import { ArrowRight, Moon, ShieldCheck, Sun } from "lucide-react";
import { Alert, BrandMark, Button, Field, GoogleMark } from "../components/ui";
import type { DesktopUser, ThemeMode } from "../lib/types";

export function LoginView({
  isDark,
  onToggleTheme,
  onAuthenticated,
}: {
  isDark: boolean;
  onToggleTheme: (next: ThemeMode) => void;
  onAuthenticated: (user: DesktopUser) => void;
}) {
  const [step, setStep] = useState<"email" | "otp">("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    const offErr = window.campusfleetDesktop.onAuthError((msg) => {
      setGoogleBusy(false);
      setError(msg || "Google sign-in could not be completed.");
    });
    const offAuth = window.campusfleetDesktop.onAuthChanged((u) => {
      if (u) {
        setGoogleBusy(false);
        onAuthenticated(u);
      }
    });
    return () => {
      offErr();
      offAuth();
    };
  }, [onAuthenticated]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const handleGoogle = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      await window.campusfleetDesktop.startGoogleSignIn();
    } catch {
      setGoogleBusy(false);
      setError("Could not launch your browser for Google sign-in.");
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    try {
      const res = await window.campusfleetDesktop.sendOtp(clean);
      if (!res.ok) throw new Error(res.error || "Could not send code.");
      setStep("otp");
      setResendIn(30);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(otp.trim())) {
      setError("Enter the 6-digit code sent to your email.");
      return;
    }
    setBusy(true);
    try {
      const res = await window.campusfleetDesktop.verifyOtp(email.trim().toLowerCase(), otp.trim());
      if (!res.ok || !res.user) throw new Error(res.error || "Invalid or expired code.");
      onAuthenticated(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <aside className="login-brand">
        <BrandMark light />
        <div style={{ maxWidth: 380 }}>
          <h1 style={{ fontSize: 38, fontWeight: 700, lineHeight: 1.12, margin: "0 0 14px", letterSpacing: -0.6 }}>
            Campus buses, <span style={{ color: "#ddd6fe" }}>in one native workspace.</span>
          </h1>
          <p style={{ fontSize: 15, lineHeight: 1.6, color: "rgba(255,255,255,0.86)", margin: 0 }}>
            Live fleet telemetry, dispatch tools, security alerts, passes, payroll, and campus management — encrypted on this computer.
          </p>
        </div>
        <div className="row" style={{ fontSize: 13, color: "rgba(255,255,255,0.85)" }}>
          <ShieldCheck size={16} />
          <span>Encrypted session stored via OS keychain</span>
        </div>
      </aside>

      <main className="login-form-pane">
        <div className="login-drag-bar">
          <button
            type="button"
            className="icon-btn icon-btn-ghost"
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            onClick={() => onToggleTheme(isDark ? "light" : "dark")}
          >
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>

        <div className="login-center">
          <div className="login-card">
            <div>
              <h2 style={{ fontSize: 26, fontWeight: 700, margin: "0 0 4px" }}>
                {step === "email" ? "Sign in" : "Enter your code"}
              </h2>
              <p className="muted" style={{ margin: 0 }}>
                {step === "email"
                  ? "Use Google or a 6-digit code sent to your college email."
                  : `We sent a 6-digit code to ${email.trim().toLowerCase()}.`}
              </p>
            </div>

            {error ? <Alert tone="danger">{error}</Alert> : null}

            {step === "email" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <Button variant="secondary" size="lg" block loading={googleBusy} disabled={busy} onClick={() => void handleGoogle()}>
                  {!googleBusy ? <GoogleMark /> : null}
                  <span>{googleBusy ? "Waiting for browser…" : "Continue with Google"}</span>
                </Button>

                {googleBusy ? (
                  <p className="text-xs muted" style={{ textAlign: "center", margin: 0 }}>
                    Complete sign-in in your browser; CampusFleet will open automatically.{" "}
                    <button
                      type="button"
                      onClick={() => setGoogleBusy(false)}
                      style={{ background: "none", border: "none", color: "var(--primary)", cursor: "pointer", padding: 0, fontWeight: 600 }}
                    >
                      Cancel
                    </button>
                  </p>
                ) : null}

                <div className="row" style={{ gap: 10 }}>
                  <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
                  <span className="text-xs muted">or use email code</span>
                  <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
                </div>

                <form onSubmit={(e) => void handleSend(e)} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <Field label="Email address">
                    <input
                      className="input"
                      type="email"
                      autoFocus
                      placeholder="name@gehu.ac.in"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!email.trim() || googleBusy}>
                    <span>{busy ? "Sending code…" : "Send sign-in code"}</span>
                    {!busy ? <ArrowRight size={16} /> : null}
                  </Button>
                </form>
              </div>
            ) : (
              <form onSubmit={(e) => void handleVerify(e)} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <Field label="6-digit code" hint="Paste or type the code from your inbox.">
                  <input
                    className="input tabular"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    placeholder="······"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    style={{ textAlign: "center", fontSize: 24, fontWeight: 700, letterSpacing: 10, minHeight: 54 }}
                  />
                </Field>
                <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={otp.trim().length !== 6}>
                  Verify &amp; sign in
                </Button>
                <div className="space-between">
                  <Button type="button" variant="ghost" disabled={resendIn > 0 || busy} onClick={() => void handleSend()}>
                    {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setStep("email");
                      setOtp("");
                      setError(null);
                    }}
                  >
                    Use a different email
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
