import { useCallback, useEffect, useState } from "react";
import Door from "./Door";
import EventLog from "./EventLog";
import { loadDashboard, sendCommand } from "./api";
import { formatDay, formatTime, parseUtc } from "./time";

const REFRESH_MS = 1500;

const DOOR_COPY = {
  OPEN: ["Open", "Unlocked now. It locks itself again after about 3 seconds."],
  CLOSED: ["Closed", "Locked. Authorized cards can open it."],
  LOCKDOWN: ["Lockdown", "Every card is refused until lockdown ends."],
  OFFLINE: ["Offline", "The door isn't reporting, so its state is unknown."],
};

const COMMAND_COPY = {
  open: "Open request sent. The door picks it up within a few seconds.",
  buzzer_test: "Buzzer test sent. Listen for three beeps.",
  lockdown_on: "Lockdown request sent.",
  lockdown_off: "Request to end lockdown sent.",
};

export default function Dashboard({ session, onSignOut }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const handleError = useCallback(
    (err) => {
      if (err.status === 401) onSignOut("Your session ended. Sign in again.");
      else setError(err.message);
    },
    [onSignOut]
  );

  useEffect(() => {
    let active = true;
    let timer;

    // Wait for each refresh to finish so a slow server never gets a backlog.
    async function refresh() {
      try {
        const next = await loadDashboard();
        if (!active) return;
        setData(next);
        setError("");
      } catch (err) {
        if (!active) return;
        handleError(err);
      }
      timer = setTimeout(refresh, REFRESH_MS);
    }

    refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [handleError]);

  const device = data?.device;
  const online = Boolean(device?.online) && !error;
  const state = online ? device.door_status : "OFFLINE";

  return (
    <div className="page">
      <header className="topbar">
        <h1>Smart Access Control</h1>
        <div className="account">
          <span>
            {session.username} <span className="muted">({session.role})</span>
          </span>
          <button className="btn btn-quiet" onClick={() => onSignOut()}>Sign out</button>
        </div>
      </header>

      {error && <p className="note note-bad" role="alert">{error}</p>}

      {!data ? (
        !error && <p className="muted">Loading…</p>
      ) : (
        <main>
          <DoorPanel
            state={state}
            lastSeen={device?.last_seen}
            isAdmin={session.role === "admin"}
            onError={handleError}
          />
          <Totals stats={data.stats} />
          <EventLog events={data.events} total={data.stats.total} />
        </main>
      )}
    </div>
  );
}

function DoorPanel({ state, lastSeen, isAdmin, onError }) {
  const [title, detail] = DOOR_COPY[state] ?? DOOR_COPY.OFFLINE;
  const offline = state === "OFFLINE";
  const seen = lastSeen ? parseUtc(lastSeen) : null;

  return (
    <section className="door-section" data-state={state}>
      <Door state={state} />
      <div className="door-info">
        <p className="door-name">Door 01</p>
        <div aria-live="polite">
          <h2 className="door-state">{title}</h2>
          <p>{detail}</p>
        </div>
        {offline && (
          <p className="muted">
            {seen
              ? `Last heard from: ${formatDay(seen)}, ${formatTime(seen)}`
              : "This door has never connected."}
          </p>
        )}
        {isAdmin && <Controls state={state} onError={onError} />}
      </div>
    </section>
  );
}

function Controls({ state, onError }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const disabled = busy || state === "OFFLINE";
  const locked = state === "LOCKDOWN";

  async function run(cmd) {
    setBusy(true);
    setMessage(null);
    try {
      await sendCommand(cmd);
      setMessage({ text: COMMAND_COPY[cmd] });
    } catch (err) {
      if (err.status === 401) onError(err);
      else setMessage({ text: err.message, bad: true });
    } finally {
      setBusy(false);
    }
  }

  // Confirmations describe something momentary, so they clear themselves.
  useEffect(() => {
    if (!message || message.bad) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <div className="controls">
      <div className="buttons">
        <button className="btn btn-primary" disabled={disabled} onClick={() => run("open")}>
          Open door
        </button>
        <button
          className={locked ? "btn" : "btn btn-danger"}
          disabled={disabled}
          onClick={() => run(locked ? "lockdown_off" : "lockdown_on")}
        >
          {locked ? "End lockdown" : "Start lockdown"}
        </button>
        <button className="btn" disabled={disabled} onClick={() => run("buzzer_test")}>
          Test buzzer
        </button>
      </div>
      <p className={message?.bad ? "feedback feedback-bad" : "feedback"} role="status">
        {message?.text}
      </p>
    </div>
  );
}

function Totals({ stats }) {
  const { total, authorized, unauthorized } = stats;
  return (
    <section className="totals" aria-label="Card scan totals">
      <dl>
        <div>
          <dt>Card scans</dt>
          <dd>{total.toLocaleString()}</dd>
        </div>
        <div>
          <dt><i className="key key-good" />Authorized</dt>
          <dd>{authorized.toLocaleString()}</dd>
        </div>
        <div>
          <dt><i className="key key-bad" />Unauthorized</dt>
          <dd>{unauthorized.toLocaleString()}</dd>
        </div>
      </dl>
      {total > 0 && (
        <div className="share" aria-hidden="true">
          {authorized > 0 && <span className="key-good" style={{ flexGrow: authorized }} />}
          {unauthorized > 0 && <span className="key-bad" style={{ flexGrow: unauthorized }} />}
        </div>
      )}
    </section>
  );
}
