"""PhotoMind local photo upload API."""

import json
import os
import sqlite3
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
DATA_DIR = BASE_DIR / "data"
DATABASE_PATH = DATA_DIR / "photomind.db"
FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PHOTOS_PER_USER = 25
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
    allow_headers=["Content-Type", "X-User-Id"],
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


def delete_expired_photos() -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    with get_connection() as connection:
        rows = connection.execute("SELECT id, path, uploaded_at FROM photos").fetchall()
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


initialize_database()
delete_expired_photos()


def require_user_id(x_user_id: str | None = Header(default=None, alias="X-User-Id")) -> str:
    try:
        return str(uuid.UUID(x_user_id or ""))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="A valid browser ID is required. Refresh the page and try again.")


class SearchRequest(BaseModel):
    query: str


def search_options(user_id: str) -> tuple[list[str], list[str]]:
    with get_connection() as connection:
        tag_rows = connection.execute(
            "WITH RECURSIVE split(tag, rest) AS ("
            "SELECT '', REPLACE(COALESCE(tags, ''), ';', ',') || ',' FROM photos WHERE user_id = ? "
            "UNION ALL SELECT TRIM(SUBSTR(rest, 1, INSTR(rest, ',') - 1)), "
            "SUBSTR(rest, INSTR(rest, ',') + 1) FROM split WHERE rest <> '') "
            "SELECT tag FROM split WHERE tag <> '' GROUP BY tag ORDER BY COUNT(*) DESC, tag COLLATE NOCASE LIMIT 30",
            (user_id,),
        ).fetchall()
        category_rows = connection.execute(
            "SELECT DISTINCT TRIM(category) AS category FROM photos "
            "WHERE user_id = ? AND TRIM(COALESCE(category, '')) <> '' ORDER BY category COLLATE NOCASE",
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
            ") AS score FROM photos WHERE user_id = ? AND (" + " OR ".join(clauses) + ") ORDER BY score DESC, id DESC",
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
                "WHERE user_id = ? AND (description LIKE ? OR tags LIKE ? OR filename LIKE ?) ORDER BY id DESC",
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
    files: list[UploadFile] = File(...), user_id: str = Depends(require_user_id)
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
            count = connection.execute("SELECT COUNT(*) FROM photos WHERE user_id = ?", (user_id,)).fetchone()[0]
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
                }
                cursor = connection.execute(
                    """INSERT INTO photos (filename, path, uploaded_at, description, category, tags, user_id)
                       VALUES (:filename, :path, :uploaded_at, :description, :category, :tags, :user_id)""",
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
def list_photos(user_id: str = Depends(require_user_id)) -> list[dict[str, object]]:
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, filename, path, uploaded_at, description, category, tags FROM photos "
            "WHERE user_id = ? ORDER BY id DESC",
            (user_id,),
        ).fetchall()
    return [dict(row) for row in rows]


@app.get("/uploads/{owner_id}/{filename}")
def get_uploaded_file(owner_id: str, filename: str, user_id: str = Depends(require_user_id)) -> FileResponse:
    if owner_id != user_id:
        raise HTTPException(status_code=404, detail="Photo not found.")
    relative_path = f"/uploads/{owner_id}/{filename}"
    with get_connection() as connection:
        photo = connection.execute(
            "SELECT path FROM photos WHERE user_id = ? AND path = ?", (user_id, relative_path)
        ).fetchone()
    file_path = UPLOADS_DIR / owner_id / filename
    if not photo or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Photo not found.")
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
