const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const root=__dirname,manifestPath=path.join(root,'extension','manifest.json');
for(const name of ['core.py','host.py','desktop.py','sync_projection.py','image_export.py']){
  if(!fs.existsSync(path.join(root,'native',name)))throw new Error('Missing required native module: '+name);
}
const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
if(!manifest.key){const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});manifest.key=publicKey.export({type:'spki',format:'der'}).toString('base64');}
fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');
const hash=crypto.createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest().subarray(0,16);
const id=[...hash].map(v=>String.fromCharCode(97+(v>>4))+String.fromCharCode(97+(v&15))).join('');
fs.writeFileSync(path.join(root,'extension-id.txt'),id+'\n');
const work=process.env.X_LIBRARY_BUILD?path.resolve(process.env.X_LIBRARY_BUILD):path.join(root,'.build'),dist=path.join(work,'dist');fs.mkdirSync(work,{recursive:true});
const python=process.env.X_LIBRARY_PYTHON||'python';
const result=cp.spawnSync(python,['-m','PyInstaller','--noconfirm','--onedir','--windowed','--name','XLibrary','--icon',path.join(root,'icon.ico'),'--distpath',dist,'--workpath',path.join(work,'cache'),'--specpath',work,'--paths',path.join(root,'native'),path.join(root,'native','host.py')],{stdio:'inherit',cwd:root});
if(result.status!==0)process.exit(result.status||1);
const destination=path.join(root,'app');fs.mkdirSync(destination,{recursive:true});
function copyTree(from,to){fs.mkdirSync(to,{recursive:true});for(const name of fs.readdirSync(from)){const a=path.join(from,name),b=path.join(to,name);if(fs.statSync(a).isDirectory())copyTree(a,b);else fs.copyFileSync(a,b);}}
copyTree(path.join(dist,'XLibrary','_internal'),path.join(destination,'_internal'));
fs.copyFileSync(path.join(dist,'XLibrary','XLibrary.exe'),path.join(destination,'X保存庫.exe'));
console.log(JSON.stringify({extension_id:id,executable:path.join(destination,'X保存庫.exe')}));
