// ==UserScript==
// @name         Send NZB to SABnzbd
// @namespace    send-nzb-sabnzbd
// @version      1.0.1
// @description  Click an NZB link on a site you choose and it goes straight to SABnzbd. No download, no Firefox file association.
// @updateURL    https://raw.githubusercontent.com/Jason2877/Scripts/main/SendNzb/send-nzb.user.js
// @downloadURL  https://raw.githubusercontent.com/Jason2877/Scripts/main/SendNzb/send-nzb.user.js
// @match        http://*/*
// @match        https://*/*
// @run-at       document-end
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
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
 * BYPASS: Shift+click (or Ctrl/Alt/middle click) a link to download it normally.
 *
 * A send only counts when SABnzbd replies status true with a job ID.
 * A duplicate that SABnzbd discards has no job ID and is shown as a failure.
 *
 * The script is injected on every http(s) page (Tampermonkey cannot match a list that
 * you edit later), but on a site that is not in your list it does nothing except
 * add its two menu entries.
 */

(function () {
  'use strict';

  const CFG_KEY = 'snz.cfg';
  const DEFAULTS = {
    url: 'http://localhost:8080',
    apiKey: '',
    category: '',
    sites: ['animetosho.org'],
    extraPattern: '',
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
    return cfg;
  }

  function saveCfg(cfg) {
    GM_setValue(CFG_KEY, JSON.stringify({
      url: cfg.url, apiKey: cfg.apiKey, category: cfg.category,
      sites: cfg.sites, extraPattern: cfg.extraPattern,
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
  function pickName(headers, finalUrl, kind) {
    let name = '';
    const cd = /content-disposition:[^\r\n]*/i.exec(headers || '');
    if (cd) {
      const star = /filename\*\s*=\s*utf-8''([^;\r\n]+)/i.exec(cd[0]);
      const plain = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(cd[0]);
      try { name = star ? decodeURIComponent(star[1].trim()) : (plain ? plain[1].trim() : ''); }
      catch (e) { name = plain ? plain[1].trim() : ''; }
    }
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

  async function fetchNzb(url) {
    let r;
    try { r = await request({ method: 'GET', url, responseType: 'arraybuffer' }); }
    catch (e) { throw new Error('Could not download the NZB from the site (' + e.message.toLowerCase() + ').'); }
    if (r.status < 200 || r.status >= 300) throw new Error('Download failed: HTTP ' + r.status + '.');
    const bytes = new Uint8Array(r.response);
    const kind = sniff(bytes);
    if (!kind) throw new Error("That link didn't return an NZB (login or error page?)");
    return { bytes, kind, name: pickName(r.responseHeaders, r.finalUrl || url, kind) };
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
      .snz-status { min-height:16px; font-size:12px; }
      .snz-status.snz-ok { color:var(--n-green); }
      .snz-status.snz-bad { color:var(--n-red); }
    `);
  }

  let toastEl = null, toastTimer = null;
  function toast(msg, opts) {
    opts = opts || {};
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
    dlg.appendChild(field('Extra link pattern', pat, 'Regex. For sites whose NZB links do not end in .nzb. Matched against the full link.'));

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
      const next = {
        url: normUrl(url.value) || DEFAULTS.url,
        apiKey: key.value.trim(),
        category: cat.value.trim(),
        sites: Array.from(new Set(sites.value.split(/\r?\n/).map(normHost).filter(Boolean))),
        extraPattern: pat.value.trim(),
      };
      saveCfg(next);
      close();
      toast('Send NZB settings saved.');
    });

    document.documentElement.appendChild(overlay);
    (cfg.apiKey ? url : key).focus();
  }

  // ---------- sending ----------

  const busy = new Set();

  async function handleLink(href, cfg) {
    if (!cfg.apiKey) {
      toast('Send NZB: enter your SABnzbd address and API key first.', { ok: false });
      openSettings();
      return;
    }
    if (busy.has(href)) return;
    busy.add(href);
    toast('Sending to SABnzbd…', { sticky: true });
    try {
      const file = await fetchNzb(href);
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
      toast(msg + ' Shift+click the link to download it normally.', { ok: false });
    } finally {
      busy.delete(href);
    }
  }

  function onClick(e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    const cfg = loadCfg();
    if (!siteMatch(cfg.sites, location.hostname)) return;
    if (!isNzbLink(a, cfg)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    handleLink(new URL(a.href, location.href).href, cfg);
  }

  document.addEventListener('click', onClick, true);

  // ---------- menu ----------

  GM_registerMenuCommand('Send NZB: settings', openSettings);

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
      toast('Send NZB is on for ' + here + '. NZB links here now go to SABnzbd.');
    });
  }
})();
