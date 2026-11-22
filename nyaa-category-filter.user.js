// ==UserScript==
// @name         Nyaa Category Filter
// @namespace    nyaa-category-filter
// @version      1.16
// @description  Hide nyaa.si categories and keywords you don't want, show only torrents new since your last visit, full names, 12-hour times (checkbox panel, choices are remembered, export/import)
// @match        https://nyaa.si/*
// @match        https://sukebei.nyaa.si/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
    'use strict';

    const HOST = location.hostname;
    const IS_SUKEBEI = HOST.startsWith('sukebei.');

    // Hide via our own class so we never touch inline styles other scripts/extensions use
    const style = document.createElement('style');
    style.textContent = `
        tr.ncf-hidden { display: none !important; }
        .ncf-panel { background:#22262a; color:#e4e6e8; border:1px solid #4a5158; color-scheme:dark; }
        .ncf-panel button, .ncf-panel textarea { background:#14171a; color:#e4e6e8; border:1px solid #4a5158; border-radius:4px; }
        .ncf-panel button { background:#323840; cursor:pointer; padding:2px 8px; }
        .ncf-panel button:hover { background:#3d444d; }
        .ncf-panel button:disabled { opacity:.5; cursor:default; }
        .ncf-note { font-size:11px; opacity:.75; margin-top:4px; max-width:260px; white-space:normal; }
        .ncf-error { font-size:11px; color:#ff8a80; margin-top:4px; max-width:260px; white-space:normal; word-break:break-word; }
        .ncf-panel select { background:#14171a; color:#e4e6e8; border:1px solid #4a5158; border-radius:4px; max-width:100%; }

        /* "Mark new": a green bar on the left edge of the row, no background colour */
        body.ncf-new-highlight tr.ncf-new > td:first-child { box-shadow: inset 4px 0 0 #43a047; }

        /* Name column. nyaa cuts names off at 603px with an ellipsis ("...") on wide screens;
           !important is needed to beat its own media-query rules. */
        body.ncf-names-wrap td.ncf-name {
            white-space: normal !important; overflow: visible !important; text-overflow: clip !important;
            max-width: none !important; overflow-wrap: anywhere; word-break: normal !important;
        }
        /* Wrapped names: fixed row height (about nyaa.net's, room for two lines), text centred vertically. Pure CSS, nothing is
           measured. A name needing more than two lines makes just that row taller. */
        body.ncf-names-wrap table.torrent-list tbody tr > td { vertical-align: middle !important; height: 50px; }
        body.ncf-names-wide td.ncf-name {
            white-space: nowrap !important; overflow: visible !important; text-overflow: clip !important;
            max-width: none !important;
        }
        body.ncf-fullwidth .container { width: auto !important; max-width: none !important; }
        /* One-line names: the table can no longer shrink below its content, so let the page
           container holding it grow to fit. Without this the table spills out of the page frame
           and pushes seeders/leechers/downloads away. It never gets narrower than nyaa's normal
           page width (Bootstrap's container sizes, repeated here), and only grows when a name needs
           the room. Ticking "full page width" makes the minimum the whole window instead. */
        body.ncf-names-wide .container.ncf-table-container { width: max-content !important; max-width: none !important; }
        @media (max-width: 991px)  { body.ncf-names-wide .container.ncf-table-container { min-width: 100% !important; } }
        @media (min-width: 992px)  { body.ncf-names-wide .container.ncf-table-container { min-width: 970px !important; } }
        @media (min-width: 1200px) { body.ncf-names-wide .container.ncf-table-container { min-width: 1170px !important; } }
        body.ncf-fullwidth.ncf-names-wide .container.ncf-table-container { min-width: 100% !important; }

        /* ---- nyaa.net look (theme option): dark palette, compact rounded table, tinted status rows ---- */
        body.ncf-theme-net {
            --n-bg:#0d1117; --n-surface:#151b23; --n-surface2:#1c2530; --n-border:#2a3441; --n-soft:#222b36;
            --n-text:#dce3ea; --n-muted:#8b98a7; --n-link:#6cb2ff; --n-accent:#3d8bfd; --n-accent-soft:rgba(61,139,253,.15);
            --n-green:#3fb950; --n-red:#f85149; --n-yellow:#d29922; --n-orange:#e8843c;
        }
        body.ncf-theme-net.ncf-theme-sukebei {
            --n-bg:#140e13; --n-surface:#1d1520; --n-surface2:#261c2b; --n-border:#3b2c40; --n-soft:#302435;
            --n-accent:#e05299; --n-accent-soft:rgba(224,82,153,.15); --n-link:#f08bc0;
        }
        html.ncf-theme-root, body.ncf-theme-net { background:var(--n-bg) !important; color:var(--n-text) !important; }
        body.ncf-theme-net { font-size:14px; }
        body.ncf-theme-net a { color:var(--n-link); }
        body.ncf-theme-net a:hover, body.ncf-theme-net a:focus { color:var(--n-link); text-decoration:underline; }
        body.ncf-theme-net .text-muted, body.ncf-theme-net small, body.ncf-theme-net .help-block { color:var(--n-muted) !important; }
        body.ncf-theme-net hr { border-color:var(--n-border); }

        /* navbar */
        body.ncf-theme-net .navbar, body.ncf-theme-net .navbar-default, body.ncf-theme-net .navbar-inverse {
            background:var(--n-surface) !important; border-color:var(--n-border) !important; box-shadow:none;
        }
        body.ncf-theme-net .navbar a, body.ncf-theme-net .navbar-default .navbar-nav > li > a { color:var(--n-muted) !important; }
        body.ncf-theme-net .navbar-brand { color:var(--n-accent) !important; font-weight:700; }
        body.ncf-theme-net .navbar-default .navbar-nav > li > a:hover,
        body.ncf-theme-net .navbar-default .navbar-nav > .active > a,
        body.ncf-theme-net .navbar-default .navbar-nav > .open > a { color:var(--n-text) !important; background:var(--n-surface2) !important; }
        body.ncf-theme-net .dropdown-menu { background:var(--n-surface); border:1px solid var(--n-border); }
        body.ncf-theme-net .dropdown-menu > li > a { color:var(--n-muted) !important; }
        body.ncf-theme-net .dropdown-menu > li > a:hover { color:var(--n-text) !important; background:var(--n-surface2) !important; }
        body.ncf-theme-net .navbar-toggle { border-color:var(--n-border); }
        body.ncf-theme-net .navbar-toggle .icon-bar { background:var(--n-muted); }

        /* inputs and buttons */
        body.ncf-theme-net .form-control, body.ncf-theme-net .input-group-addon, body.ncf-theme-net select, body.ncf-theme-net textarea {
            background:var(--n-surface2) !important; color:var(--n-text) !important; border:1px solid var(--n-border) !important; border-radius:6px; box-shadow:none;
        }
        body.ncf-theme-net .form-control:focus { border-color:var(--n-accent) !important; box-shadow:none; }
        body.ncf-theme-net .btn-default, body.ncf-theme-net .btn-primary, body.ncf-theme-net .btn-success, body.ncf-theme-net .btn-danger, body.ncf-theme-net .btn-info, body.ncf-theme-net .btn-warning {
            background:var(--n-surface2) !important; color:var(--n-text) !important; border:1px solid var(--n-border) !important; border-radius:6px; text-shadow:none; box-shadow:none;
        }
        body.ncf-theme-net .btn:hover { border-color:var(--n-accent) !important; }

        /* listing table: rounded frame, compact rows, muted header */
        body.ncf-theme-net .table-responsive { background:var(--n-surface); border:1px solid var(--n-border) !important; border-radius:8px; }
        body.ncf-theme-net table.torrent-list {
            font-size:13px; margin-bottom:0; background:transparent !important; border:0 !important; border-collapse:collapse;
        }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > thead > tr > th {
            background:var(--n-surface2) !important; color:var(--n-muted) !important; font-weight:600; padding:9px 10px;
            border:0 !important; border-bottom:1px solid var(--n-border) !important; white-space:nowrap;
        }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > thead > tr > th a, body.ncf-theme-net.ncf-theme-net table.torrent-list > thead > tr > th i { color:var(--n-muted) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr > td {
            padding:7px 10px; vertical-align:middle; border:0 !important; border-bottom:1px solid var(--n-soft) !important;
            background:transparent !important; color:var(--n-text);
        }
        /* The site's own striping and hover colours sit on the <tr>; clear them so only our row colours show */
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr,
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr:nth-of-type(odd),
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr:nth-of-type(even),
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr:hover { background:transparent !important; background-color:transparent !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr:last-child > td { border-bottom:0 !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr:hover > td { background:rgba(255,255,255,.025) !important; }
        /* status rows: trusted = green tint, remake = red tint, batch/other = orange tint */
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.success > td { background:rgba(63,185,80,.06) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.success:hover > td { background:rgba(63,185,80,.10) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.danger > td { background:rgba(248,81,73,.06) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.danger:hover > td { background:rgba(248,81,73,.10) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.warning > td { background:rgba(232,132,60,.06) !important; }
        body.ncf-theme-net.ncf-theme-net table.torrent-list > tbody > tr.warning:hover > td { background:rgba(232,132,60,.10) !important; }
        /* names, dates, seeders/leechers like nyaa.net */
        body.ncf-theme-net table.torrent-list td a[href^="/view/"]:not(.comments) { color:var(--n-text); font-weight:500; }
        body.ncf-theme-net table.torrent-list td a[href^="/view/"]:not(.comments):hover { color:var(--n-link); }
        body.ncf-theme-net table.torrent-list td[data-timestamp] { color:var(--n-muted); white-space:nowrap; }
        body.ncf-theme-net table.torrent-list td[style*="green"] { color:var(--n-green) !important; font-weight:600; }
        body.ncf-theme-net table.torrent-list td[style*="red"] { color:var(--n-red) !important; font-weight:600; }
        body.ncf-theme-net table.torrent-list td a.comments {
            display:inline-flex; align-items:center; gap:3px; margin-left:8px; padding:1px 7px; border-radius:99px;
            background:var(--n-surface2); border:1px solid var(--n-border); color:var(--n-muted) !important; font-size:11px; font-weight:400;
        }
        body.ncf-theme-net table.torrent-list td a.comments:hover { color:var(--n-text) !important; border-color:var(--n-accent); text-decoration:none; }
        body.ncf-theme-net table.torrent-list td.text-center a:not([href^="/view/"]) { color:var(--n-muted); }
        body.ncf-theme-net table.torrent-list td.text-center a:not([href^="/view/"]):hover { color:var(--n-accent); }
        body.ncf-theme-net table.torrent-list td img { border-radius:3px; }

        /* pagination */
        body.ncf-theme-net .pagination > li > a, body.ncf-theme-net .pagination > li > span {
            background:var(--n-surface) !important; border:1px solid var(--n-border) !important; color:var(--n-muted) !important; border-radius:6px; margin:0 2px;
        }
        body.ncf-theme-net .pagination > li > a:hover { color:var(--n-text) !important; border-color:var(--n-accent) !important; }
        body.ncf-theme-net .pagination > .active > a, body.ncf-theme-net .pagination > .active > span {
            background:var(--n-accent-soft) !important; border-color:var(--n-accent) !important; color:var(--n-text) !important; font-weight:600;
        }
        body.ncf-theme-net .pagination > .disabled > a { opacity:.5; }

        /* torrent page and comment panels */
        body.ncf-theme-net .panel, body.ncf-theme-net .well {
            background:var(--n-surface) !important; border:1px solid var(--n-border) !important; border-radius:8px; box-shadow:none; color:var(--n-text);
        }
        body.ncf-theme-net .panel-heading, body.ncf-theme-net .panel-default > .panel-heading {
            background:var(--n-surface2) !important; color:var(--n-text) !important; border-bottom:1px solid var(--n-border) !important; font-weight:600;
        }
        body.ncf-theme-net .panel-footer { background:transparent !important; border-top:1px solid var(--n-border) !important; }
        body.ncf-theme-net .panel-success { border-color:rgba(63,185,80,.45) !important; }
        body.ncf-theme-net .panel-success > .panel-heading { background:rgba(63,185,80,.09) !important; }
        body.ncf-theme-net .panel-danger { border-color:rgba(248,81,73,.45) !important; }
        body.ncf-theme-net .panel-danger > .panel-heading { background:rgba(248,81,73,.09) !important; }
        body.ncf-theme-net .panel-body, body.ncf-theme-net .panel-body .row > div { color:var(--n-text); }
        body.ncf-theme-net .panel-body .col-md-1, body.ncf-theme-net .panel-body .col-md-5 { color:var(--n-text); }
        body.ncf-theme-net .torrent-file-list, body.ncf-theme-net pre, body.ncf-theme-net code, body.ncf-theme-net blockquote {
            background:var(--n-bg) !important; color:var(--n-text) !important; border-color:var(--n-border) !important;
        }
        body.ncf-theme-net .comment-panel .panel-body, body.ncf-theme-net .comment-content { background:transparent !important; }
        body.ncf-theme-net .table > thead > tr > th, body.ncf-theme-net .table > tbody > tr > td { border-color:var(--n-soft) !important; }
        body.ncf-theme-net footer, body.ncf-theme-net .footer { color:var(--n-muted); border-top:1px solid var(--n-soft); }

        /* our own panel follows the palette */
        body.ncf-theme-net .ncf-panel { background:var(--n-surface); border-color:var(--n-border); border-radius:10px !important; }
        body.ncf-theme-net .ncf-panel button { background:var(--n-surface2); border-color:var(--n-border); }
        body.ncf-theme-net .ncf-panel button:hover { border-color:var(--n-accent); }
    `;
    document.head.appendChild(style);

    // Known categories per site. Anything else found on a page is added automatically
    // (label read from the row's category icon) and is shown by default.
    const STATIC_CATEGORIES = IS_SUKEBEI
        ? {
            '1_1': 'Art - Anime',
            '1_2': 'Art - Doujinshi',
            '1_3': 'Art - Games',
            '1_4': 'Art - Manga',
            '1_5': 'Art - Pictures',
            '2_1': 'Real Life - Photobooks and Pictures',
            '2_2': 'Real Life - Videos',
        }
        : {
            '1_1': 'Anime - AMV',
            '1_2': 'Anime - English-translated',
            '1_3': 'Anime - Non-English-translated',
            '1_4': 'Anime - Raw',
            '2_1': 'Audio - Lossless',
            '2_2': 'Audio - Lossy',
            '3_1': 'Literature - English-translated',
            '3_2': 'Literature - Non-English-translated',
            '3_3': 'Literature - Raw',
            '4_1': 'Live Action - English-translated',
            '4_2': 'Live Action - Idol/Promo Video',
            '4_3': 'Live Action - Non-English-translated',
            '4_4': 'Live Action - Raw',
            '5_1': 'Pictures - Graphics',
            '5_2': 'Pictures - Photos',
            '6_1': 'Software - Applications',
            '6_2': 'Software - Games',
        };

    const KNOWN_HOSTS = ['nyaa.si', 'sukebei.nyaa.si'];
    const KEY_DISABLED = 'disabledCats:' + HOST; // ids are per-site, so the setting is too
    const KEY_KEYWORDS = 'hiddenKeywords';
    const KEY_WHOLE = 'keywordWholeWords';
    const KEY_NAMES = 'nameMode';
    const KEY_FULL = 'fullWidthPage';
    const KEY_TIME = 'time12h';
    const KEY_THEME = 'theme';
    const THEMES = ['default', 'net'];
    const KEY_NEWMODE = 'newTorrentsMode';
    const NEW_MODES = ['off', 'highlight', 'only'];
    const KEY_TRACK = 'newTracking:' + HOST;      // per site: torrent ids are not shared between nyaa.si and sukebei
    const VISIT_GAP_MS = 30 * 60 * 1000;          // this long without activity = the next page load is a new visit
    const TOUCH_EVERY_MS = 60 * 1000;             // how often activity (clicks, keys, scrolling) is written down
    const NAME_MODES = ['default', 'wrap', 'wide']; // site default (cut off) / wrap onto lines / one long line

    const labels = Object.assign({}, STATIC_CATEGORIES); // grows as unknown categories are seen

    // We store what is HIDDEN, so a category we have never heard of is visible by default.
    function loadDisabled() {
        const saved = GM_getValue(KEY_DISABLED);
        if (Array.isArray(saved)) return saved;
        // v1.0 stored the *enabled* list (nyaa.si only). Convert it once.
        if (!IS_SUKEBEI) {
            const old = GM_getValue('enabledCats');
            if (Array.isArray(old)) {
                const converted = Object.keys(STATIC_CATEGORIES).filter(id => !old.includes(id));
                GM_setValue(KEY_DISABLED, converted);
                return converted;
            }
        }
        return [];
    }

    let disabled = loadDisabled();

    // ---- keywords -------------------------------------------------------
    // One rule per line:
    //   plain text      -> matches anywhere in the title (or whole words only, if the box is ticked)
    //   /pattern/flags  -> a regular expression; always case-insensitive, extra flags allowed: m s u
    // Old lists (lowercase plain lines) keep working unchanged.
    const WORD_CHAR = '[\\p{L}\\p{N}_]';
    const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    function compileLine(line) {
        const m = /^\/(.+)\/([a-z]*)$/i.exec(line);
        if (m) {
            const flags = [...new Set(('i' + m[2]).split(''))].filter(f => 'imsu'.includes(f)).join('');
            return new RegExp(m[1], flags); // throws if the pattern is invalid
        }
        const body = escapeRe(line);
        return wholeWords
            ? new RegExp('(?<!' + WORD_CHAR + ')' + body + '(?!' + WORD_CHAR + ')', 'iu')
            : new RegExp(body, 'iu');
    }

    const asLines = v => (Array.isArray(v) ? v.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()) : []);

    let keywordLines = asLines(GM_getValue(KEY_KEYWORDS, []));
    let wholeWords = GM_getValue(KEY_WHOLE, false) === true;
    let matchers = [];
    let badLines = [];

    function compileKeywords() {
        matchers = [];
        badLines = [];
        for (const line of keywordLines) {
            try { matchers.push(compileLine(line)); } catch (e) { badLines.push(line); }
        }
    }
    compileKeywords();

    // ---- layout ----
    const savedMode = GM_getValue(KEY_NAMES, 'default');
    let nameMode = NAME_MODES.includes(savedMode) ? savedMode : 'default';
    let fullWidth = GM_getValue(KEY_FULL, false) === true;

    // Only touch the page layout on pages that list torrents
    function applyLayout() {
        const table = document.querySelector('table.torrent-list');
        const onListing = !!table;
        // Tag the page container that holds the table, so one-line mode can widen just that one
        const holder = table && table.closest('.container');
        if (holder && !holder.classList.contains('ncf-table-container')) holder.classList.add('ncf-table-container');
        document.body.classList.toggle('ncf-names-wrap', onListing && nameMode === 'wrap');
        document.body.classList.toggle('ncf-names-wide', onListing && nameMode === 'wide');
        document.body.classList.toggle('ncf-fullwidth', onListing && fullWidth);
        document.body.classList.toggle('ncf-new-highlight', onListing && newMode === 'highlight');
        document.body.classList.toggle('ncf-theme-net', theme === 'net'); // whole site, not only listings
        document.body.classList.toggle('ncf-theme-sukebei', IS_SUKEBEI);
        document.documentElement.classList.toggle('ncf-theme-root', theme === 'net');
    }

    function saveLayout() {
        GM_setValue(KEY_NAMES, nameMode);
        GM_setValue(KEY_FULL, fullWidth);
        applyLayout();
    }

    // ---- 12-hour times ----
    // nyaa prints "2026-10-10 16:39" (24-hour; view pages and comments add " UTC"). With the option on
    // we show "2026-10-10 4:39 PM" instead, and put the original text back when it is turned off.
    let time12 = GM_getValue(KEY_TIME, false) === true;
    let theme = GM_getValue(KEY_THEME, 'default');
    if (!THEMES.includes(theme)) theme = 'default';
    const TIME_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(:\d{2})?( UTC)?$/;
    const TIME12_RE = /^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}(:\d{2})? (AM|PM)( UTC)?$/;

    function to12(text) {
        const m = TIME_RE.exec(text.trim());
        if (!m) return null;
        const hour = Number(m[2]);
        if (hour > 23) return null;
        return m[1] + ' ' + (hour % 12 || 12) + ':' + m[3] + (m[4] || '') + ' ' + (hour >= 12 ? 'PM' : 'AM') + (m[5] || '');
    }

    function applyTimeFormat() {
        // Table cells plus anything nyaa marks with a timestamp (torrent page date, comments).
        // Leaf elements only, and only when the whole text is a date, so nothing else is touched.
        document.querySelectorAll('table.torrent-list tbody td, [data-timestamp]').forEach(el => {
            if (el.children.length) return;
            const current = el.textContent;
            if (time12) {
                const converted = to12(current);
                if (converted) {
                    el.dataset.ncf24 = current.trim();
                    el.textContent = converted;
                }
            } else if (el.dataset.ncf24 !== undefined) {
                if (TIME12_RE.test(current.trim())) el.textContent = el.dataset.ncf24; // still ours: restore
                delete el.dataset.ncf24;
            }
        });
    }

    function saveTime() {
        GM_setValue(KEY_TIME, time12);
        applyTimeFormat();
    }

    // ---- new since your last visit ----
    // nyaa torrent ids only ever go up, so "new" simply means "an id above a baseline we remember"
    // (no clocks or time zones involved). A visit is a stretch of activity: after VISIT_GAP_MS away,
    // the next page load moves the baseline up to the highest id you had seen, so whatever you saw
    // last time counts as old and only newer uploads are new. The baseline stays put during a visit,
    // so reloading the page does not make the new torrents vanish.
    const savedNewMode = GM_getValue(KEY_NEWMODE, 'off');
    let newMode = NEW_MODES.includes(savedNewMode) ? savedNewMode : 'off';
    let tracking = null;           // { seenMax, baseline, since, lastActive }
    let trackedThisLoad = false;
    let lastTouchWrite = 0;

    const isCount = v => typeof v === 'number' && isFinite(v) && v >= 0;
    const validTracking = t => !!t && typeof t === 'object' && isCount(t.seenMax) && isCount(t.baseline) && isCount(t.since) && isCount(t.lastActive);

    // Merge with what other tabs wrote, so an older tab can never move anything backwards
    function persistTracking() {
        const stored = GM_getValue(KEY_TRACK);
        if (validTracking(stored)) {
            if (stored.baseline > tracking.baseline) { tracking.baseline = stored.baseline; tracking.since = stored.since; }
            tracking.seenMax = Math.max(tracking.seenMax, stored.seenMax);
            tracking.lastActive = Math.max(tracking.lastActive, stored.lastActive);
        }
        GM_setValue(KEY_TRACK, tracking);
    }

    function updateTracking(maxId) {
        const now = Date.now();
        if (!trackedThisLoad) {
            trackedThisLoad = true;
            const saved = GM_getValue(KEY_TRACK);
            if (validTracking(saved)) {
                tracking = Object.assign({}, saved);
                if (now - saved.lastActive > VISIT_GAP_MS) { // you were away: a new visit starts here
                    tracking.baseline = saved.seenMax;
                    tracking.since = saved.lastActive;
                }
                tracking.seenMax = Math.max(saved.seenMax, maxId);
            } else {
                // first time on this site: start counting from what is on screen now
                tracking = { seenMax: maxId, baseline: maxId, since: now, lastActive: now };
            }
            tracking.lastActive = now;
            lastTouchWrite = now;
            persistTracking();
        } else if (maxId > tracking.seenMax) {
            tracking.seenMax = maxId;
            persistTracking();
        }
    }

    // Keeps a long reading session counted as one visit
    function touchActivity() {
        if (!tracking) return;
        const now = Date.now();
        if (now - lastTouchWrite < TOUCH_EVERY_MS) return;
        lastTouchWrite = now;
        tracking.lastActive = now;
        persistTracking();
    }

    function markAllSeen() {
        if (!tracking) return;
        tracking.baseline = tracking.seenMax;
        tracking.since = Date.now();
        persistTracking();
        applyFilter();
    }

    function formatWhen(ms) {
        const opts = { dateStyle: 'medium', timeStyle: 'short', hour12: time12 }; // follows the 12/24-hour option
        try { return new Date(ms).toLocaleString(undefined, opts); } catch (e) { return new Date(ms).toISOString(); }
    }

    let seenQuick = null;
    function updateSeenQuick(newCount) {
        if (!seenQuick) return;
        seenQuick.textContent = newCount > 0 ? '✓ Mark seen (' + newCount + ' new)' : '✓ Mark seen';
        seenQuick.disabled = !tracking;
    }

    function showNewStatus(newCount) {
        updateSeenQuick(newCount);
        if (!newStatus) return;
        newStatus.textContent = tracking
            ? newCount + ' new on this page since ' + formatWhen(tracking.since) + '.'
            : 'Open a torrent list to start tracking.';
    }

    // ---- reading a row ----
    // Title link only (not the comments link), so extra buttons/columns added by other tools don't matter
    function titleLink(row) {
        return row.querySelector('a[href^="/view/"]:not(.comments)');
    }

    function rowId(row) {
        const link = titleLink(row);
        const m = link && /^\/view\/(\d+)/.exec(link.getAttribute('href') || '');
        return m ? Number(m[1]) : null;
    }

    function rowTitle(row) {
        const link = titleLink(row);
        return link ? link.textContent : '';
    }

    function rowCategory(row) {
        const link = row.querySelector('td a[href*="?c="]');
        if (!link) return null;
        const m = (link.getAttribute('href') || '').match(/[?&]c=(\d+_\d+)/);
        if (!m) return null;
        const img = link.querySelector('img');
        const label = link.getAttribute('title') || (img && img.getAttribute('alt')) || null;
        return { id: m[1], label };
    }

    // ---- filtering ----
    function applyFilter() {
        ensurePanel();
        applyLayout();
        applyTimeFormat();
        const rows = [...document.querySelectorAll('table.torrent-list tbody tr')];
        const ids = rows.map(rowId);
        const known = ids.filter(id => id !== null);
        if (known.length) updateTracking(Math.max(...known)); // always tracked, whatever the mode
        let newCount = 0;
        rows.forEach((row, i) => {
            // Mark the name cell by the title link inside it (not by column position, which
            // other extensions shift by adding columns)
            const tl = titleLink(row);
            const cell = tl && tl.closest('td');
            if (cell && !cell.classList.contains('ncf-name')) cell.classList.add('ncf-name');
            const cat = rowCategory(row);
            if (cat) learnCategory(cat);
            const hiddenByCat = !!cat && disabled.includes(cat.id);
            const title = rowTitle(row);
            const hiddenByKeyword = matchers.some(re => re.test(title));
            const isNew = ids[i] !== null && tracking !== null && ids[i] > tracking.baseline;
            const hiddenByNew = newMode === 'only' && ids[i] !== null && !isNew;
            if (isNew && !hiddenByCat && !hiddenByKeyword) newCount++;
            row.classList.toggle('ncf-new', isNew);
            row.classList.toggle('ncf-hidden', hiddenByCat || hiddenByKeyword || hiddenByNew);
        });
        showNewStatus(newCount);
    }

    function save() {
        GM_setValue(KEY_DISABLED, disabled);
        applyFilter();
    }

    function saveKeywords() {
        GM_setValue(KEY_KEYWORDS, keywordLines);
        GM_setValue(KEY_WHOLE, wholeWords);
        compileKeywords();
        showKeywordErrors();
        applyFilter();
    }

    // ---- backup: export / import ----------------------------------------
    const APP_ID = 'nyaa-category-filter';

    function collectSettings() {
        const data = {
            [KEY_KEYWORDS]: keywordLines, [KEY_WHOLE]: wholeWords, [KEY_DISABLED]: disabled,
            [KEY_NAMES]: nameMode, [KEY_FULL]: fullWidth, [KEY_TIME]: time12, [KEY_NEWMODE]: newMode, [KEY_THEME]: theme,
        };
        for (const h of KNOWN_HOSTS) { // keep the other site's choices too
            const key = 'disabledCats:' + h;
            if (key === KEY_DISABLED) continue;
            const v = GM_getValue(key);
            if (Array.isArray(v)) data[key] = v;
        }
        return data;
    }

    const isCatList = v => Array.isArray(v) && v.length <= 500 && v.every(x => typeof x === 'string' && /^\d+_\d+$/.test(x));

    // The file is untrusted input: only known keys with the right shape are accepted.
    function applyImported(settings) {
        let applied = 0, ignored = 0;
        for (const [key, value] of Object.entries(settings)) {
            let ok = false;
            if (key === KEY_KEYWORDS) {
                ok = Array.isArray(value) && value.length <= 1000 && value.every(s => typeof s === 'string' && s.length <= 500);
                if (ok) { keywordLines = asLines(value); GM_setValue(KEY_KEYWORDS, keywordLines); }
            } else if (key === KEY_WHOLE) {
                ok = typeof value === 'boolean';
                if (ok) { wholeWords = value; GM_setValue(KEY_WHOLE, value); }
            } else if (key === KEY_NAMES) {
                ok = NAME_MODES.includes(value);
                if (ok) { nameMode = value; GM_setValue(KEY_NAMES, value); }
            } else if (key === KEY_FULL) {
                ok = typeof value === 'boolean';
                if (ok) { fullWidth = value; GM_setValue(KEY_FULL, value); }
            } else if (key === KEY_TIME) {
                ok = typeof value === 'boolean';
                if (ok) { time12 = value; GM_setValue(KEY_TIME, value); }
            } else if (key === KEY_THEME) {
                ok = THEMES.includes(value);
                if (ok) { theme = value; GM_setValue(KEY_THEME, value); }
            } else if (key === KEY_NEWMODE) {
                ok = NEW_MODES.includes(value);
                if (ok) { newMode = value; GM_setValue(KEY_NEWMODE, value); }
            } else if (key.startsWith('disabledCats:') && KNOWN_HOSTS.includes(key.slice('disabledCats:'.length))) {
                ok = isCatList(value);
                if (ok) {
                    GM_setValue(key, value);
                    if (key === KEY_DISABLED) disabled = value.slice();
                }
            }
            if (ok) applied++; else ignored++;
        }
        compileKeywords();
        syncPanel();
        applyFilter();
        return { applied, ignored };
    }

    function exportSettings() {
        const payload = { app: APP_ID, format: 1, exported: new Date().toISOString(), settings: collectSettings() };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = APP_ID + '-settings.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setBackupMessage('Exported.', false);
    }

    function importSettings() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        input.onchange = () => {
            const file = input.files && input.files[0];
            input.remove();
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) { setBackupMessage('That file is too large to be a settings file.', true); return; }
            const reader = new FileReader();
            reader.onerror = () => setBackupMessage('Could not read that file.', true);
            reader.onload = () => {
                let payload;
                try { payload = JSON.parse(String(reader.result)); } catch (e) { setBackupMessage('That is not a valid JSON file.', true); return; }
                if (!payload || payload.app !== APP_ID || !payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
                    setBackupMessage('That file is not a settings export from this script.', true);
                    return;
                }
                const { applied, ignored } = applyImported(payload.settings);
                setBackupMessage('Imported ' + applied + ' setting' + (applied === 1 ? '' : 's') + (ignored ? ' (' + ignored + ' ignored)' : '') + '.', false);
            };
            reader.readAsText(file);
        };
        document.body.appendChild(input);
        input.click();
    }

    // ---- panel (built only on pages that list torrents) ----
    let panel = null;
    let list = null;
    let kwBox = null;
    let wholeBox = null;
    let kwError = null;
    let backupMsg = null;
    let nameSelect = null;
    let fullBox = null;
    let timeBox = null;
    let themeSelect = null;
    let newSelect = null;
    let newStatus = null;

    function setBackupMessage(text, isError) {
        if (!backupMsg) return;
        backupMsg.textContent = text;
        backupMsg.className = isError ? 'ncf-error' : 'ncf-note';
    }

    function showKeywordErrors() {
        if (kwError) kwError.textContent = badLines.length ? 'Ignored invalid regex: ' + badLines.join('  ') : '';
    }

    // Push the in-memory state back into the panel controls (after an import)
    function syncPanel() {
        if (kwBox) kwBox.value = keywordLines.join('\n');
        if (wholeBox) wholeBox.checked = wholeWords;
        if (nameSelect) nameSelect.value = nameMode;
        if (fullBox) fullBox.checked = fullWidth;
        if (timeBox) timeBox.checked = time12;
        if (themeSelect) themeSelect.value = theme;
        if (newSelect) newSelect.value = newMode;
        applyLayout();
        applyTimeFormat();
        showKeywordErrors();
        renderList();
    }

    function learnCategory(cat) {
        if (cat.id in labels) return;
        labels[cat.id] = cat.label || cat.id;
        renderList();
    }

    function renderList() {
        if (!list) return;
        list.textContent = '';
        const ids = Object.keys(labels).sort((a, b) => {
            const [a1, a2] = a.split('_').map(Number);
            const [b1, b2] = b.split('_').map(Number);
            return a1 - b1 || a2 - b2;
        });
        for (const id of ids) {
            const lbl = document.createElement('label');
            lbl.style.cssText = 'display:block;white-space:nowrap;cursor:pointer;';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = !disabled.includes(id);
            cb.style.marginRight = '6px';
            cb.onchange = () => {
                disabled = cb.checked ? disabled.filter(c => c !== id) : [...new Set([...disabled, id])];
                save();
            };
            lbl.append(cb, labels[id]);
            list.appendChild(lbl);
        }
    }

    function ensurePanel() {
        if (panel) {
            if (!panel.isConnected) document.body.appendChild(panel);
            return;
        }
        if (!document.querySelector('table.torrent-list')) return; // e.g. a /view/ page

        panel = document.createElement('div');
        panel.className = 'ncf-panel';
        panel.style.cssText =
            'position:fixed;bottom:12px;right:12px;z-index:9999;' +
            'border-radius:6px;font:12px sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.5);';

        const header = document.createElement('div');
        header.style.cssText = 'padding:6px 10px;cursor:pointer;font-weight:bold;display:flex;align-items:center;gap:10px;';
        const headerTitle = document.createElement('span');
        headerTitle.textContent = 'Categories ▴';
        headerTitle.style.flex = '1';
        // Always visible, even while the panel is collapsed
        seenQuick = document.createElement('button');
        seenQuick.className = 'ncf-seen-quick';
        seenQuick.title = 'Treat everything on the site so far as seen; only torrents uploaded after this get the green mark';
        seenQuick.onclick = e => {
            e.stopPropagation(); // do not toggle the panel
            markAllSeen();
        };
        header.append(headerTitle, seenQuick);
        updateSeenQuick(0);

        const content = document.createElement('div');
        content.style.cssText = 'display:none;padding:6px 10px;max-height:60vh;overflow:auto;';

        const btnRow = document.createElement('div');
        btnRow.style.marginBottom = '6px';
        [['All', () => []], ['None', () => Object.keys(labels)]].forEach(([text, make]) => {
            const b = document.createElement('button');
            b.textContent = text;
            b.style.marginRight = '6px';
            b.onclick = () => {
                disabled = make();
                renderList();
                save();
            };
            btnRow.appendChild(b);
        });
        content.appendChild(btnRow);

        list = document.createElement('div');
        content.appendChild(list);
        renderList();

        // keywords
        const kwLabel = document.createElement('div');
        kwLabel.textContent = 'Hide titles matching (one per line):';
        kwLabel.style.cssText = 'margin-top:8px;font-weight:bold;';
        kwBox = document.createElement('textarea');
        kwBox.rows = 5;
        kwBox.style.cssText = 'width:100%;box-sizing:border-box;margin-top:4px;';
        kwBox.value = keywordLines.join('\n');
        kwBox.oninput = () => {
            keywordLines = asLines(kwBox.value.split('\n'));
            saveKeywords();
        };

        const wholeLabel = document.createElement('label');
        wholeLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        wholeBox = document.createElement('input');
        wholeBox.type = 'checkbox';
        wholeBox.checked = wholeWords;
        wholeBox.style.marginRight = '6px';
        wholeBox.onchange = () => {
            wholeWords = wholeBox.checked;
            saveKeywords();
        };
        wholeLabel.append(wholeBox, 'Whole words only (plain lines)');

        const hint = document.createElement('div');
        hint.className = 'ncf-note';
        hint.textContent = 'Plain text matches anywhere in the title, ignoring case. Wrap a line in /slashes/ for a regex, e.g. /\\b(cam|hdts)\\b/';

        kwError = document.createElement('div');
        kwError.className = 'ncf-error';
        showKeywordErrors();

        content.append(kwLabel, kwBox, wholeLabel, hint, kwError);

        // layout
        const layoutLabel = document.createElement('div');
        layoutLabel.textContent = 'Display:';
        layoutLabel.style.cssText = 'margin-top:10px;font-weight:bold;';
        nameSelect = document.createElement('select');
        [['default', 'Default (long names are cut off)'], ['wrap', 'Show full names, wrapped'], ['wide', 'Show full names, one line (page grows as needed)']]
            .forEach(([value, text]) => {
                const o = document.createElement('option');
                o.value = value;
                o.textContent = text;
                nameSelect.appendChild(o);
            });
        nameSelect.value = nameMode;
        nameSelect.style.marginTop = '4px';
        nameSelect.onchange = () => {
            nameMode = nameSelect.value;
            saveLayout();
        };
        const fullLabel = document.createElement('label');
        fullLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        fullBox = document.createElement('input');
        fullBox.type = 'checkbox';
        fullBox.checked = fullWidth;
        fullBox.style.marginRight = '6px';
        fullBox.onchange = () => {
            fullWidth = fullBox.checked;
            saveLayout();
        };
        fullLabel.append(fullBox, 'Use the full page width');
        const timeLabel = document.createElement('label');
        timeLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        timeBox = document.createElement('input');
        timeBox.type = 'checkbox';
        timeBox.checked = time12;
        timeBox.style.marginRight = '6px';
        timeBox.onchange = () => {
            time12 = timeBox.checked;
            saveTime();
        };
        timeLabel.append(timeBox, 'Show times in 12-hour format (AM/PM)');
        themeSelect = document.createElement('select');
        [['default', 'Site colors (default)'], ['net', 'nyaa.net dark theme']].forEach(([value, text]) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = text;
            themeSelect.appendChild(o);
        });
        themeSelect.value = theme;
        themeSelect.style.marginTop = '4px';
        themeSelect.onchange = () => {
            theme = themeSelect.value;
            GM_setValue(KEY_THEME, theme);
            applyLayout();
        };
        content.append(layoutLabel, nameSelect, fullLabel, timeLabel, themeSelect);

        // new since the last visit
        const newLabel = document.createElement('div');
        newLabel.textContent = 'New torrents:';
        newLabel.style.cssText = 'margin-top:10px;font-weight:bold;';
        newSelect = document.createElement('select');
        [['off', 'Show everything'], ['highlight', 'Mark new since my last visit'], ['only', 'Only show new since my last visit']]
            .forEach(([value, text]) => {
                const o = document.createElement('option');
                o.value = value;
                o.textContent = text;
                newSelect.appendChild(o);
            });
        newSelect.value = newMode;
        newSelect.style.marginTop = '4px';
        newSelect.onchange = () => {
            newMode = newSelect.value;
            GM_setValue(KEY_NEWMODE, newMode);
            applyFilter();
        };
        newStatus = document.createElement('div');
        newStatus.className = 'ncf-note';
        const newNote = document.createElement('div');
        newNote.className = 'ncf-note';
        newNote.textContent = 'A new visit starts after ' + (VISIT_GAP_MS / 60000) + ' minutes away from the site.';
        content.append(newLabel, newSelect, newStatus, newNote);

        // backup
        const backupLabel = document.createElement('div');
        backupLabel.textContent = 'Backup:';
        backupLabel.style.cssText = 'margin-top:10px;font-weight:bold;';
        const backupRow = document.createElement('div');
        backupRow.style.marginTop = '4px';
        [['Export', exportSettings], ['Import', importSettings]].forEach(([text, fn]) => {
            const b = document.createElement('button');
            b.textContent = text;
            b.style.marginRight = '6px';
            b.onclick = fn;
            backupRow.appendChild(b);
        });
        backupMsg = document.createElement('div');
        backupMsg.className = 'ncf-note';
        content.append(backupLabel, backupRow, backupMsg);

        header.onclick = () => {
            const open = content.style.display === 'none';
            content.style.display = open ? 'block' : 'none';
            headerTitle.textContent = open ? 'Categories ▾' : 'Categories ▴';
        };

        panel.append(header, content);
        document.body.appendChild(panel);
    }

    applyFilter();

    // Clicks, key presses and scrolling keep a long reading session counted as one visit
    ['pointerdown', 'keydown', 'scroll'].forEach(type =>
        window.addEventListener(type, touchActivity, { passive: true, capture: true }));

    // Re-apply whenever anything on the page changes (another script/extension rebuilding or
    // replacing the table, a new page of results, ...). We watch the whole body rather than one
    // table node, so a replaced table is still picked up. Only childList is observed, and our own
    // filtering only toggles a class, so this cannot loop.
    let timer = null;
    new MutationObserver(mutations => {
        if (mutations.every(m => panel && panel.contains(m.target))) return;
        clearTimeout(timer);
        timer = setTimeout(applyFilter, 100);
    }).observe(document.body, { childList: true, subtree: true });
})();
