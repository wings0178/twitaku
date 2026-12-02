const WEB = 'https://twitaku-sync.pages.dev';
const MAX_VIDEO = 64 * 1024 * 1024;
let dialog, controller, urls = [];
const element = (name,text) => {
  const n = document.createElement(name);
  if (text) n.textContent = text;
  return n;
};
function validMP4(value) {
  try {
    const url = new URL(value);
    if (url.origin==='https://video.twimg.com' && !url.username && !url.password
        && /^\/(?:ext_tw_video|amplify_video|tweet_video)\/[\w/.-]+\.mp4$/i.test(url.pathname)
        && !url.pathname.includes('..')) return url.href;
  } catch {}
  return '';
}
function gifFromPoster(video) {
  try {
    const poster = new URL(video?.poster_url);
    const id = poster.pathname.match(/^\/tweet_video_thumb\/([\w-]+)\.[a-z]+$/i)?.[1];
    if (poster.origin==='https://pbs.twimg.com' && id) {
      return {url:`https://video.twimg.com/tweet_video/${id}.mp4`,animated:true};
    }
  } catch {}
  return null;
}
async function videoFile(url,signal) {
  const response = await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal});
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'video/mp4') throw Error('動画を取得できません。');
  if (Number(response.headers.get('content-length')) > MAX_VIDEO) throw Error('動画が64MBを超えています。');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_VIDEO) throw Error('動画が64MBを超えています。');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  if (!size) throw Error('動画を取得できません。');
  return new Blob(chunks,{type:'video/mp4'});
}
function offerGIF(file,line,id,index,signal) {
  const convert = element('button','GIF画像を作る');
  convert.type = 'button';
  convert.addEventListener('click',async()=>{
    convert.disabled = true;
    const status = element('span',' 変換中…');
    line.append(status);
    try {
      const {makeGIF} = await import('./gif-export.mjs');
      const gif = await makeGIF(file,AbortSignal.any([signal,AbortSignal.timeout(30000)]));
      if (signal.aborted) return;
      const url = URL.createObjectURL(gif);
      urls.push(url);
      const save = element('a','GIF画像を保存');
      save.href = url;
      save.download = `x-${id}-${index+1}.gif`;
      convert.replaceWith(save);
      status.remove();
      save.focus();
    } catch (error) {
      if (!signal.aborted) {
        status.textContent = ' '+(error.message || 'GIF画像に変換できませんでした。');
        convert.remove();
      }
    }
  });
  line.append(' ',convert);
}
function createDialog() {
  dialog = element('dialog');
  const form = element('form');
  form.method = 'dialog';
  const header = element('div');
  header.className = 'dialog-head';
  const close = element('button','×');
  close.setAttribute('aria-label','閉じる');
  header.append(element('h2','動画・GIFを保存'),close);
  const content = element('div');
  content.setAttribute('role','status');
  form.append(header,content);
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close',()=>{
    controller?.abort();
    for (const url of urls) setTimeout(()=>URL.revokeObjectURL(url),30_000);
    urls = [];
    content.replaceChildren();
  });
  return content;
}
let out;
export async function saveVideo(post) {
  const id = post.url?.match(/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/(?:i\/web\/|i\/|[\w]+\/)status\/([0-9]{1,22})(?:\b|\/)/)?.[1];
  if (!id) throw Error('Xの元投稿が見つかりません。');
  out ||= createDialog();
  if (dialog.open) return;
  dialog.showModal();
  controller = new AbortController();
  const {signal} = controller;
  out.replaceChildren(element('p','公開されている動画を確認中…'));
  const fallback = gifFromPoster(post.context?.video);
  try {
    let clips = [];
    try {
      const origin = location.protocol.endsWith('extension:') ? WEB : location.origin;
      const response = await fetch(`${origin}/api/video/${id}`,{
        credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw Error('Xの動画情報を取得できませんでした。');
      const data = await response.json();
      clips = (data.clips || []).map(clip=>({...clip,url:validMP4(clip.url)})).filter(clip=>clip.url);
    } catch (error) {
      if (signal.aborted) return;
      if (!fallback) throw error;
    }
    if (!clips.length && fallback) clips = [fallback];
    if (!clips.length) throw Error('保存できる公開動画やGIFが見つかりませんでした。');
    out.replaceChildren();
    for (const [index,clip] of clips.entries()) {
      const line = element('p');
      const prepare = element('button',clip.animated ? 'GIFを準備（MP4）' : '動画を準備');
      if (clips.length > 1) prepare.textContent += ` ${index+1}`;
      prepare.type = 'button';
      prepare.addEventListener('click',async()=>{
        prepare.disabled = true;
        const status = element('span',' 取得中…');
        line.append(status);
        try {
          const file = await videoFile(clip.url,AbortSignal.any([signal,AbortSignal.timeout(60000)]));
          if (signal.aborted) return;
          const url = URL.createObjectURL(file);
          urls.push(url);
          const link = element('a',clip.animated ? 'GIFを保存（MP4）' : 'MP4を保存');
          link.href = url;
          link.download = `x-${id}-${index+1}.mp4`;
          line.replaceChildren(link);
          if (clip.animated) offerGIF(file,line,id,index,signal);
          link.focus();
        } catch (error) {
          if (signal.aborted) return;
          const open = element('a','配信元を開く');
          open.href = clip.url;
          open.target = '_blank';
          open.rel = 'noreferrer';
          status.replaceWith(element('span',` ${error.message || '取得できませんでした。'} `),open);
          prepare.remove();
        }
      });
      line.append(prepare);
      out.append(line);
    }
  } catch (error) {
    if (signal.aborted) return;
    const original = element('a','元投稿を開く');
    original.href = post.url;
    original.target = '_blank';
    original.rel = 'noreferrer';
    out.replaceChildren(element('p',error.message || '動画を確認できませんでした。'),original);
  }
}
