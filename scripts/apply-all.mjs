#!/usr/bin/env node
/**
 * One-shot Orca + Doubao integration for Orca 1.4.318 on macOS.
 *
 * Steps:
 *   1. patch TUI / CLI registration + option catalog + icon
 *   2. patch native-chat (ACP) registries, backend provider, zod enum
 *   3. rebuild app.asar with updated integrity hashes and Info.plist hash
 *   4. re-sign ad-hoc with disable-library-validation entitlement
 *   5. restart Orca with CDP on port 9222 (unless --no-restart)
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });

console.log('== 1/5 patch TUI/CLI ==');
run(process.execPath, [path.join(dir, 'patch-tui.mjs')]);

console.log('== 2/5 patch native-chat / ACP ==');
run(process.execPath, [path.join(dir, 'patch-native-chat.mjs')]);

console.log('== 3/5 stop Orca and rebuild app.asar ==');
try {
  execFileSync('pkill', ['-f', '/Applications/Orca.app/Contents/MacOS/Orca']);
} catch {
  // Orca was not running.
}
run(process.execPath, [path.join(dir, 'rebuild-asar.mjs')]);

console.log('== 4/5 ad-hoc codesign ==');
run('codesign', [
  '--force',
  '--deep',
  '--sign',
  '-',
  '--options',
  'runtime',
  '--entitlements',
  path.join(dir, 'orca-entitlements-adhoc.plist'),
  '/Applications/Orca.app',
]);

if (!process.argv.includes('--no-restart')) {
  console.log('== 5/5 restart Orca (CDP 9222) ==');
  run('open', ['-na', '/Applications/Orca.app', '--args', '--remote-debugging-port=9222']);
  console.log('Started. Wait 8-12s for availability detection to settle, then run verify-orca-doubao.mjs.');
} else {
  console.log('Skipped restart (--no-restart).');
}