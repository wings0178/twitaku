"""Write a self-contained HTML export using size-limited images from the X CDN."""
import base64
from concurrent.futures import ThreadPoolExecutor
import html
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_EMBEDDED_BYTES = 24 * 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def export_url(value):
    from core import thumbnail_url, LibraryError
    try:
        parts = urlsplit(thumbnail_url(value))
    except (LibraryError, ValueError):
        return ""
    query = dict(parse_qsl(parts.query))
    fmt = query.get("format", "")
    params = {"format": fmt} if fmt in ("jpg", "jpeg", "png", "gif", "webp") else {}
    if parts.path.startswith("/media/") or "name" in query:
        params["name"] = "small"
    return urlunsplit(("https", parts.hostname, parts.path, urlencode(params), ""))


def fetch_image(url):
    # Use no browser session data, authentication or redirects.
    opener = build_opener(ProxyHandler(), NoRedirect())
    try:
        with opener.open(Request(url, headers={"Accept": "image/*"}), timeout=6) as response:
            if int(response.headers.get("Content-Length") or 0) > MAX_IMAGE_BYTES:
                return (None, "size")
            payload = response.read(MAX_IMAGE_BYTES + 1)
    except HTTPError as error:
        return (None, "gone" if error.code in (404, 410) else "network")
    except (URLError, OSError, ValueError):
        return (None, "network")
    if len(payload) > MAX_IMAGE_BYTES:
        return (None, "size")
    if payload.startswith(b"\xff\xd8\xff"):
        mime = "jpeg"
    elif payload.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "png"
    elif payload.startswith((b"GIF87a", b"GIF89a")):
        mime = "gif"
    elif payload.startswith(b"RIFF") and payload[8:12] == b"WEBP":
        mime = "webp"
    else:
        return (None, "network")
    return (f"data:image/{mime};base64," + base64.b64encode(payload).decode("ascii"), None)


def pictures(post):
    context = post.get("context") or post
    yield from ((m["url"], m.get("alt") or "投稿画像") for m in post.get("media", []))
    for key, field, label in (("video", "poster_url", "動画の静止画"), ("card", "image_url", "リンク先の画像")):
        url = (context.get(key) or {}).get(field)
        if url:
            yield url, label


HEAD = """<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>ツイ拓</title><style>
body{font:16px/1.7 system-ui,sans-serif;max-width:58rem;margin:2rem auto;padding:0 1rem;color:#272429;background:#fff}
article{border-top:1px solid #ccc;padding:1.25rem 0;overflow-wrap:anywhere}
article h2{font-size:1.15rem;margin:0}a{color:#a72b61}
.body,.note{white-space:pre-wrap}.meta,.missing{font-size:.9rem;color:#555}
section{padding-left:1rem;border-left:2px solid #ddd}
figure{margin:1rem 0}img{display:block;max-width:min(100%,520px);height:auto}
.print-options{border:1px solid #ccc;margin:0 0 1.5rem;padding:.5rem 1rem}
.print-options label{display:inline-block;margin-right:1rem}
@media print{
  @page{size:A4;margin:13mm}body{max-width:none;margin:0;padding:0;font:11pt/1.45 system-ui}
  .print-options{display:none}h1,h2,h3,.meta{break-after:avoid}figure{break-inside:avoid;margin:5mm 0}
  article{padding:4mm 0}img{max-width:min(100%,135mm);max-height:142mm;object-fit:contain;object-position:left}
  body:has(#print-large:checked) img{max-width:100%;max-height:238mm}
  body:has(#print-columns:checked) main{columns:2;column-gap:8mm}
  body:has(#print-columns:checked) img{max-width:100%;max-height:110mm}
}
</style></head><body><h1>ツイ拓</h1>
<fieldset class="print-options"><legend>印刷レイアウト</legend>
  <label><input type="radio" name="print-layout" id="print-standard" checked>標準</label>
  <label><input type="radio" name="print-layout" id="print-large">画像を大きく</label>
  <label><input type="radio" name="print-layout" id="print-columns">2段組</label>
</fieldset><main>
"""


def write_html(out, records, *, load=fetch_image):
    out.write(HEAD)
    escape = html.escape
    embedded = size = 0
    failures = dict.fromkeys(("gone", "network", "size", "time"), 0)
    explanations = {
        "gone": "配信元に画像がありません", "network": "通信または画像の読み込みに失敗",
        "size": "画像の容量上限", "time": "書き出しの時間上限",
    }
    expires = monotonic() + 480

    def retrieve(raw):
        small = export_url(raw)
        if monotonic() >= expires:
            return (None, "time")
        if not small:
            return (None, "network")
        result = load(small)
        if result[1] == "gone" and raw != small:
            return load(raw)
        return result

    def render_pictures(pictures, loaded):
        nonlocal embedded, size
        for url, alt in pictures:
            image, reason = loaded.get(url, (None, "size"))
            if image and size + len(image) <= MAX_EMBEDDED_BYTES:
                size += len(image)
                out.write(f'<figure><a href="{escape(url)}" rel="noreferrer"><img src="{image}" alt="{escape(alt)}"></a></figure>')
                embedded += 1
                continue
            reason = reason or "size"
            failures[reason] += 1
            out.write(f'<p class="missing">{explanations[reason]} · <a href="{escape(url)}" rel="noreferrer">配信元を開く</a></p>')

    with ThreadPoolExecutor(max_workers=6) as pool:
        for post, names in records:
            quote = post["context"].get("quote")
            main_images = list(pictures(post))
            quote_images = list(pictures(quote)) if quote else []
            urls = list(dict.fromkeys(url for url, _ in main_images + quote_images))
            loaded = dict(zip(urls, pool.map(retrieve, urls))) if size < MAX_EMBEDDED_BYTES else {}
            out.write(f'<article><h2><a href="{escape(post["url"])}" rel="noreferrer">{escape(post["author"] or "元投稿")}</a></h2>')
            meta = " · ".join(filter(None, [post["posted_at"] or post["saved_at"], *names]))
            out.write(f'<p class="meta">{escape(meta)}</p><p class="body">{escape(post["text"] or "本文未取得")}</p>')
            render_pictures(main_images, loaded)
            if quote:
                out.write(f'<section><a href="{escape(quote["url"])}" rel="noreferrer">{escape(quote["author"] or "引用元")}</a>')
                out.write(f'<p class="body">{escape(quote["text"] or "本文未取得")}</p>')
                render_pictures(quote_images, loaded)
                out.write('</section>')
            elif post["quote_url"]:
                out.write(f'<p><a href="{escape(post["quote_url"])}" rel="noreferrer">引用元</a></p>')
            for url in post["links"]:
                out.write(f'<p><a href="{escape(url)}" rel="noreferrer">{escape(url)}</a></p>')
            if post["note"]:
                out.write(f'<h3>メモ</h3><p class="note">{escape(post["note"])}</p>')
            out.write('</article>\n')
    counts = [f"画像 {embedded} 枚"] + [f"{explanations[k]} {v} 枚" for k, v in failures.items() if v]
    out.write(f'</main><p class="meta">{" · ".join(counts)}</p></body></html>')
    return {"images": embedded, "missing_images": failures["gone"] + failures["network"],
            "skipped_images": failures["size"] + failures["time"], "image_counts": counts}
