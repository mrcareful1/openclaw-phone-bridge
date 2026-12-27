#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = path.join(root, 'workspace', 'mrcareful');
const required = [
  'AGENTS.md', 'SOUL.md', 'IDENTITY.md', 'USER.md', 'MEMORY.md', 'README.md',
  'knowledge/stemcell-wellness.md', 'knowledge/messaging-workflow.md',
];
for (const rel of required) {
  const file = path.join(workspace, rel);
  const info = await stat(file);
  if (!info.isFile() || (await readFile(file, 'utf8')).trim().length < 20) {
    throw new Error(`Invalid or empty workspace file: ${rel}`);
  }
}
const restore = await readFile(path.join(root, 'scripts', 'restore-workspace.mjs'), 'utf8');
if (!restore.includes('errorOnExist: true') || !restore.includes('force: false')) {
  throw new Error('Restore script must refuse overwrites.');
}
if (restore.includes('rm(') || restore.includes('unlink(')) {
  throw new Error('Restore script must not delete files.');
}
for (const retired of ['HEARTBEAT.md', 'TOOLS.md']) {
  try {
    await stat(path.join(workspace, retired));
    throw new Error(`Retired OpenClaw workspace file must not be present: ${retired}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
console.log(`PASS: ${required.length} supported workspace files; retired files excluded; restore is non-destructive.`);
