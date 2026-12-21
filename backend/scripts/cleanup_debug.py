"""Print stored image metrics and detector matches for one user."""

import argparse
import os
import sqlite3
import sys
import uuid
from datetime import datetime, timedelta, timezone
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


def parsed_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment
    except ValueError:
        return None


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
        rows = connection.execute(
            "SELECT id, filename, path, uploaded_at, favorite, phash, width, height, size_bytes, sharpness, "
            "brightness, taken_at, has_camera_exif FROM photos "
            "WHERE user_id = ? AND deleted_at IS NULL ORDER BY id", (user_id,)
        ).fetchall()
        photos = [dict(row) for row in rows]
        for photo in photos:
            file_path = cleanup.safe_photo_path(BACKEND_DIR, UPLOADS_DIR, user_id, photo["path"])
            metrics = cleanup.analyze_image(file_path) if file_path and file_path.is_file() else None
            photo["debug_hash"] = photo["phash"] or (metrics or {}).get("phash")
            photo["debug_brightness"] = photo["brightness"] if photo["brightness"] is not None else (metrics or {}).get("brightness")
            photo["debug_sharpness"] = photo["sharpness"] if photo["sharpness"] is not None else (metrics or {}).get("sharpness")
            photo["debug_taken_at"] = photo["taken_at"] or (metrics or {}).get("taken_at")
            if not metrics and not photo["phash"]:
                print(f"{photo['filename']}: could not analyze image")

        dup_distance = int(cleanup.clamp(os.environ.get("CLEANUP_DUP_DISTANCE"), 5, 0, 20))
        burst_seconds = int(cleanup.clamp(os.environ.get("CLEANUP_BURST_SECONDS"), 120, 1, 86400))
        blur = cleanup.clamp(os.environ.get("CLEANUP_BLUR_THRESHOLD"), 60, 0, 5000)
        large_mb = cleanup.clamp(os.environ.get("CLEANUP_LARGE_MB"), 3, .1, 100)
        old_days = cleanup.clamp(os.environ.get("CLEANUP_OLD_DAYS"), 30, 0, 3650)

        duplicate_pairs = set()
        for first in range(len(photos)):
            for second in range(first + 1, len(photos)):
                distance = cleanup.hamming_distance(photos[first]["debug_hash"], photos[second]["debug_hash"])
                if distance is not None and distance <= dup_distance:
                    duplicate_pairs.add((first, second))
        duplicate_groups = cleanup.union_find_groups(len(photos), list(duplicate_pairs))
        duplicate_indexes = {index for group in duplicate_groups for index in group}
        flags: dict[int, set[str]] = {photo["id"]: set() for photo in photos}

        for first, second in duplicate_pairs:
            flags[photos[first]["id"]].add("duplicate")
            flags[photos[second]["id"]].add("duplicate")
        for first in range(len(photos)):
            for second in range(first + 1, len(photos)):
                a, b = photos[first], photos[second]
                distance = cleanup.hamming_distance(a["debug_hash"], b["debug_hash"])
                if distance is None or distance > 12 or first in duplicate_indexes or second in duplicate_indexes:
                    continue
                time_a = parsed_time(a["debug_taken_at"] or a["uploaded_at"])
                time_b = parsed_time(b["debug_taken_at"] or b["uploaded_at"])
                if time_a and time_b and abs((time_a - time_b).total_seconds()) <= burst_seconds:
                    flags[a["id"]].add("burst")
                    flags[b["id"]].add("burst")

        now = datetime.now(timezone.utc)
        for photo in photos:
            photo_id = photo["id"]
            name = photo["filename"].lower()
            brightness = photo["debug_brightness"]
            sharpness = photo["debug_sharpness"]
            if sharpness is not None and sharpness < blur:
                flags[photo_id].add("blurry")
            if brightness is not None and (brightness < 35 or brightness > 240):
                flags[photo_id].add("dark")
            if "screenshot" in name or "screen shot" in name or "screen_shot" in name or (
                name.endswith(".png") and not photo["has_camera_exif"]
            ):
                flags[photo_id].add("screenshot")
            if (photo["size_bytes"] or 0) > large_mb * 1024 * 1024:
                flags[photo_id].add("large")
            uploaded = parsed_time(photo["uploaded_at"])
            if not photo["favorite"] and uploaded and uploaded < now - timedelta(days=old_days):
                flags[photo_id].add("old")

        print(f"duplicate threshold={dup_distance}; burst threshold=12 bits / {burst_seconds}s; blur<{blur}; brightness outside 35..240")
        print("filename | brightness | sharpness | phash | taken_at | detectors")
        for photo in photos:
            ordered = [reason for reason in cleanup.REASON_ORDER if reason in flags[photo["id"]]]
            display_flags = ["too_dark/overexposed" if item == "dark" else item for item in ordered]
            primary = ordered[0] if ordered else "none"
            print(
                f"{photo['filename']} | {photo['debug_brightness']} | {photo['debug_sharpness']} | "
                f"{photo['debug_hash']} | {photo['debug_taken_at']} | {', '.join(display_flags) or 'none'} | primary={primary}"
            )
        print("pair distances:")
        for first in range(len(photos)):
            for second in range(first + 1, len(photos)):
                distance = cleanup.hamming_distance(photos[first]["debug_hash"], photos[second]["debug_hash"])
                if distance is not None and (distance <= 12 or "burst" in flags[photos[first]["id"]] and "burst" in flags[photos[second]["id"]]):
                    print(f"{photos[first]['filename']} <> {photos[second]['filename']}: {distance}")
    finally:
        connection.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
