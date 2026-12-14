const { open, lstat } = require('node:fs/promises');
const { isAbsolute, extname } = require('node:path');
const { createHash } = require('node:crypto');
const { MAX_FILE_BYTES, CHUNK_BYTES } = require('./backup-files.cjs');

const valid = ref => ref && Number.isSafeInteger(ref.size) && ref.size > 0 && ref.size <= MAX_FILE_BYTES &&
  typeof ref.hash === 'string' && /^[a-f0-9]{64}$/.test(ref.hash);
const local = path => typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}/.test(path) &&
  /^\.(pdf|epub|mobi|azw3|txt|md|markdown)$/i.test(extname(path));

// Only the isolated preload supplies the path of an actual user-selected File.
// Seal it with the identity of the exact bytes the user read.
function createLinkedFiles({ safeStorage, readAttachment }) {
  async function checked(path, ref, includeBytes) {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) return { issue: 'missing' };
    if (info.size !== ref.size) return { issue: 'changed' };
    const handle = await open(path, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== ref.size) return { issue: 'changed' };
      const hash = createHash('sha256');
      const buffer = new Uint8Array(includeBytes ? ref.size : Math.min(ref.size, CHUNK_BYTES));
      let offset = 0;
      while (offset < ref.size) {
        const start = includeBytes ? offset : 0;
        const { bytesRead } = await handle.read(buffer, start, Math.min(CHUNK_BYTES, ref.size - offset), offset);
        if (!bytesRead) return { issue: 'changed' };
        hash.update(buffer.subarray(start, start + bytesRead));
        offset += bytesRead;
      }
      if (hash.digest('hex') !== ref.hash || (await handle.stat()).size !== ref.size) return { issue: 'changed' };
      return includeBytes ? { bytes: buffer } : {};
    } finally { await handle.close(); }
  }
  const bind = async input => {
    try {
      if (!valid(input) || !local(input.path) || !safeStorage?.isEncryptionAvailable() ||
          safeStorage.getSelectedStorageBackend?.() === 'basic_text') return null;
      if ((await checked(input.path, input, false)).issue) return null;
      const { path, hash, size } = input;
      return safeStorage.encryptString(JSON.stringify({ localDocument: 1, path, hash, size })).toString('base64');
    } catch { return null; }
  };
  const read = async ref => {
    if (!valid(ref)) return { issue: 'missing' };
    let issue = 'missing';
    try {
      if (typeof ref.token !== 'string' || ref.token.length > 512 * 1024) throw Error();
      const signed = JSON.parse(safeStorage.decryptString(Buffer.from(ref.token, 'base64')));
      if (signed.localDocument !== 1 || !local(signed.path) || signed.hash !== ref.hash || signed.size !== ref.size) throw Error();
      const result = await checked(signed.path, ref, true);
      if (result.bytes) return result;
      issue = result.issue;
    } catch { /* A drive may be disconnected or the file may have moved. */ }
    // Never return bytes from a replacement file, even if it has the same name and length.
    try { return { issue, bytes: await readAttachment({ hash: ref.hash, size: ref.size }) }; }
    catch { return { issue }; }
  };
  return { bind, read };
}
module.exports = { createLinkedFiles };
