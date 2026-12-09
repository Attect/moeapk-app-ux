// 零依赖 Chrome CDP 走查：LLM 默认值、32K 输出、窄屏设置布局与模型中心 LLM 置顶。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9368;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'moeapk-ux-llm-settings-'));
const screenshotsEnabled = !process.env.WALK_LLM_SETTINGS_SKIP_SHOTS;
// 如需再次走查，设置 WALK_LLM_SETTINGS_SUFFIX 生成新文件名，历史截图永不覆盖。
const suffix = process.env.WALK_LLM_SETTINGS_SUFFIX ? '-' + process.env.WALK_LLM_SETTINGS_SUFFIX.replace(/[^a-zA-Z0-9_-]/g, '-') : '';
const screenshotNames = [
  `walk-llm-settings${suffix}-config-light-360.png`,
  `walk-llm-settings${suffix}-config-dark-360.png`,
  `walk-llm-settings${suffix}-config-dark-landscape.png`,
  `walk-llm-settings${suffix}-config-light-landscape.png`,
  `walk-llm-settings${suffix}-models-light-360.png`,
];
if (screenshotsEnabled) screenshotNames.forEach(name => {
  if (fs.existsSync(path.join(root, 'shots', name))) throw new Error(`refuse to overwrite shots/${name}`);
});
const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank',
], { stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, timeout = 15000, label = 'condition') {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) { last = error.message; }
    await sleep(45);
  }
  throw new Error(`timeout: ${label}; last=${JSON.stringify(last)}`);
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
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function metrics(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(180);
}
async function shot(name) {
  if (!screenshotsEnabled) return;
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(root, 'shots', name), Buffer.from(result.data, 'base64'), { flag: 'wx' });
}
async function configLayout() {
  return evaluate(`(() => {
    const rows = ['lc-max-output', 'lc-device', 'lc-resident'].map(action => {
      const chip = document.querySelector('[data-a="' + action + '"]');
      const row = chip && chip.closest('.chip-row');
      if (!row) return { action, missing:true };
      const chips = [...row.querySelectorAll('.chip')].map(x => x.getBoundingClientRect());
      const overlap = chips.some((a, i) => chips.slice(i + 1).some(b =>
        Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
        Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1));
      return { action, wrap:row.classList.contains('wrap'), overflow:row.scrollWidth > row.clientWidth + 1,
        overlap, count:chips.length };
    });
    return { width:innerWidth, documentOverflow:document.documentElement.scrollWidth > innerWidth, rows };
  })()`);
}
function assertLayout(layout) {
  assert.equal(layout.documentOverflow, false, JSON.stringify(layout));
  assert.equal(layout.rows.length, 3);
  layout.rows.forEach(row => {
    assert.equal(row.missing, undefined, JSON.stringify(row));
    assert.equal(row.wrap, true, JSON.stringify(row));
    assert.equal(row.overflow, false, JSON.stringify(row));
    assert.equal(row.overlap, false, JSON.stringify(row));
  });
  assert.equal(layout.rows[0].count, 6);
  assert.equal(layout.rows[2].count, 4);
}
async function setTheme(dark) {
  const current = await evaluate(`document.documentElement.dataset.theme === 'dark'`);
  if (current !== dark) {
    await evaluate(`document.querySelector('[data-a="theme-toggle"]').click()`);
    await sleep(180);
  }
}

(async () => {
  const report = { screenshots:screenshotNames };
  try {
    const page = await waitFor(async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`);
        return r.ok ? (await r.json()).find(p => p.type === 'page') : null;
      } catch { return null; }
    }, 10000, 'CDP endpoint');
    await connect(page.webSocketDebuggerUrl);
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    await metrics(360, 740);
    const index = pathToFileURL(path.join(root, 'index.html')).href;
    await send('Page.navigate', { url:`${index}#ai/llm-config/bonsai-vl` });
    await waitFor(() => evaluate(`document.readyState === 'complete' && window._aiShared &&
      !!document.querySelector('[data-a="lc-max-output"][data-arg="32768"]')`), 15000, 'file config load');
    report.fileProtocol = await evaluate('location.protocol');
    assert.equal(report.fileProtocol, 'file:');
    report.defaults = await evaluate(`(() => {
      const c = window._aiShared.cfgOf('bonsai-vl');
      return { temp:c.temp, threads:c.threads, cpu:Math.max(1, navigator.hardwareConcurrency || 1),
        kv:c.kv, spec:c.spec, maxOutput:c.maxOutput,
        catalogTemperature:window._aiShared.cfgOf('lfm3-vl-2b-q4km').temp,
        sliderValue:+document.querySelector('[data-k="threads"]').value,
        sliderMax:+document.querySelector('[data-k="threads"]').max };
    })()`);
    assert.equal(report.defaults.temp, 0.7);
    assert.equal(report.defaults.catalogTemperature, 0.7);
    assert.equal(report.defaults.threads, report.defaults.cpu);
    assert.equal(report.defaults.sliderValue, report.defaults.cpu);
    assert.equal(report.defaults.sliderMax, report.defaults.cpu);
    assert.equal(report.defaults.kv, 'Q4_0');
    assert.equal(report.defaults.spec, 'ngram');
    assert.equal(report.defaults.maxOutput, 2048);
    await evaluate(`document.querySelector('[data-a="lc-max-output"][data-arg="32768"]').click()`);
    report.output = await evaluate(`window._aiShared.cfgOf('bonsai-vl').maxOutput`);
    assert.equal(report.output, 32768);
    report.narrowLight = await configLayout(); assertLayout(report.narrowLight);
    await shot(screenshotNames[0]);

    await setTheme(true);
    report.narrowDark = await configLayout(); assertLayout(report.narrowDark);
    await shot(screenshotNames[1]);
    await evaluate(`document.querySelector('[data-a="frame-toggle"]').click()`);
    await metrics(1024, 680);
    report.landscapeDark = await configLayout(); assertLayout(report.landscapeDark);
    await shot(screenshotNames[2]);
    await setTheme(false);
    report.landscapeLight = await configLayout(); assertLayout(report.landscapeLight);
    await shot(screenshotNames[3]);

    await evaluate(`document.querySelector('[data-a="frame-toggle"]').click()`);
    await metrics(360, 740);
    await evaluate(`nav.push('models')`);
    await waitFor(() => evaluate(`[...document.querySelectorAll('.section-title')].some(x => x.textContent.startsWith('推荐模型'))`),
      5000, 'model hub');
    report.modelHub = await evaluate(`(() => {
      const head = [...document.querySelectorAll('.section-title')].find(x => x.textContent.startsWith('推荐模型'));
      const card = head && head.nextElementSibling;
      const rows = card ? [...card.querySelectorAll('.model-item')] : [];
      return { first:rows[0] && rows[0].dataset.modelId,
        ids:rows.map(x => x.dataset.modelId), overflow:document.documentElement.scrollWidth > innerWidth };
    })()`);
    assert.equal(report.modelHub.first, 'lfm3-vl-2b-q4km', JSON.stringify(report.modelHub));
    assert.ok(report.modelHub.ids.includes('bonsai-1-7b-q1'));
    assert.equal(report.modelHub.overflow, false);
    await shot(screenshotNames[4]);
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(exceptions, []);
    console.log(JSON.stringify({ ok:true, ...report, externalRequests:0, exceptions:0 }, null, 2));
  } finally {
    try { if (ws) ws.close(); } catch {}
    chrome.kill();
    await sleep(500);
    try { fs.rmSync(profile, { recursive:true, force:true }); } catch {}
  }
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
