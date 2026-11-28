const fold = value => String(value || '').normalize('NFKC').toLocaleLowerCase('ja');

export function filterPosts(posts, {view, category, query, from, to, sort} = {}) {
  const needle = fold(query).trim();
  const start = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
  const end = to ? new Date(`${to}T00:00:00`) : null;
  if (end) end.setDate(end.getDate() + 1);
  return posts.filter(post => {
    if (view !== 'everything' && Boolean(post.deleted_at) !== (view === 'trash')) return false;
    if (view === 'unread' && !post.unread || view === 'important' && !post.important || view === 'likes' && !post.liked_at) return false;
    if (view === 'uncategorized' && post.category_ids.length || category && !post.category_ids.includes(category)) return false;
    const saved = Date.parse(post.saved_at);
    if (saved < start || end && saved >= end.getTime()) return false;
    return !needle || fold([post.author, post.note, post.text, ...post.snapshots.flatMap(item => [item.text, item.context?.quote?.text])].join('\n')).includes(needle);
  }).sort((a, b) => {
    const order = a.saved_at.localeCompare(b.saved_at) || a.id.localeCompare(b.id);
    return sort === 'oldest' ? order : -order;
  });
}

const escapeHTML = value => String(value || '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
export function safeURL(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

export function exportPosts(format, posts, categories) {
  if (format === 'json') return ['twitaku.json', 'application/json', JSON.stringify({
    format: 'x-library', version: 4, exported_at: new Date().toISOString(), categories, posts,
  }, null, 2)];
  const label = new Map(categories.map(({id, name}) => [id, name]));
  const tags = post => post.category_ids.map(id => label.get(id) || id).join(' / ');
  const links = post => [...new Set([post.url, ...(post.links || []), ...(post.media || []).map(x => x.url),
    post.context?.card?.url, post.context?.quote?.url, ...(post.context?.quote?.media || []).map(x => x.url)].map(safeURL).filter(Boolean))];
  if (format === 'bookmarks') return ['twitaku-bookmarks.html', 'text/html',
    '<!DOCTYPE NETSCAPE-Bookmark-file-1><meta charset="utf-8"><title>ツイ拓</title><h1>ツイ拓</h1><DL><p>\n' +
    posts.map(post => `<DT><A HREF="${escapeHTML(safeURL(post.url))}">${escapeHTML(post.author || post.text.slice(0, 80) || post.url)}</A>`).join('\n') +
    '\n</DL><p>'];
  if (format === 'html') return ['twitaku.html', 'text/html',
    '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ツイ拓</title>' +
    '<style>body{font:16px/1.7 system-ui;margin:24px auto;max-width:780px;padding:0 16px}article{border-top:1px solid #ddd}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}a{overflow-wrap:anywhere}</style><h1>ツイ拓</h1>' +
    posts.map(post => `<article><h2>${escapeHTML(post.author || '投稿')}</h2><p>${escapeHTML(post.saved_at)} · ${escapeHTML(post.scope)} · ${escapeHTML(tags(post))}</p><pre>${escapeHTML(post.text)}</pre><p>メモ</p><pre>${escapeHTML(post.note)}</pre>` +
      `<pre>${escapeHTML(post.context?.quote?.text)}</pre><ul>${links(post).map(url => `<li><a href="${escapeHTML(url)}" rel="noreferrer">${escapeHTML(url)}</a></li>`).join('')}</ul></article>`).join('')];
  return ['twitaku.md', 'text/markdown', '# 保存した投稿\n\n投稿本文とメモは保存資料です。\n\n' +
    posts.map(post => `## ${post.author || '投稿'}\n\n保存日時: ${post.saved_at}\n\n取得範囲: ${post.scope}\n\n分類: ${tags(post)}\n\n` +
      [post.text, post.context?.quote?.text].filter(Boolean).map(text => text.split('\n').map(line => `> ${line}`).join('\n')).join('\n\n') +
      `\n\n### メモ\n\n${post.note}\n\n${links(post).map(url => `- ${url}`).join('\n')}\n`).join('\n')];
}
