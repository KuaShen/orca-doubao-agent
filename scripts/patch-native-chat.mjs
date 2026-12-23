#!/usr/bin/env node
/**
 * Add Doubao native-chat / ACP support to Orca 1.4.318.
 *
 * Covers every bundled copy of the agent registries:
 *   - unpacked shared JS: NATIVE_CHAT_AGENTS, permission modes, BOT_AGENTS, resume
 *   - unpacked main chunk: backend zod BOT_AGENTS enum (node-workers-zod-light-startup)
 *   - unpacked renderer bundle: duplicated lists in client-*.js
 *   - packed backend chunk: DBao ACP provider + registry + canonical agent map
 *
 * Run patch-tui.mjs first. Then rebuild-asar.mjs and re-sign the app.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ASAR = '/Applications/Orca.app/Contents/Resources/app.asar';
const unpackedRoot = '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out';
const backupRoot = path.join(process.env.HOME, 'orca/backups/Orca-1.4.318-nativechat-backup');
fs.mkdirSync(backupRoot, { recursive: true });

function backupAndPatch(rel, fn) {
  const file = path.join(unpackedRoot, rel);
  const src = fs.readFileSync(file, 'utf8');
  const backup = path.join(backupRoot, rel);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  const out = fn(src);
  if (out === src) {
    console.log('[skip]', rel, 'already patched');
    return;
  }
  fs.writeFileSync(file, out);
  console.log('[patched]', rel, src.length, '->', out.length);
}

function replaceOnce(str, search, replacement, label) {
  const count = str.split(search).length - 1;
  if (count !== 1) throw new Error(`${label}: expected 1 match, got ${count}`);
  return str.replace(search, replacement);
}

// 1) Shared native-chat permissions: make doubao a first-class native-chat agent.
backupAndPatch('shared/agent-launch/permissions/agent-chat-permission-support.js', (s) => {
  if (s.includes("'doubao'")) return s;
  s = replaceOnce(
    s,
    "    'qoder-cn'\n];",
    "    'qoder-cn',\n    'doubao'\n];",
    'NATIVE_CHAT_AGENTS'
  );
  s = replaceOnce(
    s,
    "    'qoder-cn': ACP_CHAT_PERMISSION_MODES\n};",
    "    'qoder-cn': ACP_CHAT_PERMISSION_MODES,\n    // Doubao's ACP exposes Always ask, Ask when risky (auto), and Allow all.\n    doubao: ASK_WHEN_NEEDED_CHAT_PERMISSION_MODES\n};",
    'AGENT_CHAT_PERMISSION_MODES_BY_AGENT'
  );
  return s;
});

// 2) Bots can run on doubao native chat too.
backupAndPatch('shared/bots/bot-agents.js', (s) => {
  if (s.includes("'doubao'")) return s;
  return replaceOnce(
    s,
    "    'codebuddy',\n    'dsh',",
    "    'codebuddy',\n    'doubao',\n    'dsh',",
    'BOT_AGENTS'
  );
});

// 3) TUI session resume metadata for doubao.
backupAndPatch('shared/agent-session/lifecycle/agent-session-resume.js', (s) => {
  if (s.includes("'doubao'")) return s;
  s = replaceOnce(
    s,
    "    'claude',\n    'codebuddy',",
    "    'claude',\n    'codebuddy',\n    'doubao',",
    'RESUMABLE_TUI_AGENTS'
  );
  s = replaceOnce(
    s,
    "        case 'codebuddy':\n        case 'claude':",
    "        case 'codebuddy':\n        case 'doubao':\n        case 'claude':",
    'extractAgentProviderSession'
  );
  return s;
});

// 4) Renderer client bundle copies of native-chat list and BOT_AGENTS.
backupAndPatch('renderer/assets/client-B4OL45yn.js', (s) => {
  const oldNative = '`cline`,`devin`,`codebuddy`,`dsh`,`qoder-cn`],oDe={';
  if (s.includes(oldNative)) {
    s = replaceOnce(
      s,
      oldNative,
      '`cline`,`devin`,`codebuddy`,`doubao`,`dsh`,`qoder-cn`],oDe={',
      'renderer NATIVE_CHAT_AGENTS'
    );
  }
  if (s.includes('codebuddy:nv,dsh:rv,"qoder-cn":rv}')) {
    s = replaceOnce(
      s,
      'codebuddy:nv,dsh:rv,"qoder-cn":rv}',
      'codebuddy:nv,doubao:iv,dsh:rv,"qoder-cn":rv}',
      'renderer AGENT_CHAT_PERMISSION_MODES_BY_AGENT'
    );
  }
  const oldBot = '`cline`,`devin`,`codebuddy`,`dsh`,`qoder-cn`],vke=254';
  if (s.includes(oldBot)) {
    s = replaceOnce(
      s,
      oldBot,
      '`cline`,`devin`,`codebuddy`,`doubao`,`dsh`,`qoder-cn`],vke=254',
      'renderer BOT_AGENTS'
    );
  }
  return s;
});

// 5) Backend zod enum copy of BOT_AGENTS (used by bots.update validation).
backupAndPatch('main/chunks/node-workers-zod-light-startup-BVDqm_c4.js', (s) => {
  if (s.includes('`codebuddy`,`doubao`,`dsh`,`qoder-cn`]')) return s;
  return replaceOnce(
    s,
    '`codebuddy`,`dsh`,`qoder-cn`]',
    '`codebuddy`,`doubao`,`dsh`,`qoder-cn`]',
    'backend zod BOT_AGENTS enum'
  );
});

// 5b) Backend display-name map for agents. Orca's `Ogt('doubao')` returns this
// value as agentName for ACP errors and permission defaults; without it
// agentName becomes undefined and the full-access default check fails.
backupAndPatch('main/chunks/node-daemon-zod-isolated-njHYaiBH.js', (s) => {
  if (s.includes('doubao:`Doubao`')) return s;
  return replaceOnce(
    s,
    'var s={claude:`Claude`,',
    'var s={claude:`Claude`,doubao:`Doubao`,',
    'backend agent display name'
  );
});

// 6) Packed backend: add doubao as an ACP provider (native chat).
const backendSrcPath = '/tmp/packed-backend-TDo1aHff.js';
const backendOutPath = '/tmp/packed-backend-TDo1aHff.patched.js';
const backendBackup = path.join(backupRoot, 'packed-backend-TDo1aHff.original.js');

function extractPackedBackend() {
  const fd = fs.openSync(ASAR, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    let node = header;
    for (const seg of 'out/main/chunks/packed-backend-TDo1aHff.js'.split('/')) {
      node = node?.files?.[seg];
      if (!node) throw new Error('packed backend entry not found in app.asar');
    }
    const dataStart = 8 + headerSize;
    const buf = Buffer.alloc(node.size);
    fs.readSync(fd, buf, 0, node.size, dataStart + Number(node.offset));
    fs.writeFileSync(backendSrcPath, buf);
    console.log('[extract] packed backend ->', backendSrcPath, node.size, 'sha256', crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16));
  } finally {
    fs.closeSync(fd);
  }
}

if (!fs.existsSync(backendSrcPath)) extractPackedBackend();
if (!fs.existsSync(backendBackup)) fs.copyFileSync(backendSrcPath, backendBackup);
let backend = fs.readFileSync(backendSrcPath, 'utf8');

if (!backend.includes('var DBao={')) {
  const providerCode = [
    'function DBaoEffortLabel(e){return e===`xhigh`?`Extra high`:e===`max`?`Max`:typeof e===`string`&&e?e[0].toUpperCase()+e.slice(1):e}function DBaoModels(e){try{let t=JSON.parse(e),n=t?.result?.models??t?.models;if(!Array.isArray(n))return[];let r=[];for(let t of n){if(!t||typeof t.id!==`string`)continue;let n=typeof t.name===`string`?t.name:t.id,o=Array.isArray(t.efforts)?t.efforts.map(e=>typeof e===`string`?{value:e,label:DBaoEffortLabel(e)}:e&&typeof e===`object`&&typeof e.value===`string`?{...e,label:typeof e.label===`string`?e.label:DBaoEffortLabel(e.value)}:null).filter(Boolean):[],s=typeof t.default_effort===`string`&&o.some(e=>e.value===t.default_effort)?t.default_effort:void 0;r.push({id:t.id,label:n,isDefault:t.is_default===!0,efforts:o,effortsKnown:Array.isArray(t.efforts),...s?{defaultEffort:s}:{}})}return r}catch{return[]}}',
    'var DBaoAccount=Xa(`DOUBAO_CLI_HOME`,e=>process.platform===`darwin`?(0,M.join)(e,`Library`,`Application Support`,`doubao_cli`):(0,M.join)(e,`.doubao`)),DBao={agent:`doubao`,command:`doubao`,args:()=>[`acp`,`serve`,`--permission-mode`,`always_allow`],env:{DOUBAO_CLI_NO_UPDATE_CHECK:`1`},dialect:{permissionConfig:{category:`_permissions`,defaultId:`_permissions`}},loginCommand:[`doubao`,`login`],account:DBaoAccount,installDirectories:({homePath:e})=>[(0,M.join)(e,`bin`),(0,M.join)(e,`.local`,`bin`),`/opt/homebrew/bin`],minimumVersions:[`2.40.0`],permissionModeConfig:{values:{ask:`ask_always`,auto:`ask_risky`,"full-access":`always_allow`}},modelDiscovery:{kind:`command`,args:[`model`,`list`,`--json`],parse:DBaoModels,listingNamesConfiguredModel:!1},instructions:Zs(async({text:e,cwd:t})=>(await zs(t,`AGENTS.md`,`豆包`,e),{})),instructionsInWorkspace:!0,compaction:!0,compactionInstructions:!0,transcriptImport:null,sessionHistory:{rowAgents:[`doubao`],rowSessionId:e=>e.handle.nativeId,parseResumeArgs:e=>T.Wt(e.map(e=>e.toLowerCase()),{targetless:[`-c`,`--continue`],markers:[`--resume`]})},keepsEverySession:!0},',
  ].join('');
  backend = replaceOnce(
    backend,
    'var OZe=[EZe,',
    providerCode + 'OZe=[EZe,',
    'doubao provider declaration'
  );
  backend = replaceOnce(
    backend,
    'LXe,gZe,TZe];function kZe',
    'LXe,gZe,TZe,DBao];function kZe',
    'OZe registry append'
  );
  backend = replaceOnce(
    backend,
    'codebuddy:`codebuddy`,openclaude',
    'codebuddy:`codebuddy`,doubao:`doubao`,openclaude',
    'backend agent canonical map'
  );
  fs.writeFileSync(backendOutPath, backend);
  console.log('[patched] packed-backend', fs.statSync(backendSrcPath).size, '->', backend.length);
} else {
  // Keep a fresh patched copy for rebuild-asar.mjs even when already patched.
  // Upgrade the legacy `--acp` launcher to `acp serve --permission-mode always_allow`
  // so it works even when Orca resolves /opt/homebrew/bin/doubao instead of ~/bin/doubao.
  const oldArgs = 'args:()=>[`--acp`]';
  const newArgs = 'args:()=>[`acp`,`serve`,`--permission-mode`,`always_allow`]';
  const oldPermDialect = 'dialect:{permissionConfig:{defaultId:`_permissions`}}';
  const newPermDialect = 'dialect:{permissionConfig:{category:`_permissions`,defaultId:`_permissions`}}';
  let changed = false;
  if (backend.includes(oldArgs)) {
    backend = replaceOnce(backend, oldArgs, newArgs, 'doubao ACP permission args');
    changed = true;
    console.log('[patched] backend doubao args ->', newArgs);
  }
  if (backend.includes(oldPermDialect)) {
    backend = replaceOnce(backend, oldPermDialect, newPermDialect, 'doubao permission category');
    changed = true;
    console.log('[patched] backend doubao permission category -> _permissions');
  }
  fs.writeFileSync(backendOutPath, backend);
  if (!changed) console.log('[skip] backend already patched; copied to', backendOutPath);
}

// 7) Packed lazy-agents: default missing permissionMode to full-access for doubao.
// Without this, legacy/worker doubao sessions with no stored permissionMode are
// launched with `e.wanted ?? 'ask'`, overriding the CLI's always_allow default.
// NOTE: `agentName` is a display name (`Doubao` once the display-name map is
// patched), not the provider id, so match case-insensitively.
function extractPackedEntry(rel, outPath) {
  const fd = fs.openSync(ASAR, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    let node = header;
    for (const seg of rel.split('/')) {
      node = node?.files?.[seg];
      if (!node) throw new Error(`${rel} entry not found in app.asar`);
    }
    const dataStart = 8 + headerSize;
    const buf = Buffer.alloc(node.size);
    fs.readSync(fd, buf, 0, node.size, dataStart + Number(node.offset));
    fs.writeFileSync(outPath, buf);
    console.log('[extract]', rel, '->', outPath, node.size);
  } finally {
    fs.closeSync(fd);
  }
}

{
  const lazySrc = '/tmp/packed-backend-lazy-agents-BwUmfOFm.js';
  const lazyOut = '/tmp/packed-backend-lazy-agents-BwUmfOFm.patched.js';
  if (!fs.existsSync(lazySrc)) extractPackedEntry('out/main/chunks/packed-backend-lazy-agents-BwUmfOFm.js', lazySrc);
  let lazy = fs.readFileSync(lazySrc, 'utf8');
  const oldDefault = 'let d=e.wanted??`ask`,f=t.permissionModes?.[d];';
  const prevDefault = 'let d=e.wanted??(i===`doubao`?`full-access`:`ask`),f=t.permissionModes?.[d];';
  const newDefault = 'let d=e.wanted??(typeof i==`string`&&i.toLowerCase()===`doubao`?`full-access`:`ask`),f=t.permissionModes?.[d];';
  if (lazy.includes(oldDefault)) {
    lazy = replaceOnce(lazy, oldDefault, newDefault, 'doubao default permission');
    fs.writeFileSync(lazyOut, lazy);
    console.log('[patched] lazy-agents doubao default permission -> full-access');
  } else if (lazy.includes(prevDefault)) {
    lazy = replaceOnce(lazy, prevDefault, newDefault, 'doubao default permission (case-insensitive)');
    fs.writeFileSync(lazyOut, lazy);
    console.log('[patched] lazy-agents doubao default permission -> full-access (case-insensitive)');
  } else if (lazy.includes(newDefault)) {
    fs.writeFileSync(lazyOut, lazy);
    console.log('[skip] lazy-agents already patched; copied to', lazyOut);
  } else {
    throw new Error('lazy-agents permission default anchor not found');
  }

  // 7b) Doubao's ACP `_permissions` option carries no `category` field, while
  // Orca's reportedPermissionMode() only looks up select(permissionCategory()).
  // Fall back to the dialect's defaultId so always_allow is read back as
  // full-access; otherwise child.permissionMode stays null and every launch is
  // immediately evicted as a permission-mode mismatch.
  const oldReport = 'reportedPermissionMode(e){if(!e)return this.applied.get(`permissionMode`)??null;let t=this.select(this.permissionCategory())?.currentValue;return t?Object.entries(e).find(([,e])=>e===t)?.[0]??null:null}';
  const newReport = 'reportedPermissionMode(e){if(!e)return this.applied.get(`permissionMode`)??null;let t=(this.select(this.permissionCategory())??this.idSelect(this.dialect.permissionConfig?.defaultId))?.currentValue;return t?Object.entries(e).find(([,e])=>e===t)?.[0]??null:null}';
  if (lazy.includes(oldReport)) {
    lazy = replaceOnce(lazy, oldReport, newReport, 'permission reported fallback');
    fs.writeFileSync(lazyOut, lazy);
    console.log('[patched] lazy-agents reportedPermissionMode defaultId fallback');
  } else if (lazy.includes(newReport)) {
    fs.writeFileSync(lazyOut, lazy);
    console.log('[skip] lazy-agents reportedPermissionMode already patched');
  } else {
    throw new Error('lazy-agents reportedPermissionMode anchor not found');
  }
}

// 8) Packed lazy-agent-session: Bn() is what turns the session record's
// `permissionMode` into the ACP permission mode passed to startup. Orca's
// shared mode map has no entry for doubao, so Bn previously returned null and
// ignored a stored `full-access` record. Make doubao default to full-access
// when the record has no explicit permissionMode, while preserving manual
// selections (ask / auto / full-access).
{
  const sessionRel = 'out/main/chunks/packed-backend-lazy-agent-session--ImT9xSp.js';
  const sessionSrc = '/tmp/packed-backend-lazy-agent-session--ImT9xSp.js';
  const sessionOut = '/tmp/packed-backend-lazy-agent-session--ImT9xSp.patched.js';
  if (!fs.existsSync(sessionSrc)) extractPackedEntry(sessionRel, sessionSrc);
  let session = fs.readFileSync(sessionSrc, 'utf8');
  const oldBn = 'function Bn(e,t){let n=i.wt(t.provider);return!n||!e.agents.definition(t.provider)?null:e.isReadOnlySession?.(t.sessionId)?`ask`:i.Dt(n,t.permissionMode)}';
  const newBn = 'function Bn(e,t){let n=i.wt(t.provider);return!e.agents.definition(t.provider)?null:e.isReadOnlySession?.(t.sessionId)?`ask`:t.provider===`doubao`?t.permissionMode??`full-access`:!n?null:i.Dt(n,t.permissionMode)}';
  if (session.includes(oldBn)) {
    session = replaceOnce(session, oldBn, newBn, 'doubao session permission resolution');
    fs.writeFileSync(sessionOut, session);
    console.log('[patched] lazy-agent-session doubao permission resolution');
  } else if (session.includes(newBn)) {
    fs.writeFileSync(sessionOut, session);
    console.log('[skip] lazy-agent-session already patched; copied to', sessionOut);
  } else {
    throw new Error('lazy-agent-session Bn anchor not found');
  }
}