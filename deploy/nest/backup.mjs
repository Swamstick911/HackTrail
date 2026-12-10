// Nightly backup of the HackTrail platform databases. Run from the repository with the
// same .env as the server: node --env-file-if-exists=.env deploy/nest/backup.mjs
// Uses SQLite's online backup, so the server keeps running and the copy is consistent.
import { DatabaseSync, backup } from 'node:sqlite';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const source = resolve(process.env.HACKTRAIL_PLATFORM_DATA_DIR ?? '.hacktrail-platform');
const root = resolve(process.env.HACKTRAIL_BACKUP_DIR ?? join(homedir(), 'hacktrail-backups'));
const keep = Number(process.env.HACKTRAIL_BACKUP_KEEP ?? 14);
const stamp = new Date().toISOString().slice(0, 16).replace(':', '');
const target = join(root, stamp);
const partial = target + '.partial';

mkdirSync(root, { recursive: true, mode: 0o700 });
chmodSync(root, 0o700);
rmSync(partial, { recursive: true, force: true });
mkdirSync(partial, { mode: 0o700 });

for (const name of ['auth.sqlite', 'activity.sqlite']) {
  const from = join(source, name);
  if (!existsSync(from)) throw new Error(`Missing ${from}`);
  const database = new DatabaseSync(from, { readOnly: true });
  try {
    await backup(database, join(partial, name));
  } finally {
    database.close();
  }
  // A standalone copy: switch it out of WAL mode so it is one self-contained file.
  const copy = new DatabaseSync(join(partial, name));
  copy.exec('PRAGMA journal_mode = DELETE');
  const result = copy.prepare('PRAGMA integrity_check').get();
  copy.close();
  if (result?.integrity_check !== 'ok')
    throw new Error(`${name} backup failed its integrity check`);
  chmodSync(join(partial, name), 0o600);
}
// The auth secret (in .env or the generated auth.secret) is needed to restore working sessions.
for (const [from, name] of [
  ['.env', 'env'],
  [join(source, 'auth.secret'), 'auth.secret'],
]) {
  if (!existsSync(from)) continue;
  copyFileSync(from, join(partial, name));
  chmodSync(join(partial, name), 0o600);
}
rmSync(target, { recursive: true, force: true });
renameSync(partial, target);

const old = readdirSync(root)
  .filter((name) => /^\d{4}-\d{2}-\d{2}T\d{4}$/.test(name))
  .sort()
  .slice(0, -keep);
for (const name of old) rmSync(join(root, name), { recursive: true, force: true });
console.log(`Backed up to ${target}; kept the newest ${keep}, removed ${old.length}.`);
