const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const context = { window: {} };
vm.runInNewContext(read('js/markdown.js'), context, { filename: 'js/markdown.js' });
const markdownHtml = context.window.markdownHtml;

test('Markdown 导出可用且原始 HTML、文本和 URL 属性均转义', () => {
  assert.equal(typeof markdownHtml, 'function');
  const raw = markdownHtml('<img src=x onerror=alert(1)> & "双引号" \'单引号\'');
  assert.ok(!raw.includes('<img'));
  assert.ok(raw.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(raw.includes('&amp; &quot;双引号&quot; &#39;单引号&#39;'));
  const link = markdownHtml('[安全链接](https://example.com/?a=1&b="two")');
  assert.ok(link.includes('href="https://example.com/?a=1&amp;b=&quot;two&quot;"'));
  assert.ok(!link.includes('href="https://example.com/?a=1&b="two""'));
  const code = markdownHtml('```html\n<script>alert("x")</script>\n```');
  assert.ok(code.includes('<pre><code>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</code></pre>'));
  assert.ok(!code.includes('<script>'));
});

test('危险 URL 不生成链接，相对路径和 HTTPS 保留', () => {
  for (const source of [
    '[危险](javascript:alert(1))',
    '[危险](JaVaScRiPt:alert(1))',
    '[危险](vbscript:msgbox(1))',
    '[危险](data:text/html;base64,PHNjcmlwdD4=)',
    '[危险](//example.com/path)',
  ]) {
    const html = markdownHtml(source);
    assert.ok(!html.includes('<a '), source);
    assert.ok(html.includes('危险'), source);
  }
  assert.ok(markdownHtml('[本地](/docs/?a=1&b=2)').includes('<a href="/docs/?a=1&amp;b=2">本地</a>'));
  assert.ok(markdownHtml('[锚点](#section)').includes('<a href="#section">锚点</a>'));
  assert.ok(markdownHtml('[邮件](mailto:hi@example.com)').includes('<a href="mailto:hi@example.com">邮件</a>'));
});

test('常用行内语法支持嵌套、转义与单词内下划线', () => {
  const html = markdownHtml('**粗体** *斜体* _强调_ ~~删除线~~ `const x = 1 < 2;` ' +
    '[**链接**](https://example.com) ***粗斜体*** snake_case_name \\*原文\\*');
  assert.ok(html.includes('<strong>粗体</strong>'));
  assert.ok(html.includes('<em>斜体</em>'));
  assert.ok(html.includes('<em>强调</em>'));
  assert.ok(html.includes('<del>删除线</del>'));
  assert.ok(html.includes('<code>const x = 1 &lt; 2;</code>'));
  assert.ok(html.includes('<a href="https://example.com"><strong>链接</strong></a>'));
  assert.ok(html.includes('<strong><em>粗斜体</em></strong>'));
  assert.ok(html.includes('snake_case_name'));
  assert.ok(!html.includes('snake<em>case</em>name'));
  assert.ok(html.includes('*原文*'));
});

test('标题、段落、列表、引用、围栏和分隔线生成受控块结构', () => {
  const html = markdownHtml([
    '# 一级标题', '', '第一段', '第二行', '',
    '> 引用 **重点**', '',
    '- 甲', '- 乙', '',
    '3. 丙', '4. 丁', '',
    '~~~js', 'const safe = "<tag>";', '~~~', '',
    '---',
  ].join('\n'));
  assert.ok(html.includes('<h1>一级标题</h1>'));
  assert.ok(html.includes('<p>第一段\n第二行</p>'));
  assert.ok(html.includes('<blockquote><p>引用 <strong>重点</strong></p></blockquote>'));
  assert.ok(html.includes('<ul><li>甲</li><li>乙</li></ul>'));
  assert.ok(html.includes('<ol start="3"><li>丙</li><li>丁</li></ol>'));
  assert.ok(html.includes('<pre><code>const safe = &quot;&lt;tag&gt;&quot;;</code></pre>'));
  assert.ok(html.includes('<hr>'));
});

test('GFM 表格支持对齐、行列补齐、代码竖线和单元格安全解析', () => {
  const html = markdownHtml('| 名称 | 值 | 备注 |\n| :--- | ---: | :---: |\n| **A** | 1 | x |\n| B | 2 |\n| `x|y` | 3 | \\|原文\\| |');
  assert.ok(html.startsWith('<div class="md-table"><table>'));
  assert.ok(html.includes('<th align="left">名称</th>'));
  assert.ok(html.includes('<th align="right">值</th>'));
  assert.ok(html.includes('<td align="left"><strong>A</strong></td>'));
  assert.ok(html.includes('<td align="right">2</td><td align="center"></td>'));
  assert.ok(html.includes('<td align="left"><code>x|y</code></td><td align="right">3</td><td align="center">|原文|</td>'));
  assert.equal((html.match(/<tr>/g) || []).length, 4);
  assert.equal((html.match(/<tbody>/g) || []).length, 1);
});

test('未闭合围栏的每个流式前缀都即时显示代码且不能注入', () => {
  assert.equal(markdownHtml('```'), '<pre><code></code></pre>');
  const open = markdownHtml('```js\nconst safe = "<tag>";\n**不是粗体**');
  assert.ok(open.includes('<pre><code>const safe = &quot;&lt;tag&gt;&quot;;\n**不是粗体**</code></pre>'));
  assert.ok(!open.includes('<strong>'));
  const full = '## 标题\n\n**粗体** `代码`\n\n```js\nconst node = document.createElement("script");\nnode.textContent = "<img src=x>";\n```\n\n完成';
  for (let i = 0; i <= full.length; i++) {
    const html = markdownHtml(full.slice(0, i));
    assert.ok(!/<(?:script|img|iframe)\b/i.test(html), `unsafe prefix ${i}: ${html}`);
    assert.ok(!html.includes('undefined'), `undefined prefix ${i}`);
    if (full.slice(0, i).includes('```js')) assert.ok(html.includes('<pre><code>'), `code missing at ${i}`);
  }
});

test('未闭合行内标记保留可见文本，危险流式前缀无锚点或原始标签', () => {
  for (const [source, visible] of [
    ['**粗体', '粗体'], ['*斜体', '斜体'], ['~~删除', '删除'], ['`代码', '代码'],
    ['[链接](https://example.com', '[链接](https://example.com'],
  ]) {
    const html = markdownHtml(source);
    assert.ok(html.includes(visible), `${source} -> ${html}`);
  }
  const full = '[点击](javascript:alert(1)) <img src=x onerror=alert(1)>';
  for (let i = 0; i <= full.length; i++) {
    const html = markdownHtml(full.slice(0, i));
    assert.ok(!html.includes('<a '), `unsafe link prefix ${i}`);
    assert.ok(!html.includes('<img '), `unsafe HTML prefix ${i}`);
  }
});

test('聊天头像位于气泡外部左上角，AI 正文独占 Markdown', () => {
  const css = read('css/app.css');
  const screen = read('js/screens/ai-llm.js');
  const html = read('index.html');
  assert.match(css, /#chat\s*>\s*\.msg-row\s*\{[^}]*align-items:\s*flex-start/);
  assert.match(css, /\.msg-row\s*\{[^}]*align-items:\s*flex-end/);
  assert.ok(screen.includes("'<div class=\"msg-row\"><img class=\"msg-mascot\""));
  assert.ok(!/\.composer\s+\.msg-row\s*\{[^}]*align-items/.test(css));
  assert.ok(css.includes('.markdown pre'));
  assert.ok(css.includes('.markdown .md-table'));
  assert.ok(screen.includes("markdownHtml(msg.text)"));
  assert.ok(screen.includes("markdownHtml(sess.partial)"));
  assert.ok(screen.includes("'<div class=\"think-body\">' + esc(reasoning)"));
  const ui = html.indexOf('js/ui.js');
  const markdown = html.indexOf('js/markdown.js');
  const llm = html.indexOf('js/screens/ai-llm.js');
  assert.ok(ui !== -1 && ui < markdown && markdown < llm);
});
