// ==UserScript==
// @name         Nyaa English Titles
// @description  Shows English titles (from AniList) on nyaa.si torrent listings, with a manager for manual translations.
// @version      2.37.1
// @match        https://nyaa.si/*
// @run-at       document-end
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @connect      graphql.anilist.co
// ==/UserScript==

/*
 * NYAA ENGLISH TITLES
 * ------------------------------------------------------------------
 * PURPOSE
 *   Replaces romaji show names in nyaa.si torrent titles with their
 *   English titles from AniList. Group tags, episode numbers, quality
 *   tags and hashes are left untouched. Runs on torrent listings and
 *   on /view pages.
 *
 * HOTKEYS
 *   Alt+R   Toggle between English and the original romaji (a "Translation On/Off" toast shows the state; the page
 *           loads in English; this resets on each page load).
 *   Alt+L   Hover a title, then press to look it up on AniList (see
 *           LOOKING TITLES UP below).
 *   Alt+E   Hover a title, then press to type your own English title.
 *           Leave the prompt blank to remove it.
 *   Alt+M   Open the translation manager (table of your entries).
 *
 * LOOKING TITLES UP
 *   Nothing is ever sent to AniList on its own. Every title that has no
 *   entry yet gets a small magnifier button after it; click it, or hover
 *   the title and press Alt+L. A window searches AniList (anime, or
 *   manga and light novels for Literature rows) and lists the top
 *   results with romaji, format and year. Pick one (it fills the
 *   English box), edit the English title if you like, and press Save.
 *   The entry is stored under the title with its season / episode /
 *   volume removed, so every later release of that title uses it, and
 *   it is shown with the blue pencil. It also keeps the picked result's
 *   names (romaji, English, synonyms), so a romaji name in parentheses
 *   or after a "|" for that show is recognised and removed. The search
 *   text can be changed and searched again.
 *   A few seconds after the page settles, a toast says how many shown
 *   titles have no entry yet.
 *
 * TRANSLATION MANAGER
 *   Table of your entries: source title and your English title. Edit
 *   the English title and press Enter or click away to save. Search box
 *   at the top filters the table. Buttons per row:
 *     ✏   edit the row: change the source title and/or the English
 *         title. Changing the source moves the whole entry (translation
 *         and saved names) to the new key.
 *     🗑   delete the entry (asks first)
 *   The top row adds an entry for a title you have not seen yet. Source
 *   titles are shown normalized: lowercase, accents and punctuation
 *   removed, season removed.
 *   Text fixes (header button): find -> replace rules applied to the
 *   release name before it is read, for names the parser cannot handle
 *   (for example "Battle Spirits [Re] ZEKKAI NO KU"). Plain,
 *   case-insensitive text. Each rule shows how many rows on the page it
 *   changes. Anime and literature rows.
 *   Log (header button): a plain-text record of what the script has
 *   been doing this visit: the scan of the page, lookup-window
 *   searches and saves.
 *   Export / Import buttons (top right) save and restore a backup
 *   file; see BACKUP below.
 *   The manager, lookup window and toast use the same dark palette as
 *   the Nyaa Category Filter script's nyaa.net theme.
 *
 * MARKERS (shown at the start of the title, English view only)
 *   ✎ (blue)    Your entry was used (lookup window, Alt+E or manager).
 *   ⧉ (orange)  The title had the show in more than one language
 *               (romaji / English, romaji (English), a trailing
 *               "| English", or a romaji name left in parentheses or
 *               brackets) and the duplicates were collapsed.
 *
 * HOW TITLES ARE HANDLED
 *   - "[Group] Title - 12 (1080p).mkv" is split into group tags,
 *     show title, and the rest. Only the show title is looked up.
 *   - Bilingual titles are split on " / ", " | " and " - ", and the
 *     first parenthetical after the title is checked as a possible
 *     English name. Release tags like (1080p), (BD), (HEVC), (2024)
 *     and (Multi-Subs) are ignored.
 *   - A trailing " | English Name" or " / English Name" after the
 *     release tags is compared with the matched show. If it is the
 *     same show it is dropped (⧉); otherwise it is left as is.
 *   - Parentheses and square brackets later in the name are checked
 *     too, e.g. "... H.264 (Romaji Title, Multi-Audio, Multi-Subs)".
 *     Only a piece that is a known name of the matched show (romaji,
 *     English or a synonym) is removed, so tags like Multi-Audio are
 *     never touched, and a group left empty disappears. Titles that
 *     contain commas are matched whole. If the main title itself does
 *     not match but such a piece does, the piece identifies the show
 *     and the main title is replaced with the AniList English name
 *     (single-title releases only, at most 3 extra lookups per title).
 *     The same applies to a trailing "| Romaji Name". A Roman numeral
 *     on such a name (II to X), or a final digit 2 to 9, counts as a
 *     season marker: the numbered
 *     name is tried first, then the name without it. Main titles never
 *     lose a numeral (Gundam II stays Gundam II).
 *   - A season without an episode number ("Title S01 1080p ...") is
 *     part of the title. A trailing name that repeats the title word
 *     for word is dropped even without an AniList match (⧉), unless
 *     the title is skipped.
 *     A season/part suffix on such a piece ("Romaji 4th Season Part 1
 *     & 2") is ignored when matching; it is kept in the group only if
 *     the name has no other season (like S04E23).
 *   - Season markers (Season 2, 2nd Season, Part 2, Cour 2, S2, S03)
 *     are removed before the lookup and re-appended after the English
 *     title, so all seasons share one lookup. A version tag (v1, v2,
 *     v3...) right after the season (S03 v3), or on its own
 *     (Title v2), is handled the same way.
 *   - Manga and light novels: rows in Nyaa's Literature category are
 *     looked up as manga, and if that finds nothing, as light novels
 *     (anime rows are looked up as anime). Volume and chapter markers
 *     (v01-03, Vol. 3, c045, 001-029 as v01-03 + 030-037) are removed
 *     before the lookup and re-appended after the English title.
 *     Literature entries are stored apart from anime entries: their
 *     keys start with "lit:" in the manager. To add one by hand,
 *     start the source with lit: (e.g. lit: Zenbu Kimi no Sei da).
 *     Literature rows only use a trailing "| Name" to identify the
 *     show, not names in parentheses (those are release groups/tags).
 *   - A title is only replaced on an exact (normalized) match with
 *     AniList's romaji, English, or synonym names. No match means the
 *     text is left alone. Accents and macrons are ignored when
 *     matching (Ōoku matches Ooku).
 *   - A title with " | " between two names (romaji | English) is never
 *     looked up as one string; each name is looked up on its own. Titles
 *     with " / " or " - " are still tried whole first, since real titles
 *     can contain those.
 *   - A (...) right after the title is treated as a second name only if
 *     it is not release info (BD 1920x816 AV1 FLAC is not). Once the show
 *     is found, such a name is not looked up at all when AniList already
 *     lists it as a name of that show.
 *
 * OPTIONS (constants near the top of the script)
 *   SELECTORS         CSS selectors for the elements that hold titles.
 *                     Adjust if Nyaa's markup changes.
 *   COLLAPSE_DUPES    true: duplicate-language titles collapse to one.
 *                     false: keep the original text, show only ⧉.
 *   KEEP_SEASON       true: re-append the season after the English
 *                     title. false: drop it from the display.
 *   LITERATURE_CATEGORIES  Nyaa main categories looked up as manga/light
 *                     novels (default ['3'] = Literature).
 *   MGR_ROW_LIMIT     Max rows drawn in the manager at once.
 *   LOOKUP_START_DELAY_MS, LOOKUP_SETTLE_MS, LOOKUP_MAX_WAIT_MS
 *                     How long to wait for other scripts (a category
 *                     filter, say) to finish hiding rows before the
 *                     "titles not translated yet" toast counts them.
 *   LOOKUP_DELAY_MS   Pause between the manga and light-novel searches.
 *
 * STORAGE (userscript manager storage)
 *   Loaded into memory once at start and written back on change, so
 *   rendering never re-reads storage. Open tabs stay in sync.
 *   overrides   Your translations, keyed by normalized title without
 *               the season (literature keys start with lit:).
 *   names       The AniList names saved with each entry.
 *   fixes       The text fixes.
 *   meta        Backup bookkeeping for the reminder.
 *   (Older versions also kept an AniList cache, skip list and lock
 *   list. The cache is emptied on start; the other two are no longer
 *   used.)
 *
 * BACKUP
 *   Export (manager button or menu command) downloads a JSON file with
 *   your translations, their saved names and your text fixes. Import
 *   (manager button) merges such a file in after a warning: entries
 *   that exist in both are overwritten with the file's version; your
 *   other entries are kept. Old skip and lock lists in a file are
 *   ignored; old exports that were a plain overrides object still work.
 *   A toast (at most once a week) offers a backup when the last one is
 *   30+ days old and something changed since; clicking it downloads the file.
 *
 * MENU COMMANDS (userscript manager toolbar icon)
 *   Open translation manager     Same as Alt+M.
 *   Export backup file           Same as the manager's Export button.
 *
 * TESTS
 *   nyaa-english-titles-vX.Y.Z.test.js (same version, next to this file) unit-tests the
 *   pure logic between the PURE-START and PURE-END markers below.
 *   Run it with:  node nyaa-english-titles-vX.Y.Z.test.js
 *   Keep that section free of GM_* calls and DOM access.
 *
 * KNOWN LIMITS
 *   - Roman numerals (Title II) and bare trailing numbers (Title 2)
 *     are not treated as seasons.
 *   - Parentheticals after the episode number are not checked.
 *   - Only AniList's top 5 search results are considered for each title
 *     (the first one that matches the title exactly is used).
 *   - Deleting the script wipes its storage; export first.
 * ------------------------------------------------------------------
 */

(() => {
  const SELECTORS = 'table.torrent-list td[colspan="2"] > a:not(.comments), h3.panel-title';
  // true: bilingual/duplicate titles collapse to one English title
  // false: leave the text as-is and only show the ⧉ marker
  const COLLAPSE_DUPES = true;
  // true: re-append the season after the English title; false: drop it from the display
  const KEEP_SEASON = true;
  // Nyaa main categories looked up as manga / light novels (3 = Literature); all others as anime
  const LITERATURE_CATEGORIES = ['3'];
  // max rows drawn in the translation manager at once
  const MGR_ROW_LIMIT = 300;
  // Before asking AniList anything, wait for other scripts (e.g. a category filter) to finish
  // hiding rows: wait at least LOOKUP_START_DELAY_MS, then until the page has loaded and the
  // number of visible titles has stopped changing for LOOKUP_SETTLE_MS, but never longer
  // than LOOKUP_MAX_WAIT_MS. Set LOOKUP_MAX_WAIT_MS to 0 to start at once.
  const LOOKUP_START_DELAY_MS = 3000;
  const LOOKUP_SETTLE_MS = 1500;
  const LOOKUP_MAX_WAIT_MS = 10000;
  // pause between the manga and light-novel searches of one lookup
  const LOOKUP_DELAY_MS = 750;

  GM_addStyle(`
    body.ny-on .ny-ok::before     { content: "\\2713 "; color: #2ea043; }
    body.ny-on .ny-manual::before { content: "\\270E "; color: #3b82f6; }
    body.ny-on .ny-dup::before    { content: "\\29C9 "; color: #f59e0b; }

    /* palette shared with the Nyaa Category Filter script's nyaa.net theme */
    #ny-mgr, #ny-lk, #ny-toast, .ny-btn {
      --n-bg:#0d1117; --n-surface:#151b23; --n-surface2:#1c2530; --n-border:#2a3441; --n-soft:#222b36;
      --n-text:#dce3ea; --n-muted:#8b98a7; --n-link:#6cb2ff; --n-accent:#3d8bfd; --n-accent-soft:rgba(61,139,253,.15);
      --n-green:#3fb950; --n-red:#f85149; --n-yellow:#d29922; --n-orange:#e8843c;
    }

    .ny-btn { margin-left: 6px; padding: 0 4px; cursor: pointer; opacity: .55; font-size: 12px;
      background: none; border: 1px solid var(--n-muted); border-radius: 6px; color: inherit; vertical-align: middle; }
    .ny-btn:hover { opacity: 1; border-color: var(--n-accent); }

    #ny-lk { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.6);
      display: flex; align-items: center; justify-content: center; font: 14px sans-serif; }
    #ny-lk .ny-box { background: var(--n-surface); color: var(--n-text); border: 1px solid var(--n-border); width: min(760px, 94vw); max-height: 88vh; overflow: auto;
      border-radius: 10px; box-shadow: 0 8px 40px rgba(0,0,0,.6); padding: 14px 16px; }
    #ny-lk h3 { margin: 0 0 8px; }
    #ny-lk .ny-orig { font-family: monospace; word-break: break-word; color: var(--n-muted); margin-bottom: 8px; }
    #ny-lk .ny-row { display: flex; gap: 8px; margin: 8px 0; align-items: center; }
    #ny-lk .ny-row input[type=text] { flex: 1; }
    #ny-lk input[type=text], #ny-lk button { background: var(--n-surface2); color: var(--n-text); border: 1px solid var(--n-border);
      border-radius: 6px; padding: 4px 8px; font: inherit; }
    #ny-lk button { cursor: pointer; }
    #ny-lk button:hover:not(:disabled), #ny-lk input[type=text]:focus { border-color: var(--n-accent); outline: none; }
    #ny-lk .ny-res label { display: block; padding: 6px 8px; border: 1px solid var(--n-border); border-radius: 6px; margin: 4px 0; cursor: pointer; }
    #ny-lk .ny-res label:hover { background: var(--n-surface2); }
    #ny-lk .ny-res small { color: var(--n-muted); display: block; }
    #ny-lk .ny-status { color: var(--n-muted); min-height: 1.2em; }

    #ny-toast { cursor: pointer; position: fixed; right: 16px; bottom: 56px; z-index: 2147483647; max-width: 340px;
      background: var(--n-surface2); color: var(--n-text); border: 1px solid var(--n-border); padding: 8px 12px; border-radius: 8px; font: 13px sans-serif;
      box-shadow: 0 4px 20px rgba(0,0,0,.5); }
    #ny-toast:hover { border-color: var(--n-accent); }

    #ny-mgr { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.6);
      display: flex; align-items: center; justify-content: center; font: 14px sans-serif; }
    #ny-mgr .ny-box { background: var(--n-surface); color: var(--n-text); border: 1px solid var(--n-border); width: min(1100px, 94vw); height: 88vh;
      display: flex; flex-direction: column; border-radius: 10px; box-shadow: 0 8px 40px rgba(0,0,0,.6); }
    #ny-mgr .ny-head { display: flex; justify-content: space-between; align-items: center;
      padding: 10px 14px; border-bottom: 1px solid var(--n-border); font-weight: bold; }
    #ny-mgr .ny-bar { display: flex; gap: 8px; align-items: center; padding: 8px 14px;
      border-bottom: 1px solid var(--n-border); flex-wrap: wrap; }
    #ny-mgr textarea.ny-log { display: none; width: 100%; flex: 1; min-height: 0; box-sizing: border-box;
      font: 12px monospace; border: 0; border-radius: 0; resize: none;
      background: var(--n-bg); color: var(--n-text); }
    #ny-mgr button.ny-tab.ny-on { border-color: var(--n-accent); color: var(--n-accent); font-weight: bold; }
    #ny-mgr .ny-hint { padding: 6px 14px; color: var(--n-muted); font-size: 12px; border-bottom: 1px solid var(--n-border); }
    #ny-mgr .ny-scroll { overflow: auto; flex: 1; min-height: 0; }
    #ny-mgr input, #ny-mgr select, #ny-mgr button { background: var(--n-surface2); color: var(--n-text);
      border: 1px solid var(--n-border); border-radius: 6px; padding: 4px 8px; font: inherit; }
    #ny-mgr button { cursor: pointer; }
    #ny-mgr button:hover:not(:disabled) { border-color: var(--n-accent); }
    #ny-mgr input[type=text]:focus, #ny-mgr select:focus { border-color: var(--n-accent); outline: none; }
    #ny-mgr input[type=checkbox] { accent-color: var(--n-accent); }
    #ny-mgr button:disabled, #ny-mgr input:disabled { opacity: .4; cursor: not-allowed; }
    #ny-mgr .ny-bar input.ny-grow { flex: 1; min-width: 160px; }
    #ny-mgr table { width: 100%; border-collapse: collapse; }
    #ny-mgr th { position: sticky; top: 0; background: var(--n-surface2); color: var(--n-muted); text-align: left;
      padding: 6px 10px; border-bottom: 1px solid var(--n-border); }
    #ny-mgr td { padding: 4px 10px; border-bottom: 1px solid var(--n-soft); vertical-align: middle; }
    #ny-mgr td.ny-st { width: 28px; text-align: center; }
    #ny-mgr td.ny-key { font-family: monospace; word-break: break-word; }
    #ny-mgr td input[type=text] { width: 100%; box-sizing: border-box; }
    #ny-mgr td.ny-act { white-space: nowrap; width: 110px; }
    #ny-mgr .ny-fixpane { display: none; overflow: auto; flex: 1; min-height: 0; }
    #ny-mgr .ny-fixrow { display: flex; gap: 8px; align-items: center; padding: 6px 14px; border-bottom: 1px solid var(--n-soft); }
    #ny-mgr .ny-fixrow input[type=text] { flex: 1; min-width: 120px; }
    #ny-mgr .ny-muted { color: var(--n-muted); }
    #ny-mgr .ny-count { color: var(--n-muted); margin-left: auto; }
  `);

  // ==== PURE-START (unit-tested by the .test.js file; no GM_* or DOM here) ====

  // Romaji particles are spelled in two ways: wo/o, ha/wa, he/e. For comparing names only
  // (applied to anime, not to literature): every particle is folded to one spelling.
  const PARTICLE = { wo: 'o', ha: 'wa', he: 'e' };
  const fold = s => s.replace(/\b(wo|ha|he)\b/g, m => PARTICLE[m]);

  // lowercase, accents/macrons removed, everything but a-z0-9 collapsed to single spaces
  const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  // parenthetical contents that are release info, not titles
  const TAG = /^(\d{3,4}p|\d{3,4}x\d{3,4}|\d{4}|bd|bdrip|blu-?ray|web([- ]?(dl|rip))?|hevc|x26[45]|h\.?26[45]|av1|aac|flac|opus|10[- ]?bit|multi.*|dual.*|batch|complete|remux|uhd|dvd.*|season.*|digital.*|.*compilation|retail|e-?book|epub|pdf|s\d+|v\d+|\d+(-\d+)?|.*\bsubs?\b.*)$/i;

  // Season markers at the end of a title piece: "Season 2", "2nd Season", "Part 2",
  // "Cour 2", "S2", "Final Season", ranges ("Part 1 & 2"), chains ("4th Season Part 1 & 2"),
  // optionally followed by a version tag ("S03 v3"), or a bare version tag ("v2"), or a volume/chapter range
  const SEASON_TOKEN = String.raw`(?:(?:the\s+)?final\s+season|\d+(?:st|nd|rd|th)\s+(?:season|cour|part)|(?:season|cour|part)\s*\d+(?:(?:\s*(?:&|\+)\s*|\s+and\s+|-)\d+)?|s\d+)`;
  // Volumes and chapters (manga / light novels): v01, v01-03, Vol. 3, Volume 1-3, c045,
  // c001-045, 001-029, and chains of them ("001-029 as v01-03 + 030-037")
  const VOL_TOKEN = String.raw`(?:(?:v(?:ol(?:ume)?s?)?\.?\s*|c(?:h(?:apters?)?)?\.?\s*)\d+(?:\s*-\s*(?:v(?:ol)?\.?\s*|c(?:h)?\.?\s*)?\d+)?|\d{2,4}\s*-\s*\d{2,4})`;
  const VOL_CHAIN = String.raw`${VOL_TOKEN}(?:(?:\s+as\s+|\s*\+\s*|\s*,\s*)${VOL_TOKEN})*`;
  const SEASON = new RegExp(String.raw`\s+(?:${SEASON_TOKEN}(?:\s+${SEASON_TOKEN})*(?:\s+v\d+)?|${VOL_CHAIN})(?=\s+(?:\/|\||-|–)\s+|\s*$)`, 'gi');

  // Storage keys. Anime entries use the plain normalized title (as before); manga and light
  // novel entries are kept apart with a "lit:" prefix.
  const kindKey = (kind, text) => (kind === 'lit' ? 'lit:' : '') + norm(text);
  // key typed by the user (manager); a leading "lit:" selects the literature list
  const keyOf = s => {
    const m = /^\s*lit:\s*([\s\S]*)$/i.exec(s);
    const k = norm(stripSeason(m ? m[1] : s).clean);
    return k ? (m ? 'lit:' : '') + k : '';
  };
  // key read from a backup file
  const normKey = s => {
    const m = /^\s*lit:([\s\S]*)$/i.exec(s);
    const k = norm(m ? m[1] : s);
    return k ? (m ? 'lit:' : '') + k : '';
  };

  function stripSeason(s) {
    let found = '';
    const clean = s.replace(SEASON, m => { found = found || m; return ''; });
    return { clean: clean.trim(), found };
  }

  // A trailing Roman numeral ("Shiguang Dailiren III") or single digit 2-9 ("... desu 2") is a
  // season marker only when comparing a trailing or parenthesised name with a known show; main
  // titles keep theirs ("Gundam II", "Mob Psycho 100").
  const ROMAN = /\s+(?:II|III|IV|VI{0,3}|IX|X|[2-9])\s*$/;
  function stripRoman(s) {
    const m = ROMAN.exec(s);
    return m ? { clean: s.slice(0, m.index).trim(), found: m[0] } : { clean: s.trim(), found: '' };
  }
  // [name] or [name, name without its numeral]: the numbered name is tried first
  const withRoman = list => list.flatMap(n => {
    const r = stripRoman(n);
    return r.found && /[a-z]/i.test(r.clean) ? [n, r.clean] : [n];
  });

  // words that only ever appear in release info, never in a show name
  const TAG_WORD = /^(?:hevc|x26[45]|h\.?26[45]|av1|avc|aac\d*|ac3|eac3|ddp?\d*|flac|opus|dts|\d+bits?|\d{3,4}p|\d{3,4}x\d{3,4}|web|webrip|bd|bdrip|bluray|dvd|dvdrip|remux|uhd|hdr|sdr|dual|multi|audio|subs?|multisubs?|[mehs]subs?|hardsubs?|softsubs?|dualaudio|multiaudio|subbed|dubbed|dub|eng|english|jpn|japanese|raws?|uncensored|uncut|batch|complete|weekly|amzn|dsnp|hidive|crf\d*|v\d+|season|part|cour|final|the|and|hd|truehd|atmos|dtshd|hdr10|ita|ger|fre|fra|spa|por|rus|kor|chi|ara|pol|tur|ind|vie|tha|hun)$/i;

  const HASH = /^[0-9a-f]{8}$/i; // CRC32 tag such as [438CBB44]

  // could this piece of text be a show name rather than release info?
  const AUDIO_TAG = /\b(?:e-?ac|ac|dd|ddp|dd\+|dts)[-+ ]?\d(?:\.\d)?\+?(?!\w)/gi; // EAC-3, AC-3, DD+ 5.1
  const BIT_TAG = /\b\d+[- ]?bits?\b/gi; // 10-bit
  const titleLike = s => s.replace(AUDIO_TAG, ' ').replace(BIT_TAG, ' ').split(/[\s\-_.]+/).some(w => /[a-z]{3}/i.test(w) && !TAG_WORD.test(w));

  // title-like pieces from the (...) and [...] groups in the rest of a release name
  function groupCandidates(post) {
    const cands = [];
    const re = /\(([^()]*)\)|\[([^\[\]]*)\]/g;
    let m;
    while ((m = re.exec(post)) && cands.length < 3) {
      const inner = (m[1] !== undefined ? m[1] : m[2]).trim();
      // a season/part suffix is not part of the name AniList knows
      // pieces are separated by commas or pipes; "Season 2" / "S2" pieces vanish here, and so do
      // release hashes like 17EC2591
      const pieces = inner.split(/\s*[,|]\s*/).filter(Boolean).map(p => stripSeason(' ' + p).clean)
        .filter(p => p && !HASH.test(p));
      const tl = pieces.filter(titleLike);
      if (!tl.length) continue;
      if (pieces.length > 1 && tl.length === pieces.length && !inner.includes('|')) cands.push(stripSeason(' ' + inner).clean); // a title that contains commas
      cands.push(...tl);
    }
    return [...new Set(cands)].slice(0, 3);
  }

  // Remove pieces of (...) / [...] groups that are known names of the show.
  // `names` are already normalized. A group left empty disappears.
  // A piece may carry a season/part suffix ("Foo 4th Season Part 1 & 2"); with
  // `needSeason` that suffix is kept as a piece of its own, otherwise it goes too.
  // Returns {text, removed}.
  // A release often uses only the short form of a long romaji title ("Foo Bar de wa Baz ga" for
  // "Foo Bar de wa Baz ga: Subtitle"). `text` counts as a known name when, ignoring spacing, it is
  // the beginning of one of `names` (normalized) and is long enough to be no coincidence.
  function isNamePrefix(text, names, F = x => x) {
    const t = F(norm(text));
    names = names.map(F);
    if (t.split(' ').filter(Boolean).length < 2 || t.replace(/\s+/g, '').length < 12) return false;
    const q = t.replace(/\s+/g, '');
    return names.some(n => n.replace(/\s+/g, '').startsWith(q));
  }
  // "Name: Long Title - Arc Subtitle" -> "Name: Long Title" (null when the part in front is a single word)
  // "Mushoku Tensei III: Isekai ..." -> numeral just before a ":" / "-" subtitle (a season marker in a romaji name)
  const MID_ROMAN = /\s+(II|III|IV|VI{0,3}|IX|X|[2-9])(?=\s*[:\-\u2013])/;
  const midRoman = t => { const m = MID_ROMAN.exec(t); return m ? { clean: t.replace(MID_ROMAN, ''), found: m[1] } : null; };
  // Japanese "Nth season": "Kantei Skill de Nariagaru Dai 2 Ki"
  const DAI_KI = /\s+Dai\s*(\d+)\s*(?:Ki|Shou)\s*$/i;
  const daiKi = t => { const m = DAI_KI.exec(t); return m ? { clean: t.replace(DAI_KI, ''), found: 'S' + m[1] } : null; };
  function stripSubtitle(t) {
    const i = t.lastIndexOf(' - ');
    if (i < 0) return null;
    const h = t.slice(0, i).trim();
    return h.split(/\s+/).length >= 2 ? h : null;
  }
  function dropNames(post, names, needSeason, F = x => x) {
    const known = new Set(names.filter(Boolean).map(F));
    const nk = x => F(norm(x));
    let removed = false;
    // null = not a known name; otherwise the season text that came with it
    const match = text => {
      if (known.has(nk(text)) || isNamePrefix(text, names, F)) return '';
      const sub = stripSubtitle(text);
      if (sub && (known.has(nk(sub)) || isNamePrefix(sub, names, F))) return '';
      const mr = midRoman(text);
      if (mr && (known.has(nk(mr.clean)) || isNamePrefix(mr.clean, names, F))) return mr.found;
      const dk = daiKi(text);
      if (dk && (known.has(nk(dk.clean)) || isNamePrefix(dk.clean, names, F))) return dk.found;
      const s = stripSeason(' ' + text);
      if (s.found && (known.has(nk(s.clean)) || isNamePrefix(s.clean, names, F))) return s.found.trim();
      const r = stripRoman(text);
      return r.found && known.has(nk(r.clean)) ? r.found.trim() : null;
    };
    let text = post.replace(/(\s*)(?:\(([^()]*)\)|\[([^\[\]]*)\])/g, (all, ws, p, b) => {
      const round = p !== undefined;
      // pieces split at commas or pipes; the separator that followed each is remembered
      const parts = (round ? p : b).trim().split(/(\s*[,|]\s*)/);
      const pieces = [], seps = [];
      parts.forEach((x, k) => { if (k % 2) seps[pieces.length - 1] = x; else pieces.push(x); });
      const kept = [], keptSep = [], marker = []; // marker: a bare "Season 2" / "S2" piece
      let i = 0, hit = false, seasonKept = false;
      const joinKept = () => kept.map((x, k) => x + (k < kept.length - 1 ? (keptSep[k] || ', ') : '')).join('');
      while (i < pieces.length) {
        // longest run of pieces first, so titles that contain commas match whole
        let j = pieces.length, m = null;
        while (j > i && (m = match(pieces.slice(i, j).join(', '))) === null) j--;
        if (j > i) {
          hit = true;
          if (m && needSeason) { kept.push(m); keptSep.push(seps[j - 1]); marker.push(false); seasonKept = true; }
          i = j;
        } else { kept.push(pieces[i]); keptSep.push(seps[i]); marker.push(!!pieces[i] && !stripSeason(' ' + pieces[i]).clean); i++; }
      }
      if (!hit) return all;
      // "Season 2" / "S2" next to a known name are markers for it: they go too
      // (one stays when the release shows no season anywhere else)
      for (let k = kept.length - 1; k >= 0; k--) {
        if (!marker[k]) continue;
        if (needSeason && !seasonKept) { seasonKept = true; continue; }
        kept.splice(k, 1); keptSep.splice(k, 1); marker.splice(k, 1);
      }
      removed = true;
      if (!kept.length) return ws;
      keptSep[kept.length - 1] = '';
      return ws + (round ? '(' : '[') + joinKept() + (round ? ')' : ']');
    });
    if (removed) {
      text = text.replace(/ {2,}/g, ' ').replace(/\s+(\.(?:mkv|mp4|avi))$/i, '$1').replace(/\s+$/, '');
    }
    return { text, removed };
  }

  // Once the show is identified: a closing "( ... )" group after an episode marker that holds only
  // name-like text (romaji in AniList's own spelling or not) is deleted, even when none of its
  // names is a known one. Groups with release words ("Uncensored", "Director's Cut") or
  // digits stay. A season marker inside is kept once when the release shows no season.
  const GROUP_STOP = /^(?:the|and|season|part|cour|final|hd)$/i;
  const GROUP_RELEASE = /^(?:director'?s|directors|cut|edition|version|ova|oad|special|specials|movie|extended|bonus|ncop|nced|oped)$/i;
  // a piece that looks like a show name (no release words, no digits apart from a season number)
  const PART_MARK = /\b(?:part|cour|season)\s*\d+\b/gi; // "Part 5" anywhere inside a name
  function nameLike(text) {
    const c = stripRoman(stripSeason(' ' + text.replace(PART_MARK, ' ')).clean).clean.replace(/\s+/g, ' ').trim();
    if (!c || !titleLike(c) || TAG.test(c) || /\d/.test(c) || HASH.test(c)) return false;
    return !c.split(/[\s\-_.]+/).filter(Boolean).some(w => (TAG_WORD.test(w) && !GROUP_STOP.test(w)) || GROUP_RELEASE.test(w));
  }
  const stripEp = t => t.replace(/\s+-\s+(?:\d+|S\d+E\d+)\s*$/i, '');

  function dropNameGroup(post, needSeason, otherShow) {
    const none = { text: post, removed: false };
    if (!/^(?:\s+(?:-\s+)?(?:\d|S\d+E\d+)|\.)/i.test(post)) return none;
    const gm = /(\s*)\(([^()]*)\)(\s*\.(?:mkv|mp4|avi))?\s*$/i.exec(post);
    if (!gm) return none;
    // piece by piece: name-like pieces go, release words / digits stay, a bare season marker is
    // kept once when the release shows no season
    const parts = gm[2].trim().split(/(\s*[,|]\s*)/);
    const pieces = [], seps = [];
    parts.forEach((x, k) => { if (k % 2) seps[pieces.length - 1] = x; else if (x) pieces.push(x); });
    const kept = [], keptSep = [];
    let dropped = 0, marker = '';
    pieces.forEach((piece, k) => {
      const ss = stripSeason(' ' + piece);
      if (!ss.clean) { marker = marker || piece; return; }
      if (nameLike(piece)) {
        // a name carrying its own "Part 5" is a label for another cour, not a second show
        if (otherShow && !PART_MARK.test(piece) && otherShow(stripRoman(ss.clean).clean)) { dropped = -Infinity; return; }
        PART_MARK.lastIndex = 0;
        dropped++; return;
      }
      kept.push(piece); keptSep.push(seps[k]);
    });
    if (dropped < 1) return none; // no name in the group, or one names a different show
    if (needSeason && marker) { kept.push(marker); keptSep.push(''); }
    let inner = kept.map((x, k) => x + (k < kept.length - 1 ? (keptSep[k] || ', ') : '')).join('');
    const keep = inner ? ` (${inner})` : '';
    const text = post.slice(0, gm.index) + keep + (gm[3] ? gm[3].trim() : '');
    return { text: text.replace(/\s+(\.(?:mkv|mp4|avi))$/i, '$1').replace(/\s+$/, ''), removed: true };
  }

  // Literature weekly digests ("... Chapter Updates - Week 41 2026") are not a series: never translated
  const isDigest = text => /\bweek\s*\d{1,2}(?:\s*,|\s+of)?\s+\d{4}\b/i.test(text);

  // "[Grp] A Season 2 / B (C) - 12 (1080p) | D.mkv" -> parts used for lookup and display
  // "Some.Show.S01.1080p.BluRay-Grp": dots instead of spaces. The title is everything before the
  // first season / episode / tag piece (dots become spaces); the rest stays as released.
  const DOT_MARK = /^(?:S\d+(?:E\d+)?|E\d+|\d{3,4}p|blu-?ray|bdrip|bd|web(?:-?dl|-?rip)?|hdtv|dvd(?:rip)?|remux|hevc|x26[45]|h26[45]|av1|batch|complete|multi|dual(?:-audio)?|uhd)(?:-[\w]+)?$/i;
  function parseDotted(name) {
    // the dotted name may be followed by closing "( ... )" / "[ ... ]" groups
    // and by " | name" pieces
    const dm = /^(\s*(?:\[[^\]]*\]\s*)*)([^\s.][^\s]*)((?:\s+[\(\[][^()\[\]]*[\)\]])*)((?:\s+\|\s+[^|\[\]()]+?)*)\s*$/.exec(name);
    if (!dm || (dm[2].match(/\./g) || []).length < 3) return null;
    const pieces = dm[2].split('.');
    const k = pieces.findIndex((x, i) => i > 0 && DOT_MARK.test(x));
    if (k < 1) return null;
    const title = pieces.slice(0, k).join(' ');
    if (!/[a-z]/i.test(title)) return null;
    const d = parse(dm[1] + title + ' [x]' + dm[4]);
    if (!d || d.items.length !== 1) return null;
    d.post = '.' + pieces.slice(k).join('.') + dm[3];
    d.dotted = true; // its spaces came from dots: AniList's own punctuation is preferred over "as released"
    return d;
  }

  // Text fixes: plain, case-insensitive "find -> replace" rules applied to the release name before it
  // is parsed (for titles the parser cannot read, e.g. "Battle Spirits [Re] ZEKKAI NO KU").
  let TEXT_FIXES = [];
  const setTextFixes = list => {
    TEXT_FIXES = (Array.isArray(list) ? list : [])
      .filter(x => x && typeof x.find === 'string' && x.find.trim() && typeof x.repl === 'string')
      .map(x => ({ find: x.find, repl: x.repl }));
  };
  function applyFixes(name) {
    let out = name;
    for (const { find, repl } of TEXT_FIXES) {
      const lo = out.toLowerCase(), f = find.toLowerCase();
      let i = lo.indexOf(f);
      if (i < 0) continue;
      let res = '', from = 0;
      while (i >= 0) { res += out.slice(from, i) + repl; from = i + find.length; i = lo.indexOf(f, from); }
      out = res + out.slice(from);
    }
    return out;
  }
  function parse(name) {
    const fixed = applyFixes(name);
    const d = parseBase(fixed);
    if (d && fixed !== name) d.fixed = true; // AniList's wording is shown, not the released one
    return d;
  }
  function parseBase(name) {
    const dd = parseDotted(name);
    if (dd) return dd;
    const m = name.match(
      /^(\s*(?:\[[^\]]*\]\s*)*)(.*?)(\s+-\s+\d.*|\s+-\s+S\d+E\d+.*|\s+S\d+E\d+.*|\s+(?:-\s+)?S\d+(?:\s+v\d+)?(?=\s+(?![\/|–-]\s)).*|\s+(?:EP?\d+|Episode\s+\d+)(?=\s|$).*|\s+(?:REPACK|PROPER|\d{3,4}p|WEB-?DL|WEB-?Rip|Blu-?Ray|BDRip)(?=[\s.]|$).*|\s+[\(\[].*|\.(?:mkv|mp4|avi))?$/i
    );
    if (!m || !/[a-z]/i.test(m[2])) return null;

    let post = m[3] || '';
    let rawMain = m[2].trim();
    // "Title S01 1080p ...": a season without an episode number belongs to the title
    const bare = /^\s+(?:-\s+)?S\d+(?:\s+v\d+)?(?=\s)/i.exec(post);
    if (bare) { rawMain += bare[0].replace(/^\s+-/, ''); post = post.slice(bare[0].length); } // (a dash before it is dropped)

    const sm = stripSeason(rawMain);
    const main = sm.clean;
    let season = sm.found;
    if (!/[a-z]/i.test(main)) return null;

    // pull title-like parentheticals off the front of the remainder
    const parens = [];
    let pm;
    while ((pm = post.match(/^\s*\(([^()]*)\)/))) {
      const inner = pm[1].trim();
      if (TAG.test(inner) || !titleLike(inner)) break; // release info, not a second name
      const ps = stripSeason(inner);
      season = season || ps.found;
      parens.push(ps.clean);
      post = post.slice(pm[0].length);
    }

    // a trailing " | English Name" (or " / ") after the release tags
    let tail = null;
    // (it may end in an episode ("- S03E01") or a "(Part 1)" marker; more " | name - 49" pieces may precede it)
    let pipeMid = '', pipeEnd = '';
    // " | Season 1 Episode 1" pieces at the very end are only markers
    const MARKER_PIECE = /^(?:season\s*\d+(?:[\s,]*episode\s*\d+)?|episode\s*\d+|ep\.?\s*\d+|s\d+e\d+|s\d+)$/i;
    let em;
    while ((em = /^(.*)(\s+\|\s+([^\[\]()|\/]+?))\s*$/.exec(post)) && MARKER_PIECE.test(em[3].trim())) {
      pipeEnd = em[2] + pipeEnd;
      post = em[1];
    }
    const tm = post.match(/^(.*)(\s+(?:\/|\|)\s+)([^\[\]()|\/]+?)(\s*\((?:part|cour|season|s)\s*\d+\))?\s*$/i);
    if (tm && /[a-z]{3}/i.test(tm[3])) {
      const ts = stripSeason(stripEp(tm[3].trim()));
      if (/[a-z]/i.test(ts.clean)) {
        post = tm[1];
        const marker = tm[4] ? tm[4].replace(/[()]/g, '').trim() : '';
        tail = { sep: tm[2], s: tm[3].trim() + (tm[4] ? ' ' + tm[4].trim() : ''), clean: ts.clean, season: ts.found || marker };
        let mm;
        while ((mm = /^(.*)(\s+\|\s+([^\[\]()|\/]+?))\s*$/.exec(post)) &&
               (nameLike(stripEp(mm[3].trim())) || MARKER_PIECE.test(mm[3].trim()))) {
          pipeMid = mm[2] + pipeMid;
          post = mm[1];
        }
      }
    }

    // a trailing name can identify the show too (looked up first)
    const groupCands = [...new Set(withRoman([...(tail ? [tail.clean] : []), ...groupCandidates(post)]))].slice(0, 3);

    if (KEEP_SEASON) post = season + post;

    const parts = main.split(/(\s+(?:\/|\||-|–)\s+)/);
    const items = [];
    parts.forEach((p, i) => {
      if (i % 2 === 0) items.push({ s: p.trim(), sep: i ? parts[i - 1] : '', wrap: false });
    });
    parens.forEach(p => items.push({ s: p, sep: ' ', wrap: true }));

    const title = main + parens.map(p => ` (${p})`).join('');
    return { pre: m[1], main, title, post, season: KEEP_SEASON ? season : '', items, parens, tail, pipeMid, pipeEnd, groupCands };
  }

  // strings worth looking up, most specific first
  const candidates = d => {
    const list = [d.title];
    if (d.parens.length) list.push(d.main);
    if (d.items.length > d.parens.length + 1 || d.parens.length) {
      d.items.forEach(i => list.push(i.s));
    }
    return [...new Set(list)].filter(c => /[a-z]/i.test(c) && c.length > 1);
  };

  // true when the release name carries no season of its own, so a season taken from
  // elsewhere (a trailing name, a parenthesised name) still has to be shown
  const needsSeason = d => KEEP_SEASON && !d.season &&
    !/(?:^|\s)S\d{1,2}(?:E\d+)?(?=\s|$)/i.test(d.post.replace(/\([^()]*\)|\[[^\[\]]*\]/g, ' '));

  // what to show for one title. `lookup(text)` returns {en, names[], manual, asIs?} or null.
  // asIs: the release already uses AniList's English name, so its own wording is kept.
  // Returns {text, manual, dup} (text null = leave original), or null for no change.
  function computeTitle(d, lookup, skipped) {
    const base = candidates(d);
    // a romaji name left in parentheses can identify a show whose main title did not match
    const viaGroup = d.items.length === 1 && !d.parens.length ? (d.groupCands || []) : [];
    const list = [
      ...base.map(c => [c, false]),
      ...viaGroup.filter(c => !base.includes(c)).map(c => [c, true]),
    ];

    for (const [c, fromGroup] of list) {
      const e = lookup(c);
      if (!e) continue;
      // particle spellings (wo/o, ha/wa, he/e) count as equal for anime only
      const F = d.kind === 'lit' ? (x => x) : fold;
      const fn0 = e.names.map(F);
      const asIs = !!e.asIs && !fromGroup && !d.fixed && !(d.dotted && d.title !== e.en);

      let out = '';
      let dup = false;
      if (fromGroup) {
        out = e.en;
      } else if (c === d.title) {
        out = asIs ? d.title : e.en;
      } else if (d.kind !== 'lit' && d.items.length === 2 && d.items[1].wrap && d.items[0].sep === '' &&
                 fn0.includes(F(norm(d.items[1].s))) && !fn0.includes(F(norm(d.items[0].s))) &&
                 !lookup(d.items[0].s) && nameLike(d.items[0].s)) {
        // "Unknown romaji (Known name)": only the known show is kept, under AniList's English title
        out = e.en;
        dup = true;
      } else {
        let placed = false;
        for (const it of d.items) {
          const other = lookup(it.s);
          const same = fn0.includes(F(norm(it.s))) || (other && other.en === e.en);
          if (same) {
            if (placed) { dup = true; continue; }
            placed = true;
          }
          // a name-like (...) after the matched title is a second name for it, even when AniList lacks it
          if (d.kind !== 'lit' && !same && it.wrap && placed && nameLike(it.s)) { dup = true; continue; }
          const txt = same && !asIs ? e.en : it.s;
          out += (out ? it.sep : '') + (it.wrap ? `(${txt})` : txt);
        }
      }

      // romaji (or any known name) left in (...) or [...] later in the release name
      // (keep a season that is nowhere else in the name)
      const needSeason = needsSeason(d);
      const dn = dropNames(d.post, e.names, needSeason, F);
      let postText = dn.text;
      if (dn.removed) dup = true;
      if (d.pipeEnd) dup = true; // a trailing " | Season 1 Episode 1" is dropped with the match
      const ng = d.kind === 'lit' ? { removed: false } : dropNameGroup(postText, needSeason, nm => { const o = lookup(nm); return !!o && o.en !== e.en; });
      if (ng.removed) { postText = ng.text; dup = true; }

      // trailing "| English Name": drop it when it is the same show
      let tail = '';
      let extraSeason = '';
      if (d.tail) {
        const fnames = e.names.map(F);
        const other = lookup(d.tail.clean);
        const tr = stripRoman(d.tail.clean);
        const byRoman = !!tr.found && fnames.includes(F(norm(tr.clean)));
        // spacing differences ("dewa" / "de wa") do not make a different name
        const squash = x => x.replace(/\s+/g, '');
        const spaced = fnames.some(n => squash(n) === squash(F(norm(d.tail.clean)))) || isNamePrefix(d.tail.clean, e.names, F);
        const sub = stripSubtitle(d.tail.clean);
        const bySub = !!sub && (fnames.includes(F(norm(sub))) || isNamePrefix(sub, e.names, F));
        // an abbreviation: same first three words as the title in front
        const lead = x => norm(x).split(' ').filter(Boolean).slice(0, 3).join(' ');
        // (compared with the title as released and with AniList's English title)
        const words = x => norm(x).split(' ').filter(Boolean).length;
        const byLead = d.items.length === 1 && words(d.tail.clean) >= 3 &&
          [d.main, e.en].some(x => words(x) >= 3 && lead(d.tail.clean) === lead(x));
        // another cour / season of the same franchise ("Foo: Bar" and "Foo: Bar - The Calamity")
        const franchise = !!other && norm(other.en).startsWith(norm(e.en) + ' ');
        const mr = midRoman(d.tail.clean) || daiKi(d.tail.clean);
        const byMid = !!mr && (fnames.includes(F(norm(mr.clean))) || isNamePrefix(mr.clean, e.names, F));
        const same = fnames.includes(F(norm(d.tail.clean))) || spaced || bySub || byLead || franchise || byMid || byRoman || (other && other.en === e.en);
        if (same) {
          dup = true;
          if (needSeason) extraSeason = d.tail.season || (byRoman ? tr.found : '') || (byMid ? mr.found : '');
        } else {
          tail = (d.pipeMid || '') + d.tail.sep + d.tail.s;
        }
      }

      if (asIs && !dup) continue; // already English and nothing to remove: leave the title alone
      if (dup && !COLLAPSE_DUPES) return { text: null, manual: e.manual, dup: true };
      return { text: d.pre + out + extraSeason + postText + tail, manual: e.manual, dup };
    }

    // no match, but the trailing name is the same text as the title: a plain repeat
    if (d.tail && norm(d.tail.clean) === norm(d.main) && !(skipped && skipped(d.title))) {
      if (!COLLAPSE_DUPES) return { text: null, manual: false, dup: true };
      return { text: d.pre + d.title + (needsSeason(d) ? d.tail.season : '') + d.post, manual: false, dup: true };
    }
    return null;
  }

  // Validate and normalize a backup file. Throws if it is not a backup at all.
  function parseImport(j) {
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not a backup object');
    const isNew = 'overrides' in j;
    const pick = (src, valid) => {
      const out = {};
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        for (const [k, v] of Object.entries(src)) {
          const key = normKey(k);
          const val = valid(v);
          if (key && val) out[key] = val;
        }
      }
      return out;
    };
    const asText = v => (typeof v === 'string' ? v.trim() : '');
    return {
      overrides: pick(isNew ? j.overrides : j, asText), // old format = flat overrides
      fixes: (Array.isArray(j.fixes) ? j.fixes : [])
        .filter(x => x && typeof x.find === 'string' && x.find.trim() && typeof x.repl === 'string')
        .map(x => ({ find: x.find.trim(), repl: x.repl.trim() })),
    };
  }

  // Backup reminder: due when something was saved since the last export, and the last export (or,
  // with none yet, the first saved change) is at least `days` old, unless snoozed.
  const DAY_MS = 86400000;
  function backupDue(meta, now, days = 30) {
    meta = meta || {};
    const last = meta.lastExport || 0;
    const base = last || meta.since || 0;
    if (!base || !meta.changed || meta.changed <= last) return false;
    if (now < (meta.snoozeUntil || 0)) return false;
    return now - base >= days * DAY_MS;
  }

  // ==== PURE-END ====

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---- AniList ----
  class LookupError extends Error {
    constructor(kind, detail) { super(kind); this.kind = kind; this.detail = detail || ''; }
  }

  const req = opts => new Promise((res, rej) =>
    GM_xmlhttpRequest({ timeout: 20000, ...opts, onload: res, onerror: rej, ontimeout: rej }));

  // Top results for the lookup window: [{english, romaji, format, year, synonyms}]
  async function anilistList(q, kind) {
    const one = async args => {
      for (let attempt = 0; attempt < 3; attempt++) {
        let r;
        try {
          r = await req({
            method: 'POST',
            url: 'https://graphql.anilist.co',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            data: JSON.stringify({
              query: `query($s:String){Page(perPage:5){media(search:$s,${args},sort:SEARCH_MATCH){format startDate{year} title{romaji english} synonyms}}}`,
              variables: { s: q },
            }),
          });
        } catch (e) { throw new LookupError('network', 'request failed or timed out'); }
        if (r.status === 429) {
          const m = /retry-after:\s*(\d+)/i.exec(r.responseHeaders || '');
          await sleep((Math.min(m ? +m[1] : 20, 60) + 1) * 1000);
          continue;
        }
        let j;
        try { j = JSON.parse(r.responseText); } catch { throw new LookupError('error', `HTTP ${r.status}`); }
        const list = j && j.data && j.data.Page && j.data.Page.media;
        if (!Array.isArray(list)) {
          if (r.status === 404) return [];
          throw new LookupError('error', `HTTP ${r.status}`);
        }
        return list.map(m => ({
          english: (m.title && m.title.english) || '',
          romaji: (m.title && m.title.romaji) || '',
          format: m.format || '',
          year: m.startDate && m.startDate.year || '',
          synonyms: m.synonyms || [],
          names: [...new Set([m.title && m.title.romaji, m.title && m.title.english, ...(m.synonyms || [])].filter(Boolean).map(norm).filter(Boolean))],
        }));
      }
      throw new LookupError('ratelimit', 'still rate limited after 3 attempts');
    };
    if (kind !== 'lit') return one('type:ANIME');
    const manga = await one('type:MANGA,format_in:[MANGA,ONE_SHOT]');
    await sleep(LOOKUP_DELAY_MS);
    const novel = await one('type:MANGA,format:NOVEL');
    return [...manga, ...novel];
  }

  // ---- storage: loaded once, written through ----
  const store = {
    overrides: GM_getValue('overrides', {}),
    names: GM_getValue('names', {}),         // key -> AniList names saved with a manual lookup
    fixes: GM_getValue('fixes', []),         // [{find, repl}] text fixes applied before parsing
    meta: GM_getValue('meta', {}),           // backup bookkeeping: {since, changed, lastExport, snoozeUntil}
  };
  setTextFixes(store.fixes);
  // older versions cached AniList results here; nothing reads them any more
  if (Object.keys(GM_getValue('titles2', {})).length) GM_setValue('titles2', {});
  const dirty = {};
  let saveTimer = null;

  // what the backup file contains: a change to any of these makes a backup worth taking
  const BACKED_UP = new Set(['overrides', 'names', 'fixes']);
  if (!store.meta.since) { // first run of a version with reminders: start counting now
    store.meta.since = Date.now();
    store.meta.changed = Object.keys(store.overrides).length ? store.meta.since : 0;
    GM_setValue('meta', store.meta);
  }
  function save(name) { // immediate: used for everything the user does
    dirty[name] = false;
    GM_setValue(name, store[name]);
    if (BACKED_UP.has(name)) { store.meta.changed = Date.now(); GM_setValue('meta', store.meta); }
  }
  function flush() { Object.keys(dirty).forEach(n => { if (dirty[n]) save(n); }); }
  function saveSoon(name) { // batched: used for lookup results
    dirty[name] = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 1000);
  }
  addEventListener('pagehide', flush);

  // the entry you saved for this text (from the lookup window or the manager), if any
  function entryFor(text, kind) {
    const key = kindKey(kind, text);
    const o = store.overrides[key];
    if (!o) return null;
    return { en: o, names: [...new Set([norm(text), norm(o), ...(store.names[key] || [])])], manual: true };
  }

  // ---- activity log (shown by the manager's Log button) ----
  const logLines = [];
  function logEvent(msg) {
    const t = new Date().toTimeString().slice(0, 8);
    logLines.push(`${t}  ${msg}`);
    if (logLines.length > 600) logLines.shift();
    if (mgrLogTick) mgrLogTick();
  }

  // ---- rendering ----
  let showEnglish = true; // default: English
  document.body.classList.add('ny-on');
  const info = new Map(); // element -> parsed title + original text + key
  let mgrRedraw = null;   // set while the manager is open
  let mgrLogTick = null;  // set while the manager is open; called for each new log line
  let mgrShowLog = null;  // opens the manager's log pane while the manager is open

  function render(el) {
    const d = info.get(el);
    const r = computeTitle(d, t => entryFor(t, d.kind));
    el.classList.toggle('ny-ok', !!r && !r.manual && !r.dup);
    el.classList.toggle('ny-manual', !!r && r.manual);
    el.classList.toggle('ny-dup', !!r && r.dup && !r.manual);
    el.textContent = (r && r.text && showEnglish) ? r.text : d.orig;
    syncButton(el, d);
  }

  // A small lookup button after every title that has no entry yet (a title the script has no way to
  // translate until you look it up).
  function needsButton(d) {
    const cands = [...candidates(d), ...(d.groupCands || [])];
    return !cands.some(c => entryFor(c, d.kind));
  }
  function syncButton(el, d) {
    const want = needsButton(d);
    if (want && !d.btn) {
      d.btn = h('button', { className: 'ny-btn', textContent: '\u{1F50D}', title: 'Look this title up on AniList (Alt+L)' });
      d.btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openLookup(el); });
      if (el.parentNode) el.after(d.btn);
    } else if (!want && d.btn) {
      d.btn.remove();
      d.btn = null;
    }
  }
  const renderKey = key => info.forEach((d, el) => { if (d.key === key) render(el); });
  const renderAll = () => info.forEach((d, el) => render(el));
  // rows are parsed once; after a text fix changes they are read again from their original text
  function reparseAll() {
    info.forEach((d, el) => { if (d.btn) d.btn.remove(); el.textContent = d.orig; });
    info.clear();
    scan();
  }
  function onStoreChanged() { renderAll(); if (mgrRedraw) mgrRedraw(); }

  // One toast at a time; calling again updates it. `sticky` keeps it up (progress), otherwise it
  // fades after `ms`. Clicking it opens the manager's log.
  let toastTimer = null;
  function toast(msg, opts = {}) {
    let t = document.getElementById('ny-toast');
    if (!t) {
      t = h('div', { id: 'ny-toast' });
      t.addEventListener('click', () => { const cb = t._click; t.remove(); if (cb) cb(); else openManager({ log: true }); });
      document.body.append(t);
    }
    t._click = opts.onclick || null;
    t.title = opts.onclick ? 'Click to download a backup' : 'Click to see the log';
    t.textContent = msg;
    clearTimeout(toastTimer);
    if (!opts.sticky) toastTimer = setTimeout(() => t.remove(), opts.ms || 9000);
  }

  // 'lit' for Literature rows (manga, light novels), otherwise 'anime'
  function kindOf(el) {
    const a = (el.closest('tr') && el.closest('tr').querySelector('td:first-child a[href*="c="]')) ||
      document.querySelector('.panel-body a[href*="c="]');
    const m = a && /[?&]c=(\d+)_/.exec(a.getAttribute('href'));
    return m && LITERATURE_CATEGORIES.includes(m[1]) ? 'lit' : 'anime';
  }

  function scan() {
    let found = 0, nested = 0, unparsed = 0, digests = 0;
    document.querySelectorAll(SELECTORS).forEach(el => {
      if (info.has(el)) return;
      // a torrent page has several h3.panel-title headings ("File list", "Comments"); only the first is the title
      if (el.matches('h3.panel-title') && el !== document.querySelector('h3.panel-title')) return;
      found++;
      if (el.children.length) { nested++; return; }
      const p = parse(el.textContent.trim());
      if (!p) { unparsed++; return; }
      const kind = kindOf(el);
      if (kind === 'lit' && isDigest(el.textContent)) { digests++; return; } // weekly digest, not a series
      // romaji hidden in (...) / [...] is an anime-release habit: literature only uses a trailing name
      if (kind === 'lit') p.groupCands = p.tail ? [p.tail.clean] : [];
      info.set(el, { orig: el.textContent, ...p, kind, key: kindKey(kind, p.title) });
    });
    if (found) logEvent(`Scan: ${found} titles found on the page, ${found - nested - unparsed - digests} readable` +
      (nested ? `, ${nested} skipped (title contains other elements)` : '') + (unparsed ? `, ${unparsed} not recognised as release names` : '') + (digests ? `, ${digests} weekly digests left alone` : ''));
  }

  // false for rows hidden (display:none on the row or a parent) or removed from the page
  const isShown = el => el.isConnected && el.getClientRects().length > 0;

  // ---- edits shared by hotkeys and the manager ----
  function setOverride(key, val) {
    if (val) store.overrides[key] = val; else delete store.overrides[key];
    save('overrides');
    renderAll();
  }

  function deleteEntry(key) {
    ['overrides', 'names'].forEach(name => {
      delete store[name][key];
      save(name);
    });
    renderAll();
  }

  // move everything stored under oldKey to newKey (overwrites newKey)
  function moveEntry(oldKey, newKey) {
    ['overrides', 'names'].forEach(name => {
      const s = store[name];
      if (oldKey in s) { s[newKey] = s[oldKey]; delete s[oldKey]; save(name); }
    });
    renderAll();
  }

  // ---- backup file ----
  function exportFile() {
    const data = {
      app: 'nyaa-english-titles', version: 2, exported: new Date().toISOString(),
      overrides: store.overrides, names: store.names, fixes: store.fixes,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: `nyaa-english-titles-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    store.meta.lastExport = Date.now();
    store.meta.snoozeUntil = 0;
    GM_setValue('meta', store.meta);
  }

  function importFile() {
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      let imp;
      let raw;
      try { raw = JSON.parse(await file.text()); imp = parseImport(raw); }
      catch (e) { alert('Could not read that file as a backup: ' + e.message); return; }

      const inFile = Object.keys(imp.overrides).length;
      const overlap = Object.keys(imp.overrides).filter(k => k in store.overrides).length;
      const fixOverlap = imp.fixes.filter(x => store.fixes.some(y => y.find.toLowerCase() === x.find.toLowerCase())).length;
      const warn = `Import ${inFile} translation${inFile === 1 ? '' : 's'} and ${imp.fixes.length} text fix${imp.fixes.length === 1 ? '' : 'es'}?\n\n` +
        `${overlap} translation${overlap === 1 ? '' : 's'} and ${fixOverlap} text fix${fixOverlap === 1 ? '' : 'es'} already exist here and will be OVERWRITTEN with the file's version. ` +
        'Everything else you have is kept.';
      if (!confirm(warn)) return;

      for (const [k, v] of Object.entries(imp.overrides)) {
        store.overrides[k] = v;
        const nm = raw && raw.names && Object.entries(raw.names).find(([rk]) => normKey(rk) === k);
        const list = nm && Array.isArray(nm[1]) ? nm[1].filter(x => typeof x === 'string').map(norm).filter(Boolean) : [];
        if (list.length) store.names[k] = list; else delete store.names[k];
      }
      for (const x of imp.fixes) {
        const at = store.fixes.findIndex(y => y.find.toLowerCase() === x.find.toLowerCase());
        if (at >= 0) store.fixes[at] = x; else store.fixes.push(x);
      }
      setTextFixes(store.fixes);
      ['overrides', 'names', 'fixes'].forEach(save);
      reparseAll();
      onStoreChanged();
      alert(`Imported ${inFile} translation${inFile === 1 ? '' : 's'} (${overlap} overwritten) and ${imp.fixes.length} text fix${imp.fixes.length === 1 ? '' : 'es'} (${fixOverlap} overwritten).`);
    };
    input.click();
  }

  // ---- lookup window (button / Alt+L) ----
  function openLookup(el) {
    const d = info.get(el);
    if (!d || document.getElementById('ny-lk')) return;
    const key = kindKey(d.kind, d.main);
    const label = d.kind === 'lit' ? 'manga / light novel' : 'anime';
    const query = h('input', { type: 'text', value: d.main });
    const goBtn = h('button', { textContent: 'Search' });
    const status = h('div', { className: 'ny-status' });
    const res = h('div', { className: 'ny-res' });
    const en = h('input', { type: 'text', placeholder: 'English title to show' });
    const saveBtn = h('button', { textContent: 'Save' });
    const cancelBtn = h('button', { textContent: 'Cancel (Esc)' });
    const current = entryFor(d.main, d.kind);
    if (current) en.value = current.en;
    let results = [];
    let picked = null; // the result whose names are saved with the entry

    function close() { removeEventListener('keydown', onKey, true); wrap.remove(); }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
    addEventListener('keydown', onKey, true);

    function showResults() {
      res.textContent = '';
      picked = null;
      results.forEach((r, i) => {
        const radio = h('input', { type: 'radio', name: 'ny-pick' });
        radio.addEventListener('change', () => { picked = r; en.value = r.english || r.romaji; });
        const title = h('span', { textContent: r.english || r.romaji });
        const meta = [r.romaji && r.romaji !== r.english ? r.romaji : '', r.format, r.year].filter(Boolean).join(' · ');
        const lab = h('label', {}, radio, ' ', title, h('small', { textContent: meta + (r.synonyms.length ? ` — also: ${r.synonyms.slice(0, 3).join(', ')}` : '') }));
        res.append(lab);
        if (i === 0) { radio.checked = true; picked = r; if (!en.value) en.value = r.english || r.romaji; }
      });
    }
    async function run() {
      const q = query.value.trim();
      if (!q) return;
      goBtn.disabled = true;
      status.textContent = `Searching AniList (${label})…`;
      res.textContent = '';
      try {
        results = await anilistList(q, d.kind);
        logEvent(`${label} "${q}" -> lookup window: ${results.length} results`);
        status.textContent = results.length ? `${results.length} results. Pick one, or type your own English title below.`
          : 'AniList found nothing. Change the search text, or type your own English title below.';
        showResults();
      } catch (e) {
        status.textContent = e && e.kind === 'ratelimit' ? 'AniList rate limit reached. Try again in a minute.' : `Search failed: ${(e && e.detail) || e}`;
        logEvent(`${label} "${q}" -> lookup window FAILED: ${(e && e.detail) || e}`);
      } finally { goBtn.disabled = false; }
    }
    goBtn.onclick = run;
    query.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    en.addEventListener('keydown', e => { if (e.key === 'Enter') saveBtn.click(); });
    saveBtn.onclick = () => {
      const v = en.value.trim();
      if (!v) { status.textContent = 'Type or pick an English title first.'; return; }
      if (picked && picked.names.length) store.names[key] = picked.names; else delete store.names[key];
      save('names');
      setOverride(key, v);   // shown with the blue pencil: the entry is yours
      logEvent(`${label} "${d.main}" -> saved from the lookup window: ${v} (${picked ? picked.names.length : 0} names kept)`);
      toast(`Saved: ${v}`, { ms: 3000 });
      close();
    };
    cancelBtn.onclick = close;

    const wrap = h('div', { id: 'ny-lk' },
      h('div', { className: 'ny-box' },
        h('h3', { textContent: `Look up on AniList (${label})` }),
        h('div', { className: 'ny-orig', textContent: d.orig }),
        h('div', { className: 'ny-row' }, query, goBtn),
        status, res,
        h('div', { className: 'ny-row' }, h('span', { textContent: 'English title:' }), en),
        h('div', { className: 'ny-status', textContent: `Saved under "${key}". Every season, episode and volume of this title will use it.` }),
        h('div', { className: 'ny-row' }, saveBtn, cancelBtn)));
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
    document.body.append(wrap);
    run();
  }

  // ---- translation manager ----
  function h(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    kids.forEach(k => e.append(k));
    return e;
  }

  // the table lists your saved translations
  function mgrRows() {
    return Object.keys(store.overrides).sort().map(k => ({ key: k, manual: store.overrides[k] }));
  }

  function openManager(opts) {
    if (document.getElementById('ny-mgr')) {
      if (opts && opts.log && mgrShowLog) mgrShowLog();
      return;
    }
    const search = h('input', { type: 'search', className: 'ny-grow', placeholder: 'Filter by source or English…' });
    const count = h('span', { className: 'ny-count' });
    const logArea = h('textarea', { className: 'ny-log', readOnly: true, spellcheck: false });
    const fillLog = () => {
      const v = typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '?';
      const stick = logArea.scrollTop + logArea.clientHeight >= logArea.scrollHeight - 20;
      logArea.value = `Nyaa English Titles ${v} \u00B7 ${location.href}\n` + (logLines.join('\n') || '(nothing logged yet)');
      if (stick) logArea.scrollTop = logArea.scrollHeight;
    };
    const tbody = h('tbody');

    function close() {
      mgrRedraw = null;
      mgrShowLog = null;
      mgrLogTick = null;
      removeEventListener('keydown', onKey, true);
      wrap.remove();
    }
    function onKey(e) {
      if (e.key !== 'Escape') return;
      const editing = tbody.querySelector('tr.ny-editing');
      if (editing) { draw(); e.stopPropagation(); return; } // Esc cancels an open row edit first
      close();
    }

    // ---- add row ----
    const addSrc = h('input', { className: 'ny-grow', placeholder: 'Add: source title (romaji; start with lit: for manga)' });
    const addEn = h('input', { className: 'ny-grow', placeholder: 'English title' });
    const addBtn = h('button', { textContent: 'Add / update' });
    const srcKey = () => keyOf(addSrc.value);
    addBtn.onclick = () => {
      const k = srcKey(), v = addEn.value.trim();
      if (!k || !v) return;
      setOverride(k, v);
      addSrc.value = addEn.value = '';
      search.value = k;
      draw();
    };

    // ---- one table row (view mode / edit mode) ----
    function makeRow(r) {
      const tr = h('tr');

      function view() {
        tr.className = '';
        const st = h('td', { className: 'ny-st', textContent: '\u270E', title: 'Your translation' });
        st.style.color = '#3b82f6';

        const input = h('input', { type: 'text', value: r.manual, placeholder: '(no translation)' });
        const save1 = v => { r.manual = v.trim(); setOverride(r.key, r.manual); if (!r.manual) deleteEntry(r.key); draw(); };
        input.addEventListener('change', () => save1(input.value));
        input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });

        const edit = h('button', { textContent: '\u270F', title: 'Edit this row' });
        edit.onclick = () => editMode();

        const del = h('button', { textContent: '\u{1F5D1}', title: 'Delete this entry' });
        del.onclick = () => {
          if (!confirm(`Delete "${r.key}"?\n\nThis removes your translation and the AniList names saved with it.`)) return;
          deleteEntry(r.key);
          draw();
        };

        tr.replaceChildren(
          st,
          h('td', { className: 'ny-key', textContent: r.key }),
          h('td', {}, input),
          h('td', { className: 'ny-act' }, edit, ' ', del));
      }

      function editMode() {
        tr.className = 'ny-editing';
        const srcIn = h('input', { type: 'text', value: r.key });
        const enIn = h('input', { type: 'text', value: r.manual, placeholder: 'English title' });

        const doSave = () => {
          const nk = keyOf(srcIn.value);
          const en = enIn.value.trim();
          if (!nk) { alert('Source title cannot be empty.'); return; }
          if (!en) { alert('English title cannot be empty. Use the delete button to remove the entry.'); return; }
          if (nk !== r.key) {
            if (nk in store.overrides && !confirm(`"${nk}" already exists.\n\nOverwrite it with this entry?`)) return;
            moveEntry(r.key, nk);
          }
          setOverride(nk, en);
          search.value = nk;
          draw();
        };

        [srcIn, enIn].forEach(i => i.addEventListener('keydown', e => {
          if (e.key === 'Enter') doSave();
        }));

        const saveBtn = h('button', { textContent: 'Save', onclick: doSave });
        const cancelBtn = h('button', { textContent: 'Cancel', onclick: () => draw() });

        tr.replaceChildren(
          h('td', { className: 'ny-st', textContent: '\u270F', title: 'Editing' }),
          h('td', {}, srcIn),
          h('td', {}, enIn),
          h('td', { className: 'ny-act' }, saveBtn, ' ', cancelBtn));
        srcIn.focus();
        srcIn.select();
      }

      view();
      return tr;
    }

    // every row the search lets through (not just the ones drawn)
    function shownRows() {
      const q = norm(search.value);
      return mgrRows().filter(r => !q || r.key.includes(q) || norm(r.manual).includes(q));
    }

    function draw() {
      const all = shownRows();
      count.textContent = all.length > MGR_ROW_LIMIT
        ? `showing ${MGR_ROW_LIMIT} of ${all.length} (narrow the search)`
        : `${all.length} entr${all.length === 1 ? 'y' : 'ies'}`;
      tbody.replaceChildren();
      all.slice(0, MGR_ROW_LIMIT).forEach(r => tbody.append(makeRow(r)));
    }

    // ---- text fixes pane (replaces the table while open) ----
    const fixPane = h('div', { className: 'ny-fixpane' });
    const rowsChanged = find => {
      const f = find.trim().toLowerCase();
      if (!f) return 0;
      let n = 0;
      info.forEach(d => { if (d.orig.toLowerCase().includes(f)) n++; });
      return n;
    };
    const applyFixChange = () => { setTextFixes(store.fixes); save('fixes'); reparseAll(); renderAll(); drawFixes(); draw(); };
    const dupAt = (find, except) => store.fixes.findIndex((y, j) => j !== except && y.find.toLowerCase() === find.toLowerCase());
    function fixRow(x, i) { // x: existing rule, or null for the empty "add" row
      const find = h('input', { type: 'text', value: x ? x.find : '', placeholder: 'Find (as it appears in the release name)' });
      const repl = h('input', { type: 'text', value: x ? x.repl : '', placeholder: 'Replace with' });
      const note = h('span', { className: 'ny-muted' });
      note.textContent = x ? `changes ${rowsChanged(x.find)} row${rowsChanged(x.find) === 1 ? '' : 's'} on this page` : '';
      const save1 = h('button', { textContent: x ? 'Save' : 'Add' });
      save1.onclick = () => {
        const fv = find.value.trim(), rv = repl.value.trim();
        if (!fv) { note.textContent = 'Find cannot be empty.'; return; }
        if (dupAt(fv, x ? i : -1) >= 0) { note.textContent = 'There is already a fix with that Find text.'; return; }
        if (x) store.fixes[i] = { find: fv, repl: rv }; else store.fixes.push({ find: fv, repl: rv });
        applyFixChange();
      };
      const kids = [find, repl, save1];
      if (x) {
        const del = h('button', { textContent: '\u{1F5D1}', title: 'Delete this fix' });
        del.onclick = () => { store.fixes.splice(i, 1); applyFixChange(); };
        kids.push(del);
      }
      kids.push(note);
      return h('div', { className: 'ny-fixrow' }, ...kids);
    }
    function drawFixes() {
      fixPane.textContent = '';
      fixPane.append(h('div', { className: 'ny-hint', textContent:
        'Text fixes: a plain, case-insensitive swap on the release name before it is read, for names the script cannot parse ' +
        '(for example "Battle Spirits [Re] ZEKKAI NO KU" -> "Battle Spirits Re Zekkai no Kuu"). Applies to anime and literature rows. ' +
        'Press Save after changing a rule.' }));
      fixPane.append(fixRow(null, -1));
      store.fixes.forEach((x, i) => fixPane.append(fixRow(x, i)));
      if (!store.fixes.length) fixPane.append(h('div', { className: 'ny-hint', textContent: 'No fixes yet.' }));
    }
    const tabBtn = (label, title, view) => h('button', { className: 'ny-tab', textContent: label, title, onclick: () => showView(view) });
    const tabs = {
      titles: tabBtn('Titles', 'Your saved translations', 'titles'),
      fixes: tabBtn('Text fixes', 'Edit the find -> replace rules applied to release names before they are read', 'fixes'),
      log: tabBtn('Log', 'Show what the script has been doing', 'log'),
    };
    const tableBars = [];   // search bar, add bar and hint: only shown in the Titles view
    const showView = view => {
      tableBars.forEach(e => { e.style.display = view === 'titles' ? '' : 'none'; });
      scrollBox.style.display = view === 'titles' ? '' : 'none';
      fixPane.style.display = view === 'fixes' ? 'block' : 'none';
      logArea.style.display = view === 'log' ? 'block' : 'none';
      Object.keys(tabs).forEach(k => tabs[k].classList.toggle('ny-on', k === view));
      if (view === 'fixes') drawFixes();
      if (view === 'log') { fillLog(); logArea.scrollTop = logArea.scrollHeight; }
      if (view === 'titles') search.focus();
    };
    drawFixes();

    search.addEventListener('input', draw);

    const scrollBox = h('div', { className: 'ny-scroll' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', {}), h('th', { textContent: 'Source' }),
              h('th', { textContent: 'Your English title' }),
              h('th', {}))),
            tbody));
    const wrap = h('div', { id: 'ny-mgr' },
      h('div', { className: 'ny-box' },
        h('div', { className: 'ny-head' },
          h('span', { textContent: 'Translation manager' }),
          h('span', {},
            h('button', { textContent: 'Export', title: 'Download a backup file (translations, text fixes)', onclick: exportFile }),
            ' ',
            h('button', { textContent: 'Import', title: 'Merge a backup file into your entries (entries that are in both are overwritten)', onclick: importFile }),
            ' ',
            tabs.titles, ' ', tabs.fixes, ' ', tabs.log,
            ' ',
            h('button', { textContent: 'Close (Esc)', onclick: close }))),
        tableBars[0] = h('div', { className: 'ny-bar' }, search, count),
        tableBars[1] = h('div', { className: 'ny-bar' }, addSrc, addEn, addBtn),
        tableBars[2] = h('div', {
          className: 'ny-hint',
          textContent: 'Sources are normalized: lowercase, accents and punctuation removed, season/volume removed. ' +
            'Manga and light novel entries start with lit:. ' +
            'Edit the English title and press Enter to save. \u270F edits the whole row. \u{1F5D1} deletes the entry. ' +
            'Entries are created from the \u{1F50D} button next to a title (or Alt+L while hovering it).',
        }),
        logArea,
        fixPane,
        scrollBox));
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });

    // another tab changed the data: refresh, unless a row is being edited
    mgrRedraw = () => {
      if (tbody.querySelector('tr.ny-editing') || tbody.contains(document.activeElement)) return;
      draw();
    };

    document.body.append(wrap);
    addEventListener('keydown', onKey, true);
    draw();
    search.focus();
    mgrShowLog = () => showView('log');
    mgrLogTick = () => { if (logArea.style.display === 'block') fillLog(); };
    showView(opts && opts.log ? 'log' : 'titles');
  }

  // ---- hotkeys ----
  let hovered = null;
  addEventListener('mouseover', e => { hovered = e.target; });
  const hoveredEl = () => [...info.keys()].find(x => hovered && (x === hovered || x.contains(hovered)));

  addEventListener('keydown', e => {
    if (!e.altKey) return;
    const k = e.key.toLowerCase();

    if (k === 'r') { // toggle English <-> romaji
      showEnglish = !showEnglish;
      document.body.classList.toggle('ny-on', showEnglish);
      renderAll();
      toast(showEnglish ? 'Translation On' : 'Translation Off', { ms: 2000 });
    }

    if (k === 'l') { // look the hovered title up
      const el = hoveredEl();
      if (!el) { alert('Hover over a torrent title first, then press Alt+L.'); return; }
      e.preventDefault();
      openLookup(el);
    }

    if (k === 'm') openManager(); // translation manager

    if (k === 'e') { // edit translation of hovered title
      const el = hoveredEl();
      if (!el) { alert('Hover over a torrent title first, then press Alt+E.'); return; }
      const d = info.get(el);
      const val = prompt(
        `English title for:\n${d.title}\n\n(blank = remove your override)`,
        entryFor(d.title, d.kind)?.en || '');
      if (val === null) return;
      setOverride(d.key, val.trim());
    }

  });

  // ---- keep several open tabs in sync ----
  if (typeof GM_addValueChangeListener === 'function') {
    Object.keys(store).forEach(name => GM_addValueChangeListener(name, (n, oldV, newV, remote) => {
      if (!remote) return;
      const incoming = newV && typeof newV === 'object' ? newV : {};
      // unsaved local lookups win over the other tab's copy
      store[name] = dirty[name] ? { ...incoming, ...store[name] } : incoming;
      onStoreChanged();
    }));
  }

  // ---- menu commands (userscript manager toolbar icon) ----
  GM_registerMenuCommand('Open translation manager (Alt+M)', () => openManager());
  GM_registerMenuCommand('Export backup file (JSON)', exportFile);
  scan();
  renderAll();

  // say how many shown titles have no translation yet
  function afterSettle() {
    const waiting = [...info.entries()].filter(([el, d]) => isShown(el) && needsButton(d)).length;
    logEvent(`${waiting} shown titles have no translation yet`);
    toast(waiting
      ? `Nyaa English Titles: ${waiting} title${waiting === 1 ? '' : 's'} not translated yet. Click the \u{1F50D} button next to a title, or hover it and press Alt+L.`
      : 'Nyaa English Titles: all titles translated', { ms: 7000 });
  }

  // a toast (once a week at most) when it has been 30 days since the last backup and something changed since
  function maybeRemindBackup() {
    const now = Date.now();
    if (!backupDue(store.meta, now)) return;
    store.meta.snoozeUntil = now + 7 * DAY_MS;
    GM_setValue('meta', store.meta);
    const last = store.meta.lastExport || 0;
    const days = Math.floor((now - (last || store.meta.since)) / DAY_MS);
    logEvent(`Backup reminder shown (${days} days since ${last ? 'the last backup' : 'the first saved change'})`);
    toast(last
      ? `Nyaa English Titles: your last backup was ${days} days ago. Click here to download a new one.`
      : `Nyaa English Titles: you have saved changes for ${days} days and no backup yet. Click here to download one.`,
    { ms: 15000, onclick: exportFile });
  }

  // start lookups once the page has settled (see the constants at the top)
  function startWhenSettled() {
    const t0 = Date.now();
    let begun = false, last = -1, stableSince = t0;
    const tick = () => {
      const now = Date.now();
      const shown = [...info.keys()].filter(isShown).length;
      if (shown !== last) { last = shown; stableSince = now; }
      const waited = now - t0;
      const gaveUp = waited >= LOOKUP_MAX_WAIT_MS;
      if (gaveUp || (waited >= LOOKUP_START_DELAY_MS && now - stableSince >= LOOKUP_SETTLE_MS)) {
        logEvent(`Waited ${(waited / 1000).toFixed(1)}s for other scripts; ${shown} titles showing` +
          (gaveUp ? ' (gave up waiting for the page to settle)' : ''));
        afterSettle();
        setTimeout(maybeRemindBackup, 8000); // after the status toast has been read
        return;
      }
      setTimeout(tick, 500);
    };
    const begin = () => { if (!begun) { begun = true; tick(); } };
    if (LOOKUP_MAX_WAIT_MS <= 0) { afterSettle(); setTimeout(maybeRemindBackup, 8000); return; }
    if (info.size) toast('Nyaa English Titles: waiting for the page to settle…', { sticky: true });
    if (document.readyState === 'complete') begin();
    else { addEventListener('load', begin, { once: true }); setTimeout(begin, LOOKUP_MAX_WAIT_MS); }
  }
  startWhenSettled();
})();
