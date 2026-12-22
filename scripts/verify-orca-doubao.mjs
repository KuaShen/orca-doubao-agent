#!/usr/bin/env node
/**
 * Verify that the running Orca backend accepts doubao as a runnable bot agent.
 * Requires Orca started with --remote-debugging-port=9222.
 *
 * Usage: node verify-orca-doubao.mjs [--screenshot /tmp/orca-doubao.png]
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const shotIdx = args.indexOf('--screenshot');
const screenshotPath = shotIdx >= 0 ? args[shotIdx + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTargets() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json');
      if (res.ok) return await res.json();
    } catch {}
    await sleep(500);
  }
  throw new Error('Cannot reach CDP http://127.0.0.1:9222/json — start Orca with --remote-debugging-port=9222');
}

const targets = await getTargets();
const page = targets.find((t) => t.type === 'page' && /index\.html|localhost|file:/i.test(t.url ?? '')) ?? targets.find((t) => t.type === 'page');
if (!page) throw new Error('No page target found in CDP');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  }
};

ws.onopen = async () => {
  try {
    await send('Runtime.enable');
    const evalExpr = async (expression, awaitPromise = false) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800));
      return r.result.value;
    };

    let rpc = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      rpc = await evalExpr(
        `(async()=>{const r=await window.api.runtime.call({method:'bots.agentChoices',params:{}});return JSON.parse(JSON.stringify(r));})()`,
        true
      );
      if (rpc?.ok && Array.isArray(rpc.result?.agents) && rpc.result.agents.includes('doubao')) break;
      await sleep(2000);
    }

    console.log('agentChoices RPC:', JSON.stringify(rpc, null, 2));
    const domHasDoubao = await evalExpr(`document.body.innerText.includes('豆包')`);

    if (screenshotPath) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
      console.log('screenshot:', screenshotPath);
    }

    const ok = !!rpc?.ok && rpc.result?.agents?.includes('doubao') && rpc.result?.unavailable?.doubao === undefined;
    if (!ok) {
      console.error('\nFAIL: doubao is not reported as an available bot agent.');
      console.error('Check unavailable.doubao and references/troubleshooting.md. If Orca just restarted, wait 8-12s and rerun.');
      process.exit(1);
    }
    console.log('\nOK: doubao is registered and runnable for Orca bots.');
    if (!domHasDoubao) console.warn('NOTE: 豆包 not visible in DOM text yet — open Settings → 智能体 or the Bot picker to confirm.');
    process.exit(0);
  } catch (e) {
    console.error('FAIL:', e?.stack || e);
    process.exit(1);
  }
};