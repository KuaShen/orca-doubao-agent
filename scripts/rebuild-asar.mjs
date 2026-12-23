import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const appDir = '/Applications/Orca.app';
const asarPath = path.join(appDir, 'Contents/Resources/app.asar');
const unpackedRoot = path.join(appDir, 'Contents/Resources/app.asar.unpacked/out');
const plistPath = path.join(appDir, 'Contents/Info.plist');
const backupDir = path.join(process.env.HOME, 'orca/backups/Orca-1.4.318-nativechat-backup');
fs.mkdirSync(backupDir, { recursive: true });

const asarBackup = path.join(backupDir, 'app.asar.before-nativechat');
if (!fs.existsSync(asarBackup)) {
  fs.copyFileSync(asarPath, asarBackup);
  console.log('[backup] app.asar ->', asarBackup);
}
const plistBackup = path.join(backupDir, 'Info.plist.before-nativechat');
if (!fs.existsSync(plistBackup)) {
  fs.copyFileSync(plistPath, plistBackup);
}

const fd = fs.openSync(asarPath, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const oldHeaderSize = head.readUInt32LE(4);
const jsonLen = head.readUInt32LE(12);
const jsonBuf = Buffer.alloc(jsonLen);
fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
const header = JSON.parse(jsonBuf.toString('utf8'));
const dataStart = 8 + oldHeaderSize;
const dataSize = fs.fstatSync(fd).size - dataStart;
const data = Buffer.alloc(dataSize);
fs.readSync(fd, data, 0, dataSize, dataStart);
fs.closeSync(fd);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const blockSize = 4194304;
function integrityOf(buf) {
  const blocks = [];
  for (let off = 0; off < buf.length; off += blockSize) {
    blocks.push(sha256(buf.subarray(off, off + blockSize)));
  }
  if (blocks.length === 0) blocks.push(sha256(Buffer.alloc(0)));
  return { algorithm: 'SHA256', hash: sha256(buf), blockSize, blocks };
}

const unpackedFiles = [
  'main/chunks/node-cli-profile-startup-l1vExVHL.js',
  'main/chunks/node-cli-zod-shared-B5or9oIU.js',
  'main/chunks/node-daemon-scanner-shared-CY0cLRvM.js',
  'main/chunks/node-daemon-zod-isolated-njHYaiBH.js',
  'main/chunks/node-workers-zod-startup-2N8sT8iO.js',
  'main/chunks/node-workers-zod-light-startup-BVDqm_c4.js',
  'renderer/assets/agent-catalog-DMRxt64K.js',
  'renderer/assets/AgentIcon-DE7bXVqI.js',
  'renderer/assets/client-B4OL45yn.js',
  'renderer/assets/markdown-preview-document-engine-3fZt5JrV.js',
  'renderer/assets/worktree-activation-BV4Q8W33.js',
  'shared/agent-launch/catalog/tui-agent-config.js',
  'shared/agent-launch/catalog/tui-agent-display-names.js',
  'shared/agent-launch/catalog/tui-agent-selection.js',
  'shared/agent-launch/permissions/agent-chat-permission-support.js',
  'shared/agent-launch/permissions/tui-agent-permissions.js',
  'shared/agent-session/lifecycle/agent-session-resume.js',
  'shared/agent-session/lifecycle/launch/agent-session-setup-commands.js',
  'shared/agent-session/options/agent-session-option-catalog.js',
  'shared/agent-session/options/catalog-providers/agent-session-option-catalog-doubao.js',
  'shared/bots/bot-agents.js',
];

function ensureEntry(relPosix) {
  const segs = relPosix.split('/');
  let node = header;
  for (const seg of segs.slice(0, -1)) {
    if (!node.files) node.files = {};
    if (!node.files[seg]) node.files[seg] = { files: {} };
    node = node.files[seg];
  }
  const name = segs[segs.length - 1];
  if (!node.files) node.files = {};
  return { parent: node, name };
}

for (const rel of unpackedFiles) {
  const diskPath = path.join(unpackedRoot, rel);
  const content = fs.readFileSync(diskPath);
  const { parent, name } = ensureEntry('out/' + rel);
  const prev = parent.files[name];
  parent.files[name] = {
    size: content.length,
    unpacked: true,
    integrity: integrityOf(content),
  };
  console.log('[unpacked]', rel, prev ? `${prev.size}->${content.length}` : content.length);
}

// Collect packed entries, preserving their original data order.
const packedEntries = [];
function walk(node, rel) {
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const childRel = rel ? `${rel}/${name}` : name;
    if (child.files) walk(child, childRel);
    else if (!child.unpacked && child.offset !== undefined) {
      packedEntries.push({ rel: childRel, node: child });
    }
  }
}
walk(header, '');
packedEntries.sort((a, b) => Number(a.node.offset) - Number(b.node.offset));
const totalPackedOld = packedEntries.reduce((acc, e) => acc + e.node.size, 0);
if (totalPackedOld !== dataSize) {
  throw new Error(`packed size mismatch: ${totalPackedOld} != dataSize ${dataSize} (${packedEntries.length} entries)`);
}

const replacements = new Map([
  ['out/main/chunks/packed-backend-TDo1aHff.js', '/tmp/packed-backend-TDo1aHff.patched.js'],
  ['out/main/chunks/packed-backend-lazy-agents-BwUmfOFm.js', '/tmp/packed-backend-lazy-agents-BwUmfOFm.patched.js'],
  ['out/main/chunks/packed-backend-lazy-agent-session--ImT9xSp.js', '/tmp/packed-backend-lazy-agent-session--ImT9xSp.patched.js'],
]);
const replaced = new Set();
const newChunks = [];
let newOffset = 0;
for (const entry of packedEntries) {
  let content;
  if (replacements.has(entry.rel)) {
    content = fs.readFileSync(replacements.get(entry.rel));
    replaced.add(entry.rel);
    console.log('[packed] replace', entry.rel, entry.node.size, '->', content.length);
  } else {
    const start = Number(entry.node.offset);
    content = data.subarray(start, start + entry.node.size);
  }
  entry.node.offset = String(newOffset);
  entry.node.size = content.length;
  if (replacements.has(entry.rel)) entry.node.integrity = integrityOf(content);
  newChunks.push(content);
  newOffset += content.length;
}
for (const rel of replacements.keys()) {
  if (!replaced.has(rel)) throw new Error(`${rel} packed backend not found in ASAR header`);
}
const newData = Buffer.concat(newChunks, newOffset);
console.log('[packed] data', dataSize, '->', newData.length, 'delta', newData.length - dataSize);

const newJson = Buffer.from(JSON.stringify(header), 'utf8');
const alignedLen = Math.ceil(newJson.length / 4) * 4;
const padLen = alignedLen - newJson.length;
const newHeaderSize = 8 + alignedLen;
const newHead = Buffer.alloc(16);
newHead.writeUInt32LE(4, 0);
newHead.writeUInt32LE(newHeaderSize, 4);
newHead.writeUInt32LE(newHeaderSize - 4, 8);
newHead.writeUInt32LE(newJson.length, 12);
const outPath = asarPath + '.new';
const outFd = fs.openSync(outPath, 'w');
fs.writeSync(outFd, newHead);
fs.writeSync(outFd, newJson);
if (padLen) fs.writeSync(outFd, Buffer.alloc(padLen));
fs.writeSync(outFd, newData);
fs.fsyncSync(outFd);
fs.closeSync(outFd);

fs.renameSync(outPath, asarPath);
const headerHash = sha256(newJson);
console.log('[asar] rebuilt', { jsonLen: newJson.length, padLen, oldHeaderSize, newHeaderSize, oldDataSize: dataSize, newDataSize: newData.length });
console.log('[asar] headerHash', headerHash);

execFileSync('python3', ['-c', `
import plistlib, sys
p = sys.argv[1]
with open(p, 'rb') as f:
    d = plistlib.load(f)
d['ElectronAsarIntegrity']['Resources/app.asar']['hash'] = sys.argv[2]
with open(p, 'wb') as f:
    plistlib.dump(d, f, fmt=plistlib.FMT_BINARY)
`, plistPath, headerHash], { stdio: 'inherit' });
console.log('[plist] updated ElectronAsarIntegrity');