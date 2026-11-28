import {archive, renew} from './sync/firebase.mjs';

const $ = id => document.getElementById(id);
const retryable = error => [409, 412].includes(error.status) || error.code === 'FAILED_PRECONDITION';

export function folderManager({getCategories, getPost, getDetail, render, currentAccount, toast}) {
  let queue, busy = false, serial = 0, assignment, editor = 0;
  let editsByPost = new Map(), removed = new Set();

  function accept(value, capability = editor) {
    queue = value;
    editor = capability;
    editsByPost = new Map();
    removed = new Set();
    for (const edit of queue?.pending || []) {
      if (edit.type === 'delete') removed.add(edit.category);
      if (edit.type === 'assign' || edit.type === 'post_update') {
        const edits = editsByPost.get(edit.post) || [];
        edits.push(edit);
        editsByPost.set(edit.post, edits);
      }
    }
    $('manage-folders').hidden = !queue;
    $('add').hidden = !canEdit();
    const status = $('folder-status');
    status.textContent = [
      queue?.pending.length ? `${queue.pending.length}件がPCへの反映待ち` : '',
      queue?.error ? `変更を反映できませんでした。 ${queue.error}` : '',
    ].filter(Boolean).join(' ');
    status.hidden = !status.textContent;
  }

  function categories() {
    const visible = new Map(getCategories().map(category => [category.id, category]));
    for (const edit of queue?.pending || []) {
      if (edit.type === 'delete') visible.delete(edit.category);
      if (edit.type === 'create' || (edit.type === 'rename' && visible.has(edit.category))) {
        visible.set(edit.category, {id: edit.category, name: edit.name});
      }
    }
    return [...visible.values()];
  }

  function post(record) {
    const changes = editsByPost.get(record.id);
    if (!changes && !removed.size) return record;
    const ids = new Set(record.category_ids);
    const projected = {...record};
    for (const edit of changes || []) {
      if (edit.type === 'assign') {
        for (const id of edit.remove) ids.delete(id);
        for (const id of edit.add) ids.add(id);
      } else {
        const {note, unread, important, deleted} = edit.changes || {};
        if (typeof note === 'string') projected.note = note;
        if (typeof unread === 'boolean') projected.unread = unread;
        if (typeof important === 'boolean') projected.important = important;
        if (typeof deleted === 'boolean') projected.deleted_at = deleted ? (projected.deleted_at || projected.updated_at || projected.saved_at) : null;
      }
    }
    for (const id of removed) ids.delete(id);
    return {...projected, category_ids: [...ids]};
  }

  async function refresh(remote, mirror, live) {
    const started = serial;
    try {
      const value = await remote.folderQueue();
      if (!live() || started !== serial) return;
      accept(value && value.source === mirror.source && value.writer === mirror.writer ? value : null, mirror.editor);
    } catch (error) {
      if (live() && started === serial && error.status === 403) accept(null);
    }
  }

  function reset() {
    serial++;
    accept(null, 0);
    $('folders-dialog').close();
    $('assign-dialog').close();
  }

  function canEdit() { return Boolean(queue) && editor >= 2; }

  async function submit(change, form, feedback, done) {
    if (busy || !queue || (change.type.startsWith('post_') && !canEdit())) return;
    const account = currentAccount();
    const expected = queue;
    const edit = {...change, id: crypto.randomUUID()};
    if (new TextEncoder().encode(JSON.stringify([edit])).length > 24_000) {
      const message = '1件で同期できる容量を超えています。本文やメモを短くするか、PC版で保存してください。';
      if (feedback) feedback.textContent = message;
      else toast(message);
      return;
    }
    busy = true;
    const controls = [...form.querySelectorAll('button, input, select, textarea')];
    for (const control of controls) control.disabled = true;
    if (feedback) feedback.textContent = '送信中…';
    try {
      const remote = archive(account.config, await renew(account.config, account.session));
      for (let attempt = 0; attempt < 4; attempt++) {
        if (currentAccount() !== account) return;
        const latest = await remote.folderQueue();
        if (!latest || latest.writer !== expected.writer || latest.source !== expected.source) {
          throw new Error('PCとの連携先が変わりました。更新してからやり直してください。');
        }
        const next = {...latest, pending: [...latest.pending, edit]};
        try {
          await remote.putFolderQueue(next, latest);
        } catch (error) {
          if (retryable(error)) continue;
          throw error;
        }
        if (currentAccount() !== account) return;
        serial++;
        accept(next);
        if (feedback) feedback.textContent = 'PCへの反映待ち';
        done();
        render();
        return;
      }
      throw new Error('別の画面で分類が更新されました。もう一度保存してください。');
    } catch (error) {
      if (feedback) feedback.textContent = error.message;
      else toast(error.message);
    } finally {
      busy = false;
      for (const control of controls) control.disabled = false;
    }
  }

  const picker = $('folder-picker');
  const folderInput = $('folder-name');
  const folderForm = $('edit-folder');
  const feedback = $('folder-feedback');
  const confirmation = $('folder-delete-confirm');
  const selected = () => categories().find(category => category.id === picker.value);

  function selectFolder() {
    folderInput.value = selected()?.name || '';
    confirmation.hidden = true;
  }

  function updatePicker(preferred = picker.value) {
    picker.replaceChildren(...categories().map(category => new Option(category.name, category.id)));
    if (preferred && [...picker.options].some(option => option.value === preferred)) picker.value = preferred;
    folderForm.hidden = !picker.options.length;
    selectFolder();
  }

  $('manage-folders').addEventListener('click', () => {
    updatePicker();
    $('new-folder-name').value = '';
    feedback.textContent = '';
    $('folders-dialog').showModal();
  });
  picker.addEventListener('change', selectFolder);
  $('create-folder').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('new-folder-name');
    const name = input.value.trim();
    if (!name) { feedback.textContent = '分類名を入力してください。'; return; }
    if (categories().some(category => category.name === name)) {
      feedback.textContent = '同じ名前の分類があります。'; return;
    }
    const category = crypto.randomUUID();
    submit({type: 'create', category, name}, event.currentTarget, feedback, () => {
      input.value = '';
      updatePicker(category);
    });
  });
  folderForm.addEventListener('submit', event => {
    event.preventDefault();
    const previous = selected();
    const name = folderInput.value.trim();
    if (!name) { feedback.textContent = '分類名を入力してください。'; return; }
    if (!previous || previous.name === name) return;
    if (categories().some(category => category.name === name)) {
      feedback.textContent = '同じ名前の分類があります。'; return;
    }
    submit({type: 'rename', category: previous.id, previous: previous.name, name}, folderForm, feedback, updatePicker);
  });
  $('delete-folder').addEventListener('click', () => {
    confirmation.hidden = false;
    $('cancel-delete-folder').focus();
  });
  $('cancel-delete-folder').addEventListener('click', () => {
    confirmation.hidden = true;
    $('delete-folder').focus();
  });
  $('confirm-delete-folder').addEventListener('click', () => {
    const previous = selected();
    if (previous) submit({type: 'delete', category: previous.id, previous: previous.name}, folderForm, feedback, updatePicker);
  });

  const assignDialog = $('assign-dialog');
  const choices = $('assign-choices');
  const assignFeedback = $('assign-feedback');
  function choosePost(id = getDetail()) {
    const original = getPost(id);
    if (!original) return;
    assignment = original.id;
    const ids = new Set(post(original).category_ids);
    const labels = categories().map(category => {
      const box = Object.assign(document.createElement('input'), {
        type: 'checkbox', value: category.id, checked: ids.has(category.id), defaultChecked: ids.has(category.id),
      });
      const label = document.createElement('label');
      label.append(box, category.name);
      return label;
    });
    choices.replaceChildren(...labels);
    $('save-assignment').hidden = !labels.length;
    assignFeedback.textContent = labels.length ? '' : '「分類を管理」から分類を追加できます。';
    assignDialog.showModal();
  }
  $('assign-folders').addEventListener('click', () => choosePost());
  $('assign-form').addEventListener('submit', event => {
    event.preventDefault();
    const add = [], remove = [];
    for (const box of choices.querySelectorAll('input')) {
      if (box.checked !== box.defaultChecked) (box.checked ? add : remove).push(box.value);
    }
    if (!add.length && !remove.length) { assignDialog.close(); return; }
    submit({type: 'assign', post: assignment, add, remove}, event.currentTarget, assignFeedback, () => {
      assignDialog.close();
      toast('分類はPCへの反映待ちです。');
    });
  });

  return {categories, post, refresh, reset, submit, canEdit, choosePost, available: () => Boolean(queue)};
}
