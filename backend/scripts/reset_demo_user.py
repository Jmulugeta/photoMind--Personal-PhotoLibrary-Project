"""Review or remove only Cleanup seed photos belonging to one user."""

import argparse
import os
import sqlite3
import sys
import uuid
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATABASE_PATH = BACKEND_DIR / "data" / "photomind.db"
UPLOADS_DIR = BACKEND_DIR / "uploads"

# These are the exact filenames created before the seed script added demo_.
LEGACY_SEED_NAMES = {
    "pike_market.jpg",
    "pike_market_copy.jpg",
    "ferry_burst_01.jpg",
    "ferry_burst_02.jpg",
    "blurry_cafe.jpg",
    "dark_room.jpg",
    "screenshot_trip.png",
    "large_landscape.jpg",
    "market_flowers.jpg",
    "street_art.jpg",
    "evening_walk.jpg",
    "old_portrait.jpg",
}


def load_local_env() -> None:
    env_path = BACKEND_DIR / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() and not name.strip().startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def own_photo_path(user_id: str, stored_path: str) -> Path | None:
    """Return only a direct file inside this user's upload folder."""
    prefix = f"/uploads/{user_id}/"
    if not stored_path.startswith(prefix):
        return None
    filename = stored_path[len(prefix):]
    if not filename or Path(filename).name != filename:
        return None

    user_folder = (UPLOADS_DIR / user_id).resolve()
    file_path = (BACKEND_DIR / stored_path.lstrip("/")).resolve()
    return file_path if file_path.parent == user_folder else None


def main() -> int:
    load_local_env()
    if os.environ.get("ENV", "").strip().lower() == "production":
        print("Refusing to run when ENV=production.")
        return 1

    parser = argparse.ArgumentParser(description="Dry-run or remove one user's Cleanup demo seed photos.")
    parser.add_argument("--user-id", required=True)
    parser.add_argument("--yes", action="store_true", help="Delete the marked demo photos and cleanup records.")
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
        photos = connection.execute(
            "SELECT id, filename, path, uploaded_at, size_bytes FROM photos "
            "WHERE user_id = ? ORDER BY id", (user_id,)
        ).fetchall()
        marked = []
        skipped = []
        print("id | filename | uploaded_at | size_bytes | action")
        for photo in photos:
            filename = photo["filename"]
            is_demo = filename.startswith("demo_") or filename in LEGACY_SEED_NAMES
            path = own_photo_path(user_id, photo["path"])
            size = photo["size_bytes"]
            if size is None and path and path.is_file():
                size = path.stat().st_size
            size_text = str(size) if size is not None else "unknown"
            if is_demo:
                action = "DELETE" if args.yes else "WOULD DELETE"
                print(f"{photo['id']} | {filename} | {photo['uploaded_at']} | {size_text} | {action}")
                marked.append((photo, path))
            else:
                print(f"{photo['id']} | {filename} | {photo['uploaded_at']} | {size_text} | KEEP")
                skipped.append(f"photo {photo['id']} ({filename}): not a marked demo filename")
            if is_demo and path is None:
                skipped.append(f"photo {photo['id']} ({filename}): unsafe or non-owned file path; file will be left alone")
            elif is_demo and path and not path.is_file():
                skipped.append(f"photo {photo['id']} ({filename}): file is already missing")

        if args.yes:
            for photo, path in marked:
                if path and path.is_file():
                    path.unlink(missing_ok=True)
                connection.execute(
                    "DELETE FROM cleanup_dismissed WHERE user_id = ? AND photo_id = ?",
                    (user_id, photo["id"]),
                )
                connection.execute("DELETE FROM photos WHERE id = ? AND user_id = ?", (photo["id"], user_id))
            connection.execute("DELETE FROM cleanup_dismissed WHERE user_id = ?", (user_id,))
            connection.execute("DELETE FROM cleanup_history WHERE user_id = ?", (user_id,))
            connection.commit()
            print(f"Deleted {len(marked)} marked demo photo row(s) and this user's cleanup records.")
        else:
            print(f"Dry run: {len(marked)} marked demo photo row(s) would be deleted. Re-run with --yes to apply.")

        if skipped:
            print("Skipped:")
            for message in skipped:
                print(f"- {message}")
    finally:
        connection.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
