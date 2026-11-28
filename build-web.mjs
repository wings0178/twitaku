import {createHash} from 'node:crypto';
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const base = fileURLToPath(new URL('.', import.meta.url));
const dist = resolve(base, 'dist');
const assets = [
  ['web', ['index.html', 'reader.mjs', 'model.mjs', 'folders.mjs', 'image-export.mjs', 'manifest.webmanifest']],
  ['extension', ['library.css', 'header.mjs', 'archive-actions.mjs', 'video-save.mjs', 'gif-export.mjs', 'gifenc.mjs', 'icons.js', 'media.js', 'icons/32.png', 'icons/128.png', 'icons/180.png', 'icons/512.png',
    'help.html', 'help.css', 'help.js',
    'help-media/pc-install-files.png', 'help-media/pc-install-browser.png', 'help-media/pc-sync-entry.png', 'help-media/pc-sync-toolbar.png', 'help-media/pc-sync-login.png',
    'help-media/phone-sync-pc.png', 'help-media/phone-list.png', 'help-media/phone-detail.png', 'help-media/phone-trash.png', 'help-media/phone-export.png',
    'sync/firebase.mjs', 'sync/config.mjs', 'sync/storage.mjs', 'sync/sync.css']],
];
const sw = await readFile(resolve(base, 'web/sw.template.js'), 'utf8');
const hash = createHash('sha256').update(sw);
for (const [root, paths] of assets) {
  for (const name of paths) {
    const bytes = await readFile(resolve(base, root, name));
    hash.update(name).update(bytes);
    await mkdir(resolve(dist, name, '..'), {recursive: true});
    await writeFile(resolve(dist, name), bytes);
  }
}
const shell = ['./', ...assets.flatMap(([, paths]) => paths.filter(name => name !== 'index.html' && !name.startsWith('help-media/')).map(name => './' + name))];
await writeFile(resolve(dist, 'sw.js'), sw.replace('__BUILD__', hash.digest('hex').slice(0, 16)).replace('__ASSETS__', JSON.stringify(shell)));
await cp(resolve(base, 'web/_headers'), resolve(dist, '_headers'));

await cp(resolve(base, 'web/video-worker.mjs'), resolve(dist, '_worker.js'));
await writeFile(resolve(dist, '_routes.json'), JSON.stringify({version:1,include:['/api/video/*'],exclude:[]}));
