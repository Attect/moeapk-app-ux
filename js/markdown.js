// 自包含 Markdown / GFM 子集：只生成受控标签，原始 HTML 永远按文本处理。
// 每次接收流式前缀都重新解析；未闭合围栏立即成为代码块，未闭合行内标记保留为文本。
(function () {
  'use strict';

  function esc(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeHref(value) {
    const url = String(value || '').trim();
    // 控制字符、尖括号不进入 URL 属性；实体会再次转义，不会被二次解码成协议。
    if (/[\u0000-\u001f\u007f<>]/.test(url)) return null;
    const scheme = url.match(/^([a-z][a-z\d+.-]*):/i);
    if (scheme && !/^(https?|mailto)$/i.test(scheme[1])) return null;
    // 协议相对地址不属于本原型的安全链接范围。
    if (url.startsWith('//')) return null;
    return esc(url);
  }

  function escapedAt(text, index) {
    let slashes = 0;
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
    return slashes % 2 === 1;
  }

  function inline(text) {
    let out = '';
    let i = 0;
    const punctuation = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

    function paired(marker, tag) {
      if (!text.startsWith(marker, i)) return false;
      let end = text.indexOf(marker, i + marker.length);
      while (end !== -1 && escapedAt(text, end)) end = text.indexOf(marker, end + marker.length);
      if (end === -1 || end === i + marker.length) return false;
      const content = text.slice(i + marker.length, end);
      out += '<' + tag + '>' + inline(content) + '</' + tag + '>';
      i = end + marker.length;
      return true;
    }

    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') {
        if (i + 1 < text.length && punctuation.test(text[i + 1])) {
          out += esc(text[i + 1]); i += 2;
        } else {
          out += '\\'; i++;
        }
        continue;
      }
      if (ch === '`') {
        const run = text.slice(i).match(/^`+/)[0];
        let end = text.indexOf(run, i + run.length);
        while (end !== -1 && escapedAt(text, end)) end = text.indexOf(run, end + run.length);
        if (end !== -1) {
          let code = text.slice(i + run.length, end);
          if (/^ .* $/.test(code) && /\S/.test(code)) code = code.slice(1, -1);
          out += '<code>' + esc(code) + '</code>';
          i = end + run.length;
        } else {
          out += esc(run); i += run.length;
        }
        continue;
      }
      if (ch === '[') {
        let labelEnd = text.indexOf(']', i + 1);
        while (labelEnd !== -1 && escapedAt(text, labelEnd)) labelEnd = text.indexOf(']', labelEnd + 1);
        if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
          let destEnd = text.indexOf(')', labelEnd + 2);
          while (destEnd !== -1 && escapedAt(text, destEnd)) destEnd = text.indexOf(')', destEnd + 1);
          if (destEnd !== -1) {
            const label = text.slice(i + 1, labelEnd);
            const destination = text.slice(labelEnd + 2, destEnd);
            const href = safeHref(destination);
            // 危险链接保留可见原文，但绝不生成可点击元素。
            if (href === null) out += '[' + inline(label) + '](' + esc(destination) + ')';
            else out += '<a href="' + href + '">' + inline(label) + '</a>';
            i = destEnd + 1;
            continue;
          }
        }
        out += '['; i++;
        continue;
      }
      // 下划线不在单词内部触发强调，避免破坏标识符。
      if (ch === '_' && /[\w]/.test(text[i - 1] || '') && /[\w]/.test(text[i + 1] || '')) {
        out += '_'; i++; continue;
      }
      if (text.startsWith('***', i) || text.startsWith('___', i)) {
        const marker = text.slice(i, i + 3);
        const end = text.indexOf(marker, i + 3);
        if (end > i + 3) {
          out += '<strong><em>' + inline(text.slice(i + 3, end)) + '</em></strong>';
          i = end + 3; continue;
        }
      }
      if (paired('**', 'strong') || paired('__', 'strong') || paired('~~', 'del') ||
          paired('*', 'em') || paired('_', 'em')) continue;
      out += esc(ch); i++;
    }
    return out;
  }

  function listMatch(line) {
    const m = line.match(/^ {0,3}([-+*]|\d{1,9}[.)])(?:[\t ]+(.*))?[\t ]*$/);
    if (!m) return null;
    const ordered = /^\d/.test(m[1]);
    return { ordered, start: ordered ? parseInt(m[1], 10) : 1, content: m[2] || '' };
  }

  function horizontalRule(line) {
    return /^ {0,3}(?:(?:\*[\t ]*){3,}|(?:-[\t ]*){3,}|(?:_[\t ]*){3,})$/.test(line);
  }

  function splitRow(line) {
    const cells = [];
    let cell = '';
    let codeFence = null;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '`' && !escapedAt(line, i)) {
        const run = line.slice(i).match(/^`+/)[0];
        if (codeFence === null) codeFence = run;
        else if (codeFence === run) codeFence = null;
        cell += run; i += run.length - 1; continue;
      }
      // GFM 表格的列分隔符不能落在行内代码中；反斜杠转义的竖线也属于文本。
      if (line[i] === '|' && codeFence === null && !escapedAt(line, i)) {
        cells.push(cell.trim()); cell = '';
      } else cell += line[i];
    }
    cells.push(cell.trim());
    if (line.trim().startsWith('|') && cells[0] === '') cells.shift();
    if (line.trim().endsWith('|') && cells[cells.length - 1] === '') cells.pop();
    return cells;
  }

  function tableDelimiters(line) {
    const cells = splitRow(line);
    if (!cells.length || !cells.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
    return cells.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' :
      cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : null);
  }

  function isTable(lines, index) {
    if (index + 1 >= lines.length || !lines[index].includes('|')) return false;
    const aligns = tableDelimiters(lines[index + 1]);
    return !!aligns && splitRow(lines[index]).length === aligns.length;
  }

  function blockStart(lines, index) {
    const line = lines[index];
    return /^ {0,3}(?:#{1,6}(?:[\t ]|$)|>|`{3,}|~{3,})/.test(line) ||
      horizontalRule(line) || !!listMatch(line) || isTable(lines, index);
  }

  function tableHtml(lines, state) {
    const headers = splitRow(lines[state.i]);
    const aligns = tableDelimiters(lines[state.i + 1]);
    state.i += 2;
    const rows = [];
    while (state.i < lines.length && lines[state.i].trim() && lines[state.i].includes('|') &&
        !blockStart(lines, state.i)) {
      const row = splitRow(lines[state.i]);
      while (row.length < headers.length) row.push('');
      rows.push(row.slice(0, headers.length)); state.i++;
    }
    const attr = index => aligns[index] ? ' align="' + aligns[index] + '"' : '';
    let html = '<div class="md-table"><table><thead><tr>';
    headers.forEach((cell, index) => { html += '<th' + attr(index) + '>' + inline(cell) + '</th>'; });
    html += '</tr></thead>';
    if (rows.length) {
      html += '<tbody>';
      rows.forEach(row => {
        html += '<tr>';
        row.forEach((cell, index) => { html += '<td' + attr(index) + '>' + inline(cell) + '</td>'; });
        html += '</tr>';
      });
      html += '</tbody>';
    }
    return html + '</table></div>';
  }

  function listHtml(lines, state, first) {
    const ordered = first.ordered;
    const items = [];
    while (state.i < lines.length) {
      const match = listMatch(lines[state.i]);
      if (!match || match.ordered !== ordered) break;
      const item = [match.content];
      state.i++;
      while (state.i < lines.length) {
        const line = lines[state.i];
        if (!line.trim()) {
          const next = lines[state.i + 1] || '';
          const nextList = listMatch(next);
          if ((nextList && nextList.ordered === ordered) || /^ {2,}/.test(next)) {
            item.push(''); state.i++; continue;
          }
        }
        if (listMatch(line)) break;
        if (/^ {2,}/.test(line)) {
          item.push(line.replace(/^ {1,4}/, '')); state.i++; continue;
        }
        break;
      }
      items.push(item);
    }
    let html = '<' + (ordered ? 'ol' : 'ul') +
      (ordered && first.start !== 1 ? ' start="' + first.start + '"' : '') + '>';
    items.forEach(item => {
      html += '<li>' + (item.length === 1 ? inline(item[0]) : parseBlocks(item.join('\n'))) + '</li>';
    });
    return html + '</' + (ordered ? 'ol' : 'ul') + '>';
  }

  function parseBlocks(source) {
    const lines = source.split('\n');
    const state = { i: 0 };
    let out = '';
    while (state.i < lines.length) {
      const line = lines[state.i];
      if (!line.trim()) { state.i++; continue; }

      const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        const marker = fence[1][0];
        const size = fence[1].length;
        const code = [];
        state.i++;
        while (state.i < lines.length) {
          const close = lines[state.i].match(/^ {0,3}(`+|~+)[\t ]*$/);
          if (close && close[1][0] === marker && close[1].length >= size) { state.i++; break; }
          code.push(lines[state.i]); state.i++;
        }
        // 不解析 info string 或代码正文，避免任何属性 / HTML 注入面。
        out += '<pre><code>' + esc(code.join('\n')) + '</code></pre>';
        continue;
      }

      const heading = line.match(/^ {0,3}(#{1,6})(?:[\t ]+|$)(.*)$/);
      if (heading) {
        const level = heading[1].length;
        const content = heading[2].replace(/[\t ]+#+[\t ]*$/, '');
        out += '<h' + level + '>' + inline(content) + '</h' + level + '>';
        state.i++; continue;
      }
      if (horizontalRule(line)) { out += '<hr>'; state.i++; continue; }

      if (/^ {0,3}>/.test(line)) {
        const quote = [];
        while (state.i < lines.length && /^ {0,3}>/.test(lines[state.i])) {
          quote.push(lines[state.i].replace(/^ {0,3}> ?/, '')); state.i++;
        }
        out += '<blockquote>' + parseBlocks(quote.join('\n')) + '</blockquote>';
        continue;
      }

      if (isTable(lines, state.i)) { out += tableHtml(lines, state); continue; }

      const list = listMatch(line);
      if (list) { out += listHtml(lines, state, list); continue; }

      const paragraph = [line];
      state.i++;
      while (state.i < lines.length && lines[state.i].trim() && !blockStart(lines, state.i)) {
        paragraph.push(lines[state.i]); state.i++;
      }
      out += '<p>' + inline(paragraph.join('\n')) + '</p>';
    }
    return out;
  }

  window.markdownHtml = function markdownHtml(source) {
    return parseBlocks(String(source == null ? '' : source).replace(/\r\n?/g, '\n'));
  };
})();
