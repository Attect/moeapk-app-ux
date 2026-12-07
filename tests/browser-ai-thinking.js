// 零依赖 Chrome CDP 走查：流式思考、历史折叠、file://、明暗与横竖屏。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9349;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'moeapk-ux-thinking-'));
const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank',
], { stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, timeout = 15000, label = 'condition') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(80);
  }
  throw new Error(`timeout: ${label}`);
}
let ws, nextId = 1;
const pending = new Map(), externalRequests = [], exceptions = [];
function connect(url) {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(url);
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
      } else if (msg.method === 'Network.requestWillBeSent') {
        if (/^https?:/i.test(msg.params.request.url)) externalRequests.push(msg.params.request.url);
      } else if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails);
    });
  });
}
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function metrics(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(220);
}
async function shot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(root, 'shots', name), Buffer.from(result.data, 'base64'));
}

(async () => {
  const report = {};
  try {
    const page = await waitFor(async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`);
        return r.ok ? (await r.json()).find(p => p.type === 'page') : null;
      } catch { return null; }
    }, 10000, 'CDP endpoint');
    await connect(page.webSocketDebuggerUrl);
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    await metrics(412, 860);
    const index = pathToFileURL(path.join(root, 'index.html')).href;
    await send('Page.navigate', { url: `${index}#ai/llm` });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof nav === "object"'), 15000, 'file load');
    report.independent = await evaluate(`(() => ({
      topbars:document.querySelectorAll('.topbar').length,
      mainTabs:document.querySelectorAll('.navbar').length,
      title:document.querySelector('.topbar-title')?.textContent || ''
    }))()`);
    assert.deepEqual(report.independent, { topbars: 1, mainTabs: 0, title: 'LLM 对话' });
    report.composer = await evaluate(`(() => {
      const top = document.querySelector('.composer-top').getBoundingClientRect();
      const think = document.querySelector('.think-toggle').getBoundingClientRect();
      const meter = document.querySelector('.context-meter').getBoundingClientRect();
      return { topHeight:top.height, thinkWidth:think.width, meterHeight:meter.height,
        model:document.querySelector('.model-select > span').textContent,
        overflow:document.documentElement.scrollWidth > innerWidth };
    })()`);
    assert.deepEqual(report.composer, {
      topHeight: 32, thinkWidth: 32, meterHeight: 2, model: 'LFM3-VL 2B', overflow: false,
    });
    await evaluate(`(() => {
      const toggle = document.querySelector('[data-a="llm-think"]');
      if (toggle && !toggle.classList.contains('on')) toggle.click();
      keepSet('llm-q', '请解释思考过程');
      document.querySelector('[data-a="llm-send"]').click();
    })()`);
    await waitFor(() => evaluate('window._aiShared.curSess()?.infer?.phase === "prefill" && window._aiShared.curSess().infer.done > 0'), 15000, 'prefill progress');
    report.prefill = await evaluate(`(() => {
      const s = window._aiShared.curSess().infer;
      return { phase:s.phase, done:s.done, total:s.total, speed:s.speed,
        aria:document.querySelector('.infer-meter').getAttribute('aria-valuenow'),
        assistantBubbles:document.querySelectorAll('.msg-card.ai').length,
        text:document.querySelector('.inference-status').innerText };
    })()`);
    assert.equal(report.prefill.total, 640);
    assert.ok(report.prefill.done > 0 && report.prefill.speed > 0);
    assert.equal(Number(report.prefill.aria), report.prefill.done);
    assert.equal(report.prefill.assistantBubbles, 0);
    assert.match(report.prefill.text, /Prefill · 理解输入/);
    assert.match(report.prefill.text, /\d{2}:\d{2}/);
    await shot('walk-prefill-progress.png');
    await waitFor(() => evaluate('!!(window._aiShared.curSess() && window._aiShared.curSess().thinkPhase)'), 15000, 'reasoning phase');
    report.streamOpen = await evaluate(`(() => {
      const p = document.querySelector('.think-panel'), h = document.querySelector('.think-head');
      return { open:p && p.classList.contains('open'), label:h && h.innerText,
        expanded:h && h.getAttribute('aria-expanded'), body:document.querySelector('.think-body')?.textContent || '' };
    })()`);
    assert.equal(report.streamOpen.open, true);
    assert.equal(report.streamOpen.expanded, 'true');
    assert.match(report.streamOpen.label, /正在思考/);
    assert.match(report.streamOpen.body, /理解用户/);
    await shot('walk-thinking-stream-light.png');

    await waitFor(() => evaluate('window._aiShared.curSess().partial.length > 12'), 15000, 'answer streaming');
    report.decode = await evaluate(`(() => {
      const s = window._aiShared.curSess().infer;
      return { phase:s.phase, done:s.done, speed:s.speed,
        hasPercent:!!document.querySelector('.infer-meter[role="progressbar"]'),
        text:document.querySelector('.inference-status').innerText };
    })()`);
    assert.equal(report.decode.phase, 'decode');
    assert.ok(report.decode.done > 0 && report.decode.speed > 0);
    assert.equal(report.decode.hasPercent, false);
    assert.match(report.decode.text, /Decode · 生成回答/);
    report.answerCollapsed = await evaluate(`(() => {
      const p = document.querySelector('.think-panel'), h = document.querySelector('.think-head');
      return { open:p.classList.contains('open'), expanded:h.getAttribute('aria-expanded'), label:h.innerText };
    })()`);
    assert.deepEqual(report.answerCollapsed, { open: false, expanded: 'false', label: '思考过程' });
    await evaluate('document.querySelector(\'.think-head[data-arg="stream"]\').click()');
    assert.equal(await evaluate('document.querySelector(\'.think-panel\').classList.contains(\'open\')'), true);
    await evaluate('document.querySelector(\'.think-head[data-arg="stream"]\').click()');

    await waitFor(() => evaluate('window._aiShared.curSess().thinking === false'), 15000, 'reply complete');
    report.history = await evaluate(`(() => {
      const p = document.querySelector('.think-panel'), h = document.querySelector('.think-head');
      return { count:document.querySelectorAll('.think-panel').length, open:p.classList.contains('open'),
        text:document.querySelector('.msg-card.ai').innerText };
    })()`);
    assert.equal(report.history.count, 1);
    assert.equal(report.history.open, false);
    assert.ok(!report.history.text.includes('<think>') && !report.history.text.includes('</think>'));
    await evaluate('document.querySelector(\'.think-head[data-arg="1"]\').click()');
    assert.equal(await evaluate('document.querySelector(\'.think-body\').textContent.includes(\'理解用户\')'), true);

    await evaluate('document.querySelector(\'[data-a="theme-toggle"]\').click()');
    await sleep(150);
    await shot('walk-thinking-history-dark.png');
    await metrics(1024, 680);
    report.landscape = await evaluate(`(() => ({
      twoPane:!!document.querySelector('.chat-page.two-pane'),
      overflow:document.documentElement.scrollWidth > innerWidth,
      panel:!!document.querySelector('.think-panel.open')
    }))()`);
    assert.deepEqual(report.landscape, { twoPane: true, overflow: false, panel: true });
    await shot('walk-thinking-land-dark.png');

    await evaluate('document.querySelector(\'[data-a="theme-toggle"]\').click()');
    await metrics(360, 740);
    report.narrow = await evaluate('document.documentElement.scrollWidth <= innerWidth');
    assert.equal(report.narrow, true);
    await shot('walk-thinking-narrow-light.png');
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(exceptions, []);
    report.externalRequests = externalRequests.length;
    report.exceptions = exceptions.length;
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (ws) ws.close();
    chrome.kill();
    await new Promise(resolve => {
      if (chrome.exitCode !== null) return resolve();
      chrome.once('exit', resolve);
      setTimeout(resolve, 2000).unref();
    });
    await sleep(150);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
