"""Create synthetic photo rows for testing Cleanup."""

import argparse
import os
import random
import sqlite3
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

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


def scene(seed: int, background: tuple[int, int, int]) -> Image.Image:
    randomizer = random.Random(seed)
    image = Image.new("RGB", (720, 520), background)
    draw = ImageDraw.Draw(image)
    for _ in range(30):
        x, y = randomizer.randrange(720), randomizer.randrange(520)
        width, height = randomizer.randrange(20, 150), randomizer.randrange(20, 130)
        color = tuple(randomizer.randrange(30, 240) for _ in range(3))
        draw.rectangle((x, y, min(719, x + width), min(519, y + height)), fill=color)
    return image


def burst_pattern(flip_row: bool = False) -> Image.Image:
    """Build matching striped scenes with exactly one subtly changed row."""
    pattern = Image.new("L", (9, 8))
    pixels = pattern.load()
    for y in range(8):
        invert = flip_row and y == 3
        for x in range(9):
            light = x % 2 == 1
            if invert:
                light = not light
            pixels[x, y] = 225 if light else 30
    return pattern.resize((720, 520), Image.Resampling.NEAREST).convert("RGB")


def write_photo(user_dir: Path, name: str, image: Image.Image, file_type: str = "JPEG", **options) -> tuple[str, int]:
    path = user_dir / name
    image.save(path, format=file_type, **options)
    return str(path), path.stat().st_size


def main() -> int:
    load_local_env()
    if os.environ.get("ENV", "").strip().lower() == "production":
        print("Refusing to seed demo photos when ENV=production.")
        return 1
    parser = argparse.ArgumentParser()
    parser.add_argument("--user-id", required=True)
    args = parser.parse_args()
    try:
        user_id = str(uuid.UUID(args.user_id))
    except ValueError:
        print("--user-id must be a valid UUID.")
        return 2
    if not DATABASE_PATH.is_file():
        print("Start the backend once so it can create the SQLite database, then run this script again.")
        return 1

    user_dir = UPLOADS_DIR / user_id
    user_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    original = scene(71, (48, 104, 142))
    burst = burst_pattern()
    burst_second = burst_pattern(flip_row=True)
    dark = Image.new("RGB", (640, 480), (12, 14, 18))
    dark_draw = ImageDraw.Draw(dark)
    for x in range(25, 600, 95):
        dark_draw.rectangle((x, 80, x + 58, 145), fill=(64, 43, 34))
        dark_draw.line((x, 260, x + 62, 260), fill=(75, 56, 42), width=5)
    soft_scene = scene(23, (112, 91, 75)).filter(ImageFilter.GaussianBlur(radius=15))
    blur = Image.blend(soft_scene, Image.new("RGB", soft_scene.size, (112, 91, 75)), 0.96)
    noisy = Image.frombytes("RGB", (2400, 1800), random.Random(100).randbytes(2400 * 1800 * 3))

    specs = [
        ("pike_market.jpg", "Travel", original, "JPEG", {"quality": 91}, now),
        ("pike_market_copy.jpg", "Travel", original.resize((510, 368)), "JPEG", {"quality": 88}, now - timedelta(seconds=8)),
        ("ferry_burst_01.jpg", "Travel", burst, "JPEG", {"quality": 91}, now - timedelta(seconds=35)),
        ("ferry_burst_02.jpg", "Travel", burst_second, "JPEG", {"quality": 90}, now - timedelta(seconds=5)),
        ("blurry_cafe.jpg", "Food", blur, "JPEG", {"quality": 87}, now - timedelta(minutes=12)),
        ("dark_room.jpg", "People", dark, "JPEG", {"quality": 86}, now - timedelta(minutes=14)),
        ("screenshot_trip.png", "Uncategorized", scene(65, (233, 235, 241)), "PNG", {}, now - timedelta(minutes=18)),
        ("large_landscape.jpg", "Nature", noisy, "JPEG", {"quality": 98, "subsampling": 0}, now - timedelta(minutes=20)),
        ("market_flowers.jpg", "Food", scene(41, (192, 110, 144)), "JPEG", {"quality": 86}, now - timedelta(minutes=23)),
        ("street_art.jpg", "Architecture", scene(83, (84, 128, 78)), "JPEG", {"quality": 86}, now - timedelta(minutes=26)),
        ("evening_walk.jpg", "Nature", scene(9, (113, 72, 128)), "JPEG", {"quality": 86}, now - timedelta(minutes=29)),
        # Use old_days=0 in the suggestions URL so this remains inside the demo's 24-hour retention window.
        ("old_portrait.jpg", "People", scene(33, (144, 98, 65)), "JPEG", {"quality": 86}, now - timedelta(hours=2)),
    ]

    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    try:
        # Only remove photos with this script's demo_ filename marker.
        old_demos = connection.execute(
            "SELECT id, path FROM photos WHERE user_id = ? AND substr(filename, 1, 5) = 'demo_'",
            (user_id,),
        ).fetchall()
        for old in old_demos:
            path = cleanup.safe_photo_path(BACKEND_DIR, UPLOADS_DIR, user_id, old["path"])
            if path and path.is_file():
                path.unlink(missing_ok=True)
            connection.execute(
                "DELETE FROM cleanup_dismissed WHERE user_id = ? AND photo_id = ?", (user_id, old["id"])
            )
            connection.execute("DELETE FROM photos WHERE id = ? AND user_id = ?", (old["id"], user_id))

        for name, category, image, file_type, options, uploaded_at in specs:
            demo_name = f"demo_{name}"
            _, size = write_photo(user_dir, demo_name, image, file_type, **options)
            relative = f"/uploads/{user_id}/{demo_name}"
            connection.execute(
                "INSERT INTO photos (filename, path, uploaded_at, description, category, tags, user_id, size_bytes) "
                "VALUES (?, ?, ?, '', ?, '', ?, ?)",
                (demo_name, relative, uploaded_at.isoformat(), category, user_id, size),
            )
        connection.commit()
    finally:
        connection.close()
    print(f"Added {len(specs)} synthetic cleanup photos for {user_id}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
