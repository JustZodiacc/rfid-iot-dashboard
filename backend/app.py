from flask import Flask, request, jsonify
from flask_cors import CORS
from werkzeug.security import check_password_hash
import os
import uuid

from db import (
    init_db,
    get_db,
    add_event,
    get_events,
    set_command,
    get_last_command,
    mark_command_done,
    get_device,
    upsert_device,
)

app = Flask(__name__)
CORS(app)

init_db()
sessions = {}

COMMANDS = {"open", "buzzer_test", "lockdown_on", "lockdown_off"}
DOOR_STATES = {"OPEN", "CLOSED", "LOCKDOWN"}
EVENT_STATES = {"authorized", "unauthorized"}


def json_body():
    """Request JSON as a dict; anything malformed becomes an empty dict."""
    data = request.get_json(force=True, silent=True)
    return data if isinstance(data, dict) else {}


def bad_request(message):
    return jsonify(success=False, message=message), 400


def is_text(value):
    return isinstance(value, str) and value != ""


@app.get("/")
def home():
    return "Backend running ✅"


# =============================
# AUTH
# =============================
@app.post("/api/login")
def login():
    data = json_body()
    username, password = data.get("username"), data.get("password")
    if not is_text(username) or not is_text(password):
        return bad_request("Username and password are required")

    with get_db() as conn:
        user = conn.execute(
            "SELECT username, password_hash, role FROM users WHERE username=?",
            (username,),
        ).fetchone()

    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify(success=False), 401

    token = str(uuid.uuid4())
    sessions[token] = {"role": user["role"]}

    return jsonify(success=True, token=token, role=user["role"], username=user["username"])


def get_session(req):
    h = req.headers.get("Authorization", "")
    if not h.startswith("Bearer "):
        return None
    return sessions.get(h.replace("Bearer ", ""))


def require_login(req):
    return get_session(req) is not None


def require_admin(req):
    s = get_session(req)
    return s and s["role"] == "admin"


# =============================
# ESP32 -> ACCESS
# =============================
@app.post("/api/access")
def api_access():
    d = json_body()
    device_id, uid, status = d.get("deviceId"), d.get("uid"), d.get("status")
    if not is_text(device_id) or not is_text(uid) or status not in EVENT_STATES:
        return bad_request("deviceId, uid and a valid status are required")

    add_event(device_id, uid, status)
    # A denied card doesn't move the door, so only a granted one changes its state.
    if status == "authorized":
        upsert_device(device_id, "OPEN")
    return jsonify(success=True)


# =============================
# DASHBOARD
# =============================
@app.get("/api/events")
def api_events():
    if not require_login(request):
        return jsonify(success=False), 401
    return jsonify(success=True, events=[dict(r) for r in get_events()])


@app.get("/api/stats")
def api_stats():
    if not require_login(request):
        return jsonify(success=False), 401

    with get_db() as conn:
        counts = dict(
            conn.execute("SELECT status, COUNT(*) FROM events GROUP BY status").fetchall()
        )
    authorized = counts.get("authorized", 0)
    unauthorized = counts.get("unauthorized", 0)

    return jsonify(success=True, stats={
        "total": sum(counts.values()),
        "authorized": authorized,
        "unauthorized": unauthorized
    })


# =============================
# ADMIN COMMAND
# =============================
@app.post("/api/control/<deviceId>")
def control(deviceId):
    if not require_admin(request):
        return jsonify(success=False), 403

    cmd = json_body().get("cmd")
    if not isinstance(cmd, str) or cmd not in COMMANDS:
        return bad_request("Unknown command")

    # Never queue for an offline door: it would act on the command much later.
    d = get_device(deviceId)
    if not d or not d["online"]:
        return jsonify(success=False, message="The door is offline, so nothing was sent."), 409

    # The door reports its own state once it has acted (see /api/heartbeat).
    set_command(deviceId, cmd)
    return jsonify(success=True)


# =============================
# ESP32 POLL
# =============================
@app.get("/api/control/pending")
def pending():
    deviceId = request.args.get("deviceId")
    row = get_last_command(deviceId)
    if not row:
        return jsonify(success=True, cmd=None)
    mark_command_done(row["id"])
    return jsonify(success=True, cmd=row["command"])


# =============================
# DEVICE STATUS
# =============================
@app.get("/api/device/<deviceId>")
def device(deviceId):
    if not require_login(request):
        return jsonify(success=False), 401
    d = get_device(deviceId)
    return jsonify(success=True, device=dict(d) if d else None)

@app.post("/api/heartbeat")
def api_heartbeat():
    data = json_body()

    if not is_text(data.get("deviceId")) or data.get("doorStatus") not in DOOR_STATES:
        return bad_request("deviceId and a valid doorStatus are required")

    upsert_device(data["deviceId"], data["doorStatus"])

    return jsonify(success=True)


if __name__ == "__main__":
    # Debug mode lets anyone on the network reach Flask's debugger, so it is opt-in.
    app.run(host="0.0.0.0", port=5000, debug=os.environ.get("FLASK_DEBUG") == "1")
