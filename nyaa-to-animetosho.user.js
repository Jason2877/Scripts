// ==UserScript==
// @name         Nyaa → AnimeTosho
// @namespace    https://nyaa.si/
// @version      1.5
// @description  Jump from a nyaa.si torrent to its AnimeTosho entry
// @match        https://nyaa.si/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      animetosho.net
// @connect      feed.animetosho.net
// ==/UserScript==

(function () {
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
    btn.textContent = '…';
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
      btn.textContent = btn.dataset.label;
      GM_openInTab(entry.link, { active: !background });
    } else {
      log('No verified match, opening search page');
      btn.textContent = '✗ No match';
      setTimeout(() => { btn.textContent = btn.dataset.label; }, 2500);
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

  function makeButton(nyaaId, getTitle, hash, label, cachedLink) {
    const a = document.createElement('a');
    a.className = BTN;
    a.dataset.label = label;
    a.textContent = label;
    a.style.cssText = 'margin-left:6px;font-weight:bold;cursor:pointer;';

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
    });

    // Torrent view page: to the right of Download / Magnet (and the send-to-client link, if present)
    const m = location.pathname.match(/^\/view\/(\d+)/);
    if (m && !document.querySelector('.' + BTN)) {
      const footerMag = document.querySelector('.panel-footer a[href^="magnet:"]');
      if (footerMag) {
        const anchor = footerMag.parentElement.querySelector('.nsc-send') || footerMag;
        anchor.insertAdjacentElement('afterend',
          makeButton(m[1], viewTitle, hashFrom(document), 'AnimeTosho', cached(m[1])));
      }
    }
  }

  addButtons();

  // Add buttons to rows that appear later or get rebuilt by other scripts.
  // addButtons() skips rows that already have a button, so this cannot loop.
  let timer = null;
  new MutationObserver((mutations) => {
    if (mutations.every((m) => m.target.closest && m.target.closest('.' + BTN))) return;
    clearTimeout(timer);
    timer = setTimeout(addButtons, 100);
  }).observe(document.body, { childList: true, subtree: true });
})();
