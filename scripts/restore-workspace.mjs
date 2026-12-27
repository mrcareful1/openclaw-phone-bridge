#!/usr/bin/env node
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'workspace', 'mrcareful');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const targetArg = args.find((arg, i) => args[i - 1] === '--target');
if (args.includes('--target') && !targetArg) {
  console.error('Missing path after --target');
  process.exit(2);
}
const target = path.resolve(targetArg || path.join(os.homedir(), '.openclaw', 'workspace', 'mrcareful'));

async function walk(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await walk(path.join(dir, entry.name), rel));
    else if (entry.isFile()) result.push(rel);
  }
  return result;
}

const files = await walk(source);
let created = 0;
let preserved = 0;
if (!dryRun) await mkdir(target, { recursive: true });

for (const rel of files) {
  const from = path.join(source, rel);
  const to = path.join(target, rel);
  let exists = false;
  try { await stat(to); exists = true; } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (exists) {
    preserved++;
    console.log(`PRESERVE ${rel}`);
    continue;
  }
  console.log(`${dryRun ? 'WOULD_CREATE' : 'CREATE'} ${rel}`);
  if (!dryRun) {
    await mkdir(path.dirname(to), { recursive: true });
    await cp(from, to, { errorOnExist: true, force: false });
  }
  created++;
}
console.log(JSON.stringify({ target, dryRun, created, preserved, total: files.length }, null, 2));
