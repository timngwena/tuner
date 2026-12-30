// Reads public YouTube data. No API key and no Google sign-in prompt: channel
// lookups and the back-catalogue use the JSON interface YouTube's own website
// uses, and new videos come from each channel's RSS feed.

const YT = 'https://www.youtube.com';
const CHANNEL_ID = /^UC[\w-]{22}$/;
const VIDEO_ID = /^[\w-]{11}$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
export const decodeEntities = (s) =>
  String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });

// Understands channel and video addresses, @handles and bare channel ids.
// Returns { kind: 'channel', path } or { kind: 'video', id }, or null.
export function parseYouTubeUrl(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  if (CHANNEL_ID.test(text)) return { kind: 'channel', path: '/channel/' + text };
  if (/^@[\w.-]+$/.test(text)) return { kind: 'channel', path: '/' + text };

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    return VIDEO_ID.test(id) ? { kind: 'video', id } : null;
  }
  if (host !== 'youtube.com') return null;

  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'watch') {
    const id = url.searchParams.get('v');
    return VIDEO_ID.test(id || '') ? { kind: 'video', id } : null;
  }
  if (['shorts', 'live', 'embed', 'v'].includes(parts[0]) && VIDEO_ID.test(parts[1] || '')) {
    return { kind: 'video', id: parts[1] };
  }
  if (parts[0]?.startsWith('@')) return { kind: 'channel', path: '/' + parts[0] };
  if (['channel', 'c', 'user'].includes(parts[0]) && parts[1]) {
    return { kind: 'channel', path: `/${parts[0]}/${parts[1]}` };
  }
  return null;
}

async function fetchText(url, init = {}) {
  const res = await fetch(url, { credentials: 'omit', ...init });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return res.text();
}

const CLIENT = { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' };
const inExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id) && typeof document !== 'undefined';

// YouTube's JSON interface only answers requests made from youtube.com, and an
// extension page is not youtube.com. So the page opens one hidden YouTube frame
// (content/embed.js runs inside it) and asks that frame to make the requests.
let bridge = null;
function openBridge() {
  bridge ||= new Promise((resolve, reject) => {
    const name = 'tuner-bridge:' + crypto.randomUUID();
    const frame = document.createElement('iframe');
    const waiting = new Map();
    let sent = 0;

    const close = () => {
      chrome.runtime.onConnect.removeListener(onConnect);
      frame.remove();
      bridge = null;
      for (const done of waiting.values()) done({ error: 'The connection to YouTube closed.' });
      waiting.clear();
    };
    const timer = setTimeout(() => {
      close();
      reject(new TypeError('YouTube did not respond.'));
    }, 15000);

    function onConnect(port) {
      if (port.name !== name) return;
      clearTimeout(timer);
      port.onMessage.addListener((reply) => {
        waiting.get(reply.id)?.(reply);
        waiting.delete(reply.id);
      });
      port.onDisconnect.addListener(close);
      resolve(
        (endpoint, body) =>
          new Promise((done) => {
            const id = ++sent;
            waiting.set(id, done);
            port.postMessage({ id, endpoint, body });
          })
      );
    }

    chrome.runtime.onConnect.addListener(onConnect);
    frame.hidden = true;
    frame.src = `${YT}/embed/?${new URLSearchParams({ bridge: name })}`;
    document.documentElement.append(frame);
  });
  return bridge;
}

async function innertube(endpoint, body) {
  const payload = { context: { client: CLIENT }, ...body };
  if (!inExtension) {
    const text = await fetchText(`${YT}/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return JSON.parse(text);
  }
  const send = await openBridge();
  const reply = await send(endpoint, payload);
  if (reply.error) throw new TypeError(reply.error);
  if (!reply.ok) throw new Error(`YouTube answered ${reply.status}`);
  return JSON.parse(reply.text);
}

// Turns a channel or video address into { id, title, handle, avatar }.
export async function resolveChannel(input) {
  const target = parseYouTubeUrl(input);
  if (!target) throw new Error('That is not a YouTube channel or video address.');
  try {
    let url = YT + target.path;
    if (target.kind === 'video') {
      const watch = encodeURIComponent(`${YT}/watch?v=${target.id}`);
      url = JSON.parse(await fetchText(`${YT}/oembed?url=${watch}&format=json`)).author_url || '';
    }
    const channelId =
      url.match(/\/channel\/(UC[\w-]{22})/)?.[1] ||
      (await innertube('navigation/resolve_url', { url })).endpoint?.browseEndpoint?.browseId;
    if (!CHANNEL_ID.test(channelId || '')) throw new Error('not a channel');

    const meta = (await innertube('browse', { browseId: channelId })).metadata?.channelMetadataRenderer;
    if (!meta?.title) throw new Error('no channel details');
    return {
      id: channelId,
      title: meta.title,
      handle: decodeURIComponent((meta.vanityChannelUrl || '').match(/@[^/?]+$/)?.[0] || ''),
      avatar: String(meta.avatar?.thumbnails?.[0]?.url || '').replace(/=s\d+-/, '=s176-'),
    };
  } catch (err) {
    // fetch() throws a TypeError when a request never got an answer.
    if (err instanceof TypeError) throw new Error('Could not reach YouTube. Check your connection and try again.');
    throw new Error(
      target.kind === 'video'
        ? 'Could not find the channel for that video. Open the channel itself and add it from there.'
        : 'Could not find that channel.'
    );
  }
}

export function parseFeed(xml) {
  const videos = [];
  for (const entry of xml.split('<entry>').slice(1)) {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const ts = Date.parse(entry.match(/<published>([^<]+)<\/published>/)?.[1] || '');
    if (!id || !Number.isFinite(ts)) continue;
    videos.push({ id, title: decodeEntities(entry.match(/<title>([^<]*)<\/title>/)?.[1] || ''), ts });
  }
  return videos;
}

// The 15 newest videos with exact publish dates. The UULF list leaves out
// Shorts and live streams; channels without one fall back to the full feed.
export async function fetchFeed(channelId) {
  const urls = [
    `${YT}/feeds/videos.xml?playlist_id=UULF${channelId.slice(2)}`,
    `${YT}/feeds/videos.xml?channel_id=${channelId}`,
  ];
  let lastError;
  for (const url of urls) {
    try {
      return parseFeed(await fetchText(url));
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

const parseDuration = (text) => {
  if (!/^\d+(:\d{2}){1,2}$/.test(text || '')) return null;
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
};

const UNIT_MS = {
  second: 1e3,
  minute: 60e3,
  hour: 3600e3,
  day: 86400e3,
  week: 7 * 86400e3,
  month: 30.44 * 86400e3,
  year: 365.25 * 86400e3,
};

// "3 weeks ago" -> an estimated timestamp. Exact dates only exist in the feed.
export function parseAge(text, now = Date.now()) {
  const m = String(text ?? '').match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i);
  return m ? now - Number(m[1]) * UNIT_MS[m[2].toLowerCase()] : null;
}

function collectStrings(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.content === 'string') out.push(node.content);
  for (const key in node) collectStrings(node[key], out);
  return out;
}

// `before` caps the estimated dates so an older page sorts after the page before it.
export function parseCatalogue(json, now = Date.now(), before = Infinity) {
  const videos = [];
  let continuation = null;
  let previous = before;

  const add = (id, title, dur, age) => {
    if (!VIDEO_ID.test(id || '') || !title) return;
    // Ages are coarse ("2 years ago"), so keep the playlist's own order.
    const ts = Math.min(parseAge(age, now) ?? now, previous - 1000);
    previous = ts;
    videos.push({ id, title, dur, ts, approx: true });
  };

  (function walk(node, inContinuationItem) {
    if (!node || typeof node !== 'object') return;
    if (node.lockupViewModel) {
      const lockup = node.lockupViewModel;
      const badge = JSON.stringify(lockup.contentImage || {}).match(/"text":"(\d+(?::\d{2}){1,2})"/)?.[1];
      add(
        lockup.contentId,
        lockup.metadata?.lockupMetadataViewModel?.title?.content,
        parseDuration(badge),
        collectStrings(lockup.metadata).find((s) => /\bago\b/i.test(s))
      );
      return;
    }
    if (node.playlistVideoRenderer) {
      const r = node.playlistVideoRenderer;
      add(
        r.videoId,
        r.title?.runs?.map((x) => x.text).join('') || r.title?.simpleText,
        r.lengthSeconds ? Number(r.lengthSeconds) : null,
        (r.videoInfo?.runs || []).map((x) => x.text).join('')
      );
      return;
    }
    // Prefer the "load more" token at the end of the list over any other.
    if (node.continuationCommand?.token && (inContinuationItem || !continuation)) {
      continuation = node.continuationCommand.token;
    }
    for (const key in node) walk(node[key], inContinuationItem || key === 'continuationItemRenderer');
  })(json, false);

  return { videos, continuation };
}

// Up to 100 long-form uploads per call, newest first, with durations.
// Pass the continuation from a previous call, and the oldest date already held,
// to go further back.
export async function fetchCatalogue(channelId, continuation, before) {
  const json = await innertube('browse', continuation ? { continuation } : { browseId: 'VLUULF' + channelId.slice(2) });
  return parseCatalogue(json, Date.now(), before);
}
