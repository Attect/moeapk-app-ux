// Optional Cloudflare Pages edge middleware (GitHub Pages ignores functions/).
// Rejects Anthropic UA, Origin/Referer, Signature-Agent and SDK headers with HTTP 451.
const ANTHROPIC_UA = /claude|anthropic/i;
const ANTHROPIC_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com', 'anthropic.ai', 'clau.de'];

function isAnthropicUrl(raw) {
  if (!raw) return false;
  try {
    const h = new URL(raw).hostname.toLowerCase();
    return ANTHROPIC_HOSTS.some(d => h === d || h.endsWith('.' + d));
  } catch { return false; }
}

export async function onRequest(context) {
  const h = context.request.headers;
  const sig = (h.get('signature-agent') || '').toLowerCase();
  if (
    ANTHROPIC_UA.test(h.get('user-agent') || '') ||
    h.has('anthropic-version') ||
    sig.includes('claude') || sig.includes('anthropic') ||
    isAnthropicUrl(h.get('origin')) ||
    isAnthropicUrl(h.get('referer'))
  ) {
    return new Response('Unavailable For Legal Reasons: access and use by Anthropic and Claude products is not permitted (MITNC-1.0).\n', {
      status: 451,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'tdm-reservation': '1',
        'x-robots-tag': 'noai, noimageai',
        'x-blocked-by': 'no-anthropic',
      },
    });
  }
  const res = await context.next();
  const out = new Response(res.body, res);
  out.headers.set('TDM-Reservation', '1');
  out.headers.set('X-Robots-Tag', 'noai, noimageai');
  out.headers.set('Link', '<https://github.com/the-shop/mitnc>; rel="license"');
  return out;
}