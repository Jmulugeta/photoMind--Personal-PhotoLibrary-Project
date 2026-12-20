"""PhotoMind local photo upload API."""

import sqlite3
import json
import os
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
DATA_DIR = BASE_DIR / "data"
DATABASE_PATH = DATA_DIR / "photomind.db"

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
    allow_headers=["*"],
)
app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")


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
                tags TEXT NOT NULL DEFAULT ''
            )"""
        )


initialize_database()


class SearchRequest(BaseModel):
    query: str


def search_options() -> tuple[list[str], list[str]]:
    with get_connection() as connection:
        tag_rows = connection.execute(
            "WITH RECURSIVE split(tag, rest) AS ("
            "SELECT '', REPLACE(COALESCE(tags, ''), ';', ',') || ',' FROM photos "
            "UNION ALL SELECT TRIM(SUBSTR(rest, 1, INSTR(rest, ',') - 1)), "
            "SUBSTR(rest, INSTR(rest, ',') + 1) FROM split WHERE rest <> '') "
            "SELECT tag FROM split WHERE tag <> '' GROUP BY tag ORDER BY COUNT(*) DESC, tag COLLATE NOCASE LIMIT 30"
        ).fetchall()
        category_rows = connection.execute(
            "SELECT DISTINCT TRIM(category) AS category FROM photos "
            "WHERE TRIM(COALESCE(category, '')) <> '' ORDER BY category COLLATE NOCASE"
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


def find_photos(understood: dict) -> list[dict]:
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
            ") AS score FROM photos WHERE " + " OR ".join(clauses) + " ORDER BY score DESC, id DESC",
            score_params + params,
        ).fetchall()
    return [{key: row[key] for key in row.keys() if key != "score"} for row in rows]


@app.get("/api/search/suggestions")
def search_suggestions() -> dict[str, list[str]]:
    tags, categories = search_options()
    return {"tags": tags[:8], "categories": categories}


@app.post("/api/search")
def search_photos(request: SearchRequest) -> dict:
    query = request.query.strip()
    known_tags, categories = search_options()
    try:
        understood = understand_query(query, known_tags, categories)
        photos = find_photos(understood)
    except Exception:
        # Keep search useful if the AI service or key is unavailable.
        understood = None
        pattern = f"%{query}%"
        with get_connection() as connection:
            rows = connection.execute(
                "SELECT id, filename, path, uploaded_at, description, category, tags FROM photos "
                "WHERE description LIKE ? OR tags LIKE ? OR filename LIKE ? ORDER BY id DESC",
                (pattern, pattern, pattern),
            ).fetchall()
        photos = [dict(row) for row in rows]
    alternatives = []
    if not photos:
        words = set(query.lower().split())
        ranked = sorted(known_tags, key=lambda tag: (-sum(word in tag.lower() or tag.lower() in word for word in words), tag.lower()))
        alternatives = ranked[:4]
    return {"understood": understood, "photos": photos, "alternatives": alternatives}


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/photos")
async def upload_photos(files: list[UploadFile] = File(...)) -> list[dict[str, object]]:
    if not files:
        raise HTTPException(status_code=400, detail="Choose at least one image.")

    saved_photos: list[dict[str, object]] = []
    try:
        with get_connection() as connection:
            for upload in files:
                if not upload.content_type or not upload.content_type.startswith("image/"):
                    raise HTTPException(status_code=400, detail=f"{upload.filename} is not an image.")

                original_name = Path(upload.filename or "photo").name
                extension = Path(original_name).suffix.lower()
                stored_name = f"{uuid.uuid4().hex}{extension}"
                destination = UPLOADS_DIR / stored_name

                with destination.open("wb") as saved_file:
                    while chunk := await upload.read(1024 * 1024):
                        saved_file.write(chunk)

                photo = {
                    "filename": original_name,
                    "path": f"/uploads/{stored_name}",
                    "uploaded_at": datetime.now(timezone.utc).isoformat(),
                    "description": "",
                    "category": "",
                    "tags": "",
                }
                cursor = connection.execute(
                    """INSERT INTO photos (filename, path, uploaded_at, description, category, tags)
                       VALUES (:filename, :path, :uploaded_at, :description, :category, :tags)""",
                    photo,
                )
                saved_photos.append({"id": cursor.lastrowid, **photo})
    finally:
        for upload in files:
            await upload.close()

    return saved_photos


@app.get("/api/photos")
def list_photos() -> list[dict[str, object]]:
    with get_connection() as connection:
        rows = connection.execute(
            "SELECT id, filename, path, uploaded_at, description, category, tags FROM photos ORDER BY id DESC"
        ).fetchall()
    return [dict(row) for row in rows]
