import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const restore = path.join(root, 'scripts', 'restore-workspace.mjs');
const verify = path.join(root, 'scripts', 'verify-workspace-seed.mjs');

test('workspace seed contains required files and a non-destructive restore script', () => {
  const result = spawnSync(process.execPath, [verify], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /PASS:/);
});

test('restore creates missing files and preserves existing owner files', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'openclaw-seed-'));
  try {
    const target = path.join(temp, 'workspace');
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, 'SOUL.md'), 'owner-custom-soul\n');
    const result = spawnSync(process.execPath, [restore, '--target', target], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(path.join(target, 'SOUL.md'), 'utf8'), 'owner-custom-soul\n');
    assert.match(result.stdout, /PRESERVE SOUL.md/);
    assert.match(result.stdout, /CREATE AGENTS.md/);
    assert.ok((await readFile(path.join(target, 'MEMORY.md'), 'utf8')).includes('Public workspace memory boundary'));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('dry-run does not create target directory', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'openclaw-seed-dry-'));
  try {
    const target = path.join(temp, 'not-created');
    const result = spawnSync(process.execPath, [restore, '--target', target, '--dry-run'], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    await assert.rejects(access(target));
    assert.match(result.stdout, /WOULD_CREATE AGENTS.md/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
