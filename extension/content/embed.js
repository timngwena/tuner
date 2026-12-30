// Runs inside YouTube's embed pages, and only does anything when the page is
// framed by Tuner itself. Embeds on other sites are left alone.
(() => {
  const tuner = 'chrome-extension://' + chrome.runtime.id;
  const parent = location.ancestorOrigins && location.ancestorOrigins[0];
  if (parent !== tuner) return;

  const bridge = new URLSearchParams(location.search).get('bridge');
  if (!bridge) {
    // The player: mark the page so embed.css can hide YouTube's own suggestions
    // (the end-of-video grid and "more videos" on pause).
    document.documentElement.setAttribute('data-tuner-embed', '');
    return;
  }

  // The hidden helper frame: YouTube's JSON interface only answers requests
  // made from youtube.com, so Tuner's pages send their lookups through here.
  // Signed out, public data only, and only these endpoints.
  window.stop();
  const allowed = new Set(['browse', 'navigation/resolve_url']);
  const port = chrome.runtime.connect({ name: bridge });
  port.onMessage.addListener(async ({ id, endpoint, body }) => {
    if (!allowed.has(endpoint)) return port.postMessage({ id, error: 'Request not allowed.' });
    try {
      const res = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      port.postMessage({ id, ok: res.ok, status: res.status, text: await res.text() });
    } catch (err) {
      port.postMessage({ id, error: String(err.message || err) });
    }
  });
})();
