"""Print Cleanup detector results for one account."""

import argparse
import json
import os
import sqlite3
import sys
import uuid
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATABASE_PATH = BACKEND_DIR / "data" / "photomind.db"
UPLOADS_DIR = BACKEND_DIR / "uploads"
sys.path.insert(0, str(BACKEND_DIR))

import cleanup


def load_local_env() -> None:
    env_path = BACKEND_DIR / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() and not name.strip().startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def setting(name: str, default: float, low: float, high: float) -> float:
    return cleanup.clamp(os.environ.get(name), default, low, high)


def main() -> int:
    load_local_env()
    parser = argparse.ArgumentParser()
    parser.add_argument("--user-id", required=True)
    args = parser.parse_args()
    try:
        user_id = str(uuid.UUID(args.user_id))
    except ValueError:
        print("--user-id must be a valid UUID.")
        return 2
    if not DATABASE_PATH.is_file():
        print("SQLite database not found. Start the backend first.")
        return 1

    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    try:
        result = cleanup.suggestions_for_user(
            connection, user_id, BACKEND_DIR, UPLOADS_DIR,
            batch=int(setting("CLEANUP_BATCH", 40, 1, 200)),
            large_mb=setting("CLEANUP_LARGE_MB", 3, .1, 100),
            old_days=setting("CLEANUP_OLD_DAYS", 30, 0, 3650),
            dup_distance=int(setting("CLEANUP_DUP_DISTANCE", 5, 0, 20)),
            burst_seconds=int(setting("CLEANUP_BURST_SECONDS", 120, 1, 86400)),
            blur=setting("CLEANUP_BLUR_THRESHOLD", 60, 0, 5000),
        )
        connection.commit()
    finally:
        connection.close()
    print(json.dumps(result["summary"], indent=2))
    for section in result["sections"]:
        print(f"{section['title']}: {section['count']} photos, {section['reclaimable_bytes']} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
