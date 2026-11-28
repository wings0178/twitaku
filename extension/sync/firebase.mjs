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

export function archive(config, session) {
  const database = `projects/${config.projectId}/databases/(default)`;
  const documents = `${database}/documents`;
  if (!/^[\w-]{1,128}$/.test(session.uid)) throw new Error('ユーザーIDが正しくありません。');
  const root = `users/${session.uid}`;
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
    async changes(cursor, limit = 40) {
      const structuredQuery = {
        from: [{collectionId: 'twitakuPosts'}],
        orderBy: [{field: {fieldPath: 'changedAt'}, direction: 'ASCENDING'}, {field: {fieldPath: '__name__'}, direction: 'ASCENDING'}],
        limit,
      };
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
      const bytes = chunks.map(value => Uint8Array.from(atob(value), c => c.charCodeAt(0)));
      const stream = new Blob(bytes).stream().pipeThrough(new DecompressionStream('gzip'));
      const record = await new Response(stream).json();
      if (record.id !== change.id || !Array.isArray(record.snapshots)) throw new Error('投稿の同期データが正しくありません。');
      return record;
    },
  };
}
