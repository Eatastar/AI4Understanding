// Run on Windows after a clean desktop build. Only the built web UI and
// distribution notices are reused. Never point the packager at a profile.
import {build} from 'esbuild';
import {mkdir,cp,copyFile,readFile,writeFile,realpath,stat} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const [stageArg,nodeArg,dest]=process.argv.slice(2);
if(process.platform!=='win32'||!stageArg||!nodeArg||!dest) throw Error('Usage: node scripts/package-local-reader.mjs <clean desktop app stage> <verified OpenJS Windows Node distribution folder> <new output directory>');
const stage=await realpath(stageArg),vendor=await realpath(nodeArg),out=resolve(dest),app=join(out,'app'),node=join(vendor,'node.exe');
const meta=JSON.parse(await readFile(join(root,'package.json'),'utf8')),staged=JSON.parse(await readFile(join(stage,'package.json'),'utf8'));
if(staged.desktopDistribution!==true||staged.version!==meta.version||staged.buildId!==meta.buildId) throw Error('The renderer must come from the matching clean desktop build.');
const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const signingEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='psmodulepath'));
execFileSync(ps,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; $s=Get-AuthenticodeSignature -LiteralPath $env:AI4U_VENDOR_NODE; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(^|, )O=OpenJS Foundation(,|$)'){exit 1}"],{env:{...signingEnv,PSModulePath:join(dirname(ps),'Modules'),AI4U_VENDOR_NODE:node}});
const major=Number(execFileSync(node,['-p',"process.versions.node.split('.')[0]"],{encoding:'utf8'}).trim());
if(!Number.isInteger(major)||major<22) throw Error('Node 22+ required.');
await stat(join(stage,'dist','index.html'));
await mkdir(out); // Refuse to overlay an existing distribution or data folder.
await mkdir(app); await mkdir(join(out,'runtime'));
await cp(join(stage,'dist'),join(app,'dist'),{recursive:true});
for(const name of ['backup-store','backup-files','backup-stream','backup-legacy','wiki-store','knowledge-store','profile-store'])
  await copyFile(join(root,'desktop',name+'.cjs'),join(app,name+'.cjs'));
for(const [source,target] of [['server/local-reader.cjs','app/local-reader.cjs'],['scripts/open-local-reader.cjs','app/open-local-reader.cjs'],['scripts/local-reader-browser.js','app/browser-bridge.js'],['desktop/icon.ico','AI4U.ico']])
  await copyFile(join(root,source),join(out,target));
await copyFile(join(root,'../../LICENSE'),join(out,'LICENSE')); await copyFile(join(stage,'THIRD-PARTY-NOTICES.txt'),join(out,'THIRD-PARTY-NOTICES.txt'));
await copyFile(node,join(out,'runtime/node.exe')); await copyFile(join(vendor,'LICENSE'),join(out,'runtime/LICENSE'));
await writeFile(join(app,'reader-version.json'),JSON.stringify({version:meta.version}));
await build({entryPoints:[join(root,'server/app.mjs')],bundle:true,minify:true,legalComments:'eof',platform:'node',format:'cjs',target:'node22',outfile:join(app,'server.cjs')});
await build({entryPoints:[join(root,'scripts/local-reader-copy.ts')],bundle:true,minify:true,legalComments:'eof',platform:'browser',target:'chrome125',format:'esm',outfile:join(app,'restore.js'),define:{__APP_VERSION__:JSON.stringify(meta.version),'import.meta.env.DEV':'false'}});
await writeFile(join(out,'打开 AI4Understanding.cmd'),'@echo off\r\nsetlocal\r\n"%~dp0runtime\\node.exe" "%~dp0app\\open-local-reader.cjs"\r\nif errorlevel 1 pause\r\n');
