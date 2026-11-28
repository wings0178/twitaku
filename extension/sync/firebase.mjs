const FIRESTORE = 'https://firestore.googleapis.com/v1';
const AUTH = 'https://identitytoolkit.googleapis.com/v1';
const TOKEN = 'https://securetoken.googleapis.com/v1';

export function configuration(projectId, apiKey) {
  projectId = String(projectId || '').trim();
  apiKey = String(apiKey || '').trim();
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || !/^[\w-]{20,100}$/.test(apiKey)) {
    throw new Error('FirebaseのプロジェクトIDとWeb APIキーを確認してください。');
  }
  return {projectId, apiKey};
}

async function json(url, {method = 'GET', body, token, form = false} = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15_000);
  try {
    const response = await fetch(url, {
      method, headers, cache: 'no-store', signal: abort.signal,
      body: body && (form ? new URLSearchParams(body) : JSON.stringify(body)),
    });
    const data = await response.json();
    if (!response.ok) {
      const code = data.error?.status || data.error?.message || 'UNKNOWN';
      const message = code === 'EMAIL_EXISTS' ? '登録済みのメールアドレスです。「ログイン」をお使いください。'
        : code === 'WEAK_PASSWORD' || String(code).startsWith('WEAK_PASSWORD') ? 'Firebaseのパスワード条件を満たす文字列を入力してください。'
        : code === 'INVALID_LOGIN_CREDENTIALS' || code === 'INVALID_PASSWORD' || code === 'EMAIL_NOT_FOUND' ? 'メールアドレスまたはパスワードを確認してください。'
        : response.status === 429 ? 'Firebaseの利用上限に達しました。時間を置いて再試行します。'
        : response.status === 403 ? 'Firebaseのアクセス権限を確認してください。'
        : response.status === 400 || response.status === 401 ? 'Firebaseの設定またはログイン情報を確認してください。'
        : `Firebaseとの通信に失敗しました（${response.status}）。`;
      throw Object.assign(new Error(message), {status: response.status, code, auth: url.startsWith(AUTH) || url.startsWith(TOKEN)});
    }
    return data;
  } catch (error) {
    if (error.status) throw error;
    throw new Error('Firebaseに接続できません。通信が戻ってから再試行してください。', {cause: error});
  } finally { clearTimeout(timer); }
}

export async function signIn(config, email, password, {create = false} = {}) {
  const method = create ? 'signUp' : 'signInWithPassword';
  const data = await json(`${AUTH}/accounts:${method}?key=${config.apiKey}`, {
    method: 'POST', body: {email, password, returnSecureToken: true},
  });
  return {
    uid: data.localId, email: data.email, token: data.idToken,
    refresh: data.refreshToken, expires: Date.now() + Number(data.expiresIn) * 1000,
  };
}

export async function renew(config, session) {
  if (session.expires > Date.now() + 120_000) return session;
  const data = await json(`${TOKEN}/token?key=${config.apiKey}`, {
    method: 'POST', form: true, body: {grant_type: 'refresh_token', refresh_token: session.refresh},
  });
  if (data.user_id !== session.uid) throw new Error('ログイン先が変わりました。ログインし直してください。');
  return {...session, token: data.id_token, refresh: data.refresh_token, expires: Date.now() + Number(data.expires_in) * 1000};
}

const str = stringValue => ({stringValue});
const num = value => ({integerValue: String(value)});
const time = timestampValue => ({timestampValue});
const ref = referenceValue => ({referenceValue});
const dataFields = document => document.fields || {};
const documentKey = id => 'p-' + btoa(String.fromCharCode(...new TextEncoder().encode(id)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const postId = key => new TextDecoder().decode(Uint8Array.from(atob(key.slice(2).replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)));

const fromBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const toBase64 = value => {
  let raw = '';
  for (let i = 0; i < value.length; i += 8192) raw += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(raw);
};
async function decodePost(chunks) {
  const stream = new Blob(chunks.map(fromBase64)).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

export function archive(config, session) {
  const database = `projects/${config.projectId}/databases/(default)`;
  const documents = `${database}/documents`;
  if (!/^[\w-]{1,128}$/.test(session.uid)) throw new Error('ユーザーIDが正しくありません。');
  const root = `users/${session.uid}`;
  const windowRoot = `${root}/twitakuWindow`;
  const folderPath = `${root}/twitaku/folders`;
  const metaPath = `${root}/twitaku/meta`;
  const path = id => `${root}/twitakuPosts/${documentKey(id)}`;
  const chunk = (id, version, part) => `${path(id)}/parts/${version}-${part}`;
  const call = (suffix, body) => json(`${FIRESTORE}/${documents}${suffix}`, {
    method: body ? 'POST' : 'GET', body, token: session.token,
  });
  const update = (where, fields, currentDocument, changed = false) => ({
    update: {name: `${documents}/${where}`, fields},
    ...(currentDocument ? {currentDocument} : {}),
    ...(changed ? {updateTransforms: [{fieldPath: 'changedAt', setToServerValue: 'REQUEST_TIME'}]} : {}),
  });

  return {
    async windowIndex() {
      try {
        const doc = await call(`/${windowRoot}/index`);
        const f = dataFields(doc);
        const hashes = JSON.parse(f.hashes?.stringValue || 'null');
        const count = Number(f.count?.integerValue);
        const total = Number(f.total?.integerValue);
        if (!Array.isArray(hashes) || hashes.length !== 32 ||
            hashes.some(hash => !/^(?:[a-f0-9]{64})?$/.test(hash)) ||
            !Number.isInteger(count) || count < 0 || count > 2000 ||
            !Number.isSafeInteger(total) || total < count) throw new Error('スマホ用の同期情報を読み込めません。');
        const categories = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(fromBase64(f.categories.bytesValue)));
        if (!Array.isArray(categories)) throw new Error('スマホ用の分類を読み込めません。');
        return {
          source: f.source?.stringValue, writer: f.writer?.stringValue, hashes, categories, count, total,
          pins: Number(f.pins?.integerValue), bytes: Number(f.bytes?.integerValue),
          completedAt: f.changedAt?.timestampValue, updatedAt: doc.updateTime,
        };
      } catch (error) { if (error.status === 404) return null; throw error; }
    },
    async writeWindow(index, writer, slots, previous) {
      const fields = {
        source: str(index.source), writer: str(writer), hashes: str(JSON.stringify(index.hashes)),
        categories: {bytesValue: toBase64(new TextEncoder().encode(JSON.stringify(index.categories)))},
        count: num(index.count), total: num(index.total), bytes: num(index.bytes), pins: num(index.pins),
      };
      const writes = slots.map(([slot, payload]) => {
        const where = `${windowRoot}/${slot}`;
        return payload
          ? update(where, {payload: {bytesValue: btoa(payload)}})
          : {delete: `${documents}/${where}`};
      });
      writes.push(update(`${windowRoot}/index`, fields, previous ? {updateTime: previous.updatedAt} : {exists: false}, true));
      await call(':commit', {writes});
    },
    async readWindowSlot(slot, expected) {
      const doc = await call(`/${windowRoot}/${slot}`);
      const raw = fromBase64(dataFields(doc).payload.bytesValue);
      if (raw.length > 131_072) throw new Error('スマホ用の同期データが上限を超えています。');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
      if (hex !== expected) throw new Error('PCで同期中です。少し待ってから更新してください。');
      const payloads = JSON.parse(new TextDecoder().decode(raw));
      if (!Array.isArray(payloads) || payloads.length > 2000) throw new Error('スマホ用の同期データを読み込めません。');
      const records = [];
      for (const payload of payloads) {
        const record = await decodePost([payload]);
        if (!/^[a-f0-9-]{36}$/.test(record?.id) || !Array.isArray(record.category_ids) || !Array.isArray(record.snapshots)) {
          throw new Error('同期された投稿を読み込めません。');
        }
        records.push(record);
      }
      return records;
    },
    async purgeLegacy(id, maxWrites) {
      const where = path(id);
      const query = new URLSearchParams({pageSize: String(maxWrites), 'mask.fieldPaths': 'none'});
      const response = await call(`/${where}/parts?${query}`);
      const names = (response.documents || []).map(doc => doc.name);
      const complete = !response.nextPageToken && names.length < maxWrites;
      if (complete) names.push(`${documents}/${where}`);
      if (names.length) await call(':commit', {writes: names.map(name => ({delete: name}))});
      return {complete, writes: names.length};
    },
    async meta() {
      try {
        const doc = await call(`/${metaPath}`);
        const f = dataFields(doc);
        return {
          editor: Number(f.editor?.integerValue || 0),
          version: Number(f.version?.integerValue), source: f.source?.stringValue,
          categories: JSON.parse(f.categories?.stringValue || '[]'),
          writer: f.writer?.stringValue, updatedAt: doc.updateTime,
          completedAt: f.ready?.booleanValue ? f.changedAt?.timestampValue || '' : '',
        };
      } catch (error) { if (error.status === 404) return null; throw error; }
    },
    async setMeta(source, writer, categories, previous, ready = true, editor = 0) {
      await call(':commit', {writes: [update(metaPath, {
        version: num(1), source: str(source), writer: str(writer), categories: str(JSON.stringify(categories)),
        ready: {booleanValue: ready},
        ...(editor ? {editor: num(editor)} : {}),
      }, previous ? {updateTime: previous.updatedAt} : {exists: false}, true)]});
    },
    async folderQueue() {
      try {
        const doc = await call(`/${folderPath}`);
        const fields = dataFields(doc);
        const pending = JSON.parse(fields.pending?.stringValue || '[]');
        if (!Array.isArray(pending) || pending.length > 50 ||
            pending.some(edit => !edit || !/^[a-f0-9-]{36}$/.test(edit.id) ||
              (edit.type === 'assign' && (!Array.isArray(edit.add) || !Array.isArray(edit.remove))))) {
          throw new Error('分類の同期待ちデータを確認できません。');
        }
        return {source: fields.source?.stringValue, writer: fields.writer?.stringValue,
          pending, error: fields.error?.stringValue || '', updatedAt: doc.updateTime};
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    async putFolderQueue({source, writer, pending, error = ''}, previous) {
      const payload = JSON.stringify(pending);
      if (pending.length > 50 || new TextEncoder().encode(payload).length > 24_000) {
        throw new Error('同期待ちの変更が50件か24KBの上限に達しました。PCで同期してから続けてください。');
      }
      await call(':commit', {writes: [update(folderPath, {
        source: str(source), writer: str(writer), pending: str(payload), error: str(error.slice(0, 160)),
      }, previous ? {updateTime: previous.updatedAt} : {exists: false})]});
    },
    async put(id, parts, version, old) {
      if (parts.length === 0) {
        await call(':commit', {writes: [update(path(id), {count: num(0)}, null, true)]});
      } else {
        let writes = [];
        for (const [part, payload] of parts.entries()) {
          if (part) writes.push(update(chunk(id, version, part), {payload: str(payload)}));
          if (writes.length === 8) { await call(':commit', {writes}); writes = []; }
        }
        writes.push(update(path(id), {count: num(parts.length), payload: str(parts[0]), version: str(version)}, null, true));
        await call(':commit', {writes});
      }
      if (old && old.version !== version && old.count > 1) {
        for (let start = 1; start < old.count; start += 100) {
          const writes = Array.from({length: Math.min(100, old.count - start)}, (_, i) => ({
            delete: `${documents}/${chunk(id, old.version, start + i)}`,
          }));
          await call(':commit', {writes});
        }
      }
    },
    async changes(cursor, limit = 40, metadataOnly = false) {
      const structuredQuery = {
        from: [{collectionId: 'twitakuPosts'}],
        orderBy: [{field: {fieldPath: 'changedAt'}, direction: 'ASCENDING'}, {field: {fieldPath: '__name__'}, direction: 'ASCENDING'}],
        limit,
      };
      if (metadataOnly) structuredQuery.select = {fields: [{fieldPath: 'count'}, {fieldPath: 'changedAt'}]};
      if (cursor) structuredQuery.startAt = {before: false, values: [time(cursor.time), ref(cursor.name)]};
      const rows = await call(`/${root}:runQuery`, {structuredQuery});
      return rows.flatMap(({document: doc}) => {
        if (!doc) return [];
        const f = dataFields(doc);
        return [{
          id: postId(doc.name.split('/').at(-1)), time: f.changedAt.timestampValue, name: doc.name,
          count: Number(f.count.integerValue), first: f.payload?.stringValue, version: f.version?.stringValue,
        }];
      });
    },
    async readPost(change) {
      if (!change.count) return null;
      if (!Number.isInteger(change.count) || change.count < 0 || !/^[a-f\d]{32}$/.test(change.version)) throw new Error('同期データの形式が正しくありません。');
      const chunks = [change.first];
      for (let part = 1; part < change.count; part++) {
        const doc = await call(`/${chunk(change.id, change.version, part)}`);
        chunks.push(dataFields(doc).payload?.stringValue);
      }
      if (chunks.some(value => typeof value !== 'string' || !value)) throw new Error('同期データが不足しています。');
      const record = await decodePost(chunks);
      if (record.id !== change.id || !Array.isArray(record.snapshots)) throw new Error('投稿の同期データが正しくありません。');
      return record;
    },
  };
}
