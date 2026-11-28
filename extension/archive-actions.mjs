import {iconOnly} from './icons.js';

const $ = id => document.getElementById(id);
export const MAX_SELECTED = 500;

export function archiveActions({repaint, exportPosts, toast, current}) {
  const ids = new Set();
  const selection = $('selection-toggle');
  const bar = $('selection-tools');
  const write = $('selection-export');
  let picking = false;
  function paint() {
    selection.setAttribute('aria-pressed', String(picking));
    bar.hidden = !picking;
    write.disabled = ids.size === 0;
    write.textContent = ids.size ? `${ids.size}件を書き出す` : '選んだ投稿を書き出す';
  }
  function choose(active) {
    picking = active;
    if (!active) ids.clear();
    paint();
    repaint();
  }
  selection.addEventListener('click', () => choose(!picking));
  $('selection-cancel').addEventListener('click', () => { choose(false); selection.focus(); });
  write.addEventListener('click', () => exportPosts([...ids]));
  $('detail-export').addEventListener('click', () => {
    const post = current();
    if (post) exportPosts([post.id]);
  });
  const share = $('detail-share');
  iconOnly(share, 'share', '元投稿を共有');
  share.addEventListener('click', () => sharePost(current()));
  paint();

  const shareDialog = $('share-dialog');
  const shareField = $('share-url');
  let sharing = false;

  $('copy-share-url').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shareField.value);
      shareDialog.close();
      toast('元投稿のリンクをコピーしました。');
    } catch {
      shareField.focus();
      shareField.select();
    }
  });

  function openShareMenu(url) {
    shareField.value = url;
    const encoded = encodeURIComponent(url);
    $('share-line').href = `https://line.me/R/share?text=${encoded}`;
    $('share-mail').href = `mailto:?body=${encoded}`;
    if (!shareDialog.open) shareDialog.showModal();
  }

  async function sharePost(post) {
    if (!post || sharing) return;
    let url;
    try {
      const address = new URL(post.url || post.original_url);
      if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password) return;
      url = address.href;
    } catch {
      return;
    }
    const data = {url};
    if (typeof navigator.share !== 'function'
        || (typeof navigator.canShare === 'function' && !navigator.canShare(data))) {
      openShareMenu(url);
      return;
    }
    sharing = true;
    try {
      // Keep the call in the click handler so iOS sees the user activation.
      await navigator.share(data);
    } catch (error) {
      if (error.name !== 'AbortError') openShareMenu(url);
    } finally {
      sharing = false;
    }
  }
  return {
    checkbox(post) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'post-select';
      input.hidden = !picking;
      input.checked = ids.has(post.id);
      input.setAttribute('aria-label', `${post.author || '投稿'}を書き出しに選ぶ`);
      input.addEventListener('change', () => {
        if (input.checked && ids.size >= MAX_SELECTED) {
          input.checked = false;
          toast(`一度に選べるのは${MAX_SELECTED}件です。`);
        } else if (input.checked) ids.add(post.id);
        else ids.delete(post.id);
        paint();
      });
      return input;
    },
    shareButton(post) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.share = '';
      iconOnly(button, 'share', '元投稿を共有');
      button.addEventListener('click', () => sharePost(post));
      return button;
    },
    clear() { if (picking) choose(false); },
  };
}

export function exportNotice(format, ids, count) {
  if (format !== 'image_html') return '本文・メモ・分類がファイルに入ります。共有前に内容を確認してください。';
  if (ids?.length === 1) return '縮小画像を埋め込みます。取得できない画像はリンクが残ります。';
  if (ids === null || count >= 20) {
    return '分類や一覧をまとめて書き出すと、時間・通信量・保存容量が増えます。ファイルにはメモも含まれます。必要な投稿だけ選ぶと軽くできます。';
  }
  return '縮小画像とメモを埋め込みます。共有前に内容を確認してください。';
}
