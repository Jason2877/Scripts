// ==UserScript==
// @name         Nyaa Send to Torrent Client
// @namespace    nyaa-send-to-client
// @version      1.3
// @description  Adds a send link to each nyaa.si row and torrent page to push the magnet to qBittorrent, Transmission or Deluge, with category/tag picking and settings export/import
// @match        https://nyaa.si/*
// @match        https://sukebei.nyaa.si/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @connect      *
// ==/UserScript==

(function () {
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
                    onerror: () => reject(new Error('Could not reach the Web UI – check the address/port and that the client is running.')),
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
    };

    /* =====================================================================
     * 2. SETTINGS
     * ===================================================================== */

    const Config = {
        get() {
            return {
                client: GM_getValue('client', 'qbittorrent'),
                url: GM_getValue('url', ''),
                username: GM_getValue('username', ''),
                password: GM_getValue('password', ''),
            };
        },
        set(c) {
            ['client', 'url', 'username', 'password'].forEach(k => GM_setValue(k, c[k]));
            Clients.resetAll();
        },
    };

    function baseUrl(cfg) {
        let u = (cfg.url || '').trim();
        if (!u) throw new Error('Set the Web UI address first (gear button, bottom-left).');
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
     *   add(cfg, magnet, { category, tags[], path, paused })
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
                headers: { Referer: base, Origin: base },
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
                const fd = new FormData();
                fd.append('urls', magnet);
                if (o.category) fd.append('category', o.category);
                if (o.tags.length) fd.append('tags', o.tags.join(','));
                if (o.path) fd.append('savepath', o.path);
                if (o.paused) { fd.append('paused', 'true'); fd.append('stopped', 'true'); }
                const r = await req(cfg, '/api/v2/torrents/add', { method: 'POST', data: fd });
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
                const a = { filename: magnet, paused: !!o.paused };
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
                const id = await call(cfg, 'core.add_torrent_magnet', [magnet, opts]);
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
            const data = { client: cfg.client, url: cfg.url, username: cfg.username };
            if (password) data.password = cfg.password;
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
                if (key === 'client') ok = clients.includes(value);
                else if (key === 'url') ok = str(value, 500);
                else if (key === 'username') ok = str(value, 200);
                else if (key === 'password') ok = str(value, 500);
                else if (key.startsWith('lastCat_') && clients.includes(key.slice(8))) ok = str(value, 500);
                else if (key.startsWith('lastTags_') && clients.includes(key.slice(9))) ok = str(value, 20000) && Backup.isStringArrayJson(value);
                else if (key === Sent.KEY) { ok = Backup.mergeSent(value); if (ok) { applied++; continue; } }
                if (ok) { GM_setValue(key, value); applied++; } else { ignored++; }
            }
            Clients.resetAll();
            refreshSent();
            return { applied, ignored };
        },
    };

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
            if (file.size > 5 * 1024 * 1024) { callback('That file is too large to be a settings file.'); return; }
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

    // Single path for every send, so the sent indicator can never be skipped
    async function sendMagnet(cfg, magnet, o) {
        try {
            await Clients.all[cfg.client].add(cfg, magnet, o);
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

    // Palette copied from the Category Filter script's nyaa.net dark theme (sukebei gets its pink variant)
    const PALETTE = location.hostname.startsWith('sukebei.')
        ? '--n-bg:#140e13;--n-surface:#1d1520;--n-surface2:#261c2b;--n-border:#3b2c40;--n-soft:#302435;--n-text:#dce3ea;--n-muted:#8b98a7;--n-link:#f08bc0;--n-accent:#e05299;--n-accent-soft:rgba(224,82,153,.15);--n-green:#3fb950;--n-red:#f85149;'
        : '--n-bg:#0d1117;--n-surface:#151b23;--n-surface2:#1c2530;--n-border:#2a3441;--n-soft:#222b36;--n-text:#dce3ea;--n-muted:#8b98a7;--n-link:#6cb2ff;--n-accent:#3d8bfd;--n-accent-soft:rgba(61,139,253,.15);--n-green:#3fb950;--n-red:#f85149;';

    const style = document.createElement('style');
    style.textContent = `
        .nsc-dialog,.nsc-toast,.nsc-gear{${PALETTE}}
        .nsc-overlay{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:center;justify-content:center}
        .nsc-dialog{background:var(--n-surface);color:var(--n-text);border:1px solid var(--n-border);border-radius:10px;padding:16px 18px;width:min(460px,92vw);max-height:90vh;overflow:auto;font:14px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.6);color-scheme:dark}
        .nsc-dialog:focus{outline:none}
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
        .nsc-gear{position:fixed;bottom:12px;left:12px;z-index:9999;width:30px;height:30px;border-radius:50%;border:1px solid var(--n-border);background:var(--n-surface);color:var(--n-text);cursor:pointer;font-size:16px;line-height:1}
        .nsc-gear:hover{border-color:var(--n-accent)}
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
    async function openSendDialog(title, magnet) {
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
            };
            send.disabled = true;
            status.textContent = 'Sending…';
            try {
                await sendMagnet(cfg, magnet, o);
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
    async function quickSend(link, title, magnet) {
        const cfg = Config.get();
        let tags = [];
        try { tags = JSON.parse(GM_getValue('lastTags_' + cfg.client, '[]')); } catch (e) { /* ignore */ }
        const o = { category: GM_getValue('lastCat_' + cfg.client, ''), tags, path: '', paused: false };
        link.classList.add('nsc-busy');
        try {
            await sendMagnet(cfg, magnet, o);
            toast('Sent to ' + Clients.all[cfg.client].name + ': ' + title, true);
        } catch (e) {
            toast(e.message, false);
        } finally {
            link.classList.remove('nsc-busy');
        }
    }

    // ---- settings dialog ----
    function openSettings() {
        const cfg = Config.get();
        const dlg = el('div', { className: 'nsc-dialog' });
        const modal = showModal(dlg, 'Send-to-client settings');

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
        const cancel = el('button', { textContent: 'Cancel', onclick: () => modal.close() });
        const save = el('button', {
            textContent: 'Save',
            onclick: () => { Config.set(formCfg()); modal.close(); toast('Settings saved', true); },
        });
        modal.setPrimary(save);

        // ---- backup: export / import ----
        const incPass = el('input', { type: 'checkbox' });
        const incHist = el('input', { type: 'checkbox', checked: true });
        const backupMsg = el('div', { className: 'nsc-msg' });
        const exportBtn = el('button', {
            textContent: 'Export',
            onclick: () => {
                const payload = {
                    app: Backup.APP, format: 1, exported: new Date().toISOString(),
                    settings: Backup.collect({ password: incPass.checked, history: incHist.checked }),
                };
                downloadJson(Backup.APP + '-settings.json', payload);
                backupMsg.textContent = 'Exported your saved settings' + (incPass.checked ? ' (password included in plain text).' : '.');
            },
        });
        const importBtn = el('button', {
            textContent: 'Import',
            onclick: () => pickJsonFile((err, payload) => {
                if (err) { backupMsg.textContent = '⚠ ' + err; return; }
                if (!payload || payload.app !== Backup.APP || !payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
                    backupMsg.textContent = '⚠ That file is not a settings export from this script.';
                    return;
                }
                const { applied, ignored } = Backup.apply(payload.settings);
                const c = Config.get(); // show what was just imported in the form
                clientSel.value = c.client; url.value = c.url; user.value = c.username; pass.value = c.password;
                refreshFields();
                backupMsg.textContent = 'Imported ' + applied + ' setting' + (applied === 1 ? '' : 's') +
                    (ignored ? ' (' + ignored + ' ignored)' : '') + '.' +
                    ('password' in payload.settings ? '' : ' The file has no password, so yours was kept.');
            }),
        });

        dlg.append(
            el('h3', { textContent: 'Send-to-client settings' }),
            el('label', { textContent: 'Client' }), clientSel,
            el('label', { textContent: 'Web UI address' }), url,
            userLabel, user,
            el('label', { textContent: 'Password' }), pass,
            status,
            el('label', { textContent: 'Backup', style: 'margin-top:14px' }),
            el('label', { className: 'nsc-inline', style: 'display:flex;margin-top:4px' }, incPass, 'Include password (saved in plain text in the file)'),
            el('label', { className: 'nsc-inline', style: 'display:flex;margin-top:4px' }, incHist, 'Include sent history'),
            el('div', { style: 'margin-top:6px' }, exportBtn, el('span', { textContent: ' ' }), importBtn),
            backupMsg,
            el('div', { className: 'nsc-buttons' }, test, cancel, save)
        );
        modal.focusFirst();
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
            if (label) label.textContent = ' Sent – send again';
        } else {
            a.title = SEND_HINT;
            if (label) label.textContent = ' Send to client';
        }
    }

    function refreshSent() {
        const sent = Sent.load();
        document.querySelectorAll('.nsc-send').forEach(a => paintLink(a, sent[a.dataset.hash]));
    }

    function buildSendLink(magnet, getTitle, labelled, sent) {
        const a = el('a', { href: '#', className: 'nsc-send' });
        a.setAttribute('role', 'button');
        a.dataset.hash = Sent.hash(magnet);
        // static markup only – nothing from the page is inserted as HTML
        a.innerHTML = '<i class="fa fa-fw fa-paper-plane"></i>' + (labelled ? '<span class="nsc-label"></span>' : '');
        paintLink(a, sent[a.dataset.hash]);
        a.addEventListener('click', e => {
            e.preventDefault();
            const title = getTitle();
            if (e.shiftKey) quickSend(a, title, magnet); else openSendDialog(title, magnet);
        });
        return a;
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
                return t ? t.textContent.trim() : 'torrent';
            }, false, sent);
            mag.insertAdjacentElement('afterend', link);
        });

        // /view/ pages: a labelled link in the footer next to "Download Torrent" / "Magnet"
        const footerMag = document.querySelector('.panel-footer a[href^="magnet:"]');
        if (footerMag && !(footerMag.parentElement && footerMag.parentElement.querySelector('.nsc-send'))) {
            const link = buildSendLink(footerMag.getAttribute('href'), () => {
                const t = document.querySelector('.panel-title');
                return t ? t.textContent.trim() : document.title;
            }, true, sent);
            footerMag.insertAdjacentElement('afterend', link);
            footerMag.insertAdjacentText('afterend', ' ');
        }
    }

    /* =====================================================================
     * 7. BOOT
     * ===================================================================== */

    const gear = el('button', { className: 'nsc-gear', title: 'Send-to-client settings', textContent: '⚙' });
    gear.setAttribute('aria-label', 'Send-to-client settings');
    gear.onclick = openSettings;
    document.body.appendChild(gear);
    GM_registerMenuCommand('Send to client: settings', openSettings);

    addLinks();

    // Re-add links if another script/extension rebuilds the page; ignore our own dialogs/toasts
    let timer = null;
    new MutationObserver(mutations => {
        const own = n => n.nodeType === 1 && n.closest('.nsc-overlay, .nsc-toast, .nsc-gear');
        if (mutations.every(m => own(m.target))) return;
        clearTimeout(timer);
        timer = setTimeout(addLinks, 100);
    }).observe(document.body, { childList: true, subtree: true });

    // Keep the sent indicator in sync across tabs
    if (typeof GM_addValueChangeListener === 'function') {
        GM_addValueChangeListener(Sent.KEY, () => refreshSent());
    }
})();
