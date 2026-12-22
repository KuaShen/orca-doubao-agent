import http from 'node:http';
import fs from 'node:fs';

const exprPath = process.argv[2];
const expression = fs.readFileSync(exprPath, 'utf8');
const targets = await new Promise((resolve, reject) => {
  http.get('http://127.0.0.1:9222/json', (res) => {
    let b = '';
    res.on('data', (d) => (b += d));
    res.on('end', () => resolve(JSON.parse(b)));
  }).on('error', reject);
});
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
let id = 0;
ws.onopen = () => {
  ws.send(JSON.stringify({ id: ++id, method: 'Runtime.enable' }));
  setTimeout(() => {
    ws.send(JSON.stringify({
      id: ++id,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    }));
  }, 250);
};
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown' || m.method === 'Log.entryAdded') {
    console.error('EVT', m.method, JSON.stringify(m.params).slice(0, 1000));
  }
  if (m.result && m.result.result) {
    if (m.result.exceptionDetails) {
      console.log('EXC', JSON.stringify(m.result.exceptionDetails).slice(0, 1500));
    } else {
      console.log(typeof m.result.result.value === 'string' ? m.result.result.value : JSON.stringify(m.result.result.value ?? m.result));
    }
    process.exit(0);
  }
};
setTimeout(() => {
  console.log('timeout');
  process.exit(1);
}, 12000);