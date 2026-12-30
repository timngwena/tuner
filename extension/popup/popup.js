import * as store from '../lib/store.js';
import * as yt from '../lib/youtube.js';

const $ = (selector) => document.querySelector(selector);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const status = $('#status');
const form = $('#add');
let channel = null;
let saved = null; // this channel as already stored, if it is

$('#open').addEventListener('click', async () => {
  await store.openApp();
  window.close();
});

function renderStations(stations, selectedId) {
  $('#stations').innerHTML = stations
    .map(
      (s) => `<label class="station" style="--c:${esc(s.color)}">
        <input type="radio" name="station" value="${esc(s.id)}" ${s.id === selectedId ? 'checked' : ''} />
        <span>${esc(s.name)}</span>
      </label>`
    )
    .join('');
  $('#stations').hidden = stations.length === 0;
  $('.new-station span').textContent = stations.length ? 'Or a new station' : 'Name a station for it';
}

function updateSaveLabel() {
  $('#save').textContent = saved ? 'Move channel' : 'Add channel';
  $('#remove').hidden = !saved;
}

async function show() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!yt.parseYouTubeUrl(tab?.url || '')) {
    status.textContent = 'Open a channel or a video on YouTube, then click this icon to add the channel to a station.';
    return;
  }
  try {
    channel = await yt.resolveChannel(tab.url);
  } catch (err) {
    status.textContent = err.message;
    return;
  }

  const { stations, channels } = await store.load();
  saved = channels.find((c) => c.id === channel.id) || null;
  const current = stations.find((s) => s.id === saved?.stationId);

  $('#avatar').src = channel.avatar;
  $('#title').textContent = channel.title;
  $('#where').textContent = saved ? (current ? `On ${current.name}` : 'In Tuner, unsorted') : channel.handle;
  renderStations(stations, current?.id || (stations.length === 1 ? stations[0].id : null));
  updateSaveLabel();
  status.hidden = true;
  form.hidden = false;
  if (!stations.length) $('#new-station').focus();
}

// Typing a new station name takes over from the picked one.
$('#new-station').addEventListener('input', () => {
  if ($('#new-station').value.trim()) {
    for (const radio of form.querySelectorAll('input[name="station"]')) radio.checked = false;
  }
});
$('#stations').addEventListener('change', () => {
  $('#new-station').value = '';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const typed = $('#new-station').value.trim();
  const picked = form.querySelector('input[name="station"]:checked')?.value;
  status.hidden = false;
  if (!typed && !picked) {
    status.textContent = 'Pick a station or name a new one.';
    return;
  }
  const { stations } = await store.load();
  const target = typed ? await store.addStation(typed) : stations.find((s) => s.id === picked);
  await store.saveChannel(channel, target.id);
  status.textContent = `${saved ? 'Moved' : 'Added'} ${channel.title} to ${target.name}.`;
  saved = { ...channel, stationId: target.id };
  $('#where').textContent = `On ${target.name}`;
  $('#new-station').value = '';
  renderStations((await store.load()).stations, target.id);
  updateSaveLabel();
});

$('#remove').addEventListener('click', async () => {
  await store.removeChannel(channel.id);
  status.hidden = false;
  status.textContent = `Removed ${channel.title} from Tuner.`;
  saved = null;
  $('#where').textContent = channel.handle;
  updateSaveLabel();
});

show();
