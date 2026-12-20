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
CREATE TABLE IF NOT EXISTS pipelines (
    id TEXT PRIMARY KEY, name TEXT, board_json TEXT, config_json TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, group_id TEXT, kind TEXT, pipeline_id TEXT, pipeline_name TEXT, persona TEXT,
    question TEXT, config_json TEXT, summary_json TEXT, result_json TEXT, created_at TEXT);
CREATE INDEX IF NOT EXISTS runs_group ON runs (group_id);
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


# ------------------------------------------------------------------ experiment board: named pipelines
def _pipeline(row):
    return {"id": row["id"], "name": row["name"], "board": json.loads(row["board_json"] or "{}"),
            "config": _config(row["config_json"] or "{}"), "created_at": row["created_at"], "updated_at": row["updated_at"]}


def create_pipeline(name, board, config):
    pid = uuid.uuid4().hex[:12]
    with _lock:
        _conn.execute("INSERT INTO pipelines VALUES (?,?,?,?,?,?)",
                      (pid, name, json.dumps(board), json.dumps(config), _now(), _now()))
        _conn.commit()
    return get_pipeline(pid)


def list_pipelines():
    return [_pipeline(r) for r in _conn.execute("SELECT * FROM pipelines ORDER BY created_at, rowid").fetchall()]


def get_pipeline(pid):
    row = _conn.execute("SELECT * FROM pipelines WHERE id = ?", (pid,)).fetchone()
    return _pipeline(row) if row else None


def update_pipeline(pid, **fields):
    allowed = {"name": "name", "board": "board_json", "config": "config_json"}
    sets, values = [], []
    for key, value in fields.items():
        if key in allowed and value is not None:
            sets.append(f"{allowed[key]} = ?")
            values.append(value if key == "name" else json.dumps(value))
    sets.append("updated_at = ?")
    values += [_now(), pid]
    with _lock:
        _conn.execute(f"UPDATE pipelines SET {', '.join(sets)} WHERE id = ?", values)
        _conn.commit()
    return get_pipeline(pid)


def delete_pipeline(pid):
    with _lock:
        _conn.execute("DELETE FROM pipelines WHERE id = ?", (pid,))
        _conn.commit()


# ------------------------------------------------------------------ experiment board: every saved run
def _run_summary(kind, result):
    """What the history list needs, computed once at save time so listing never parses the heavy result."""
    if kind == "golden":
        return result.get("summary", {})
    metrics = result.get("metrics") or {}
    return {"answer_preview": (result.get("answer") or "")[:160], "llm_calls": result.get("llm_calls", 0),
            "ms": result.get("ms", 0), "error": result.get("error"),
            "top_ids": [c.get("id") for c in result.get("top", [])], "metrics": metrics.get("metrics")}


def _board_run(row, full):
    out = {"id": row["id"], "group_id": row["group_id"], "kind": row["kind"], "pipeline_id": row["pipeline_id"],
           "pipeline_name": row["pipeline_name"], "persona": row["persona"], "question": row["question"],
           "config": _config(row["config_json"] or "{}"), "summary": json.loads(row["summary_json"] or "{}"),
           "created_at": row["created_at"]}
    if full:
        out["result"] = json.loads(row["result_json"] or "{}")
    return out


def save_board_run(*, kind, group_id, pipeline_id, pipeline_name, persona, question, config, result, rid=None):
    rid = rid or uuid.uuid4().hex[:12]
    with _lock:
        _conn.execute("INSERT INTO runs VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                      (rid, group_id, kind, pipeline_id, pipeline_name, persona, question, json.dumps(config),
                       json.dumps(_run_summary(kind, result)), json.dumps(result, default=str), _now()))
        _conn.commit()
    return get_board_run(rid)


def list_board_runs():
    cols = "id, group_id, kind, pipeline_id, pipeline_name, persona, question, config_json, summary_json, created_at"
    rows = _conn.execute(f"SELECT {cols} FROM runs ORDER BY created_at DESC, rowid DESC").fetchall()
    return [_board_run(r, full=False) for r in rows]


def get_board_run(rid):
    row = _conn.execute("SELECT * FROM runs WHERE id = ?", (rid,)).fetchone()
    return _board_run(row, full=True) if row else None


# golden runs are also written to the old experiment_runs table (same id): delete both, or the startup copy restores them
def delete_board_run(rid):
    with _lock:
        _conn.execute("DELETE FROM runs WHERE id = ?", (rid,))
        _conn.execute("DELETE FROM experiment_runs WHERE id = ?", (rid,))
        _conn.commit()


def delete_run_group(group_id):
    with _lock:
        ids = [r["id"] for r in _conn.execute("SELECT id FROM runs WHERE group_id = ?", (group_id,)).fetchall()]
        _conn.executemany("DELETE FROM experiment_runs WHERE id = ?", [(i,) for i in ids])
        n = _conn.execute("DELETE FROM runs WHERE group_id = ?", (group_id,)).rowcount
        _conn.commit()
    return n


def clear_board_runs():
    """Empty the run history (pipelines stay)."""
    with _lock:
        n = _conn.execute("DELETE FROM runs").rowcount
        _conn.execute("DELETE FROM experiment_runs")
        _conn.commit()
    return n


def migrate_experiment_runs():
    """Copy golden runs saved before named pipelines existed into `runs` (idempotent; the old table is kept)."""
    rows = _conn.execute("SELECT * FROM experiment_runs WHERE id NOT IN (SELECT id FROM runs)").fetchall()
    with _lock:
        for r in rows:
            result = {"summary": json.loads(r["summary_json"]), "rows": json.loads(r["rows_json"])}
            _conn.execute("INSERT OR IGNORE INTO runs VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                          (r["id"], r["id"], "golden", None, r["name"], r["persona"], None, r["config_json"],
                           json.dumps(result["summary"]), json.dumps(result), r["created_at"]))
        _conn.commit()
    return len(rows)
