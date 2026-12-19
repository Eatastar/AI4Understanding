// Run on Windows with the shared UI from tools/rust-preview.py share. Only the built web UI and
// distribution notices are reused. Never point the packager at a profile.
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {mkdir,copyFile,readFile,writeFile,realpath,lstat} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const [stageArg,nodeArg,dest]=process.argv.slice(2);
if(process.platform!=='win32'||!stageArg||!nodeArg||!dest) throw Error('Usage: node scripts/package-local-reader.mjs <verified shared UI directory> <verified OpenJS Windows Node distribution folder> <new output directory>');
const stage=await realpath(stageArg),vendor=await realpath(nodeArg),out=resolve(dest),app=join(out,'app'),node=join(vendor,'node.exe');
const meta=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const manifest=JSON.parse(await readFile(join(stage,'manifest.json'),'utf8'));
if(!manifest['dist/index.html']||!manifest['UI-NOTICES.txt']) throw Error('Incomplete shared UI');
for(const [name,digest] of Object.entries(manifest)){
  if(!/^(?:LICENSE|UI-NOTICES\.txt|dist\/(?:index\.html|(?:assets|pdfjs|ebook)\/[\w\-./@]+))$/.test(name)||name.split('/').includes('..')) throw Error('Unexpected shared UI file');
  const path=join(stage,name);
  if(!(await lstat(path)).isFile()||await realpath(path)!==path||createHash('sha256').update(await readFile(path)).digest('hex')!==digest) throw Error('Invalid shared UI payload');
}
const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const signingEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='psmodulepath'));
execFileSync(ps,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; $s=Get-AuthenticodeSignature -LiteralPath $env:AI4U_VENDOR_NODE; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(^|, )O=OpenJS Foundation(,|$)'){exit 1}"],{env:{...signingEnv,PSModulePath:join(dirname(ps),'Modules'),AI4U_VENDOR_NODE:node}});
const major=Number(execFileSync(node,['-p',"process.versions.node.split('.')[0]"],{encoding:'utf8'}).trim());
if(!Number.isInteger(major)||major<22) throw Error('Node 22+ required.');
await mkdir(out); // Refuse to overlay an existing distribution or data folder.
await mkdir(app); await mkdir(join(out,'runtime'));
for(const name of Object.keys(manifest).filter(name=>name.startsWith('dist/'))){
  await mkdir(dirname(join(app,name)),{recursive:true});
  await copyFile(join(stage,name),join(app,name));
}
for(const name of ['backup-store','backup-files','backup-stream','backup-legacy','wiki-store','knowledge-store','profile-store'])
  await copyFile(join(root,'server/storage',name+'.cjs'),join(app,name+'.cjs'));
for(const [source,target] of [['server/local-reader.cjs','app/local-reader.cjs'],['scripts/open-local-reader.cjs','app/open-local-reader.cjs'],['scripts/local-reader-browser.js','app/browser-bridge.js'],['../../native/assets/icon.ico','AI4U.ico']])
  await copyFile(join(root,source),join(out,target));
await copyFile(join(root,'../../LICENSE'),join(out,'LICENSE')); await copyFile(join(stage,'UI-NOTICES.txt'),join(out,'THIRD-PARTY-NOTICES.txt'));
await copyFile(node,join(out,'runtime/node.exe')); await copyFile(join(vendor,'LICENSE'),join(out,'runtime/LICENSE'));
await writeFile(join(app,'reader-version.json'),JSON.stringify({version:meta.version}));
await build({entryPoints:[join(root,'server/app.mjs')],bundle:true,minify:true,legalComments:'eof',platform:'node',format:'cjs',target:'node22',outfile:join(app,'server.cjs')});
await build({entryPoints:[join(root,'scripts/local-reader-copy.ts')],bundle:true,minify:true,legalComments:'eof',platform:'browser',target:'chrome125',format:'esm',outfile:join(app,'restore.js'),define:{__APP_VERSION__:JSON.stringify(meta.version),'import.meta.env.DEV':'false'}});
await writeFile(join(out,'打开 AI4Understanding.cmd'),'@echo off\r\nsetlocal\r\n"%~dp0runtime\\node.exe" "%~dp0app\\open-local-reader.cjs"\r\nif errorlevel 1 pause\r\n');
