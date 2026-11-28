import {GIFEncoder, quantize, applyPalette} from './gifenc.mjs';

function waitForFrame(video, event, signal) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      video.removeEventListener(event, ready);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const failed = () => finish(Error('動画を読み込めません。'));
    const aborted = () => finish(Error('GIFの変換を中止しました。'));
    if (signal.aborted) { aborted(); return; }
    video.addEventListener(event, ready, {once:true});
    video.addEventListener('error', failed, {once:true});
    signal.addEventListener('abort', aborted, {once:true});
  });
}

export async function makeGIF(mp4, signal) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.style.cssText = 'position:fixed;left:-10000px;top:0;pointer-events:none';
  video.setAttribute('aria-hidden','true');
  const source = URL.createObjectURL(mp4);
  const canvas = document.createElement('canvas');
  try {
    document.body.append(video);
    const ready = waitForFrame(video,'loadeddata',signal);
    video.src = source;
    await ready;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 12) {
      throw Error('12秒までのGIF画像を作れます。長いものはMP4で保存できます。');
    }
    const scale = Math.min(1,320 / Math.max(video.videoWidth,video.videoHeight));
    canvas.width = Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height = Math.max(1,Math.round(video.videoHeight*scale));
    const context = canvas.getContext('2d',{willReadFrequently:true});
    const gif = GIFEncoder();
    const frames = Math.max(1,Math.ceil(video.duration*8));
    for (let index=0; index<frames; index++) {
      if (index) {
        const frame = waitForFrame(video,'seeked',signal);
        video.currentTime = index * video.duration / frames;
        await frame;
      }
      context.drawImage(video,0,0,canvas.width,canvas.height);
      const {data} = context.getImageData(0,0,canvas.width,canvas.height);
      const palette = quantize(data,96);
      gif.writeFrame(applyPalette(data,palette),canvas.width,canvas.height,
        {palette,repeat:0,delay:Math.max(30,Math.round(video.duration*1000/frames))});
    }
    gif.finish();
    return new Blob([gif.bytesView()],{type:'image/gif'});
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(source);
    canvas.width=canvas.height=1;
  }
}
