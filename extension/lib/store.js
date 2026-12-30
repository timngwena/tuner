// Everything Tuner remembers lives in chrome.storage.local, on this computer only.
//
//   stations  [{ id, name, color }]
//   channels  [{ id, title, handle, avatar, stationId, addedAt }]
//   settings  { autoplayNext, hideWatched, quietYouTube }
//   seen      { [videoId]: { p: seconds, d: duration, w: watched, at: timestamp } }
//   feed:<channelId>  { at, catAt, cont, videos: [{ id, title, ts, dur, approx }] }

export const DEFAULT_SETTINGS = {
  autoplayNext: true,
  hideWatched: false,
  quietYouTube: true,
};

// Station colours, borrowed from a broadcast test card.
export const STATION_COLORS = [
  '#E9C46A',
  '#5CC8D7',
  '#E8705F',
  '#7BC47F',
  '#D278B5',
  '#6C8CF0',
  '#F0975A',
  '#B9A6F5',
];

const SEEN_LIMIT = 4000;

export const uid = () => Math.random().toString(36).slice(2, 10);

export async function load() {
  const data = await chrome.storage.local.get(['stations', 'channels', 'settings', 'seen']);
  return {
    stations: data.stations || [],
    channels: data.channels || [],
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
    seen: data.seen || {},
  };
}

export function nextColor(stations) {
  const used = new Set(stations.map((s) => s.color));
  return STATION_COLORS.find((c) => !used.has(c)) || STATION_COLORS[stations.length % STATION_COLORS.length];
}

export async function addStation(name) {
  const { stations } = await load();
  const clean = name.trim().slice(0, 40);
  if (!clean) return null;
  const existing = stations.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const station = { id: uid(), name: clean, color: nextColor(stations) };
  await chrome.storage.local.set({ stations: [...stations, station] });
  return station;
}

export async function updateStation(id, patch) {
  const { stations } = await load();
  await chrome.storage.local.set({
    stations: stations.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  });
}

// Channels on a deleted station are kept and become unsorted.
export async function deleteStation(id) {
  const { stations, channels } = await load();
  await chrome.storage.local.set({
    stations: stations.filter((s) => s.id !== id),
    channels: channels.map((c) => (c.stationId === id ? { ...c, stationId: null } : c)),
  });
}

// Adds the channel, or moves it if it is already saved.
export async function saveChannel(channel, stationId) {
  const { channels } = await load();
  const existing = channels.find((c) => c.id === channel.id);
  const next = existing
    ? channels.map((c) => (c.id === channel.id ? { ...c, ...channel, stationId } : c))
    : [...channels, { ...channel, stationId, addedAt: Date.now() }];
  await chrome.storage.local.set({ channels: next });
}

export async function removeChannel(id) {
  const { channels } = await load();
  await chrome.storage.local.set({ channels: channels.filter((c) => c.id !== id) });
  await chrome.storage.local.remove('feed:' + id);
}

export async function saveSettings(patch) {
  const { settings } = await load();
  await chrome.storage.local.set({ settings: { ...settings, ...patch } });
}

export async function saveSeen(seen) {
  const ids = Object.keys(seen);
  if (ids.length > SEEN_LIMIT) {
    ids.sort((a, b) => (seen[b].at || 0) - (seen[a].at || 0));
    for (const id of ids.slice(SEEN_LIMIT)) delete seen[id];
  }
  await chrome.storage.local.set({ seen });
}

export async function loadFeeds(channels) {
  const keys = channels.map((c) => 'feed:' + c.id);
  const data = keys.length ? await chrome.storage.local.get(keys) : {};
  const feeds = {};
  for (const c of channels) if (data['feed:' + c.id]) feeds[c.id] = data['feed:' + c.id];
  return feeds;
}

export const saveFeed = (channelId, feed) => chrome.storage.local.set({ ['feed:' + channelId]: feed });

// Opens the player, reusing its tab if one is already open.
export async function openApp() {
  const url = chrome.runtime.getURL('app/app.html');
  const tabs = await chrome.tabs.query({ url: url + '*' });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}
