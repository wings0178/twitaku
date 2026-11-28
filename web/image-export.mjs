import {compactImage} from './media.js';
import {safeURL} from './model.mjs';

const IMAGE_LIMIT = 24 * 1024 * 1024;
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const link = (url, label) => {
  const href = safeURL(url);
  return href ? `<a href="${escape(href)}" rel="noreferrer">${escape(label)}</a>` : escape(label);
};

function pictures(record, context) {
  const seen = new Map((record.media || []).map(image => [image.url, image.alt || '投稿画像']));
  if (context.video?.poster_url) seen.set(context.video.poster_url, '動画の静止画');
  if (context.card?.image_url) seen.set(context.card.image_url, 'リンク先の画像');
  return [...seen];
}

const OPEN = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>ツイ拓</title><style>
body{font:16px/1.7 system-ui,sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem;overflow-wrap:anywhere}
article{border-top:1px solid #ccc;padding:1rem 0}h1,h2,h3{line-height:1.3}a{color:#a72b61}pre{font:inherit;white-space:pre-wrap}
section{padding-left:1rem;border-left:2px solid #ddd}figure{margin:1rem 0}img{display:block;max-width:min(100%,520px);height:auto}
fieldset label{display:inline-block;margin-right:.8rem}.meta,.missing{color:#555;font-size:.9rem}
@media print{@page{size:A4;margin:13mm}fieldset{display:none}body{margin:0;max-width:none}
h2,h3{break-after:avoid}figure{break-inside:avoid}img{max-height:142mm;object-fit:contain;object-position:left}
body:has(#large:checked) img{max-width:100%;max-height:235mm}body:has(#columns:checked) main{columns:2;column-gap:8mm}}
</style></head><body><h1>ツイ拓</h1>
<fieldset><legend>印刷レイアウト</legend>
<label><input type="radio" name="layout" checked>標準</label>
<label><input type="radio" name="layout" id="large">画像を大きく</label>
<label><input type="radio" name="layout" id="columns">2段組</label></fieldset><main>`;

export async function imageHTML(posts, categories, signal, progress) {
  const labels = new Map(categories.map(({id, name}) => [id, name]));
  const output = [OPEN];
  const deadline = Date.now() + 180_000;
  let bytes = 0, embedded = 0;
  const failures = {gone:0,network:0,size:0,time:0};
  const explanations = {
    gone:'配信元に画像がありません', network:'通信または画像の読み込みに失敗',
    size:'画像の容量上限', time:'書き出しの時間上限',
  };

  async function appendPictures(record, context) {
    const items = pictures(record, context);
    for (let start = 0; start < items.length; start += 4) {
      if (signal.aborted) throw new DOMException('中止しました。', 'AbortError');
      const batch = items.slice(start, start + 4);
      const limit = bytes >= IMAGE_LIMIT ? 'size' : Date.now() >= deadline ? 'time' : null;
      const result = limit ? [] : await Promise.all(batch.map(([url]) => compactImage(url, signal)));
      batch.forEach(([url, alt], index) => {
        const item = result[index];
        if (item?.data && bytes + item.data.length <= IMAGE_LIMIT) {
          bytes += item.data.length;
          embedded++;
          output.push(`<figure>${link(url, '配信元を開く')}<img src="${item.data}" alt="${escape(alt)}" loading="lazy"></figure>`);
        } else {
          const reason = limit || item.reason || 'size';
          failures[reason]++;
          output.push(`<p class="missing">${explanations[reason]} · ${link(url, '配信元を開く')}</p>`);
        }
      });
    }
  }

  for (const [index, post] of posts.entries()) {
    if (signal.aborted) throw new DOMException('中止しました。', 'AbortError');
    const context = post.context || {};
    const tags = post.category_ids.map(id => labels.get(id) || id).join(' / ');
    output.push(`<article><h2>${link(post.url, post.author || '元投稿')}</h2>
      <p class="meta">${escape(post.saved_at)} · ${escape(tags)}</p><pre>${escape(post.text || '本文未取得')}</pre>`);
    await appendPictures(post, context);
    if (context.quote) {
      const quote = context.quote;
      output.push(`<section><h3>${link(quote.url, quote.author || '引用元')}</h3><pre>${escape(quote.text || '本文未取得')}</pre>`);
      await appendPictures(quote, quote.context || quote);
      output.push('</section>');
    } else if (post.quote_url) output.push(`<p>${link(post.quote_url, '引用元')}</p>`);
    for (const url of new Set([...(post.links || []), context.card?.url].filter(Boolean))) {
      output.push(`<p>${link(url, url)}</p>`);
    }
    if (post.note) output.push(`<h3>メモ</h3><pre>${escape(post.note)}</pre>`);
    output.push('</article>');
    if (index % 10 === 0 || index + 1 === posts.length) progress(index + 1, posts.length);
  }
  const counts = [`画像 ${embedded} 枚`, ...Object.entries(failures)
    .filter(([,number]) => number).map(([reason,number]) => `${explanations[reason]} ${number} 枚`)];
  output.push(`</main><p class="meta">${counts.join(' · ')}</p></body></html>`);
  return {blob: new Blob(output, {type:'text/html;charset=utf-8'}), counts};
}
