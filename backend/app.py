import json
import os
import secrets
import sqlite3
import urllib.parse
import urllib.request
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parent.parent
DATABASE_DIR = ROOT / "database"
DATABASE_DIR.mkdir(parents=True, exist_ok=True)
DATABASE_PATH = DATABASE_DIR / "smartcart.db"
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()

app = Flask(__name__)


def db():
    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database():
    with db() as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                google_sub TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                picture TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS shopping_state (
                user_id INTEGER PRIMARY KEY,
                budget REAL NOT NULL DEFAULT 0,
                items TEXT NOT NULL DEFAULT '[]',
                cart TEXT NOT NULL DEFAULT '[]',
                history TEXT NOT NULL DEFAULT '[]',
                reminders TEXT NOT NULL DEFAULT '[]',
                settings TEXT NOT NULL DEFAULT '{}',
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        """)


initialize_database()


def verify_google_credential(credential):
    query = urllib.parse.urlencode({"id_token": credential})
    try:
        with urllib.request.urlopen(f"https://oauth2.googleapis.com/tokeninfo?{query}", timeout=8) as response:
            payload = json.loads(response.read().decode())
    except Exception:
        return None
    if payload.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        return None
    if not payload.get("sub") or not payload.get("email"):
        return None
    if not GOOGLE_CLIENT_ID or payload.get("aud") != GOOGLE_CLIENT_ID:
        return None
    return payload


def current_user():
    authorization = request.headers.get("Authorization", "")
    if not authorization.startswith("Bearer "):
        return None
    token = authorization[7:].strip()
    with db() as connection:
        row = connection.execute("""
            SELECT users.* FROM users
            JOIN sessions ON sessions.user_id = users.id
            WHERE sessions.token = ?
        """, (token,)).fetchone()
    return dict(row) if row else None


@app.get("/")
def index():
    return send_from_directory(ROOT / "frontend", "index.html")


@app.get("/frontend/<path:filename>")
def frontend_files(filename):
    return send_from_directory(ROOT / "frontend", filename)


@app.get("/css/<path:filename>")
def css_files(filename):
    return send_from_directory(ROOT / "frontend" / "css", filename)


@app.get("/js/<path:filename>")
def js_files(filename):
    return send_from_directory(ROOT / "frontend" / "js", filename)


@app.post("/api/auth/google")
def google_auth():
    body = request.get_json(silent=True) or {}
    credential = body.get("credential", "")
    if not credential:
        return jsonify({"error": "Google credential is required"}), 400
    payload = verify_google_credential(credential)
    if not payload:
        return jsonify({"error": "Google credential could not be verified"}), 401

    with db() as connection:
        user = connection.execute("SELECT * FROM users WHERE google_sub = ?", (payload["sub"],)).fetchone()
        if user:
            connection.execute(
                "UPDATE users SET name = ?, email = ?, picture = ? WHERE id = ?",
                (payload.get("name") or payload["email"], payload["email"], payload.get("picture", ""), user["id"]),
            )
            user_id = user["id"]
        else:
            cursor = connection.execute(
                "INSERT INTO users (google_sub, name, email, picture) VALUES (?, ?, ?, ?)",
                (payload["sub"], payload.get("name") or payload["email"], payload["email"], payload.get("picture", "")),
            )
            user_id = cursor.lastrowid
            connection.execute("INSERT INTO shopping_state (user_id) VALUES (?)", (user_id,))

        token = secrets.token_urlsafe(32)
        connection.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, user_id))

    return jsonify({
        "token": token,
        "user": {
            "name": payload.get("name") or payload["email"],
            "email": payload["email"],
            "picture": payload.get("picture", ""),
        },
    })


@app.post("/api/auth/logout")
def logout():
    authorization = request.headers.get("Authorization", "")
    if authorization.startswith("Bearer "):
        with db() as connection:
            connection.execute("DELETE FROM sessions WHERE token = ?", (authorization[7:].strip(),))
    return jsonify({"ok": True})


@app.get("/api/auth/me")
def auth_me():
    user = current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401
    return jsonify({
        "name": user["name"],
        "email": user["email"],
        "picture": user["picture"] or "",
    })


@app.get("/api/state")
def get_state():
    user = current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401
    with db() as connection:
        row = connection.execute("SELECT * FROM shopping_state WHERE user_id = ?", (user["id"],)).fetchone()
    if not row:
        return jsonify({"budget": 0, "items": [], "cart": [], "history": [], "reminders": [], "settings": {"notifications": False, "smartTips": True}})
    return jsonify({
        "budget": row["budget"],
        "items": json.loads(row["items"]),
        "cart": json.loads(row["cart"]),
        "history": json.loads(row["history"]),
        "reminders": json.loads(row["reminders"]),
        "settings": json.loads(row["settings"]),
    })


@app.put("/api/state")
def put_state():
    user = current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401
    data = request.get_json(silent=True) or {}
    with db() as connection:
        connection.execute("""
            INSERT INTO shopping_state (user_id, budget, items, cart, history, reminders, settings)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                budget=excluded.budget, items=excluded.items, cart=excluded.cart,
                history=excluded.history, reminders=excluded.reminders,
                settings=excluded.settings, updated_at=CURRENT_TIMESTAMP
        """, (
            user["id"],
            max(0, float(data.get("budget") or 0)),
            json.dumps(data.get("items") if isinstance(data.get("items"), list) else []),
            json.dumps(data.get("cart") if isinstance(data.get("cart"), list) else []),
            json.dumps(data.get("history") if isinstance(data.get("history"), list) else []),
            json.dumps(data.get("reminders") if isinstance(data.get("reminders"), list) else []),
            json.dumps(data.get("settings") if isinstance(data.get("settings"), dict) else {}),
        ))
    return jsonify({"ok": True})


@app.delete("/api/state")
def reset_state():
    user = current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401
    with db() as connection:
        connection.execute("""
            UPDATE shopping_state SET budget=0, items='[]', cart='[]', history='[]',
            reminders='[]', settings='{"notifications": false, "smartTips": true}'
            WHERE user_id=?
        """, (user["id"],))
    return jsonify({"ok": True})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5500, debug=True)
