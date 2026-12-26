import { useState } from "react";
import Door from "./Door";
import { login } from "./api";

export default function Login({ onLogin, notice }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      onLogin(await login(username.trim(), password));
    } catch (err) {
      setError(err.status === 401 ? "Wrong username or password." : err.message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div className="login-art">
        <Door state="CLOSED" />
      </div>

      <form className="login-form" onSubmit={handleSubmit}>
        <h1>Smart Access Control</h1>
        <p className="muted">Sign in to see who used the door and to control it.</p>

        {notice && !error && <p className="note">{notice}</p>}

        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>

        {error && <p className="note note-bad" role="alert">{error}</p>}

        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
