import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createProfileStore } = require('../server/storage/profile-store.cjs');
const snapshot = { mode: 'api', activeProfileId: 'one', profiles: [{ id: 'one', name: '我的模型', apiFormat: 'openai-chat', baseURL: 'https://provider.example/v1', model: 'model-one', systemPrompt: '用中文解释', apiKey: 'private-key-only-for-test' }] };

function fixture() {
  const root = fileURLToPath(new URL('../../../work/profile-store-tests/', import.meta.url));
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, 'margin-profile-store-'));
  return { directory, filePath: join(directory, 'profiles.json'), close: () => rmSync(directory, { recursive: true, force: true }) };
}

test('web connections persist metadata but never keys or key-dependent flags', () => {
  const file = fixture();
  try {
    const store = createProfileStore({ filePath: file.filePath });
    store.save({ ...snapshot, profiles: [{ ...snapshot.profiles[0], webSearchVerifiedAt: 123, extra: 'unknown-field' }] });
    assert.equal(store.persistence, 'configuration');
    assert.doesNotMatch(readFileSync(file.filePath, 'utf8'), /private-key-only-for-test|encryptedApiKey|"apiKey"|webSearchVerifiedAt|unknown-field/);
    const reopened = createProfileStore({ filePath: file.filePath }).load();
    assert.deepEqual(reopened.profiles, [{ ...snapshot.profiles[0], apiKey: '' }]);
  } finally { file.close(); }
});

test('a damaged file or a key from a different account stays untouched and cannot be silently overwritten', () => {
  const file = fixture();
  try {
    writeFileSync(file.filePath, JSON.stringify({ schemaVersion: 1, profiles: [{ encryptedApiKey: 'fixture' }] }));
    const original = readFileSync(file.filePath, 'utf8');
    const unavailable = createProfileStore({ filePath: file.filePath });
    assert.equal(unavailable.load(), null);
    assert.ok(unavailable.warning);
    assert.throws(() => unavailable.save(snapshot));
    assert.equal(readFileSync(file.filePath, 'utf8'), original);
    writeFileSync(file.filePath, '{bad json');
    const broken = createProfileStore({ filePath: file.filePath });
    assert.equal(broken.load(), null);
    assert.throws(() => broken.save(snapshot));
    assert.equal(readFileSync(file.filePath, 'utf8'), '{bad json');
  } finally { file.close(); }
});
