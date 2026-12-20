// ==UserScript==
// @name         Send NZB to SABnzbd
// @namespace    send-nzb-sabnzbd
// @version      1.3.5
// @description  Click an NZB link on a site you choose and it goes straight to SABnzbd. No download, no Firefox file association.
// @updateURL    https://raw.githubusercontent.com/Jason2877/Scripts/main/SendNzb/send-nzb.user.js
// @downloadURL  https://raw.githubusercontent.com/Jason2877/Scripts/main/SendNzb/send-nzb.user.js
// @match        http://*/*
// @match        https://*/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      *
// ==/UserScript==

/*
 * SEND NZB TO SABNZBD
 * ------------------------------------------------------------------
 * On the sites you list in the settings, a left click on a link to an .nzb or .nzb.gz file is caught before the browser
 * downloads it. The script fetches the file with the browser (so logins and cookies work),
 * checks that it really is an NZB, uploads it to SABnzbd with the addfile API call, and shows
 * a toast with the result. Nothing is saved to disk.
 *
 * SETTINGS: Tampermonkey menu > "Send NZB: settings"
 *   SABnzbd address, API key, category, the list of sites, and an optional extra link pattern.
 *   "Send NZB: use on <this site>" in the same menu adds the current site to the list.
 *
 * BUTTON RULES: some sites have no NZB link, only a button whose onclick runs the site's own JavaScript. A rule
 * tells the script how to turn that button into a download address (see the README). A rule can also
 * repeat the site's own pre-check request, so the site's limits are still applied.
 *
 * BYPASS: Shift+click (or Ctrl/Alt/middle click) a link or button to use the site normally.
 *
 * A send only counts when SABnzbd replies status true with a job ID.
 * A duplicate that SABnzbd discards has no job ID and is shown as a failure.
 *
 * FRAMES: some sites put their download buttons in a frame. The script runs inside frames that Tampermonkey
 * injects it into (they send their toasts and the settings window to the top page), and the top page also
 * reaches into frames it can read itself (blank, inline or same-site frames, which Tampermonkey skips).
 *
 * The script is injected on every http(s) page (Tampermonkey cannot match a list that
 * you edit later), but on a site that is not in your list it does nothing except
 * add its two menu entries.
 */

(function () {
  'use strict';

  const VERSION = '1.3.5'; // keep in step with @version
  const isTop = window === window.top;
  const CFG_KEY = 'snz.cfg';
  const DEFAULTS = {
    url: 'http://localhost:8080',
    apiKey: '',
    category: '',
    sites: ['animetosho.org'],
    extraPattern: '',
    rules: [],
  };

  // ---------- settings ----------

  function normHost(s) {
    s = String(s || '').trim().toLowerCase();
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\*\./, '');
    s = s.split(/[\/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
    return s;
  }

  function normUrl(s) {
    s = String(s || '').trim().replace(/\/+$/, '');
    if (s && !/^https?:\/\//i.test(s)) s = 'http://' + s;
    return s;
  }

  function siteMatch(sites, host) {
    host = normHost(host);
    return sites.find(s => host === s || host.endsWith('.' + s)) || null;
  }

  function loadCfg() {
    let saved = {};
    try { saved = JSON.parse(GM_getValue(CFG_KEY, '{}')) || {}; } catch (e) { /* use defaults */ }
    const cfg = Object.assign({}, DEFAULTS, saved);
    cfg.url = normUrl(cfg.url);
    cfg.sites = (Array.isArray(cfg.sites) ? cfg.sites : []).map(normHost).filter(Boolean);
    cfg.apiKey = String(cfg.apiKey || '').trim();
    cfg.category = String(cfg.category || '').trim();
    cfg.extraPattern = String(cfg.extraPattern || '').trim();
    cfg.rules = (Array.isArray(cfg.rules) ? cfg.rules : []).map(r => String(r).trim()).filter(Boolean);
    return cfg;
  }

  function saveCfg(cfg) {
    GM_setValue(CFG_KEY, JSON.stringify({
      url: cfg.url, apiKey: cfg.apiKey, category: cfg.category,
      sites: cfg.sites, extraPattern: cfg.extraPattern, rules: cfg.rules,
    }));
  }

  // ---------- link and file checks ----------

  const NZB_NAME = /\.nzb(\.gz)?$/i;

  function isNzbLink(a, cfg) {
    let u;
    try { u = new URL(a.href, location.href); } catch (e) { return false; }
    if (!/^https?:$/.test(u.protocol)) return false;
    if (NZB_NAME.test(u.pathname)) return true;
    const dl = a.getAttribute('download');
    if (dl && NZB_NAME.test(dl)) return true;
    if (cfg.extraPattern) {
      try { if (new RegExp(cfg.extraPattern, 'i').test(u.href)) return true; } catch (e) { /* bad pattern */ }
    }
    return false;
  }

  // 'gz' for a gzip header, 'nzb' for plain NZB xml, null for anything else (login page, error page)
  function sniff(bytes) {
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gz';
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096)).toLowerCase();
    return head.includes('<nzb') || head.includes('doctype nzb') ? 'nzb' : null;
  }

  // SABnzbd decides how to read the upload from its file name, so the name must end in
  // .nzb or .nzb.gz to match the real content.
  function pickName(headers, finalUrl, kind, fallback) {
    let name = '';
    const cd = /content-disposition:[^\r\n]*/i.exec(headers || '');
    if (cd) {
      const star = /filename\*\s*=\s*utf-8''([^;\r\n]+)/i.exec(cd[0]);
      const plain = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(cd[0]);
      try { name = star ? decodeURIComponent(star[1].trim()) : (plain ? plain[1].trim() : ''); }
      catch (e) { name = plain ? plain[1].trim() : ''; }
    }
    if (!name && fallback) name = fallback; // button downloads: the address holds a token, never a name
    if (!name) {
      try { name = decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || ''); } catch (e) { /* none */ }
    }
    name = name.replace(/[\\\/\r\n"]/g, '_').trim() || 'download';
    const base = name.replace(/\.gz$/i, '').replace(/\.nzb$/i, '') || 'download';
    return base + (kind === 'gz' ? '.nzb.gz' : '.nzb');
  }

  function buildMultipart(fieldName, fileName, mime, bytes) {
    const boundary = '----snz' + Math.random().toString(16).slice(2) + Date.now().toString(16);
    const enc = new TextEncoder();
    const head = enc.encode(
      '--' + boundary + '\r\n' +
      'Content-Disposition: form-data; name="' + fieldName + '"; filename="' + fileName.replace(/"/g, '%22') + '"\r\n' +
      'Content-Type: ' + mime + '\r\n\r\n');
    const tail = enc.encode('\r\n--' + boundary + '--\r\n');
    return { boundary, blob: new Blob([head, bytes, tail]) };
  }

  // ---------- button rules ----------
  //
  // One rule per line, fields separated by " => ":
  //   SELECTOR => ID REGEX => LINK TEMPLATE [=> CHECK]
  //   SELECTOR       CSS selector of the button (a click anywhere inside it counts)
  //   ID REGEX       tested against the button's onclick text (or its HTML); its groups are {1}, {2} ...
  //   LINK TEMPLATE  the download address; {1} is regex group 1, {name} is a JavaScript variable of the page
  //   CHECK          optional request the site makes before it downloads: METHOD url data -> expected reply
  const RULE_SEP = ' => ';

  function parseRule(line) {
    const parts = line.split(RULE_SEP).map(x => x.trim());
    if (parts.length < 3 || parts.length > 4) throw new Error('needs 3 or 4 parts separated by " => "');
    const [selector, idRe, link, checkStr] = parts;
    if (!selector || !idRe || !link) throw new Error('a part is empty');
    document.querySelector(selector); // throws when the selector is invalid
    const re = new RegExp(idRe);
    let check = null;
    if (checkStr) {
      const m = /^(GET|POST)\s+(\S+)(?:\s+(\S+))?\s+->\s*(.*)$/i.exec(checkStr);
      if (!m) throw new Error('the check must look like: POST https://site/path data -> 0');
      check = { method: m[1].toUpperCase(), url: m[2], data: m[3] || '', expect: m[4].trim() };
    }
    return { selector, re, link, check };
  }

  // a JavaScript variable of the page: read it directly, or find "name = 'value'" in the page's own scripts
  // Reads a page variable. Order: the page's window, then a tiny script run inside the page (this also reaches
  // `let` and `const` variables, which are not on window), then a text search of the page's scripts.
  // lastVarSource says which one answered, for the check.
  let lastVarSource = '';
  function readViaPage(name, doc) {
    try {
      const key = 'snzv' + Math.random().toString(36).slice(2);
      const sc = doc.createElement('script');
      sc.textContent = 'try{document.documentElement.setAttribute("data-' + key + '",String(typeof ' + name +
        '!=="undefined"?' + name + ':""))}catch(e){}';
      (doc.head || doc.documentElement).appendChild(sc);
      sc.remove();
      const v = doc.documentElement.getAttribute('data-' + key);
      doc.documentElement.removeAttribute('data-' + key);
      return v || undefined;
    } catch (e) { return undefined; }
  }

  // `doc` is the document the button is in (a frame's, or the page's own)
  function getPageVar(name, doc) {
    doc = doc || document;
    lastVarSource = '';
    const wins = [];
    try { if (doc.defaultView) wins.push(doc.defaultView.wrappedJSObject || doc.defaultView); } catch (e) { /* none */ }
    wins.push(unsafeWindow);
    if (!isTop) { try { wins.push(unsafeWindow.parent); } catch (e) { /* other origin */ } }
    for (const w of wins) {
      try {
        const v = w[name];
        if ((typeof v === 'string' || typeof v === 'number') && String(v) !== '') { lastVarSource = 'the page window'; return v; }
      } catch (e) { /* not readable */ }
    }
    const viaPage = readViaPage(name, doc);
    if (viaPage !== undefined) { lastVarSource = 'a script run in the page'; return viaPage; }
    const re = new RegExp('\\b' + name + '\\s*[:=]\\s*["\']([\\w.~%-]+)["\']');
    const docs = [doc, document];
    if (!isTop) { try { docs.push(window.parent.document); } catch (e) { /* other origin */ } }
    for (const d of docs) {
      for (const sc of d.scripts) {
        const m = re.exec(sc.textContent || '');
        if (m) { lastVarSource = 'a text search of the page code (least reliable)'; return m[1]; }
      }
    }
    return undefined;
  }

  function fillTemplate(tpl, m, doc) {
    return tpl.replace(/\{(\w+)\}/g, (all, k) => {
      const v = /^\d+$/.test(k) ? m[Number(k)] : getPageVar(k, doc);
      if (v === undefined || v === null || v === '') throw new Error('Could not find "' + k + '" on this page.');
      return encodeURIComponent(String(v));
    });
  }

  function pageTitleName() {
    return (document.title || '').replace(/[\\\/\r\n"]/g, '_').trim().slice(0, 150) || 'download';
  }

  // ---------- network ----------

  function netErr(msg) {
    const e = new Error(msg);
    e.network = true;
    return e;
  }

  function request(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest(Object.assign({
        timeout: 30000,
        onload: resolve,
        onerror: () => reject(netErr('Could not connect')),
        ontimeout: () => reject(netErr('Timed out')),
        onabort: () => reject(netErr('Aborted')),
      }, opts));
    });
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function fetchNzb(url, fallbackName) {
    let r;
    try { r = await request({ method: 'GET', url, headers: { 'Referer': location.href }, responseType: 'arraybuffer' }); }
    catch (e) { throw new Error('Could not download the NZB from the site (' + e.message.toLowerCase() + ').'); }
    if (r.status < 200 || r.status >= 300) throw new Error('Download failed: HTTP ' + r.status + '.');
    const bytes = new Uint8Array(r.response);
    const kind = sniff(bytes);
    if (!kind) throw new Error("That link didn't return an NZB (login or error page?)");
    return { bytes, kind, name: pickName(r.responseHeaders, r.finalUrl || url, kind, fallbackName) };
  }

  // Connection errors are retried up to 3 times (SABnzbd may be restarting).
  async function uploadToSab(cfg, file) {
    const params = new URLSearchParams({ mode: 'addfile', apikey: cfg.apiKey, output: 'json' });
    if (cfg.category) params.set('cat', cfg.category);
    const mp = buildMultipart('name', file.name, file.kind === 'gz' ? 'application/x-gzip' : 'application/x-nzb', file.bytes);
    for (let i = 0; ; i++) {
      try {
        const r = await request({
          method: 'POST',
          url: cfg.url + '/api?' + params.toString(),
          headers: { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary },
          data: mp.blob,
          responseType: 'text',
        });
        if (r.status < 200 || r.status >= 300) throw new Error('SABnzbd replied HTTP ' + r.status);
        try { return JSON.parse(r.responseText); }
        catch (e) { throw new Error('SABnzbd sent an unexpected reply'); }
      } catch (e) {
        if (!e.network) throw e;
        if (i >= 2) throw new Error('Could not reach SABnzbd at ' + cfg.url + ' (' + e.message.toLowerCase() + ').');
        await sleep(2000);
      }
    }
  }

  async function checkSab(url, apiKey) {
    const q = new URLSearchParams({ mode: 'queue', limit: '1', apikey: apiKey, output: 'json' });
    const r = await request({ method: 'GET', url: normUrl(url) + '/api?' + q.toString(), timeout: 10000 });
    if (r.status < 200 || r.status >= 300) throw new Error('HTTP ' + r.status + ' (is the address right?)');
    let data;
    try { data = JSON.parse(r.responseText); } catch (e) { throw new Error("That address doesn't look like SABnzbd"); }
    if (data && data.queue) return;
    throw new Error((data && data.error) || 'Unexpected reply from SABnzbd');
  }

  // The site's own pre-check (daily limit etc.), repeated so its rules still apply.
  // Same-site checks are sent from inside the page, exactly as the site's own button does (its cookies, origin and
  // headers). Resolves {status, text}, or null if the page could not do it, and then the userscript request is used.
  async function pageRequest(check) {
    try { if (new URL(check.url, location.href).origin !== location.origin) return null; } catch (e) { return null; }
    const post = check.method === 'POST';
    const opts = { method: check.method, credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
    if (post) { opts.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'; opts.body = check.data; }
    const done = async (p, via) => { const r = await p; const t = await r.text(); return { status: r.status, text: t, via }; };
    // 1. the page's own fetch (Firefox: options are copied into the page)
    try {
      if (typeof cloneInto === 'function') return await done(unsafeWindow.fetch(check.url, cloneInto(opts, unsafeWindow)), 'the page');
    } catch (e) { /* next way */ }
    // 2. fetch from the script's own window, which Firefox sends with the site's cookies
    try { return await done(fetch(check.url, opts), 'the script window'); } catch (e) { /* next way */ }
    // 3. a small script run inside the page (blocked by some sites' security rules)
    return pageRequestInjected(check);
  }

  function pageRequestInjected(check) {
    return new Promise(resolve => {
      try {
        if (new URL(check.url, location.href).origin !== location.origin) return resolve(null);
        const key = 'snzr' + Math.random().toString(36).slice(2);
        let done = false;
        const finish = v => { if (!done) { done = true; document.removeEventListener(key, onEv); resolve(v); } };
        const onEv = ev => { try { const o = JSON.parse(ev.detail); if (o) o.via = 'the page (script)'; finish(o); } catch (e) { finish(null); } };
        document.addEventListener(key, onEv);
        const post = check.method === 'POST';
        const opts = { method: check.method, credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
        if (post) { opts.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'; opts.body = check.data; }
        const sc = document.createElement('script');
        sc.textContent = '(function(){var k=' + JSON.stringify(key) + ';function send(o){document.dispatchEvent(new CustomEvent(k,{detail:JSON.stringify(o)}))}' +
          'try{fetch(' + JSON.stringify(check.url) + ',' + JSON.stringify(opts) + ').then(function(r){return r.text().then(function(t){send({status:r.status,text:t})})}).catch(function(){send(null)})}catch(e){send(null)}})();';
        (document.head || document.documentElement).appendChild(sc);
        sc.remove();
        setTimeout(() => finish(null), 15000);
      } catch (e) { resolve(null); }
    });
  }

  async function runCheck(check) {
    const post = check.method === 'POST';
    const viaPage = await pageRequest(check);
    if (viaPage) {
      const how = ' [sent from ' + viaPage.via + ']';
      if (viaPage.status < 200 || viaPage.status >= 300) throw new Error('The site check failed: HTTP ' + viaPage.status + how + (String(viaPage.text || '').trim() ? ' (it said "' + String(viaPage.text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) + '")' : '') + '.');
      const reply = String(viaPage.text).trim();
      if (reply !== check.expect) throw new Error('The site did not allow the download (it replied "' + reply.slice(0, 80) + '")' + how + '.');
      return;
    }
    // look like the page's own request: same origin and referer, as the site's script would send
    const headers = { 'X-Requested-With': 'XMLHttpRequest', 'Origin': location.origin, 'Referer': location.href };
    if (post) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    const r = await request({ method: check.method, url: check.url, headers, data: post ? check.data : undefined, responseType: 'text' });
    if (r.status < 200 || r.status >= 300) throw new Error('The site check failed: HTTP ' + r.status + ' [sent from the userscript]' + (String(r.responseText || '').trim() ? ' (it said "' + String(r.responseText).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) + '")' : '') + '.');
    const reply = String(r.responseText).trim();
    if (reply !== check.expect) throw new Error('The site did not allow the download (it replied "' + reply.slice(0, 80) + '").');
  }

  // ---------- UI ----------

  let stylesDone = false;
  function ensureStyles() {
    if (stylesDone) return;
    stylesDone = true;
    GM_addStyle(`
      .snz-toast, .snz-overlay {
        --n-bg:#0d1117; --n-surface:#151b23; --n-surface2:#1c2530; --n-border:#2a3441;
        --n-text:#dce3ea; --n-muted:#8b98a7; --n-accent:#3d8bfd; --n-green:#3fb950; --n-red:#f85149;
      }
      .snz-toast { position:fixed; top:12px; right:12px; z-index:2147483647; max-width:380px; padding:8px 14px;
        border-radius:8px; background:var(--n-surface2); color:var(--n-text); border:1px solid var(--n-border);
        border-left:4px solid var(--n-green); font:13px/1.4 sans-serif; box-shadow:0 2px 8px rgba(0,0,0,.4);
        word-break:break-word; cursor:pointer; }
      .snz-toast.snz-err { border-left-color:var(--n-red); }
      .snz-overlay { position:fixed; inset:0; z-index:2147483647; background:rgba(0,0,0,.55);
        display:flex; align-items:center; justify-content:center; font:13px/1.4 sans-serif; }
      .snz-dialog { width:440px; max-width:94vw; max-height:92vh; overflow:auto; background:var(--n-surface); color:var(--n-text);
        border:1px solid var(--n-border); border-radius:10px; padding:16px 18px; box-shadow:0 8px 32px rgba(0,0,0,.6); }
      .snz-dialog h2 { margin:0 0 10px; font-size:16px; color:var(--n-text); }
      .snz-dialog label { display:block; margin:10px 0 3px; color:var(--n-muted); font-size:12px; }
      .snz-dialog input, .snz-dialog textarea { box-sizing:border-box; width:100%; padding:6px 8px; background:var(--n-bg);
        color:var(--n-text); border:1px solid var(--n-border); border-radius:5px; font:13px sans-serif; }
      .snz-dialog textarea { height:70px; resize:vertical; font-family:monospace; }
      .snz-dialog input:focus, .snz-dialog textarea:focus { outline:none; border-color:var(--n-accent); }
      .snz-dialog .snz-hint { margin:3px 0 0; color:var(--n-muted); font-size:11px; }
      .snz-row { display:flex; gap:8px; align-items:center; margin-top:14px; }
      .snz-row .snz-grow { flex:1; }
      .snz-dialog button { padding:6px 14px; background:var(--n-surface2); color:var(--n-text); border:1px solid var(--n-border);
        border-radius:5px; cursor:pointer; font:13px sans-serif; }
      .snz-dialog button:hover { border-color:var(--n-accent); }
      .snz-dialog button.snz-primary { background:var(--n-accent); border-color:var(--n-accent); color:#fff; }
      .snz-pre { margin:0; padding:8px 10px; background:var(--n-bg); border:1px solid var(--n-border); border-radius:5px;
        font:12px/1.5 monospace; white-space:pre-wrap; word-break:break-word; user-select:text; }
      .snz-status { min-height:16px; font-size:12px; }
      .snz-status.snz-ok { color:var(--n-green); }
      .snz-status.snz-bad { color:var(--n-red); }
    `);
  }

  let toastEl = null, toastTimer = null;

  // inside a frame the message is sent to the top page, which shows it
  function toast(msg, opts) {
    opts = opts || {};
    if (!isTop) {
      try { window.top.postMessage({ snz: 'toast', msg: String(msg), ok: opts.ok !== false, sticky: !!opts.sticky }, '*'); }
      catch (e) { /* no top window */ }
      return;
    }
    showToast(msg, opts);
  }

  function requestSettings() {
    if (isTop) { openSettings(); return; }
    try { window.top.postMessage({ snz: 'settings' }, '*'); } catch (e) { /* no top window */ }
  }

  function showToast(msg, opts) {
    ensureStyles();
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement('div');
      toastEl.className = 'snz-toast';
      toastEl.addEventListener('click', () => toastEl.remove());
      document.documentElement.appendChild(toastEl);
    }
    toastEl.classList.toggle('snz-err', opts.ok === false);
    toastEl.textContent = msg;
    clearTimeout(toastTimer);
    if (!opts.sticky) toastTimer = setTimeout(() => toastEl && toastEl.remove(), opts.ok === false ? 9000 : 4000);
  }

  function field(label, input, hint) {
    const wrap = document.createElement('div');
    const l = document.createElement('label');
    l.textContent = label;
    wrap.appendChild(l);
    wrap.appendChild(input);
    if (hint) {
      const h = document.createElement('div');
      h.className = 'snz-hint';
      h.textContent = hint;
      wrap.appendChild(h);
    }
    return wrap;
  }

  function openSettings() {
    ensureStyles();
    if (document.querySelector('.snz-overlay')) return;
    const cfg = loadCfg();

    const overlay = document.createElement('div');
    overlay.className = 'snz-overlay';
    const dlg = document.createElement('div');
    dlg.className = 'snz-dialog';
    overlay.appendChild(dlg);

    const h = document.createElement('h2');
    h.textContent = 'Send NZB to SABnzbd';
    dlg.appendChild(h);

    const url = Object.assign(document.createElement('input'), { type: 'text', value: cfg.url, id: 'snz-url' });
    const key = Object.assign(document.createElement('input'), { type: 'password', value: cfg.apiKey, id: 'snz-key', autocomplete: 'off' });
    const cat = Object.assign(document.createElement('input'), { type: 'text', value: cfg.category, id: 'snz-cat', placeholder: 'optional, e.g. tv' });
    const sites = Object.assign(document.createElement('textarea'), { value: cfg.sites.join('\n'), id: 'snz-sites', spellcheck: false });
    const pat = Object.assign(document.createElement('input'), { type: 'text', value: cfg.extraPattern, id: 'snz-pat', placeholder: 'optional, e.g. /getnzb/' });

    dlg.appendChild(field('SABnzbd address', url, 'Include the port, e.g. http://localhost:8080 (add /sabnzbd if you use a URL base).'));
    dlg.appendChild(field('API key', key, 'Config > General in SABnzbd.'));
    dlg.appendChild(field('Category', cat));
    dlg.appendChild(field('Sites (one per line)', sites, 'Subdomains are included. NZB links (.nzb / .nzb.gz) on these sites are sent to SABnzbd.'));
    const rules = Object.assign(document.createElement('textarea'), { value: cfg.rules.join('\n'), id: 'snz-rules', spellcheck: false, wrap: 'off' });
    rules.style.height = '90px';
    rules.placeholder = 'optional - see the README';
    dlg.appendChild(field('Extra link pattern', pat, 'Regex. For sites whose NZB links do not end in .nzb. Matched against the full link.'));
    dlg.appendChild(field('Button rules (one per line)', rules, 'For sites that only have a download button. Format: selector => id regex => link template [=> check]'));

    const status = document.createElement('div');
    status.className = 'snz-status';
    const row = document.createElement('div');
    row.className = 'snz-row';
    const test = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Test connection', id: 'snz-test' });
    const grow = Object.assign(document.createElement('div'), { className: 'snz-grow' });
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel', id: 'snz-cancel' });
    const save = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Save', className: 'snz-primary', id: 'snz-save' });
    row.append(test, grow, cancel, save);
    dlg.appendChild(row);
    dlg.appendChild(status);

    const say = (msg, ok) => { status.textContent = msg; status.className = 'snz-status ' + (ok ? 'snz-ok' : 'snz-bad'); };
    const close = () => { document.removeEventListener('keydown', onKey, true); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
    cancel.addEventListener('click', close);

    test.addEventListener('click', async () => {
      say('Testing…', true);
      try {
        await checkSab(url.value, key.value.trim());
        say('Connected. The API key works.', true);
      } catch (e) { say(e.message, false); }
    });

    save.addEventListener('click', () => {
      if (pat.value.trim()) {
        try { new RegExp(pat.value.trim(), 'i'); }
        catch (e) { say('The extra link pattern is not a valid regex.', false); return; }
      }
      const ruleLines = rules.value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      for (let i = 0; i < ruleLines.length; i++) {
        try { parseRule(ruleLines[i]); }
        catch (e) { say('Button rule ' + (i + 1) + ': ' + e.message, false); return; }
      }
      const next = {
        url: normUrl(url.value) || DEFAULTS.url,
        apiKey: key.value.trim(),
        category: cat.value.trim(),
        sites: Array.from(new Set(sites.value.split(/\r?\n/).map(normHost).filter(Boolean))),
        extraPattern: pat.value.trim(),
        rules: ruleLines,
      };
      saveCfg(next);
      maybeWatch();
      close();
      toast('Send NZB settings saved.');
    });

    document.documentElement.appendChild(overlay);
    (cfg.apiKey ? url : key).focus();
  }

  // ---------- "check this page" ----------

  // walks a document, its readable frames and open shadow roots; calls fn(element, where)
  function walkAll(doc, where, fn, depth) {
    if ((depth || 0) > 6) return;
    const visit = (root, label) => {
      root.querySelectorAll('*').forEach(el => {
        fn(el, label);
        if (el.shadowRoot) visit(el.shadowRoot, label + ' > shadow of <' + el.localName + '>');
        if (el.localName === 'iframe') {
          let d = null;
          try { d = el.contentDocument; } catch (e) { /* other origin */ }
          if (d) walkAll(d, label + ' > frame', fn, (depth || 0) + 1);
          else fn(null, label + ' > frame from another site');
        }
      });
    };
    visit(doc, where);
  }

  function diagnose(inDoc) {
    const doc = inDoc || document;
    const cfg = loadCfg();
    const L = [];
    const host = normHost(location.hostname);
    const listed = siteMatch(cfg.sites, host);
    if (!inDoc) L.push('Send NZB v' + VERSION);
    if (!inDoc) L.push('Page: ' + host + (listed ? ' - in your Sites list (' + listed + ')' : ' - NOT in your Sites list, so nothing happens here'));
    if (!inDoc) L.push('SABnzbd: ' + (cfg.apiKey ? 'address and API key are set' : 'API key is MISSING'));
    const frames = document.querySelectorAll('iframe').length;
    if (!inDoc && isTop && frames) L.push('This page has ' + frames + ' frame(s); each one is listed below.');
    L.push('NZB links found ' + (inDoc ? 'in this frame' : 'on this page') + ': ' + Array.from(doc.querySelectorAll('a[href]')).filter(a => isNzbLink(a, cfg)).length);
    if (!inDoc) {
      cfg.rules.forEach((line, i) => {
        let rule;
        try { rule = parseRule(line); } catch (e) { return; }
        const found = {}; let total = 0; const foreign = new Set(); let first = '';
        walkAll(document, 'main page', (el, where) => {
          if (!el) { foreign.add(where); return; }
          const txt = el.getAttribute('onclick');
          if (txt && rule.re.test(txt)) {
            total++; found[where] = (found[where] || 0) + 1;
            if (!first) first = '<' + el.localName + ' class="' + (el.className || '') + '"' + (el.id ? ' id="' + el.id + '"' : '') + '>';
          }
        });
        L.push('Search everywhere for rule ' + (i + 1) + ' (any element whose onclick matches the ID regex): ' + total + ' found');
        Object.keys(found).forEach(k => L.push('  ' + found[k] + ' in ' + k));
        if (first) L.push('  first one is ' + first + ' - the rule selector must match this');
        foreign.forEach(k => L.push('  could not look inside: ' + k));
        if (!total) L.push('  none - the buttons may be drawn later, by script, or sit in a frame from another site');
      });
    }
    if (!cfg.rules.length) L.push('Button rules: none saved');
    cfg.rules.forEach((line, i) => {
      const n = 'Rule ' + (i + 1) + ': ';
      let rule;
      try { rule = parseRule(line); } catch (e) { L.push(n + 'cannot be used - ' + e.message); return; }
      const els = Array.from(doc.querySelectorAll(rule.selector));
      L.push(n + 'selector "' + rule.selector + '" matches ' + els.length + ' element(s)');
      if (!els.length) return;
      const text = el => el.getAttribute('onclick') || el.outerHTML;
      const hits = els.filter(el => rule.re.test(text(el)));
      L.push('  ' + hits.length + ' of them match the ID regex');
      if (!hits.length) { L.push('  the first one reads: ' + text(els[0]).slice(0, 140)); return; }
      const all = rule.link + ' ' + (rule.check ? rule.check.url + ' ' + rule.check.data : '');
      const names = Array.from(new Set((all.match(/\{[A-Za-z_]\w*\}/g) || []).map(x => x.slice(1, -1))));
      names.forEach(v => {
        const val = getPageVar(v, doc);
        L.push('  page variable ' + v + ': ' + (val === undefined ? 'NOT FOUND' : 'found (' + String(val).length + ' characters, read from ' + lastVarSource + ')'));
      });
      try { fillTemplate(rule.link, rule.re.exec(text(hits[0])), doc); L.push('  the download address can be built - a click should work'); }
      catch (e) { L.push('  the download address cannot be built: ' + e.message); }
    });
    return L;
  }

  function openCheck() {
    ensureStyles();
    if (document.querySelector('.snz-overlay')) return;
    const overlay = document.createElement('div');
    overlay.className = 'snz-overlay';
    const dlg = document.createElement('div');
    dlg.className = 'snz-dialog';
    overlay.appendChild(dlg);
    const h = document.createElement('h2');
    h.textContent = 'Send NZB: check this page';
    const pre = document.createElement('pre');
    pre.className = 'snz-pre';
    diagBox = pre;
    diagReplies = [];
    diagWaiting = document.querySelectorAll('iframe').length;
    renderDiag();
    const row = document.createElement('div');
    row.className = 'snz-row';
    const grow = Object.assign(document.createElement('div'), { className: 'snz-grow' });
    const close = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Close', className: 'snz-primary', id: 'snz-close' });
    row.append(grow, close);
    dlg.append(h, pre, row);
    const done = () => { diagBox = null; document.removeEventListener('keydown', onKey, true); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) done(); });
    close.addEventListener('click', done);
    document.documentElement.appendChild(overlay);
    document.querySelectorAll('iframe').forEach(f => {
      try { f.contentWindow.postMessage({ snz: 'diag-request' }, '*'); } catch (e) { /* not reachable */ }
    });
    setTimeout(() => { diagTimedOut = true; renderDiag(); }, 1500);
    diagTimedOut = false;
  }

  let diagBox = null, diagReplies = [], diagWaiting = 0, diagTimedOut = false;

  function renderDiag() {
    if (!diagBox) return;
    const L = diagnose();
    Array.from(document.querySelectorAll('iframe')).forEach((f, i) => {
      let where = 'blank or inline (no address)';
      try { if (f.getAttribute('src') && !/^(about|javascript):/i.test(f.getAttribute('src'))) where = new URL(f.src, location.href).host || where; } catch (e) { /* keep */ }
      L.push('', '--- Frame ' + (i + 1) + ': ' + where + (f.hasAttribute('sandbox') ? ', sandboxed' : '') + ' ---');
      let fd = null;
      try { fd = f.contentDocument; } catch (e) { /* other origin */ }
      if (fd) { L.push('read directly from this page'); diagnose(fd).forEach(x => L.push(x)); }
      else L.push('cannot be read from this page (another site); it needs the script to run inside it');
    });
    diagReplies.forEach(r => { L.push('', '--- Frame at ' + r.host + ' answered itself ---'); r.lines.forEach(x => L.push(x)); });
    diagBox.textContent = L.join('\n');
  }

  // ---------- sending ----------

  const busy = new Set();

  async function handleLink(href, cfg, opts) {
    opts = opts || {};
    if (!cfg.apiKey) {
      toast('Send NZB: enter your SABnzbd address and API key first.', { ok: false });
      requestSettings();
      return;
    }
    if (busy.has(href)) return;
    busy.add(href);
    toast('Sending to SABnzbd…', { sticky: true });
    try {
      if (opts.check) await runCheck(opts.check);
      const file = await fetchNzb(href, opts.fallbackName);
      const data = await uploadToSab(cfg, file);
      if (data && data.status && Array.isArray(data.nzo_ids) && data.nzo_ids.length) {
        toast('Sent to SABnzbd: ' + file.name);
      } else if (data && data.error) {
        throw new Error('SABnzbd: ' + data.error);
      } else {
        throw new Error('SABnzbd did not queue it (probably a duplicate).');
      }
    } catch (e) {
      const msg = /[.!?]$/.test(e.message) ? e.message : e.message + '.';
      toast(msg + ' Shift+click to download it normally.', { ok: false });
    } finally {
      busy.delete(href);
    }
  }

  function onClick(e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const first = e.composedPath ? e.composedPath()[0] : null; // reaches into open shadow roots
    const t = first && first.closest ? first : (e.target && e.target.closest ? e.target : null);
    if (!t) return;
    const doc = t.ownerDocument || document;
    const cfg = loadCfg();
    let host = '';
    try { host = doc.location.hostname; } catch (err) { /* none */ }
    if (!siteMatch(cfg.sites, host || location.hostname)) return; // a blank frame counts as the page it is in

    const a = t.closest('a[href]');
    if (a && isNzbLink(a, cfg)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      handleLink(new URL(a.href, doc.baseURI || location.href).href, cfg);
      return;
    }

    for (const line of cfg.rules) {
      let rule;
      try { rule = parseRule(line); } catch (err) { continue; }
      const el = t.closest(rule.selector);
      if (!el) continue;
      const m = rule.re.exec(el.getAttribute('onclick') || el.outerHTML);
      if (!m) continue;
      e.preventDefault();
      e.stopImmediatePropagation(); // the button's own onclick must not run
      try {
        const opts = { fallbackName: pageTitleName() };
        const href = fillTemplate(rule.link, m, doc);
        if (rule.check) {
          opts.check = { method: rule.check.method, url: fillTemplate(rule.check.url, m, doc),
            data: fillTemplate(rule.check.data, m, doc), expect: rule.check.expect };
        }
        handleLink(href, cfg, opts);
      } catch (err) {
        toast(err.message + ' Shift+click to use the button normally.', { ok: false });
      }
      return;
    }
  }

  document.addEventListener('click', onClick, true);

  // ---------- frames the top page can read ----------
  //
  // Tampermonkey skips blank and inline frames, so the top page attaches the click handler to every frame whose
  // document it can read, now and as frames are added. Only done on sites in your list.

  const hookedDocs = new WeakSet();
  const seenFrames = new WeakSet();
  let watching = false;

  function hookFrame(f) {
    const tryHook = () => { try { hookDoc(f.contentDocument); } catch (e) { /* another origin */ } };
    if (!seenFrames.has(f)) { seenFrames.add(f); f.addEventListener('load', tryHook); }
    tryHook();
  }

  function hookDoc(d) {
    if (!d || hookedDocs.has(d)) return;
    hookedDocs.add(d);
    if (d !== document) d.addEventListener('click', onClick, true);
    const scan = () => d.querySelectorAll('iframe').forEach(hookFrame);
    scan();
    try {
      new MutationObserver(muts => {
        const added = muts.some(m => Array.from(m.addedNodes).some(n => n.nodeType === 1 && (n.tagName === 'IFRAME' || (n.querySelector && n.querySelector('iframe')))));
        if (added) scan();
      }).observe(d.documentElement || d, { childList: true, subtree: true });
    } catch (e) { /* no observer */ }
  }

  function maybeWatch() {
    if (!isTop || watching || !siteMatch(loadCfg().sites, location.hostname)) return;
    watching = true;
    hookDoc(document);
  }
  maybeWatch();

  // ---------- frames: messages between a frame and the top page ----------

  window.addEventListener('message', e => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (isTop) {
      if (d.snz === 'toast' && typeof d.msg === 'string') showToast(d.msg, { ok: d.ok ? undefined : false, sticky: !!d.sticky });
      else if (d.snz === 'settings') openSettings();
      else if (d.snz === 'diag-reply' && typeof d.host === 'string' && Array.isArray(d.lines)) {
        diagReplies.push({ host: d.host, lines: d.lines.map(String) });
        renderDiag();
      }
    } else if (d.snz === 'diag-request') {
      try { window.parent.postMessage({ snz: 'diag-reply', host: location.hostname, lines: diagnose() }, '*'); } catch (err) { /* no parent */ }
    }
  });

  // ---------- menu (top page only, so entries are not repeated for every frame) ----------

  if (isTop) registerMenu();

  function registerMenu() {
  GM_registerMenuCommand('Send NZB: settings', openSettings);
  GM_registerMenuCommand('Send NZB: check this page', openCheck);

  const here = normHost(location.hostname);
  const listed = siteMatch(loadCfg().sites, here);
  if (listed) {
    GM_registerMenuCommand('Send NZB: stop using on ' + listed, () => {
      const cfg = loadCfg();
      cfg.sites = cfg.sites.filter(s => s !== listed);
      saveCfg(cfg);
      toast('Send NZB is off for ' + listed + '. Links download normally again.');
    });
  } else {
    GM_registerMenuCommand('Send NZB: use on ' + here, () => {
      const cfg = loadCfg();
      if (!cfg.sites.includes(here)) cfg.sites.push(here);
      saveCfg(cfg);
      maybeWatch();
      toast('Send NZB is on for ' + here + '. NZB links here now go to SABnzbd.');
    });
  }
  }
})();
