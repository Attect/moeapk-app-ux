// 零依赖 Chrome CDP 走查：流式 Markdown、气泡外部左上角头像、file://、明暗与窄屏/横屏。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9357;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'moeapk-ux-markdown-'));
// 如需再次走查，设置 WALK_MARKDOWN_SUFFIX 生成新文件名，历史截图永不覆盖。
const suffix = process.env.WALK_MARKDOWN_SUFFIX ? '-' + process.env.WALK_MARKDOWN_SUFFIX.replace(/[^a-zA-Z0-9_-]/g, '-') : '';
const screenshotNames = [
  `walk-markdown${suffix}-stream-light.png`,
  `walk-markdown${suffix}-complete-light-360.png`,
  `walk-markdown${suffix}-complete-dark-360.png`,
  `walk-markdown${suffix}-complete-dark-landscape.png`,
  `walk-markdown${suffix}-complete-light-landscape.png`,
];
screenshotNames.forEach(name => {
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
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(root, 'shots', name), Buffer.from(result.data, 'base64'), { flag: 'wx' });
}
async function layout() {
  return evaluate(`(() => {
    const selectors = ['html', 'body', '.phone', '#app', '.chat-page', '.pane-main', '#chat'];
    const boxes = selectors.map(selector => {
      const el = document.querySelector(selector);
      return el ? { selector, scroll:el.scrollWidth, client:el.clientWidth } : null;
    }).filter(Boolean);
    return { width:innerWidth, theme:document.documentElement.dataset.theme || '',
      twoPane:!!document.querySelector('.chat-page.two-pane'),
      overflow:boxes.filter(x => x.scroll > x.client + 1), boxes };
  })()`);
}

(async () => {
  const report = { screenshots:screenshotNames, streaming:{} };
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
    await send('Page.navigate', { url:`${index}#ai/llm` });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof markdownHtml === "function" && typeof nav === "object"'), 15000, 'file load');
    report.fileProtocol = await evaluate('location.protocol');
    assert.equal(report.fileProtocol, 'file:');
    report.resources = await evaluate(`[...document.scripts].map(x => x.getAttribute('src')).concat(
      [...document.querySelectorAll('link[rel="stylesheet"]')].map(x => x.getAttribute('href'))).filter(x => x && x.includes('?v='))`);
    assert.ok(report.resources.length >= 20 && report.resources.every(x => x.includes('?v=107')),
      JSON.stringify(report.resources));
    report.composerAlignment = await evaluate(`getComputedStyle(document.querySelector('.composer .msg-row')).alignItems`);
    assert.ok(['flex-end', 'flow-end'].includes(report.composerAlignment));

    await evaluate(`(() => {
      keepSet('llm-q', '请整理今天的目标，并给出下一步。');
      document.querySelector('[data-a="llm-send"]').click();
    })()`);
    await waitFor(() => evaluate(`document.querySelector('.msg-card.ai .markdown h2')?.textContent === '为你整理好了' &&
      window._aiShared.curSess().thinking`), 15000, 'streaming heading');
    report.streaming.heading = await evaluate(`document.querySelector('.msg-card.ai .markdown h2').textContent`);
    assert.equal(report.streaming.heading, '为你整理好了');
    await waitFor(() => evaluate(`document.querySelector('.msg-card.ai .markdown strong')?.textContent === '清晰、可执行' &&
      window._aiShared.curSess().thinking`), 10000, 'streaming bold');
    report.streaming.bold = await evaluate(`document.querySelector('.msg-card.ai .markdown strong').textContent`);
    assert.equal(report.streaming.bold, '清晰、可执行');
    await waitFor(() => evaluate(`!!document.querySelector('.msg-card.ai .markdown ol li strong') &&
      window._aiShared.curSess().thinking`), 10000, 'streaming ordered list');
    report.streaming.list = await evaluate(`document.querySelectorAll('.msg-card.ai .markdown ol > li').length`);
    assert.ok(report.streaming.list >= 1);
    await waitFor(() => evaluate(`document.querySelector('.msg-card.ai .markdown p code')?.textContent === '下一步：开始行动' &&
      window._aiShared.curSess().thinking`), 10000, 'streaming inline code');
    report.streaming.inlineCode = await evaluate(`document.querySelector('.msg-card.ai .markdown p code').textContent`);
    assert.equal(report.streaming.inlineCode, '下一步：开始行动');

    await waitFor(() => evaluate(`(() => {
      const s = window._aiShared.curSess(), p = s && s.partial || '', start = p.indexOf('\`\`\`text');
      return s && s.thinking && start !== -1 && p.length > start + 10 &&
        !p.slice(start + 7).includes('\`\`\`') && !!document.querySelector('.msg-card.ai .markdown pre code');
    })()`), 10000, 'unclosed fenced block during real stream');
    report.streaming.unclosedFence = await evaluate(`(() => {
      const s = window._aiShared.curSess();
      return { partial:s.partial.slice(s.partial.indexOf('\`\`\`text')),
        html:document.querySelector('.msg-card.ai .markdown pre').outerHTML,
        cursor:!!document.querySelector('.msg-card.ai .muted') };
    })()`);
    assert.ok(!report.streaming.unclosedFence.partial.endsWith('```'));
    assert.ok(report.streaming.unclosedFence.html.includes('<pre><code>'));
    assert.equal(report.streaming.unclosedFence.cursor, true);
    await shot(screenshotNames[0]);

    await waitFor(() => evaluate(`window._aiShared.curSess() && !window._aiShared.curSess().thinking &&
      !!document.querySelector('.msg-card.ai .markdown table')`), 15000, 'completed Markdown');
    report.history = await evaluate(`(() => {
      const md = document.querySelector('.msg-card.ai .markdown');
      return { headings:md.querySelectorAll('h2,h3').length, bold:md.querySelectorAll('strong').length,
        list:md.querySelectorAll('ol > li').length, quote:md.querySelectorAll('blockquote').length,
        inlineCode:md.querySelectorAll('p code').length, fences:md.querySelectorAll('pre code').length,
        rows:md.querySelectorAll('tbody tr').length, hr:md.querySelectorAll('hr').length,
        userTags:document.querySelector('.msg-card.user').children.length,
        cursor:!!document.querySelector('.msg-card.ai .muted') };
    })()`);
    assert.deepEqual(report.history, { headings:2, bold:3, list:3, quote:1,
      inlineCode:1, fences:1, rows:3, hr:1, userTags:0, cursor:false });
    report.alignment = await evaluate(`(() => [...document.querySelectorAll('#chat > .msg-row')].filter(row => row.querySelector('.msg-mascot')).map(row => {
      const avatar = row.querySelector('.msg-mascot').getBoundingClientRect();
      const bubble = row.querySelector('.msg-card.ai').getBoundingClientRect();
      return { align:getComputedStyle(row).alignItems, avatarTop:avatar.top, bubbleTop:bubble.top,
        deltaTop:Math.abs(avatar.top - bubble.top), gap:bubble.left - avatar.right,
        outside:avatar.right <= bubble.left };
    }))()`);
    assert.ok(report.alignment.length > 0 && report.alignment.every(x =>
      ['flex-start', 'flow-start'].includes(x.align) && x.outside && x.gap >= 7 && x.deltaTop <= 1),
    JSON.stringify(report.alignment));
    assert.ok(['flex-end', 'flow-end'].includes(await evaluate(`getComputedStyle(document.querySelector('.composer .msg-row')).alignItems`)));

    await metrics(360, 740);
    await evaluate(`document.getElementById('chat').scrollTop = document.getElementById('chat').scrollHeight`);
    await sleep(120);
    report.narrowLight = await layout();
    assert.deepEqual(report.narrowLight.overflow, []);
    await shot(screenshotNames[1]);

    await evaluate(`document.querySelector('[data-a="theme-toggle"]').click()`);
    await sleep(250);
    report.narrowDark = await layout();
    assert.equal(report.narrowDark.theme, 'dark');
    assert.deepEqual(report.narrowDark.overflow, []);
    await shot(screenshotNames[2]);

    await metrics(1024, 680);
    await evaluate(`document.getElementById('chat').scrollTop = document.getElementById('chat').scrollHeight`);
    await sleep(120);
    report.landscapeDark = await layout();
    assert.equal(report.landscapeDark.twoPane, true);
    assert.deepEqual(report.landscapeDark.overflow, []);
    await shot(screenshotNames[3]);
    await evaluate(`document.querySelector('[data-a="theme-toggle"]').click()`);
    await sleep(250);
    report.landscapeLight = await layout();
    assert.deepEqual(report.landscapeLight.overflow, []);
    await shot(screenshotNames[4]);

    // 浏览器侧安全与内部滚动回归：只新增内存消息，不改动演示数据文件。
    report.security = await evaluate(`(() => {
      const s = window._aiShared.curSess();
      s.messages.push({ role:'user', text:'**不加粗** <img src=x onerror=alert(1)>' });
      s.messages.push({ role:'ai', text:'[危险](javascript:alert(1)) <script>alert(1)</script>\\n\\n' +
        '\`\`\`js\\nconst deliberatelyLongCodeLine = "' + 'x'.repeat(240) + '";\\n\`\`\`\\n\\n' +
        '| 长列 | 长列 | 长列 | 长列 | 长列 |\\n| --- | --- | --- | --- | --- |\\n| ' +
        Array(5).fill('很长的表格内容用于内部滚动').join(' | ') + ' |' });
      S.x.llmFollow = false; render();
      const cards = [...document.querySelectorAll('.msg-card')];
      const unsafe = document.querySelectorAll('#chat script, #chat img:not(.msg-mascot), #chat .msg-card.user strong, #chat .msg-card.ai a');
      const code = [...document.querySelectorAll('.msg-card.ai pre')].at(-1);
      const table = [...document.querySelectorAll('.msg-card.ai .md-table')].at(-1);
      return { unsafe:unsafe.length, userText:cards.at(-2).textContent,
        aiText:cards.at(-1).textContent, codeScroll:code.scrollWidth > code.clientWidth,
        tableScroll:table.scrollWidth > table.clientWidth };
    })()`);
    assert.equal(report.security.unsafe, 0);
    assert.ok(report.security.userText.includes('**不加粗** <img src=x onerror=alert(1)>'));
    assert.ok(report.security.aiText.includes('<script>alert(1)</script>'));
    assert.equal(report.security.codeScroll, true);
    assert.equal(report.security.tableScroll, true);
    report.longContentLayout = await layout();
    assert.deepEqual(report.longContentLayout.overflow, []);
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
    fs.rmSync(profile, { recursive:true, force:true, maxRetries:5, retryDelay:100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
