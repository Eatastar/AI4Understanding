import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = 'outputs/client/';
const demoImageHashes = new Map([
  ['docs/images/read-and-ask-en.gif', 'e0878c1980e43c2f7d94cbda634df02f3602be096f42287905ead2e05c712d01'],
  ['docs/images/controller-select-en.gif', 'f662dde1f990dfad209c34e5434d1227132a29c81f4c3084aa4540d577d6a2af'],
  ['docs/images/controller-peek-en.gif', '01739bbcbde2802a5f7ecfad72ff84a45586791c39c452cc5cd06bcdbf210008'],
  ['docs/images/split-view-en.gif', 'c6eae60dd7da600f05801b30dffda8ee2a853b88e7449642ee784c99ab2dfed3'],
  ['docs/images/wiki-from-notes-en.gif', '52988f9182bc67d52219244c506562c5fc9112874f2b78536611dc3cab0f4d23'],
  ['docs/images/annotation-qa.png', '9600c81fd1d4ccfc6051d4079e55a2e09b56a48cb978025977c1d8653fe13ba9'],
  ['docs/images/reference-annotations.png', 'ab60c8d84c383c4b97d3401cc3cd6d5f5f9fb84b5965730cf8141f8772537914'],
  ['docs/images/side-by-side-discussion.png', '725145791556aaea2d0ab597757c4907dea8e8534855ce0ff04732f393121ce8'],
  ['docs/images/quick-translation.png', '273137f888e4497aa9321debb7224421dd778df76da7f96b2529f686c3318f21'],
  ['docs/images/ai4u-workbench99-en.png', 'be41d8d7dded30f054c8c503b86f4d80a3be7fbf71e8d7ba62ac506bdaebbc0b'],
  ['docs/images/ai4u-reader99-en.png', '9f9ebeceaa6e8b3b21c59ae6ab4c71604fc555f3cb2b2c83ca253a5a7fc7d086'],
  ['docs/images/ai4u-wiki99-en.png', '46fb08e8c19be0a28cace5372391a8f64c881d270061444f8c94f133341f476c'],
]);
const demoImages = new Set(demoImageHashes.keys());
const staticFiles = [
  '.github/workflows/rust-previews.yml', 'tools/rust-preview.py', 'tools/rust-smoke.js',
  'native/Cargo.toml', 'native/Cargo.lock', 'native/build.rs', 'native/bridge.js', 'native/lab.rc', 'native/README.md',
  'native/voice/recognize.rs',
  '.gitignore', '.gitattributes', 'README.md', 'AGENTS.md', 'LICENSE', 'tools/source-audit.mjs',
  'docs/PROJECT.md', 'docs/ROADMAP.md', 'docs/REPOSITORY_POLICY.md', 'docs/CHANGELOG.md',
  'docs/PRIVACY.md', 'docs/RELEASE_NOTES.md', 'docs/THIRD_PARTY.md', 'docs/OPEN_SOURCE_RELEASE.md', 'docs/ATTRIBUTION.md',
  'docs/UPDATING.md', 'docs/PERFORMANCE.md',
  'native/assets/icon.png', 'native/assets/icon.ico', ...demoImages,
  ...['backup-files', 'backup-legacy', 'backup-store', 'backup-stream', 'knowledge-store', 'profile-store', 'wiki-store']
    .map(name => app + 'server/storage/' + name + '.cjs'),
  ...['epub.js', 'mobi.js', 'epubcfi.js', 'vendor/zip.js', 'vendor/fflate.js', 'vendor/zip-LICENSE', 'vendor/fflate-LICENSE', 'LICENSE', 'ORIGIN.json'].map(name => app + 'vendor/foliate-js/' + name),
  ...['.gitignore', '.gitattributes', '.env.example', 'README.md', 'package.json', 'pnpm-lock.yaml',
    'pnpm-workspace.yaml', 'index.html', 'tsconfig.json', 'vite.config.ts', '启动客户端.cmd', '停止客户端.cmd',
    'server/local-reader.cjs', 'scripts/local-reader-browser.js', 'scripts/open-local-reader.cjs',
    'public/assets/ai4u-logo.svg', 'shared/reader-budget.d.mts'].map(name => app + name),
];
const directories = new Map([
  ['native/src', new Set(['.rs', '.c', '.m', '.h'])],
  [app + 'src', new Set(['.ts', '.tsx', '.css'])],
  [app + 'server', new Set(['.mjs'])],
  [app + 'shared', new Set(['.mjs'])],
  [app + 'scripts', new Set(['.mjs', '.ts', '.py'])],
  [app + 'tests', new Set(['.ts'])],
]);
const binaryFiles = new Set(['native/assets/icon.png', 'native/assets/icon.ico', ...demoImages]);
const slash = path => path.split(sep).join('/');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const gitHash = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// Allow only reviewed screen recordings with a palette, graphic controls,
// frame data and the standard loop marker. No comments or extra payload.
function validRecording(bytes) {
  if (bytes.length < 32 || bytes.length > 2_000_000 || bytes.toString('latin1', 0, 6) !== 'GIF89a') return false;
  const width = bytes.readUInt16LE(6), height = bytes.readUInt16LE(8);
  if (width !== 1136 || height !== 676) return false;
  const palette = packed => (packed & 128) ? 6 << (packed & 7) : 0;
  let offset = 13 + palette(bytes[10]), frames = 0, loop = false, control = false;
  while (offset < bytes.length) {
    const type = bytes[offset++];
    if (type === 0x3b) return offset === bytes.length && loop && !control && frames > 1;
    if (type === 0x21) {
      const label = bytes[offset++];
      if (label === 0xf9 && !control && bytes[offset] === 4 && bytes[offset + 5] === 0) {
        control = true;
        offset += 6;
      } else if (label === 0xff && !loop && !frames && !control &&
          bytes.toString('latin1', offset, offset + 17) === '\x0bNETSCAPE2.0\x03\x01\x00\x00\x00') {
        loop = true;
        offset += 17;
      } else return false;
      continue;
    }
    if (type !== 0x2c || !control || offset + 10 > bytes.length) return false;
    const w = bytes.readUInt16LE(offset + 4), h = bytes.readUInt16LE(offset + 6);
    if (!w || !h || bytes.readUInt16LE(offset) + w > width || bytes.readUInt16LE(offset + 2) + h > height) return false;
    offset += 9 + palette(bytes[offset + 8]);
    const codeSize = bytes[offset++];
    if (!codeSize || codeSize > 8 || !bytes[offset]) return false;
    while (bytes[offset]) offset += bytes[offset] + 1;
    if (bytes[offset++] !== 0) return false;
    frames++;
    control = false;
  }
  return false;
}

function screenshotFindings(path, bytes, expected = demoImageHashes.get(path)) {
  const failures = [];
  if (hash(bytes) !== expected) failures.push({ path, kind: 'unreviewed-public-screenshot' });
  if (path.endsWith('.gif')) {
    if (!validRecording(bytes)) failures.push({ path, kind: 'invalid-public-recording-gif' });
    return failures;
  }
  let valid = bytes.length > 32 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  let offset = 8, header = false, data = false, end = false;
  while (valid && offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    if (!['IHDR', 'IDAT', 'IEND'].includes(type) || offset + length + 12 > bytes.length || end) { valid = false; break; }
    if (type === 'IHDR') {
      if (header || offset !== 8 || length !== 13) { valid = false; break; }
      const width = bytes.readUInt32BE(offset + 8), height = bytes.readUInt32BE(offset + 12);
      valid = width >= 500 && width <= 2400 && height >= 250 && height <= 1800;
      header = true;
    } else if (type === 'IDAT') { if (!header) valid = false; data = true; }
    else { if (length !== 0) valid = false; end = true; }
    offset += length + 12;
  }
  if (!valid || !header || !data || !end || offset !== bytes.length) failures.push({ path, kind: 'invalid-public-screenshot-png' });
  return failures;
}

function allowedPath(path) {
  if (path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) return false;
  if (/(^|\/)(node_modules|dist|runtime|logs|IndexedDB|Local Storage|Session Storage|databases|Session|Backups)(\/|$)/i.test(path)) return false;
  if (/(^|\/)\.env(?:\..+)?$/i.test(path) && path !== app + '.env.example') return false;
  if (/\.(?:pdf|docx|xlsx|pptx|exe|dll|asar|zip|7z|db|sqlite3?|ldb|log|jsonl|tsbuildinfo)$/i.test(path)) return false;
  if (/(^|\/)(?:model-profiles|credentials|secrets)(?:\.|$)/i.test(path) || /(?:备份|backup).*\.json$/i.test(path)) return false;
  if (staticFiles.includes(path)) return true;
  for (const [directory, extensions] of directories) {
    if (path.startsWith(directory + '/') && extensions.has(extname(path))) {
      return true;
    }
  }
  return false;
}

function contentFindings(path, text) {
  const failures = [], fixtures = [];
  const record = (index, kind) => failures.push({ path, line: text.slice(0, index).split('\n').length, kind });
  const sensitive = [
    ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
    ['provider-key', /\b(?:sk-(?:(?:proj|svcacct|ant-api\d+)-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[A-Za-z0-9_-]{30,})\b/g],
    ['private-user-path', /\b[A-Za-z]:[\\/]Users[\\/](?!(?:Public|Default)(?:[\\/]|\b))[^\\/\s"'`]+/g],
    ['chat-transcript', /<(?:send_user_message_question_reply|external_codex_apps_open_page)>/g],
  ];
  for (const [kind, pattern] of sensitive) for (const match of text.matchAll(pattern)) record(match.index, kind);
  const literals = /\b(?:apiKey|api_key|AI_API_KEY|accessToken|access_token|authorization|password)\b\s*[=:]\s*['"`]([^'"`\r\n]+)['"`]/gi;
  for (const match of text.matchAll(literals)) {
    const value = match[1].trim();
    if (!value || value === 'Bearer' || /\$\{|\\/.test(value)) continue;
    const test = path.startsWith(app + 'tests/');
    const clearlySynthetic = /test|fake|dummy|fixture|example|synthetic|mock|qa[-_]|never|not[-_]|in[-_]memory|alpha|beta|first|second/i.test(value);
    if (test && (clearlySynthetic || value.length <= 18)) fixtures.push({ path, line: text.slice(0, match.index).split('\n').length });
    else record(match.index, 'credential-literal');
  }
  if (path === app + '.env.example') {
    for (const [index, line] of text.split('\n').entries()) {
      if (/^\s*(?:AI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|DEEPSEEK_API_KEY)\s*=\s*\S/.test(line)) failures.push({ path, line: index + 1, kind: 'nonempty-template-key' });
    }
  }
  return { failures, fixtures };
}

if (process.argv.includes('--self-test')) {
  for (const path of ['work/backup.json', app + 'runtime/server.json', app + '.env', app + '.env.local', app + 'src/credentials.json', 'outputs/windows/LearnSomething.exe', 'docs/paper.pdf', 'docs/readme-private.json', 'native/assets/photo.png', app + 'desktop/main.cjs', app + 'server/storage/private.cjs', app + 'desktop/Backups/1234567890000.json', app + 'src/Backups/notes.ts']) assert.equal(allowedPath(path), false, path);
  for (const path of ['README.md', 'AGENTS.md', 'LICENSE', 'docs/PRIVACY.md', 'docs/THIRD_PARTY.md', 'docs/OPEN_SOURCE_RELEASE.md', app + '.env.example', app + 'src/App.tsx', 'native/assets/icon.png', 'native/assets/icon.ico', app + 'server/storage/wiki-store.cjs', app + 'tests/domain.test.ts']) assert.equal(allowedPath(path), true, path);
  const credential = ['api', 'Key'].join('') + ' = ' + JSON.stringify('a'.repeat(40));
  assert.ok(contentFindings(app + 'src/unsafe.ts', credential).failures.length);
  const key = ['sk', 'proj', 'a'.repeat(60)].join('-');
  assert.ok(contentFindings(app + 'src/unsafe.ts', JSON.stringify(key)).failures.some(item => item.kind === 'provider-key'));
  assert.ok(contentFindings(app + '.env.example', ['AI_API', 'KEY'].join('_') + '=value').failures.length);
  assert.equal(contentFindings(app + 'tests/demo.test.ts', ['api', 'Key'].join('') + " = 'fake-test-key'").failures.length, 0);
  for (const path of demoImages) assert.equal(allowedPath(path), true, path);
  for (const path of ['docs/images/personal-reading.png', 'docs/images/unreviewed.svg', 'docs/images/actual-paper.pdf']) assert.equal(allowedPath(path), false, path);
  const chunk = (type, data = Buffer.alloc(0)) => { const buffer = Buffer.alloc(data.length + 12); buffer.writeUInt32BE(data.length); buffer.write(type, 4); data.copy(buffer, 8); return buffer; };
  const png = (width = 800, height = 600, extra = []) => { const size = Buffer.alloc(13); size.writeUInt32BE(width); size.writeUInt32BE(height, 4); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', size), ...extra, chunk('IDAT'), chunk('IEND')]); };
  const good = png();
  assert.equal(screenshotFindings('synthetic-screenshot', good, hash(good)).length, 0);
  assert.ok(screenshotFindings('synthetic-screenshot', good, 'unreviewed').length);
  for (const bytes of [Buffer.alloc(0), good.subarray(0, -12), png(800, 600, [chunk('tEXt')]), png(800, 600, [chunk('iTXt')]), png(800, 600, [chunk('eXIf')]), png(80), png(2401), Buffer.concat([good.subarray(0, 33), good.subarray(-12)])]) assert.ok(screenshotFindings('synthetic-screenshot', bytes, hash(bytes)).length);
  const recording = await readFile(join(root, 'docs/images/read-and-ask-en.gif'));
  assert.ok(validRecording(recording));
  assert.ok(!validRecording(recording.subarray(0, -1)));
  assert.ok(!validRecording(Buffer.concat([recording, Buffer.from('extra')])));
  assert.ok(!validRecording(Buffer.concat([recording.subarray(0, -1), Buffer.from([0x21,0xfe,1,65,0,0x3b])])));
  assert.ok(screenshotFindings('unreviewed.gif', recording).length);
  assert.equal(allowedPath('docs/images/private.gif'), false);
  console.log(JSON.stringify({ passed: true, checks: 48 }));
  process.exit(0);
}

const realRoot = await realpath(root);
async function inside(path) {
  const absolute = resolve(root, path);
  const info = await lstat(absolute);
  if (info.isSymbolicLink()) throw new Error('Source links require manual review: ' + path);
  const actual = await realpath(absolute);
  if (!actual.startsWith(realRoot + sep)) throw new Error('Source path escaped repository');
  return info;
}
async function walk(directory) {
  await inside(directory);
  const result = [];
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = directory + '/' + entry.name;
    if (entry.isSymbolicLink()) throw new Error('Source links require manual review: ' + path);
    if (entry.isDirectory()) result.push(...await walk(path));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

const paths = [...staticFiles];
for (const directory of directories.keys()) paths.push(...await walk(directory));
const failures = [], fixtures = [], files = [];
for (const path of [...new Set(paths)].sort()) {
  if (!allowedPath(path)) { failures.push({ path, kind: 'unapproved-file' }); continue; }
  if (!(await inside(path)).isFile()) throw new Error('Expected source file: ' + path);
  const original = await readFile(join(root, path));
  const binary = binaryFiles.has(path);
  if (demoImages.has(path)) failures.push(...screenshotFindings(path, original));
  const content = binary ? original.toString('base64') : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original).replace(/\r\n?/g, '\n');
  const bytes = binary ? original : Buffer.from(content, 'utf8');
  if (!binary) {
    const scan = contentFindings(path, content);
    failures.push(...scan.failures); fixtures.push(...scan.fixtures);
  }
  files.push({ path, binary, bytes: bytes.length, sourceSha256: hash(original), sha256: hash(bytes), gitSha: gitHash(bytes), content });
}
if (failures.length) {
  console.error(JSON.stringify({ passed: false, findings: failures }, null, 2));
  process.exit(1);
}
const pkg = JSON.parse(await readFile(join(root, app, 'package.json'), 'utf8'));
const nativeVersion = (await readFile(join(root, 'native/Cargo.toml'), 'utf8')).match(/^version = "([^"]+)"$/m)?.[1];
assert.equal(pkg.version, nativeVersion, 'The reader and Rust package versions must agree');
const manifest = { checkedAt: new Date().toISOString(), version: pkg.version, files, fixtures, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0) };
await mkdir(join(root, 'work'), { recursive: true });
await writeFile(join(root, 'work/github-publish-manifest.json'), JSON.stringify(manifest));
await writeFile(join(root, 'work/github-allowlist.txt'), files.map(file => file.path).join('\n') + '\n');
console.log(JSON.stringify({ passed: true, files: files.length, textFiles: files.filter(file => !file.binary).length, binaryFiles: files.filter(file => file.binary).map(file => ({ path: file.path, bytes: file.bytes })), totalBytes: manifest.totalBytes, syntheticTestCredentialReferences: fixtures.length, excluded: ['personal data', 'credentials', 'runtime', 'backups', 'papers', 'generated assets', 'application packages'] }, null, 2));
