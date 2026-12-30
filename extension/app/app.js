import * as store from '../lib/store.js';
import * as yt from '../lib/youtube.js';

const PAGE = 40;
const FEED_MAX_AGE = 30 * 60e3;
const CATALOGUE_MAX_AGE = 24 * 3600e3;
const KEEP_PER_CHANNEL = 1500;
const NEW_WINDOW = 7 * 86400e3;
const YT_ORIGIN = 'https://www.youtube.com';
const ALL = 'all';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  stations: [],
  channels: [],
  settings: { ...store.DEFAULT_SETTINGS },
  seen: {},
  feeds: {},
  errors: {}, // channelId -> message from the last failed refresh
  stationId: ALL,
  channelId: null, // set when the queue is narrowed to one channel
  current: null, // the video on screen: { id, title, ts, dur, ch }
  limit: PAGE,
  refreshing: false,
  refreshQueued: false,
  loadingOlder: false,
  notice: '', // a line shown above the title, e.g. why a video would not play
  noticeLink: false, // whether that line offers the video on youtube.com
};

/* ---------- formatting ---------- */

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(ts) {
  const diff = ts - Date.now();
  const steps = [
    ['year', 365.25 * 86400e3],
    ['month', 30.44 * 86400e3],
    ['week', 7 * 86400e3],
    ['day', 86400e3],
    ['hour', 3600e3],
    ['minute', 60e3],
  ];
  for (const [unit, ms] of steps) {
    if (Math.abs(diff) >= ms) return relative.format(Math.round(diff / ms), unit);
  }
  return 'just now';
}

function clock(seconds) {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(Math.floor(seconds % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/* ---------- what is in view ---------- */

const station = (id) => state.stations.find((s) => s.id === id);
const stationName = () => (state.stationId === ALL ? 'Everything' : station(state.stationId)?.name || 'Everything');
const stationColor = () => station(state.stationId)?.color || 'var(--text)';
const isWatched = (id) => Boolean(state.seen[id]?.w);

function channelsOn(stationId) {
  return stationId === ALL ? state.channels : state.channels.filter((c) => c.stationId === stationId);
}

function channelsInView() {
  const onStation = channelsOn(state.stationId);
  const one = state.channelId && onStation.find((c) => c.id === state.channelId);
  return one ? [one] : onStation;
}

function queue() {
  const videos = [];
  for (const ch of channelsInView()) {
    for (const v of state.feeds[ch.id]?.videos || []) videos.push({ ...v, ch });
  }
  videos.sort((a, b) => b.ts - a.ts);
  if (!state.settings.hideWatched) return videos;
  return videos.filter((v) => !isWatched(v.id) || v.id === state.current?.id);
}

function hasNew(channels) {
  const cutoff = Date.now() - NEW_WINDOW;
  return channels.some((ch) => (state.feeds[ch.id]?.videos || []).some((v) => v.ts > cutoff && !isWatched(v.id)));
}

/* ---------- the embedded player ---------- */

// Talks to the YouTube embed over postMessage (the IFrame Player API protocol),
// because extension pages cannot load YouTube's remote API script.
const frame = $('#player');
const player = {
  ready: false,
  state: -1, // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
  time: 0,
  duration: 0,
  loadedId: null,
  handshake: null,

  post(message) {
    frame.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), YT_ORIGIN);
  },
  command(func, ...args) {
    this.post({ event: 'command', func, args });
  },
  show(videoId, { start = 0, autoplay = true } = {}) {
    this.time = start;
    this.duration = 0;
    this.loadedId = null;
    if (this.ready) {
      this.command(autoplay ? 'loadVideoById' : 'cueVideoById', { videoId, startSeconds: start });
      return;
    }
    const params = new URLSearchParams({
      enablejsapi: '1',
      rel: '0',
      playsinline: '1',
      autoplay: autoplay ? '1' : '0',
      start: String(Math.floor(start)),
    });
    frame.src = `${YT_ORIGIN}/embed/${videoId}?${params}`;
  },
};

frame.addEventListener('load', () => {
  player.ready = false;
  clearInterval(player.handshake);
  if (!frame.src.startsWith(YT_ORIGIN)) return;
  let tries = 0;
  player.handshake = setInterval(() => {
    if (player.ready || ++tries > 40) return clearInterval(player.handshake);
    player.post({ event: 'listening' });
  }, 250);
});

addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow || event.origin !== YT_ORIGIN) return;
  let data;
  try {
    data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
  } catch {
    return;
  }
  if (!data || typeof data !== 'object') return;

  if (!player.ready && (data.event === 'initialDelivery' || data.event === 'onReady')) {
    player.ready = true;
    clearInterval(player.handshake);
    player.command('addEventListener', 'onStateChange');
    player.command('addEventListener', 'onError');
  }
  if (data.event === 'onError') return onPlayerError(Number(data.info));

  const info = data.info;
  if (!info || typeof info !== 'object') return;
  if (info.videoData?.video_id) player.loadedId = info.videoData.video_id;
  if (typeof info.duration === 'number' && info.duration > 0) player.duration = info.duration;
  if (typeof info.currentTime === 'number') {
    player.time = info.currentTime;
    onProgress();
  }
  if (typeof info.playerState === 'number' && info.playerState !== player.state) {
    player.state = info.playerState;
    onPlayerState();
  }
});

const onScreen = () => state.current && (!player.loadedId || player.loadedId === state.current.id);

let lastSeenSave = 0;
function onProgress() {
  if (!onScreen() || player.state !== 1) return;
  const id = state.current.id;
  const entry = (state.seen[id] ||= {});
  entry.p = Math.floor(player.time);
  entry.d = Math.floor(player.duration) || entry.d || 0;
  entry.at = Date.now();
  const justFinished = !entry.w && entry.d > 0 && entry.p >= entry.d * 0.92;
  if (justFinished) entry.w = 1;
  if (justFinished || Date.now() - lastSeenSave > 5000) {
    lastSeenSave = Date.now();
    store.saveSeen(state.seen);
    updateProgress(id);
    if (justFinished) renderAll();
  }
}

function onPlayerState() {
  if (!onScreen()) return;
  if (player.state === 0) {
    setWatched(state.current.id, true);
    if (state.settings.autoplayNext) playNext();
  } else if (player.state === 2) {
    store.saveSeen(state.seen);
  }
}

function onPlayerError(code) {
  if (!state.current) return;
  const reason =
    code === 101 || code === 150
      ? 'The owner of this video only allows it to be played on youtube.com.'
      : code === 100
        ? 'This video is private or has been removed.'
        : 'This video could not be played here.';
  state.notice = reason;
  state.noticeLink = true;
  renderNow();
}

/* ---------- playing ---------- */

function play(video, { autoplay = true } = {}) {
  state.current = video;
  state.notice = '';
  state.noticeLink = false;
  const seen = state.seen[video.id];
  const resume = seen && !seen.w && seen.p > 15 && (!seen.d || seen.p < seen.d - 20);
  player.show(video.id, { start: resume ? seen.p : 0, autoplay });
  document.title = `${video.title} – Tuner`;
  rememberView();
  renderNow();
  renderList();
}

function nextUp() {
  const videos = queue();
  const at = state.current ? videos.findIndex((v) => v.id === state.current.id) : -1;
  return videos.slice(at + 1).find((v) => !isWatched(v.id)) || null;
}

function playNext() {
  const next = nextUp();
  if (next) return play(next);
  state.notice = `That was the last unwatched video on ${stationName()}.`;
  state.noticeLink = false;
  renderNow();
}

// Puts the newest unwatched video on screen without starting it.
function cueFirst() {
  const videos = queue();
  const first = videos.find((v) => !isWatched(v.id)) || videos[0];
  if (first) play(first, { autoplay: false });
}

function setWatched(id, watched) {
  const entry = (state.seen[id] ||= {});
  entry.w = watched ? 1 : 0;
  entry.at = Date.now();
  if (!watched) entry.p = 0;
  store.saveSeen(state.seen);
  renderAll();
}

/* ---------- fetching ---------- */

async function refreshChannel(ch, force) {
  const feed = state.feeds[ch.id] || { at: 0, catAt: 0, cont: null, videos: [] };
  const now = Date.now();
  const wantFeed = force || now - feed.at > FEED_MAX_AGE;
  const wantCatalogue = now - (feed.catAt || 0) > CATALOGUE_MAX_AGE;
  if (!wantFeed && !wantCatalogue) return false;

  const byId = new Map(feed.videos.map((v) => [v.id, v]));
  let touched = false;

  if (wantFeed) {
    try {
      for (const v of await yt.fetchFeed(ch.id)) byId.set(v.id, { ...byId.get(v.id), ...v, approx: false });
      feed.at = now;
      delete state.errors[ch.id];
      touched = true;
    } catch (err) {
      state.errors[ch.id] = err.message;
    }
  }

  // The catalogue adds durations and older videos. It is a bonus: if YouTube
  // changes it, the feed above still works on its own.
  if (wantCatalogue) {
    try {
      const page = await yt.fetchCatalogue(ch.id);
      mergeCatalogue(byId, page.videos);
      if (!feed.cont || !feed.deep) feed.cont = page.continuation;
      feed.catAt = now;
      touched = true;
    } catch {
      feed.catAt = now - CATALOGUE_MAX_AGE + 3600e3; // try again in an hour
    }
  }

  if (!touched) return false;
  feed.videos = [...byId.values()].sort((a, b) => b.ts - a.ts).slice(0, KEEP_PER_CHANNEL);
  state.feeds[ch.id] = feed;
  await store.saveFeed(ch.id, feed);
  return true;
}

// Feed dates are exact and win; catalogue dates are estimates.
function mergeCatalogue(byId, videos) {
  for (const v of videos) {
    const held = byId.get(v.id);
    if (!held) byId.set(v.id, v);
    else {
      held.dur = v.dur ?? held.dur;
      held.title = v.title || held.title;
    }
  }
}

async function refreshAll(force = false) {
  if (state.refreshing) {
    state.refreshQueued = true;
    return;
  }
  state.refreshing = true;
  renderTools();
  const pending = [...state.channels];
  const worker = async () => {
    while (pending.length) {
      const ch = pending.shift();
      if (await refreshChannel(ch, force)) scheduleRender();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  state.refreshing = false;
  renderAll();
  if (state.refreshQueued) {
    state.refreshQueued = false;
    refreshAll();
  }
}

async function loadOlder(ch) {
  const feed = state.feeds[ch.id];
  if (!feed?.cont || state.loadingOlder) return;
  state.loadingOlder = true;
  renderFoot();
  try {
    const oldest = feed.videos.at(-1)?.ts;
    const page = await yt.fetchCatalogue(ch.id, feed.cont, oldest);
    const byId = new Map(feed.videos.map((v) => [v.id, v]));
    mergeCatalogue(byId, page.videos);
    feed.videos = [...byId.values()].sort((a, b) => b.ts - a.ts).slice(0, KEEP_PER_CHANNEL);
    feed.cont = feed.videos.length >= KEEP_PER_CHANNEL ? null : page.continuation;
    feed.deep = true;
    await store.saveFeed(ch.id, feed);
    state.limit += PAGE;
  } catch (err) {
    state.errors[ch.id] = err.message;
  }
  state.loadingOlder = false;
  renderAll();
}

/* ---------- rendering ---------- */

let renderTimer = null;
function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderAll();
  }, 150);
}

function renderAll() {
  const empty = state.channels.length === 0;
  $('#main').hidden = empty;
  $('#welcome').hidden = !empty;
  $('#refresh').hidden = empty;
  document.documentElement.style.setProperty('--station', stationColor());
  renderStations();
  renderTools();
  $('#station-names').innerHTML = state.stations.map((s) => `<option value="${esc(s.name)}"></option>`).join('');
  if (empty) return;
  if (!state.current) cueFirst();
  renderNow();
  renderQueueHead();
  renderList();
}

function renderStations() {
  const presets = [{ id: ALL, name: 'Everything', color: 'var(--text)' }, ...state.stations];
  $('#stations').innerHTML = presets
    .map((s, i) => {
      const channels = channelsOn(s.id);
      const active = s.id === state.stationId;
      return `<button type="button" class="preset" data-station="${esc(s.id)}" style="--c:${esc(s.color)}"
          aria-pressed="${active}" ${i < 10 ? `aria-keyshortcuts="${i}"` : ''}>
          <span class="preset-num">${i}</span>
          <span class="preset-name">${esc(s.name)}</span>
          ${hasNew(channels) ? '<span class="preset-new" title="New videos this week"></span>' : ''}
        </button>`;
    })
    .join('');
}

function renderTools() {
  const button = $('#refresh');
  button.disabled = state.refreshing;
  button.textContent = state.refreshing ? 'Checking…' : 'Check for new videos';
}

function renderNow() {
  const v = state.current;
  if (!v) {
    $('#now').innerHTML = '';
    return;
  }
  const watched = isWatched(v.id);
  $('#now').innerHTML = `
    ${
      state.notice
        ? `<p class="notice" role="status">${esc(state.notice)}
             ${state.noticeLink ? `<a href="${YT_ORIGIN}/watch?v=${esc(v.id)}" target="_blank" rel="noopener">Open it on YouTube</a>` : ''}</p>`
        : ''
    }
    <h2 class="now-title">${esc(v.title)}</h2>
    <div class="now-row">
      <button type="button" class="now-channel" data-channel="${esc(v.ch.id)}" title="Show only this channel">
        <img src="${esc(v.ch.avatar)}" alt="" width="28" height="28" />
        <span>${esc(v.ch.title)}</span>
      </button>
      <span class="now-when">${esc(ago(v.ts))}</span>
      <span class="now-actions">
        <button type="button" class="quiet-button" data-act="toggle-watched">
          ${watched ? 'Mark as unwatched' : 'Mark as watched'}
        </button>
        <button type="button" class="quiet-button" data-act="next" ${nextUp() ? '' : 'disabled'}>Play next</button>
        <a class="quiet-button" href="${YT_ORIGIN}/watch?v=${esc(v.id)}" target="_blank" rel="noopener">Open on YouTube</a>
      </span>
    </div>`;
}

function renderQueueHead() {
  const onStation = channelsOn(state.stationId);
  const chips =
    onStation.length > 1
      ? `<div class="chips" role="group" aria-label="Channels on this station">
          <button type="button" class="chip" data-channel="" aria-pressed="${!state.channelId}">All channels</button>
          ${onStation
            .map(
              (c) => `<button type="button" class="chip" data-channel="${esc(c.id)}"
                  aria-pressed="${state.channelId === c.id}">
                  <img src="${esc(c.avatar)}" alt="" width="20" height="20" loading="lazy" />${esc(c.title)}
                </button>`
            )
            .join('')}
        </div>`
      : '';
  $('#queue-head').innerHTML = `
    <div class="queue-title">
      <h2>${esc(stationName())}</h2>
      <label class="check">
        <input type="checkbox" data-setting="hideWatched" ${state.settings.hideWatched ? 'checked' : ''} />
        Hide watched
      </label>
    </div>
    ${chips}`;
}

function renderList() {
  const videos = queue();
  const several = channelsInView().length > 1;
  $('#list').innerHTML = videos
    .slice(0, state.limit)
    .map((v) => {
      const seen = state.seen[v.id];
      const playing = v.id === state.current?.id;
      const watched = Boolean(seen?.w);
      const progress = watched ? 100 : seen?.p && seen?.d ? Math.min(100, (seen.p / seen.d) * 100) : 0;
      const status = playing ? 'On screen' : watched ? 'Watched' : ago(v.ts);
      return `<li class="item${playing ? ' is-playing' : ''}${watched ? ' is-watched' : ''}">
          <button type="button" class="item-play" data-video="${esc(v.id)}" data-of="${esc(v.ch.id)}">
            <span class="thumb">
              <img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy" width="320" height="180" />
              ${v.dur ? `<span class="dur">${clock(v.dur)}</span>` : ''}
              <span class="bar" data-bar="${esc(v.id)}" style="width:${progress.toFixed(1)}%"></span>
            </span>
            <span class="item-text">
              <span class="item-title">${esc(v.title)}</span>
              <span class="item-meta">
                ${several ? `<span class="item-channel">${esc(v.ch.title)}</span>` : ''}
                <span class="item-when">${esc(status)}</span>
              </span>
            </span>
          </button>
        </li>`;
    })
    .join('');
  renderFoot(videos);
}

function renderFoot(videos = queue()) {
  const foot = $('#list-foot');
  const inView = channelsInView();
  const failed = inView.filter((c) => state.errors[c.id]);
  const problem = failed.length
    ? `<p class="foot-problem">Could not check ${esc(failed.map((c) => c.title).join(', '))}. Check for new videos to try again.</p>`
    : '';
  const only = inView.length === 1 ? inView[0] : null;
  const older = only && state.feeds[only.id]?.cont;
  let body;

  if (videos.length > state.limit) {
    body = `<button type="button" class="solid-button" data-act="more">Show ${Math.min(PAGE, videos.length - state.limit)} more</button>`;
  } else if (older) {
    body = `<button type="button" class="solid-button" data-act="older" ${state.loadingOlder ? 'disabled' : ''}>
        ${state.loadingOlder ? 'Loading…' : `Load older videos from ${esc(only.title)}`}</button>`;
  } else if (!videos.length && state.refreshing) {
    body = '<p>Fetching videos…</p>';
  } else if (!inView.length) {
    body = `<p>No channels on ${esc(stationName())} yet. Add one from Stations and channels, or from the Tuner icon while you are on YouTube.</p>`;
  } else if (!videos.length) {
    body = state.settings.hideWatched
      ? `<p>You have watched everything on ${esc(stationName())}.</p>`
      : '<p>No videos found for these channels yet.</p>';
  } else {
    body = `<p>That is everything on ${esc(only ? only.title : stationName())}.${
      !only && inView.length > 1 ? ' Pick a single channel above to load its older videos.' : ''
    }</p>`;
  }
  foot.innerHTML = problem + body;
}

function updateProgress(id) {
  const seen = state.seen[id];
  const bar = document.querySelector(`[data-bar="${CSS.escape(id)}"]`);
  if (bar && seen?.d) bar.style.width = `${Math.min(100, (seen.p / seen.d) * 100).toFixed(1)}%`;
}

/* ---------- stations and channels dialog ---------- */

const dialog = $('#manage-dialog');

function stationOptions(selected) {
  return (
    state.stations
      .map((s) => `<option value="${esc(s.id)}" ${s.id === selected ? 'selected' : ''}>${esc(s.name)}</option>`)
      .join('') + `<option value="" ${selected ? '' : 'selected'}>Unsorted</option>`
  );
}

function channelRows(channels) {
  if (!channels.length) return '<p class="m-empty">No channels yet.</p>';
  return `<ul class="m-channels">${channels
    .map(
      (c) => `<li data-channel="${esc(c.id)}">
        <img src="${esc(c.avatar)}" alt="" width="32" height="32" loading="lazy" />
        <span class="m-channel-name">${esc(c.title)}<small>${esc(c.handle)}</small></span>
        <select data-act="move" aria-label="Station for ${esc(c.title)}">${stationOptions(c.stationId)}</select>
        <button type="button" class="quiet-button" data-act="remove-channel">Remove</button>
      </li>`
    )
    .join('')}</ul>`;
}

// Only the station list is redrawn; the forms around it keep what you typed.
function renderManage() {
  const unsorted = state.channels.filter((c) => !station(c.stationId));
  $('#manage-stations').innerHTML =
    state.stations
      .map(
        (s, i) => `<section class="m-station" data-station="${esc(s.id)}" style="--c:${esc(s.color)}">
          <header>
            <span class="m-num">${i + 1}</span>
            <input class="m-name" type="text" value="${esc(s.name)}" maxlength="40" aria-label="Station name" />
            <button type="button" class="swatch" data-act="recolor" title="Change colour" aria-label="Change colour"></button>
            <button type="button" class="quiet-button" data-act="move-up" ${i === 0 ? 'disabled' : ''}>Move up</button>
            <button type="button" class="quiet-button" data-act="delete-station">Delete</button>
          </header>
          ${channelRows(state.channels.filter((c) => c.stationId === s.id))}
        </section>`
      )
      .join('') +
    (unsorted.length
      ? `<section class="m-station" data-station=""><header><span class="m-plain">Unsorted</span></header>
          ${channelRows(unsorted)}</section>`
      : '');
  for (const box of dialog.querySelectorAll('[data-setting]')) box.checked = Boolean(state.settings[box.dataset.setting]);
}

async function addChannelFromForm(form) {
  const note = $('.form-note', form);
  const button = $('button[type="submit"]', form);
  const url = form.elements.url.value;
  const stationText = form.elements.station.value;
  note.textContent = 'Looking up the channel…';
  note.classList.remove('is-error');
  button.disabled = true;
  try {
    const channel = await yt.resolveChannel(url);
    const target = await store.addStation(stationText);
    if (!target) throw new Error('Name a station for this channel.');
    await store.saveChannel(channel, target.id);
    form.elements.url.value = '';
    note.textContent = `Added ${channel.title} to ${target.name}.`;
    state.stationId = target.id;
    state.channelId = null;
  } catch (err) {
    note.textContent = err.message;
    note.classList.add('is-error');
  }
  button.disabled = false;
}

function exportBackup() {
  const backup = {
    app: 'tuner',
    version: 1,
    exportedAt: new Date().toISOString(),
    stations: state.stations,
    channels: state.channels,
    settings: state.settings,
    seen: state.seen,
  };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  link.download = `tuner-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function importBackup(file, note) {
  try {
    const backup = JSON.parse(await file.text());
    if (backup.app !== 'tuner' || !Array.isArray(backup.stations) || !Array.isArray(backup.channels)) {
      throw new Error('That file is not a Tuner backup.');
    }
    const channels = backup.channels.filter((c) => /^UC[\w-]{22}$/.test(c?.id || ''));
    await chrome.storage.local.set({
      stations: backup.stations.filter((s) => s?.id && s?.name),
      channels,
      settings: { ...store.DEFAULT_SETTINGS, ...(backup.settings || {}) },
      seen: backup.seen && typeof backup.seen === 'object' ? backup.seen : {},
    });
    state.seen = backup.seen && typeof backup.seen === 'object' ? backup.seen : {};
    note.textContent = `Imported ${channels.length} channels.`;
    note.classList.remove('is-error');
  } catch (err) {
    note.textContent = err instanceof SyntaxError ? 'That file is not a Tuner backup.' : err.message;
    note.classList.add('is-error');
  }
}

/* ---------- events ---------- */

function selectStation(id) {
  if (id !== ALL && !station(id)) return;
  state.stationId = id;
  state.channelId = null;
  state.limit = PAGE;
  rememberView();
  // Changing station never interrupts a video you have started.
  const idle = [-1, 0, 5].includes(player.state);
  if (idle) {
    state.current = null;
    state.notice = '';
  }
  renderAll();
  $('.queue')?.scrollTo?.({ top: 0 });
}

function selectChannel(id) {
  state.channelId = id && id !== state.channelId ? id : null;
  state.limit = PAGE;
  rememberView();
  renderQueueHead();
  renderList();
}

const rememberView = () =>
  localStorage.setItem(
    'tuner.view',
    JSON.stringify({ stationId: state.stationId, channelId: state.channelId, videoId: state.current?.id })
  );

document.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-station], [data-channel], [data-video], [data-act]');
  if (!el) return;

  if (el.matches('.preset')) return selectStation(el.dataset.station);
  if (el.matches('.chip')) return selectChannel(el.dataset.channel);
  if (el.matches('.now-channel')) {
    const ch = state.channels.find((c) => c.id === el.dataset.channel);
    if (!ch) return;
    if (!channelsOn(state.stationId).includes(ch)) state.stationId = station(ch.stationId) ? ch.stationId : ALL;
    state.channelId = ch.id;
    state.limit = PAGE;
    rememberView();
    return renderAll();
  }
  if (el.matches('.item-play')) {
    const ch = state.channels.find((c) => c.id === el.dataset.of);
    const video = state.feeds[ch?.id]?.videos.find((v) => v.id === el.dataset.video);
    if (video) play({ ...video, ch });
    return;
  }

  const act = el.dataset.act;
  if (act === 'toggle-watched') return setWatched(state.current.id, !isWatched(state.current.id));
  if (act === 'next') return playNext();
  if (act === 'more') return (state.limit += PAGE), renderList();
  if (act === 'older') return loadOlder(channelsInView()[0]);
  if (act === 'export') return exportBackup();

  // Inside the stations and channels dialog.
  const stationId = el.closest('.m-station')?.dataset.station;
  const channelId = el.closest('li[data-channel]')?.dataset.channel;
  if (act === 'remove-channel') await store.removeChannel(channelId);
  if (act === 'delete-station') await store.deleteStation(stationId);
  if (act === 'recolor') {
    const colors = store.STATION_COLORS;
    const next = colors[(colors.indexOf(station(stationId).color) + 1) % colors.length];
    await store.updateStation(stationId, { color: next });
  }
  if (act === 'move-up') {
    const i = state.stations.findIndex((s) => s.id === stationId);
    if (i > 0) {
      const stations = [...state.stations];
      [stations[i - 1], stations[i]] = [stations[i], stations[i - 1]];
      await chrome.storage.local.set({ stations });
    }
  }
});

document.addEventListener('change', async (event) => {
  const el = event.target;
  if (el.dataset.setting) return store.saveSettings({ [el.dataset.setting]: el.checked });
  if (el.dataset.act === 'move') {
    const ch = state.channels.find((c) => c.id === el.closest('li').dataset.channel);
    return store.saveChannel(ch, el.value || null);
  }
  if (el.dataset.act === 'import' && el.files[0]) {
    return importBackup(el.files[0], $('.form-note', el.closest('.m-backup')));
  }
  if (el.matches('.m-name')) {
    const name = el.value.trim();
    const id = el.closest('.m-station').dataset.station;
    if (name) await store.updateStation(id, { name });
    else el.value = station(id)?.name || '';
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.dataset.form === 'add-channel') {
    event.preventDefault();
    await addChannelFromForm(form);
  }
  if (form.dataset.form === 'add-station') {
    event.preventDefault();
    await store.addStation(form.elements.name.value);
    form.reset();
  }
});

$('#refresh').addEventListener('click', () => refreshAll(true));
$('#manage').addEventListener('click', () => {
  renderManage();
  const form = $('.add-channel', dialog);
  form.elements.station.value = station(state.stationId)?.name || '';
  $('.form-note', form).textContent = '';
  dialog.showModal();
});

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || dialog.open) return;
  if (event.target.closest('input, select, textarea')) return;
  if (/^\d$/.test(event.key)) {
    const preset = [{ id: ALL }, ...state.stations][Number(event.key)];
    if (preset) selectStation(preset.id);
  } else if (event.key === 'n' && state.current) {
    playNext();
  } else if (event.key === 'w' && state.current) {
    setWatched(state.current.id, !isWatched(state.current.id));
  }
});

// The popup adds channels while this page is open; pick those changes up.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes.stations || changes.channels || changes.settings)) return;
  await loadState();
  renderAll();
  if (dialog.open) renderManage();
  if (changes.channels) refreshAll();
});

/* ---------- start ---------- */

async function loadState() {
  const data = await store.load();
  state.stations = data.stations;
  state.channels = data.channels;
  state.settings = data.settings;
  if (!Object.keys(state.seen).length) state.seen = data.seen;
  const known = new Set(state.channels.map((c) => c.id));
  for (const id of Object.keys(state.feeds)) if (!known.has(id)) delete state.feeds[id];
  const missing = state.channels.filter((c) => !state.feeds[c.id]);
  Object.assign(state.feeds, await store.loadFeeds(missing));
  if (state.stationId !== ALL && !station(state.stationId)) state.stationId = ALL;
  if (state.channelId && !known.has(state.channelId)) state.channelId = null;
  if (state.current && !known.has(state.current.ch.id) && player.state !== 1) state.current = null;
}

async function start() {
  let view = {};
  try {
    view = JSON.parse(localStorage.getItem('tuner.view') || '{}');
  } catch {}
  state.stationId = view.stationId || ALL;
  state.channelId = view.channelId || null;
  await loadState();

  // Come back to the video that was on screen last time, where it was left.
  for (const ch of view.videoId ? state.channels : []) {
    const video = state.feeds[ch.id]?.videos.find((v) => v.id === view.videoId);
    if (video && !isWatched(video.id)) play({ ...video, ch }, { autoplay: false });
    if (video) break;
  }
  renderAll();
  refreshAll();
  setInterval(() => document.visibilityState === 'visible' && refreshAll(), FEED_MAX_AGE);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refreshAll());
  addEventListener('pagehide', () => store.saveSeen(state.seen));
}

start();
