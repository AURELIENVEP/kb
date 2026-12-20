/* Coffre : clés, chiffrement du contenu et des données, synchronisation entre appareils.
   Rien de personnel ne quitte l'appareil en clair. La clé vient du lien personnel (partie après #, jamais envoyée au serveur). */
(function () {
  'use strict';
  var API = 'https://api.github.com', PUBLIC = 'https://aurelienvep.github.io/kb/', AI = 'https://api.anthropic.com';
  var SALT = 'kettlebell-v1', VAULT = 'kb.vault', SYNC = 'kb.sync', LEGACY = 'kettlebell.suivi.v1', AIKEY = 'kb.ai', FILE = 'journal.enc', MAGIC = 'KBS1';
  var te = new TextEncoder(), td = new TextDecoder();
  var keys = null, volatile = false, state = null, cfg = null, cipher = null, aiKey = '';
  var memKey = '';   // clé du lien, gardée en mémoire jusqu'à la fermeture de l'onglet, seulement quand le site a été ouvert par le lien
  var handlers = { remote: null, status: null };
  var status = { on: false, busy: false, at: 0, error: '' };
  var writing = Promise.resolve(), syncTimer = null, again = false, dead = false;

  /* ---------- octets ---------- */
  function fromB64(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
    while (s.length % 4) s += '=';
    var b = atob(s), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function toB64(u) {
    var s = '';
    for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
    return btoa(s);
  }

  /* ---------- lien personnel ---------- */
  var RE_KEY = /^[A-Za-z0-9_-]{43}$/, RE_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/, RE_TOKEN = /^github_pat_[A-Za-z0-9_]{20,255}$/, RE_AI = /^sk-ant-(?!admin)[A-Za-z0-9_-]{20,300}$/;
  function parseLink(text) {
    var t = String(text || '').trim(), out = { k: '', g: '', t: '', a: '' };
    if (RE_KEY.test(t)) { out.k = t; return out; }
    var i = t.indexOf('#'); if (i >= 0) t = t.slice(i + 1);
    t.split('&').forEach(function (part) {
      var j = part.indexOf('='); if (j < 1) return;
      var name = part.slice(0, j), val = part.slice(j + 1);
      try { val = decodeURIComponent(val); } catch (e) {}
      if (name === 'k' && RE_KEY.test(val)) out.k = val;
      else if (name === 'g' && RE_REPO.test(val)) out.g = val;
      else if (name === 't' && RE_TOKEN.test(val)) out.t = val;
      else if (name === 'a' && RE_AI.test(val)) out.a = val;
    });
    return out;
  }

  /* ---------- chiffrement : HKDF-SHA-256 puis AES-256-GCM ---------- */
  async function derive(k) {
    var raw = fromB64(k); if (raw.length !== 32) throw new Error('clé');
    var base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    raw.fill(0);
    function one(info) {
      return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode(SALT), info: te.encode(info) }, base,
        { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    return { content: await one('content'), data: await one('data') };
  }
  /* L'étiquette (contenu, suivi, réglage de synchronisation) est liée au chiffrement : un fichier fait pour un usage est refusé pour un autre. */
  async function seal(key, bytes, label) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te.encode(label) }, key, bytes));
    var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
    return out;
  }
  async function open(key, bytes, label) {
    if (bytes.length < 29) throw new Error('données');
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: te.encode(label) }, key, bytes.subarray(12)));
  }
  async function sealJson(o, label) { return seal(keys.data, te.encode(JSON.stringify(o)), label || 'suivi'); }
  async function openJson(bytes, label) { return JSON.parse(td.decode(await open(keys.data, bytes, label || 'suivi'))); }

  /* ---------- clés gardées dans le navigateur, non exportables ---------- */
  function db() {
    return new Promise(function (res, rej) {
      var r; try { r = indexedDB.open('kb', 1); } catch (e) { rej(e); return; }
      r.onupgradeneeded = function () { r.result.createObjectStore('k'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('k', mode), q = fn(tx.objectStore('k'));
        tx.oncomplete = function () { d.close(); res(q.result); };
        tx.onerror = tx.onabort = function () { d.close(); rej(tx.error); };
      });
    });
  }
  function usable(k) { return !!(k && k.content && k.data && k.content.type === 'secret' && k.content.extractable === false && k.data.extractable === false); }

  /* ---------- état ---------- */
  function fresh() { return { v: 2, done: {}, days: {}, meals: {}, coach: {}, favs: {}, extra: {}, weight: '', sound: true, voice: true, prefsAt: 0, resetAt: 0 }; }
  function int(v, lo, hi) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi ? v : undefined; }
  function txt(v, max) { return typeof v === 'string' ? v.slice(0, max) : undefined; }
  /* Une date d'enregistrement : un entier de millisecondes, au plus un jour dans le futur. Au-delà, elle est ignorée, sinon elle gagnerait toutes les fusions à venir. */
  function stamp(v) { return typeof v === 'number' && isFinite(v) && v > 0 && v <= Date.now() + 86400000 ? Math.floor(v) : 0; }
  var RE_EX = /^[a-z0-9]{2,20}$/;
  function cleanDay(v) {
    var o = { at: stamp(v.at) }, x;
    if ((x = int(v.sleep, 4, 9)) !== undefined) o.sleep = x;
    ['energy', 'sore', 'mood'].forEach(function (k) { var n = int(v[k], 1, 5); if (n !== undefined) o[k] = n; });
    if (typeof v.pain === 'boolean') o.pain = v.pain;
    if (o.pain && (x = txt(v.where, 40))) o.where = x;
    if (typeof v.bw === 'number' && isFinite(v.bw) && v.bw >= 30 && v.bw <= 250) o.bw = Math.round(v.bw * 10) / 10;
    if ((x = txt(v.note, 300))) o.note = x;
    return o;
  }
  function cleanDone(v) {
    var o = { at: stamp(v.at) }, x;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(v.date)) o.date = v.date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v.day)) o.day = v.day;
    x = typeof v.weight === 'number' ? String(v.weight) : v.weight;
    if (typeof x === 'string' && /^\d{1,3}([.,]\d)?$/.test(x)) o.weight = x;
    if ((x = txt(v.feel, 30))) o.feel = x;
    if ((x = int(v.min, 0, 600)) !== undefined) o.min = x;
    if (Array.isArray(v.plus)) { x = v.plus.filter(function (id) { return typeof id === 'string' && RE_EX.test(id); }).slice(0, 6); if (x.length) o.plus = x; }
    return o;
  }
  function whole(v, lo, hi) { return typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : 0; }
  /* Un repas : rien n'est gardé de la photo, seulement l'estimation. Un repas supprimé laisse une marque, pour que les autres appareils le retirent aussi. */
  function cleanMeal(v) {
    var o = { at: stamp(v.at) }, x;
    if (v.del === true) { o.del = true; return o; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.day)) return null;
    o.day = v.day;
    if (/^\d{2}:\d{2}$/.test(v.time)) o.time = v.time;
    o.name = txt(v.name, 80) || 'Repas';
    o.kcal = whole(v.kcal, 0, 6000);
    ['p', 'c', 'f', 'fib'].forEach(function (k) { o[k] = whole(v[k], 0, 900); });
    if ((x = int(v.sure, 1, 3)) !== undefined) o.sure = x;
    if ((x = txt(v.tip, 400))) o.tip = x;
    if ((x = txt(v.note, 300))) o.note = x;
    o.items = (Array.isArray(v.items) ? v.items : []).slice(0, 15).map(function (it) {
      if (!it || typeof it !== 'object') return null;
      var n = txt(it.n, 60); return n ? { n: n, g: whole(it.g, 0, 5000), kcal: whole(it.kcal, 0, 6000) } : null;
    }).filter(Boolean);
    return o;
  }
  function cleanCoach(v) { var t = txt(v.text, 1500); return t ? { at: stamp(v.at), text: t } : null; }
  function clean(s) {
    var o = fresh(); if (!s || typeof s !== 'object') return o;
    if (s.done && typeof s.done === 'object') Object.keys(s.done).sort().slice(0, 200).forEach(function (id) {
      var v = s.done[id]; if (v && typeof v === 'object' && /^s\d{1,2}-\d$/.test(id)) o.done[id] = cleanDone(v);
    });
    if (s.days && typeof s.days === 'object') Object.keys(s.days).sort().slice(-1500).forEach(function (id) {
      var v = s.days[id]; if (v && typeof v === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(id)) o.days[id] = cleanDay(v);
    });
    /* Les repas et les bilans de plus de 400 jours sont retirés, pour que le fichier ne grossisse pas sans fin. */
    var oldMs = Date.now() - 400 * 86400000, oldDay = new Date(oldMs).toISOString().slice(0, 10);
    if (s.meals && typeof s.meals === 'object') Object.keys(s.meals).sort().slice(-5000).forEach(function (id) {
      var v = s.meals[id]; if (!v || typeof v !== 'object' || !/^m[a-z0-9]{6,20}$/.test(id)) return;
      v = cleanMeal(v);
      if (v && (v.del ? v.at >= oldMs : v.day >= oldDay)) o.meals[id] = v;
    });
    if (s.coach && typeof s.coach === 'object') Object.keys(s.coach).sort().slice(-450).forEach(function (id) {
      var v = s.coach[id]; if (v && typeof v === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(id) && id >= oldDay) { v = cleanCoach(v); if (v) o.coach[id] = v; }
    });
    /* Favoris et exercices ajoutés à la prochaine séance : un oui ou un non daté par exercice. */
    ['favs', 'extra'].forEach(function (m) {
      if (s[m] && typeof s[m] === 'object') Object.keys(s[m]).sort().slice(0, 200).forEach(function (id) {
        var v = s[m][id]; if (v && typeof v === 'object' && RE_EX.test(id)) o[m][id] = { at: stamp(v.at), on: v.on === true };
      });
    });
    o.weight = /^\d{1,3}([.,]\d)?$/.test(String(s.weight)) ? String(s.weight) : '';
    o.sound = s.sound !== false; o.voice = s.voice !== false;
    o.prefsAt = stamp(s.prefsAt); o.resetAt = stamp(s.resetAt);
    return o;
  }
  /* Fusion de deux appareils : pour chaque séance et chaque jour, la saisie la plus récente gagne. */
  function merge(a, b) {
    a = clean(a); if (!b) return a; b = clean(b);
    var o = fresh();
    o.resetAt = Math.max(a.resetAt, b.resetAt);
    ['done', 'days', 'meals', 'coach', 'favs', 'extra'].forEach(function (m) {
      [a, b].forEach(function (src) {
        Object.keys(src[m]).forEach(function (id) {
          var v = src[m][id], at = +v.at || 0;
          if (m === 'done' && o.resetAt && at <= o.resetAt) return;
          var cur = o[m][id], curAt = cur ? +cur.at || 0 : -1;
          if (!cur || at > curAt || (at === curAt && canon(v) > canon(cur))) o[m][id] = v;
        });
      });
    });
    var pa = canon([a.weight, a.sound, a.voice]), pb = canon([b.weight, b.sound, b.voice]);
    var p = b.prefsAt > a.prefsAt || (b.prefsAt === a.prefsAt && pb > pa) ? b : a;
    o.weight = p.weight; o.sound = p.sound; o.voice = p.voice; o.prefsAt = p.prefsAt;
    /* Les plafonds s'appliquent aussi au résultat : deux appareils pleins ne font pas un fichier double. */
    return clean(o);
  }
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  async function loadState() {
    var raw = null, s = null;
    try { raw = localStorage.getItem(VAULT); } catch (e) {}
    if (raw) {
      try { s = clean(await openJson(fromB64(raw))); }
      catch (e) { try { localStorage.setItem(VAULT + '.illisible', raw); } catch (x) {} }
    }
    if (!s) s = fresh();
    /* Reprise de l'ancien suivi, qui était en clair : il est repris puis effacé. */
    try {
      var old = JSON.parse(localStorage.getItem(LEGACY) || 'null');
      if (old && old.done) {
        var now = Date.now();
        Object.keys(old.done).forEach(function (id) { if (!s.done[id] && old.done[id]) { old.done[id].at = now; s.done[id] = old.done[id]; } });
        if (!s.prefsAt) { s.weight = old.weight || ''; s.sound = old.sound !== false; s.voice = old.voice !== false; }
        s = clean(s);
        localStorage.setItem(VAULT, toB64(await sealJson(s)));
      }
      localStorage.removeItem(LEGACY);
    } catch (e) {}
    return s;
  }
  /* Un seul onglet écrit à la fois. Avant d'écrire, on relit ce qu'un autre onglet a pu enregistrer et on le fusionne. */
  function alone(fn) { return navigator.locks && navigator.locks.request ? navigator.locks.request('kb-suivi', fn) : fn(); }
  async function persistNow() {
    if (dead || !keys) return;
    var raw = localStorage.getItem(VAULT), disk = null;
    if (raw) { try { disk = clean(await openJson(fromB64(raw))); } catch (e) {} }
    var before = canon(clean(state)), merged = merge(state, disk);
    if (disk && canon(merged) === canon(disk)) { if (canon(merged) !== before) adopt(merged); return; }
    var bytes = toB64(await sealJson(merged));
    if (dead || !keys) return;
    localStorage.setItem(VAULT, bytes);
    if (canon(merged) !== before) adopt(merged);
  }
  function adopt(s) { state = s; if (handlers.remote) { try { handlers.remote(state); } catch (e) {} } }
  function persist() {
    writing = writing.then(function () { return alone(persistNow); }).then(function () { return true; }, function () { return false; });
    return writing;
  }
  function save(s) {
    if (!keys || dead) return Promise.resolve(false);
    state = s;
    var done = persist();
    if (cfg) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 2500); }
    return done;
  }
  /* Un autre onglet a enregistré, verrouillé ou effacé. */
  window.addEventListener('storage', function (e) {
    if (e.key === VAULT && e.newValue && keys && !dead) persist();
  });
  var chan = null; try { chan = new BroadcastChannel('kb'); chan.onmessage = function (e) { if (e.data === 'lock') { shut(); location.reload(); } }; } catch (e) {}
  function shut() { dead = true; keys = null; cfg = null; state = null; memKey = ''; aiKey = ''; clearTimeout(syncTimer); }

  /* ---------- démarrage ---------- */
  async function tryKey(k) {
    var d; try { d = await derive(k); } catch (e) { return false; }
    try { await open(d.content, cipher, 'contenu'); } catch (e) { return false; }
    keys = d; volatile = false; memKey = k;
    try { await idb('readwrite', function (st) { return st.put(keys, 'keys'); }); } catch (e) { volatile = true; }
    return true;
  }
  async function finish(link) {
    var content;
    try { content = JSON.parse(td.decode(await open(keys.content, cipher, 'contenu'))); }
    catch (e) { keys = null; return { status: 'locked', error: 'cle' }; }
    state = await loadState();
    cfg = await loadCfg(); status.on = !!cfg; status.at = cfg ? cfg.last || 0 : 0;
    aiKey = await loadAi();
    if (link && link.a) { aiKey = link.a; await storeAi(); }
    var out = { status: 'ok', content: content, state: state, volatile: volatile, syncError: '', viaLink: !!(link && link.k) };
    if (link && link.g && link.t) { try { await setSync(link.g, link.t); } catch (e) { out.syncError = e.message; } out.state = state; }
    else if (cfg) setTimeout(syncNow, 800);
    return out;
  }
  async function boot() {
    if (!window.isSecureContext || !window.crypto || !crypto.subtle) return { status: 'insecure' };
    var link = parseLink(location.hash);
    if (/^#(k|g|t|a)=/.test(location.hash) || link.k) { try { history.replaceState(null, '', location.pathname + location.search + '#/'); } catch (e) {} }
    try {
      var r = await fetch('content.enc', { cache: 'no-cache' });
      if (!r.ok) throw new Error('http');
      cipher = new Uint8Array(await r.arrayBuffer());
    } catch (e) { return { status: 'offline' }; }
    if (link.k) { if (!(await tryKey(link.k))) return { status: 'locked', error: 'lien' }; }
    else {
      var k = null; try { k = await idb('readonly', function (st) { return st.get('keys'); }); } catch (e) {}
      if (!usable(k)) return { status: 'locked' };
      keys = k;
      /* Sans la clé du site dans le lien, rien d'autre n'en est repris : un lien fabriqué ne peut changer ni la synchronisation ni la clé Claude. */
      link = null;
    }
    return finish(link);
  }
  async function unlock(text) {
    var link = parseLink(text);
    if (!link.k || !cipher) return { status: 'locked', error: 'lien' };
    if (!(await tryKey(link.k))) return { status: 'locked', error: 'lien' };
    return finish(link);
  }

  /* ---------- synchronisation : fichier chiffré dans un dépôt GitHub privé ---------- */
  async function loadCfg() {
    try { var raw = localStorage.getItem(SYNC); if (!raw) return null; var c = await openJson(fromB64(raw), 'synchro'); return RE_REPO.test(c.repo) && RE_TOKEN.test(c.token) ? c : null; } catch (e) { return null; }
  }
  async function saveCfg() {
    try { if (cfg) localStorage.setItem(SYNC, toB64(await sealJson(cfg, 'synchro'))); else localStorage.removeItem(SYNC); } catch (e) {}
  }
  function tell() { if (handlers.status) { try { handlers.status(getStatus()); } catch (e) {} } }
  function getStatus() { return { on: !!cfg, repo: cfg ? cfg.repo : '', busy: status.busy, at: status.at, error: status.error }; }
  function call(c, path, method, body) {
    return fetch(API + '/repos/' + c.repo + path, {
      method: method || 'GET', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Authorization': 'Bearer ' + c.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  function fail(r) {
    if (r.status === 401) return new Error('Le jeton est refusé : il est faux ou expiré.');
    if (r.status === 403) return new Error('Le jeton n’a pas le droit d’écrire dans ce dépôt.');
    if (r.status === 404) return new Error('Dépôt introuvable, ou le jeton n’y a pas accès.');
    return new Error('GitHub a répondu une erreur ' + r.status + '.');
  }
  async function setSync(repo, token) {
    repo = String(repo || '').trim(); token = String(token || '').trim();
    if (!RE_REPO.test(repo)) throw new Error('Le nom du dépôt doit avoir la forme compte/dépôt.');
    if (/^gh[a-z]_/.test(token)) throw new Error('Ce jeton donne accès à tous vos dépôts. Créez un jeton « fine-grained », limité au dépôt de données.');
    if (!RE_TOKEN.test(token)) throw new Error('Ce texte ne ressemble pas à un jeton GitHub.');
    var c = { repo: repo, token: token, last: 0 }, r;
    try { r = await call(c, ''); } catch (e) { throw new Error('GitHub est injoignable. Vérifiez la connexion.'); }
    if (!r.ok) throw fail(r);
    var info = await r.json();
    if (info.private !== true) throw new Error('Ce dépôt est public. La synchronisation n’accepte qu’un dépôt privé.');
    cfg = c; await saveCfg(); status.on = true;
    await syncNow();
    if (status.error) throw new Error(status.error);
    return getStatus();
  }
  async function stopSync() { cfg = null; clearTimeout(syncTimer); await saveCfg(); status = { on: false, busy: false, at: 0, error: '' }; tell(); }
  async function pull(c) {
    var r = await call(c, '/contents/' + FILE);
    if (r.status === 404) return { state: null, sha: null };
    if (!r.ok) throw fail(r);
    var j = await r.json();
    if (!j.content) throw new Error('Le fichier de synchronisation est illisible.');
    var s;
    try { s = clean(await openJson(fromB64(j.content))); }
    catch (e) { throw new Error('Les données en ligne ont été chiffrées avec une autre clé.'); }
    return { state: s, sha: j.sha };
  }
  async function syncNow() {
    if (!cfg || !keys) return getStatus();
    if (status.busy) { again = true; return getStatus(); }
    var c = cfg;
    status.busy = true; status.error = ''; tell();
    try {
      for (var tryNo = 0; ; tryNo++) {
        var remote = await pull(c);
        var before = canon(clean(state)), merged = merge(state, remote.state);
        if (canon(merged) !== before) { adopt(merged); await persist(); }
        if (!keys || cfg !== c) break;
        if (remote.state && canon(remote.state) === canon(merged)) break;
        var body = { message: 'sync', content: toB64(await sealJson(merged)) };
        if (remote.sha) body.sha = remote.sha;
        var w = await call(c, '/contents/' + FILE, 'PUT', body);
        if (w.ok) break;
        if ((w.status === 409 || w.status === 422) && tryNo < 3) continue;
        throw fail(w);
      }
      status.at = Date.now();
      if (cfg === c) { cfg.last = status.at; await saveCfg(); }
    } catch (e) {
      status.error = e && e.message && !/fetch|network|load failed/i.test(e.message) ? e.message : 'Pas de connexion : la synchronisation reprendra plus tard.';
    }
    status.busy = false; tell();
    if (again) { again = false; setTimeout(syncNow, 500); }
    return getStatus();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && cfg && Date.now() - status.at > 60000) syncNow();
  });
  window.addEventListener('online', function () { if (cfg) syncNow(); });

  /* ---------- sauvegarde, verrouillage, effacement ---------- */
  async function exportBlob() {
    var body = await sealJson(state), head = te.encode(MAGIC), out = new Uint8Array(head.length + body.length);
    out.set(head, 0); out.set(body, head.length);
    return new Blob([out], { type: 'application/octet-stream' });
  }
  async function importFile(file) {
    if (!file || file.size > 5000000) throw new Error('Ce fichier n’est pas une sauvegarde du site.');
    var u = new Uint8Array(await file.arrayBuffer());
    if (td.decode(u.subarray(0, 4)) !== MAGIC) throw new Error('Ce fichier n’est pas une sauvegarde du site.');
    var s;
    try { s = clean(await openJson(u.subarray(4))); }
    catch (e) { throw new Error('Cette sauvegarde a été faite avec une autre clé.'); }
    state = merge(state, s);
    if (!(await persist())) throw new Error('Ce navigateur a refusé d’enregistrer la sauvegarde restaurée.');
    if (cfg) syncNow();
    return state;
  }
  /* ---------- Claude : analyse des repas. La clé reste dans ce module, chiffrée sur l'appareil, et ne part que chez Anthropic. ---------- */
  async function loadAi() {
    try { var raw = localStorage.getItem(AIKEY); if (!raw) return ''; var c = await openJson(fromB64(raw), 'ia'); return RE_AI.test(c.key) ? c.key : ''; } catch (e) { return ''; }
  }
  async function storeAi() {
    try { if (aiKey) localStorage.setItem(AIKEY, toB64(await sealJson({ key: aiKey }, 'ia'))); else localStorage.removeItem(AIKEY); } catch (e) {}
  }
  function aiCall(key, path, body) {
    return fetch(AI + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  async function aiFail(r) {
    var msg = ''; try { var j = await r.json(); msg = (j && j.error && j.error.message) || ''; } catch (e) {}
    if (r.status === 401) return new Error('La clé Claude est refusée : elle est fausse ou a été supprimée.');
    if (/credit balance/i.test(msg)) return new Error('Le compte Claude n’a plus de crédit. Ajoutez-en dans la Console Claude.');
    if (r.status === 403) return new Error('Cette clé Claude n’a pas le droit de faire cette demande.');
    if (r.status === 413) return new Error('La photo est trop lourde pour être envoyée.');
    if (r.status === 429) return new Error('Trop de demandes d’un coup. Réessayez dans une minute.');
    if (r.status >= 500) return new Error('Claude est momentanément indisponible. Réessayez.');
    return new Error('Claude a répondu une erreur ' + r.status + '.');
  }
  async function setAi(key) {
    key = String(key || '').trim();
    if (/^sk-ant-admin/.test(key)) throw new Error('C’est une clé d’administration. Créez une clé API ordinaire.');
    if (!RE_AI.test(key)) throw new Error('Ce texte ne ressemble pas à une clé API Claude (elle commence par sk-ant-).');
    var r;
    try { r = await aiCall(key, '/v1/models?limit=1'); } catch (e) { throw new Error('Claude est injoignable. Vérifiez la connexion.'); }
    if (!r.ok) throw await aiFail(r);
    aiKey = key; await storeAi();
    return true;
  }
  async function clearAi() { aiKey = ''; await storeAi(); }
  /* Envoie une demande à Claude et rend le texte de sa réponse. */
  async function ask(body) {
    if (!aiKey || !keys) throw new Error('Aucune clé Claude sur cet appareil.');
    var r;
    try { r = await aiCall(aiKey, '/v1/messages', body); } catch (e) { throw new Error('Pas de connexion : la demande n’est pas partie.'); }
    if (!r.ok) throw await aiFail(r);
    var j = await r.json();
    if (j.stop_reason === 'refusal') throw new Error('Claude a refusé cette demande.');
    if (j.stop_reason === 'max_tokens') throw new Error('La réponse de Claude a été coupée. Réessayez.');
    var t = (Array.isArray(j.content) ? j.content : []).filter(function (b) { return b && b.type === 'text' && typeof b.text === 'string'; }).map(function (b) { return b.text; }).join('');
    if (!t) throw new Error('Claude n’a rien répondu.');
    return t;
  }

  async function lock() {
    shut();
    try { await writing; } catch (e) {}
    try { await idb('readwrite', function (st) { return st.delete('keys'); }); } catch (e) {}
    try { if (chan) chan.postMessage('lock'); } catch (e) {}
  }
  async function wipe() {
    shut();
    try { await writing; } catch (e) {}
    try { await idb('readwrite', function (st) { return st.delete('keys'); }); } catch (e) {}
    try { [VAULT, SYNC, AIKEY, LEGACY, VAULT + '.illisible'].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
    try { if (chan) chan.postMessage('lock'); } catch (e) {}
    try { indexedDB.deleteDatabase('kb'); } catch (e) {}
    try { if (window.caches) { var names = await caches.keys(); await Promise.all(names.map(function (n) { return caches.delete(n); })); } } catch (e) {}
  }
  /* Lien à ouvrir une fois sur un autre appareil. Le lien personnel est redemandé : le site ne le garde pas. */
  async function deviceLink(text) {
    var k = parseLink(text).k || memKey;
    if (!k) throw new Error('Collez votre lien personnel complet.');
    var d; try { d = await derive(k); await open(d.content, cipher, 'contenu'); } catch (e) { throw new Error('Ce lien n’est pas le bon.'); }
    var url = (PUBLIC || location.origin + location.pathname) + '#k=' + k;
    if (cfg) url += '&g=' + cfg.repo + '&t=' + cfg.token;
    if (aiKey) url += '&a=' + aiKey;
    return url;
  }

  window.KBVault = {
    boot: boot, unlock: unlock, save: save,
    sync: { set: setSync, stop: stopSync, now: syncNow, status: getStatus },
    ai: { set: setAi, clear: clearAi, has: function () { return !!aiKey; }, ask: ask },
    exportBlob: exportBlob, importFile: importFile, lock: lock, wipe: wipe, deviceLink: deviceLink,
    hasLink: function () { return !!memKey; },
    personalLink: function () { return memKey ? (PUBLIC || location.origin + location.pathname) + '#k=' + memKey : ''; },
    on: function (name, fn) { handlers[name] = fn; },
    merge: merge
  };
})();
