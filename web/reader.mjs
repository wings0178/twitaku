import './header.mjs';
import {icon, iconOnly} from './icons.js';
import {archiveActions, exportNotice} from './archive-actions.mjs';
import {createAttachments, createAvatar, closeViewer,videoSaveButton, releaseMedia, richText} from './media.js';
import {archive, configuration, renew, signIn} from './sync/firebase.mjs';
import {defaults} from './sync/config.mjs';
import {clearCache, getState, readCache, savePage, setState} from './sync/storage.mjs';
import {exportPosts, filterPosts, safeURL} from './model.mjs';
import {folderManager} from './folders.mjs';

const SESSION = 'reader-session';
const PAGE = 50;
const VIEWS = [
  ['all', 'すべて'],
  ['uncategorized', '未分類'], ['trash', 'ごみ箱'],
];
const CATEGORIES = {visible: '表示本文のみ', full: '全文確認済み', url_only: '本文未取得'};
const $ = id => document.getElementById(id);
const node = (tag, text = '', className = '') => Object.assign(document.createElement(tag), {textContent: text, className});
const date = value => value ? new Date(value).toLocaleString('ja-JP') : '未同期';
const prefs = await getState('reader-preferences').catch(() => null) || {images: true, theme: 'light'};
document.documentElement.dataset.theme = prefs.theme;
$('show-images').checked = prefs.images;
$('theme').value = prefs.theme;

let account, pulling, generation = 0, cursor = null, meta = {}, records = new Map();
let noteBase = '', savingPost = false;
let filter = {view: 'all', category: '', query: '', from: '', to: '', sort: 'newest'};
let offset = 0, filtered = [], detailId, detailTrigger, toastTimer, filterTimer;
const scopeOf = value => `reader:${value.config.projectId}/${value.session.uid}`;
const folders = folderManager({
  getCategories: () => meta.categories || [], getPost: id => records.get(id),
  getDetail: () => detailId, render, currentAccount: () => account, toast,
});
const status = text => { $('sync-info').textContent = text; };
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
function jumpToList() {
  $('title').focus({preventScroll: true});
  window.scrollTo(0, 0);
}

function original(url, label) {
  const link = node('a', label);
  const href = safeURL(url);
  if (href) link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
const mediaOptions = {toast};
function card(post, labels) {
  const article = node('article', '', 'post');
  article.dataset.id = post.id;
  article.classList.toggle('selected', detailId === post.id);
  const row = node('div', '', 'post-open');
  const handle = post.author?.match(/@[\w]+/)?.[0] || '';
  const name = (post.author || '投稿').split('@')[0].trim().replace(/\s*·.*$/, '') || handle;
  const content = node('div', '', 'post-content');
  const top = node('div', '', 'post-top');
  top.append(node('span', name, 'post-author'), node('span', handle, 'post-handle'),
    node('span', '·', 'post-separator'), node('time', (post.posted_at ? '' : '保存 ') + (post.posted_at || post.saved_at).slice(0, 10), 'post-date'));
  const trigger = node('button', '', 'post-detail-trigger');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', `${post.author || '投稿'}の詳細を開く`);
  trigger.append(top);
  const body = node('div', '', 'post-preview');
  richText(body, post.text?.slice(0, 400) || post.url, post);
  const tags = node('div', '', 'post-bottom');
  for (const id of post.category_ids) {
    if (labels.has(id)) tags.append(node('span', labels.get(id), 'tag'));
  }
  if (post.note) tags.append(node('span', 'メモあり', 'tag'));
  content.append(trigger, body, tags);
  row.append(actionsUI.checkbox(post));
  row.append(createAvatar(post.avatar_url, name, prefs.images), content);
  const actions = node('div', '', 'post-actions');
  const heart = node('span', '', 'post-mark likes');
  heart.setAttribute('aria-hidden', 'true');
  heart.append(icon('likes'));
  actions.append(heart);
  if (folders.available() && !post.deleted_at) {
    const classify = node('button');
    classify.type = 'button';
    classify.dataset.action = 'classify';
    const unclassified = post.category_ids.length === 0;
    iconOnly(classify, 'category', unclassified ? '未分類・分類を追加' : '分類を追加・外す');
    if (unclassified) classify.classList.add('unassigned');
    actions.append(classify);
  }
  if (folders.canEdit()) {
    const trash = node('button');
    trash.type = 'button';
    trash.dataset.action = 'trash';
    iconOnly(trash, post.deleted_at ? 'refresh' : 'trash', post.deleted_at ? 'ごみ箱から戻す' : 'ごみ箱へ移動');
    actions.append(trash);
  }
  if (!post.category_ids.length && !folders.available()) {
    const tag = icon('category');
    const state = node('span', '', 'unassigned');
    state.title = '未分類';
    state.setAttribute('aria-label', '未分類');
    state.append(tag);
    actions.append(state);
  }
  actions.append(actionsUI.shareButton(post));
  const link = original(post.original_url || post.url, '');
  link.title = '元投稿を開く';
  link.setAttribute('aria-label', link.title);
  link.append(icon('external'));
  actions.append(link);
  article.append(row, createAttachments({...post, preview: post.text?.slice(0, 400)}, {...mediaOptions, images: prefs.images}), actions);
  return article;
}

function navigation(posts, categories) {
  function entry(id, label, type, count) {
    const button = node('button');
    button.type = 'button';
    button.dataset[type] = id;
    button.title = label;
    const active = type === 'view' ? !filter.category && filter.view === id : filter.category === id;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    button.setAttribute('aria-label', count === undefined ? label : `${label} ${count}件`);
    button.append(icon(type === 'category' ? 'category' : id), node('span', label, 'nav-label'));
    if (count !== undefined) button.append(node('span', String(count), 'count'));
    return button;
  }
  for (const [target, groups] of [['views', VIEWS.slice(0, -1)], ['trash', VIEWS.slice(-1)]]) {
    $(target).replaceChildren(...groups.map(([id, name]) => entry(id, name, 'view', posts.filter(post => {
      if (id === 'trash') return post.deleted_at;
      if (post.deleted_at) return false;
      return id === 'all' || (id === 'uncategorized' && !post.category_ids.length);
    }).length)));
  }
  $('categories').replaceChildren(...categories.map(({id, name}) => entry(id, name, 'category')));
}

function paintList() {
  const categories = folders.categories();
  const posts = [...records.values()].map(folders.post);
  const labels = new Map(categories.map(c => [c.id, c.name]));
  if (filter.category && !labels.has(filter.category)) filter.category = '';
  filtered = filterPosts(posts, filter);
  if (offset >= filtered.length) offset = Math.max(0, Math.floor((filtered.length - 1) / PAGE) * PAGE);
  $('title').textContent = labels.get(filter.category) || VIEWS.find(([id]) => id === filter.view)[1];
  $('count').textContent = `${filtered.length.toLocaleString('ja-JP')}件`;
  const items = filtered.slice(offset, offset + PAGE);
  releaseMedia($('posts'));
  $('posts').replaceChildren(...items.map(post => card(post, labels)));
  if (!items.length) $('posts').append(node('div', filter.query ? '検索結果はありません' : '表示する投稿はありません', 'empty'));
  $('page').textContent = filtered.length ? `${offset + 1}–${offset + items.length} / ${filtered.length.toLocaleString('ja-JP')}` : '0件';
  $('next').disabled = offset + PAGE >= filtered.length;
  $('prev').disabled = offset === 0;
  navigation(posts, categories);
}

function paintVersion(post, id) {
  const item = post.snapshots.find(snapshot => snapshot.id === id);
  const version = item ? {...post, ...item} : post;
  $('metadata').textContent = `保存 ${date(post.saved_at)} · ${CATEGORIES[version.scope] || ''}`;
  richText($('body'), version.text || '本文は保存されていません。', version);
  releaseMedia($('detail-media'));
  $('detail-media').replaceChildren(createAttachments(version, {...mediaOptions, detail: true, images: prefs.images}));
  if (!version.context?.video && version.scope==='url_only') $('detail-media').append(videoSaveButton(version,toast));
}
function showDetail(post, trigger, keepVersion = false) {
  const selected = keepVersion ? $('versions').value : '';
  const keepDraft = detailId === post.id && noteDirty();
  post = folders.post(post);
  detailId = post.id;
  detailTrigger = trigger || detailTrigger;
  $('detail').hidden = false;
  $('author').textContent = post.author || '投稿';
  $('original').href = safeURL(post.original_url || post.url);
  $('sync-note').textContent = post.note || 'メモなし';
  const editable = folders.canEdit();
  $('post-edit').hidden = !editable;
  $('readonly-note').hidden = editable;
  if (!keepDraft) {
    noteBase = post.note || '';
    $('note').value = noteBase;
  }
  iconOnly($('delete-post'), post.deleted_at ? 'refresh' : 'trash', post.deleted_at ? 'ごみ箱から戻す' : 'ごみ箱へ移動');
  const categoryIds = post.category_ids;
  $('detail-categories').replaceChildren(...folders.categories().filter(c => categoryIds.includes(c.id)).map(c => node('span', c.name, 'tag')));
  $('assign-folders').hidden = !folders.available() || Boolean(post.deleted_at);
  $('versions').replaceChildren(new Option('通常表示', ''), ...[...post.snapshots].reverse().map(s =>
    new Option(`${date(s.captured_at)} · ${CATEGORIES[s.scope] || ''}`, s.id)));
  $('versions-label').hidden = post.snapshots.length < 2;
  $('versions').value = post.snapshots.some(s => s.id === selected) ? selected : '';
  paintVersion(post, $('versions').value);
  for (const item of $('posts').children) item.classList.toggle('selected', item.dataset.id === detailId);
  if (trigger) { $('post-feedback').textContent = ''; $('close-detail').focus(); }
}
function closeDetail(restoreFocus = false) {
  closeViewer();
  releaseMedia($('detail-media'));
  $('detail').hidden = true;
  detailId = null;
  noteBase = '';
  $('note').value = '';
  $('post-feedback').textContent = '';
  for (const item of $('posts').children) item.classList.remove('selected');
  if (restoreFocus) (detailTrigger?.isConnected ? detailTrigger : $('title')).focus();
  detailTrigger = null;
}
function render() {
  paintList();
  if (records.has(detailId)) showDetail(records.get(detailId), null, true);
  else if (detailId) closeDetail();
}

async function initialize(value) {
  account = value;
  folders.reset();
  $('add-dialog').close();
  cursor = null;
  meta = {};
  records = new Map();
  const pinned = ++generation;
  if (account) {
    const cached = await readCache(scopeOf(account));
    if (generation !== pinned) return;
    cursor = cached.state.cursor || null;
    meta = cached.state.meta || {};
    records = new Map(cached.posts.map(post => [post.id, post]));
  }
  $('login').hidden = Boolean(account);
  $('reader').hidden = $('settings').hidden = $('search-form').hidden = !account;
  if (!account) actionsUI.clear();
  if (account) {
    $('account').textContent = account.session.email;
    render();
    await refresh();
  }
}

async function syncReader() {
  const value = account;
  if (!value) return;
  const pinned = generation;
  const scope = scopeOf(value);
  const live = () => pinned === generation && account === value;
  status('同期を確認中…');
  try {
    const session = await renew(value.config, value.session);
    if (!live()) return;
    if (session !== value.session) {
      value.session = session;
      await setState(SESSION, value);
    }
    const remote = archive(value.config, session);
    const current = await remote.meta();
    if (!live()) return;
    if (!current) return status('PC側で「スマホ同期」を開始してください。');
    if (current.version !== 1) throw new Error('同期形式が更新されています。ページを再読み込みしてください。');
    // Unchanged remote metadata stays usable even while the PC uploads a large initial library.
    const snapshot = {categories: current.categories, completedAt: current.completedAt};
    await folders.refresh(remote, current, live);
    const limit = 25;
    let total = 0;
    do {
      const changes = await remote.changes(cursor, limit);
      const updates = await Promise.all(changes.map(async change => [change.id, await remote.readPost(change)]));
      if (!live()) return;
      const tail = changes.at(-1);
      const next = tail ? {time: tail.time, name: tail.name} : cursor;
      const written = await savePage(scope, {cursor: next, meta: snapshot}, updates, cursor);
      if (!live()) return;
      if (written) {
        for (const [id, record] of updates) {
          if (record) records.set(id, record);
          else records.delete(id);
        }
        cursor = next;
        meta = snapshot;
      } else {
        const cached = await readCache(scope);
        if (!live()) return;
        cursor = cached.state.cursor || null;
        meta = cached.state.meta || {};
        records = new Map(cached.posts.map(post => [post.id, post]));
      }
      total += updates.length;
      if (updates.length < limit) break;
      if (total % 100 === 0) { render(); status(`受信中 · ${records.size.toLocaleString('ja-JP')}件`); }
    } while (live());
    render();
    status(meta.completedAt ? `PCの最終同期 ${date(meta.completedAt)}` : 'PCからの同期を待っています。');
  } catch (error) {
    if (!live()) return;
    if (error.auth && (error.status === 400 || error.status === 401)) {
      await logout();
      $('login-status').textContent = 'ログインの有効期限が切れました。もう一度ログインしてください。';
    } else status(`${error.message} · 端末の同期済みデータを表示`);
  }
}
function refresh() {
  if (pulling) return pulling;
  pulling = syncReader().finally(() => { pulling = null; });
  return pulling;
}
async function logout() {
  if (!account) return;
  const scope = scopeOf(account);
  await initialize(null);
  closeDetail();
  $('settings-dialog').close();
  $('posts').replaceChildren();
  await setState(SESSION, null);
  await clearCache(scope);
}

const form = $('login-form');
$('project').value = defaults.projectId;
$('key').value = defaults.apiKey;
$('connection-setup').hidden = Boolean(defaults.projectId && defaults.apiKey);
form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button');
  const feedback = $('login-status');
  submit.disabled = true;
  feedback.textContent = 'ログイン中…';
  try {
    const config = configuration($('project').value, $('key').value);
    const session = await signIn(config, $('email').value.trim(), $('password').value);
    $('password').value = '';
    const value = {config, session};
    await setState(SESSION, value);
    feedback.textContent = '';
    await initialize(value);
  } catch (error) { feedback.textContent = error.message; }
  finally { submit.disabled = false; }
});

function applyFilters() {
  filter = {...filter, query: $('search').value, from: $('sync-date-start').value,
    to: $('sync-date-end').value, sort: $('sort').value};
  offset = 0;
  paintList();
}
$('search-form').addEventListener('submit', event => { event.preventDefault(); applyFilters(); });
$('search').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(applyFilters, 200); });
for (const key of ['sort', 'sync-date-start', 'sync-date-end']) $(key).addEventListener('change', applyFilters);
$('clear-dates').addEventListener('click', () => { $('sync-date-start').value = $('sync-date-end').value = ''; applyFilters(); });
$('reader').querySelector('nav').addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || (!target.dataset.view && !target.dataset.category) || !allowSwitch()) return;
  filter = {...filter, view: target.dataset.view || 'all', category: target.dataset.category || ''};
  closeDetail();
  applyFilters();
  jumpToList();
});
for (const [key, amount] of [['next', PAGE], ['prev', -PAGE]]) $(key).addEventListener('click', () => { offset += amount; paintList(); jumpToList(); });
function noteDirty() {
  return detailId && $('note').value !== noteBase.replace(/\r\n?/g, '\n');
}
function allowSwitch() {
  return !noteDirty() || confirm('保存していないメモがあります。変更を破棄して移動しますか？');
}
async function sendPost(record, changes, fromDetail = false) {
  if (!record || savingPost || !folders.canEdit()) return;
  const post = folders.post(record);
  const edit = {type: 'post_update', post: post.id, changes, was_deleted: Boolean(post.deleted_at)};
  const feedback = fromDetail ? $('post-feedback') : null;
  savingPost = true;
  try {
    if (fromDetail && noteDirty()) {
      changes.note = $('note').value;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(noteBase));
      edit.note_hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    }
    if (!Object.keys(changes).length) return;
    await folders.submit(edit, $('post-edit'), feedback, () => {
      if ('note' in changes && detailId === post.id) noteBase = changes.note;
      if ('deleted' in changes && detailId === post.id && !noteDirty()) closeDetail();
      if (!fromDetail || 'deleted' in changes) toast('PCへの反映待ち');
    });
  } catch (error) {
    if (feedback) feedback.textContent = error.message;
    else toast(error.message);
  } finally {
    savingPost = false;
  }
}
function movePost(record, fromDetail = false) {
  if (!record) return;
  const deleted = !folders.post(record).deleted_at;
  if (deleted && !confirm('投稿をごみ箱へ移動します。後から戻せます。')) return;
  void sendPost(record, {deleted}, fromDetail);
}
$('posts').addEventListener('click', event => {
  const card = event.target.closest('[data-id]');
  const record = records.get(card?.dataset.id);
  if (!record) return;
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'trash') { movePost(record, detailId === record.id); return; }
  if (action === 'classify') { folders.choosePost(record.id); return; }
  if (event.target.closest('a,.post-attachments,.post-actions,.post-select')) return;
  if (detailId === record.id || allowSwitch()) showDetail(record, card.querySelector('.post-detail-trigger'));
});
$('close-detail').addEventListener('click', () => { if (allowSwitch()) closeDetail(true); });
$('post-edit').addEventListener('submit', event => { event.preventDefault(); void sendPost(records.get(detailId), {}, true); });
$('delete-post').addEventListener('click', () => movePost(records.get(detailId), true));
$('add').addEventListener('click', () => {
  $('add-feedback').textContent = '';
  $('add-dialog').showModal();
});
$('add-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const url = $('add-url').value.trim(), text = $('add-text').value;
  if (!safeURL(url)) {
    $('add-feedback').textContent = 'httpまたはhttpsのURLを入力してください。';
    return;
  }
  const scope = text ? ($('add-full').checked ? 'full' : 'visible') : 'url_only';
  void folders.submit({type: 'post_add', url, text, scope}, form, $('add-feedback'), () => {
    $('add-dialog').close();
    form.reset();
    toast('PCへの反映待ち');
  });
});
window.addEventListener('beforeunload', event => {
  if (noteDirty()) { event.preventDefault(); event.returnValue = ''; }
});
$('versions').addEventListener('change', () => { if (records.has(detailId)) paintVersion(records.get(detailId), $('versions').value); });
$('refresh').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => { if (account && !document.hidden) refresh(); });
window.addEventListener('online', refresh);
setInterval(() => { if (account && !document.hidden) refresh(); }, 120_000);
$('settings').addEventListener('click', () => $('settings-dialog').showModal());
for (const key of ['show-images', 'theme']) $(key).addEventListener('change', () => {
  prefs.images = $('show-images').checked;
  prefs.theme = $('theme').value;
  document.documentElement.dataset.theme = prefs.theme;
  setState('reader-preferences', prefs).catch(error => toast(error.message));
  closeViewer();
  render();
});
$('sign-out').addEventListener('click', () => { if (allowSwitch()) logout().catch(error => toast(error.message)); });
const exportDialog = $('export-dialog');
const exportForm = $('export-form');
const exportResult = $('export-result');
const exportButton = exportForm.querySelector('[type="submit"]');
let buildingExport, exportUrl, exportIds = null;
const actionsUI = archiveActions({repaint:paintList, exportPosts:openExport, toast, current:()=>records.get(detailId)});

function exportPostsInScope() {
  if (exportIds !== null) return exportIds.map(id => records.get(id)).filter(Boolean).map(folders.post);
  const scope = $('export-target').value;
  return scope === 'filtered' ? filtered : filterPosts([...records.values()].map(folders.post), {view:scope});
}
function updateExportSummary() {
  const count = exportPostsInScope().length;
  $('export-summary').hidden = exportIds === null;
  $('export-summary').textContent = `選んだ投稿 ${count}件`;
  $('export-hint').textContent = exportNotice($('export-format').value, exportIds, count);
}
function openExport(ids = null) {
  clearExport();
  exportIds = ids;
  $('export-target-label').hidden = ids !== null;
  updateExportSummary();
  exportDialog.showModal();
}

function clearExport() {
  buildingExport?.abort();
  if (exportUrl) URL.revokeObjectURL(exportUrl);
  exportUrl = null;
  exportResult.replaceChildren();
}

$('export').addEventListener('click', () => openExport());
$('close-export').addEventListener('click', () => exportDialog.close());
exportDialog.addEventListener('close', () => buildingExport?.abort());
for (const id of ['export-format','export-target']) $(id).addEventListener('change', () => {
  clearExport();
  updateExportSummary();
});

exportForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (buildingExport) return;
  clearExport();
  const format = $('export-format').value;
  const posts = exportPostsInScope();
  if (!posts.length) { exportResult.textContent = '書き出す投稿がありません。'; return; }
  if (format !== 'image_html') {
    const [filename, mime, text] = exportPosts(format, posts, meta.categories || []);
    const objectURL = URL.createObjectURL(new Blob([text], {type: `${mime};charset=utf-8`}));
    const link = node('a');
    link.href = objectURL;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectURL), 60_000);
    exportDialog.close();
    return;
  }
  buildingExport = new AbortController();
  const {signal} = buildingExport;
  exportButton.disabled = $('export-format').disabled = $('export-target').disabled = true;
  exportResult.textContent = '画像を準備中…';
  try {
    const {imageHTML} = await import('./image-export.mjs');
    const result = await imageHTML(posts, meta.categories || [], signal, (done, total) => {
      if (!signal.aborted) exportResult.textContent = `画像付きHTMLを準備中… ${done} / ${total}件`;
    });
    if (signal.aborted) return;
    const save = node('a', 'HTMLを保存');
    exportUrl = URL.createObjectURL(result.blob);
    save.href = exportUrl;
    save.download = 'twitaku-images.html';
    const counts = [`${posts.length}件`, ...result.counts].join(' · ');
    exportResult.replaceChildren(node('p', counts), save);
  } catch (error) {
    if (!signal.aborted) exportResult.textContent = `書き出せませんでした。 ${error.message}`;
  } finally {
    buildingExport = null;
    exportButton.disabled = $('export-format').disabled = $('export-target').disabled = false;
  }
});

for (const [key, name, label] of [
  ['refresh', 'refresh', '更新'], ['export', 'download', 'まとめて書き出す'], ['settings', 'settings', '設定'],
  ['manage-folders', 'add', '分類を管理'], ['close-detail', 'close', '詳細を閉じる'], ['prev', 'prev', '前のページ'], ['next', 'next', '次のページ'],
]) iconOnly($(key), name, label);

try { await initialize(await getState(SESSION)); }
catch { $('login-status').textContent = '端末の保存領域を開けません。Safariのサイトデータ設定を確認してください。'; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
