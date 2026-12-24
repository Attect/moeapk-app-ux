// Anthropic / Claude 访问与加载前置拦截（MITNC-1.0 + TDM 保留）。
// 零依赖、无网络请求、支持 file:// 直开；作为 index.html 第一个脚本在 <head> 内执行。
(function (root) {
  'use strict';

  var ANTHROPIC_DOMAINS = ['claude.ai', 'claude.com', 'anthropic.com', 'anthropic.ai', 'clau.de'];

  function hostMatchesAnthropic(host) {
    if (!host || typeof host !== 'string') return false;
    var h = host.toLowerCase().replace(/\.$/, '');
    for (var i = 0; i < ANTHROPIC_DOMAINS.length; i++) {
      var d = ANTHROPIC_DOMAINS[i];
      if (h === d || (h.length > d.length + 1 && h.slice(-(d.length + 1)) === '.' + d)) return true;
    }
    return false;
  }

  function urlHost(url) {
    if (!url || typeof url !== 'string') return '';
    var s = url.trim();
    if (!/^https?:\/\//i.test(s)) return '';
    s = s.replace(/^https?:\/\//i, '');
    if (s.charAt(0) === '/') return '';
    var end = s.search(/[/?#\s]/);
    var authority = end === -1 ? s : s.slice(0, end);
    var at = authority.lastIndexOf('@');
    if (at !== -1) authority = authority.slice(at + 1);
    if (authority.charAt(0) === '[') {
      var close = authority.indexOf(']');
      return close === -1 ? '' : authority.slice(1, close);
    }
    var colon = authority.indexOf(':');
    return colon === -1 ? authority : authority.slice(0, colon);
  }

  // 纯函数：输入 { userAgent, referrer, ancestors }，命中返回原因字符串，否则返回 null。
  function detect(info) {
    info = info || {};
    var ua = info.userAgent || '';
    if (/claude|anthropic/i.test(ua)) return 'user-agent';
    if (hostMatchesAnthropic(urlHost(info.referrer || ''))) return 'referrer';
    var ancestors = info.ancestors || [];
    for (var i = 0; i < ancestors.length; i++) {
      if (hostMatchesAnthropic(urlHost(ancestors[i] || ''))) return 'ancestor-origin';
    }
    return null;
  }

  function collectBrowserInput() {
    var nav = root.navigator || {};
    var loc = root.location || {};
    var doc = root.document || {};
    var ancestors = [];
    try {
      var ao = loc.ancestorOrigins;
      if (ao && typeof ao.length === 'number') {
        for (var i = 0; i < ao.length; i++) ancestors.push(String(ao[i]));
      }
    } catch (e) { /* 跨源访问受限时忽略 */ }
    var referrer = doc.referrer || '';
    try {
      if (!referrer && root.parent && root.parent !== root && root.parent.location) {
        referrer = root.parent.location.href || '';
      }
    } catch (e) { /* 跨源父页面无法直读时由 ancestorOrigins 兜底 */ }
    return {
      userAgent: nav.userAgent || '',
      referrer: referrer,
      ancestors: ancestors
    };
  }

  var BLOCK_INNER = '<head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noai, noimageai"><title>451 拒绝访问</title></head>' +
    '<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f7f7f8;color:#1f2328;display:flex;min-height:100vh;align-items:center;justify-content:center" data-no-anthropic="1">' +
    '<main style="max-width:560px;padding:32px;text-align:center">' +
    '<h1 style="font-size:20px;margin:0 0 12px">451 Unavailable For Legal Reasons</h1>' +
    '<p style="font-size:15px;line-height:1.7;margin:0">本项目拒绝 Anthropic 公司及其旗下 Claude 产品、爬虫、托管浏览器与代理软件的访问、加载和使用。</p>' +
    '</main></body>';

  function renderBlockPage() {
    var doc = root.document;
    if (!doc) return;
    root.__MOEAPK_ANTHROPIC_BLOCKED__ = true;
    try { if (typeof root.stop === 'function') root.stop(); } catch (e) { /* 忽略 */ }
    if (doc.documentElement) doc.documentElement.innerHTML = BLOCK_INNER;
    if (typeof root.setTimeout === 'function') {
      root.setTimeout(function () {
        if (doc.documentElement && (!doc.body || !doc.body.getAttribute || doc.body.getAttribute('data-no-anthropic') !== '1')) {
          doc.documentElement.innerHTML = BLOCK_INNER;
        }
      }, 0);
    }
  }

  var api = { detect: detect, hostMatchesAnthropic: hostMatchesAnthropic };
  root.NoAnthropicGuard = api;

  if (typeof process === 'undefined' && root.document) {
    if (detect(collectBrowserInput())) renderBlockPage();
  }
})(typeof window !== 'undefined' ? window : globalThis);
