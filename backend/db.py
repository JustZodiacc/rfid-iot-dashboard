import sqlite3
from contextlib import contextmanager
from pathlib import Path
from werkzeug.security import generate_password_hash

DB_PATH = Path(__file__).with_name("rfid.db")

# The door sends a heartbeat every 5 s; three missed ones means it is offline.
ONLINE_SECONDS = 15
# A command the door hasn't collected by then is dropped, not run late.
COMMAND_TTL_SECONDS = 15


# =============================
# DATABASE CONNECTION
# =============================
@contextmanager
def get_db():
    """Commit on success, roll back on error, and always close the connection."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


# =============================
# DATABASE INITIALIZATION
# =============================
def init_db():
    with get_db() as conn:
        # EVENTS
        conn.execute("""
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP,
            deviceId TEXT NOT NULL,
            uid TEXT NOT NULL,
            status TEXT NOT NULL
        )
        """)

        # USERS
        conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL
        )
        """)

        # COMMANDS
        conn.execute("""
        CREATE TABLE IF NOT EXISTS commands (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP,
            deviceId TEXT NOT NULL,
            command TEXT NOT NULL,
            value TEXT,
            status TEXT DEFAULT 'pending'
        )
        """)

        # DEVICES
        conn.execute("""
        CREATE TABLE IF NOT EXISTS devices (
            deviceId TEXT PRIMARY KEY,
            last_seen DATETIME,
            door_status TEXT
        )
        """)

    seed_users()


# =============================
# USERS
# =============================
def seed_users():
    users = [("admin", "admin", "admin"), ("user", "user", "user")]

    with get_db() as conn:
        for username, password, role in users:
            conn.execute(
                "INSERT OR IGNORE INTO users(username, password_hash, role) VALUES (?,?,?)",
                (username, generate_password_hash(password), role),
            )


# =============================
# EVENTS
# =============================
def add_event(device_id, uid, status):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO events(deviceId, uid, status) VALUES (?,?,?)",
            (device_id, uid, status),
        )


def get_events(limit=200):
    with get_db() as conn:
        return conn.execute(
            "SELECT * FROM events ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()


# =============================
# COMMANDS
# =============================
def set_command(device_id, command):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO commands(deviceId, command) VALUES (?,?)",
            (device_id, command),
        )


def get_last_command(device_id):
    """Oldest pending command that is still fresh enough to run."""
    with get_db() as conn:
        conn.execute(
            """
            UPDATE commands SET status='expired'
            WHERE deviceId=? AND status='pending' AND ts < datetime('now', ?)
            """,
            (device_id, f"-{COMMAND_TTL_SECONDS} seconds"),
        )
        return conn.execute(
            """
            SELECT id, command FROM commands
            WHERE deviceId=? AND status='pending'
            ORDER BY id ASC LIMIT 1
            """,
            (device_id,),
        ).fetchone()


def mark_command_done(cmd_id):
    with get_db() as conn:
        conn.execute("UPDATE commands SET status='done' WHERE id=?", (cmd_id,))


# =============================
# DEVICE STATUS
# =============================
def get_device(device_id):
    with get_db() as conn:
        return conn.execute(
            """
            SELECT door_status, last_seen,
                   COALESCE(last_seen >= datetime('now', ?), 0) AS online
            FROM devices WHERE deviceId=?
            """,
            (f"-{ONLINE_SECONDS} seconds", device_id),
        ).fetchone()


def upsert_device(device_id, door_status):
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO devices(deviceId, door_status, last_seen)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(deviceId) DO UPDATE SET
                door_status=excluded.door_status,
                last_seen=CURRENT_TIMESTAMP
            """,
            (device_id, door_status),
        )
