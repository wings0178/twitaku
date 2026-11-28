import {archive, configuration, renew, signIn} from './firebase.mjs';
import * as storage from './storage.mjs';

const ALARM = 'twitaku-mobile-sync-v1';
const KEY = 'publisher';
const PAUSE = 'SQLiteが同期中に更新されました。次の同期で続きを送ります。';

export function publisher(native, {getState, setState} = storage, foldersChanged = async () => {}) {
  let active;
  const config = () => getState(KEY);
  const saveConfig = value => setState(KEY, value);

  async function schedule() {
    if (await chrome.alarms.get(ALARM)) return;
    await chrome.alarms.create(ALARM, {delayInMinutes: 1, periodInMinutes: 2});
  }

  async function drainLegacy(remote, legacy) {
    if (!legacy) return;
    const queue = await remote.folderQueue();
    if (!queue) return;
    if (queue.source !== legacy.source || queue.writer !== legacy.writer) {
      throw new Error('スマホからの変更が別の保存先を指しています。同期設定を確認してください。');
    }
    if (!queue.pending.length) return;
    const results = await native('sync_folders', {source: legacy.source, edits: queue.pending});
    const applied = new Set(results.filter(item => !item.error).map(item => item.id));
    const pending = queue.pending.filter(edit => !applied.has(edit.id));
    if (applied.size) {
      await remote.putFolderQueue({...queue, pending}, queue);
      await foldersChanged().catch(console.error);
    }
    if (pending.length) throw new Error('PCに反映できなかったスマホの変更があります。変更を保留しました。');
  }

  async function cleanLegacy(remote, index, previous) {
    if (previous.done) return previous;
    const page = await native('sync_window_cleanup', {after: previous.next || ''});
    if (page.source !== index.source) throw new Error('PCの保存先が変わりました。');
    let writes = 0;
    let next = previous.next;
    for (const id of page.ids) {
      const result = await remote.purgeLegacy(id, 55 - writes);
      writes += result.writes;
      if (!result.complete) return {next, done: false};
      next = id;
      if (writes >= 55) return {next, done: false};
    }
    if (page.more) return {next, done: false};
    return {next, done: true, held: Boolean((await remote.changes(null, 1, true)).length)};
  }

  async function project(settings) {
    const {config: firebase, writer} = settings;
    const session = await renew(firebase, settings.session);
    if (session !== settings.session) {
      settings.session = session;
      await saveConfig(settings);
    }
    const remote = archive(firebase, session);
    const scope = `pc-window:${firebase.projectId}/${session.uid}`;
    const base = await getState(scope);
    let first = await native('sync_window', {known: base?.known});
    const current = await remote.windowIndex();
    const legacy = current && base?.cleanup ? null : await remote.meta();
    const owner = current || legacy;
    if (owner && (owner.writer !== writer || owner.source !== first.source)) {
      throw new Error('このアカウントは別のPCプロファイルまたは保存先と連携済みです。元のツイ拓で同期してください。');
    }

    if (!current) {
      await drainLegacy(remote, legacy);
      first = await native('sync_window');
    }
    let window = current;
    let cleanup = base?.cleanup || {next: '', done: !legacy};
    let published = false;
    if (!first.unchanged || !current) {
      if (first.unchanged) first = await native('sync_window');
      const known = [first.source, first.generation];
      const slots = [];
      for (const [slot, hash] of first.hashes.entries()) {
        if (hash === (current?.hashes[slot] || '')) continue;
        const data = hash ? await native('sync_window_part', {slot, known}) : {};
        if (data.changed) throw new Error(PAUSE);
        slots.push([slot, data.payload]);
      }
      const check = await native('sync_window', {known});
      if (!check.unchanged) throw new Error(PAUSE);
      const changed = slots.length || !current || first.total !== current.total ||
        first.pins !== current.pins || JSON.stringify(first.categories) !== JSON.stringify(current.categories);
      if (changed) {
        await remote.writeWindow(first, writer, slots, current);
        published = true;
        window = first;
      }
      await setState(scope, {known, cleanup});
    }
    try {
      cleanup = await cleanLegacy(remote, first, cleanup);
      await setState(scope, {known: [first.source, first.generation], cleanup});
    } catch (error) {
      return {complete: true, window, published, maintenance: error.message};
    }
    return {complete: true, window, published, cleaning: !cleanup.done, held: cleanup.held};
  }

  function syncNow() {
    if (active) return active;
    active = (async () => {
      const settings = await config();
      if (!settings?.session) return;
      try {
        const result = await project(settings);
        const {count, total, bytes, pins} = result.window;
        settings.usage = {count, total, bytes, pins};
        settings.status = result.maintenance ? `同期済み。旧コピーの整理を再試行します（${result.maintenance}）`
          : result.cleaning ? '同期済み。旧コピーを順に整理しています。' : result.held ? '同期済み。PCに元データを確認できなかった旧コピーは保留中です。' : '同期済み';
        settings.syncedAt = result.window.completedAt || (result.published ? new Date().toISOString() : settings.syncedAt);
      } catch (error) {
        settings.status = error.message;
        if (error.auth && (error.status === 400 || error.status === 401)) {
          settings.session = null;
          settings.status = 'ログインの有効期限が切れました。もう一度ログインしてください。';
        }
      }
      await saveConfig(settings);
      if (!settings.session) await chrome.alarms.clear(ALARM);
      return info();
    })().finally(() => { active = null; });
    return active;
  }

  async function info() {
    const settings = await config();
    return {
      running: Boolean(settings?.session), email: settings?.session?.email || '',
      projectId: settings?.config?.projectId || '', apiKey: settings?.config?.apiKey || '',
      usage: settings?.usage, status: settings?.status || '', syncedAt: settings?.syncedAt || '',
    };
  }

  async function connect(input) {
    if (active) await active;
    const previous = await config();
    if (previous?.session) throw new Error('連携先を変更するには、先に同期を停止してください。');
    const firebase = configuration(input.projectId, input.apiKey);
    const {source} = await native('sync_window');
    const session = await signIn(firebase, input.email, input.password, {create: input.create === true});
    const writer = previous?.writer || crypto.randomUUID();
    const remote = archive(firebase, session);
    const meta = await remote.windowIndex() || await remote.meta();
    if (meta && (meta.writer !== writer || meta.source !== source)) {
      throw new Error('このアカウントは別のPCプロファイルまたは保存先と連携済みです。');
    }
    await saveConfig({config: firebase, writer, session, status: '同期待ち'});
    await schedule();
    return info();
  }

  async function disconnect() {
    if (active) await active;
    const settings = await config();
    if (settings) await saveConfig({...settings, session: null, status: '同期を停止しました。'});
    await chrome.alarms.clear(ALARM);
    return info();
  }

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) return syncNow().catch(console.error);
  });
  const resume = async () => {
    if ((await config())?.session) await schedule();
  };
  chrome.runtime.onStartup.addListener(() => resume().catch(console.error));
  chrome.runtime.onInstalled.addListener(() => resume().catch(console.error));

  return {info, connect, disconnect, syncNow};
}
