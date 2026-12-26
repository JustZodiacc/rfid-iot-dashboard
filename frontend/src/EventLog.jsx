import { useState } from "react";
import { formatDay, formatTime, parseUtc } from "./time";

const FILTERS = [
  ["all", "All"],
  ["authorized", "Authorized"],
  ["unauthorized", "Unauthorized"],
];

function groupByDay(events) {
  const days = [];
  for (const event of events) {
    const date = parseUtc(event.ts);
    const key = date.toDateString();
    if (days.at(-1)?.key !== key) days.push({ key, label: formatDay(date), rows: [] });
    days.at(-1).rows.push({ ...event, date });
  }
  return days;
}

export default function EventLog({ events, total }) {
  const [filter, setFilter] = useState("all");
  const shown = filter === "all" ? events : events.filter((e) => e.status === filter);

  return (
    <section className="log">
      <div className="log-head">
        <h2>Access log</h2>
        <div className="filters" role="group" aria-label="Filter by result">
          {FILTERS.map(([value, label]) => (
            <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="muted empty">
          {events.length === 0
            ? "No cards scanned yet. Hold one to the reader and it appears here."
            : `No ${filter} scans in the log.`}
        </p>
      ) : (
        <table>
          <thead>
            <tr><th>Time</th><th>Card</th><th>Result</th></tr>
          </thead>
          {groupByDay(shown).map((day) => (
            <tbody key={day.key}>
              <tr><th className="day" colSpan={3} scope="rowgroup">{day.label}</th></tr>
              {day.rows.map((e) => (
                <tr key={e.id}>
                  <td className="num">{formatTime(e.date)}</td>
                  <td className="uid">{e.uid}</td>
                  <td><Result status={e.status} /></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}

      {total > events.length && (
        <p className="muted">Showing the latest {events.length} of {total.toLocaleString()} scans.</p>
      )}
    </section>
  );
}

function Result({ status }) {
  const ok = status === "authorized";
  return (
    <span className="result">
      <svg className={ok ? "good" : "bad"} viewBox="0 0 16 16" aria-hidden="true">
        <path d={ok ? "M3 8.500l3.500 3.500L13 4.500" : "M4 4l8 8M12 4l-8 8"} />
      </svg>
      {ok ? "Authorized" : "Unauthorized"}
    </span>
  );
}
