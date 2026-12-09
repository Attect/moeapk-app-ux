// LLM 对话子页 + LLM 推理配置子页。对应 ui/ai/LlmScreen.kt、LlmConfigScreen.kt
(function () {
  const { A, L, curSess, cfgOf, contextChoices, LLM_MODELS, LLM_CPU_THREADS, assetThumb } = window._aiShared;

  registerScreen('llm', {
    title: () => { const s = curSess(); return s ? s.title : 'LLM 对话'; },
    topRight: { icon: 'menu', act: 'llm-menu' },
    render: llmBlock
  });

  // ---------- LLM 对话（多会话 Agent） ----------
  // 布局：主区域为对话区（无会话时为新对话空态），底部输入区含模型选择 + 上下文用量；
  // 侧边抽屉（topRight 菜单键）放会话列表，抽屉底部为推理设置。
  function fmtCtx(n) {
    if (n < 1024) return String(n);
    const k = n / 1024;
    return (k < 10 ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)) + 'K';
  }

  function modelShortName(name) {
    return String(name || '').replace(/[（(].*$/, '').trim();
  }

  function reasonHtml(reasoning, open, arg, active) {
    return '<section class="think-panel' + (open ? ' open' : '') + '">' +
      '<button class="think-head" data-a="llm-reason-toggle" data-arg="' + arg + '" aria-expanded="' + (open ? 'true' : 'false') + '" title="' + (open ? '收起思考过程' : '展开思考过程') + '">' +
      icon('lightbulb') + '<span>' + (active ? '正在思考…' : '思考过程') + '</span>' + icon(open ? 'expand_less' : 'expand_more') + '</button>' +
      (open && reasoning ? '<div class="think-body">' + esc(reasoning) + (active ? '<span class="muted">▍</span>' : '') + '</div>' : '') +
      '</section>';
  }

  function fmtElapsed(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }

  function inferenceHtml(sess) {
    const p = sess && sess.infer;
    if (!p) return '';
    const prefill = p.phase === 'prefill';
    const title = prefill ? 'Prefill · 理解输入' : 'Decode · 生成回答';
    const elapsed = fmtElapsed(Date.now() - p.startedAt);
    const detail = prefill
      ? p.done + ' / ' + p.total + ' tokens · ' + p.speed.toFixed(1) + ' t/s'
      : p.done + ' tokens · ' + p.speed.toFixed(1) + ' t/s';
    const pct = prefill && p.total > 0 ? Math.min(100, Math.round(p.done / p.total * 100)) : 0;
    return '<section class="inference-status" data-phase="' + p.phase + '" aria-label="推理状态">' +
      '<div class="infer-line"><strong>' + title + '</strong><span>' + elapsed + '</span></div>' +
      '<div class="infer-line infer-detail"><span>' + detail + '</span>' + (prefill ? '<span>' + pct + '%</span>' : '<span>流式输出</span>') + '</div>' +
      (prefill
        ? '<div class="infer-meter" role="progressbar" aria-label="Prefill 进度" aria-valuemin="0" aria-valuemax="' + p.total + '" aria-valuenow="' + p.done + '"><span style="width:' + pct + '%"></span></div>'
        : '<div class="infer-meter ind" aria-hidden="true"><span></span></div>') +
      '</section>';
  }

  function llmBlock() {
    const l = L();
    const sess = curSess();
    const m = sess ? LLM_MODELS.find(x => x.id === sess.modelId) : LLM_MODELS.find(x => x.id === l.modelSel);
    const cfg = cfgOf(m.id);
    // 横屏/平板（≥920px）：会话列表常驻左栏，对话区与输入区在右（App 侧对应双栏列表详情布局）
    const wide = isWide();
    let h = wide ? '<div class="chat-page two-pane"><div class="pane-side">' + drawerListHtml(l) + '</div><div class="pane-main">'
      : '<div class="chat-page">';
    if (!sess) {
      h += '<div class="chat-empty">' + icon('smart_toy') +
        '<div style="font-size:16px;color:var(--on-surface)">新对话</div>' +
        '<div class="muted small">底部选择模型后输入消息开始；' + (wide ? '左侧可切换历史对话。' : '历史对话在右上角菜单。') + '</div></div>';
    } else {
      const key = 'llm-' + sess.id;
      const j = mock.job(key);
      if (!sess.loaded) {
        let body;
        if (j && !j.done) {
          body = '<div class="dl-status">' + esc(j.label) + (j.phase ? ' · ' + esc(j.phase) : '') + ' · ' + Math.round(j.p * 100) + '%</div>' + progress(j.p) +
            '<div style="margin-top:8px">' + textBtn('取消', 'llm-cancel', sess.id, 'danger') + '</div>';
        } else {
          body = '<div class="dl-status">模型未加载</div><div style="margin-top:8px">' +
            btn(sess.local ? '加载模型' : '下载并加载（' + fmtSize(sess.size) + '）', 'llm-reload', sess.id, 'small') + '</div>';
        }
        h += '<div style="padding-top:8px">' + card(body) + '</div>';
      } else {
        h += '<div class="chat-scroll"><div id="chat">';
        sess.messages.forEach((msg, mi) => {
          if (msg.role === 'sys') { h += '<div class="msg-row"><div class="msg-card sys">' + esc(msg.text) + '</div></div>'; return; }
          h += '<div class="msg-row">' + (msg.role === 'ai' ? '<img class="msg-mascot" src="assets/chara-head.webp" alt="">' : '') +
            '<div class="msg-card ' + msg.role + '">' +
            (msg.img != null ? assetThumb({ hue: msg.img }, 'msg-img') : '') +
            (msg.reasoning ? reasonHtml(msg.reasoning, !!msg.reasonOpen, mi, false) : '') +
            (msg.text ? (msg.role === 'ai' ? '<div class="markdown">' + markdownHtml(msg.text) + '</div>' : esc(msg.text)) : '') + '</div></div>';
          // L8：AI 消息用量（tokens / tps / 投机接受率）
          if (msg.role === 'ai' && msg.meta) h += '<div class="msg-meta">' + esc(msg.meta) + '</div>';
          // F8 消息操作：AI 最后一条 → 复制/重新生成；用户最后一条 → 编辑重发
          const isLastAi = msg.role === 'ai' && mi === sess.messages.length - 1 && !sess.thinking;
          const isLastUser = msg.role === 'user' && mi === sess.messages.length - 1 && !sess.thinking;
          if (isLastAi) {
            h += '<div class="msg-actions"><button data-a="llm-copy" data-arg="' + mi + '" title="复制">' + icon('content_copy') + '</button>' +
              '<button data-a="llm-regen" title="重新生成">' + icon('refresh') + '</button></div>';
          } else if (isLastUser) {
            h += '<div class="msg-actions"><button data-a="llm-edit-last" title="编辑并重新发送">' + icon('edit') + '</button></div>';
          }
        });
        if (sess.thinking && sess.infer?.phase !== 'prefill') {
          h += '<div class="msg-row"><img class="msg-mascot" src="assets/chara-head.webp" alt=""><div class="msg-card ai">' +
            (l.think ? reasonHtml(sess.reasoning || '', sess.thinkPhase || !!sess.reasonOpen, 'stream', sess.thinkPhase) : '') +
            (sess.partial ? '<div class="markdown">' + markdownHtml(sess.partial) + '</div>' : '') +
            (sess.thinkPhase ? '' : '<span class="muted">▍</span>') + '</div></div>';
        }
        h += '</div><button class="chat-latest' + (S.x.llmFollow === false ? ' on' : '') + '" data-a="llm-latest">' + icon('expand_more') + '<span>回到最新</span></button></div>';
      }
    }
    // 底部输入区：模型选择 + 上下文用量；附件 + 输入 + 发送
    const tokens = sess ? sess.tokens : 0;
    const pct = Math.min(100, Math.round(tokens / cfg.ctxLen * 100));
    const attId = sess ? sess.attach : l.attach;
    const att = attId && (S.x.assets || []).find(a => a.id === attId);
    // 输入区提示行（与 App 端 InputArea 同一套互斥规则，同一时刻最多一行）：
    // 会话已建但模型未就绪 → 加载中（此时「先发送一条消息」已是过时建议——消息已发出，
    //   模型是在发送后的队列任务里加载的，大模型可能要好几分钟）；
    // 已就绪但无视觉能力 → 不支持附件；新对话未发过消息 → 发送后可知。
    let hint = null;
    if (!m) hint = '请先选择模型；目录推荐模型会在首次发送时自动下载。';
    else if (sess && !sess.loaded) hint = '模型加载中，附件能力加载完成后可知…';
    else if (sess && !sess.multiModal) hint = '当前模型不支持图片附件';
    else if (!sess) hint = '附件能力需模型加载后生效：先发送一条消息即可知当前模型是否支持图片。';
    h += inferenceHtml(sess);
    h += '<div class="composer">' +
      '<div class="composer-top">' +
      '<button class="model-select" data-a="llm-pick" title="' + esc(m.name) + '">' + icon('smart_toy') + '<span>' + esc(modelShortName(m.name)) + '</span>' + icon('expand_more') + '</button>' +
      // 思考仅保留图标开关；完整状态交给 aria/title，避免用大 chip 挤压模型名。
      (m.think ? '<button class="think-toggle' + (l.think ? ' on' : '') + '" data-a="llm-think" aria-label="深度思考" aria-pressed="' + (l.think ? 'true' : 'false') + '" title="深度思考">' + icon('lightbulb') + '</button>' : '') +
      '<div class="ctx"><span>' + fmtCtx(Math.round(tokens)) + ' / ' + fmtCtx(cfg.ctxLen) + '</span></div></div>' +
      '<div class="context-meter" role="progressbar" aria-label="上下文占用" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><span class="' + (pct > 80 ? 'hot' : '') + '" style="width:' + pct + '%"></span></div>' +
      '<div class="msg-row">' +
      '<button class="icbtn" data-a="llm-attach" title="附加图片">' + icon('image') + '</button>';
    if (att) h += '<button class="attach-chip" data-a="llm-unattach" title="移除附件">' + assetThumb(att, 'th') + '<span>' + icon('close') + '</span></button>';
    h += '<input class="field-input" style="flex:1" data-keep="llm-q" data-kb="1" placeholder="输入消息…">' +
      (sess && sess.thinking ?
        '<button class="btn stop" style="min-height:48px;padding:0 18px" data-a="llm-stop">' + icon('stop') + '</button>' :
        '<button class="btn" style="min-height:48px;padding:0 18px" data-a="llm-send">' + icon('send') + '</button>') + '</div>' +
      (hint ? '<div class="composer-hint">' + esc(hint) + '</div>' : '') +
      '</div>';
    if (!wide && S.x.llmDrawer) h += drawerHtml(l);
    return h + (wide ? '</div></div>' : '</div>');
  }

  // 会话列表主体：抽屉（窄屏 overlay）与双栏侧栏（≥920px 常驻）共用
  function drawerListHtml(l) {
    const items = l.sessions.map(s =>
      '<div class="d-sess' + (l.cur === s.id ? ' on' : '') + '" data-a="llm-switch" data-arg="' + s.id + '">' +
      '<div class="d-body"><div class="d-title">' + esc(s.title) + '</div>' +
      '<div class="d-sub">' + esc(s.modelName) + (s.loaded ? '' : ' · 加载中') + (s.snapshot ? ' · ⚡' : '') + '</div></div>' +
      '<button class="d-del" data-a="llm-snap" data-arg="' + s.id + '" title="' + (s.snapshot ? '快照管理' : '保存 KV 快照') + '">' + icon(s.snapshot ? 'bolt' : 'save') + '</button>' +
      '<button class="d-del" data-a="llm-del-sess" data-arg="' + s.id + '" title="删除">' + icon('close') + '</button></div>').join('');
    return '<div class="d-head"><span>对话</span><span class="muted small">' + l.sessions.length + ' 个</span></div>' +
      '<div style="padding:0 12px 10px">' + btn('＋ 新建对话', 'llm-new-chat', null, 'small block ghost') + '</div>' +
      '<div class="d-list">' + (items || '<div class="muted small center" style="padding:24px 0">暂无历史对话</div>') + '</div>' +
      '<div class="d-foot" data-a="llm-settings">' + icon('settings') + '<span>推理设置</span></div>';
  }
  function drawerHtml(l) {
    return '<div class="drawer-mask" data-a="llm-drawer-close"><div class="drawer" data-a="drawer-body">' +
      drawerListHtml(l) + '</div></div>';
  }

  action('llm-menu', () => { S.x.llmDrawer = true; render(); });
  action('llm-drawer-close', () => { S.x.llmDrawer = false; render(); });
  action('llm-new-chat', () => { const l = L(); l.cur = null; l.attach = null; S.x.llmDrawer = false; S.x.llmFollow = true; renderChat(); });
  action('llm-switch', ds => { L().cur = ds.arg; S.x.llmDrawer = false; S.x.llmFollow = true; renderChat(); });

  // 底部模型选择对话框（新对话态选 modelSel；有消息会话换模型则另起新对话）
  action('llm-pick', () => {
    const l = L(); const sess = curSess();
    const curId = sess ? sess.modelId : l.modelSel;
    showDialog({
      title: '选择模型',
      body: LLM_MODELS.map(m =>
        '<div class="li"><div class="li-body"><div class="li-title" style="font-weight:400">' + esc(m.name) +
        (m.multiModal ? ' <span class="badge soft">多模态</span>' : '') + (m.local ? ' <span class="badge soft">本地</span>' : '') + '</div>' +
        '<div class="li-sub">' + fmtSize(m.size) + (m.multiModal ? ' · 支持图片输入' : '') + '</div></div>' +
        (curId === m.id ? '<span class="badge soft">当前</span>' : textBtn('选用', 'llm-pick-choose', JSON.stringify(m))) + '</div>').join(''),
      actions: [{ label: '取消' }]
    });
  });
  action('llm-pick-choose', ds => {
    const m = JSON.parse(ds.arg);
    const l = L(); const sess = curSess();
    closeDialog();
    if (!sess) { l.modelSel = m.id; l.attach = null; render(); return; }
    if (!sess.messages.length) {
      mock.resetJob('llm-' + sess.id);
      sess.modelId = m.id; sess.modelName = m.name; sess.multiModal = m.multiModal;
      sess.local = m.local; sess.size = m.size; sess.loaded = false; sess.attach = null;
      startSessJob(sess); render(); return;
    }
    // 已有对话：保留旧会话，以新模型开新对话
    l.modelSel = m.id; l.attach = null;
    const ns = createSession(m);
    l.cur = ns.id;
    startSessJob(ns);
    render();
  });
  function createSession(m) {
    const l = L();
    const sess = {
      id: 's' + Date.now() + Math.floor(Math.random() * 999), title: '新对话',
      modelId: m.id, modelName: m.name, multiModal: m.multiModal,
      local: m.local, size: m.size, messages: [], tokens: 0, attach: null
    };
    l.sessions.unshift(sess);
    return sess;
  }
  function startSessJob(sess) {
    const key = 'llm-' + sess.id;
    if (sess.local) mock.startJob(key, '加载模型', 1800, ['加载权重', '预热 KV 缓存']);
    else mock.startJob(key, '下载并加载 ' + sess.modelName, 3600, ['准备引擎', '下载模型', '校验', '加载权重']);
    const t = setInterval(() => {
      if (mock.isJobDone(key)) {
        sess.loaded = true; clearInterval(t);
        if (sess.pending) { sess.pending = false; doReply(sess); }
        render();
      }
    }, 300);
  }
  // 先模拟真实批次的 Prefill，再进入 Decode；速度只按已处理 token / 阶段耗时计算。
  function doReply(sess) {
    sess.thinking = true; sess.partial = '';
    sess.reasoning = L().think ? '先理解用户的问题，再组织简洁、准确的回答。' : '';
    sess.reasonOpen = false;
    sess.infer = { phase: 'prefill', done: 0, total: 640, speed: 0, startedAt: Date.now() };
    function beginDecode() {
      if (!sess.thinking) return;
      sess.infer = { phase: 'decode', done: 0, total: 0, speed: 0, startedAt: Date.now() };
      if (L().think) {
        sess.thinkPhase = true;
        render();
        setTimeout(() => { if (sess.thinking) { sess.thinkPhase = false; startStream(sess); } }, 1200);
      } else {
        startStream(sess);
      }
    }
    render();
    const t = setInterval(() => {
      if (!sess.thinking) { clearInterval(t); return; }
      sess.infer.done = Math.min(sess.infer.total, sess.infer.done + 32);
      sess.infer.speed = sess.infer.done / Math.max(.001, (Date.now() - sess.infer.startedAt) / 1000);
      renderChat();
      if (sess.infer.done >= sess.infer.total) {
        clearInterval(t);
        setTimeout(beginDecode, 200);
      }
    }, 180);
  }
  // 重绘流式气泡时保留用户阅读位置；仅跟随模式自动贴底。
  function renderChat() {
    const old = document.getElementById('chat');
    const top = old ? old.scrollTop : 0;
    render();
    const c = document.getElementById('chat');
    if (!c) return;
    if (S.x.llmFollow === false) c.scrollTop = Math.min(top, Math.max(0, c.scrollHeight - c.clientHeight));
    else {
      S.x.llmProgrammaticScroll = true;
      c.scrollTop = c.scrollHeight;
    }
    const b = document.querySelector('.chat-latest');
    if (b) b.classList.toggle('on', S.x.llmFollow === false);
  }
  action('llm-latest', () => {
    S.x.llmFollow = true;
    S.x.llmProgrammaticScroll = true;
    const c = document.getElementById('chat');
    if (c) c.scrollTo({ top: c.scrollHeight, behavior: 'smooth' });
    const b = document.querySelector('.chat-latest');
    if (b) b.classList.remove('on');
  });
  function chatUserScrollIntent(ev) {
    const c = ev.target && ev.target.closest ? ev.target.closest('#chat') : null;
    if (c) S.x.llmProgrammaticScroll = false;
  }
  document.addEventListener('pointerdown', chatUserScrollIntent, true);
  document.addEventListener('wheel', chatUserScrollIntent, { capture: true, passive: true });
  document.addEventListener('scroll', ev => {
    const c = ev.target;
    if (!c || c.id !== 'chat') return;
    const atBottom = c.scrollHeight - c.scrollTop - c.clientHeight <= 24;
    if (S.x.llmProgrammaticScroll) {
      if (atBottom) {
        S.x.llmProgrammaticScroll = false;
        S.x.llmFollow = true;
      }
      return;
    }
    S.x.llmFollow = atBottom;
    const b = document.querySelector('.chat-latest');
    if (b) b.classList.toggle('on', !atBottom);
  }, true);
  action('llm-think', () => { const l = L(); l.think = !l.think; render(); });
  action('llm-reason-toggle', ds => {
    const sess = curSess();
    if (!sess) return;
    if (ds.arg === 'stream') sess.reasonOpen = !sess.reasonOpen;
    else {
      const msg = sess.messages[+ds.arg];
      if (msg) msg.reasonOpen = !msg.reasonOpen;
    }
    renderChat();
  });
  function startStream(sess) {
    S.x.llmFollow = true;
    renderChat();
    const lastUser = [...sess.messages].reverse().find(x => x.role === 'user');
    const received = '我已收到你的消息' + (lastUser && lastUser.img != null ? '和附上的图片' : '') +
      '。先把它整理成一份**清晰、可执行**的行动笔记。';
    const reply = [
      '## 为你整理好了',
      '',
      received,
      '',
      '### 接下来可以这样做',
      '',
      '1. **明确目标**：写下最想解决的一件事。',
      '2. **拆小步骤**：先完成十分钟内能开始的部分。',
      '3. 留出一点时间复盘，再决定下一步。',
      '',
      '> 不必一次做完，保持稳定的节奏更重要。',
      '',
      '可以把当前重点记为 `下一步：开始行动`，再按下面的顺序推进：',
      '',
      '```text',
      '确认目标 → 完成一个清晰的小步骤 → 回顾收获',
      '```',
      '',
      '| 阶段 | 关注点 |',
      '| --- | --- |',
      '| 开始 | 小而明确 |',
      '| 进行 | 保持专注 |',
      '| 回顾 | 记录收获 |',
      '',
      '---',
      '',
      '如果你有更具体的场景，我也可以继续帮你细化。'
    ].join('\n');
    let i = 0;
    const t = setInterval(() => {
      // 已被停止：丢弃后续输出
      if (!sess.thinking) { clearInterval(t); return; }
      sess.partial = reply.slice(0, i += 4);
      sess.infer.done += 4;
      sess.infer.speed = sess.infer.done / Math.max(.001, (Date.now() - sess.infer.startedAt) / 1000);
      if (i >= reply.length) {
        clearInterval(t);
        // L8：用量回传（tokens / tps）；L3：投机解码接受率
        const spec = cfgOf(sess.modelId).spec;
        const tokens = Math.round(reply.length / 2);
        const tps = (14 + Math.random() * 8).toFixed(1);
        sess.messages.push({ role: 'ai', reasoning: sess.reasoning || null, text: reply, meta: tokens + ' tokens · ' + tps + ' t/s' + (spec === 'off' ? '' : ' · 接受率 ' + (spec === 'mtp' ? '62%' : '38%')) });
        sess.tokens += tokens;
        sess.thinking = false;
        sess.infer = null;
        sess.reasoning = '';
        sess.reasonOpen = false;
      }
      renderChat();
    }, 60);
  }
  action('llm-stop', () => {
    const sess = curSess();
    if (!sess) return;
    sess.thinking = false; sess.thinkPhase = false; sess.infer = null;
    if (sess.partial || sess.reasoning) {
      sess.messages.push({ role: 'ai', reasoning: sess.reasoning || null, text: sess.partial });
      sess.tokens += sess.partial.length / 2;
      sess.partial = '';
      sess.reasoning = '';
      sess.reasonOpen = false;
    }
    render();
  });
  // F8：复制 / 重新生成 / 编辑重发
  action('llm-copy', ds => {
    const sess = curSess();
    const msg = sess && sess.messages[+ds.arg];
    if (!msg) return;
    try { navigator.clipboard.writeText(msg.text); } catch (e) { /* file:// 或无权限时忽略 */ }
    toast('已复制到剪贴板');
  });
  action('llm-regen', () => {
    const sess = curSess();
    if (!sess || sess.thinking) return;
    // 移除最后一条 AI 回复（若有），保留用户提问，重新生成
    const last = sess.messages[sess.messages.length - 1];
    if (last && last.role === 'ai') { sess.tokens = Math.max(0, sess.tokens - last.text.length / 2); sess.messages.pop(); }
    doReply(sess);
  });
  action('llm-edit-last', () => {
    const sess = curSess();
    if (!sess || sess.thinking) return;
    const last = sess.messages[sess.messages.length - 1];
    if (!last || last.role !== 'user') return;
    // 移除末尾 user+ai 对，文本回填输入框重新编辑
    sess.messages.pop();
    if (sess.messages.length && sess.messages[sess.messages.length - 1].role === 'ai') sess.messages.pop();
    keepSet('llm-q', last.text || '');
    if (sess.title !== '新对话' && sess.messages.filter(m => m.role === 'user').length === 0) sess.title = '新对话';
    render();
    toast('已载入上一条消息，修改后重新发送');
  });
  action('llm-del-sess', ds => confirmDialog('删除会话', '将删除该会话的全部对话记录。', '删除', () => {
    const l = L();
    mock.resetJob('llm-' + ds.arg);
    l.sessions = l.sessions.filter(s => s.id !== ds.arg);
    if (l.cur === ds.arg) l.cur = (l.sessions[0] || {}).id || null;
    render();
  }, true));
  // L2：会话 KV 快照——保存/恢复免 prefill（对应 native llama_state_seq_save/load_file）
  action('llm-snap', ds => {
    const l = L();
    const s = l.sessions.find(x => x.id === ds.arg);
    if (!s) return;
    if (!s.snapshot) {
      if (!s.loaded) { toast('模型加载后才能保存 KV 快照'); return; }
      // 体积按上下文长度估算（KV Q8_0 约 48MB / 1024 tokens，演示口径）
      const bytes = Math.round(cfgOf(s.modelId).ctxLen / 1024 * 48 * 1e6);
      s.snapshot = { bytes, date: '10-12' };
      toast('已保存 KV 快照（' + fmtSize(bytes) + '），恢复时跳过预填充');
      render(); return;
    }
    showDialog({
      title: 'KV 快照（' + fmtSize(s.snapshot.bytes) + '）',
      body: '<div class="muted" style="font-size:13px">保存于 ' + s.snapshot.date + '。恢复快照直接还原 KV 缓存、跳过预填充；对话记录保留不变。</div>',
      actions: [
        {
          label: '恢复快照（免重放）', style: 'filled', run: () => {
            mock.resetJob('llm-' + s.id);
            l.cur = s.id; s.loaded = true;
            if (!s.restoredOnce) {
              s.restoredOnce = true;
              s.messages.push({ role: 'sys', text: '已从快照恢复，跳过预填充（约 ' + fmtSize(s.snapshot.bytes) + ' KV）' });
            }
            S.x.llmDrawer = false; render();
          }
        },
        {
          label: '删除快照', style: 'danger', run: () => {
            const bak = s.snapshot; s.snapshot = null;
            toast('已删除快照', { act: 'llm-snap-undo', arg: JSON.stringify({ id: s.id, snap: bak }), label: '撤销' });
            render();
          }
        },
        { label: '取消' }
      ]
    });
  });
  action('llm-snap-undo', ds => {
    const dct = JSON.parse(ds.arg);
    const s = L().sessions.find(x => x.id === dct.id);
    if (s) { s.snapshot = dct.snap; render(); }
  });
  action('llm-reload', ds => {
    const sess = L().sessions.find(s => s.id === ds.arg);
    if (sess) startSessJob(sess);
    render();
  });
  action('llm-cancel', ds => { mock.resetJob('llm-' + ds.arg); render(); });
  // 抽屉底部"推理设置"：按当前会话模型（无会话则按 modelSel）进入配置页
  action('llm-settings', () => {
    const sess = curSess();
    const id = sess ? sess.modelId : L().modelSel;
    S.x.lcId = id;
    S.x.llmDrawer = false;
    nav.push('llm-config', id);
  });

  action('llm-attach', () => {
    const l = L();
    const sess = curSess();
    const canImg = sess ? sess.multiModal : (LLM_MODELS.find(x => x.id === l.modelSel) || {}).multiModal;
    if (!canImg) {
      if (sess) sess.messages.push({ role: 'sys', text: '当前模型不支持图片输入，附件已忽略' });
      else toast('当前模型不支持图片输入');
      render(); return;
    }
    const imgs = (S.x.assets || []).filter(a => a.kind === 'image');
    showDialog({
      title: '选择图片（素材库）',
      body: imgs.length ? '<div class="pick-grid">' + imgs.map(a =>
        '<div class="pick-cell" data-a="llm-pick-img" data-arg="' + a.id + '" title="' + esc(a.label) + '" style="background:linear-gradient(165deg,hsl(' + a.hue + ',62%,64%),hsl(' + ((a.hue + 60) % 360) + ',48%,30%))"></div>').join('') + '</div>'
        : emptyHint('素材库暂无图片，请先到素材页导入'),
      actions: [{ label: '取消' }]
    });
  });
  action('llm-pick-img', ds => {
    const l = L(); const sess = curSess();
    if (sess) sess.attach = ds.arg; else l.attach = ds.arg;
    closeDialog(); render();
  });
  action('llm-unattach', () => {
    const l = L(); const sess = curSess();
    if (sess) sess.attach = null; else l.attach = null;
    render();
  });

  action('llm-send', () => {
    const l = L();
    let sess = curSess();
    const q = ((S.x.keep && S.x.keep['llm-q']) || '').trim();
    const imgId = sess ? sess.attach : l.attach;
    if (!q && !imgId) return;
    if (sess && (!sess.loaded || sess.thinking)) return;
    if (!sess) {
      // 新对话：以当前所选模型建会话（首条消息触发下载/加载，就绪后自动回复）
      const m = LLM_MODELS.find(x => x.id === l.modelSel) || LLM_MODELS[0];
      sess = createSession(m);
      l.cur = sess.id;
      startSessJob(sess);
    }
    const img = imgId && (S.x.assets || []).find(a => a.id === imgId);
    sess.messages.push({ role: 'user', text: q, img: img ? img.hue : null });
    if (sess.title === '新对话' && q) sess.title = q.slice(0, 12) + (q.length > 12 ? '…' : '');
    sess.tokens += q.length / 2 + (imgId ? 512 : 0); // 图片按固定 token 估算
    sess.attach = null; l.attach = null;
    keepSet('llm-q', '');
    // 接近上下文上限时自动压缩
    const cfg = cfgOf(sess.modelId);
    if (sess.tokens > cfg.ctxLen * 0.8) {
      const n = sess.messages.filter(x => x.role !== 'sys').length;
      sess.tokens = Math.round(sess.tokens * 0.5);
      sess.messages.push({ role: 'sys', text: '上下文接近上限，已自动压缩 ' + n + ' 条历史消息' });
    }
    if (!sess.loaded) { sess.pending = true; render(); return; }
    doReply(sess);
  });

  // ---------- LLM 推理配置（子页，按模型独立保存） ----------
  registerScreen('llm-config', {
    title: 'LLM 推理配置',
    render(arg) {
      S.x.lcId = arg || S.x.lcId;
      const m = LLM_MODELS.find(x => x.id === S.x.lcId) || { name: S.x.lcId };
      const cfg = cfgOf(S.x.lcId);
      const ctx = contextChoices(m);
      const sl = (label, k, min, max, step, fmt) => {
        const fill = Math.round((cfg[k] - min) / (max - min) * 100);
        return '<label class="slider-row"><span class="li-title">' + esc(label) + ' ' + fmt(cfg[k]) + '</span>' +
          '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + cfg[k] + '" class="slider" data-live="lc-set" data-k="' + k + '" style="--fill:' + fill + '%"></label>';
      };
      let h = '<div class="dl-status" style="padding:8px 2px 0">当前模型：' + esc(m.name) + '</div>';
      h += card(
        // L8：系统提示词可编辑（原固定文案改为按模型可配）
        '<label class="field"><span class="field-label">系统提示词</span>' +
        '<textarea class="field-input" rows="3" data-live="lc-sysprompt">' + esc(cfg.sysprompt) + '</textarea></label>' +
        '<div class="muted small" style="padding-top:6px">上下文长度</div><div class="chip-row wrap" style="padding-top:4px">' +
        ctx.values.map(n => chip(n, cfg.ctxLen === n, 'lc-ctx', n)).join('') + '</div>' +
        '<div class="field-cap">模型最大 ' + ctx.max + ' tokens，可向上选择到该值；较大上下文会增加内存占用和预填充时间，不默认拉满。</div>' +
        '<div class="muted small" style="padding-top:6px">输出上限</div><div class="chip-row wrap" style="padding-top:4px">' +
        [1024, 2048, 4096, 8192, 16384, 32768].map(n => chip(n, cfg.maxOutput === n, 'lc-max-output', n)).join('') + '</div>' +
        '<div class="field-cap">单次生成最多输出的 token 数；实际仍受剩余上下文限制。</div>' +
        '<label class="field"><span class="field-label">种子（-1 为随机）</span>' +
        '<input class="field-input" type="number" value="' + cfg.seed + '" data-live="lc-seed"></label>' +
        // L4：采样参数完整透出（top_k / top_p / min_p / 重复惩罚，每次请求即时生效）
        sl('推理强度（温度）', 'temp', 0, 1.5, 0.05, v => (+v).toFixed(2)) +
        sl('top_k', 'topK', 0, 100, 1, v => v) +
        sl('top_p', 'topP', 0, 1, 0.01, v => (+v).toFixed(2)) +
        sl('min_p', 'minP', 0, 0.5, 0.01, v => (+v).toFixed(2)) +
        sl('重复惩罚', 'penalty', 0.8, 1.5, 0.01, v => (+v).toFixed(2)) +
        '<div class="muted small" style="padding-top:6px">推理方式</div><div class="chip-row wrap" style="padding-top:4px">' +
        ['cpu', 'gpu'].map(d => chip(d.toUpperCase(), cfg.device === d, 'lc-device', d)).join('') + '</div>' +
        '<div class="field-cap">CPU 或 GPU（OpenCL）；切换后下一次请求自动重载。当前引擎没有 NPU 档位。</div>' +
        sl('线程数', 'threads', 1, LLM_CPU_THREADS, 1, v => v) +
        sl('微批大小', 'batch', 8, 512, 8, v => v) +
        '<div class="field-cap">prompt 单次物理计算 token 数；负载参数变化自动重载，采样参数无需重载。</div>' +
        '<div class="muted small" style="padding-top:6px">KV 缓存量化</div><div class="chip-row wrap" style="padding-top:4px">' +
        ['FP16', 'Q8_0', 'Q4_0'].map(kv => chip(kv, cfg.kv === kv, 'lc-kv', kv)).join('') + '</div>' +
        // L3：自投机按请求切换；mrope 由 native 自动回落普通解码，MTP 不做空头档位
        '<div class="muted small" style="padding-top:6px">生成加速（投机解码）</div><div class="chip-row wrap" style="padding-top:4px">' +
        [['off', '关闭'], ['ngram', '自投机']].map(x => chip(x[1], cfg.spec === x[0], 'lc-spec', x[0])).join('') + '</div>' +
        '<div class="field-cap">自投机在已生成文本中找草稿，无需额外模型文件；下一次请求生效，不重载权重。</div>' +
        // L6：空闲自动卸载
        '<div class="muted small" style="padding-top:6px">模型常驻</div><div class="chip-row wrap" style="padding-top:4px">' +
        [['always', '常驻'], ['3', '3 分钟'], ['10', '10 分钟'], ['30', '30 分钟']].map(x => chip(x[1], cfg.resident === x[0], 'lc-resident', x[0])).join('') + '</div>' +
        '<div class="field-cap">超时未使用将卸载模型释放内存，下次对话自动重载。</div>');
      h += '<div style="margin-top:12px;display:flex;gap:8px">' +
        btn('恢复默认', 'lc-reset', null, 'ghost') + btn('完成', 'lc-done', null, 'flex') + '</div>';
      h += '<div class="muted small center" style="padding:12px">采样参数、输出上限与生成加速按请求生效；负载参数变化自动重载。配置按模型独立保存。</div>';
      return h;
    }
  });
  const LC_FMT = { temp: v => (+v).toFixed(2), topP: v => (+v).toFixed(2), minP: v => (+v).toFixed(2), penalty: v => (+v).toFixed(2) };
  action('lc-set', (ds, el) => {
    const cfg = cfgOf(S.x.lcId); const k = ds.k;
    cfg[k] = +el.value;
    const min = +el.min, max = +el.max;
    el.style.setProperty('--fill', Math.round((el.value - min) / (max - min) * 100) + '%');
    const lb = el.parentElement.querySelector('.li-title');
    if (lb) {
      const base = lb.textContent.replace(/ [\d.]+$/, '');
      lb.textContent = base + ' ' + ((LC_FMT[k] || (v => v))(cfg[k]));
    }
  });
  action('lc-seed', (ds, el) => { cfgOf(S.x.lcId).seed = +el.value; });
  action('lc-device', ds => { cfgOf(S.x.lcId).device = ds.arg; render(); });
  action('lc-ctx', ds => { cfgOf(S.x.lcId).ctxLen = +ds.arg; render(); });
  action('lc-max-output', ds => { cfgOf(S.x.lcId).maxOutput = +ds.arg; render(); });
  action('lc-kv', ds => { cfgOf(S.x.lcId).kv = ds.arg; render(); });
  action('lc-spec', ds => { cfgOf(S.x.lcId).spec = ds.arg; render(); });
  action('lc-resident', ds => { cfgOf(S.x.lcId).resident = ds.arg; render(); });
  action('lc-sysprompt', (ds, el) => { cfgOf(S.x.lcId).sysprompt = el.value; });
  action('lc-reset', () => { S.x.llmCfg[S.x.lcId] = Object.assign({}, LLM_DEF); render(); });
  action('lc-done', () => nav.pop());
})();
