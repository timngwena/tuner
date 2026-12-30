// Runs on youtube.com itself. With the setting on, quiet.css hides the home
// feed, Shorts and recommendations, and the home page gets a way back to Tuner.
(() => {
  const root = document.documentElement;
  const setQuiet = (on) => root.toggleAttribute('data-tuner-quiet', on);
  const markHome = () => root.toggleAttribute('data-tuner-home', location.pathname === '/');

  // Hide first and ask after, so the feed never flashes while the setting loads.
  setQuiet(true);
  markHome();

  chrome.storage.local.get('settings').then(({ settings }) => setQuiet(settings?.quietYouTube !== false));
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) setQuiet(changes.settings.newValue?.quietYouTube !== false);
  });

  // YouTube changes pages without reloading.
  document.addEventListener('yt-navigate-start', markHome);
  document.addEventListener('yt-navigate-finish', markHome);
  addEventListener('popstate', markHome);

  const addCard = () => {
    if (document.getElementById('tuner-home-card')) return;
    const card = document.createElement('div');
    card.id = 'tuner-home-card';
    const text = document.createElement('p');
    text.textContent = 'Tuner is hiding the feed here.';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Open Tuner';
    button.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'open-app' }));
    card.append(text, button);
    document.body.append(card);
  };
  if (document.body) addCard();
  else document.addEventListener('DOMContentLoaded', addCard);
})();
