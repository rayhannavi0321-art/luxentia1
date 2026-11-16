import { chmod, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDir = path.resolve(root, '.local-backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = path.join(backupDir, `luxentia-local-d1-${stamp}.sql`);
const wrangler = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler');

await mkdir(backupDir, { recursive: true, mode: 0o700 });
await chmod(backupDir, 0o700);
const result = spawnSync(wrangler, [
  'd1', 'export', 'DB', '--local', '--config', path.join(root, 'wrangler.local.jsonc'), '--output', output,
], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
await chmod(output, 0o600);
console.log(`Local-only D1 backup written to ${output}`);
console.log('This file may contain personal inquiry data. Keep it private, outside version control, and test restores before relying on it.');
