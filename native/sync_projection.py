"""Read the existing archive for the optional mobile mirror."""
import base64
import gzip
import hashlib
import json
import os

from core import LibraryError, identifier

CHUNK_SIZE = 600_000


def generation(lib):
    row = lib.conn.execute("SELECT value FROM metadata WHERE key='change_token'").fetchone()
    return row[0] if row else ""


POST_INDEX = """
    SELECT p.*, (
      SELECT group_concat(category_id, char(0) ORDER BY category_id)
      FROM post_categories WHERE post_id=p.id
    ), (
      SELECT group_concat(s.id || char(0) || s.captured_at || char(0) || s.hash, char(0) ORDER BY s.rowid)
      FROM snapshots s WHERE s.post_id=p.id
    )
    FROM posts p
"""


def stamp(row):
    raw = json.dumps(tuple(row), ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def source_id(lib):
    return hashlib.sha256(os.path.normcase(str(lib.root)).encode()).hexdigest()


def read_index(lib, params):
    after = identifier(params["after"]) if "after" in params else None
    token = generation(lib)
    source = source_id(lib)
    if params.get("known") == [source, token]:
        return {"source": source, "generation": token, "editor": 2, "unchanged": True}
    if after is not None and token != params.get("generation"):
        return {"changed": True}
    where = " WHERE p.id > ?" if after is not None else ""
    rows = lib.conn.execute(
        POST_INDEX + where + " ORDER BY p.id LIMIT 1001",
        (after,) if after is not None else (),
    ).fetchall()
    return {
        "source": source,
        "generation": token,
        "editor": 2,
        "rows": [[row["id"], stamp(row)] for row in rows[:1000]],
        "more": len(rows) > 1000,
        "categories": [] if after is not None else lib.categories(),
    }


def read_record(lib, params):
    if generation(lib) != params.get("generation"):
        return {"changed": True}
    post_id = identifier(params.get("id"))
    row = lib.conn.execute(POST_INDEX + " WHERE p.id=?", (post_id,)).fetchone()
    if not row or stamp(row) != params.get("stamp"):
        return {"changed": True}
    post = lib.get(post_id)
    # Keep the v4 export shape, including all original capture versions.
    raw = json.dumps(post, ensure_ascii=False, separators=(",", ":")).encode()
    payload = base64.b64encode(gzip.compress(raw, compresslevel=6, mtime=0)).decode("ascii")
    count = (len(payload) + CHUNK_SIZE - 1) // CHUNK_SIZE
    part = params.get("part", 0)
    if type(part) is not int or not 0 <= part < count:
        raise LibraryError("同期データの分割番号が正しくありません。")
    return {"count": count, "version": hashlib.sha256(payload.encode()).hexdigest()[:32],
            "payload": payload[part * CHUNK_SIZE:(part + 1) * CHUNK_SIZE]}


def project(lib, action, params):
    lib.conn.execute("BEGIN")
    try:
        return (read_index if action == "sync_index" else read_record)(lib, params)
    finally:
        lib.conn.rollback()
