# Tuner

**A YouTube player with no feed.** You pick the channels, sort them into themed stations, and watch only what those
channels publish. No home feed, no Shorts, no recommendations.

Tuner is a browser extension for Chromium browsers (Chrome, Edge, Brave, Arc, Dia and similar). It needs no account,
no API key and no server.

![Tuner playing a video from a station called Science, with that station's videos listed beside it](docs/player.png)

## Why this exists

YouTube is two things in one site: a library of channels worth watching, and a recommendation feed built to keep you
watching. You can't open the first without walking through the second. You go to watch one woodworking video and,
forty minutes later, you are somewhere you never chose to be.

Tuner separates the two. It is for you if:

- you already know which channels you like and want to watch those, and nothing else;
- you want watching to be something you decide to do, with a list that ends, not a feed that refills;
- you pay for **YouTube Premium** and don't want to give it up by moving to a third-party player;
- you'd like to group channels by mood or subject, so "Music" never turns into "Science" halfway through.

## What it does

- **Stations.** A station is a theme you name, such as Science, Making or Music. Put any channels on it and it shows
  only their videos, newest first. Stations are the numbered presets along the top; keys `1`–`9` switch between them
  and `0` shows everything.
- **One-click adding.** On any YouTube channel or video, click the Tuner icon and choose a station.
- **A list that ends.** Each station shows a finite list. When you reach the bottom, that is everything.
- **Your place is kept.** Watch progress is remembered, watched videos are dimmed, and when a video ends the next
  unwatched one on your station starts. YouTube's autoplay never picks for you.
- **Long-form only.** Shorts and live streams are left out of the lists.
- **A quieter youtube.com.** When you do visit YouTube itself, the home feed, the Shorts entry and the
  recommendations beside videos are hidden. Search, subscriptions and channel pages still work.
- **Private by design.** Stations, channels and watch progress stay in your browser. Export and import are built in.

## How it works

![Diagram: add a channel from the toolbar popup; it is saved in your browser; Tuner lists that channel's uploads; the video plays in YouTube's own embedded player under your sign-in](docs/how-it-works.png)

### 1. Add channels from YouTube

Open a channel or a video you like and click the Tuner icon. Tuner works out which channel it belongs to and asks
which station to put it on. You can also paste a channel address inside the player.

<img src="docs/popup.png" width="340" alt="The Tuner popup showing the channel SmarterEveryDay, with the stations Science, Making and Music to choose from and a field to name a new station">

### 2. Sort them into stations

**Stations and channels** is where you rename, reorder and recolour stations, move channels between them, and change
settings.

![The Stations and channels dialog listing three stations, Science, Making and Music, each with its channels](docs/stations.png)

### 3. Watch

Pick a station, pick a video. The video plays in YouTube's own embedded player, and the queue beside it holds only
your channels. There is a light theme too; it follows your system setting.

![Tuner in its light theme showing the Everything view](docs/light.png)

### 4. YouTube itself gets quieter

Tuner also tidies youtube.com, so a link someone sends you doesn't pull you back in. Here is the same video page
without and with Tuner:

| Without Tuner | With Tuner |
| --- | --- |
| ![A YouTube video page with a column of recommended videos beside the player](docs/youtube-watch-before.png) | ![The same YouTube video page with the recommendations column gone](docs/youtube-watch-after.png) |

The home page shows a single card in place of the feed:

![The YouTube home page with no feed and a small card that reads: Tuner is hiding the feed here, with an Open Tuner button](docs/youtube-home.png)

You can turn this off under **Stations and channels → Settings**.

## YouTube Premium and ads

Tuner does not download, proxy or re-encode video. Each video plays in YouTube's official embedded player, inside
your own browser, under whatever YouTube account that browser is signed in to. If that account has Premium, YouTube
knows it is serving a Premium member, the same way it does for a YouTube video embedded on any other website.

Two things to be clear about:

- **Tuner is not an ad blocker.** Without Premium you will see whatever ads YouTube serves in embedded players.
- **Stay signed in to YouTube in the same browser profile.** That sign-in is what the player uses.

Ad-free playback for Premium members follows from how Chromium treats embedded frames on extension pages, but it has
not yet been confirmed across many accounts. If you have Premium and see ads in Tuner, please open an issue.

## Install

Tuner is not in the Chrome Web Store yet, so it is loaded from this folder.

1. Download this repository: **Code → Download ZIP** and unzip it, or `git clone` it.
2. Open `chrome://extensions` in your browser.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. The player opens in a tab. Pin the Tuner icon to your toolbar so adding a channel is one click.

![Tuner on first run, reading: Nothing tuned in yet, with a form to add a first channel](docs/first-run.png)

To update, replace the files in that same folder (or `git pull`) and click the reload arrow on Tuner's card in
`chrome://extensions`. Keep the folder where it is: the browser ties your stations to the folder's location, so
export a backup before moving it.

## Using it

| Do this | How |
| --- | --- |
| Add a channel | On a YouTube channel or video, click the Tuner icon and pick a station |
| Open the player | Click the Tuner icon, then **Open player** (`Alt+Shift+T` opens the popup) |
| Switch station | Click a preset, or press `1`–`9`; `0` is everything |
| Narrow to one channel | Click the channel's chip above the list |
| Play the next video | `N` |
| Mark the current video watched or unwatched | `W` |
| See older videos | Narrow to one channel, scroll to the end, choose **Load older videos** |
| Hide what you've watched | Tick **Hide watched** above the list |
| Back up or move to another computer | **Stations and channels → Backup** |

## Privacy

- Everything Tuner stores (stations, channels, settings, watch progress) is in the extension's local storage on your
  computer. Nothing is sent to the author or to any third party.
- Tuner talks only to YouTube: `youtube.com`, plus Google's image hosts for thumbnails and channel pictures. The
  only site permission it asks for is `youtube.com`.
- Lists of videos are fetched without your YouTube cookies. Your sign-in is used only by YouTube's own player when a
  video plays.
- Because playback is YouTube's player under your account, videos you watch in Tuner can appear in your YouTube
  watch history, as they would on any site with a YouTube embed.

## Under the hood

Plain JavaScript, Manifest V3, no build step and no dependencies.

| Part | Files | What it does |
| --- | --- | --- |
| Player | `extension/app/` | The page with stations, the queue and the embedded player |
| Add-channel popup | `extension/popup/` | Finds the channel for the YouTube tab you are on |
| YouTube data | `extension/lib/youtube.js` | Channel lookup, RSS feeds for new videos, the uploads list for older ones |
| Storage | `extension/lib/store.js` | Stations, channels, settings, watch progress |
| Feed hider | `extension/content/quiet.*` | Hides the feed and recommendations on youtube.com |
| Embed helper | `extension/content/embed.*` | Tidies the embedded player and relays lookups to YouTube |
| Background | `extension/background.js` | Identifies the extension to YouTube's embedded player |

Where the videos come from:

- **New videos:** each channel's public RSS feed, which lists its 15 newest long-form uploads with exact dates.
- **Older videos, and durations:** the channel's uploads list, read from the same web endpoint youtube.com uses.
  Dates here are approximate ("3 weeks ago").
- **Playback:** `youtube.com/embed/…` in a frame, controlled through YouTube's IFrame Player API messages.

YouTube's embedded player refuses to play on a page that sends no `Referer`, which is the case for extension pages.
Tuner adds one, for its own player frame only, that names the extension itself. It does not pretend to be another
website.

## Known limits

- **Some videos won't play embedded.** Their owners only allow playback on youtube.com. Tuner says so and links to
  the video on YouTube, where the feed hider still applies.
- **YouTube changes its pages.** The feed hider and the older-videos list depend on how YouTube is built today. If
  the older-videos list breaks, new videos still arrive through RSS. If the feed hider misses something, the
  selectors in `extension/content/quiet.css` are the place to fix it.
- **Suggestions inside the player** (shown when a video is paused or ends) are hidden on a best-effort basis.
- **Chromium only.** Firefox and Safari are not supported.
- **No sync between computers.** Use the backup export and import.

## Status

Tuner is new. It has been tested in Chrome against live YouTube: adding channels, stations, playback, moving to the
next video, loading older videos, the popup and the feed hider. Issues and pull requests are welcome, especially
reports from other Chromium browsers and from Premium accounts.

## Credits and disclaimer

Tuner is an independent project. It is not affiliated with, endorsed by or sponsored by YouTube or Google. "YouTube"
is a trademark of Google LLC. The videos, thumbnails and channel names in the screenshots belong to their creators.

Fonts: [Big Shoulders Display](https://fonts.google.com/specimen/Big+Shoulders+Display) and
[Schibsted Grotesk](https://fonts.google.com/specimen/Schibsted+Grotesk), both under the SIL Open Font License; the
licence texts are in `extension/fonts/`.
