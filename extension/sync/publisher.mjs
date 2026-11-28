import {archive, configuration, renew, signIn} from './firebase.mjs';
import * as storage from './storage.mjs';

const ALARM = 'twitaku-mobile-sync-v1';
const KEY = 'publisher';
const PAUSE = 'SQLiteが同期中に更新されました。次の同期で続きを送ります。';

export function publisher(native, {getState, readCache, savePage, setState} = storage, foldersChanged = async () => {}) {
  let active;
  const config = () => getState(KEY);
  const saveConfig = value => setState(KEY, value);

  async function schedule() {
    if (await chrome.alarms.get(ALARM)) return;
    await chrome.alarms.create(ALARM, {delayInMinutes: 1, periodInMinutes: 2});
  }

  async function readFolders(remote, source, writer) {
    try {
      const queue = await remote.folderQueue();
      if (queue && (queue.source !== source || queue.writer !== writer)) return undefined;
      return queue;
    } catch (error) {
      // Older server rules can continue publishing posts before the queue is enabled.
      if (error.status === 403) return undefined;
      throw error;
    }
  }

  async function finishFolders(remote, queue, source, writer, results) {
    if (queue === undefined || (queue && !results.length)) return;
    const finished = new Set(results.map(result => result.id));
    const failure = results.findLast(result => result.error)?.error;
    for (let attempt = 0; attempt < 3 && queue !== undefined; attempt++) {
      try {
        const pending = (queue?.pending || []).filter(edit => !finished.has(edit.id));
        await remote.putFolderQueue({source, writer, pending, error: failure || ''}, queue);
        return;
      } catch (error) {
        if (error.status === 403) return;
        if (![409, 412].includes(error.status) && error.code !== 'FAILED_PRECONDITION') throw error;
        queue = await readFolders(remote, source, writer);
      }
    }
  }

  async function project(settings) {
    const {config: firebase, writer} = settings;
    const session = await renew(firebase, settings.session);
    if (session !== settings.session) {
      settings.session = session;
      await saveConfig(settings);
    }
    const remote = archive(firebase, session);
    const scope = `pc:${firebase.projectId}/${session.uid}`;
    const base = await getState(scope);
    let first = await native('sync_index', {known: base?.known});
    const {source, editor = 0} = first;
    const folderQueue = await readFolders(remote, source, writer);
    let folderResults = [];
    const edits = (folderQueue?.pending || []).filter(edit => editor >= 2 || !edit.type?.startsWith('post_'));
    if (edits.length) {
      folderResults = await native('sync_folders', {source, edits});
      if (folderResults.some(result => !result.error)) await foldersChanged().catch(console.error);
      first = await native('sync_index', {known: base?.known});
      if (first.source !== source) throw new Error(PAUSE);
    }
    if (first.unchanged) {
      if (editor && base?.editor !== editor) {
        const current = await remote.meta();
        if (!current?.completedAt || current.writer !== writer || current.source !== source) {
          throw new Error('同期の連携先が変わりました。設定を確認してください。');
        }
        if (current.editor !== editor) await remote.setMeta(source, writer, current.categories, current, true, editor);
        await setState(scope, {...base, editor});
      }
      await finishFolders(remote, folderQueue, source, writer, folderResults);
      return {complete: true, changed: 0};
    }

    const {generation, categories} = first;
    const meta = await remote.meta();
    if (meta && (meta.version !== 1 || meta.writer !== writer || meta.source !== source)) {
      throw new Error('このアカウントは別のPCプロファイルまたは保存先と連携済みです。元のツイ拓で同期してください。');
    }
    if (!meta) await remote.setMeta(source, writer, categories, null, false);
    const cache = await readCache(scope);
    const previous = new Map(cache.posts.map(entry => [entry.id, entry]));
    const rows = new Map(first.rows);
    let page = first;
    while (page.more) {
      const after = page.rows.at(-1)?.[0];
      page = await native('sync_index', {after, generation});
      if (page.changed || page.source !== source) throw new Error(PAUSE);
      for (const pair of page.rows) rows.set(...pair);
    }

    const queue = [...rows].filter(([id, stamp]) => previous.get(id)?.stamp !== stamp);
    for (const id of previous.keys()) if (!rows.has(id)) queue.push([id, null]);
    let changed = 0;
    const deadline = Date.now() + 38_000;
    for (const [id, stamp] of queue) {
      if (changed >= 100 || Date.now() >= deadline) return {complete: false, changed};
      const old = previous.get(id);
      if (stamp === null) {
        await remote.put(id, [], '', old);
        await savePage(scope, cache.state, [[id, null]]);
      } else {
        const parts = [];
        let version, count;
        do {
          const data = await native('sync_record', {id, stamp, generation, part: parts.length});
          if (data.changed || (version && (version !== data.version || count !== data.count))) throw new Error(PAUSE);
          ({version, count} = data);
          parts.push(data.payload);
        } while (parts.length < count);
        await remote.put(id, parts, version, old);
        await savePage(scope, cache.state, [[id, {id, stamp, count, version}]]);
      }
      changed += 1;
    }
    const check = await native('sync_index', {known: [source, generation]});
    if (!check.unchanged) throw new Error(PAUSE);
    // Compare-and-swap makes registration and category changes safe across retries.
    let current = await remote.meta();
    if (!current || current.writer !== writer || current.source !== source) {
      throw new Error('同期の連携先が変わりました。設定を確認してください。');
    }
    if (queue.length || current.editor !== editor || base?.known?.[1] !== generation || JSON.stringify(current.categories) !== JSON.stringify(categories)) {
      await remote.setMeta(source, writer, categories, current, true, editor);
    }
    await setState(scope, {known: [source, generation], editor});
    await finishFolders(remote, folderQueue, source, writer, folderResults);
    return {complete: true, changed};
  }

  function syncNow() {
    if (active) return active;
    active = (async () => {
      const settings = await config();
      if (!settings?.session) return;
      try {
        const result = await project(settings);
        settings.status = result.complete ? '同期済み' : '同期中。次回は続きから送ります。';
        if (result.complete) settings.syncedAt = new Date().toISOString();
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
      status: settings?.status || '', syncedAt: settings?.syncedAt || '',
    };
  }

  async function connect(input) {
    if (active) await active;
    const previous = await config();
    if (previous?.session) throw new Error('連携先を変更するには、先に同期を停止してください。');
    const firebase = configuration(input.projectId, input.apiKey);
    const {source} = await native('sync_index');
    const session = await signIn(firebase, input.email, input.password, {create: input.create === true});
    const writer = previous?.writer || crypto.randomUUID();
    const meta = await archive(firebase, session).meta();
    if (meta && (meta.version !== 1 || meta.writer !== writer || meta.source !== source)) {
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
