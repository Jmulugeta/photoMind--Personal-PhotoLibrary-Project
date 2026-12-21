"""PhotoMind local photo upload API."""

import json
import os
import random
import shutil
import sqlite3
import time
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Iterator

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi import Query
from pydantic import BaseModel

import cleanup

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
DATA_DIR = BASE_DIR / "data"
DATABASE_PATH = DATA_DIR / "photomind.db"
FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PHOTOS_PER_USER = 25
DUEL_VOTES_TO_RESOLVE = 3
DUEL_VOTE_WINDOW = timedelta(seconds=60)
DUEL_THEMES = [
    "Golden hour", "Something blue", "Tiny details", "Your view right now", "A quiet corner",
    "Lines and shapes", "A little joy", "Light and shadow", "Something old", "Fresh air",
    "A favorite color", "Reflections", "A small adventure", "Morning light", "Nature nearby",
    "Cozy textures", "On the way", "Something delicious", "A moment of calm", "Big skies",
    "Patterns everywhere", "A happy accident", "The everyday", "A pop of color", "Made by hand",
    "Water and waves", "A window view", "Unexpected beauty", "Your favorite place", "After the rain",
]
BOT_PHOTO_URL = "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=900&q=85"
ALLOWED_TYPES = {
    ".jpg": {"image/jpeg", "image/jpg"},
    ".jpeg": {"image/jpeg", "image/jpg"},
    ".png": {"image/png"},
    ".webp": {"image/webp"},
    ".gif": {"image/gif"},
}

# Read local settings without needing an extra dotenv package.
ENV_PATH = BASE_DIR / ".env"
if ENV_PATH.exists():
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() and not name.strip().startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))

UPLOADS_DIR.mkdir(exist_ok=True)
DATA_DIR.mkdir(exist_ok=True)

app = FastAPI(title="PhotoMind API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["Content-Type", "X-User-Id", "Authorization"],
)


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_database() -> None:
    with get_connection() as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS photos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                path TEXT NOT NULL,
                uploaded_at TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '',
                user_id TEXT NOT NULL DEFAULT ''
            )"""
        )
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(photos)")}
        if "user_id" not in columns:
            # Existing photos keep their rows and become private to no visitor.
            connection.execute("ALTER TABLE photos ADD COLUMN user_id TEXT NOT NULL DEFAULT ''")
        photo_columns = {
            "favorite": "INTEGER NOT NULL DEFAULT 0",
            "phash": "TEXT",
            "width": "INTEGER",
            "height": "INTEGER",
            "size_bytes": "INTEGER",
            "sharpness": "REAL",
            "brightness": "REAL",
            "taken_at": "TEXT",
            "has_camera_exif": "INTEGER NOT NULL DEFAULT 0",
            "analyzed_at": "TEXT",
            "analysis_version": "INTEGER NOT NULL DEFAULT 0",
            "deleted_at": "TEXT",
        }
        for name, declaration in photo_columns.items():
            if name not in columns:
                connection.execute(f"ALTER TABLE photos ADD COLUMN {name} {declaration}")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS photos_user_deleted_idx ON photos(user_id, deleted_at)"
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS cleanup_dismissed (
                user_id TEXT NOT NULL,
                photo_id INTEGER NOT NULL,
                reason TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(user_id, photo_id)
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS cleanup_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                action TEXT NOT NULL,
                photo_count INTEGER NOT NULL DEFAULT 0,
                bytes INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duel_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT,
                display_name TEXT NOT NULL,
                day TEXT NOT NULL,
                theme TEXT NOT NULL,
                photo_path TEXT NOT NULL,
                created_at TEXT NOT NULL,
                is_bot INTEGER NOT NULL DEFAULT 0,
                hidden INTEGER NOT NULL DEFAULT 0
            )"""
        )
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS one_duel_entry_per_user_day "
            "ON duel_entries(user_id, day) WHERE user_id IS NOT NULL"
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                day TEXT NOT NULL,
                theme TEXT NOT NULL,
                entry_a INTEGER NOT NULL,
                entry_b INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                resolved_at TEXT,
                winner_entry_id INTEGER
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duel_votes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                duel_id INTEGER NOT NULL,
                voter_id TEXT,
                chosen_entry_id INTEGER NOT NULL,
                is_demo INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )"""
        )
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS one_duel_vote_per_visitor "
            "ON duel_votes(duel_id, voter_id) WHERE voter_id IS NOT NULL"
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duel_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entry_id INTEGER NOT NULL,
                reporter_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(entry_id, reporter_id)
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duel_streaks (
                user_id TEXT PRIMARY KEY,
                current_streak INTEGER NOT NULL DEFAULT 0,
                best_streak INTEGER NOT NULL DEFAULT 0
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS duel_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                day TEXT NOT NULL,
                theme TEXT NOT NULL,
                outcome TEXT NOT NULL,
                opponent_name TEXT NOT NULL,
                opponent_is_bot INTEGER NOT NULL DEFAULT 0,
                streak INTEGER NOT NULL,
                best_streak INTEGER NOT NULL,
                resolved_at TEXT NOT NULL
            )"""
        )


def delete_expired_photos() -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, path, uploaded_at FROM photos WHERE deleted_at IS NULL"
        ).fetchall()
        for row in rows:
            try:
                uploaded_at = datetime.fromisoformat(row["uploaded_at"].replace("Z", "+00:00"))
                if uploaded_at.tzinfo is None:
                    uploaded_at = uploaded_at.replace(tzinfo=timezone.utc)
            except (TypeError, ValueError):
                continue
            if uploaded_at >= cutoff:
                continue
            file_path = (BASE_DIR / row["path"].lstrip("/")).resolve()
            if UPLOADS_DIR.resolve() in file_path.parents:
                file_path.unlink(missing_ok=True)
            connection.execute("DELETE FROM photos WHERE id = ?", (row["id"],))


def has_expected_image_header(file_path: Path, extension: str) -> bool:
    with file_path.open("rb") as image_file:
        header = image_file.read(12)
    if extension in {".jpg", ".jpeg"}:
        return header.startswith(b"\xff\xd8\xff")
    if extension == ".png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if extension == ".gif":
        return header.startswith((b"GIF87a", b"GIF89a"))
    if extension == ".webp":
        return header.startswith(b"RIFF") and header[8:12] == b"WEBP"
    return False


def delete_expired_duel_entries() -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    cutoff_text = cutoff.isoformat()
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, photo_path FROM duel_entries WHERE created_at < ?", (cutoff_text,)
        ).fetchall()
        entry_ids = [row["id"] for row in rows]
        if not entry_ids:
            return
        marks = ",".join("?" for _ in entry_ids)
        duel_rows = connection.execute(
            f"SELECT id FROM duels WHERE entry_a IN ({marks}) OR entry_b IN ({marks})",
            entry_ids + entry_ids,
        ).fetchall()
        duel_ids = [row["id"] for row in duel_rows]
        if duel_ids:
            duel_marks = ",".join("?" for _ in duel_ids)
            connection.execute(f"DELETE FROM duel_votes WHERE duel_id IN ({duel_marks})", duel_ids)
            connection.execute(f"DELETE FROM duels WHERE id IN ({duel_marks})", duel_ids)
        connection.execute(f"DELETE FROM duel_reports WHERE entry_id IN ({marks})", entry_ids)
        connection.execute(f"DELETE FROM duel_entries WHERE id IN ({marks})", entry_ids)
        for row in rows:
            photo_path = row["photo_path"]
            if not photo_path.startswith("/uploads/duel/"):
                continue
            file_path = (BASE_DIR / photo_path.lstrip("/")).resolve()
            if UPLOADS_DIR.resolve() in file_path.parents:
                file_path.unlink(missing_ok=True)


initialize_database()
delete_expired_photos()
delete_expired_duel_entries()
with get_connection() as connection:
    cleanup.purge_expired_trash(
        connection, BASE_DIR, UPLOADS_DIR,
        int(cleanup.clamp(os.environ.get("CLEANUP_TRASH_DAYS"), 7, 1, 365)),
    )


_AUTH_TOKEN_CACHE: dict[str, tuple[str, float]] = {}


async def resolve_bearer_user_id(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Invalid or expired account session.")
    token = token.strip()
    cached = _AUTH_TOKEN_CACHE.get(token)
    now = time.monotonic()
    if cached and cached[1] > now:
        return cached[0]
    _AUTH_TOKEN_CACHE.pop(token, None)

    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    supabase_anon_key = os.environ.get("SUPABASE_ANON_KEY", "")
    if not supabase_url or not supabase_anon_key:
        raise HTTPException(status_code=503, detail="Account sign-in is not configured on the server.")
    request = urllib.request.Request(
        f"{supabase_url}/auth/v1/user",
        headers={"Authorization": f"Bearer {token}", "apikey": supabase_anon_key},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            user = json.loads(response.read().decode("utf-8"))
        user_id = str(uuid.UUID(user.get("id", "")))
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise HTTPException(status_code=401, detail="Invalid or expired account session.")
    _AUTH_TOKEN_CACHE[token] = (user_id, now + 60)
    return user_id


async def require_user_id(
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> str:
    account_user_id = await resolve_bearer_user_id(authorization)
    if account_user_id:
        return account_user_id
    try:
        return str(uuid.UUID(x_user_id or ""))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="A valid browser ID is required. Refresh the page and try again.")


async def require_signed_in_user_id(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> str:
    user_id = await resolve_bearer_user_id(authorization)
    if not user_id:
        raise HTTPException(status_code=401, detail="login_required")
    return user_id


async def request_is_signed_in(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> bool:
    return await resolve_bearer_user_id(authorization) is not None


class SearchRequest(BaseModel):
    query: str


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_day(value: datetime | None = None) -> str:
    return (value or utc_now()).date().isoformat()


def theme_for_day(day: str) -> str:
    return DUEL_THEMES[date.fromisoformat(day).toordinal() % len(DUEL_THEMES)]


def seconds_until_midnight() -> int:
    now = utc_now()
    tomorrow = now.date() + timedelta(days=1)
    midnight = datetime.combine(tomorrow, time.min, tzinfo=timezone.utc)
    return max(0, int((midnight - now).total_seconds()))


def entry_payload(connection: sqlite3.Connection, entry_id: int | None) -> dict | None:
    if entry_id is None:
        return None
    row = connection.execute("SELECT * FROM duel_entries WHERE id = ?", (entry_id,)).fetchone()
    if row is None:
        return None
    return {
        "entry_id": row["id"],
        "display_name": row["display_name"],
        "photo_url": None if row["hidden"] else row["photo_path"],
        "is_bot": bool(row["is_bot"]),
        "hidden": bool(row["hidden"]),
    }


def update_streak(connection: sqlite3.Connection, user_id: str, won: bool) -> tuple[int, int]:
    row = connection.execute("SELECT current_streak, best_streak FROM duel_streaks WHERE user_id = ?", (user_id,)).fetchone()
    current = row["current_streak"] if row else 0
    best = row["best_streak"] if row else 0
    current = current + 1 if won else 0
    best = max(best, current)
    connection.execute(
        "INSERT INTO duel_streaks (user_id, current_streak, best_streak) VALUES (?, ?, ?) "
        "ON CONFLICT(user_id) DO UPDATE SET current_streak = excluded.current_streak, best_streak = excluded.best_streak",
        (user_id, current, best),
    )
    return current, best


def resolve_duel(connection: sqlite3.Connection, duel: sqlite3.Row) -> None:
    if duel["winner_entry_id"] is not None:
        return
    votes = connection.execute(
        "SELECT chosen_entry_id, COUNT(*) AS total FROM duel_votes WHERE duel_id = ? GROUP BY chosen_entry_id",
        (duel["id"],),
    ).fetchall()
    counts = {row["chosen_entry_id"]: row["total"] for row in votes}
    total = sum(counts.values())
    if total < DUEL_VOTES_TO_RESOLVE:
        return
    if counts.get(duel["entry_a"], 0) == counts.get(duel["entry_b"], 0):
        winner_id = random.choice([duel["entry_a"], duel["entry_b"]])
    else:
        winner_id = max((duel["entry_a"], duel["entry_b"]), key=lambda entry_id: counts.get(entry_id, 0))
    resolved_at = utc_now().isoformat()
    connection.execute(
        "UPDATE duels SET winner_entry_id = ?, resolved_at = ? WHERE id = ? AND winner_entry_id IS NULL",
        (winner_id, resolved_at, duel["id"]),
    )
    entries = [entry_payload(connection, duel["entry_a"]), entry_payload(connection, duel["entry_b"])]
    rows = [connection.execute("SELECT * FROM duel_entries WHERE id = ?", (entry["entry_id"],)).fetchone() for entry in entries]
    for index, row in enumerate(rows):
        if row["is_bot"] or not row["user_id"]:
            continue
        won = row["id"] == winner_id
        current, best = update_streak(connection, row["user_id"], won)
        opponent = rows[1 - index]
        connection.execute(
            "INSERT INTO duel_history (user_id, day, theme, outcome, opponent_name, opponent_is_bot, streak, best_streak, resolved_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (row["user_id"], duel["day"], duel["theme"], "win" if won else "loss", opponent["display_name"],
             opponent["is_bot"], current, best, resolved_at),
        )


def fill_demo_votes_if_due(connection: sqlite3.Connection, duel_id: int) -> None:
    duel = connection.execute("SELECT * FROM duels WHERE id = ?", (duel_id,)).fetchone()
    if duel is None or duel["winner_entry_id"] is not None:
        return
    hidden_count = connection.execute(
        "SELECT COUNT(*) FROM duel_entries WHERE id IN (?, ?) AND hidden = 1",
        (duel["entry_a"], duel["entry_b"]),
    ).fetchone()[0]
    if hidden_count:
        return
    created_at = datetime.fromisoformat(duel["created_at"])
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    if utc_now() - created_at < DUEL_VOTE_WINDOW:
        return
    total = connection.execute("SELECT COUNT(*) FROM duel_votes WHERE duel_id = ?", (duel_id,)).fetchone()[0]
    remaining = max(0, DUEL_VOTES_TO_RESOLVE - total)
    for _ in range(remaining):
        connection.execute(
            "INSERT INTO duel_votes (duel_id, voter_id, chosen_entry_id, is_demo, created_at) VALUES (?, NULL, ?, 1, ?)",
            (duel_id, random.choice([duel["entry_a"], duel["entry_b"]]), utc_now().isoformat()),
        )
    duel = connection.execute("SELECT * FROM duels WHERE id = ?", (duel_id,)).fetchone()
    resolve_duel(connection, duel)


def duel_payload(connection: sqlite3.Connection, duel_id: int, own_entry_id: int | None = None) -> dict | None:
    duel = connection.execute("SELECT * FROM duels WHERE id = ?", (duel_id,)).fetchone()
    if duel is None:
        return None
    votes = connection.execute(
        "SELECT chosen_entry_id, is_demo, created_at FROM duel_votes WHERE duel_id = ? ORDER BY id",
        (duel_id,),
    ).fetchall()
    for_a = sum(row["chosen_entry_id"] == duel["entry_a"] for row in votes)
    for_b = sum(row["chosen_entry_id"] == duel["entry_b"] for row in votes)
    if own_entry_id == duel["entry_b"]:
        for_me, for_opponent = for_b, for_a
        opponent_id = duel["entry_a"]
    else:
        for_me, for_opponent = for_a, for_b
        opponent_id = duel["entry_b"]
    return {
        "duel_id": duel["id"],
        "theme": duel["theme"],
        "status": "resolved" if duel["winner_entry_id"] is not None else "waiting",
        "created_at": duel["created_at"],
        "resolved_at": duel["resolved_at"],
        "winner_entry_id": duel["winner_entry_id"],
        "entries": [entry_payload(connection, duel["entry_a"]), entry_payload(connection, duel["entry_b"])],
        "opponent": entry_payload(connection, opponent_id) if own_entry_id is not None else None,
        "votes": {
            "total": len(votes),
            "needed": DUEL_VOTES_TO_RESOLVE,
            "for_a": for_a,
            "for_b": for_b,
            "for_me": for_me if own_entry_id is not None else None,
            "for_opponent": for_opponent if own_entry_id is not None else None,
            "items": [
                {"chosen_entry_id": row["chosen_entry_id"], "is_demo": bool(row["is_demo"]), "created_at": row["created_at"]}
                for row in votes
            ],
        },
    }


def validate_duel_file(upload: UploadFile) -> str:
    extension = Path(upload.filename or "").suffix.lower()
    content_type = (upload.content_type or "").lower()
    if extension not in ALLOWED_TYPES or content_type not in ALLOWED_TYPES.get(extension, set()):
        raise HTTPException(status_code=400, detail="Please choose a JPEG, PNG, WebP, or GIF photo.")
    return extension


async def save_duel_upload(upload: UploadFile, user_id: str, extension: str) -> str:
    user_dir = UPLOADS_DIR / "duel" / user_id
    user_dir.mkdir(parents=True, exist_ok=True)
    destination = user_dir / f"{uuid.uuid4().hex}{extension}"
    try:
        size = 0
        with destination.open("wb") as saved_file:
            while chunk := await upload.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Each duel photo must be 10 MB or smaller.")
                saved_file.write(chunk)
        if not has_expected_image_header(destination, extension):
            raise HTTPException(status_code=400, detail="That file is not a valid JPEG, PNG, WebP, or GIF photo.")
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return f"/uploads/duel/{user_id}/{destination.name}"


def copy_library_photo_to_duel(connection: sqlite3.Connection, user_id: str, photo_id: int) -> str:
    photo = connection.execute(
        "SELECT path, filename FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL", (photo_id, user_id)
    ).fetchone()
    if not photo:
        raise HTTPException(status_code=404, detail="That photo was not found in your library.")
    source = (BASE_DIR / photo["path"].lstrip("/")).resolve()
    if UPLOADS_DIR.resolve() not in source.parents or not source.is_file():
        raise HTTPException(status_code=404, detail="That library photo is no longer available.")
    if source.stat().st_size > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Each duel photo must be 10 MB or smaller.")
    extension = source.suffix.lower()
    if extension not in ALLOWED_TYPES or not has_expected_image_header(source, extension):
        raise HTTPException(status_code=400, detail="That library photo is not a supported image.")
    user_dir = UPLOADS_DIR / "duel" / user_id
    user_dir.mkdir(parents=True, exist_ok=True)
    destination = user_dir / f"{uuid.uuid4().hex}{extension}"
    shutil.copyfile(source, destination)
    return f"/uploads/duel/{user_id}/{destination.name}"


def make_duel_match(connection: sqlite3.Connection, entry_id: int, user_id: str, day: str, theme: str) -> int:
    candidate = connection.execute(
        "SELECT e.id FROM duel_entries e WHERE e.day = ? AND e.theme = ? AND e.user_id IS NOT NULL "
        "AND e.user_id <> ? AND e.hidden = 0 AND NOT EXISTS ("
        "SELECT 1 FROM duels d WHERE d.entry_a = e.id OR d.entry_b = e.id) ORDER BY RANDOM() LIMIT 1",
        (day, theme, user_id),
    ).fetchone()
    if candidate:
        cursor = connection.execute(
            "INSERT INTO duels (day, theme, entry_a, entry_b, created_at) VALUES (?, ?, ?, ?, ?)",
            (day, theme, candidate["id"], entry_id, utc_now().isoformat()),
        )
        return cursor.lastrowid

    # Give a new entry a bot opponent unless a fresh bot match can become a player match.
    bot_match = connection.execute(
        "SELECT * FROM (SELECT d.id, d.entry_a, d.entry_b, h.id AS human_id, b.id AS bot_id "
        "FROM duels d JOIN duel_entries h ON h.id = d.entry_a JOIN duel_entries b ON b.id = d.entry_b "
        "WHERE d.day = ? AND d.theme = ? AND d.winner_entry_id IS NULL AND h.user_id <> ? "
        "AND h.hidden = 0 AND b.is_bot = 1 AND NOT EXISTS (SELECT 1 FROM duel_votes v WHERE v.duel_id = d.id) "
        "UNION ALL "
        "SELECT d.id, d.entry_a, d.entry_b, h.id AS human_id, b.id AS bot_id "
        "FROM duels d JOIN duel_entries h ON h.id = d.entry_b JOIN duel_entries b ON b.id = d.entry_a "
        "WHERE d.day = ? AND d.theme = ? AND d.winner_entry_id IS NULL AND h.user_id <> ? "
        "AND h.hidden = 0 AND b.is_bot = 1 AND NOT EXISTS (SELECT 1 FROM duel_votes v WHERE v.duel_id = d.id) "
        ") ORDER BY RANDOM() LIMIT 1",
        (day, theme, user_id, day, theme, user_id),
    ).fetchone()
    if bot_match:
        if bot_match["entry_a"] == bot_match["bot_id"]:
            connection.execute("UPDATE duels SET entry_a = ?, created_at = ? WHERE id = ?", (entry_id, utc_now().isoformat(), bot_match["id"]))
        else:
            connection.execute("UPDATE duels SET entry_b = ?, created_at = ? WHERE id = ?", (entry_id, utc_now().isoformat(), bot_match["id"]))
        connection.execute("DELETE FROM duel_entries WHERE id = ?", (bot_match["bot_id"],))
        return bot_match["id"]

    cursor = connection.execute(
        "INSERT INTO duel_entries (user_id, display_name, day, theme, photo_path, created_at, is_bot) "
        "VALUES (NULL, 'PhotoMind Bot', ?, ?, ?, ?, 1)",
        (day, theme, BOT_PHOTO_URL, utc_now().isoformat()),
    )
    bot_id = cursor.lastrowid
    cursor = connection.execute(
        "INSERT INTO duels (day, theme, entry_a, entry_b, created_at) VALUES (?, ?, ?, ?, ?)",
        (day, theme, entry_id, bot_id, utc_now().isoformat()),
    )
    return cursor.lastrowid


def resolve_due_duels(connection: sqlite3.Connection, day: str | None = None) -> None:
    if day is None:
        rows = connection.execute("SELECT id FROM duels WHERE winner_entry_id IS NULL").fetchall()
    else:
        rows = connection.execute(
            "SELECT id FROM duels WHERE day = ? AND winner_entry_id IS NULL", (day,)
        ).fetchall()
    for row in rows:
        fill_demo_votes_if_due(connection, row["id"])


@app.get("/api/duel/today")
def duel_today(user_id: str = Depends(require_signed_in_user_id)) -> dict:
    day = utc_day()
    theme = theme_for_day(day)
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        resolve_due_duels(connection, day)
        entry = connection.execute(
            "SELECT * FROM duel_entries WHERE user_id = ? AND day = ?", (user_id, day)
        ).fetchone()
        my_entry = entry_payload(connection, entry["id"]) if entry else None
        match = None
        if entry:
            duel = connection.execute(
                "SELECT id FROM duels WHERE entry_a = ? OR entry_b = ? ORDER BY id DESC LIMIT 1",
                (entry["id"], entry["id"]),
            ).fetchone()
            if duel:
                match = duel_payload(connection, duel["id"], entry["id"])
                if any(item and item["hidden"] for item in match["entries"]):
                    match["status"] = "hidden"
        streak = connection.execute(
            "SELECT current_streak, best_streak FROM duel_streaks WHERE user_id = ?", (user_id,)
        ).fetchone()
    return {
        "day": day,
        "theme": theme,
        "seconds_until_next_theme": seconds_until_midnight(),
        "my_entry": my_entry,
        "my_match": match,
        "streak": {"current": streak["current_streak"] if streak else 0, "best": streak["best_streak"] if streak else 0},
    }


@app.post("/api/duel/enter")
async def duel_enter(
    consent: bool = Form(False),
    photo_id: int | None = Form(None),
    file: UploadFile | None = File(None),
    display_name: str = Form("Guest"),
    user_id: str = Depends(require_signed_in_user_id),
) -> dict:
    duel_path = None
    try:
        extension = validate_duel_file(file) if file else None
        if not consent:
            raise HTTPException(status_code=400, detail="Please confirm that this photo will be shown to other players for 24 hours.")
        if (file is None) == (photo_id is None):
            raise HTTPException(status_code=400, detail="Choose one new photo or one photo from your library.")
        delete_expired_duel_entries()
        now = utc_now()
        day = utc_day(now)
        theme = theme_for_day(day)
        clean_name = display_name.strip()[:24] or "Guest"
        with get_connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            exists = connection.execute(
                "SELECT id FROM duel_entries WHERE user_id = ? AND day = ?", (user_id, day)
            ).fetchone()
            if exists:
                raise HTTPException(status_code=409, detail="You already entered today's duel.")
            if file:
                duel_path = await save_duel_upload(file, user_id, extension)
            else:
                duel_path = copy_library_photo_to_duel(connection, user_id, photo_id)
            cursor = connection.execute(
                "INSERT INTO duel_entries (user_id, display_name, day, theme, photo_path, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (user_id, clean_name, day, theme, duel_path, now.isoformat()),
            )
            entry_id = cursor.lastrowid
            duel_id = make_duel_match(connection, entry_id, user_id, day, theme)
            result = {"entry": entry_payload(connection, entry_id), "match": duel_payload(connection, duel_id, entry_id)}
    except Exception:
        if duel_path and duel_path.startswith("/uploads/duel/"):
            (BASE_DIR / duel_path.lstrip("/")).unlink(missing_ok=True)
        raise
    finally:
        if file:
            await file.close()
    return result


@app.get("/api/duel/judge")
def duel_judge(user_id: str = Depends(require_signed_in_user_id)) -> dict:
    day = utc_day()
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        resolve_due_duels(connection)
        duel = connection.execute(
            "SELECT d.id FROM duels d JOIN duel_entries a ON a.id = d.entry_a JOIN duel_entries b ON b.id = d.entry_b "
            "WHERE d.day = ? AND d.winner_entry_id IS NULL AND a.hidden = 0 AND b.hidden = 0 "
            "AND COALESCE(a.user_id, '') <> ? AND COALESCE(b.user_id, '') <> ? "
            "AND NOT EXISTS (SELECT 1 FROM duel_votes v WHERE v.duel_id = d.id AND v.voter_id = ?) "
            "ORDER BY RANDOM() LIMIT 1",
            (day, user_id, user_id, user_id),
        ).fetchone()
        return {"duel": duel_payload(connection, duel["id"]) if duel else None}


class VoteRequest(BaseModel):
    duel_id: int
    entry_id: int


@app.post("/api/duel/vote")
def duel_vote(request: VoteRequest, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    now = utc_now()
    hour_ago = (now - timedelta(hours=1)).isoformat()
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        fill_demo_votes_if_due(connection, request.duel_id)
        duel = connection.execute("SELECT * FROM duels WHERE id = ?", (request.duel_id,)).fetchone()
        if not duel:
            raise HTTPException(status_code=404, detail="That duel was not found.")
        if duel["day"] != utc_day():
            raise HTTPException(status_code=409, detail="That daily duel is over.")
        if duel["winner_entry_id"] is not None:
            raise HTTPException(status_code=409, detail="That duel has already been decided.")
        entries = connection.execute(
            "SELECT id, user_id, hidden FROM duel_entries WHERE id IN (?, ?)", (duel["entry_a"], duel["entry_b"])
        ).fetchall()
        if any(row["user_id"] == user_id for row in entries):
            raise HTTPException(status_code=403, detail="You cannot vote on your own duel.")
        if any(row["hidden"] for row in entries):
            raise HTTPException(status_code=409, detail="This duel is unavailable.")
        if request.entry_id not in {duel["entry_a"], duel["entry_b"]}:
            raise HTTPException(status_code=400, detail="Choose one of the photos in this duel.")
        recent_votes = connection.execute(
            "SELECT COUNT(*) FROM duel_votes WHERE voter_id = ? AND is_demo = 0 AND created_at >= ?",
            (user_id, hour_ago),
        ).fetchone()[0]
        if recent_votes >= 30:
            raise HTTPException(status_code=429, detail="You have reached the demo limit of 30 votes per hour.")
        already_voted = connection.execute(
            "SELECT id FROM duel_votes WHERE duel_id = ? AND voter_id = ?", (request.duel_id, user_id)
        ).fetchone()
        if already_voted:
            raise HTTPException(status_code=409, detail="You already voted on this duel.")
        connection.execute(
            "INSERT INTO duel_votes (duel_id, voter_id, chosen_entry_id, created_at) VALUES (?, ?, ?, ?)",
            (request.duel_id, user_id, request.entry_id, now.isoformat()),
        )
        duel = connection.execute("SELECT * FROM duels WHERE id = ?", (request.duel_id,)).fetchone()
        resolve_duel(connection, duel)
        duel = connection.execute("SELECT * FROM duels WHERE id = ?", (request.duel_id,)).fetchone()
        return {"duel": duel_payload(connection, request.duel_id), "resolved": duel["winner_entry_id"] is not None}


class ReportRequest(BaseModel):
    entry_id: int


@app.post("/api/duel/report")
def duel_report(request: ReportRequest, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    with get_connection() as connection:
        entry = connection.execute("SELECT id, user_id, hidden FROM duel_entries WHERE id = ?", (request.entry_id,)).fetchone()
        if not entry:
            raise HTTPException(status_code=404, detail="That duel photo was not found.")
        if entry["user_id"] == user_id:
            raise HTTPException(status_code=400, detail="You cannot report your own photo.")
        if entry["hidden"]:
            count = connection.execute("SELECT COUNT(*) FROM duel_reports WHERE entry_id = ?", (request.entry_id,)).fetchone()[0]
            return {"reports": count, "hidden": True}
        try:
            connection.execute(
                "INSERT INTO duel_reports (entry_id, reporter_id, created_at) VALUES (?, ?, ?)",
                (request.entry_id, user_id, utc_now().isoformat()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="You already reported this photo.")
        count = connection.execute("SELECT COUNT(*) FROM duel_reports WHERE entry_id = ?", (request.entry_id,)).fetchone()[0]
        hidden = count >= 2
        if hidden:
            connection.execute("UPDATE duel_entries SET hidden = 1 WHERE id = ?", (request.entry_id,))
    return {"reports": count, "hidden": hidden}


@app.get("/api/duel/history")
def duel_history(user_id: str = Depends(require_signed_in_user_id)) -> dict:
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        resolve_due_duels(connection)
        rows = connection.execute(
            "SELECT day, theme, outcome, opponent_name, opponent_is_bot, streak, best_streak, resolved_at "
            "FROM duel_history WHERE user_id = ? ORDER BY resolved_at DESC, id DESC LIMIT 10",
            (user_id,),
        ).fetchall()
    return {"results": [dict(row) for row in rows]}


def search_options(user_id: str) -> tuple[list[str], list[str]]:
    with get_connection() as connection:
        tag_rows = connection.execute(
            "WITH RECURSIVE split(tag, rest) AS ("
            "SELECT '', REPLACE(COALESCE(tags, ''), ';', ',') || ',' FROM photos WHERE user_id = ? AND deleted_at IS NULL "
            "UNION ALL SELECT TRIM(SUBSTR(rest, 1, INSTR(rest, ',') - 1)), "
            "SUBSTR(rest, INSTR(rest, ',') + 1) FROM split WHERE rest <> '') "
            "SELECT tag FROM split WHERE tag <> '' GROUP BY tag ORDER BY COUNT(*) DESC, tag COLLATE NOCASE LIMIT 30",
            (user_id,),
        ).fetchall()
        category_rows = connection.execute(
            "SELECT DISTINCT TRIM(category) AS category FROM photos "
            "WHERE user_id = ? AND deleted_at IS NULL AND TRIM(COALESCE(category, '')) <> '' ORDER BY category COLLATE NOCASE",
            (user_id,),
        ).fetchall()
    return [row["tag"] for row in tag_rows], [row["category"] for row in category_rows]


def understand_query(query: str, known_tags: list[str], categories: list[str]) -> dict:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise ValueError("OPENAI_API_KEY is not set")
    prompt = (
        "Turn the user's photo search into JSON only with keys keywords (array of short words or phrases), "
        "tags (array), and category (string or null). Choose category only from the provided categories. "
        "Prefer tags from the provided known tags. Do not include markdown.\n"
        f"Known tags: {json.dumps(known_tags)}\nCategories: {json.dumps(categories)}\nQuery: {query}"
    )
    request_data = json.dumps({
        "model": os.environ.get("OPENAI_MODEL", "gpt-4o-mini"),
        "messages": [{"role": "user", "content": prompt}],
        "response_format": {"type": "json_object"},
    }).encode("utf-8")
    request = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions", data=request_data,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        result = json.loads(response.read())
    parsed = json.loads(result["choices"][0]["message"]["content"])
    category = parsed.get("category")
    return {
        "keywords": [str(value).strip() for value in parsed.get("keywords", []) if str(value).strip()],
        "tags": [str(value).strip() for value in parsed.get("tags", []) if str(value).strip()],
        "category": category if category in categories else None,
    }


def find_photos(understood: dict, user_id: str) -> list[dict]:
    keywords = understood.get("keywords", [])
    tags = understood.get("tags", [])
    category = understood.get("category")
    clauses = []
    params: list[str] = []
    score_parts = []
    for keyword in keywords:
        clauses.append("description LIKE ?")
        params.append(f"%{keyword}%")
        score_parts.append("CASE WHEN description LIKE ? THEN 1 ELSE 0 END")
    for tag in tags:
        clauses.append("tags LIKE ?")
        params.append(f"%{tag}%")
        score_parts.append("CASE WHEN tags LIKE ? THEN 1 ELSE 0 END")
    if category:
        clauses.append("category = ?")
        params.append(category)
        score_parts.append("CASE WHEN category = ? THEN 1 ELSE 0 END")
    if not clauses:
        return []
    score_params = [f"%{item}%" for item in keywords] + [f"%{item}%" for item in tags] + ([category] if category else [])
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, filename, path, uploaded_at, description, category, tags, (" + " + ".join(score_parts) +
            ") AS score FROM photos WHERE user_id = ? AND deleted_at IS NULL AND (" + " OR ".join(clauses) + ") ORDER BY score DESC, id DESC",
            score_params + [user_id] + params,
        ).fetchall()
    return [{key: row[key] for key in row.keys() if key != "score"} for row in rows]


@app.get("/api/search/suggestions")
def search_suggestions(user_id: str = Depends(require_user_id)) -> dict[str, list[str]]:
    tags, categories = search_options(user_id)
    return {"tags": tags[:8], "categories": categories}


@app.post("/api/search")
def search_photos(request: SearchRequest, user_id: str = Depends(require_user_id)) -> dict:
    query = request.query.strip()
    known_tags, categories = search_options(user_id)
    try:
        understood = understand_query(query, known_tags, categories)
        photos = find_photos(understood, user_id)
    except Exception:
        # Keep search useful if the AI service or key is unavailable.
        understood = None
        pattern = f"%{query}%"
        with get_connection() as connection:
            rows = connection.execute(
                "SELECT id, filename, path, uploaded_at, description, category, tags FROM photos "
                "WHERE user_id = ? AND deleted_at IS NULL AND (description LIKE ? OR tags LIKE ? OR filename LIKE ?) ORDER BY id DESC",
                (user_id, pattern, pattern, pattern),
            ).fetchall()
        photos = [dict(row) for row in rows]
    alternatives = []
    if not photos:
        words = set(query.lower().split())
        ranked = sorted(known_tags, key=lambda tag: (-sum(word in tag.lower() or tag.lower() in word for word in words), tag.lower()))
        alternatives = ranked[:4]
    return {"understood": understood, "photos": photos, "alternatives": alternatives}


@app.get("/api/health")
def health_check(user_id: str = Depends(require_user_id)) -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/photos")
async def upload_photos(
    files: list[UploadFile] = File(...), user_id: str = Depends(require_signed_in_user_id)
) -> list[dict[str, object]]:
    if not files:
        raise HTTPException(status_code=400, detail="Choose at least one image.")

    delete_expired_photos()
    for upload in files:
        extension = Path(upload.filename or "").suffix.lower()
        content_type = (upload.content_type or "").lower()
        if extension not in ALLOWED_TYPES or content_type not in ALLOWED_TYPES.get(extension, set()):
            for item in files:
                await item.close()
            raise HTTPException(status_code=400, detail="Please upload JPEG, PNG, WebP, or GIF photos only.")

    user_upload_dir = UPLOADS_DIR / user_id
    user_upload_dir.mkdir(parents=True, exist_ok=True)
    saved_files: list[Path] = []
    saved_photos: list[dict[str, object]] = []
    try:
        with get_connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            count = connection.execute("SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NULL", (user_id,)).fetchone()[0]
            if count + len(files) > MAX_PHOTOS_PER_USER:
                raise HTTPException(status_code=400, detail="This demo holds up to 25 photos per browser. Try again after older photos expire.")
            for upload in files:
                original_name = Path(upload.filename or "photo").name
                extension = Path(original_name).suffix.lower()
                stored_name = f"{uuid.uuid4().hex}{extension}"
                destination = user_upload_dir / stored_name
                saved_files.append(destination)
                size = 0
                with destination.open("wb") as saved_file:
                    while chunk := await upload.read(1024 * 1024):
                        size += len(chunk)
                        if size > MAX_UPLOAD_BYTES:
                            raise HTTPException(status_code=413, detail="Each photo must be 10 MB or smaller.")
                        saved_file.write(chunk)
                if not has_expected_image_header(destination, extension):
                    raise HTTPException(status_code=400, detail="That file is not a valid JPEG, PNG, WebP, or GIF photo.")
                photo = {
                    "filename": original_name,
                    "path": f"/uploads/{user_id}/{stored_name}",
                    "uploaded_at": datetime.now(timezone.utc).isoformat(),
                    "description": "",
                    "category": "",
                    "tags": "",
                    "user_id": user_id,
                    "size_bytes": size,
                }
                cursor = connection.execute(
                    """INSERT INTO photos (filename, path, uploaded_at, description, category, tags, user_id, size_bytes)
                       VALUES (:filename, :path, :uploaded_at, :description, :category, :tags, :user_id, :size_bytes)""",
                    photo,
                )
                saved_photos.append({"id": cursor.lastrowid, **photo})
    except Exception:
        for saved_file in saved_files:
            saved_file.unlink(missing_ok=True)
        raise
    finally:
        for upload in files:
            await upload.close()
    return saved_photos


@app.get("/api/photos")
def list_photos(
    user_id: str = Depends(require_user_id), signed_in: bool = Depends(request_is_signed_in)
) -> list[dict[str, object]]:
    if not signed_in:
        return []
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, filename, path, uploaded_at, description, category, tags FROM photos "
            "WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC",
            (user_id,),
        ).fetchall()
    return [dict(row) for row in rows]


class CleanupPhotoIds(BaseModel):
    photo_ids: list[int]


class EmptyTrashRequest(BaseModel):
    photo_ids: list[int] | None = None


def cleanup_write_allowed(user_id: str) -> None:
    if not cleanup.allow_write(user_id):
        raise HTTPException(status_code=429, detail="Cleanup is limited to 30 changes per hour. Please try again later.")


def cleanup_setting(name: str, default: float, minimum: float, maximum: float) -> float:
    return cleanup.clamp(os.environ.get(name), default, minimum, maximum)


@app.post("/api/photos/{photo_id}/favorite")
def toggle_photo_favorite(photo_id: int, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    cleanup_write_allowed(user_id)
    with get_connection() as connection:
        favorite = cleanup.toggle_favorite(connection, user_id, photo_id)
        if favorite is None:
            raise HTTPException(status_code=404, detail="Photo not found.")
        cleanup.record_history(connection, user_id, "favorite", 1, 0)
    return {"id": photo_id, "favorite": favorite}


@app.get("/api/cleanup/suggestions")
def cleanup_suggestions(
    large_mb: float | None = Query(default=None),
    old_days: float | None = Query(default=None),
    dup_distance: int | None = Query(default=None),
    blur: float | None = Query(default=None),
    user_id: str = Depends(require_signed_in_user_id),
) -> dict:
    settings = {
        "batch": int(cleanup_setting("CLEANUP_BATCH", 40, 1, 200)),
        "large_mb": cleanup.clamp(large_mb, cleanup_setting("CLEANUP_LARGE_MB", 3, 0.1, 100), 0.1, 100),
        "old_days": cleanup.clamp(old_days, cleanup_setting("CLEANUP_OLD_DAYS", 30, 0, 3650), 0, 3650),
        "dup_distance": int(cleanup.clamp(dup_distance, cleanup_setting("CLEANUP_DUP_DISTANCE", 5, 0, 20), 0, 20)),
        "burst_seconds": int(cleanup_setting("CLEANUP_BURST_SECONDS", 120, 1, 86400)),
        "blur": cleanup.clamp(blur, cleanup_setting("CLEANUP_BLUR_THRESHOLD", 60, 0, 5000), 0, 5000),
    }
    with get_connection() as connection:
        return cleanup.suggestions_for_user(connection, user_id, BASE_DIR, UPLOADS_DIR, **settings)


@app.post("/api/cleanup/dismiss")
def cleanup_dismiss(request: CleanupPhotoIds, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    if len(request.photo_ids) > 50:
        raise HTTPException(status_code=400, detail="Choose up to 50 photos at a time.")
    cleanup_write_allowed(user_id)
    with get_connection() as connection:
        count = cleanup.dismiss_photos(connection, user_id, request.photo_ids)
        cleanup.record_history(connection, user_id, "dismiss", count, 0)
    return {"dismissed": count}


@app.post("/api/cleanup/trash")
def cleanup_trash(request: CleanupPhotoIds, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    if len(request.photo_ids) > 50:
        raise HTTPException(status_code=400, detail="Choose up to 50 photos at a time.")
    cleanup_write_allowed(user_id)
    with get_connection() as connection:
        count, size = cleanup.trash_photos(connection, user_id, request.photo_ids, BASE_DIR, UPLOADS_DIR)
        cleanup.record_history(connection, user_id, "trash", count, size)
    return {"trashed": count, "bytes": size}


@app.post("/api/cleanup/restore")
def cleanup_restore(request: CleanupPhotoIds, user_id: str = Depends(require_signed_in_user_id)) -> dict:
    if len(request.photo_ids) > 50:
        raise HTTPException(status_code=400, detail="Choose up to 50 photos at a time.")
    cleanup_write_allowed(user_id)
    with get_connection() as connection:
        count = cleanup.restore_photos(connection, user_id, request.photo_ids)
        cleanup.record_history(connection, user_id, "restore", count, 0)
    return {"restored": count}


@app.get("/api/cleanup/trash")
def cleanup_get_trash(user_id: str = Depends(require_signed_in_user_id)) -> dict:
    trash_days = int(cleanup_setting("CLEANUP_TRASH_DAYS", 7, 1, 365))
    with get_connection() as connection:
        cleanup.purge_expired_trash(connection, BASE_DIR, UPLOADS_DIR, trash_days, user_id)
        items = cleanup.trash_items(connection, user_id, datetime.now(timezone.utc), trash_days, BASE_DIR, UPLOADS_DIR)
    return {"items": items, "count": len(items), "bytes": sum(item["size_bytes"] for item in items)}


@app.post("/api/cleanup/empty-trash")
def cleanup_empty_trash(request: EmptyTrashRequest | None = None,
                        user_id: str = Depends(require_signed_in_user_id)) -> dict:
    photo_ids = request.photo_ids if request else None
    if photo_ids is not None and len(photo_ids) > 50:
        raise HTTPException(status_code=400, detail="Choose up to 50 photos at a time.")
    cleanup_write_allowed(user_id)
    with get_connection() as connection:
        count, size = cleanup.empty_trash(connection, user_id, BASE_DIR, UPLOADS_DIR, photo_ids)
        cleanup.record_history(connection, user_id, "empty_trash", count, size)
    return {"deleted": count, "bytes_freed": size}


@app.get("/api/cleanup/history")
def cleanup_get_history(user_id: str = Depends(require_signed_in_user_id)) -> dict:
    with get_connection() as connection:
        return {"history": cleanup.history_for_user(connection, user_id, 10)}


@app.get("/uploads/{owner_id}/{filename}")
def get_uploaded_file(owner_id: str, filename: str, user_id: str = Depends(require_user_id)) -> FileResponse:
    if owner_id != user_id:
        raise HTTPException(status_code=404, detail="Photo not found.")
    relative_path = f"/uploads/{owner_id}/{filename}"
    with get_connection() as connection:
        photo = connection.execute(
            "SELECT path FROM photos WHERE user_id = ? AND path = ? AND deleted_at IS NULL", (user_id, relative_path)
        ).fetchone()
    file_path = UPLOADS_DIR / owner_id / filename
    if not photo or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Photo not found.")
    return FileResponse(file_path)


@app.get("/uploads/duel/{owner_id}/{filename}")
def get_duel_file(owner_id: str, filename: str, user_id: str = Depends(require_user_id)) -> FileResponse:
    try:
        owner_id = str(uuid.UUID(owner_id))
    except ValueError:
        raise HTTPException(status_code=404, detail="Duel photo not found.")
    if Path(filename).name != filename:
        raise HTTPException(status_code=404, detail="Duel photo not found.")
    relative_path = f"/uploads/duel/{owner_id}/{filename}"
    still_public_since = (utc_now() - timedelta(hours=24)).isoformat()
    with get_connection() as connection:
        entry = connection.execute(
            "SELECT id FROM duel_entries WHERE photo_path = ? AND hidden = 0 AND created_at >= ?",
            (relative_path, still_public_since),
        ).fetchone()
    file_path = UPLOADS_DIR / "duel" / owner_id / filename
    if not entry or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Duel photo not found.")
    return FileResponse(file_path)


@app.get("/{path:path}")
def frontend_files(path: str):
    if path == "api" or path.startswith("api/") or path == "uploads" or path.startswith("uploads/"):
        raise HTTPException(status_code=404, detail="Not found.")
    index_path = FRONTEND_DIST_DIR / "index.html"
    if not index_path.is_file():
        raise HTTPException(status_code=404, detail="Frontend build not found.")
    requested = (FRONTEND_DIST_DIR / path).resolve()
    if FRONTEND_DIST_DIR.resolve() in requested.parents and requested.is_file():
        return FileResponse(requested)
    return FileResponse(index_path)
