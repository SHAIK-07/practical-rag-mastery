"""Small SQLite store: sessions, experiment runs and a daily LLM-call counter.
Conversation state itself lives in the LangGraph checkpointer (checkpoints.sqlite)."""
import datetime as dt
import json
import sqlite3
import threading
import uuid

from .settings import APP_DB, quota_day

_lock = threading.Lock()


def _connect():
    conn = sqlite3.connect(APP_DB, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


_conn = _connect()
_conn.executescript("""
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, title TEXT, persona TEXT, preset TEXT, config_json TEXT,
    created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS experiment_runs (
    id TEXT PRIMARY KEY, name TEXT, persona TEXT, config_json TEXT, summary_json TEXT,
    rows_json TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS llm_usage (day TEXT PRIMARY KEY, calls INTEGER);
""")


def _now():
    return dt.datetime.now().isoformat(timespec="seconds")


def _config(raw):
    """Fill keys added after a session was saved (e.g. `generate`), so old sessions still run."""
    from .pipeline.config import PipelineConfig
    return PipelineConfig(**json.loads(raw)).model_dump()


def _session(row):
    return {"id": row["id"], "title": row["title"], "persona": row["persona"], "preset": row["preset"],
            "config": _config(row["config_json"]), "created_at": row["created_at"], "updated_at": row["updated_at"]}


# ------------------------------------------------------------------ sessions
def create_session(title, persona, preset, config):
    sid = uuid.uuid4().hex[:12]
    with _lock:
        _conn.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?,?)",
                      (sid, title, persona, preset, json.dumps(config), _now(), _now()))
        _conn.commit()
    return get_session(sid)


def list_sessions():
    rows = _conn.execute("SELECT * FROM sessions ORDER BY updated_at DESC").fetchall()
    return [_session(r) for r in rows]


def get_session(sid):
    row = _conn.execute("SELECT * FROM sessions WHERE id = ?", (sid,)).fetchone()
    return _session(row) if row else None


def update_session(sid, **fields):
    allowed = {"title": "title", "persona": "persona", "preset": "preset", "config": "config_json"}
    sets, values = [], []
    for key, value in fields.items():
        if key in allowed and value is not None:
            sets.append(f"{allowed[key]} = ?")
            values.append(json.dumps(value) if key == "config" else value)
    sets.append("updated_at = ?")
    values += [_now(), sid]
    with _lock:
        _conn.execute(f"UPDATE sessions SET {', '.join(sets)} WHERE id = ?", values)
        _conn.commit()
    return get_session(sid)


def delete_session(sid):
    with _lock:
        _conn.execute("DELETE FROM sessions WHERE id = ?", (sid,))
        _conn.commit()


# ------------------------------------------------------------------ LLM usage
def add_llm_calls(n=1):
    day = quota_day()
    with _lock:
        _conn.execute("INSERT INTO llm_usage VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET calls = calls + ?", (day, n, n))
        _conn.commit()


def llm_calls_today():
    row = _conn.execute("SELECT calls FROM llm_usage WHERE day = ?", (quota_day(),)).fetchone()
    return row["calls"] if row else 0


# ------------------------------------------------------------------ experiments
def save_run(name, persona, config, summary, rows):
    rid = uuid.uuid4().hex[:12]
    with _lock:
        _conn.execute("INSERT INTO experiment_runs VALUES (?,?,?,?,?,?,?)",
                      (rid, name, persona, json.dumps(config), json.dumps(summary), json.dumps(rows), _now()))
        _conn.commit()
    return rid


def list_runs():
    rows = _conn.execute("SELECT * FROM experiment_runs ORDER BY created_at DESC").fetchall()
    return [{"id": r["id"], "name": r["name"], "persona": r["persona"], "config": json.loads(r["config_json"]),
             "summary": json.loads(r["summary_json"]), "rows": json.loads(r["rows_json"]), "created_at": r["created_at"]}
            for r in rows]


def delete_run(rid):
    with _lock:
        _conn.execute("DELETE FROM experiment_runs WHERE id = ?", (rid,))
        _conn.commit()
