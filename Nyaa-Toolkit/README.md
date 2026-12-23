# Nyaa Toolkit

One Tampermonkey userscript for nyaa.si (Firefox). It replaces four earlier
scripts, and each feature can be switched off separately.

## What it does

| Feature | What it does |
|---|---|
| Filter | Hide categories and keywords, a green highlight keyword list, "new" marks since you last pressed Mark seen, name/width layout, 12-hour times, plain colors, dark theme |
| Send to client | A link on each torrent that sends it to qBittorrent, Transmission or Deluge. It sends the `.torrent` file (so the client starts at once, without asking peers for the file list) and falls back to the magnet link if the file can't be downloaded. With qBittorrent the torrent is listed under the site's title instead of the uploader's name (files on disk keep their own names) |
| AnimeTosho | An AT link next to each torrent that opens the matching AnimeTosho entry |
| MangaBaka | On English-translated manga pages, a MangaBaka link that searches by the series title (group tags, volume numbers and "(Digital)" are stripped from the torrent name) |
| English titles | Shows English titles on listings (AniList lookup, your own translations, text fixes) |

## Install

Open `nyaa-toolkit.user.js` in the repo on GitHub and use the Raw button.
Tampermonkey offers to install it. The script only runs on `https://nyaa.si/*`.

To update, open Tampermonkey, choose the script and use **Check for userscript updates**.
The script points at the file in this repo, so it updates from here.
GitHub's raw links are cached for about 5 minutes after a push.

## Using it

- Settings: **Alt+M**, the gear in the top bar (left of the search controls),
  or the Tampermonkey menu. "Mark seen" sits next to it on listing pages. Tabs: General, Filter & display, Torrent client,
  English titles.
- Hotkeys for English titles: **Alt+R** toggles English/romaji, **Alt+L**
  looks up the hovered title, **Alt+E** edits its translation.
- **New torrents**: nyaa ids only go up, so "new" means an id above a saved
  baseline. The baseline moves only when you press **Mark seen**. Nothing
  resets it automatically.
- Backup: one export/import file in the General tab covers every feature.
  Import also reads the old per-script backup files.

## Notes

- `@connect *` is needed because the address of your torrent client is typed
  into the settings, so it is not known in advance.
- Settings are stored by Tampermonkey (per feature namespace: `cf.`, `send.`,
  `at.`, `titles.`), not in this repo.
- The file is built from several source files, which are not kept here. Only
  the built `nyaa-toolkit.user.js` is.

## History

Each commit in this folder is one released version, so use `git log` /
`git diff` instead of versioned filenames. The first four commits are the
separate scripts the toolkit grew out of (category filter v1.16, send to
client v1.3, AnimeTosho link v1.5, English titles v2.37.1). The toolkit starts
at v1.1.1; v1.0.0 and v1.1.0 were not kept.
