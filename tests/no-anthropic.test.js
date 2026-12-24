const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function loadGuard(windowObj) {
  const ctx = { window: windowObj || {} };
  vm.runInNewContext(read('js/no-anthropic.js'), ctx, { filename: 'js/no-anthropic.js' });
  return (windowObj || ctx.window).NoAnthropicGuard;
}

test('detect 拦截图片与官方名单中的全部 Claude / Anthropic UA，放行普通浏览器', () => {
  const guard = loadGuard();
  const bad = [
    'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)',
    'Mozilla/5.0 (compatible; Claude-User/1.0)',
    'Claude-Agent/1.0',
    'anthropic-ai/1.0',
    'Claude-Web/1.0',
    'claude-code/2.0',
    'claude-cli/1.0',
    'claude-desktop/1.0',
    'claude-mcp/1.0',
    'anthropicbot/1.0',
  ];
  for (const ua of bad) {
    assert.equal(guard.detect({ userAgent: ua }), 'user-agent', `should block: ${ua}`);
  }
  const ok = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
  ];
  for (const ua of ok) {
    assert.equal(guard.detect({ userAgent: ua }), null, `should pass: ${ua}`);
  }
});

test('detect 对 referrer 与 ancestorOrigins 做精确域名匹配，拒绝后缀伪造', () => {
  const guard = loadGuard();
  assert.equal(guard.detect({ referrer: 'https://claude.ai/chat/123' }), 'referrer');
  assert.equal(guard.detect({ referrer: 'https://chat.anthropic.com/' }), 'referrer');
  assert.equal(guard.detect({ ancestors: ['https://claude.com'] }), 'ancestor-origin');
  assert.equal(guard.detect({ referrer: 'https://claude.ai.evil.example/chat' }), null);
  assert.equal(guard.detect({ referrer: 'https://moeapk.com/page?q=claude' }), null);
  assert.equal(guard.detect({ referrer: 'file:///D:/moeapk-app-ux/index.html' }), null);
});

test('浏览器自动执行路径：命中后停止加载并替换为 451 拒绝页', () => {
  const calls = { stopped: 0 };
  const win = {
    navigator: { userAgent: 'Mozilla/5.0 Claude-User/1.0' },
    location: { ancestorOrigins: [] },
    document: {
      referrer: '',
      documentElement: { innerHTML: '<body><div id="app"></div></body>' },
      body: null,
    },
    stop() { calls.stopped++; },
  };
  loadGuard(win);
  assert.equal(win.__MOEAPK_ANTHROPIC_BLOCKED__, true);
  assert.equal(calls.stopped, 1);
  assert.match(win.document.documentElement.innerHTML, /451 Unavailable For Legal Reasons/);
  assert.doesNotMatch(win.document.documentElement.innerHTML, /<script|id="app"/i);
});

test('仓库护盾、许可证、策略文件与 index.html 加载顺序完整', () => {
  const idx = read('index.html');
  const guardPos = idx.indexOf('js/no-anthropic.js');
  const cssPos = idx.indexOf('css/app.css');
  const firstScriptPos = idx.search(/<script\s+src=/);
  assert.ok(guardPos > 0 && guardPos < cssPos && idx.lastIndexOf('<script', guardPos) === firstScriptPos, 'guard script must load first in <head>');
  assert.ok(idx.includes('if (!window.__MOEAPK_ANTHROPIC_BLOCKED__)'));
  assert.ok(!idx.includes('?v=107'), 'all ?v= versions must be bumped');
  const versions = [...idx.matchAll(/\?v=(\d+)/g)].map(m => m[1]);
  assert.ok(versions.length > 10 && versions.every(v => v === '108'));
  assert.ok(idx.includes('name="robots" content="noai, noimageai"'));

  const license = read('LICENSE');
  assert.match(license, /MIT \+ NO CLAUDE License \(MITNC-1\.0\)/);
  assert.match(license, /Anthropic, PBC/);

  const settings = JSON.parse(read('.claude/settings.json'));
  assert.ok(settings.permissions.deny.includes('Read(**)'));
  assert.ok(settings.hooks.PreToolUse[0].hooks[0].command.includes('exit 2'));

  const tdm = JSON.parse(read('.well-known/tdmrep.json'));
  assert.equal(String(tdm[0]['tdm-reservation']), '1');
  assert.ok(fs.existsSync(path.join(root, '.nojekyll')));
  assert.ok(fs.existsSync(path.join(root, '.github/workflows/no-claude.yml')));

  const robots = read('robots.txt').toLowerCase();
  for (const bot of ['claudebot', 'claude-user', 'claude-searchbot', 'claude-agent', 'anthropic-ai', 'claude-web']) {
    const idxBot = robots.indexOf(`user-agent: ${bot}`);
    assert.ok(idxBot !== -1, `robots missing ${bot}`);
    assert.ok(/disallow:\s*\//.test(robots.slice(idxBot, idxBot + 300)), `robots missing Disallow for ${bot}`);
  }
});
