"""Pure image analysis and small database helpers for photo cleanup."""

import math
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageFilter, ImageStat

_WRITE_TIMES: dict[str, list[float]] = {}
_WRITE_LOCK = threading.Lock()
ANALYSIS_VERSION = 2

REASON_ORDER = ("duplicate", "burst", "blurry", "dark", "screenshot", "large", "old")
REASON_TEXT = {
    "duplicate": "Looks almost identical to another photo.",
    "burst": "Looks like a similar shot taken around the same time.",
    "blurry": "This photo may be out of focus.",
    "dark": "This photo looks very dark or overexposed.",
    "screenshot": "This looks like a screenshot.",
    "large": "This file takes up a lot of space.",
    "old": "This older photo has not been favorited.",
}


def analyze_image(path: str | Path) -> dict[str, Any] | None:
    """Read basic image properties and return None if the file cannot be read."""
    try:
        file_path = Path(path)
        size_bytes = file_path.stat().st_size
        with Image.open(file_path) as source:
            width, height = source.size
            exif = source.getexif()
            make = str(exif.get(271, "")).strip()
            model = str(exif.get(272, "")).strip()
            taken_raw = str(exif.get(36867, "")).strip()
            taken_at = None
            if taken_raw:
                try:
                    taken_at = datetime.strptime(taken_raw, "%Y:%m:%d %H:%M:%S").isoformat()
                except ValueError:
                    taken_at = None

            if file_path.suffix.lower() in {".jpg", ".jpeg"}:
                source.draft("RGB", (512, 512))
            gray = source.convert("L")
            gray.thumbnail((512, 512))
            edges = gray.filter(ImageFilter.FIND_EDGES)
            if edges.width > 2 and edges.height > 2:
                # Ignore artificial edge pixels at the image boundary.
                edges = edges.crop((1, 1, edges.width - 1, edges.height - 1))
            edge_stats = ImageStat.Stat(edges)
            sharpness = float(edge_stats.var[0])
            brightness = float(ImageStat.Stat(gray).mean[0])

            hash_image = gray.resize((9, 8), Image.Resampling.LANCZOS)
            pixels = list(hash_image.getdata())
            difference_bits = 0
            for y in range(8):
                for x in range(8):
                    difference_bits = (difference_bits << 1) | int(pixels[y * 9 + x] > pixels[y * 9 + x + 1])

        return {
            "width": width,
            "height": height,
            "size_bytes": size_bytes,
            "phash": f"{difference_bits:016x}",
            "sharpness": sharpness,
            "brightness": brightness,
            "taken_at": taken_at,
            "has_camera_exif": int(bool(make or model)),
        }
    except Exception:
        return None


def hamming_distance(first: str | None, second: str | None) -> int | None:
    if not first or not second:
        return None
    try:
        return (int(first, 16) ^ int(second, 16)).bit_count()
    except (TypeError, ValueError):
        return None


def union_find_groups(size: int, pairs: list[tuple[int, int]]) -> list[list[int]]:
    """Merge connected pairs so similar-photo chains stay in one group."""
    parent = list(range(size))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for first, second in pairs:
        root_a, root_b = find(first), find(second)
        if root_a != root_b:
            parent[root_b] = root_a
    groups: dict[int, list[int]] = {}
    for index in range(size):
        groups.setdefault(find(index), []).append(index)
    return [group for group in groups.values() if len(group) > 1]


def clamp(value: float | int | None, default: float, minimum: float, maximum: float) -> float:
    try:
        parsed = float(value) if value is not None else default
        if not math.isfinite(parsed):
            return default
        return min(maximum, max(minimum, parsed))
    except (TypeError, ValueError):
        return default


def allow_write(user_id: str, limit: int = 30, window_seconds: int = 3600) -> bool:
    """Use a small in-memory per-user limit for cleanup write actions."""
    now = time.monotonic()
    with _WRITE_LOCK:
        recent = [stamp for stamp in _WRITE_TIMES.get(user_id, []) if now - stamp < window_seconds]
        if len(recent) >= limit:
            _WRITE_TIMES[user_id] = recent
            return False
        recent.append(now)
        _WRITE_TIMES[user_id] = recent
        return True


def safe_photo_path(base_dir: str | Path, uploads_dir: str | Path, user_id: str, stored_path: str) -> Path | None:
    """Only resolve a direct child of this visitor's upload folder."""
    try:
        expected_prefix = f"/uploads/{user_id}/"
        if not stored_path.startswith(expected_prefix):
            return None
        filename = stored_path[len(expected_prefix):]
        if not filename or Path(filename).name != filename:
            return None
        user_dir = (Path(uploads_dir) / user_id).resolve()
        candidate = (Path(base_dir) / stored_path.lstrip("/")).resolve()
        if candidate.parent != user_dir:
            return None
        return candidate
    except (OSError, ValueError):
        return None


def safe_user_file(base_dir: str | Path, uploads_dir: str | Path, user_id: str, stored_path: str) -> Path | None:
    """Resolve a direct file in a user's folder, including a duel upload."""
    try:
        prefixes = (f"/uploads/{user_id}/", f"/uploads/duel/{user_id}/")
        prefix = next((item for item in prefixes if stored_path.startswith(item)), None)
        if not prefix:
            return None
        filename = stored_path[len(prefix):]
        if not filename or Path(filename).name != filename:
            return None
        folder = Path(uploads_dir) / ("duel" if prefix.startswith("/uploads/duel/") else "") / user_id
        resolved_folder = folder.resolve()
        candidate = (Path(base_dir) / stored_path.lstrip("/")).resolve()
        if candidate.parent != resolved_folder:
            return None
        return candidate
    except (OSError, ValueError):
        return None


def analyze_pending(connection, user_id: str, base_dir: str | Path, uploads_dir: str | Path, batch: int) -> int:
    """Analyze a bounded batch and cache each result on its photo row."""
    rows = connection.execute(
        "SELECT id, path FROM photos WHERE user_id = ? AND deleted_at IS NULL AND analysis_version < ? "
        "ORDER BY id LIMIT ?", (user_id, ANALYSIS_VERSION, batch)
    ).fetchall()
    now = datetime.now(timezone.utc).isoformat()
    for row in rows:
        path = safe_photo_path(base_dir, uploads_dir, user_id, row["path"])
        result = analyze_image(path) if path and path.is_file() else None
        if result is None:
            connection.execute(
                "UPDATE photos SET analyzed_at = ?, analysis_version = ? WHERE id = ? AND user_id = ?",
                (now, ANALYSIS_VERSION, row["id"], user_id),
            )
            continue
        connection.execute(
            "UPDATE photos SET phash = ?, width = ?, height = ?, size_bytes = ?, sharpness = ?, brightness = ?, "
            "taken_at = ?, has_camera_exif = ?, analyzed_at = ?, analysis_version = ? WHERE id = ? AND user_id = ?",
            (result["phash"], result["width"], result["height"], result["size_bytes"], result["sharpness"],
             result["brightness"], result["taken_at"], result["has_camera_exif"], now, ANALYSIS_VERSION, row["id"], user_id),
        )
    return len(rows)


def _uploaded_date(value: str) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed
    except (AttributeError, TypeError, ValueError):
        return None


def _best_key(photo: dict[str, Any]) -> tuple:
    uploaded = _uploaded_date(photo.get("uploaded_at", "")) or datetime.max.replace(tzinfo=timezone.utc)
    return (
        0 if photo["favorite"] else 1,
        -(photo["sharpness"] or 0),
        -((photo["width"] or 0) * (photo["height"] or 0)),
        -(photo["size_bytes"] or 0),
        uploaded,
    )


def _photo_item(photo: dict[str, Any], reasons: set[str], best_id: int | None = None) -> dict[str, Any]:
    ordered = [reason for reason in REASON_ORDER if reason in reasons]
    primary = ordered[0] if ordered else None
    return {
        "id": photo["id"],
        "image": photo["path"],
        "size_bytes": photo["size_bytes"] or 0,
        "width": photo["width"],
        "height": photo["height"],
        "sharpness": round(photo["sharpness"], 1) if photo["sharpness"] is not None else None,
        "brightness": round(photo["brightness"], 1) if photo["brightness"] is not None else None,
        "uploaded_at": photo["uploaded_at"],
        "favorite": bool(photo["favorite"]),
        "reasons": ordered,
        "primary_reason": primary,
        "reason_text": REASON_TEXT.get(primary, ""),
        "is_best": photo["id"] == best_id,
    }


def suggestions_for_user(
    connection,
    user_id: str,
    base_dir: str | Path,
    uploads_dir: str | Path,
    *,
    batch: int = 40,
    large_mb: float = 3,
    old_days: float = 30,
    dup_distance: int = 5,
    burst_seconds: int = 120,
    blur: float = 60,
) -> dict[str, Any]:
    analyze_pending(connection, user_id, base_dir, uploads_dir, batch)
    rows = connection.execute(
        "SELECT id, filename, path, uploaded_at, favorite, phash, width, height, size_bytes, sharpness, "
        "brightness, taken_at, has_camera_exif FROM photos "
        "WHERE user_id = ? AND deleted_at IS NULL ORDER BY id", (user_id,)
    ).fetchall()
    photos = [dict(row) for row in rows]
    now = datetime.now(timezone.utc)
    reasons: dict[int, set[str]] = {photo["id"]: set() for photo in photos}
    best_by_reason: dict[str, dict[int, int]] = {"duplicate": {}, "burst": {}}

    # Ignore photos currently committed to an active duel.
    active_rows = connection.execute(
        "SELECT photo_path FROM duel_entries WHERE user_id = ? AND hidden = 0 AND created_at >= ?",
        (user_id, (now - timedelta(hours=24)).isoformat()),
    ).fetchall()
    active_hashes = []
    for row in active_rows:
        path = safe_user_file(base_dir, uploads_dir, user_id, row["photo_path"])
        result = analyze_image(path) if path and path.is_file() else None
        if result:
            active_hashes.append(result["phash"])
    active_ids = set()
    for photo in photos:
        for active_hash in active_hashes:
            distance = hamming_distance(photo["phash"], active_hash)
            if distance == 0:
                active_ids.add(photo["id"])
                break

    dismissed_rows = connection.execute(
        "SELECT photo_id FROM cleanup_dismissed WHERE user_id = ? AND reason = 'keep'", (user_id,)
    ).fetchall()
    dismissed_ids = {row["photo_id"] for row in dismissed_rows}

    duplicate_pairs = []
    for first in range(len(photos)):
        for second in range(first + 1, len(photos)):
            distance = hamming_distance(photos[first]["phash"], photos[second]["phash"])
            if distance is not None and distance <= dup_distance:
                duplicate_pairs.append((first, second))
    duplicate_groups = union_find_groups(len(photos), duplicate_pairs)
    duplicate_ids: set[int] = set()
    for indexes in duplicate_groups:
        group_photos = [photos[index] for index in indexes]
        best_id = min(group_photos, key=_best_key)["id"]
        for photo in group_photos:
            duplicate_ids.add(photo["id"])
            reasons[photo["id"]].add("duplicate")
            best_by_reason["duplicate"][photo["id"]] = best_id

    burst_candidates = [index for index, photo in enumerate(photos) if photo["id"] not in duplicate_ids]
    burst_pairs = []
    for offset, first in enumerate(burst_candidates):
        for second in burst_candidates[offset + 1:]:
            a, b = photos[first], photos[second]
            distance = hamming_distance(a["phash"], b["phash"])
            if distance is None or distance > 12:
                continue
            time_a = _uploaded_date(a.get("taken_at") or a["uploaded_at"])
            time_b = _uploaded_date(b.get("taken_at") or b["uploaded_at"])
            if time_a and time_b and abs((time_a - time_b).total_seconds()) <= burst_seconds:
                burst_pairs.append((first, second))
    burst_groups = union_find_groups(len(photos), burst_pairs)
    for indexes in burst_groups:
        group_photos = [photos[index] for index in indexes]
        best_id = min(group_photos, key=_best_key)["id"]
        for photo in group_photos:
            reasons[photo["id"]].add("burst")
            best_by_reason["burst"][photo["id"]] = best_id

    large_bytes = large_mb * 1024 * 1024
    old_cutoff = now - timedelta(days=old_days)
    for photo in photos:
        photo_id = photo["id"]
        name = photo["filename"].lower()
        if photo["sharpness"] is not None and photo["sharpness"] < blur:
            reasons[photo_id].add("blurry")
        brightness = photo["brightness"]
        if brightness is not None and (brightness < 35 or brightness > 240):
            reasons[photo_id].add("dark")
        if "screenshot" in name or "screen shot" in name or "screen_shot" in name or (
            name.endswith(".png") and not photo["has_camera_exif"]
        ):
            reasons[photo_id].add("screenshot")
        if (photo["size_bytes"] or 0) > large_bytes:
            reasons[photo_id].add("large")
        uploaded = _uploaded_date(photo["uploaded_at"])
        if not photo["favorite"] and uploaded and uploaded < old_cutoff:
            reasons[photo_id].add("old")

    photo_by_id = {photo["id"]: photo for photo in photos}

    def eligible(photo_id: int) -> bool:
        photo = photo_by_id[photo_id]
        return not photo["favorite"] and photo_id not in dismissed_ids and photo_id not in active_ids

    sections = []
    reviewable_ids: set[int] = set()
    groups_by_reason = {"duplicate": duplicate_groups, "burst": burst_groups}
    for key, title, description, confidence in (
        ("duplicate", "Duplicates", "Very similar copies. Keep the best version.", "high"),
        ("burst", "Burst / similar shots", "Photos that look alike and were taken close together.", "medium"),
    ):
        grouped = []
        reclaimable = 0
        for group_number, indexes in enumerate(groups_by_reason[key], start=1):
            group_photos = [photos[index] for index in indexes]
            best_id = best_by_reason[key][group_photos[0]["id"]]
            visible = [photo for photo in group_photos if photo["id"] == best_id or eligible(photo["id"])]
            removal = [photo for photo in visible if photo["id"] != best_id and eligible(photo["id"])]
            if not removal:
                continue
            items = [_photo_item(photo, reasons[photo["id"]], best_id) for photo in visible]
            reclaimed = sum(photo["size_bytes"] or 0 for photo in removal)
            grouped.append({"id": f"{key}-{group_number}", "items": items, "count": len(removal), "reclaimable_bytes": reclaimed})
            reclaimable += reclaimed
            reviewable_ids.update(photo["id"] for photo in removal)
        if grouped:
            sections.append({"key": key, "title": title, "description": description, "confidence": confidence,
                             "count": sum(group["count"] for group in grouped), "reclaimable_bytes": reclaimable,
                             "groups": grouped, "items": []})

    individual_meta = (
        ("blurry", "Blurry", "Photos with low edge sharpness.", "medium"),
        ("dark", "Too dark / overexposed", "Very dark or very bright photos.", "low"),
        ("screenshot", "Screenshots", "Screenshots and PNGs without camera details.", "high"),
        ("large", "Large files", "Photos above the selected file size.", "low"),
        ("old", "Older, not favorited", "Older photos that are not in your favorites.", "low"),
    )
    assigned_individual: set[int] = set()
    for key, title, description, confidence in individual_meta:
        items = []
        for photo in photos:
            photo_id = photo["id"]
            ordered = [reason for reason in REASON_ORDER if reason in reasons[photo_id]]
            if not ordered or ordered[0] != key or photo_id in assigned_individual or not eligible(photo_id):
                continue
            if key in {"blurry", "dark", "screenshot", "large", "old"} and ("duplicate" in reasons[photo_id] or "burst" in reasons[photo_id]):
                continue
            items.append(_photo_item(photo, reasons[photo_id]))
            assigned_individual.add(photo_id)
            reviewable_ids.add(photo_id)
        if items:
            sections.append({"key": key, "title": title, "description": description, "confidence": confidence,
                             "count": len(items), "reclaimable_bytes": sum(item["size_bytes"] for item in items),
                             "groups": [], "items": items})

    total_bytes = sum(
        photo["size_bytes"] or (path.stat().st_size if (path := safe_photo_path(base_dir, uploads_dir, user_id, photo["path"])) and path.is_file() else 0)
        for photo in photos
    )
    trash_rows = connection.execute(
        "SELECT size_bytes, path FROM photos WHERE user_id = ? AND deleted_at IS NOT NULL", (user_id,)
    ).fetchall()
    trash_bytes = sum(
        row["size_bytes"] or (path.stat().st_size if (path := safe_photo_path(base_dir, uploads_dir, user_id, row["path"])) and path.is_file() else 0)
        for row in trash_rows
    )
    pending = connection.execute(
        "SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NULL AND analysis_version < ?",
        (user_id, ANALYSIS_VERSION),
    ).fetchone()[0]
    freed = connection.execute(
        "SELECT COALESCE(SUM(bytes), 0) FROM cleanup_history WHERE user_id = ? AND action IN ('empty_trash', 'auto_purge')",
        (user_id,),
    ).fetchone()[0]
    return {
        "summary": {
            "total_photos": len(photos), "total_bytes": total_bytes,
            "reviewable_count": len(reviewable_ids),
            "reclaimable_bytes": sum(section["reclaimable_bytes"] for section in sections),
            "pending_analysis": pending, "trash_count": len(trash_rows), "trash_bytes": trash_bytes,
            "freed_total_bytes": freed,
        },
        "sections": sections,
    }


def purge_expired_trash(connection, base_dir: str | Path, uploads_dir: str | Path,
                        trash_days: int, user_id: str | None = None) -> tuple[int, int]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=trash_days)
    user_clause = " AND user_id = ?" if user_id else ""
    params = (cutoff.isoformat(), user_id) if user_id else (cutoff.isoformat(),)
    rows = connection.execute(
        "SELECT id, user_id, path, size_bytes FROM photos WHERE deleted_at IS NOT NULL AND deleted_at <= ?" + user_clause,
        params,
    ).fetchall()
    freed = 0
    by_user: dict[str, tuple[int, int]] = {}
    for row in rows:
        path = safe_photo_path(base_dir, uploads_dir, row["user_id"], row["path"])
        size = row["size_bytes"] or (path.stat().st_size if path and path.is_file() else 0)
        if path and path.is_file():
            path.unlink(missing_ok=True)
        connection.execute("DELETE FROM cleanup_dismissed WHERE user_id = ? AND photo_id = ?", (row["user_id"], row["id"]))
        connection.execute("DELETE FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL", (row["id"], row["user_id"]))
        old_count, old_bytes = by_user.get(row["user_id"], (0, 0))
        by_user[row["user_id"]] = (old_count + 1, old_bytes + size)
        freed += size
    for owner, (count, size) in by_user.items():
        connection.execute(
            "INSERT INTO cleanup_history (user_id, action, photo_count, bytes, created_at) VALUES (?, 'auto_purge', ?, ?, ?)",
            (owner, count, size, datetime.now(timezone.utc).isoformat()),
        )
    return len(rows), freed


def record_history(connection, user_id: str, action: str, count: int, size: int) -> None:
    connection.execute(
        "INSERT INTO cleanup_history (user_id, action, photo_count, bytes, created_at) VALUES (?, ?, ?, ?, ?)",
        (user_id, action, count, size, datetime.now(timezone.utc).isoformat()),
    )


def dismiss_photos(connection, user_id: str, photo_ids: list[int]) -> int:
    ids = list(dict.fromkeys(photo_ids))
    if not ids:
        return 0
    marks = ",".join("?" for _ in ids)
    rows = connection.execute(
        f"SELECT id FROM photos WHERE user_id = ? AND deleted_at IS NULL AND id IN ({marks})",
        [user_id, *ids],
    ).fetchall()
    now = datetime.now(timezone.utc).isoformat()
    for row in rows:
        connection.execute(
            "INSERT INTO cleanup_dismissed (user_id, photo_id, reason, created_at) VALUES (?, ?, 'keep', ?) "
            "ON CONFLICT(user_id, photo_id) DO UPDATE SET reason = 'keep', created_at = excluded.created_at",
            (user_id, row["id"], now),
        )
    return len(rows)


def trash_photos(connection, user_id: str, photo_ids: list[int],
                 base_dir: str | Path, uploads_dir: str | Path) -> tuple[int, int]:
    ids = list(dict.fromkeys(photo_ids))
    if not ids:
        return 0, 0
    marks = ",".join("?" for _ in ids)
    rows = connection.execute(
        f"SELECT id, path, size_bytes FROM photos WHERE user_id = ? AND deleted_at IS NULL AND id IN ({marks})",
        [user_id, *ids],
    ).fetchall()
    if not rows:
        return 0, 0
    now = datetime.now(timezone.utc).isoformat()
    owned_ids = [row["id"] for row in rows]
    owned_marks = ",".join("?" for _ in owned_ids)
    connection.execute(
        f"UPDATE photos SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL AND id IN ({owned_marks})",
        [now, user_id, *owned_ids],
    )
    for photo_id in owned_ids:
        connection.execute("DELETE FROM cleanup_dismissed WHERE user_id = ? AND photo_id = ?", (user_id, photo_id))
    total_size = 0
    for row in rows:
        path = safe_photo_path(base_dir, uploads_dir, user_id, row["path"])
        total_size += row["size_bytes"] or (path.stat().st_size if path and path.is_file() else 0)
    return len(rows), total_size


def restore_photos(connection, user_id: str, photo_ids: list[int]) -> int:
    ids = list(dict.fromkeys(photo_ids))
    if not ids:
        return 0
    marks = ",".join("?" for _ in ids)
    cursor = connection.execute(
        f"UPDATE photos SET deleted_at = NULL WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN ({marks})",
        [user_id, *ids],
    )
    return cursor.rowcount


def empty_trash(connection, user_id: str, base_dir: str | Path, uploads_dir: str | Path,
                photo_ids: list[int] | None = None) -> tuple[int, int]:
    if photo_ids is None:
        rows = connection.execute(
            "SELECT id FROM photos WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY id", (user_id,)
        ).fetchall()
        ids = [row["id"] for row in rows]
    else:
        ids = list(dict.fromkeys(photo_ids))
    freed = 0
    count = 0
    for photo_id in ids:
        size = delete_owned_photo(connection, base_dir, uploads_dir, user_id, photo_id)
        if size is not None:
            count += 1
            freed += size
    return count, freed


def toggle_favorite(connection, user_id: str, photo_id: int) -> bool | None:
    row = connection.execute(
        "SELECT favorite FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
        (photo_id, user_id),
    ).fetchone()
    if not row:
        return None
    favorite = 0 if row["favorite"] else 1
    connection.execute("UPDATE photos SET favorite = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
                       (favorite, photo_id, user_id))
    return bool(favorite)


def history_for_user(connection, user_id: str, limit: int = 10) -> list[dict[str, Any]]:
    rows = connection.execute(
        "SELECT action, photo_count, bytes, created_at FROM cleanup_history "
        "WHERE user_id = ? ORDER BY id DESC LIMIT ?", (user_id, limit)
    ).fetchall()
    return [dict(row) for row in rows]


def trash_items(connection, user_id: str, now: datetime, trash_days: int,
                base_dir: str | Path, uploads_dir: str | Path) -> list[dict[str, Any]]:
    rows = connection.execute(
        "SELECT id, filename, path, uploaded_at, deleted_at, size_bytes, width, height, favorite "
        "FROM photos WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC", (user_id,)
    ).fetchall()
    items = []
    for row in rows:
        deleted = _uploaded_date(row["deleted_at"])
        expires = deleted + timedelta(days=trash_days) if deleted else now
        path = safe_photo_path(base_dir, uploads_dir, user_id, row["path"])
        size = row["size_bytes"] or (path.stat().st_size if path and path.is_file() else 0)
        items.append({"id": row["id"], "filename": row["filename"], "image": row["path"],
                      "uploaded_at": row["uploaded_at"], "deleted_at": row["deleted_at"],
                      "size_bytes": size, "width": row["width"], "height": row["height"],
                      "favorite": bool(row["favorite"]), "days_left": max(0, math.ceil((expires - now).total_seconds() / 86400))})
    return items


def delete_owned_photo(connection, base_dir: str | Path, uploads_dir: str | Path, user_id: str, photo_id: int) -> int | None:
    row = connection.execute(
        "SELECT path, size_bytes FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL",
        (photo_id, user_id),
    ).fetchone()
    if not row:
        return None
    path = safe_photo_path(base_dir, uploads_dir, user_id, row["path"])
    size = row["size_bytes"] or (path.stat().st_size if path and path.is_file() else 0)
    if path and path.is_file():
        path.unlink(missing_ok=True)
    connection.execute("DELETE FROM cleanup_dismissed WHERE user_id = ? AND photo_id = ?", (user_id, photo_id))
    connection.execute("DELETE FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL", (photo_id, user_id))
    return size
