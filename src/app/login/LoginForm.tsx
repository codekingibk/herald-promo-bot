"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function LoginForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Login failed");
        setBusy(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Network error — try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <div className="brand">
          <div className="brand-mark">H</div>
          <div>
            <div className="brand-name">Herald</div>
            <div className="brand-sub">AI promo bot</div>
          </div>
        </div>
        <h1>Sign in to the console</h1>
        <p>Private dashboard for the Telegram marketing bot.</p>

        {!configured && (
          <div className="banner bad" style={{ marginBottom: 14 }}>
            <div>
              <strong>DASHBOARD_PASSWORD is not set.</strong>
              <div>Add it to the environment variables (Vercel → Project → Settings → Environment Variables).</div>
            </div>
          </div>
        )}

        <form onSubmit={submit} className="stack" style={{ gap: 12 }}>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <input
              id="pw"
              className="input"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Dashboard password"
            />
          </div>
          {error && (
            <div className="badge bad" style={{ alignSelf: "flex-start" }}>
              {error}
            </div>
          )}
          <button className="btn primary" type="submit" disabled={busy || !password}>
            {busy ? <span className="spin" /> : null}
            {busy ? "Checking…" : "Enter console"}
          </button>
        </form>
      </div>
    </div>
  );
}
