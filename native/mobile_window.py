"""Build a bounded, read-only projection of the PC archive."""
import base64
import gzip
import hashlib
import json

from core import LibraryError, identifier
from sync_projection import generation, source_id

SLOTS = 32
SLOT_BYTES = 131_072
PIN_LIMIT = 200
RECENT_LIMIT = 1_800
MAX_CATEGORIES = 48_000
PREFIX = "mobile-pin:"
_cached = None


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def digest(value):
    return hashlib.sha256(value).hexdigest()


def encode(post):
    return base64.b64encode(gzip.compress(json_bytes(post), compresslevel=6, mtime=0)).decode("ascii")


def pinned(lib, pid):
    return lib.conn.execute("SELECT 1 FROM metadata WHERE key=?", (PREFIX + pid,)).fetchone() is not None


def set_pin(lib, params):
    pid = identifier(params.get("id"))
    enabled = params.get("enabled")
    if type(enabled) is not bool:
        raise LibraryError("スマホ同期の指定が正しくありません。")
    with lib.transaction():
        row = lib.conn.execute("SELECT deleted_at FROM posts WHERE id=?", (pid,)).fetchone()
        if not row or row[0]:
            raise LibraryError("保存一覧にある投稿を選んでください。")
        if enabled and not pinned(lib, pid):
            count = lib.conn.execute("""
                SELECT count(*) FROM metadata m JOIN posts p ON p.id=substr(m.key, 12)
                WHERE m.key GLOB 'mobile-pin:*' AND p.deleted_at IS NULL
            """).fetchone()[0]
            if count >= PIN_LIMIT:
                raise LibraryError("スマホ優先は200件までです。別の投稿の指定を外してください。")
            lib.conn.execute("INSERT INTO metadata VALUES(?, '')", (PREFIX + pid,))
        elif not enabled:
            lib.conn.execute("DELETE FROM metadata WHERE key=?", (PREFIX + pid,))
    return enabled


def build(lib):
    slots = [[] for _ in range(SLOTS)]
    sizes = [2] * SLOTS
    chosen_ids, used_categories = set(), set()

    def add(pid):
        post = lib.get(pid)
        # get() already consolidates the preferred body, media URLs and context.
        post["snapshots"] = []
        for key in ("important", "unread", "revision", "updated_at"):
            post.pop(key, None)
        payload = encode(post)
        slot = int(hashlib.sha256(pid.encode()).hexdigest()[:4], 16) % SLOTS
        size = len(payload) + 2 + bool(slots[slot])
        if sizes[slot] + size > SLOT_BYTES:
            return False
        slots[slot].append(payload)
        sizes[slot] += size
        chosen_ids.add(pid)
        used_categories.update(post["category_ids"])
        return True

    pins = lib.conn.execute("""
        SELECT p.id FROM posts p JOIN metadata m ON m.key='mobile-pin:' || p.id
        WHERE p.deleted_at IS NULL ORDER BY p.saved_at DESC, p.id DESC LIMIT ?
    """, (PIN_LIMIT,)).fetchall()
    for (pid,) in pins:
        add(pid)
    pin_count = len(chosen_ids)
    for (pid,) in lib.conn.execute("""
        SELECT id FROM posts WHERE deleted_at IS NULL ORDER BY saved_at DESC, id DESC LIMIT 3600
    """):
        if len(chosen_ids) - pin_count >= RECENT_LIMIT:
            break
        if pid not in chosen_ids:
            add(pid)

    categories = []
    category_bytes = 2
    for category in lib.categories():
        if category["id"] not in used_categories:
            continue
        item = {"id": category["id"], "name": category["name"]}
        size = len(json_bytes(item)) + bool(categories)
        if category_bytes + size > MAX_CATEGORIES:
            break
        categories.append(item)
        category_bytes += size

    # Keep the order inside each slot stable when a post moves into the priority tier.
    packed = [json_bytes(sorted(items)) for items in slots]
    total = lib.conn.execute("SELECT count(*) FROM posts WHERE deleted_at IS NULL").fetchone()[0]
    return {
        "hashes": [digest(value) if value != b"[]" else "" for value in packed],
        "categories": categories,
        "count": len(chosen_ids),
        "total": total,
        "pins": pin_count,
        "bytes": sum(len(value) for value in packed if value != b"[]") + category_bytes,
    }, packed


def window(lib, action, params):
    global _cached
    lib.conn.execute("BEGIN")
    try:
        source, token = source_id(lib), generation(lib)
        if action == "sync_window_cleanup":
            after = params.get("after", "")
            if after:
                after = identifier(after)
            rows = lib.conn.execute("""
                SELECT p.id FROM posts p WHERE p.id > ?
                AND EXISTS (SELECT 1 FROM snapshots s WHERE s.post_id=p.id)
                ORDER BY p.id LIMIT 11
            """, (after,)).fetchall()
            return {"source": source, "ids": [r[0] for r in rows[:10]], "more": len(rows) > 10}
        known = params.get("known")
        if action == "sync_window" and known == [source, token]:
            return {"source": source, "generation": token, "unchanged": True}
        if action == "sync_window_part" and known != [source, token]:
            return {"changed": True}
        if not _cached or _cached[0] != (source, token):
            _cached = ((source, token), *build(lib))
        _, index, packed = _cached
        if action == "sync_window_part":
            slot = params.get("slot")
            if type(slot) is not int or not 0 <= slot < SLOTS:
                raise LibraryError("同期データの番号が正しくありません。")
            return {"payload": packed[slot].decode("ascii")}
        return {**index, "source": source, "generation": token}
    finally:
        lib.conn.rollback()
