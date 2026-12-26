// The backend runs on the same machine that serves this page, so opening the
// dashboard from a phone works too. Set VITE_API_BASE to point somewhere else.
const API_BASE =
  import.meta.env.VITE_API_BASE || `http://${window.location.hostname}:5000`;

const DEVICE_ID = "door_01";
const SESSION_KEYS = ["token", "role", "username"];

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function getSession() {
  const token = localStorage.getItem("token");
  if (!token) return null;
  return {
    token,
    role: localStorage.getItem("role"),
    username: localStorage.getItem("username"),
  };
}

export function clearSession() {
  SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
}

async function request(path, options = {}) {
  const session = getSession();
  const headers = { "Content-Type": "application/json" };
  if (session) headers.Authorization = `Bearer ${session.token}`;

  let res;
  try {
    res = await fetch(API_BASE + path, {
      ...options,
      headers,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check that the backend is running.", 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message || `The server returned an error (${res.status}).`, res.status);
  }
  return data;
}

export async function login(username, password) {
  const data = await request("/api/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  SESSION_KEYS.forEach((key) => localStorage.setItem(key, data[key]));
  return getSession();
}

export async function loadDashboard() {
  const [stats, events, device] = await Promise.all([
    request("/api/stats"),
    request("/api/events"),
    request(`/api/device/${DEVICE_ID}`),
  ]);
  return { stats: stats.stats, events: events.events, device: device.device };
}

export function sendCommand(cmd) {
  return request(`/api/control/${DEVICE_ID}`, {
    method: "POST",
    body: JSON.stringify({ cmd }),
  });
}
