// ==UserScript==
// @name         Nyaa Toolkit
// @namespace    nyaa-toolkit
// @version      1.8.3
// @description  nyaa.si in one script: category/keyword filter, English titles (AniList), send to torrent client, AnimeTosho links. Each feature can be switched off from the userscript menu.
// @match        https://nyaa.si/*
// @run-at       document-end
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @connect      *
// ==/UserScript==

/*
 * NYAA TOOLKIT
 * ------------------------------------------------------------------
 * Four former scripts, one file. Each feature is a module with its own storage
 * namespace, so settings never collide:
 *
 *   filter  (cf.)      Category Filter       hide categories/keywords, green highlight list, "new since Mark seen" marks,
 *                                            name/width layout, 12-hour times, plain colors, dark theme
 *   send    (send.)    Send to Client        qBittorrent / Transmission / Deluge
 *   at      (at.)      Nyaa -> AnimeTosho    AT link next to each torrent
 *   titles  (titles.)  English Titles        AniList titles, translation manager, Alt+R / Alt+L / Alt+E
 *
 * Modules run in that order on every nyaa.si page. A module that throws is logged to
 * the console and does not stop the others.
 *
 * SETTINGS
 *   One window for everything: Alt+M, the gear next to "Mark seen" on listing pages, or the userscript menu.
 *   Tabs: General (switch features on/off, backup, hotkeys), Filter & display, Torrent client, English titles.
 *
 * SOURCE
 *   This file is built from several source files (src/*.js, joined by build.py); edit those, not this file.
 *   All CSS is in src/15-styles.js, with the rules for working with the dark theme at the top.
 *
 * BACKUP
 *   One JSON file holds every module. Import also reads the old per-script files
 *   (nyaa-category-filter, nyaa-send-to-client, nyaa-english-titles).
 *
 * NETWORK
 *   "@connect *" is needed because the address of your torrent client is typed into the
 *   settings, not known in advance (the userscript manager blocks requests to any host
 *   that is not listed). It is used by the send feature (your client), the AnimeTosho
 *   feature (animetosho.net) and the English titles feature (graphql.anilist.co).
 * ------------------------------------------------------------------
 */

(function () {
'use strict';

const _get = GM_getValue;
const _set = GM_setValue;
const _listen = typeof GM_addValueChangeListener === 'function' ? GM_addValueChangeListener : null;

const MODULE_LIST = [
    ['filter', 'Category filter'],
    ['send', 'Send to client'],
    ['at', 'AnimeTosho link'],
    ['mangabaka', 'MangaBaka link'],
    ['titles', 'English titles'],
];
const isEnabled = name => _get('core.enabled.' + name, true) !== false;

/* =====================================================================
 * CORE – helpers shared by the modules
 * ===================================================================== */

const PALETTE = '--n-bg:#0d1117;--n-surface:#151b23;--n-surface2:#1c2530;--n-border:#2a3441;--n-soft:#222b36;--n-text:#dce3ea;--n-muted:#8b98a7;--n-link:#6cb2ff;--n-accent:#3d8bfd;--n-accent-soft:rgba(61,139,253,.15);--n-green:#3fb950;--n-red:#f85149;';

// Our own widgets: changes inside them never need a re-scan of the page
const IGNORE = '.ncf-panel, .nsc-overlay, .nsc-toast, .nat-btn, .ny-btn, #ny-toast, #ny-lk, .nt-toast, .nt-overlay';

const Core = { PALETTE };

// ---- Settings helper ----
// A module describes its simple settings once, as a table, and gets loading, saving, backup export and
// validated backup import from it. Instead of a variable plus three hand-written places per setting:
//
//   const S = Core.defineSettings(GM_getValue, GM_setValue, {
//       theme: { key: 'theme', type: 'enum', values: ['default', 'net'], def: 'default' },
//       time12: { key: 'time12h', type: 'bool', def: false },
//   });
//   S.v.theme                 current value (always valid)
//   S.set('theme', 'net')     validate + remember + save
//   S.save('keywords')        save S.v.keywords after changing it in place
//   S.collect()               { storageKey: value, ... } for a backup file
//   S.importKey(key, value)   undefined = not one of ours, false = rejected (bad shape), true = applied
//   S.reload()                read everything again from storage
//   (fourth argument { lazy: true } skips the first load; call S.reload() before using S.v)
//
// Types: bool, enum (values: list or a function returning one), lines (list of non-empty strings),
// string (maxLength). The backup file is untrusted input, so importKey checks every value.
Core.defineSettings = function (get, set, schema, opts = {}) {
    const asLines = v => (Array.isArray(v) ? v.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()) : []);
    const options = e => (typeof e.values === 'function' ? e.values() : e.values);
    const kinds = {
        bool: {
            load: (raw, e) => (e.def === true ? raw !== false : raw === true),
            valid: v => typeof v === 'boolean',
            norm: v => v,
        },
        enum: {
            load: (raw, e) => (options(e).includes(raw) ? raw : e.def),
            valid: (v, e) => options(e).includes(v),
            norm: v => v,
        },
        lines: {
            load: raw => asLines(raw),
            valid: v => Array.isArray(v) && v.length <= 1000 && v.every(s => typeof s === 'string' && s.length <= 500),
            norm: asLines,
        },
        string: {
            load: (raw, e) => (typeof raw === 'string' ? raw : e.def),
            valid: (v, e) => typeof v === 'string' && v.length <= (e.maxLength || 2000),
            norm: v => v,
        },
    };
    const names = Object.keys(schema);
    const byKey = {};
    names.forEach(n => { byKey[schema[n].key] = n; });

    const store = { v: {}, asLines };
    store.reload = () => names.forEach(n => {
        const e = schema[n];
        store.v[n] = kinds[e.type].load(get(e.key, e.def), e);
    });
    store.save = name => set(schema[name].key, store.v[name]);
    store.set = (name, value) => {
        store.v[name] = kinds[schema[name].type].norm(value);
        store.save(name);
    };
    store.collect = () => {
        const out = {};
        names.forEach(n => { out[schema[n].key] = Array.isArray(store.v[n]) ? store.v[n].slice() : store.v[n]; });
        return out;
    };
    store.importKey = (key, value) => {
        const n = byKey[key];
        if (n === undefined) return undefined;
        const e = schema[n];
        if (!kinds[e.type].valid(value, e)) return false;
        store.set(n, value);
        return true;
    };
    if (!opts.lazy) store.reload(); // lazy: the caller reloads first (needed when a list of allowed values is not ready yet)
    return store;
};

// The Links column of a listing row holds icons added by nyaa and by our features. Nyaa leaves a
// whitespace gap between its own icons but our icons are inserted without one, so the gaps differ.
// Dropping the whitespace and giving every link the same margin (.nt-links) makes them even.
Core.tidyLinkCell = function (td) {
    if (!td) return;
    td.classList.add('nt-links');
    Array.from(td.childNodes).forEach(n => {
        if (n.nodeType === 3 && !n.nodeValue.trim()) n.remove();
    });
};

// Torrent page footer ("Download Torrent or Magnet" + our links): one link per row instead of one long crowded line
Core.tidyDetailFooter = function (footer) {
    if (!footer || footer.classList.contains('nt-foot')) return;
    footer.classList.add('nt-foot');
    Array.from(footer.childNodes).forEach(n => {
        if (n.nodeType === 3 && n.nodeValue.trim().toLowerCase() === 'or') {
            const span = document.createElement('span');
            span.className = 'nt-or';
            span.textContent = n.nodeValue;
            n.replaceWith(span);
        }
    });
};

const coreStyle = document.createElement('style');
coreStyle.textContent =
    '.nt-toast{' + PALETTE + 'position:fixed;top:12px;right:12px;z-index:2147483647;padding:8px 14px;border-radius:8px;' +
    'background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-left:4px solid var(--n-green);' +
    'font:13px sans-serif;max-width:380px;box-shadow:0 2px 8px rgba(0,0,0,.4);word-break:break-word;white-space:pre-line}' +
    '.nt-toast.nt-err{border-left-color:var(--n-red)}';
coreStyle.textContent += `
.nt-links{white-space:nowrap}
.nt-links>a{display:inline-block;box-sizing:border-box;width:1.4em;margin:0 !important;padding:0 !important;text-align:center;vertical-align:middle;line-height:1.5}
.nt-links>a.nat-btn{font-size:1em;letter-spacing:-.5px;white-space:nowrap;overflow:visible}
.nt-foot{display:flex;flex-direction:column;align-items:flex-start;gap:.45em}
.nt-foot .nt-or{display:none}
a.nat-wide{cursor:pointer;white-space:nowrap}
.nt-overlay{
position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:2147483646;display:flex;align-items:center;justify-content:center}
.nt-dialog{${PALETTE}background:var(--n-surface);color:var(--n-text);border:1px solid var(--n-border);border-radius:10px;width:min(1000px,95vw);height:min(86vh,840px);display:flex;flex-direction:column;font:14px sans-serif;box-shadow:0 8px 40px rgba(0,0,0,.6);color-scheme:dark}
.nt-head{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--n-border);font-weight:bold}
.nt-tabs{display:flex;gap:4px;flex:1;flex-wrap:wrap}
.nt-body{flex:1;min-height:0;display:flex;flex-direction:column}
.nt-pane{flex:1;min-height:0;overflow:auto;padding:14px 18px}
.nt-pane-fill{overflow:hidden;display:flex;flex-direction:column;padding:0}
.nt-pane:not(.nt-pane-fill)>*{max-width:680px}
.nt-pane h3{margin:18px 0 6px;font-size:15px}
.nt-pane h3:first-child{margin-top:0}
.nt-note{font-size:12px;color:var(--n-muted);margin:2px 0}
.nt-dialog input[type=text],.nt-dialog input[type=password],.nt-dialog input[type=search],.nt-dialog select,.nt-dialog textarea{background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-radius:6px;padding:4px 8px;font:inherit}
.nt-dialog input:focus,.nt-dialog select:focus,.nt-dialog textarea:focus{border-color:var(--n-accent);outline:none}
.nt-dialog input[type=checkbox]{accent-color:var(--n-accent)}
.nt-dialog button{background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-radius:6px;padding:4px 10px;font:inherit;cursor:pointer}
.nt-dialog button:hover:not(:disabled){border-color:var(--n-accent)}
.nt-dialog button:disabled{opacity:.5;cursor:default}
.nt-dialog button.nt-tab.nt-on{border-color:var(--n-accent);color:var(--n-accent);font-weight:bold}
`;
document.head.appendChild(coreStyle);

Core.notice = (msg, isError) => {
    const t = document.createElement('div');
    t.className = 'nt-toast' + (isError ? ' nt-err' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 7000);
};

// One MutationObserver for every module. Handlers run in registration order, 100 ms after the
// page last changed. Every handler is idempotent (it skips what it already did), so they cannot loop.
(function () {
    const handlers = [];
    let observer = null;
    let timer = null;
    const own = node => {
        const e = node && (node.nodeType === 1 ? node : node.parentElement);
        return !!e && !!e.closest(IGNORE);
    };
    Core.onDomChange = fn => {
        handlers.push(fn);
        if (observer) return;
        observer = new MutationObserver(mutations => {
            if (mutations.every(m => own(m.target))) return;
            clearTimeout(timer);
            timer = setTimeout(() => {
                handlers.forEach(h => { try { h(); } catch (e) { console.error('[Nyaa Toolkit]', e); } });
            }, 100);
        });
        observer.observe(document.body, { childList: true, subtree: true });
    };
})();

function downloadJson(filename, payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Opens the file picker; calls back with (errorMessage) or (null, parsedJson)
function pickJsonFile(callback) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    input.onchange = () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return;
        if (file.size > 20 * 1024 * 1024) { callback('That file is too large to be a backup.'); return; }
        const reader = new FileReader();
        reader.onerror = () => callback('Could not read that file.');
        reader.onload = () => {
            try { callback(null, JSON.parse(String(reader.result))); }
            catch (e) { callback('That is not a valid JSON file.'); }
        };
        reader.readAsText(file);
    };
    document.body.appendChild(input);
    input.click();
}

/* ---- backup: one file for every module ----
 * A module registers { collect(opts) -> plain object, apply(object) -> {applied, ignored}, onExported?() }.
 * Files are untrusted input: each module validates what it is handed. */
(function () {
    const registry = Object.create(null);
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
    const LEGACY = { 'nyaa-category-filter': 'filter', 'nyaa-send-to-client': 'send', 'nyaa-english-titles': 'titles' };
    const label = name => (MODULE_LIST.find(m => m[0] === name) || [name, name])[1];

    Core.backup = {
        register(name, impl) { registry[name] = impl; },

        exportAll() {
            const withPassword = !registry.send ||
                confirm('Include your torrent client password in the backup file?\n\nIt is saved as plain text. OK = include, Cancel = leave it out.');
            const modules = {};
            Object.keys(registry).forEach(name => {
                try { modules[name] = registry[name].collect({ password: withPassword }); }
                catch (e) { console.error('[Nyaa Toolkit] backup of', name, 'failed', e); }
            });
            downloadJson('nyaa-toolkit-backup-' + new Date().toISOString().slice(0, 10) + '.json',
                { app: 'nyaa-toolkit', format: 1, exported: new Date().toISOString(), modules });
            Object.keys(registry).forEach(name => { if (registry[name].onExported) registry[name].onExported(); });
            Core.notice('Backup downloaded' + (registry.send && withPassword ? ' (password included in plain text).' : '.'));
        },

        importAny(done) {
            pickJsonFile((err, payload) => {
                if (err) { Core.notice(err, true); return; }
                const jobs = []; // [module name, data]
                if (isObj(payload) && payload.app === 'nyaa-toolkit' && isObj(payload.modules)) {
                    Object.keys(payload.modules).forEach(name => jobs.push([name, payload.modules[name]]));
                } else if (isObj(payload) && typeof payload.app === 'string' && has(LEGACY, payload.app)) {
                    const name = LEGACY[payload.app];
                    jobs.push([name, name === 'titles' ? payload : payload.settings]); // titles file: the whole object
                } else if (isObj(payload) && !('app' in payload) && Object.values(payload).every(v => typeof v === 'string')) {
                    jobs.push(['titles', payload]); // oldest English Titles format: a flat { source: english } object
                }
                const usable = jobs.filter(([name, data]) => has(registry, name) && isObj(data));
                const skipped = jobs.filter(j => !usable.includes(j)).map(j => label(j[0]));
                if (!usable.length) {
                    Core.notice(jobs.length
                        ? 'Nothing imported: ' + skipped.join(', ') + ' is turned off or unreadable.'
                        : 'That is not a Nyaa Toolkit backup or one of the old per-script backup files.', true);
                    return;
                }
                if (!confirm('Import settings for: ' + usable.map(j => label(j[0])).join(', ') + '?\n\n' +
                    'Anything that already exists here is overwritten with the file\'s version. Everything else is kept.')) return;
                let applied = 0, ignored = 0;
                usable.forEach(([name, data]) => {
                    try {
                        const r = registry[name].apply(data) || {};
                        applied += r.applied || 0;
                        ignored += r.ignored || 0;
                    } catch (e) {
                        console.error('[Nyaa Toolkit] import of', name, 'failed', e);
                        Core.notice('Importing ' + label(name) + ' failed: ' + e.message, true);
                    }
                });
                Core.notice('Imported ' + applied + ' setting' + (applied === 1 ? '' : 's') + ' for ' +
                    usable.map(j => label(j[0])).join(', ') + (ignored ? ' (' + ignored + ' ignored)' : '') + '.' +
                    (skipped.length ? '\nSkipped (turned off): ' + skipped.join(', ') + '.' : ''));
                if (done) done();
            });
        },
    };
})();

/* ---- settings window: one dialog, a tab per feature ----
 * A module calls Core.settings.addTab({ id, label, order, fill?, render(container, opts) }).
 * render() builds the tab into `container` and may return a cleanup function, or an object
 * { cleanup, onEscape() -> true when Esc was used up, onOpen(opts) }.
 * `fill: true` gives the tab the whole pane (it scrolls its own content). */
const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'style') n.style.cssText = v; else n[k] = v;
    }
    n.append(...kids);
    return n;
};
Core.h = h;

(function () {
    const tabs = [];
    let cur = null;
    const byId = id => tabs.find(t => t.id === id);
    const run = (fn, ...a) => { try { return fn && fn(...a); } catch (e) { console.error('[Nyaa Toolkit]', e); } };

    function close() {
        if (!cur) return;
        const c = cur;
        cur = null;
        if (c.active) run(c.active.api.cleanup);
        document.removeEventListener('keydown', c.onKey, true);
        c.overlay.remove();
        if (c.previous && c.previous.focus) c.previous.focus();
    }

    function show(id, opts) {
        const tab = byId(id);
        if (!tab || !cur) return;
        if (cur.active && cur.active.tab === tab) { run(cur.active.api.onOpen, opts); return; }
        if (cur.active) { run(cur.active.api.cleanup); cur.body.textContent = ''; }
        const pane = h('div', { className: 'nt-pane' + (tab.fill ? ' nt-pane-fill' : '') });
        cur.body.append(pane);
        let api = {};
        try {
            const r = tab.render(pane, opts);
            api = typeof r === 'function' ? { cleanup: r } : (r || {});
        } catch (e) {
            console.error('[Nyaa Toolkit] tab "' + id + '" failed', e);
            pane.textContent = 'This tab failed to load: ' + e.message;
        }
        cur.active = { tab, api };
        Object.keys(cur.btns).forEach(k => cur.btns[k].classList.toggle('nt-on', k === id));
        try { _set('core.lastTab', id); } catch (e) { /* ignore */ }
    }

    function open(id, opts) {
        if (!tabs.length) return;
        if (cur) { if (id && byId(id)) show(id, opts); return; }
        const last = _get('core.lastTab', '');
        const start = byId(id) ? id : (byId(last) ? last : tabs[0].id);
        const btns = {};
        const bar = h('div', { className: 'nt-tabs' });
        tabs.forEach(t => {
            btns[t.id] = h('button', { className: 'nt-tab', textContent: t.label, onclick: () => show(t.id) });
            bar.append(btns[t.id]);
        });
        const body = h('div', { className: 'nt-body' });
        const dlg = h('div', { className: 'nt-dialog' },
            h('div', { className: 'nt-head' }, h('span', { textContent: 'Nyaa Toolkit' }), bar,
                h('button', { textContent: 'Close (Esc)', onclick: close })),
            body);
        dlg.setAttribute('role', 'dialog');
        dlg.setAttribute('aria-modal', 'true');
        dlg.setAttribute('aria-label', 'Nyaa Toolkit settings');
        const overlay = h('div', { className: 'nt-overlay' }, dlg);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
        const onKey = e => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            // a tab can use Esc first (e.g. to cancel a row edit); the next Esc closes the window
            if (cur && cur.active && run(cur.active.api.onEscape) === true) return;
            close();
        };
        document.addEventListener('keydown', onKey, true);
        cur = { overlay, body, btns, onKey, active: null, previous: document.activeElement };
        document.body.appendChild(overlay);
        show(start, opts);
    }

    Core.settings = {
        addTab(spec) {
            tabs.push(spec);
            tabs.sort((a, b) => (a.order || 0) - (b.order || 0));
        },
        open,
        close,
    };

    // Alt+M opens or closes the window from any page
    document.addEventListener('keydown', e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'm') {
            e.preventDefault();
            if (cur) close(); else open();
        }
    });
})();

// ---- General tab: feature switches, backup, hotkeys ----
(function () {
    const DESC = {
        filter: 'Category filter: hide categories and keywords, mark new torrents, show full names, 12-hour times, dark theme',
        send: 'Send to client: a send icon on every torrent for qBittorrent, Transmission or Deluge',
        at: 'AnimeTosho link: an AT button on every torrent',
        mangabaka: 'MangaBaka link: a search link on English-translated manga pages',
        titles: 'English titles: replace romaji names with English ones from AniList',
    };
    const HOTKEYS = [
        'Alt+M: open or close this window',
        'Alt+R: switch between English and the original titles (English titles)',
        'Alt+L: look up the title under the mouse on AniList (English titles)',
        'Alt+E: type your own English title for the title under the mouse (English titles)',
        'Shift+click on a send icon: send at once with the last category and tags (Send to client)',
    ];
    Core.settings.addTab({
        id: 'general', label: 'General', order: 0,
        render(container) {
            const reload = h('button', { textContent: 'Reload page to apply', style: 'display:none;margin-top:8px', onclick: () => location.reload() });
            const feats = MODULE_LIST.map(([name]) => {
                const cb = h('input', { type: 'checkbox', checked: isEnabled(name), style: 'margin-right:8px' });
                cb.onchange = () => { _set('core.enabled.' + name, cb.checked); reload.style.display = ''; };
                return h('label', { style: 'display:block;margin:6px 0;cursor:pointer' }, cb, DESC[name]);
            });
            const version = typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '';
            container.append(
                h('h3', { textContent: 'Features' }),
                h('div', { className: 'nt-note', textContent: 'A feature that is off adds nothing to the page; its saved data is kept.' }),
                ...feats, reload,
                h('h3', { textContent: 'Backup' }),
                h('div', { className: 'nt-note', textContent: 'One file holds the settings and data of every feature. Old per-script backup files can be imported too. Importing overwrites matching entries and keeps everything else.' }),
                h('div', { style: 'margin-top:8px' },
                    h('button', { textContent: 'Export all', onclick: () => Core.backup.exportAll() }), ' ',
                    h('button', { textContent: 'Import', onclick: () => Core.backup.importAny() })),
                h('h3', { textContent: 'Hotkeys' }),
                ...HOTKEYS.map(t => h('div', { className: 'nt-note', textContent: t })),
                h('div', { className: 'nt-note', style: 'margin-top:18px', textContent: 'Nyaa Toolkit ' + version }));
        },
    });
})();

/* =====================================================================
 * MODULES – each former script, with its own storage namespace
 * ===================================================================== */

const Modules = {};

/* =====================================================================
 * STYLES – every stylesheet the toolkit puts on nyaa.si, in one place
 * =====================================================================
 *
 * Why this file exists: the dark theme overrides nyaa's own Bootstrap styles with "!important" and
 * doubled selectors (body.ncf-theme-net.ncf-theme-net ...). Anything we draw on top of the page has
 * to survive those rules, and several visual bugs came from losing to them. Rules of thumb:
 *
 *   1. Tints and highlights on table rows: draw with an inset box-shadow, never background.
 *      The theme sets "background: transparent !important" on every cell, which erases a background.
 *   2. Joined controls (button next to an input, gear next to "Mark seen"): neighbours overlap by 1px
 *      and the later one paints over the earlier one's border. Give the hovered/focused control a higher
 *      z-index (focus 1, hover 2 for our own panel; 4 for the search group).
 *   3. Theme rules start with "body.ncf-theme-net" so they only apply when the option is on. Anything that
 *      must work in every theme goes in "base" or "layout", and must not rely on theme variables (--n-*).
 *   4. New rule that loses to the theme? Raise specificity (repeat a class) before reaching for more
 *      "!important", and check it in the dark theme AND the default theme.
 *
 * Sections, joined in this order by the filter module:
 *   base         our own panel, hidden rows, green highlight list, "new" bar
 *   layout       name column modes, full page width
 *   theme        the nyaa.net look (dark palette) and its fixes for nyaa's own widgets
 *   plainColors  removes nyaa's green/red text colours
 */

Core.css = {
    base: `
        tr.ncf-hidden { display: none !important; }
        /* highlight list: a green wash drawn with an inset shadow, so no row/theme background rule can cancel it */
        table.torrent-list > tbody > tr.ncf-hl > td { box-shadow: inset 0 0 0 9999px rgba(63,185,80,.22) !important; }
        body.ncf-new-highlight table.torrent-list > tbody > tr.ncf-hl.ncf-new > td:first-child { box-shadow: inset 4px 0 0 #43a047, inset 0 0 0 9999px rgba(63,185,80,.22) !important; }
        .ncf-panel { background:#22262a; color:#e4e6e8; border:1px solid #4a5158; color-scheme:dark; }
        .ncf-panel button, .ncf-panel textarea { background:#14171a; color:#e4e6e8; border:1px solid #4a5158; border-radius:4px; }
        .ncf-panel button { background:#323840; cursor:pointer; padding:2px 8px; }
        .ncf-panel button:hover { background:#3d444d; }
        .ncf-panel button:disabled { opacity:.5; cursor:default; }
        .ncf-panel button { position:relative; }
        .ncf-panel button:focus { z-index:1; }
        .ncf-panel button:hover { z-index:2; }
        /* in the top bar: no box of its own, buttons the same height as the search controls next to them */
        body .ncf-panel.ncf-in-nav { position:static !important; float:right; display:flex !important; align-items:center; background:none !important; border:0 !important; box-shadow:none !important; padding:0 !important; margin:8px 10px 0 0; height:34px; font-size:14px; }
        body .ncf-panel.ncf-in-nav button { height:34px; padding:0 12px; font-size:14px; line-height:1; }
        body .ncf-panel.ncf-in-nav button.ncf-gear { padding:0 10px; font-size:17px; }
        body .ncf-panel.ncf-in-nav button.ncf-gear.ncf-alone { border-radius:4px; margin-right:0; }
        .ncf-note { font-size:11px; opacity:.75; margin-top:4px; max-width:260px; white-space:normal; }
        .ncf-error { font-size:11px; color:#ff8a80; margin-top:4px; max-width:260px; white-space:normal; word-break:break-word; }
        .ncf-panel select { background:#14171a; color:#e4e6e8; border:1px solid #4a5158; border-radius:4px; max-width:100%; }

        /* "Mark new": a green bar on the left edge of the row, no background colour */
        body.ncf-new-highlight tr.ncf-new > td:first-child { box-shadow: inset 4px 0 0 #43a047; }

    `,
    layout: `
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

    `,
    theme: `
        /* ---- nyaa.net look (theme option): dark palette, compact rounded table, tinted status rows ---- */
        body.ncf-theme-net {
            --n-bg:#0d1117; --n-surface:#151b23; --n-surface2:#1c2530; --n-border:#2a3441; --n-soft:#222b36;
            --n-text:#dce3ea; --n-muted:#8b98a7; --n-link:#6cb2ff; --n-accent:#3d8bfd; --n-accent-soft:rgba(61,139,253,.15);
            --n-green:#3fb950; --n-red:#f85149; --n-yellow:#d29922; --n-orange:#e8843c;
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
        /* search box: the button next to the input overlaps it by 1px and is drawn later, so it hid the input's
           right border when focused. Raise the focused/hovered control above its neighbours, square off the joined corners. */
        body.ncf-theme-net .input-group .form-control:focus, body.ncf-theme-net .input-group select:focus,
        body.ncf-theme-net .input-group .form-control:hover, body.ncf-theme-net .input-group select:hover { position:relative; z-index:4; border-color:var(--n-accent) !important; }
        body.ncf-theme-net .input-group-btn .btn:focus, body.ncf-theme-net .input-group-btn .btn:hover { position:relative; z-index:4; }
        body.ncf-theme-net .input-group .form-control:not(:last-child), body.ncf-theme-net .input-group select:not(:last-child) { border-top-right-radius:0 !important; border-bottom-right-radius:0 !important; }
        body.ncf-theme-net .input-group .form-control:not(:first-child), body.ncf-theme-net .input-group select:not(:first-child),
        body.ncf-theme-net .input-group-btn:not(:first-child) > .btn { border-top-left-radius:0 !important; border-bottom-left-radius:0 !important; }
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

    `,
    plainColors: `
        /* plain colours: the green seeders / red leechers numbers are inline styles on the site */
        body.ncf-plain-colors.ncf-plain-colors table.torrent-list td[style*="color: green"], body.ncf-plain-colors.ncf-plain-colors table.torrent-list td[style*="color:green"],
        body.ncf-plain-colors.ncf-plain-colors table.torrent-list td[style*="color: red"], body.ncf-plain-colors.ncf-plain-colors table.torrent-list td[style*="color:red"],
        body.ncf-plain-colors.ncf-plain-colors span[style*="color: green"], body.ncf-plain-colors.ncf-plain-colors span[style*="color:green"],
        body.ncf-plain-colors.ncf-plain-colors span[style*="color: red"], body.ncf-plain-colors.ncf-plain-colors span[style*="color:red"] {
            color: inherit !important; font-weight: inherit !important;
        }
    `,
};

Modules.filter = function (Core, GM_getValue, GM_setValue, GM_addValueChangeListener) {
    'use strict';

    const HOST = location.hostname;

    // Hide via our own class so we never touch inline styles other scripts/extensions use
    const style = document.createElement('style');
    style.textContent = Core.css.base + Core.css.layout + Core.css.theme + Core.css.plainColors;
    document.head.appendChild(style);

    // ---- settings ----
    // Simple settings are one table (see Core.defineSettings in the core file): S.v.<name> holds the value,
    // S.set(name, value) saves it, and backup export/import is generated from the same table.
    // Storage keys are unchanged from earlier versions, so existing settings and backup files keep working.
    const KEY_DISABLED = 'disabledCats:' + HOST; // ids are per-site, so the setting is too
    const KEY_TRACK = 'newTracking:' + HOST;      // per site
    const THEMES = ['default', 'net'];
    const NEW_MODES = ['off', 'highlight'];
    if (GM_getValue('newTorrentsMode') === 'only') GM_setValue('newTorrentsMode', 'highlight'); // the removed "only show new" choice
    const NAME_MODES = ['default', 'wrap', 'wide']; // site default (cut off) / wrap onto lines / one long line

    const S = Core.defineSettings(GM_getValue, GM_setValue, {
        keywords:    { key: 'hiddenKeywords',      type: 'lines', def: [] },            // hide titles matching these
        highlight:   { key: 'highlightKeywords',   type: 'lines', def: [] },            // tint titles matching these green
        wholeWords:  { key: 'keywordWholeWords',   type: 'bool',  def: false },         // plain lines match whole words only
        nameMode:    { key: 'nameMode',            type: 'enum',  values: NAME_MODES, def: 'default' },
        fullWidth:   { key: 'fullWidthPage',       type: 'bool',  def: false },
        time12:      { key: 'time12h',             type: 'bool',  def: false },
        theme:       { key: 'theme',               type: 'enum',  values: THEMES, def: 'default' },
        plainColors: { key: 'plainColors',         type: 'bool',  def: true },          // remove nyaa's own green/red colours
        newMode:     { key: 'newTorrentsMode',     type: 'enum',  values: NEW_MODES, def: 'off' },
    });

    // Known categories per site. Anything else found on a page is added automatically
    // (label read from the row's category icon) and is shown by default.
    const STATIC_CATEGORIES = {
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

    const KNOWN_HOSTS = ['nyaa.si'];
    const labels = Object.assign({}, STATIC_CATEGORIES); // grows as unknown categories are seen

    // We store what is HIDDEN, so a category we have never heard of is visible by default.
    function loadDisabled() {
        const saved = GM_getValue(KEY_DISABLED);
        if (Array.isArray(saved)) return saved;
        // v1.0 stored the *enabled* list (nyaa.si only). Convert it once.
        {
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
        return S.v.wholeWords
            ? new RegExp('(?<!' + WORD_CHAR + ')' + body + '(?!' + WORD_CHAR + ')', 'iu')
            : new RegExp(body, 'iu');
    }

    let matchers = [];
    let badLines = [];

    // A second list with the same rules: rows whose title matches are tinted green instead of hidden.
    let hlMatchers = [];
    let hlBadLines = [];

    function compileKeywords() {
        matchers = [];
        badLines = [];
        for (const line of S.v.keywords) {
            try { matchers.push(compileLine(line)); } catch (e) { badLines.push(line); }
        }
        hlMatchers = [];
        hlBadLines = [];
        for (const line of S.v.highlight) {
            try { hlMatchers.push(compileLine(line)); } catch (e) { hlBadLines.push(line); }
        }
    }
    compileKeywords();

    // ---- layout ----

    // Only touch the page layout on pages that list torrents
    function applyLayout() {
        const table = document.querySelector('table.torrent-list');
        const onListing = !!table;
        // Tag the page container that holds the table, so one-line mode can widen just that one
        const holder = table && table.closest('.container');
        if (holder && !holder.classList.contains('ncf-table-container')) holder.classList.add('ncf-table-container');
        document.body.classList.toggle('ncf-names-wrap', onListing && S.v.nameMode === 'wrap');
        document.body.classList.toggle('ncf-names-wide', onListing && S.v.nameMode === 'wide');
        document.body.classList.toggle('ncf-fullwidth', onListing && S.v.fullWidth);
        document.body.classList.toggle('ncf-new-highlight', onListing && S.v.newMode === 'highlight');
        document.body.classList.toggle('ncf-theme-net', S.v.theme === 'net'); // whole site, not only listings
        document.body.classList.toggle('ncf-plain-colors', S.v.plainColors);
        document.documentElement.classList.toggle('ncf-theme-root', S.v.theme === 'net');
    }

    // ---- plain colours ----
    // nyaa colours rows and panels by class: success = trusted (green), danger = remake (red), warning (yellow).
    // We swap that class for the neutral one, so whatever theme the site uses draws them like any other row,
    // and remember the original in a data attribute to put it back when the option is turned off.
    const COLOR_SWAPS = [
        { sel: 'table.torrent-list tbody tr', colors: ['success', 'danger', 'warning'], plain: 'default', data: 'ncf-row-class' },
        { sel: '.panel', colors: ['panel-success', 'panel-danger', 'panel-warning'], plain: 'panel-default', data: 'ncf-panel-class' },
    ];
    function applyPlainColors() {
        for (const sw of COLOR_SWAPS) {
            if (S.v.plainColors) {
                document.querySelectorAll(sw.sel).forEach(el => {
                    if (el.hasAttribute('data-' + sw.data)) return;
                    const c = sw.colors.find(x => el.classList.contains(x));
                    if (!c) return;
                    const added = !el.classList.contains(sw.plain);
                    el.classList.remove(c);
                    if (added) el.classList.add(sw.plain);
                    el.setAttribute('data-' + sw.data, c + (added ? '+' : ''));
                });
            } else {
                document.querySelectorAll('[data-' + sw.data + ']').forEach(el => {
                    const v = el.getAttribute('data-' + sw.data);
                    const added = v.endsWith('+');
                    if (added) el.classList.remove(sw.plain);
                    el.classList.add(added ? v.slice(0, -1) : v);
                    el.removeAttribute('data-' + sw.data);
                });
            }
        }
    }

    function saveLayout() {
        S.save('nameMode');
        S.save('fullWidth');
        applyLayout();
    }

    // ---- 12-hour times ----
    // nyaa prints "2026-10-10 16:39" (24-hour; view pages and comments add " UTC"). With the option on
    // we show "2026-10-10 4:39 PM" instead, and put the original text back when it is turned off.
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
            if (S.v.time12) {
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
        S.save('time12');
        applyTimeFormat();
    }

    // ---- new since you last pressed "Mark seen" ----
    // nyaa torrent ids only ever go up, so "new" simply means "an id above a baseline we remember"
    // (no clocks or time zones involved). The baseline moves up only when you press "Mark seen":
    // it then becomes the highest id you have had on screen. Nothing resets it by itself.
    let tracking = null;           // { seenMax, baseline, since }
    let trackedThisLoad = false;

    const isCount = v => typeof v === 'number' && isFinite(v) && v >= 0;
    const validTracking = t => !!t && typeof t === 'object' && isCount(t.seenMax) && isCount(t.baseline) && isCount(t.since);

    // Merge with what other tabs wrote, so an older tab can never move anything backwards
    function persistTracking() {
        const stored = GM_getValue(KEY_TRACK);
        if (validTracking(stored)) {
            if (stored.baseline > tracking.baseline) { tracking.baseline = stored.baseline; tracking.since = stored.since; }
            tracking.seenMax = Math.max(tracking.seenMax, stored.seenMax);
        }
        GM_setValue(KEY_TRACK, { seenMax: tracking.seenMax, baseline: tracking.baseline, since: tracking.since });
    }

    function updateTracking(maxId) {
        if (!trackedThisLoad) {
            trackedThisLoad = true;
            const saved = GM_getValue(KEY_TRACK);
            if (validTracking(saved)) {
                tracking = { seenMax: Math.max(saved.seenMax, maxId), baseline: saved.baseline, since: saved.since };
            } else {
                // first time on this site: start counting from what is on screen now
                tracking = { seenMax: maxId, baseline: maxId, since: Date.now() };
            }
            persistTracking();
        } else if (maxId > tracking.seenMax) {
            tracking.seenMax = maxId;
            persistTracking();
        }
    }

    function markAllSeen() {
        if (!tracking) return;
        tracking.baseline = tracking.seenMax;
        tracking.since = Date.now();
        persistTracking();
        applyFilter();
    }

    function formatWhen(ms) {
        const opts = { dateStyle: 'medium', timeStyle: 'short', hour12: S.v.time12 }; // follows the 12/24-hour option
        try { return new Date(ms).toLocaleString(undefined, opts); } catch (e) { return new Date(ms).toISOString(); }
    }

    let seenQuick = null;
    let lastNewCount = 0;
    function updateSeenQuick(newCount) {
        if (!seenQuick) return;
        seenQuick.textContent = newCount > 0 ? '✓ Mark seen (' + newCount + ' new)' : '✓ Mark seen';
        // nothing new on this page: nothing to mark (also stops a page with no new rows, such as a search,
        // from marking uploads seen that were never shown on it)
        seenQuick.disabled = !tracking || newCount === 0;
        seenQuick.title = newCount > 0
            ? 'Treat everything on the site so far as seen; only torrents uploaded after this get the green mark'
            : 'Nothing new on this page';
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
        // the link's title attribute is the original release name, so keyword rules keep matching
        // the same text when the English Titles feature rewrites the visible text
        return link ? (link.getAttribute('title') || link.textContent) : '';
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
        applyPlainColors();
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
            if (isNew && !hiddenByCat && !hiddenByKeyword) newCount++;
            row.classList.toggle('ncf-new', isNew);
            const shown = (titleLink(row) || {}).textContent || ''; // also the visible text, so English titles can be matched
            row.classList.toggle('ncf-hl', hlMatchers.length > 0 && hlMatchers.some(re => re.test(title) || re.test(shown)));
            row.classList.toggle('ncf-hidden', hiddenByCat || hiddenByKeyword);
        });
        lastNewCount = newCount;
        showNewStatus(newCount);
    }

    function save() {
        GM_setValue(KEY_DISABLED, disabled);
        applyFilter();
    }

    function saveKeywords() {
        S.save('keywords');
        S.save('highlight');
        S.save('wholeWords');
        compileKeywords();
        showKeywordErrors();
        applyFilter();
    }

    // ---- backup: export / import ----------------------------------------
    const APP_ID = 'nyaa-category-filter';

    function collectSettings() {
        const data = Object.assign(S.collect(), { [KEY_DISABLED]: disabled });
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
            const simple = S.importKey(key, value); // keywords, highlight, layout, theme, ... (see the settings table)
            if (simple !== undefined) {
                ok = simple;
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

    // ---- panel (built only on pages that list torrents) ----
    let panel = null;
    let list = null;
    let kwBox = null;
    let wholeBox = null;
    let kwError = null;
    let hlBox = null;
    let hlError = null;
    let backupMsg = null;
    let nameSelect = null;
    let fullBox = null;
    let timeBox = null;
    let plainBox = null;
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
        if (hlError) hlError.textContent = hlBadLines.length ? 'Ignored invalid regex: ' + hlBadLines.join('  ') : '';
    }

    // Push the in-memory state back into the panel controls (after an import)
    function syncPanel() {
        if (kwBox) kwBox.value = S.v.keywords.join('\n');
        if (hlBox) hlBox.value = S.v.highlight.join('\n');
        if (wholeBox) wholeBox.checked = S.v.wholeWords;
        if (nameSelect) nameSelect.value = S.v.nameMode;
        if (fullBox) fullBox.checked = S.v.fullWidth;
        if (timeBox) timeBox.checked = S.v.time12;
        if (themeSelect) themeSelect.value = S.v.theme;
        if (plainBox) plainBox.checked = S.v.plainColors;
        if (newSelect) newSelect.value = S.v.newMode;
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

    // The gear (settings) and the "Mark seen" shortcut, placed in nyaa's top bar just left of the search
    // controls. Mark seen only means something on a torrent list, so other pages get the gear alone.
    // Everything else is in the settings window (Alt+M, "Filter & display" tab).
    // There is no fallback position: if the top bar is not showing yet (its styles can still be loading when this
    // script runs) we wait for it, and if it never shows up a warning is written to the browser console.
    // nyaa has two search forms in the bar (one for narrow screens, hidden on a wide one): use the one that is showing
    const navForm = () => [...document.querySelectorAll('.navbar form.navbar-form')].find(f => f.getClientRects().length > 0) || null;

    function placePanel(form) {
        panel.classList.add('ncf-in-nav');
        // keep the search form exactly where it was: bootstrap's margin rules depend on what follows it
        if (!form.dataset.ncfMargin) { form.dataset.ncfMargin = '1'; form.style.marginRight = getComputedStyle(form).marginRight; }
        form.after(panel); // floated right, so it ends up on the left of the (also right-floated) search form
    }

    // Wait (up to 8 s) for the top bar's search form to be showing, then build the buttons
    let waitingForBar = false;
    function waitForBar() {
        if (waitingForBar) return;
        waitingForBar = true;
        const started = Date.now();
        const tick = () => {
            if (navForm()) { waitingForBar = false; ensurePanel(); return; }
            if (Date.now() - started > 8000) {
                console.warn('[Nyaa Toolkit] could not find the search form in the top bar, so the gear and Mark seen buttons are not shown. Settings still open with Alt+M.');
                return; // a later page change will look again
            }
            setTimeout(tick, 150);
        };
        tick();
    }

    function ensurePanel() {
        const form = navForm();
        if (!form) { waitForBar(); return; }
        if (panel) {
            if (!panel.isConnected || panel.previousElementSibling !== form) placePanel(form); // dropped, or the bar was rebuilt
            return;
        }
        const onListing = !!document.querySelector('table.torrent-list');
        if (!onListing && !navForm()) return; // nowhere sensible to put just a gear

        panel = document.createElement('div');
        panel.className = 'ncf-panel';
        panel.style.display = 'flex';
        panel.style.alignItems = 'center';
        // the gear is attached to the left of "Mark seen" and opens the settings window (same as Alt+M)
        const gearBtn = document.createElement('button');
        gearBtn.className = 'ncf-gear';
        gearBtn.textContent = '\u2699';
        gearBtn.title = 'Nyaa Toolkit settings (Alt+M)';
        gearBtn.setAttribute('aria-label', 'Nyaa Toolkit settings');
        gearBtn.onclick = () => Core.settings.open();
        if (onListing) {
            seenQuick = document.createElement('button');
            seenQuick.className = 'ncf-seen-quick';
            seenQuick.title = 'Treat everything on the site so far as seen; only torrents uploaded after this get the green mark';
            seenQuick.onclick = () => markAllSeen();
            gearBtn.style.cssText = 'border-top-right-radius:0;border-bottom-right-radius:0;margin-right:-1px;';
            seenQuick.style.cssText = 'border-top-left-radius:0;border-bottom-left-radius:0;';
            panel.append(gearBtn, seenQuick);
        } else {
            gearBtn.classList.add('ncf-alone');
            panel.append(gearBtn);
        }
        placePanel(form);
        updateSeenQuick(lastNewCount);
    }

    // The "Filter & display" tab of the settings window
    function renderFilterTab(container) {
        const content = container;
        const heading = (text, first) => {
            const d = document.createElement('div');
            d.textContent = text;
            d.style.cssText = (first ? 'margin-top:0;' : 'margin-top:14px;') + 'font-weight:bold;';
            return d;
        };

        content.appendChild(heading('Categories to show:', true));
        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'margin:6px 0;';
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
        const kwLabel = heading('Hide titles matching (one per line):');
        kwBox = document.createElement('textarea');
        kwBox.rows = 5;
        kwBox.style.cssText = 'width:100%;box-sizing:border-box;margin-top:4px;';
        kwBox.value = S.v.keywords.join('\n');
        kwBox.oninput = () => {
            S.v.keywords = S.asLines(kwBox.value.split('\n'));
            saveKeywords();
        };

        const wholeLabel = document.createElement('label');
        wholeLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        wholeBox = document.createElement('input');
        wholeBox.type = 'checkbox';
        wholeBox.checked = S.v.wholeWords;
        wholeBox.style.marginRight = '6px';
        wholeBox.onchange = () => {
            S.v.wholeWords = wholeBox.checked;
            saveKeywords();
        };
        wholeLabel.append(wholeBox, 'Whole words only (plain lines, both lists)');

        const hint = document.createElement('div');
        hint.className = 'ncf-note';
        hint.textContent = 'Plain text matches anywhere in the title, ignoring case. Wrap a line in /slashes/ for a regex, e.g. /\\b(cam|hdts)\\b/';

        kwError = document.createElement('div');
        kwError.className = 'ncf-error';
        showKeywordErrors();

        content.append(kwLabel, kwBox, wholeLabel, hint, kwError);

        // highlight list: same rules as above, but matching rows are tinted green instead of hidden
        const hlLabel = heading('Highlight titles matching in green (one per line):');
        hlBox = document.createElement('textarea');
        hlBox.rows = 4;
        hlBox.style.cssText = 'width:100%;box-sizing:border-box;margin-top:4px;';
        hlBox.value = S.v.highlight.join('\n');
        hlBox.oninput = () => {
            S.v.highlight = S.asLines(hlBox.value.split('\n'));
            saveKeywords();
        };
        const hlHint = document.createElement('div');
        hlHint.className = 'ncf-note';
        hlHint.textContent = 'Same rules as the hide list. A title that matches both lists is hidden.';
        hlError = document.createElement('div');
        hlError.className = 'ncf-error';
        showKeywordErrors();
        content.append(hlLabel, hlBox, hlHint, hlError);

        // layout
        const layoutLabel = heading('Display:');
        nameSelect = document.createElement('select');
        [['default', 'Default (long names are cut off)'], ['wrap', 'Show full names, wrapped'], ['wide', 'Show full names, one line (page grows as needed)']]
            .forEach(([value, text]) => {
                const o = document.createElement('option');
                o.value = value;
                o.textContent = text;
                nameSelect.appendChild(o);
            });
        nameSelect.value = S.v.nameMode;
        nameSelect.style.marginTop = '4px';
        nameSelect.onchange = () => {
            S.v.nameMode = nameSelect.value;
            saveLayout();
        };
        const fullLabel = document.createElement('label');
        fullLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        fullBox = document.createElement('input');
        fullBox.type = 'checkbox';
        fullBox.checked = S.v.fullWidth;
        fullBox.style.marginRight = '6px';
        fullBox.onchange = () => {
            S.v.fullWidth = fullBox.checked;
            saveLayout();
        };
        fullLabel.append(fullBox, 'Use the full page width');
        const timeLabel = document.createElement('label');
        timeLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        timeBox = document.createElement('input');
        timeBox.type = 'checkbox';
        timeBox.checked = S.v.time12;
        timeBox.style.marginRight = '6px';
        timeBox.onchange = () => {
            S.v.time12 = timeBox.checked;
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
        themeSelect.value = S.v.theme;
        themeSelect.style.cssText = 'display:block;margin-top:4px;';
        themeSelect.onchange = () => {
            S.set('theme', themeSelect.value);
            applyLayout();
        };
        nameSelect.style.display = 'block';
        const plainLabel = document.createElement('label');
        plainLabel.style.cssText = 'display:block;margin-top:4px;cursor:pointer;';
        plainBox = document.createElement('input');
        plainBox.type = 'checkbox';
        plainBox.checked = S.v.plainColors;
        plainBox.style.marginRight = '6px';
        plainBox.onchange = () => {
            S.set('plainColors', plainBox.checked);
            applyLayout();
            applyPlainColors();
        };
        plainLabel.append(plainBox, "Remove nyaa's own colors (green trusted / red remake rows and panels, green seeders and red leechers)");
        content.append(layoutLabel, nameSelect, fullLabel, timeLabel, plainLabel, themeSelect);

        // new since the last "Mark seen"
        const newLabel = heading('New torrents:');
        newSelect = document.createElement('select');
        [['off', 'Show everything'], ['highlight', 'Mark new since I last pressed Mark seen']]
            .forEach(([value, text]) => {
                const o = document.createElement('option');
                o.value = value;
                o.textContent = text;
                newSelect.appendChild(o);
            });
        newSelect.value = S.v.newMode;
        newSelect.style.cssText = 'display:block;margin-top:4px;';
        newSelect.onchange = () => {
            S.set('newMode', newSelect.value);
            applyFilter();
        };
        newStatus = document.createElement('div');
        newStatus.className = 'ncf-note';
        const newNote = document.createElement('div');
        newNote.className = 'ncf-note';
        newNote.textContent = 'New means uploaded after the last time you pressed "Mark seen" (the button at the bottom right of a listing). Nothing resets it automatically.';
        content.append(newLabel, newSelect, newStatus, newNote);
        showNewStatus(lastNewCount);

        // the controls disappear with the window: forget them so nothing writes into detached elements
        return () => {
            list = kwBox = wholeBox = kwError = hlBox = hlError = nameSelect = fullBox = timeBox = plainBox = themeSelect = newSelect = newStatus = null;
        };
    }

    Core.settings.addTab({ id: 'filter', label: 'Filter & display', order: 10, render: renderFilterTab });

    Core.backup.register('filter', { collect: collectSettings, apply: applyImported });
    applyFilter();

    // Re-apply whenever anything on the page changes (another script/extension rebuilding or replacing
    // the table, a new page of results, ...). Shared observer, see Core.onDomChange. Our own filtering
    // only toggles a class, so this cannot loop.
    Core.onDomChange(applyFilter);
};

Modules.send = function (Core, GM_getValue, GM_setValue, GM_addValueChangeListener) {
    'use strict';

    /* =====================================================================
     * 1. HTTP LAYER – the only place that talks to GM_xmlhttpRequest
     * ===================================================================== */

    const Http = {
        request(opts) {
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    timeout: 15000,
                    ...opts,
                    onload: resolve,
                    onerror: e => reject(new Error('Could not reach the Web UI – check the address/port and that the client is running.' +
                        (e && e.error ? ' (' + e.error + ')' : ''))),
                    ontimeout: () => reject(new Error('Timed out talking to the Web UI.')),
                });
            });
        },

        // First value of a response header, or null
        header(resp, name) {
            const m = new RegExp('^' + name + ':[ \\t]*(.+)$', 'im').exec(resp.responseHeaders || '');
            return m ? m[1].trim() : null;
        },

        json(resp, who, hint) {
            try {
                return JSON.parse(resp.responseText);
            } catch (e) {
                throw new Error(who + ': unexpected response' + (hint ? ' (' + hint + ')' : '') + '.');
            }
        },

        // Throws the same wording for every client when the status isn't 200
        expectOk(resp, who) {
            if (resp.status !== 200) throw new Error(who + ': HTTP ' + resp.status + ' (is the address right?)');
            return resp;
        },

        basicAuth(user, pass) {
            return 'Basic ' + btoa(unescape(encodeURIComponent(user + ':' + pass)));
        },

        // The torrent's .torrent file from nyaa (as an ArrayBuffer), or null if it can't be had. A .torrent already
        // holds the file list and piece info, so the client can start at once instead of asking peers for it
        // (a magnet link only holds the hash). Never throws: the caller falls back to the magnet link.
        // Returns { buf, name } where name is the file name nyaa gives the download (or '' if it gives none).
        async getTorrent(url) {
            try {
                if (!url || new URL(url).origin !== location.origin) return null;
                const r = await Http.request({ method: 'GET', url, responseType: 'arraybuffer', timeout: 20000 });
                const buf = r.response;
                if (r.status !== 200 || !buf || !buf.byteLength || buf.byteLength > 5e6) return null;
                if (new Uint8Array(buf)[0] !== 0x64) return null; // a .torrent starts with "d" (bencoded dictionary)
                let name = '';
                const h = r.responseHeaders || '';
                const star = /content-disposition:[^\r\n]*filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/i.exec(h);
                const plain = /content-disposition:[^\r\n]*filename\s*=\s*"?([^";\r\n]+)"?/i.exec(h);
                try { name = star ? decodeURIComponent(star[1].trim()) : plain ? plain[1].trim() : ''; } catch (e) { name = plain ? plain[1].trim() : ''; }
                return { buf, name };
            } catch (e) {
                return null;
            }
        },

        // A safe file name for the upload: the title on the site, else the download's own name, always ending in .torrent
        torrentFileName(title, name) {
            let n = String(title || name || 'nyaa').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
            n = n.replace(/\.torrent$/i, '').slice(0, 150).trim() || 'nyaa';
            return n + '.torrent';
        },

        // ArrayBuffer -> base64 text
        base64(buf) {
            const u = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
            return btoa(bin);
        },

        // multipart/form-data body with text fields and one file, built by hand so the bytes are sent exactly as given
        multipart(fields, fileField, fileName, fileBuf) {
            const boundary = '----NyaaToolkit' + Math.random().toString(16).slice(2) + Date.now().toString(16);
            const enc = new TextEncoder();
            const parts = [];
            Object.entries(fields).forEach(([k, v]) => {
                parts.push(enc.encode('--' + boundary + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n'), enc.encode(String(v)), enc.encode('\r\n'));
            });
            parts.push(enc.encode('--' + boundary + '\r\nContent-Disposition: form-data; name="' + fileField + '"; filename="' + fileName +
                '"\r\nContent-Type: application/x-bittorrent\r\n\r\n'), new Uint8Array(fileBuf), enc.encode('\r\n--' + boundary + '--\r\n'));
            return { data: new Blob(parts), contentType: 'multipart/form-data; boundary=' + boundary };
        },
    };

    /* =====================================================================
     * 2. SETTINGS
     * ===================================================================== */

    // The four connection settings are one table (see Core.defineSettings); the client list is read
    // lazily because Clients is defined further down.
    const Connection = Core.defineSettings(GM_getValue, GM_setValue, {
        client:   { key: 'client',   type: 'enum',   values: () => Object.keys(Clients.all), def: 'qbittorrent' },
        url:      { key: 'url',      type: 'string', maxLength: 500, def: '' },
        username: { key: 'username', type: 'string', maxLength: 200, def: '' },
        password: { key: 'password', type: 'string', maxLength: 500, def: '' },
    }, { lazy: true });

    const Config = {
        get() {
            Connection.reload(); // storage is the truth: another tab may have changed it
            return Object.assign({}, Connection.v);
        },
        set(c) {
            ['client', 'url', 'username', 'password'].forEach(k => Connection.set(k, c[k]));
            Clients.resetAll();
        },
    };

    function baseUrl(cfg) {
        let u = (cfg.url || '').trim();
        if (!u) throw new Error('Set the Web UI address first (Alt+M, Torrent client tab).');
        if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
        u = u.replace(/\/+$/, '');
        const strip = Clients.all[cfg.client].stripPath;
        return strip ? u.replace(strip, '') : u;
    }

    /* =====================================================================
     * 3. CLIENT ADAPTERS
     *
     * Every client is a factory returning the same shape:
     *   name, port, hasUser, stripPath   – metadata for the settings dialog / URL cleanup
     *   reset()                          – forget the login/session (settings changed)
     *   lists(cfg)  -> { categories[], tags[], categoryLabel, tagsLabel, pathLabel }
     *   add(cfg, magnet, { category, tags[], path, paused, torrent, torrentName })   torrent = the .torrent file (ArrayBuffer) when we
     *                                       have it, and then it is used instead of the magnet link
     * Session state lives inside each factory's closure, not in shared globals.
     * Errors thrown by add() may carry `duplicate = true` (already in the client).
     * ===================================================================== */

    // ---- qBittorrent (WebUI API v2) --------------------------------------
    function qbittorrent() {
        const who = 'qBittorrent';
        let loggedIn = false;
        let cookie = null;

        async function login(cfg) {
            const base = baseUrl(cfg);
            const r = await Http.request({
                method: 'POST',
                url: base + '/api/v2/auth/login',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: base, Origin: base },
                data: new URLSearchParams({ username: cfg.username, password: cfg.password }).toString(),
            });
            if (r.status === 403) throw new Error(who + ': IP temporarily banned after failed logins.');
            if (r.status !== 200 || !/^ok/i.test((r.responseText || '').trim())) {
                throw new Error(who + ': login failed – check username/password.');
            }
            const m = /set-cookie:\s*([^=\s]*SID[^=\s]*)=([^;\s]+)/i.exec(r.responseHeaders || '');
            cookie = m ? m[1] + '=' + m[2] : null;
            loggedIn = true;
        }

        async function req(cfg, path, o = {}, retry = true) {
            const base = baseUrl(cfg);
            const hasAuth = !!(cfg.username || cfg.password);
            if (!loggedIn && hasAuth) await login(cfg);
            const d = {
                method: o.method || 'GET',
                url: base + path,
                headers: { Referer: base, Origin: base, ...(o.headers || {}) },
                data: o.data,
            };
            if (cookie) d.cookie = cookie;
            const r = await Http.request(d);
            if (r.status === 403) {
                if (retry && hasAuth) { loggedIn = false; return req(cfg, path, o, false); }
                throw new Error(who + ': access denied – set username/password in settings.');
            }
            return Http.expectOk(r, who);
        }

        return {
            name: 'qBittorrent', port: 8080, hasUser: true, stripPath: null,

            reset() { loggedIn = false; cookie = null; },

            async lists(cfg) {
                const c = await req(cfg, '/api/v2/torrents/categories');
                const t = await req(cfg, '/api/v2/torrents/tags');
                const byName = (a, b) => a.localeCompare(b);
                return {
                    categories: Object.keys(Http.json(c, who)).sort(byName),
                    tags: Http.json(t, who).sort(byName),
                    categoryLabel: 'Category',
                    tagsLabel: 'Tags',
                    pathLabel: 'Save path (optional)',
                };
            },

            async add(cfg, magnet, o) {
                const f = {};
                if (!o.torrent) f.urls = magnet;
                else if (o.title) f.rename = o.title; // list name = the site's title (the file's own name stays on disk)
                if (o.category) f.category = o.category;
                if (o.tags.length) f.tags = o.tags.join(',');
                if (o.path) f.savepath = o.path;
                if (o.paused) { f.paused = 'true'; f.stopped = 'true'; }
                let data, headers;
                if (o.torrent) {
                    const mp = Http.multipart(f, 'torrents', o.torrentName, o.torrent);
                    data = mp.data;
                    headers = { 'Content-Type': mp.contentType };
                } else {
                    data = new FormData();
                    Object.entries(f).forEach(([k, v]) => data.append(k, v));
                }
                const r = await req(cfg, '/api/v2/torrents/add', { method: 'POST', data, headers });
                if (!/^ok/i.test((r.responseText || '').trim())) {
                    throw new Error(who + ' rejected it (already added, or invalid link).');
                }
            },
        };
    }

    // ---- Transmission (RPC): "category" = download folder, "tags" = labels ---
    function transmission() {
        const who = 'Transmission';
        let session = null;

        async function rpc(cfg, method, args) {
            const url = baseUrl(cfg) + '/transmission/rpc';
            const send = () => {
                const headers = { 'Content-Type': 'application/json' };
                if (cfg.username || cfg.password) headers.Authorization = Http.basicAuth(cfg.username, cfg.password);
                if (session) headers['X-Transmission-Session-Id'] = session;
                return Http.request({ method: 'POST', url, headers, data: JSON.stringify({ method, arguments: args }) });
            };
            let r = await send();
            if (r.status === 409) { // first call: server hands us a session id
                session = Http.header(r, 'x-transmission-session-id');
                if (!session) throw new Error(who + ': could not obtain a session id.');
                r = await send();
            }
            if (r.status === 401) throw new Error(who + ': authentication failed – check username/password.');
            Http.expectOk(r, who);
            const j = Http.json(r, who);
            if (j.result !== 'success') throw new Error(who + ': ' + j.result);
            return j.arguments || {};
        }

        return {
            name: 'Transmission', port: 9091, hasUser: true, stripPath: /\/transmission(\/.*)?$/i,

            reset() { session = null; },

            async lists(cfg) {
                const s = await rpc(cfg, 'session-get', { fields: ['download-dir'] });
                const t = await rpc(cfg, 'torrent-get', { fields: ['downloadDir', 'labels'] });
                const dirs = new Set();
                if (s['download-dir']) dirs.add(s['download-dir']);
                const labels = new Set();
                (t.torrents || []).forEach(x => {
                    if (x.downloadDir) dirs.add(x.downloadDir);
                    (x.labels || []).forEach(l => labels.add(l));
                });
                return {
                    categories: [...dirs],
                    tags: [...labels].sort((a, b) => a.localeCompare(b)),
                    categoryLabel: 'Download folder',
                    tagsLabel: 'Labels',
                    pathLabel: null,
                };
            },

            async add(cfg, magnet, o) {
                const a = { paused: !!o.paused };
                if (o.torrent) a.metainfo = Http.base64(o.torrent); else a.filename = magnet;
                if (o.category) a['download-dir'] = o.category;
                if (o.tags.length) a.labels = o.tags;
                const res = await rpc(cfg, 'torrent-add', a);
                if (res['torrent-duplicate']) {
                    const err = new Error(who + ': that torrent is already added.');
                    err.duplicate = true;
                    throw err;
                }
            },
        };
    }

    // ---- Deluge (Web UI JSON-RPC): "category" = Label plugin label, no tags ---
    function deluge() {
        const who = 'Deluge';
        let ready = false;
        let rpcId = 0;

        async function call(cfg, method, params = []) {
            const r = await Http.request({
                method: 'POST',
                url: baseUrl(cfg) + '/json',
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify({ method, params, id: ++rpcId }),
            });
            Http.expectOk(r, who);
            const j = Http.json(r, who, 'is this the Deluge Web UI?');
            if (j.error) {
                if (/not authenticated/i.test(j.error.message || '')) ready = false;
                throw new Error(who + ': ' + (j.error.message || 'error'));
            }
            return j.result;
        }

        async function ensure(cfg) {
            if (ready) return;
            let ok = false;
            try { ok = await call(cfg, 'auth.check_session'); } catch (e) { /* not logged in yet */ }
            if (!ok) {
                const logged = await call(cfg, 'auth.login', [cfg.password]);
                if (!logged) throw new Error(who + ': wrong password.');
            }
            if (!(await call(cfg, 'web.connected'))) {
                const hosts = await call(cfg, 'web.get_hosts');
                if (!hosts || !hosts.length) throw new Error(who + ': the Web UI has no daemon configured.');
                await call(cfg, 'web.connect', [hosts[0][0]]);
            }
            ready = true;
        }

        return {
            name: 'Deluge', port: 8112, hasUser: false, stripPath: /\/json$/i,

            reset() { ready = false; },

            async lists(cfg) {
                await ensure(cfg);
                let labels = [];
                try { labels = await call(cfg, 'label.get_labels'); } catch (e) { /* Label plugin off */ }
                return {
                    categories: labels,
                    tags: [],
                    categoryLabel: 'Label',
                    tagsLabel: null,
                    pathLabel: 'Download location (optional)',
                };
            },

            async add(cfg, magnet, o) {
                await ensure(cfg);
                const opts = { add_paused: !!o.paused };
                if (o.path) opts.download_location = o.path;
                const id = o.torrent
                    ? await call(cfg, 'core.add_torrent_file', [o.torrentName, Http.base64(o.torrent), opts])
                    : await call(cfg, 'core.add_torrent_magnet', [magnet, opts]);
                if (!id) throw new Error(who + ': not added (duplicate or invalid link?).');
                if (o.category) {
                    try { await call(cfg, 'label.set_torrent', [id, o.category]); }
                    catch (e) { throw new Error('Added, but setting the label failed: ' + e.message); }
                }
            },
        };
    }

    const Clients = {
        all: { qbittorrent: qbittorrent(), transmission: transmission(), deluge: deluge() },
        resetAll() {
            Object.values(Clients.all).forEach(c => c.reset());
            ListCache.clear();
        },
    };

    // Category/tag lists are cached briefly so opening several dialogs in a row stays snappy
    const ListCache = {
        key: '', time: 0, data: null,
        clear() { ListCache.key = ''; ListCache.time = 0; ListCache.data = null; },
        async get(cfg) {
            const key = cfg.client + '|' + cfg.url;
            if (ListCache.key === key && ListCache.data && Date.now() - ListCache.time < 30000) return ListCache.data;
            const data = await Clients.all[cfg.client].lists(cfg);
            ListCache.key = key; ListCache.time = Date.now(); ListCache.data = data;
            return data;
        },
    };

    /* =====================================================================
     * 4. SENT HISTORY – remembers which torrents you already sent
     * ===================================================================== */

    const Sent = {
        KEY: 'sentTorrents',
        MAX: 3000,

        load() {
            const v = GM_getValue(Sent.KEY, {});
            return v && typeof v === 'object' ? v : {};
        },

        // Torrents are identified by their info-hash (falls back to the whole magnet link)
        hash(magnet) {
            const m = /xt=urn:btih:([a-z0-9]+)/i.exec(magnet);
            return m ? m[1].toLowerCase() : magnet;
        },

        save(all) {
            const keys = Object.keys(all);
            if (keys.length > Sent.MAX) { // drop the oldest entries
                keys.sort((a, b) => all[a].t - all[b].t).slice(0, keys.length - Sent.MAX).forEach(k => delete all[k]);
            }
            GM_setValue(Sent.KEY, all);
        },

        mark(magnet, clientKey) {
            const all = Sent.load();
            all[Sent.hash(magnet)] = { t: Date.now(), c: clientKey };
            Sent.save(all);
        },
    };

    /* =====================================================================
     * 4b. BACKUP – export / import of settings as a JSON file
     * ===================================================================== */

    const Backup = {
        APP: 'nyaa-send-to-client',

        // The password and the sent history are opt-in when exporting
        collect({ password, history }) {
            const cfg = Config.get();
            const data = Connection.collect(); // client, url, username, password
            if (!password) delete data.password; // the password is opt-in
            Object.keys(Clients.all).forEach(k => {
                ['lastCat_', 'lastTags_'].forEach(prefix => {
                    const v = GM_getValue(prefix + k);
                    if (typeof v === 'string') data[prefix + k] = v;
                });
            });
            if (history) data[Sent.KEY] = Sent.load();
            return data;
        },

        isStringArrayJson(text) {
            try {
                const v = JSON.parse(text);
                return Array.isArray(v) && v.length <= 200 && v.every(x => typeof x === 'string' && x.length <= 200);
            } catch (e) { return false; }
        },

        // Sent history is merged (newest timestamp wins) rather than replaced
        mergeSent(incoming) {
            if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return false;
            const all = Sent.load();
            for (const [hash, e] of Object.entries(incoming)) {
                if (hash === '__proto__' || hash.length > 2000) continue;
                if (!e || typeof e.t !== 'number' || !isFinite(e.t) || typeof e.c !== 'string' || e.c.length > 30) continue;
                if (!all[hash] || all[hash].t < e.t) all[hash] = { t: e.t, c: e.c };
            }
            Sent.save(all);
            return true;
        },

        // The file is untrusted input: only known keys with the right shape are accepted.
        apply(settings) {
            const clients = Object.keys(Clients.all);
            const str = (v, max) => typeof v === 'string' && v.length <= max;
            let applied = 0, ignored = 0;
            for (const [key, value] of Object.entries(settings)) {
                let ok = false;
                const conn = Connection.importKey(key, value); // client, url, username, password
                if (conn !== undefined) { if (conn) applied++; else ignored++; continue; }
                if (key.startsWith('lastCat_') && clients.includes(key.slice(8))) ok = str(value, 500);
                else if (key.startsWith('lastTags_') && clients.includes(key.slice(9))) ok = str(value, 20000) && Backup.isStringArrayJson(value);
                else if (key === Sent.KEY) { ok = Backup.mergeSent(value); if (ok) { applied++; continue; } }
                if (ok) { GM_setValue(key, value); applied++; } else { ignored++; }
            }
            Clients.resetAll();
            refreshSent();
            return { applied, ignored };
        },
    };

    // Single path for every send, so the sent indicator can never be skipped
    async function sendMagnet(cfg, magnet, o, torrentUrl) {
        const got = await Http.getTorrent(torrentUrl); // null -> the client gets the magnet link instead
        const torrent = got ? got.buf : null;
        const torrentName = got ? Http.torrentFileName(o.title, got.name) : '';
        try {
            await Clients.all[cfg.client].add(cfg, magnet, { ...o, torrent, torrentName });
        } catch (e) {
            if (e.duplicate) { Sent.mark(magnet, cfg.client); refreshSent(); }
            throw e;
        }
        Sent.mark(magnet, cfg.client);
        refreshSent();
    }

    /* =====================================================================
     * 5. UI
     * ===================================================================== */

    // Palette shared by all modules (Core.PALETTE)
    const PALETTE = Core.PALETTE;

    const style = document.createElement('style');
    style.textContent = `
        .nsc-dialog,.nsc-toast{${PALETTE}}
        .nsc-overlay{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:center;justify-content:center}
        .nsc-dialog{background:var(--n-surface);color:var(--n-text);border:1px solid var(--n-border);border-radius:10px;padding:16px 18px;width:min(460px,92vw);max-height:90vh;overflow:auto;font:14px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.6);color-scheme:dark}
        .nsc-dialog:focus{outline:none}
        .nsc-embedded{width:auto;max-height:none;overflow:visible;border:0;box-shadow:none;background:transparent;padding:0}
        .nsc-dialog :focus-visible{outline:2px solid var(--n-accent);outline-offset:1px}
        .nsc-dialog input[type=text],.nsc-dialog input[type=password],.nsc-dialog select{background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-radius:6px}
        .nsc-dialog input[type=text]:focus,.nsc-dialog input[type=password]:focus,.nsc-dialog select:focus{border-color:var(--n-accent)}
        .nsc-dialog input[type=checkbox]{accent-color:var(--n-accent)}
        .nsc-dialog input::placeholder{color:var(--n-muted)}
        .nsc-dialog select option{background:var(--n-surface2);color:var(--n-text)}
        .nsc-dialog button{background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-radius:6px}
        .nsc-dialog button:hover:not(:disabled){border-color:var(--n-accent)}
        .nsc-dialog button:disabled{opacity:.5;cursor:default}
        .nsc-dialog h3{margin:0 0 8px;font-size:16px}
        .nsc-dialog label{display:block;margin-top:10px;font-weight:bold}
        .nsc-dialog input[type=text],.nsc-dialog input[type=password],.nsc-dialog select{width:100%;box-sizing:border-box;padding:5px;margin-top:3px}
        .nsc-tags{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:4px;max-height:140px;overflow:auto}
        .nsc-dialog .nsc-tags label,.nsc-dialog label.nsc-inline{display:inline-flex;align-items:center;gap:4px;margin-top:0;font-weight:normal}
        .nsc-buttons{margin-top:14px;text-align:right}
        .nsc-buttons button{margin-left:6px;padding:5px 12px;cursor:pointer}
        .nsc-msg{margin-top:8px;font-size:12px;word-break:break-word;color:var(--n-muted)}
        .nsc-toast{position:fixed;top:12px;right:12px;z-index:100001;padding:8px 14px;border-radius:8px;background:var(--n-surface2);color:var(--n-text);border:1px solid var(--n-border);border-left:4px solid var(--n-green);font:13px sans-serif;max-width:360px;box-shadow:0 2px 8px rgba(0,0,0,.4);word-break:break-word}
        .nsc-toast.nsc-err{border-left-color:var(--n-red)}
        .nsc-send{cursor:pointer}
        .nsc-send.nsc-sent{color:#3fb950}
        .nsc-send.nsc-busy{opacity:.4;pointer-events:none}
    `;
    document.head.appendChild(style);

    function el(tag, props = {}, ...kids) {
        const n = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (k === 'style') n.style.cssText = v; else n[k] = v;
        }
        kids.forEach(k => n.append(k));
        return n;
    }

    function toast(msg, ok) {
        const t = el('div', { className: 'nsc-toast' + (ok ? '' : ' nsc-err'), textContent: msg });
        document.body.appendChild(t);
        setTimeout(() => t.remove(), 4500);
    }

    // ---- modal: Escape closes, Tab stays inside, Enter submits, focus is restored ----
    let activeModal = null;

    function showModal(dlg, ariaLabel) {
        if (activeModal) activeModal.close();
        const previous = document.activeElement;
        const overlay = el('div', { className: 'nsc-overlay' }, dlg);
        dlg.setAttribute('role', 'dialog');
        dlg.setAttribute('aria-modal', 'true');
        dlg.setAttribute('aria-label', ariaLabel);
        dlg.tabIndex = -1;
        let primary = null;

        function focusables() {
            return [...dlg.querySelectorAll('a[href],button,input,select,textarea')]
                .filter(n => !n.disabled && getComputedStyle(n).display !== 'none');
        }

        function onKey(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                modal.close();
            } else if (e.key === 'Tab') {
                const f = focusables();
                if (!f.length) { e.preventDefault(); dlg.focus(); return; }
                const first = f[0], last = f[f.length - 1], cur = document.activeElement;
                if (e.shiftKey && (cur === first || cur === dlg || !dlg.contains(cur))) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && (cur === last || !dlg.contains(cur))) { e.preventDefault(); first.focus(); }
            } else if (e.key === 'Enter' && primary && !primary.disabled) {
                const t = e.target;
                if (t && t.tagName === 'INPUT' && (t.type === 'text' || t.type === 'password')) {
                    e.preventDefault();
                    primary.click();
                }
            }
        }

        const modal = {
            closed: false,
            setPrimary(btn) { primary = btn; },
            focusFirst() { (focusables()[0] || dlg).focus(); },
            close() {
                if (modal.closed) return;
                modal.closed = true;
                document.removeEventListener('keydown', onKey, true);
                overlay.remove();
                if (activeModal === modal) activeModal = null;
                if (previous && previous.focus) previous.focus();
            },
        };

        overlay.addEventListener('mousedown', e => { if (e.target === overlay) modal.close(); });
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(overlay);
        dlg.focus();
        activeModal = modal;
        return modal;
    }

    // ---- send dialog ----
    async function openSendDialog(title, magnet, torrentUrl) {
        const cfg = Config.get();
        const client = Clients.all[cfg.client];

        const dlg = el('div', { className: 'nsc-dialog' });
        const modal = showModal(dlg, 'Send to ' + client.name);

        dlg.append(
            el('h3', { textContent: 'Send to ' + client.name }),
            el('div', { textContent: title, style: 'font-size:12px;opacity:.8;word-break:break-word' })
        );
        const status = el('div', { className: 'nsc-msg', textContent: 'Loading categories and tags…' });
        dlg.appendChild(status);

        let lists;
        try {
            lists = await ListCache.get(cfg);
            status.textContent = '';
        } catch (e) {
            lists = { categories: [], tags: [], categoryLabel: null, tagsLabel: null, pathLabel: null };
            status.textContent = '⚠ ' + e.message;
        }
        if (modal.closed) return; // dismissed while loading

        const lastCat = GM_getValue('lastCat_' + cfg.client, '');
        let lastTags = [];
        try { lastTags = JSON.parse(GM_getValue('lastTags_' + cfg.client, '[]')); } catch (e) { /* ignore */ }

        let sel = null, tagBoxes = [], extra = null, pathInput = null;

        if (lists.categoryLabel) {
            sel = el('select');
            sel.appendChild(el('option', { value: '', textContent: '(none / default)' }));
            lists.categories.forEach(c => sel.appendChild(el('option', { value: c, textContent: c, selected: c === lastCat })));
            dlg.append(el('label', { textContent: lists.categoryLabel }), sel);
        }

        if (lists.tagsLabel) {
            const wrap = el('div', { className: 'nsc-tags' });
            lists.tags.forEach(t => {
                const cb = el('input', { type: 'checkbox', value: t, checked: lastTags.includes(t) });
                tagBoxes.push(cb);
                wrap.appendChild(el('label', {}, cb, t));
            });
            dlg.append(el('label', { textContent: lists.tagsLabel }), wrap);
            extra = el('input', { type: 'text', placeholder: 'New ' + lists.tagsLabel.toLowerCase() + ' (comma separated)' });
            dlg.appendChild(extra);
        }

        if (lists.pathLabel) {
            pathInput = el('input', { type: 'text' });
            dlg.append(el('label', { textContent: lists.pathLabel }), pathInput);
        }

        const paused = el('input', { type: 'checkbox' });
        dlg.appendChild(el('label', { className: 'nsc-inline', style: 'margin-top:12px' }, paused, 'Add paused/stopped'));

        const cancel = el('button', { textContent: 'Cancel', onclick: () => modal.close() });
        const send = el('button', { textContent: 'Send' });
        dlg.appendChild(el('div', { className: 'nsc-buttons' }, cancel, send));
        modal.setPrimary(send);

        send.onclick = async () => {
            const tags = tagBoxes.filter(b => b.checked).map(b => b.value);
            if (extra) extra.value.split(',').map(s => s.trim()).filter(Boolean).forEach(t => { if (!tags.includes(t)) tags.push(t); });
            const o = {
                category: sel ? sel.value : '',
                tags,
                path: pathInput ? pathInput.value.trim() : '',
                paused: paused.checked,
                title,
            };
            send.disabled = true;
            status.textContent = 'Sending…';
            try {
                await sendMagnet(cfg, magnet, o, torrentUrl);
                GM_setValue('lastCat_' + cfg.client, o.category);
                GM_setValue('lastTags_' + cfg.client, JSON.stringify(o.tags));
                modal.close();
                toast('Sent to ' + client.name + ': ' + title, true);
            } catch (e) {
                status.textContent = '⚠ ' + e.message;
                send.disabled = false;
            }
        };

        modal.focusFirst();
    }

    // Shift+click: send immediately with the last used category/tags
    async function quickSend(link, title, magnet, torrentUrl) {
        const cfg = Config.get();
        let tags = [];
        try { tags = JSON.parse(GM_getValue('lastTags_' + cfg.client, '[]')); } catch (e) { /* ignore */ }
        const o = { category: GM_getValue('lastCat_' + cfg.client, ''), tags, path: '', paused: false, title };
        link.classList.add('nsc-busy');
        try {
            await sendMagnet(cfg, magnet, o, torrentUrl);
            toast('Sent to ' + Clients.all[cfg.client].name + ': ' + title, true);
        } catch (e) {
            toast(e.message, false);
        } finally {
            link.classList.remove('nsc-busy');
        }
    }

    // ---- settings tab (Alt+M, "Torrent client") ----
    function renderSendTab(container) {
        const cfg = Config.get();
        const dlg = el('div', { className: 'nsc-dialog nsc-embedded' });

        const clientSel = el('select');
        Object.entries(Clients.all).forEach(([k, v]) => clientSel.appendChild(el('option', { value: k, textContent: v.name, selected: k === cfg.client })));
        const url = el('input', { type: 'text', value: cfg.url });
        const user = el('input', { type: 'text', value: cfg.username, autocomplete: 'off' });
        const pass = el('input', { type: 'password', value: cfg.password, autocomplete: 'off' });
        const userLabel = el('label', { textContent: 'Username' });
        const status = el('div', { className: 'nsc-msg' });

        function refreshFields() {
            const c = Clients.all[clientSel.value];
            url.placeholder = 'e.g. 192.168.1.50:' + c.port;
            userLabel.style.display = user.style.display = c.hasUser ? '' : 'none';
        }
        clientSel.onchange = refreshFields;
        refreshFields();

        function formCfg() {
            return { client: clientSel.value, url: url.value, username: user.value, password: pass.value };
        }

        const test = el('button', { textContent: 'Test connection' });
        test.onclick = async () => {
            const c = formCfg();
            Clients.resetAll();
            status.textContent = 'Testing…';
            try {
                const l = await Clients.all[c.client].lists(c);
                status.textContent = '✓ Connected – ' + l.categories.length + ' ' + (l.categoryLabel || 'categories').toLowerCase() +
                    (l.categories.length === 1 ? '' : 's') + (l.tagsLabel ? ', ' + l.tags.length + ' ' + l.tagsLabel.toLowerCase() : '') + ' found.';
            } catch (e) {
                status.textContent = '⚠ ' + e.message;
            }
            Clients.resetAll();
        };
        const save = el('button', {
            textContent: 'Save',
            onclick: () => { Config.set(formCfg()); Core.notice('Torrent client settings saved'); },
        });
        dlg.addEventListener('keydown', e => {
            const t = e.target;
            if (e.key === 'Enter' && t && t.tagName === 'INPUT' && (t.type === 'text' || t.type === 'password')) {
                e.preventDefault();
                save.click();
            }
        });

        dlg.append(
            el('h3', { textContent: 'Torrent client' }),
            el('label', { textContent: 'Client' }), clientSel,
            el('label', { textContent: 'Web UI address' }), url,
            userLabel, user,
            el('label', { textContent: 'Password' }), pass,
            status,
            el('div', { style: 'margin-top:14px' }, test, ' ', save)
        );
        container.append(dlg);
    }

    /* =====================================================================
     * 6. PAGE INTEGRATION – send links on listings and on /view/ pages
     * ===================================================================== */

    const SEND_HINT = 'Send to torrent client (Shift+click: send now with last category/tags)';

    // Green when this torrent was already sent; clicking still sends again
    function paintLink(a, entry) {
        a.classList.toggle('nsc-sent', !!entry);
        const label = a.querySelector('.nsc-label');
        if (entry) {
            const c = Clients.all[entry.c];
            a.title = 'Already sent to ' + (c ? c.name : 'your client') + ' on ' + new Date(entry.t).toLocaleString() +
                ' – click to send again.\n' + SEND_HINT;
            if (label) label.textContent = 'Sent – send again';
        } else {
            a.title = SEND_HINT;
            if (label) label.textContent = 'Send to client';
        }
    }

    function refreshSent() {
        const sent = Sent.load();
        document.querySelectorAll('.nsc-send').forEach(a => paintLink(a, sent[a.dataset.hash]));
    }

    function buildSendLink(magnet, getTitle, labelled, sent, torrentUrl) {
        const a = el('a', { href: '#', className: 'nsc-send' });
        a.setAttribute('role', 'button');
        a.dataset.hash = Sent.hash(magnet);
        // static markup only – nothing from the page is inserted as HTML
        a.innerHTML = '<i class="fa fa-fw fa-paper-plane"></i>' + (labelled ? '<span class="nsc-label"></span>' : '');
        paintLink(a, sent[a.dataset.hash]);
        a.addEventListener('click', e => {
            e.preventDefault();
            const title = getTitle();
            if (e.shiftKey) quickSend(a, title, magnet, torrentUrl); else openSendDialog(title, magnet, torrentUrl);
        });
        return a;
    }

    // Address of the .torrent file offered in a row / footer (nyaa: /download/<id>.torrent), or ''
    function torrentLink(scope) {
        const a = scope && scope.querySelector('a[href^="/download/"]');
        return a ? new URL(a.getAttribute('href'), location.href).href : '';
    }

    function addLinks() {
        const sent = Sent.load();

        // Listing pages: a compact icon next to each row's magnet icon
        document.querySelectorAll('table.torrent-list tbody tr').forEach(row => {
            if (row.querySelector('.nsc-send')) return;
            const mag = row.querySelector('a[href^="magnet:"]');
            if (!mag) return;
            const link = buildSendLink(mag.getAttribute('href'), () => {
                const t = row.querySelector('a[href^="/view/"]:not(.comments)');
                // the title attribute is the site's own title even when English Titles rewrites the visible text
                return t ? (t.getAttribute('title') || t.textContent).trim() : 'torrent';
            }, false, sent, torrentLink(row));
            mag.insertAdjacentElement('afterend', link);
            Core.tidyLinkCell(mag.closest('td'));
        });

        // /view/ pages: a labelled link in the footer next to "Download Torrent" / "Magnet"
        const footerMag = document.querySelector('.panel-footer a[href^="magnet:"]');
        if (footerMag && !(footerMag.parentElement && footerMag.parentElement.querySelector('.nsc-send'))) {
            const link = buildSendLink(footerMag.getAttribute('href'), () => {
                const t = document.querySelector('.panel-title');
                return t ? t.textContent.trim() : document.title;
            }, true, sent, torrentLink(footerMag.parentElement));
            footerMag.insertAdjacentElement('afterend', link);
            footerMag.insertAdjacentText('afterend', ' ');
            Core.tidyDetailFooter(footerMag.parentElement);
        }
    }

    /* =====================================================================
     * 7. BOOT
     * ===================================================================== */

    Core.settings.addTab({ id: 'send', label: 'Torrent client', order: 20, render: renderSendTab });
    Core.backup.register('send', {
        collect: opts => Backup.collect({ password: !!opts.password, history: true }),
        apply: settings => Backup.apply(settings),
    });

    addLinks();

    // Re-add links if another script/extension rebuilds the page (shared observer, see Core.onDomChange)
    Core.onDomChange(addLinks);

    // Keep the sent indicator in sync across tabs
    if (typeof GM_addValueChangeListener === 'function') {
        GM_addValueChangeListener(Sent.KEY, () => refreshSent());
    }
};

Modules.at = function (Core, GM_getValue, GM_setValue, GM_addValueChangeListener) {
  'use strict';

  const DEBUG = false;
  const AT_DOMAIN = 'animetosho.net';
  const AT_BASE = `https://${AT_DOMAIN}`;
  const AT_API = `https://feed.${AT_DOMAIN}/json`;
  const CACHE_KEY = 'matchCache';
  const CACHE_MAX = 2000;
  const BTN = 'nat-btn';

  const log = (...a) => DEBUG && console.log('[Nyaa→AT]', ...a);

  /* ---------- cache: Nyaa ID -> AnimeTosho link (matches only) ---------- */

  function loadCache() {
    const v = GM_getValue(CACHE_KEY, {});
    return v && typeof v === 'object' ? v : {};
  }

  function cachePut(id, link) {
    const all = loadCache();
    all[id] = { l: link, t: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > CACHE_MAX) {
      keys.sort((a, b) => all[a].t - all[b].t)
        .slice(0, keys.length - CACHE_MAX)
        .forEach((k) => delete all[k]);
    }
    GM_setValue(CACHE_KEY, all);
  }

  function isAtLink(link) {
    try {
      const h = new URL(link).hostname;
      return h === AT_DOMAIN || h.endsWith('.' + AT_DOMAIN);
    } catch (e) { return false; }
  }

  /* ---------- lookup ---------- */

  function cleanTitle(title) {
    return title.replace(/\s*\[[0-9A-Fa-f]{8}\]\s*/g, ' ').trim();
  }

  // Drops a trailing "(...)" block such as "(Romaji Title, Multi-Subs)"
  function shortTitle(title) {
    return cleanTitle(title).replace(/\s*\([^()]*\)\s*$/, '').trim();
  }

  function searchUrl(title) {
    return `${AT_BASE}/search?q=${encodeURIComponent(cleanTitle(title))}`;
  }

  function getJson(url) {
    return new Promise((resolve) => {
      log('GET', url);
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 10000,
        onload(res) {
          log('status', res.status);
          try { resolve(JSON.parse(res.responseText)); } catch (e) { resolve(null); }
        },
        onerror(e) { log('error', e); resolve(null); },
        ontimeout() { log('timeout'); resolve(null); },
      });
    });
  }

  function findMatch(data, nyaaId, hash) {
    if (!Array.isArray(data)) return null;
    return data.find((e) => {
      if (!e) return false;
      const m = e.article_url && String(e.article_url).match(/nyaa\.si\/view\/(\d+)/);
      if (m && m[1] === String(nyaaId)) return true;
      if (hash && e.info_hash && String(e.info_hash).toLowerCase() === hash) return true;
      return false;
    }) || null;
  }

  function setResolved(a, link) {
    a.href = link;
    a.target = '_blank';
    a.rel = 'noopener';
    a.dataset.resolved = '1';
    a.title = 'Open on AnimeTosho';
  }

  async function lookup(nyaaId, title, hash, btn, background) {
    if (btn.dataset.busy) return;
    btn.dataset.busy = '1';
    setBtnText(btn, '…');
    log('Looking up', { nyaaId, title, hash });

    // Hash first (exact), then the full title, then the title without the trailing (...) block
    const queries = [hash, cleanTitle(title), shortTitle(title)]
      .filter(Boolean)
      .filter((q, i, arr) => arr.indexOf(q) === i);

    let entry = null;
    for (const q of queries) {
      const found = findMatch(await getJson(`${AT_API}?q=${encodeURIComponent(q)}`), nyaaId, hash);
      if (found && isAtLink(found.link)) { entry = found; break; }
    }

    delete btn.dataset.busy;
    if (entry) {
      log('Matched entry', entry);
      cachePut(nyaaId, entry.link);
      setResolved(btn, entry.link);
      setBtnText(btn, btn.dataset.label);
      GM_openInTab(entry.link, { active: !background });
    } else {
      log('No verified match, opening search page');
      setBtnText(btn, '✗ No match');
      setTimeout(() => { setBtnText(btn, btn.dataset.label); }, 2500);
      GM_openInTab(searchUrl(title), { active: !background });
    }
  }

  /* ---------- page reading ---------- */

  function hashFrom(el) {
    const magnet = el && el.querySelector('a[href^="magnet:"]');
    const m = magnet && magnet.getAttribute('href').match(/btih:([0-9a-zA-Z]+)/i);
    return m ? m[1].toLowerCase() : null;
  }

  // Use the link's title attribute (the original name), not its visible text,
  // because other scripts may rewrite the visible text.
  function listingTitle(row) {
    const a = row.querySelector('td[colspan="2"] a[href^="/view/"]:not(.comments)');
    return a ? (a.getAttribute('title') || a.textContent).trim() : '';
  }

  function viewTitle() {
    const t = document.title.replace(/\s*::\s*Nyaa\s*$/i, '').trim();
    if (t) return t;
    const p = document.querySelector('.panel-title');
    return p ? p.textContent.trim() : '';
  }

  /* ---------- button ---------- */

  // The visible text lives in .nat-label on the wide (details page) variant, so the icon in front survives updates
  function setBtnText(a, text) {
    const t = a.querySelector('.nat-label');
    (t || a).textContent = text;
  }

  // wide = the labelled version for the torrent page: looks like the "Download Torrent" / "Magnet" /
  // "Send to client" links (normal weight, same blue) with a magnifier icon in front
  function makeButton(nyaaId, getTitle, hash, label, cachedLink, wide) {
    const a = document.createElement('a');
    a.className = wide ? BTN + ' nat-wide' : BTN;
    a.dataset.label = label;
    if (wide) {
      // nyaa's own icon font, like the Download / Magnet / Send icons, so it always matches them
      const ico = document.createElement('i');
      ico.className = 'fa fa-fw fa-search';
      const txt = document.createElement('span');
      txt.className = 'nat-label';
      txt.textContent = label;
      a.append(ico, txt);
      a.style.cssText = 'cursor:pointer;';
    } else {
      a.textContent = label;
      a.style.cssText = 'margin-left:6px;font-weight:bold;cursor:pointer;';
    }

    if (cachedLink) {
      setResolved(a, cachedLink);
    } else {
      a.href = '#';
      a.title = 'Find on AnimeTosho (Ctrl/middle-click: open in background)';
    }

    // Once resolved, this is a normal link, so the browser handles
    // click, middle-click and Ctrl+click itself.
    const onActivate = (e) => {
      if (a.dataset.resolved) return;
      if (e.type === 'auxclick' && e.button !== 1) return;
      e.preventDefault();
      lookup(nyaaId, getTitle(), hash, a, e.ctrlKey || e.metaKey || e.button === 1);
    };
    a.addEventListener('click', onActivate);
    a.addEventListener('auxclick', onActivate);
    return a;
  }

  function addButtons() {
    let cache = null;
    const cached = (id) => {
      cache = cache || loadCache();
      const e = cache[id];
      return e && typeof e.l === 'string' && isAtLink(e.l) ? e.l : null;
    };

    // Listing pages
    document.querySelectorAll('table.torrent-list tbody tr').forEach((row) => {
      if (row.querySelector('.' + BTN)) return;
      const link = row.querySelector('td[colspan="2"] a[href^="/view/"]:not(.comments)');
      const mag = row.querySelector('a[href^="magnet:"]');
      const cell = mag && mag.closest('td');
      if (!link || !cell) return;
      const id = (link.getAttribute('href').match(/\/view\/(\d+)/) || [])[1];
      if (!id) return;
      cell.appendChild(makeButton(id, () => listingTitle(row), hashFrom(row), 'AT', cached(id)));
      Core.tidyLinkCell(cell);
    });

    // Torrent view page: to the right of Download / Magnet (and the send-to-client link, if present)
    const m = location.pathname.match(/^\/view\/(\d+)/);
    if (m && !document.querySelector('.' + BTN)) {
      const footerMag = document.querySelector('.panel-footer a[href^="magnet:"]');
      if (footerMag) {
        const anchor = footerMag.parentElement.querySelector('.nsc-send') || footerMag;
        const btn = makeButton(m[1], viewTitle, hashFrom(document), 'AnimeTosho', cached(m[1]), true);
        anchor.insertAdjacentElement('afterend', btn);
        Core.tidyDetailFooter(footerMag.parentElement);
      }
    }
  }

  addButtons();

  // Add buttons to rows that appear later (shared observer, see Core.onDomChange).
  // addButtons() skips rows that already have a button, so this cannot loop.
  Core.onDomChange(addButtons);
};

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
 *   Alt+M   Open the Nyaa Toolkit settings window (this feature's tab holds the translation manager).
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
 *   The number of shown titles that have no entry yet is written to the Log
 *   view (no toast any more).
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
 * MENU / BACKUP
 *   The toolkit's own menu entries (settings, export, import) replace this feature's.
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


Modules.titles = function (Core, GM_getValue, GM_setValue, GM_addValueChangeListener) {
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
  const LOOKUP_START_DELAY_MS = 500;
  const LOOKUP_SETTLE_MS = 500;
  const LOOKUP_MAX_WAIT_MS = 5000;
  // pause between the manga and light-novel searches of one lookup
  const LOOKUP_DELAY_MS = 750;

  GM_addStyle(`
    body.ny-on .ny-ok::before     { content: "\\2713 "; color: #2ea043; }
    body.ny-on .ny-manual::before { content: "\\270E "; color: #3b82f6; }
    body.ny-on .ny-dup::before    { content: "\\29C9 "; color: #f59e0b; }

    /* palette shared with the Nyaa Category Filter script's nyaa.net theme */
    .ny-mgr, #ny-lk, #ny-toast, .ny-btn {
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

    .ny-mgr { display: flex; flex-direction: column; flex: 1; min-height: 0; font: 14px sans-serif; color: var(--n-text); }
    .ny-mgr .ny-box { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    .ny-mgr .ny-head { display: flex; justify-content: space-between; align-items: center;
      padding: 10px 14px; border-bottom: 1px solid var(--n-border); font-weight: bold; }
    .ny-mgr .ny-bar { display: flex; gap: 8px; align-items: center; padding: 8px 14px;
      border-bottom: 1px solid var(--n-border); flex-wrap: wrap; }
    .ny-mgr textarea.ny-log { display: none; width: 100%; flex: 1; min-height: 0; box-sizing: border-box;
      font: 12px monospace; border: 0; border-radius: 0; resize: none;
      background: var(--n-bg); color: var(--n-text); }
    .ny-mgr button.ny-tab.ny-on { border-color: var(--n-accent); color: var(--n-accent); font-weight: bold; }
    .ny-mgr .ny-hint { padding: 6px 14px; color: var(--n-muted); font-size: 12px; border-bottom: 1px solid var(--n-border); }
    .ny-mgr .ny-scroll { overflow: auto; flex: 1; min-height: 0; }
    .ny-mgr input, .ny-mgr select, .ny-mgr button { background: var(--n-surface2); color: var(--n-text);
      border: 1px solid var(--n-border); border-radius: 6px; padding: 4px 8px; font: inherit; }
    .ny-mgr button { cursor: pointer; }
    .ny-mgr button:hover:not(:disabled) { border-color: var(--n-accent); }
    .ny-mgr input[type=text]:focus, .ny-mgr select:focus { border-color: var(--n-accent); outline: none; }
    .ny-mgr input[type=checkbox] { accent-color: var(--n-accent); }
    .ny-mgr button:disabled, .ny-mgr input:disabled { opacity: .4; cursor: not-allowed; }
    .ny-mgr .ny-bar input.ny-grow { flex: 1; min-width: 160px; }
    .ny-mgr table { width: 100%; border-collapse: collapse; }
    .ny-mgr th { position: sticky; top: 0; background: var(--n-surface2); color: var(--n-muted); text-align: left;
      padding: 6px 10px; border-bottom: 1px solid var(--n-border); }
    .ny-mgr td { padding: 4px 10px; border-bottom: 1px solid var(--n-soft); vertical-align: middle; }
    .ny-mgr td.ny-st { width: 28px; text-align: center; }
    .ny-mgr td.ny-key { font-family: monospace; word-break: break-word; }
    .ny-mgr td input[type=text] { width: 100%; box-sizing: border-box; }
    .ny-mgr td.ny-act { white-space: nowrap; width: 110px; }
    .ny-mgr .ny-fixpane { display: none; overflow: auto; flex: 1; min-height: 0; }
    .ny-mgr .ny-fixrow { display: flex; gap: 8px; align-items: center; padding: 6px 14px; border-bottom: 1px solid var(--n-soft); }
    .ny-mgr .ny-fixrow input[type=text] { flex: 1; min-width: 120px; }
    .ny-mgr .ny-muted { color: var(--n-muted); }
    .ny-mgr .ny-count { color: var(--n-muted); margin-left: auto; }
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
      t.addEventListener('click', () => { const cb = t._click; t.remove(); if (cb) cb(); else Core.settings.open('titles', { log: true }); });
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

  // ---- backup (driven by the toolkit's single Export / Import) ----
  Core.backup.register('titles', {
    collect() { return { overrides: store.overrides, names: store.names, fixes: store.fixes }; },
    onExported() {
      store.meta.lastExport = Date.now();
      store.meta.snoozeUntil = 0;
      GM_setValue('meta', store.meta);
    },
    // data: { overrides, names?, fixes? } (also the old export file as a whole, or a flat overrides object)
    apply(data) {
      let imp;
      try { imp = parseImport(data); } catch (e) { return { applied: 0, ignored: 1 }; }
      const rawNames = data && typeof data.names === 'object' && data.names && !Array.isArray(data.names) ? data.names : null;
      for (const [k, v] of Object.entries(imp.overrides)) {
        store.overrides[k] = v;
        const nm = rawNames && Object.entries(rawNames).find(([rk]) => normKey(rk) === k);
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
      return { applied: Object.keys(imp.overrides).length + imp.fixes.length, ignored: 0 };
    },
  });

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

  function renderManager(container, opts) {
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

    function cleanup() {
      mgrRedraw = null;
      mgrShowLog = null;
      mgrLogTick = null;
    }
    // Esc cancels an open row edit first; the settings window closes on the next Esc
    function onEscape() {
      if (!tbody.querySelector('tr.ny-editing')) return false;
      draw();
      return true;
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
    const wrap = h('div', { className: 'ny-mgr' },
      h('div', { className: 'ny-box' },
        h('div', { className: 'ny-head' }, h('span', {}, tabs.titles, ' ', tabs.fixes, ' ', tabs.log)),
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

    // another tab changed the data: refresh, unless a row is being edited
    mgrRedraw = () => {
      if (tbody.querySelector('tr.ny-editing') || tbody.contains(document.activeElement)) return;
      draw();
    };

    container.append(wrap);
    draw();
    mgrShowLog = () => showView('log');
    mgrLogTick = () => { if (logArea.style.display === 'block') fillLog(); };
    showView(opts && opts.log ? 'log' : 'titles');
    return { cleanup, onEscape, onOpen: o => { if (o && o.log) showView('log'); } };
  }

  Core.settings.addTab({ id: 'titles', label: 'English titles', order: 30, fill: true, render: (container, o) => renderManager(container, o) });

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
  scan();
  renderAll();

  // say how many shown titles have no translation yet
  function afterSettle() {
    const waiting = [...info.entries()].filter(([el, d]) => isShown(el) && needsButton(d)).length;
    logEvent(`${waiting} shown titles have no translation yet`); // no toast: the count is in the Log view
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
    { ms: 15000, onclick: () => Core.backup.exportAll() });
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
    if (document.readyState === 'complete') begin();
    else { addEventListener('load', begin, { once: true }); setTimeout(begin, LOOKUP_MAX_WAIT_MS); }
  }
  startWhenSettled();
};


/* =====================================================================
 * MANGABAKA LINK – a "MangaBaka" search link on English-translated manga pages
 * ===================================================================== */

Modules.mangabaka = function (Core) {
  const m = location.pathname.match(/^\/view\/(\d+)/);
  if (!m) return;

  // only Literature - English-translated (category 3_1); the page links to its category as /?c=3_1
  if (!document.querySelector('.panel-body a[href*="c=3_1"]')) return;

  // Torrent names look like "[Group] Title - Vol 01-12 (Digital) [Group]": keep just the series title
  function cleanTitle(raw) {
    let t = ' ' + raw.replace(/\s*::\s*Nyaa\s*$/i, '').replace(/_/g, ' ') + ' ';
    t = t.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ');                // [group] (Digital) (2020) {tags}
    t = t.replace(/\s(?:v(?:ol(?:ume)?s?)?\.?\s*\d|ch(?:apter)?s?\.?\s*\d|c\d{2,}|#\s*\d|\d{1,4}\s*[-\u2013]\s*\d{1,4}\b|v\d).*$/i, ' '); // volume / chapter markers and everything after
    t = t.replace(/\s[-\u2013]\s.*$/, ' ');                                 // " - subtitle or number"
    t = t.replace(/\s(?:complete|digital|ongoing|oneshot|one-shot)\s*$/i, ' ');
    t = t.replace(/\s+/g, ' ').trim().replace(/^[\s\-\u2013.,:;_]+|[\s\-\u2013.,:;_]+$/g, '');
    return t;
  }
  Core.cleanMangaTitle = cleanTitle; // (kept reachable for testing)

  const raw = document.title.replace(/\s*::\s*Nyaa\s*$/i, '').trim() ||
    (document.querySelector('.panel-title') || {}).textContent || '';
  const title = cleanTitle(raw) || raw.replace(/\[[^\]]*\]/g, '').trim();
  if (!title) return;

  const footerMag = document.querySelector('.panel-footer a[href^="magnet:"]');
  if (!footerMag) return;
  const footer = footerMag.parentElement;
  if (footer.querySelector('.nmb-link')) return;

  const a = document.createElement('a');
  a.className = 'nmb-link';
  a.href = 'https://mangabaka.org/search?q=' + encodeURIComponent(title);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = 'Search MangaBaka for "' + title + '"';
  const ico = document.createElement('i');
  ico.className = 'fa fa-fw fa-book';
  a.append(ico, document.createTextNode('MangaBaka'));

  // after the last of our links (send, AnimeTosho), else after Magnet
  const last = [...footer.querySelectorAll('.nsc-send, .nat-btn')].pop() || footerMag;
  last.insertAdjacentElement('afterend', a);
  Core.tidyDetailFooter(footer);
};


/* =====================================================================
 * RUNNER
 * ===================================================================== */

GM_registerMenuCommand('Nyaa Toolkit: settings (Alt+M)', () => Core.settings.open());
GM_registerMenuCommand('Nyaa Toolkit: export backup (all features)', () => Core.backup.exportAll());
GM_registerMenuCommand('Nyaa Toolkit: import backup', () => Core.backup.importAny());

// Order matters: the filter hides rows first, "send" adds its links before "at" looks for them,
// "mangabaka" adds its link after those, "titles" goes last because it waits for the page to settle.
[['filter', 'cf.'], ['send', 'send.'], ['at', 'at.'], ['mangabaka', 'mb.'], ['titles', 'titles.']].forEach(([name, ns]) => {
    if (!isEnabled(name)) return;
    const get = (k, d) => _get(ns + k, d);
    const set = (k, v) => _set(ns + k, v);
    const listen = _listen ? (k, fn) => _listen(ns + k, (n, o, nv, remote) => fn(k, o, nv, remote)) : undefined;
    try {
        Modules[name](Core, get, set, listen);
    } catch (e) {
        console.error('[Nyaa Toolkit] module "' + name + '" failed to start', e);
        Core.notice('Nyaa Toolkit: the "' + name + '" feature failed to start (see the console). The others still work.', true);
    }
});
})();
