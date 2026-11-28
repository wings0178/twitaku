function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('twitaku-sync-v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state');
      const posts = request.result.createObjectStore('posts', {keyPath: ['scope', 'id']});
      posts.createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function use(stores, mode, run) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('端末の同期データを保存できません。')); };
    try { run(tx, value => { result = value; }); }
    catch (error) { tx.abort(); reject(error); }
  });
}

export const getState = key => use('state', 'readonly', (tx, done) => {
  const request = tx.objectStore('state').get(key);
  request.onsuccess = () => done(request.result);
});

export const setState = (key, value) => use('state', 'readwrite', tx => {
  tx.objectStore('state').put(value, key);
});

export const readCache = scope => use(['state', 'posts'], 'readonly', (tx, done) => {
  const state = tx.objectStore('state').get(scope);
  const posts = tx.objectStore('posts').index('scope').getAll(scope);
  posts.onsuccess = () => done({state: state.result || {}, posts: posts.result.map(entry => entry.record)});
});

export const savePage = (scope, state, updates, expectedCursor) => use(['state', 'posts'], 'readwrite', (tx, done) => {
  const states = tx.objectStore('state');
  function write() {
    const posts = tx.objectStore('posts');
    for (const [id, record] of updates) {
      if (record) posts.put({scope, id, record});
      else posts.delete([scope, id]);
    }
    states.put(state, scope);
    done(true);
  }
  if (expectedCursor === undefined) return write();
  const request = states.get(scope);
  request.onsuccess = () => {
    const current = request.result?.cursor || null;
    if (current?.time !== expectedCursor?.time || current?.name !== expectedCursor?.name) done(false);
    else write();
  };
});

export const clearCache = scope => use(['state', 'posts'], 'readwrite', tx => {
  tx.objectStore('state').delete(scope);
  const store = tx.objectStore('posts');
  const req = store.index('scope').openKeyCursor(scope);
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
  };
});
