/* Application : navigation, fiches, programme, questionnaire, suivi, mode séance. Aucune dépendance. Les vidéos de démonstration viennent de YouTube. */
(function () {
  'use strict';
  /* Le site refuse de s'afficher dans le cadre d'une autre page. */
  if ('deny' !== 'allow' && window.top !== window.self) { document.documentElement.textContent = ''; return; }
  var D = null, V = window.KBVault;
  var app = document.getElementById('app');
  var lives = [];       // vidéos en cours
  var session = null;   // séance en cours

  /* ---------- outils ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var state = null;
  function save() {
    return V.save(state).then(function (ok) {
      if (!ok && !document.getElementById('save-fail')) {
        var n = document.createElement('div'); n.className = 'note'; n.id = 'save-fail';
        n.textContent = 'Ce navigateur a refusé d’enregistrer (stockage plein ou bloqué). Cette saisie n’est pas gardée.';
        (document.querySelector('.finish') || app).insertAdjacentElement('afterbegin', n);
      }
      return ok;
    });
  }
  var cur = '#/';
  /* Navigation interne : ne dépend pas de la barre d'adresse (aperçus intégrés, cadres protégés). */
  function go(h) {
    cur = h;
    try { if (location.hash !== h) location.hash = h; } catch (e) {}
    route();
  }
  /* Confirmation en deux clics, sans fenêtre du navigateur (bloquée dans certains aperçus). */
  function confirmClick(btn, label, fn) {
    if (btn.getAttribute('data-armed')) { fn(); return; }
    var old = btn.textContent;
    btn.setAttribute('data-armed', '1'); btn.textContent = label;
    setTimeout(function () { if (btn.isConnected && btn.getAttribute('data-armed')) { btn.removeAttribute('data-armed'); btn.textContent = old; } }, 4000);
  }
  function ex(id) { return D.exercises.filter(function (e) { return e.id === id; })[0]; }
  function refs(list) {
    return (list || []).map(function (id) {
      var n = D.sources.map(function (s) { return s.id; }).indexOf(id) + 1;
      return n ? '<a class="ref" href="#/sources" title="' + esc(D.sources[n - 1].title) + '">[' + n + ']</a>' : '';
    }).join('');
  }
  function txt(item) { return typeof item === 'string' ? esc(item) : esc(item.t) + refs(item.s); }
  function ul(items, cls) { return '<ul' + (cls ? ' class="' + cls + '"' : '') + '>' + items.map(function (i) { return '<li>' + txt(i) + '</li>'; }).join('') + '</ul>'; }
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); var m = Math.floor(sec / 60), s = sec % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  function stopLive() { lives.forEach(function (l) { l.stop(); }); lives = []; }

  /* ---------- vidéos de démonstration : lecteur YouTube sans cookie, muet, en boucle ---------- */
  var HTTP = false; try { HTTP = /^https?:$/.test(location.protocol); } catch (e) {}
  var YT = 'https://www.youtube-nocookie.com';
  function clip(e) { return D.clips[e.id]; }
  /* Vignette : trois images de la vidéo qui défilent. */
  function thumb(e) {
    var c = clip(e), th = c.th || [1, 2, 3];
    return '<div class="flip">' + th.map(function (n, i) {
      return '<img alt="" loading="lazy"' + (i ? '' : ' class="on"') + ' src="https://i.ytimg.com/vi/' + c.id + '/hq' + n + '.jpg">';
    }).join('') + '</div>';
  }
  setInterval(function () {
    Array.prototype.forEach.call(document.querySelectorAll('.flip'), function (f) {
      var im = f.children; if (im.length < 2) return;
      var k = 0; for (var i = 0; i < im.length; i++) if (im[i].className === 'on') k = i;
      im[k].className = ''; im[(k + 1) % im.length].className = 'on';
    });
  }, 700);
  function credit(e) {
    var c = clip(e);
    return 'Démonstration : <a href="https://www.youtube.com/watch?v=' + c.id + '" target="_blank" rel="noopener noreferrer">' + esc(c.by) + ', sur YouTube</a>' + (c.note ? ' · ' + esc(c.note.replace(/\.$/, '')) : '');
  }
  /* Deux lecteurs se relaient : celui qui est caché se prépare pendant que l'autre joue. La boucle se fait ainsi sans
     que le titre et les boutons de YouTube reviennent à l'écran. Si le relais échoue, on retombe sur un simple retour au début. */
  var HIDE = 3600;   // temps que YouTube met à retirer son titre après un départ ou un saut
  function mountVid(el, e) {
    var c = clip(e), s0 = c.s || 0, pre = Math.max(0, s0 - 1), alive = true, paused = false, shown = false, act = null, sby = null;
    el.setAttribute('data-vid', e.id); el.classList.remove('live');
    var org = ''; try { org = '&origin=' + encodeURIComponent(location.origin); } catch (x) {}
    el.innerHTML = '<div class="vid-msg">La vidéo se charge. Elle a besoin d’une connexion internet.</div>' +
      '<img class="vid-cover" alt="" src="https://i.ytimg.com/vi/' + c.id + '/hq' + (c.th || [1])[0] + '.jpg"><div class="vid-shield"></div>';
    var cover = el.querySelector('.vid-cover');
    cover.addEventListener('error', function () { cover.style.display = 'none'; });
    function post(p, o) { try { p.f.contentWindow.postMessage(JSON.stringify(o), YT); } catch (x) {} }
    function cmd(p, fn, args) { post(p, { event: 'command', func: fn, args: args || [] }); }
    function player() {
      var f = document.createElement('iframe');
      f.title = e.name + ' : démonstration filmée'; f.allow = 'autoplay; encrypted-media';
      f.referrerPolicy = 'strict-origin-when-cross-origin'; f.tabIndex = -1;
      f.src = YT + '/embed/' + c.id + '?autoplay=1&mute=1&controls=0&rel=0&playsinline=1&loop=1&playlist=' + c.id + '&start=' + Math.floor(pre) +
        '&enablejsapi=1&iv_load_policy=3&disablekb=1&fs=0&cc_load_policy=0' + org;
      el.insertBefore(f, cover);
      var p = { f: f, t: 0, st: -1, dur: 0, ready: false, since: 0, nocc: 0, armed: false };
      p.hello = setInterval(function () { post(p, { event: 'listening', id: 'kb', channel: 'widget' }); }, 400);
      return p;
    }
    function reveal() { shown = true; cmd(act, 'setPlaybackRate', [1]); act.f.className = 'on'; el.classList.add('live'); }
    function arm(p) { p.armed = true; p.since = Date.now(); cmd(p, 'setPlaybackRate', [0.25]); cmd(p, 'seekTo', [pre, true]); cmd(p, 'playVideo'); }
    function swap() {
      var old = act; act = sby; sby = old;
      cmd(act, 'setPlaybackRate', [1]); act.f.className = 'on';
      sby.f.className = ''; sby.armed = false; cmd(sby, 'pauseVideo');
    }
    function step() {
      if (paused || !act) return;
      var now = Date.now();
      if (!shown) { if (act.st === 1 && now - act.since > HIDE) reveal(); else return; }
      var end = c.e || (act.dur > 4 ? act.dur - 0.8 : 0);
      if (!end) return;
      if (!sby && act.t >= end - 10) sby = player();
      if (sby && sby.ready && !sby.armed && act.t >= end - HIDE / 1000 - 0.6) arm(sby);
      if (act.t < end && act.st !== 0) return;
      if (sby && sby.armed && sby.st === 1 && now - sby.since > HIDE) swap();
      else if (act.t >= end + 1.5 || act.st === 0) { act.t = s0; cmd(act, 'seekTo', [s0, true]); cmd(act, 'playVideo'); }
    }
    function onMsg(ev) {
      if (!alive || ev.origin !== YT) return;
      var p = act && ev.source === act.f.contentWindow ? act : sby && ev.source === sby.f.contentWindow ? sby : null;
      if (!p) return;
      var d; try { d = JSON.parse(ev.data); } catch (x) { return; }
      if (!d || !d.event) return;
      var i = d.info || {};
      if (!p.ready) { p.ready = true; clearInterval(p.hello); cmd(p, 'mute'); cmd(p, 'setPlaybackRate', [0.25]); if (paused) cmd(p, 'pauseVideo'); }
      if (typeof i.currentTime === 'number') p.t = i.currentTime;
      if (typeof i.duration === 'number' && i.duration > 0) p.dur = i.duration;
      if (typeof i.playerState === 'number') {
        if (i.playerState === 1 && p.st !== 1) p.since = Date.now();
        p.st = i.playerState;
        /* Sous-titres automatiques coupés : la vidéo est muette et les consignes sont à l'écran, en français. */
        if (p.st === 1 && p.nocc < 3) { p.nocc++; cmd(p, 'unloadModule', ['captions']); cmd(p, 'unloadModule', ['cc']); }
      }
      step();
    }
    window.addEventListener('message', onMsg);
    act = player();
    /* Si le lecteur ne répond pas aux commandes, on montre quand même la vidéo. */
    var late = setTimeout(function () { if (alive && !shown && act) { shown = true; act.f.className = 'on'; el.classList.add('live'); } }, 9000);
    return {
      pause: function (v) {
        paused = v;
        if (act) cmd(act, v ? 'pauseVideo' : 'playVideo');
        if (sby && v) cmd(sby, 'pauseVideo');
        if (sby && !v && sby.armed) { sby.since = Date.now(); cmd(sby, 'playVideo'); }
      },
      stop: function () {
        alive = false; clearTimeout(late);
        [act, sby].forEach(function (p) { if (p) clearInterval(p.hello); });
        window.removeEventListener('message', onMsg); el.removeAttribute('data-vid'); el.classList.remove('live'); el.innerHTML = '';
      }
    };
  }
  function mountClips(root, into) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-clip]'), function (el) {
      (into || lives).push(mountVid(el, ex(el.getAttribute('data-clip'))));
    });
  }
  /* Durée d'une répétition, en millisecondes : le compteur avance à ce rythme. */
  var PACE = { pont: 3.8, halo: 4.3, souleve: 4.1, goblet: 4, rowing: 3.5, presse: 5, releve: 9, swing: 1.6 };
  function pace(b) { return (b.pace || PACE[b.ex] || 4) * 1000; }

  /* ---------- dates ---------- */
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function today() { return ymd(new Date()); }
  function asDate(key) { var p = key.split('-'); return new Date(+p[0], p[1] - 1, +p[2]); }
  function validDay(key) { return /^\d{4}-\d{2}-\d{2}$/.test(key || '') && ymd(asDate(key)) === key && key <= today(); }
  function dayLabel(key) { return asDate(key).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function lastDays(n) { var out = [], d = new Date(); d.setHours(12, 0, 0, 0); for (var i = n - 1; i >= 0; i--) { var x = new Date(d); x.setDate(d.getDate() - i); out.push(ymd(x)); } return out; }
  /* Jour d'une séance faite : les anciennes saisies n'ont que la date écrite en français. */
  function doneDay(x) { if (x.day) return x.day; var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(x.date || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }

  /* ---------- programme ---------- */
  function allSessions() {
    var out = [];
    D.program.weeks.forEach(function (w) {
      w.sessions.forEach(function (sid, i) {
        out.push({ key: 's' + w.n + '-' + (i + 1), week: w, index: i + 1, def: D.program.sessions[sid] });
      });
    });
    return out;
  }
  function nextSession() {
    var all = allSessions();
    for (var i = 0; i < all.length; i++) if (!state.done[all[i].key]) return all[i];
    return null;
  }
  function targetText(b) {
    var t = b.sec ? b.sec + ' s' : (b.reps + (b.unit ? ' ' + b.unit : ' rép.'));
    if (b.perSide) t += ' par côté';
    return (b.sets > 1 ? b.sets + ' × ' : '') + t;
  }
  /* Objectif d'une étape de travail : nombre à atteindre et texte. */
  function goal(w) {
    if (w.kind === 'time') return { n: w.b.sec, half: 0, unit: 'secondes', text: w.b.sec + ' secondes' };
    var both = /par sens/.test(w.b.unit || '');
    return { n: w.b.reps * (both ? 2 : 1), half: both ? w.b.reps : 0, unit: (w.b.unit || 'répétitions').replace(' par sens', ''), text: w.b.reps + ' ' + (w.b.unit || 'répétitions') };
  }
  /* Déroulé complet : chaque travail est précédé d'un repos ou d'un court décompte de préparation. */
  function buildSteps(def) {
    var work = [];
    def.blocks.forEach(function (b, bi) {
      for (var s = 1; s <= b.sets; s++) {
        var sides = b.perSide ? ['côté gauche', 'côté droit'] : [null];
        sides.forEach(function (side, si) {
          var last = si === sides.length - 1;
          work.push({ kind: b.sec ? 'time' : 'reps', b: b, bi: bi, set: s, side: side, restAfter: last ? (b.rest || 0) : (b.restSide || 0) });
        });
      }
    });
    var steps = [];
    work.forEach(function (w, k) {
      var prev = steps[steps.length - 1];
      if (!prev || prev.kind !== 'rest') steps.push({ kind: 'prep', sec: k === 0 ? 8 : 6, next: w });
      steps.push(w);
      if (w.restAfter > 0 && k < work.length - 1) steps.push({ kind: 'rest', sec: w.restAfter, next: work[k + 1] });
    });
    return steps;
  }
  function estimate(def) {
    var t = 0;
    buildSteps(def).forEach(function (s) {
      if (s.kind === 'rest' || s.kind === 'prep') t += s.sec;
      else if (s.kind === 'time') t += s.b.sec;
      else t += goal(s).n * pace(s.b) / 1000;
    });
    return Math.max(1, Math.round(t / 60));
  }
  function sessionOutline(def) {
    var h = '', part = null;
    def.blocks.forEach(function (b) {
      if (b.part !== part) { if (part !== null) h += '</ul>'; part = b.part; h += '<div class="plan-part">' + esc(part) + '</div><ul class="plan-list">'; }
      h += '<li><span><a href="#/exercice/' + b.ex + '">' + esc(ex(b.ex).name) + '</a></span><span class="num">' + esc(targetText(b)) + '</span></li>';
    });
    return h + '</ul>';
  }

  /* ---------- vues ---------- */
  function viewHome() {
    var all = allSessions(), nb = Object.keys(state.done).length, nx = nextSession();
    var h = '';
    var main = null;
    if (volatile) h += '<div class="note">Ce navigateur ne garde pas la clé du site. Il faudra rouvrir votre lien personnel à chaque visite.</div>';
    if (installHint) h += '<div class="note" id="install"><p><strong>Pour l’avoir comme une application.</strong> Sur iPhone ou iPad : touchez Partager, puis « Sur l’écran d’accueil ». L’icône demandera votre lien une seule fois : copiez-le maintenant, vous le collerez là-bas.</p>' +
      '<p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn small" id="install-copy">Copier mon lien</button><button class="btn small ghost" id="install-no">Plus tard</button></p></div>';
    if (nx) {
      main = nx.def.blocks.filter(function (b) { return b.part === 'Travail'; })[0] || nx.def.blocks[0];
      var pos = all.map(function (x) { return x.key; }).indexOf(nx.key) + 1;
      h += '<section class="hero"><div class="hero-text">' +
        '<div class="kicker">Semaine ' + nx.week.n + ' · séance ' + nx.index + ' · ' + pos + ' sur ' + all.length + '</div>' +
        '<h1>' + esc(nx.def.name) + '</h1><p class="lead">' + esc(nx.def.goal) + '</p>' +
        '<div class="meta"><span class="chip num">' + estimate(nx.def) + ' min</span><span class="chip num">' + nx.def.blocks.length + ' exercices</span><span class="chip">1 kettlebell</span></div>' +
        '<div><a class="btn primary big" href="#/seance/' + nx.key + '">Démarrer la séance</a></div>' +
        '<p class="hint">Un seul appui suffit. Le site montre chaque geste en vidéo, l’annonce à voix haute, compte vos répétitions et lance les repos tout seul. Vous gardez les mains libres.</p>' +
        '</div><div class="stage hero-stage"><div class="vid" data-clip="' + main.ex + '"></div><div class="hero-cap"><span>' + esc(ex(main.ex).name) + '</span><span class="num">' + esc(targetText(main)) + '</span></div>' +
        '<div class="vid-credit">' + credit(ex(main.ex)) + '</div></div></section>';
      h += '<h2>Au programme de cette séance</h2><div class="strip">' + nx.def.blocks.map(function (b) {
        var e = ex(b.ex);
        return '<a class="tile" href="#/exercice/' + b.ex + '">' + thumb(e) + '<div class="t-name">' + esc(e.name) + '</div><div class="t-target">' + esc(targetText(b)) + '</div></a>';
      }).join('') + '</div>';
    } else {
      h += '<section class="hero"><div class="hero-text"><div class="kicker">Programme terminé</div><h1>Les ' + all.length + ' séances sont faites</h1><p class="lead">' + esc(D.program.after) + '</p>' +
        '<div style="margin-top:22px"><a class="btn" href="#/programme">Revoir le programme</a></div></div></section>';
    }
    h += '<div class="grid2"><div class="panel"><h3>Mon avancement</h3><div class="weeks">' + D.program.weeks.map(function (w) {
      return '<div class="wk">' + w.sessions.map(function (sid, i) {
        var key = 's' + w.n + '-' + (i + 1);
        return '<span class="dot' + (state.done[key] ? ' done' : '') + (nx && nx.key === key ? ' next' : '') + '"></span>';
      }).join('') + '<span>S' + w.n + '</span></div>';
    }).join('') + '</div><p class="small muted num">' + nb + ' séance' + (nb > 1 ? 's' : '') + ' faite' + (nb > 1 ? 's' : '') + ' sur ' + all.length + ' · <a href="#/programme">voir le programme</a></p></div>' +
      dayCard() + '</div>';
    h += '<div class="panel" style="margin-top:16px"><h3>Avant chaque séance</h3>' + ul(D.safety.before) + '<p class="small" style="margin:0"><a href="#/securite">Toutes les règles de sécurité</a></p></div>';
    app.innerHTML = h;
    var ic = document.getElementById('install-copy'), ino = document.getElementById('install-no');
    if (ic) ic.addEventListener('click', function () {
      var t = V.personalLink();
      function ok() { ic.textContent = 'Lien copié'; }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, function () {});
    });
    if (ino) ino.addEventListener('click', function () { installHint = false; document.getElementById('install').remove(); });
    mountClips(app);
  }

  function viewProgram() {
    var nx = nextSession();
    var h = '<h1>Programme de ' + D.program.weeks.length + ' semaines</h1><p class="lead">' + txt(D.program.lead) + '</p>';
    h += '<div class="note">' + ul(D.program.rules) + '</div>';
    D.program.phases.forEach(function (ph) {
      h += '<h2>' + esc(ph.name) + '</h2><p>' + txt(ph.goal) + '</p>';
      D.program.weeks.filter(function (w) { return w.phase === ph.id; }).forEach(function (w) {
        h += '<div class="week"><div><div class="week-name">Semaine ' + w.n + '</div><div class="small muted">' + esc(w.note || '') + '</div></div><div>';
        w.sessions.forEach(function (sid, i) {
          var key = 's' + w.n + '-' + (i + 1), def = D.program.sessions[sid], d = state.done[key];
          h += '<div class="sess' + (nx && nx.key === key ? ' next' : '') + '"><span><span class="state' + (d ? ' done' : '') + '"></span>' +
            '<span class="sess-name">Séance ' + (i + 1) + ' · ' + esc(def.name) + '</span>' +
            (d ? ' <span class="small muted">faite le ' + esc(d.date) + (d.weight ? ', ' + esc(d.weight) + ' kg' : '') + (d.feel ? ', ' + esc(d.feel) : '') + '</span>' : '') +
            '</span><a class="btn small ' + (nx && nx.key === key ? 'primary' : 'ghost') + '" href="#/seance/' + key + '">' + (d ? 'Refaire' : 'Démarrer') + '</a></div>';
        });
        h += '</div></div>';
      });
    });
    h += '<h2>Contenu des séances</h2>';
    Object.keys(D.program.sessions).forEach(function (sid) {
      var def = D.program.sessions[sid];
      h += '<details class="card" style="margin-bottom:10px"><summary><strong>' + esc(def.name) + '</strong> <span class="muted">· environ ' + estimate(def) + ' min</span></summary>' +
        '<p class="muted" style="margin-top:10px">' + esc(def.goal) + '</p>' + sessionOutline(def) + '</details>';
    });
    h += '<h2>Et après ?</h2><p>' + txt(D.program.afterLong) + '</p>';
    h += '<p style="margin-top:28px"><button class="btn ghost small" id="reset">Effacer mon suivi</button></p>';
    app.innerHTML = h;
    document.getElementById('reset').addEventListener('click', function (ev) {
      confirmClick(ev.currentTarget, 'Cliquer encore pour tout effacer', function () { state.done = {}; state.resetAt = Date.now(); save(state); viewProgram(); });
    });
  }

  function viewExercises() {
    var h = '<h1>Les exercices</h1><p class="lead">' + txt(D.exercisesLead) + '</p><div class="ex-grid">';
    function card(e) {
      return '<a class="ex-card" href="#/exercice/' + e.id + '">' + thumb(e) +
        '<div class="name">' + esc(e.name) + '</div><div class="small muted">' + esc(e.lib ? clip(e).by + (clip(e).note ? ' · vidéo à adapter' : '') : e.tag) + '</div></a>';
    }
    D.exercises.forEach(function (e) { if (!e.lib) h += card(e); });
    h += '</div>';
    if (D.libraryGroups) {
      h += '<h2 style="margin-top:44px">À découvrir</h2><p class="lead">' + esc(D.libraryLead) + '</p>';
      D.libraryGroups.forEach(function (g) {
        var list = D.exercises.filter(function (e) { return e.lib === g.id; });
        if (!list.length) return;
        h += '<h3 style="margin-top:28px">' + esc(g.name) + '</h3><div class="ex-grid" style="margin-top:12px">' + list.map(card).join('') + '</div>';
      });
    }
    app.innerHTML = h;
  }

  function exerciseHtml(e) {
    var h = '<h1>' + esc(e.name) + '</h1><p class="lead">' + txt(e.why) + '</p>';
    h += '<div class="row" style="margin-top:20px"><div class="grow"><div class="vid" data-clip="' + e.id + '"></div>' +
      '<p class="small muted" style="margin-top:10px">' + credit(e) + '. La vidéo tourne en boucle, sans son.</p></div>';
    h += '<div class="grow">' + (e.setup ? '<h3 style="margin-top:0">Mise en place</h3>' + ul(e.setup) + '<h3>Mouvement</h3>' : '<h3 style="margin-top:0">Comment faire</h3>') + '<ol>' +
      e.steps.map(function (s) { return '<li>' + txt(s) + '</li>'; }).join('') + '</ol>' +
      (e.breath ? '<h3>Respiration</h3><p>' + txt(e.breath) + '</p>' : '') +
      (e.lib ? '<p class="small muted">Exercice hors programme. Consignes résumées par ce site, sans source numérotée.</p>' : '') + '</div></div>';
    h += '<h2>Les repères de posture</h2><ul class="legend">' + e.marks.map(function (m, i) { return '<li><span class="n">' + (i + 1) + '</span><span>' + txt(m) + '</span></li>'; }).join('') + '</ul>';
    h += '<h2>Erreurs fréquentes</h2><table><tr><th>Erreur</th><th>Correction</th></tr>' +
      e.mistakes.map(function (m) { return '<tr><td>' + esc(m.bad) + '</td><td>' + esc(m.fix) + refs(m.s) + '</td></tr>'; }).join('') + '</table>';
    h += '<h2>Muscles sollicités</h2><p>' + txt(e.muscles) + '</p>';
    if (e.videos && e.videos.length) {
      h += '<h2>D’autres vidéos pour aller plus loin</h2><ul class="videos">' + e.videos.map(function (v) {
        return '<li><a href="' + esc(v.url) + '" target="_blank" rel="noopener noreferrer">' + esc(v.title) + '</a> <span class="muted">· ' + esc(v.by) + '</span></li>';
      }).join('') + '</ul><p class="small muted">Ces liens ouvrent un site extérieur et demandent une connexion internet.</p>';
    }
    return h;
  }
  function viewExercise(id) {
    var e = ex(id); if (!e) return viewExercises();
    app.innerHTML = '<p class="small"><a href="#/exercices">Tous les exercices</a></p>' + exerciseHtml(e);
    mountClips(app);
  }

  function viewSafety() {
    var h = '<h1>Sécurité</h1><p class="lead">' + txt(D.safety.lead) + '</p>';
    D.safety.sections.forEach(function (s) { h += '<h2>' + esc(s.title) + '</h2>' + (s.intro ? '<p>' + txt(s.intro) + '</p>' : '') + ul(s.items); });
    app.innerHTML = h;
  }

  function viewSources() {
    var h = '<h1>Sources</h1><p class="lead">' + esc(D.sourcesLead) + '</p>';
    h += '<ol>' + D.sources.map(function (s) {
      return '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.title) + '</a><br><span class="small muted">' + esc(s.by) + (s.note ? ' · ' + esc(s.note) : '') + '</span></li>';
    }).join('') + '</ol>';
    h += '<h2>Vidéos de démonstration</h2><p>Les vidéos intégrées au site, regardées une par une avant d’être retenues.</p><ul>' + D.exercises.map(function (e) {
      var c = clip(e);
      return '<li>' + esc(e.name) + ' : <a href="https://www.youtube.com/watch?v=' + c.id + '" target="_blank" rel="noopener noreferrer">' + esc(c.title) + '</a> <span class="small muted">· ' + esc(c.by) + (c.note ? ' · ' + esc(c.note) : '') + '</span></li>';
    }).join('') + '</ul>';
    h += '<h2>Limites de cette recherche</h2>' + ul(D.limits);
    app.innerHTML = h;
  }

  /* ---------- questionnaire du jour ---------- */
  var SLEEP = [[4, 'Moins de 5 h'], [5, '5 h'], [6, '6 h'], [7, '7 h'], [8, '8 h'], [9, '9 h ou plus']];
  var SCALES = [
    { id: 'energy', q: 'Énergie', lo: 'à plat', hi: 'en pleine forme' },
    { id: 'sore', q: 'Courbatures', lo: 'aucune', hi: 'fortes' },
    { id: 'mood', q: 'Envie de s’entraîner', lo: 'aucune', hi: 'très envie' }
  ];
  var WHERE = ['Bas du dos', 'Épaule', 'Poignet ou main', 'Genou', 'Ailleurs'];
  var PAIN_RULE = 'Une douleur n’est pas une courbature. La règle du site : on arrête dès qu’une douleur apparaît. Reportez la séance ; si la douleur dure, montrez-la à un médecin ou à un kinésithérapeute.';
  function sleepText(v) { var f = SLEEP.filter(function (x) { return x[0] === v; })[0]; return f ? f[1].toLowerCase() : ''; }
  function daySummary(d) {
    var out = [];
    if (d.sleep) out.push('sommeil ' + sleepText(d.sleep));
    if (d.energy) out.push('énergie ' + d.energy + ' sur 5');
    if (d.sore) out.push('courbatures ' + d.sore + ' sur 5');
    if (d.mood) out.push('envie ' + d.mood + ' sur 5');
    if (d.pain) out.push('douleur : ' + (d.where || 'oui').toLowerCase()); else if (d.pain === false) out.push('pas de douleur');
    if (d.bw) out.push(d.bw + ' kg');
    var t = out.join(' · ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function dayCard(onTrack) {
    var d = state.days[today()];
    if (!hasData(d)) return '<div class="panel"><h3>Questionnaire du jour</h3><p class="muted">Trente secondes : sommeil, énergie, courbatures, douleur.</p>' +
      '<p style="margin:14px 0 0"><a class="btn primary" href="#/jour">Répondre</a></p></div>';
    return '<div class="panel"><h3>Aujourd’hui</h3><p>' + esc(daySummary(d)) + '</p>' + (d.pain ? '<p class="alert">' + esc(PAIN_RULE) + '</p>' : '') +
      '<p style="margin:14px 0 0;display:flex;gap:8px;flex-wrap:wrap"><a class="btn small ghost" href="#/jour">Modifier</a>' + (onTrack ? '' : '<a class="btn small ghost" href="#/suivi">Voir mon suivi</a>') + '</p></div>';
  }
  function radios(name, items, val) {
    return '<div class="choice">' + items.map(function (it) {
      return '<label><input type="radio" name="' + name + '" value="' + esc(it[0]) + '"' + (String(val) === String(it[0]) ? ' checked' : '') + '><span>' + esc(it[1]) + '</span></label>';
    }).join('') + '</div>';
  }
  function viewDay(key) {
    if (!validDay(key)) key = today();
    var d = state.days[key] || {}, isToday = key === today();
    var h = '<p class="small"><a href="#/suivi">Mon suivi</a></p><h1>' + (isToday ? 'Comment ça va aujourd’hui ?' : 'Le ' + esc(dayLabel(key))) + '</h1>' +
      '<p class="lead">' + (isToday ? 'Le ' + esc(dayLabel(key)) + '. ' : '') + 'Répondez à ce que vous voulez : rien n’est obligatoire.</p><form id="day-form" class="qform">';
    h += '<fieldset><legend>Sommeil de la nuit dernière</legend>' + radios('sleep', SLEEP, d.sleep) + '</fieldset>';
    SCALES.forEach(function (sc) {
      h += '<fieldset><legend>' + esc(sc.q) + '</legend>' + radios(sc.id, [1, 2, 3, 4, 5].map(function (n) { return [n, String(n)]; }), d[sc.id]) +
        '<div class="scale-ends"><span>1 : ' + esc(sc.lo) + '</span><span>5 : ' + esc(sc.hi) + '</span></div></fieldset>';
    });
    h += '<fieldset><legend>Une douleur quelque part ?</legend>' + radios('pain', [['0', 'Non'], ['1', 'Oui']], d.pain === undefined ? '' : (d.pain ? '1' : '0')) +
      '<div id="pain-more"' + (d.pain ? '' : ' hidden') + '><p class="small muted" style="margin:14px 0 8px">Où ?</p>' + radios('where', WHERE.map(function (w) { return [w, w]; }), d.where) +
      '<p class="alert">' + esc(PAIN_RULE) + '</p></div></fieldset>';
    h += '<fieldset><legend>Poids du corps <span class="muted">(facultatif)</span></legend><label class="field" style="margin:0"><input type="text" class="short" id="day-bw" inputmode="decimal" autocomplete="off" value="' + esc(d.bw || '') + '"> kg</label></fieldset>';
    h += '<fieldset><legend>Une note <span class="muted">(facultatif)</span></legend><textarea id="day-note" maxlength="300" rows="3" placeholder="Ce qui a compté aujourd’hui">' + esc(d.note || '') + '</textarea></fieldset>';
    h += '<p style="display:flex;gap:10px;flex-wrap:wrap;margin-top:26px"><button class="btn primary" type="submit">Enregistrer</button>' +
      (hasData(state.days[key]) ? '<button class="btn ghost" type="button" id="day-del">Effacer ce jour</button>' : '') + '</p></form>';
    app.innerHTML = h;
    var form = document.getElementById('day-form');
    function val(name) { var el = form.querySelector('input[name=' + name + ']:checked'); return el ? el.value : ''; }
    form.addEventListener('change', function () { document.getElementById('pain-more').hidden = val('pain') !== '1'; });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var o = { at: Date.now() }, n;
      if ((n = +val('sleep'))) o.sleep = n;
      SCALES.forEach(function (sc) { if ((n = +val(sc.id))) o[sc.id] = n; });
      if (val('pain')) { o.pain = val('pain') === '1'; if (o.pain && val('where')) o.where = val('where'); }
      n = parseFloat(String(document.getElementById('day-bw').value).replace(',', '.'));
      if (n >= 30 && n <= 250) o.bw = Math.round(n * 10) / 10;
      var note = document.getElementById('day-note').value.trim().slice(0, 300); if (note) o.note = note;
      state.days[key] = o; save(state).then(function (ok) { if (ok) go('#/suivi'); });
    });
    var del = document.getElementById('day-del');
    if (del) del.addEventListener('click', function () {
      confirmClick(del, 'Cliquer encore pour effacer', function () { state.days[key] = { at: Date.now() }; save(state).then(function (ok) { if (ok) go('#/suivi'); }); });
    });
  }
  function hasData(d) { return !!(d && (d.sleep || d.energy || d.sore || d.mood || d.pain !== undefined || d.bw || d.note)); }

  /* ---------- suivi ---------- */
  function streak() {
    var n = 0, d = new Date(); d.setHours(12, 0, 0, 0);
    if (!hasData(state.days[ymd(d)])) d.setDate(d.getDate() - 1);
    while (hasData(state.days[ymd(d)])) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function weekSessions() {
    var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    var from = ymd(d);
    return Object.keys(state.done).filter(function (k) { return doneDay(state.done[k]) >= from; }).length;
  }
  function weightChart(days) {
    var pts = days.filter(function (k) { return state.days[k] && state.days[k].bw; }).map(function (k) { return { k: k, v: state.days[k].bw }; });
    if (pts.length < 2) return '';
    var min = Math.min.apply(null, pts.map(function (p) { return p.v; })), max = Math.max.apply(null, pts.map(function (p) { return p.v; }));
    var span = Math.max(1, max - min), W = 600, H = 150, L = 8, R = 70, T = 16, B = 26;
    var t0 = asDate(pts[0].k).getTime(), t1 = asDate(pts[pts.length - 1].k).getTime(), dt = Math.max(1, t1 - t0);
    function x(p) { return L + (W - L - R) * (asDate(p.k).getTime() - t0) / dt; }
    function y(p) { return T + (H - T - B) * (1 - (p.v - min) / span); }
    var last = pts[pts.length - 1];
    return '<h2>Poids du corps</h2><div class="panel"><svg class="wchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Poids du corps, de ' + pts[0].v + ' à ' + last.v + ' kg">' +
      '<line class="axis" x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '"/>' +
      '<polyline class="line" points="' + pts.map(function (p) { return x(p).toFixed(1) + ',' + y(p).toFixed(1); }).join(' ') + '"/>' +
      pts.map(function (p) { return '<circle class="pt" cx="' + x(p).toFixed(1) + '" cy="' + y(p).toFixed(1) + '" r="4.5"><title>' + esc(dayLabel(p.k)) + ' : ' + p.v + ' kg</title></circle>'; }).join('') +
      '<text class="lab" x="' + (x(last) + 10).toFixed(1) + '" y="' + (y(last) + 5).toFixed(1) + '">' + last.v + ' kg</text>' +
      '<text class="tick" x="' + L + '" y="' + (H - 6) + '">' + esc(asDate(pts[0].k).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + '</text>' +
      '<text class="tick" x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">' + esc(asDate(last.k).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + '</text>' +
      '</svg><p class="small muted" style="margin:8px 0 0">Du plus léger au plus lourd sur la période : ' + min + ' à ' + max + ' kg.</p></div>';
  }
  function viewTrack() {
    var all = allSessions(), nb = Object.keys(state.done).length, days = lastDays(14), st = streak(), wk = weekSessions();
    var sessDays = {}; Object.keys(state.done).forEach(function (k) { sessDays[doneDay(state.done[k])] = true; });
    var h = '<h1>Mon suivi</h1><div class="grid2" style="margin-top:22px">' + dayCard(true) +
      '<div class="panel"><h3>En bref</h3><ul class="facts">' +
      '<li><b class="num">' + nb + ' sur ' + all.length + '</b><span>séances faites</span></li>' +
      '<li><b class="num">' + wk + ' sur 3</b><span>séances cette semaine</span></li>' +
      '<li><b class="num">' + st + '</b><span>jour' + (st > 1 ? 's' : '') + ' d’affilée avec le questionnaire</span></li></ul></div></div>';
    h += '<h2>Les 14 derniers jours</h2><div class="track-wrap" id="track-wrap"><table class="track"><thead><tr><th scope="col"></th>' + days.map(function (k) {
      var d = asDate(k);
      return '<th scope="col"' + (k === today() ? ' class="now"' : '') + '><a href="#/jour/' + k + '" title="' + esc(dayLabel(k)) + '">' + d.toLocaleDateString('fr-FR', { weekday: 'narrow' }).toUpperCase() + '<br>' + d.getDate() + '</a></th>';
    }).join('') + '</tr></thead><tbody>';
    function row(label, fn) { h += '<tr><th scope="row">' + label + '</th>' + days.map(function (k) { return fn(state.days[k] || {}, k); }).join('') + '</tr>'; }
    function cell(v, level, txt) { return v ? '<td class="l' + level + '">' + txt + '</td>' : '<td class="none">·</td>'; }
    row('Sommeil', function (d) { return cell(d.sleep, Math.max(1, Math.min(5, d.sleep - 4)), d.sleep === 4 ? '&lt;5' : d.sleep === 9 ? '9+' : d.sleep); });
    SCALES.forEach(function (sc) { row(sc.id === 'mood' ? 'Envie' : sc.q, function (d) { return cell(d[sc.id], d[sc.id], d[sc.id]); }); });
    row('Douleur', function (d) { return d.pain ? '<td class="pain" title="' + esc(d.where || 'Douleur') + '">oui</td>' : d.pain === false ? '<td class="none">non</td>' : '<td class="none">·</td>'; });
    row('Séance', function (d, k) { return sessDays[k] ? '<td class="sess">faite</td>' : '<td class="none">·</td>'; });
    h += '</tbody></table></div><p class="small muted">Plus la case est claire, plus la valeur est haute. Touchez un jour pour le remplir ou le corriger.</p>';
    h += weightChart(lastDays(90));
    var hist = Object.keys(state.done).map(function (k) { var a = all.filter(function (x) { return x.key === k; })[0]; return { x: state.done[k], a: a }; })
      .filter(function (r) { return r.a; }).sort(function (p, q) { return (q.x.at || 0) - (p.x.at || 0) || (doneDay(q.x) > doneDay(p.x) ? 1 : -1); });
    h += '<h2>Mes séances</h2>';
    if (!hist.length) h += '<p class="muted">Aucune séance enregistrée pour l’instant.</p>';
    else h += '<table><tr><th>Date</th><th>Séance</th><th>Durée</th><th>Poids</th><th>Ressenti</th></tr>' + hist.map(function (r) {
      return '<tr><td class="num">' + esc(r.x.date || '') + '</td><td>Semaine ' + r.a.week.n + ', séance ' + r.a.index + ' · ' + esc(r.a.def.name) + '</td><td class="num">' + (r.x.min ? esc(r.x.min) + ' min' : '') +
        '</td><td class="num">' + (r.x.weight ? esc(r.x.weight) + ' kg' : '') + '</td><td>' + esc(r.x.feel || '') + '</td></tr>';
    }).join('') + '</table>';
    var notes = lastDays(30).reverse().filter(function (k) { return state.days[k] && state.days[k].note; });
    if (notes.length) h += '<h2>Mes notes</h2><ul class="notes">' + notes.map(function (k) { return '<li><span class="muted">' + esc(dayLabel(k)) + '</span><br>' + esc(state.days[k].note) + '</li>'; }).join('') + '</ul>';
    app.innerHTML = h;
    var wrap = document.getElementById('track-wrap'); wrap.scrollLeft = wrap.scrollWidth;
  }

  /* ---------- plus : réglages, synchronisation, confidentialité ---------- */
  function viewMore() {
    app.innerHTML = '<h1>Plus</h1><ul class="menu">' +
      '<li><a href="#/reglages"><b>Réglages et synchronisation</b><span>Poids, voix, bips, mes autres appareils, sauvegarde</span></a></li>' +
      '<li><a href="#/confidentialite"><b>Confidentialité</b><span>Où sont mes données et qui peut les lire</span></a></li>' +
      '<li><a href="#/securite"><b>Sécurité à l’entraînement</b><span>Quand s’arrêter, quoi vérifier avant de commencer</span></a></li>' +
      '<li><a href="#/sources"><b>Sources</b><span>D’où viennent le programme et les vidéos</span></a></li></ul>';
  }
  function ago(ts) {
    if (!ts) return 'jamais';
    var m = Math.round((Date.now() - ts) / 60000);
    return m < 1 ? 'à l’instant' : m < 60 ? 'il y a ' + m + ' min' : m < 1440 ? 'il y a ' + Math.round(m / 60) + ' h' : 'le ' + new Date(ts).toLocaleDateString('fr-FR');
  }
  function defaultRepo() { var m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname); return m ? m[1] + '/kb-data' : ''; }
  function renderSync(msg) {
    var box = document.getElementById('sync-box'); if (!box) return;
    var st = V.sync.status(), h = '';
    if (!st.on) {
      h = '<p>Sans synchronisation, chaque appareil garde son propre suivi. Pour retrouver les mêmes séances et les mêmes réponses sur le téléphone, l’iPad et le PC, le site range une copie <strong>chiffrée</strong> dans un dépôt GitHub privé qui vous appartient.</p>' +
        '<ol><li>Sur GitHub, créez un jeton : <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Settings, Developer settings, Fine-grained tokens</a>.</li>' +
        '<li>Dans « Repository access », choisissez « Only select repositories » et cochez seulement le dépôt de données.</li>' +
        '<li>Dans « Permissions », « Repository permissions », mettez « Contents » sur « Read and write ». Rien d’autre.</li>' +
        '<li>Choisissez une date d’expiration. Quand le jeton expire, il suffit d’en coller un nouveau ici.</li>' +
        '<li>Copiez le jeton et collez-le ci-dessous. Le site le garde chiffré sur cet appareil et ne l’envoie qu’à GitHub.</li></ol>' +
        '<label class="field">Dépôt privé <input type="text" id="sy-repo" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="compte/kb-data" value="' + esc(defaultRepo()) + '"></label>' +
        '<label class="field">Jeton <input type="password" id="sy-token" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…"></label>' +
        '<p><button class="btn primary" id="sy-on">Activer la synchronisation</button></p>';
    } else {
      h = '<p>Synchronisation active avec le dépôt privé <strong>' + esc(st.repo) + '</strong>.<br><span class="muted">' +
        (st.busy ? 'Synchronisation en cours…' : 'Dernière synchronisation : ' + esc(ago(st.at)) + '.') + '</span></p>' +
        (st.error ? '<p class="alert">' + esc(st.error) + '</p>' : '') +
        '<p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="sy-now">Synchroniser maintenant</button><button class="btn ghost" id="sy-off">Arrêter sur cet appareil</button></p>';
    }
    h += '<p class="alert" id="sy-msg"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</p>';
    box.innerHTML = h;
    var on = document.getElementById('sy-on'), now = document.getElementById('sy-now'), off = document.getElementById('sy-off');
    if (on) on.addEventListener('click', function () {
      on.disabled = true; on.textContent = 'Vérification…';
      V.sync.set(document.getElementById('sy-repo').value, document.getElementById('sy-token').value).then(function () { renderSync(); }, function (e) { renderSync(e.message); });
    });
    if (now) now.addEventListener('click', function () { V.sync.now(); });
    if (off) off.addEventListener('click', function () { confirmClick(off, 'Cliquer encore pour arrêter', function () { V.sync.stop().then(function () { renderSync(); }); }); });
  }
  function viewSettings() {
    var h = '<p class="small"><a href="#/plus">Plus</a></p><h1>Réglages</h1>';
    h += '<h2>Séance</h2><div class="panel"><label class="field">Poids de mon kettlebell <input type="number" id="set-weight" min="2" max="60" step="1" value="' + esc(state.weight || '') + '"> kg</label>' +
      '<label class="field"><input type="checkbox" id="set-voice"' + (state.voice ? ' checked' : '') + '> Annonces à voix haute</label>' +
      '<label class="field"><input type="checkbox" id="set-sound"' + (state.sound ? ' checked' : '') + '> Bips de décompte</label></div>';
    h += '<h2>Synchronisation entre mes appareils</h2><div class="panel" id="sync-box"></div>';
    h += '<h2>Ajouter un appareil</h2><div class="panel"><p>Un nouvel appareil n’ouvre le site qu’avec votre lien personnel. Le site fabrique ici un lien complet, qui règle aussi la synchronisation si elle est active.</p>' +
      (V.hasLink() ? '<input type="hidden" id="dv-in" value="">' : '<label class="field">Mon lien personnel <input type="password" id="dv-in" autocomplete="off" autocapitalize="off" spellcheck="false"></label>') +
      '<p><button class="btn" id="dv-go">Afficher le lien et son code QR</button></p><div id="dv-out" hidden><p class="small muted" style="margin:0">Avec l’appareil photo du téléphone ou de l’iPad, visez ce code :</p><div class="qr" id="dv-qr"></div><textarea id="dv-link" rows="4" readonly></textarea>' +
      '<p style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px"><button class="btn primary" id="dv-copy">Copier</button></p>' +
      '<p class="alert">Ce lien ouvre tout : traitez-le comme un mot de passe. Le code QR le fait passer d’un écran à l’autre sans l’envoyer nulle part. Sinon, gardez-le dans un gestionnaire de mots de passe.</p></div>' +
      '<p class="alert" id="dv-msg" hidden></p></div>';
    h += '<h2>Sauvegarde</h2><div class="panel"><p>Le fichier de sauvegarde est chiffré. Il ne se relit qu’avec votre lien personnel.</p>' +
      '<p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="bk-out">Télécharger une sauvegarde</button><label class="btn ghost" for="bk-in">Restaurer une sauvegarde</label><input type="file" id="bk-in" hidden></p><p class="alert" id="bk-msg" hidden></p></div>';
    h += '<h2>Cet appareil</h2><div class="panel"><p><strong>Verrouiller</strong> retire la clé de cet appareil : le suivi reste là, illisible, jusqu’à ce que vous rouvriez votre lien personnel. <strong>Tout effacer</strong> supprime aussi le suivi de cet appareil.</p>' +
      '<p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="dv-lock">Verrouiller cet appareil</button><button class="btn ghost" id="dv-wipe">Tout effacer sur cet appareil</button></p></div>';
    app.innerHTML = h;
    function pref(id, key, prop) { document.getElementById(id).addEventListener('change', function (e) { state[key] = e.target[prop]; state.prefsAt = Date.now(); save(state); }); }
    pref('set-weight', 'weight', 'value'); pref('set-sound', 'sound', 'checked'); pref('set-voice', 'voice', 'checked');
    renderSync();
    function say(id, t) { var el = document.getElementById(id); el.textContent = t; el.hidden = !t; }
    document.getElementById('dv-go').addEventListener('click', function () {
      say('dv-msg', '');
      V.deviceLink(document.getElementById('dv-in').value).then(function (url) {
        document.getElementById('dv-in').value = ''; document.getElementById('dv-link').value = url;
        try { document.getElementById('dv-qr').innerHTML = window.KBQR.svg(url); } catch (e) { document.getElementById('dv-qr').hidden = true; }
        document.getElementById('dv-out').hidden = false;
      }, function (e) { document.getElementById('dv-out').hidden = true; say('dv-msg', e.message); });
    });
    document.getElementById('dv-copy').addEventListener('click', function (ev) {
      var ta = document.getElementById('dv-link'), b = ev.currentTarget;
      function ok() { b.textContent = 'Copié'; setTimeout(function () { if (b.isConnected) b.textContent = 'Copier'; }, 2500); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(ok, function () { ta.select(); });
      else { ta.select(); try { document.execCommand('copy'); ok(); } catch (e) {} }
    });
    document.getElementById('bk-out').addEventListener('click', function () {
      V.exportBlob().then(function (blob) {
        var a = document.createElement('a'), url = URL.createObjectURL(blob);
        a.href = url; a.download = 'kettlebell-sauvegarde-' + today() + '.kbs'; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      });
    });
    document.getElementById('bk-in').addEventListener('change', function (ev) {
      var f = ev.target.files[0]; if (!f) return;
      V.importFile(f).then(function (s) { state = s; say('bk-msg', 'Sauvegarde restaurée et fusionnée avec le suivi de cet appareil.'); }, function (e) { say('bk-msg', e.message); });
      ev.target.value = '';
    });
    document.getElementById('dv-lock').addEventListener('click', function (ev) {
      confirmClick(ev.currentTarget, 'Cliquer encore pour verrouiller', function () { V.lock().then(function () { location.reload(); }); });
    });
    document.getElementById('dv-wipe').addEventListener('click', function (ev) {
      confirmClick(ev.currentTarget, 'Cliquer encore pour tout effacer', function () { V.wipe().then(function () { location.reload(); }); });
    });
  }
  function viewPrivacy() {
    app.innerHTML = '<p class="small"><a href="#/plus">Plus</a></p><h1>Confidentialité</h1>' +
      '<p class="lead">Ce site est fait pour une seule personne. Voici ce qui est protégé, comment, et ce qui ne l’est pas.</p>' +
      '<h2>Ce qui est protégé</h2><ul>' +
      '<li><strong>Le contenu du site</strong> (programme, fiches, sources) est publié chiffré. Sans votre lien personnel, l’adresse du site n’affiche qu’un écran « Espace privé ».</li>' +
      '<li><strong>Votre suivi</strong> (séances, réponses du questionnaire, poids, notes) est chiffré sur chaque appareil, avant d’être écrit.</li>' +
      '<li><strong>La copie de synchronisation</strong> est chiffrée sur votre appareil avant de partir. GitHub ne reçoit qu’un fichier illisible, rangé dans un dépôt privé.</li>' +
      '<li><strong>Le jeton GitHub</strong> est gardé chiffré sur l’appareil et n’est envoyé qu’à GitHub.</li></ul>' +
      '<h2>Comment</h2><ul>' +
      '<li>Votre lien personnel contient une clé de 256 bits tirée au hasard. Elle est après le signe # de l’adresse : un navigateur n’envoie jamais cette partie au serveur. Le site la retire de la barre d’adresse dès l’ouverture.</li>' +
      '<li>Le chiffrement est AES-256-GCM, avec des clés dérivées par HKDF-SHA-256. C’est le navigateur qui chiffre, avec ses fonctions intégrées.</li>' +
      '<li>Le navigateur garde les clés sous une forme qui ne peut pas être exportée : le site peut s’en servir, pas les relire.</li>' +
      '<li>Le site ne charge aucun script extérieur, aucune publicité, aucun outil de mesure d’audience. Une règle du navigateur (Content-Security-Policy) interdit tout script qui ne vient pas du site.</li></ul>' +
      '<h2>Ce qui n’est pas protégé</h2><ul>' +
      '<li><strong>Le lien personnel est la seule clé.</strong> Quiconque l’obtient ouvre le site, et lit votre suivi s’il a aussi le jeton ou l’appareil. Gardez-le dans un gestionnaire de mots de passe. Si vous le perdez sur tous vos appareils, il reste dans le dossier du site sur le PC.</li>' +
      '<li><strong>Un appareil déverrouillé ouvre le site.</strong> La protection, c’est le code ou Face ID de l’appareil. « Verrouiller cet appareil », dans les réglages, retire la clé.</li>' +
      '<li><strong>Le code du site est public</strong> sur GitHub : on peut y lire comment il fonctionne, pas ce qu’il contient.</li>' +
      '<li><strong>Les vidéos viennent de YouTube</strong> (adresse « sans cookie »). YouTube voit qu’un appareil à votre adresse internet regarde ces vidéos de démonstration.</li>' +
      '<li><strong>GitHub voit</strong> votre adresse internet, les heures de synchronisation et la taille du fichier chiffré.</li>' +
      '<li><strong>Un jeton volé</strong> permet de modifier ou de supprimer le fichier de synchronisation, pas de le lire. Les appareils gardent leur copie. Si le jeton a fuité, supprimez-le sur GitHub et créez-en un autre.</li>' +
      '<li><strong>Le lien copié reste dans le presse-papiers</strong> de l’appareil jusqu’à la copie suivante.</li></ul>' +
      '<h2>Changer de clé</h2><p>Si le lien a fuité : sur le PC, supprimez le fichier de clé du dossier, reconstruisez et republiez le site. L’ancien lien n’ouvre plus rien. Le suivi déjà enregistré doit alors être exporté avant, puis saisi à nouveau : une sauvegarde faite avec l’ancienne clé ne se relit pas avec la nouvelle.</p>';
  }
  function viewGate(r) {
    document.body.classList.add('locked');
    var why = r.status === 'insecure' ? 'Ce navigateur ne peut pas ouvrir le site ici. Sur le PC, lancez-le avec le fichier Lancer.cmd ; ailleurs, utilisez l’adresse en https.' :
      r.status === 'offline' ? 'Le site n’a pas pu se charger. Vérifiez la connexion, puis rechargez la page.' :
      r.status === 'error' ? 'Le site n’a pas pu démarrer dans ce navigateur.' :
      r.error === 'lien' ? 'Ce lien n’ouvre pas ce site. Vérifiez qu’il est complet.' :
      r.error === 'cle' ? 'La clé de cet appareil n’est plus la bonne. Rouvrez votre lien personnel.' : '';
    var form = r.status === 'insecure' || r.status === 'offline' || r.status === 'error' ? '' :
      '<form id="gate-form"><input type="password" id="gate-in" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Votre lien personnel" aria-label="Votre lien personnel"><button class="btn primary" type="submit">Ouvrir</button></form>';
    app.innerHTML = '<div class="gate"><div class="gate-mark"></div><h1>Espace privé</h1>' +
      (form ? '<p class="lead">Ouvrez ce site avec votre lien personnel. Vous pouvez aussi le coller ici.</p>' : '') + form +
      '<p class="alert" id="gate-msg"' + (why ? '' : ' hidden') + '>' + esc(why) + '</p></div>';
    var f = document.getElementById('gate-form');
    if (f) f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var inp = document.getElementById('gate-in'), v = inp.value; inp.value = '';
      V.unlock(v).then(start, function () { viewGate({ status: 'error' }); });
    });
  }

  /* ---------- mode séance : un coach qui enchaîne tout seul ---------- */
  var audio = null;
  function beep(freq, ms) {
    if (!state.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.22, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + ms / 1000);
      o.start(); o.stop(audio.currentTime + ms / 1000);
    } catch (e) {}
    try { if (navigator.vibrate) navigator.vibrate(ms > 300 ? [200, 80, 200] : 40); } catch (e) {}
  }
  function hush() { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {} }
  function speak(t) {
    if (!state.voice) return;
    try {
      var sy = window.speechSynthesis; if (!sy) return;
      sy.cancel();
      var u = new SpeechSynthesisUtterance(t); u.lang = 'fr-FR'; u.rate = 1.04;
      var v = sy.getVoices().filter(function (x) { return /^fr/i.test(x.lang); })[0]; if (v) u.voice = v;
      sy.speak(u);
    } catch (e) {}
  }
  var wake = null;
  function keepAwake() {
    try { if ('wakeLock' in navigator) navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {}); } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () { if (session && document.visibilityState === 'visible') keepAwake(); });

  function startSession(key) {
    var item = allSessions().filter(function (s) { return s.key === key; })[0];
    if (!item) { go('#/'); return; }
    session = { item: item, steps: buildSteps(item.def), i: 0, override: null, elapsed: 0, last: Date.now(), timer: null, paused: false, count: 0, left: 0, total: 0, live: null, rep: 0, pace: 4000 };
    app.innerHTML = '';
    document.body.classList.add('in-session');
    keepAwake();
    session.timer = setInterval(tick, 100);
    showStep();
  }
  function leaveSession() {
    if (session && session.timer) clearInterval(session.timer);
    stopLive(); hush(); session = null;
    document.body.classList.remove('in-session');
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
  }
  function current() { return session.override || session.steps[session.i]; }
  function setLabel(w) { return (w.b.sets > 1 ? 'Série ' + w.set + ' sur ' + w.b.sets : 'Une seule série') + (w.side ? ' · ' + w.side : ''); }
  function secText(ms) { var n = Math.max(0, Math.ceil(ms / 1000)); return n >= 60 ? mmss(n) : String(n); }
  function segs() {
    var S = session, cur = current(), w = cur ? (cur.next || cur) : null, blocks = S.item.def.blocks, tot = [], done = [];
    blocks.forEach(function () { tot.push(0); done.push(0); });
    S.steps.forEach(function (s, k) { if (s.kind === 'reps' || s.kind === 'time') { tot[s.bi]++; if (k < S.i && !(S.override && s === w)) done[s.bi]++; } });
    return blocks.map(function (b, bi) { return '<i style="--f:' + (tot[bi] ? done[bi] / tot[bi] : 0) + '"></i>'; }).join('');
  }
  function showStep() {
    var S = session, s = current();
    if (!s) return showDone();
    var w = s.next || s, e = ex(w.b.ex), g = goal(w);
    var kind = s.kind === 'rest' ? 'rest' : s.kind === 'prep' ? 'prep' : 'work';
    S.paused = false; S.busy = false; S.count = 0; S.rep = 0; S.pace = pace(w.b); S.lastBeep = null; S.cueI = 0; S.cueAt = 0;
    S.total = s.kind === 'reps' ? 0 : (s.kind === 'time' ? w.b.sec : s.sec) * 1000; S.left = S.total; S.goal = g; S.exo = e;
    var phase = kind === 'rest' ? 'Repos' : kind === 'prep' ? 'Préparez-vous' : (s.kind === 'time' ? 'Tenez la position' : 'À vous : faites comme sur la vidéo');
    var of = s.kind === 'reps' ? 'sur ' + g.n + ' ' + esc(g.unit) : kind === 'work' ? 'secondes' : kind === 'rest' ? 'de repos' : 'avant le départ';
    var target = kind === 'work' ? '' : ' · ' + esc(g.text) + (w.b.perSide && s.kind !== 'reps' && w.kind === 'reps' ? '' : '');
    var pl = app.querySelector('.player');
    if (!pl) {
      app.innerHTML = '<div class="player">' +
        '<div class="p-top"><button class="btn small ghost" data-act="quit">Quitter</button><div class="p-segs" id="p-segs"></div><span class="p-clock num" id="p-clock"></span></div>' +
        '<div class="p-stage"><div class="stage p-figwrap"><div class="vid" id="p-fig"></div><div class="vid-credit" id="p-credit"></div></div><div class="p-info" id="p-info"></div></div>' +
        '<div class="p-ctrl"><button class="btn" data-act="back">Précédent</button><button class="btn primary main" data-act="pause" id="p-pause">Pause</button>' +
        '<button class="btn" data-act="next" id="p-next"></button><button class="btn" data-act="sheet">Fiche</button></div></div>';
      pl = app.querySelector('.player');
    }
    pl.className = 'player is-' + kind;
    document.getElementById('p-segs').innerHTML = segs();
    document.getElementById('p-pause').textContent = 'Pause';
    document.getElementById('p-next').textContent = kind === 'work' ? 'J’ai fini' : 'Passer';
    var info = document.getElementById('p-info');
    info.innerHTML = '<div class="p-phase" id="p-phase">' + phase + '</div>' +
      (kind === 'rest' ? '<div class="p-pre">Ensuite</div>' : '') +
      '<h2 class="p-name">' + esc(e.name) + '</h2>' +
      '<div class="p-set">' + esc(setLabel(w)) + target + '</div>' +
      '<div class="p-dialrow"><div class="p-dial"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="prog" id="p-prog" cx="50" cy="50" r="44" pathLength="100"/></svg>' +
      '<div class="p-big"><span class="p-count" id="p-count">' + (s.kind === 'reps' ? '0' : secText(S.left)) + '</span><span class="p-of">' + of + '</span></div></div>' +
      '<div><div class="p-cue" id="p-cue"></div>' + (w.b.note ? '<div class="p-note">' + esc(w.b.note) + '</div>' : '') + '</div></div>';
    info.classList.remove('in'); void info.offsetWidth; info.classList.add('in');
    /* La vidéo reste en place tant que l'exercice ne change pas : pas de rechargement entre repos, préparation et travail. */
    var figEl = document.getElementById('p-fig');
    if (figEl.getAttribute('data-vid') !== e.id) {
      if (S.live) { S.live.stop(); lives = lives.filter(function (l) { return l !== S.live; }); }
      S.live = mountVid(figEl, e); lives.push(S.live);
      document.getElementById('p-credit').innerHTML = credit(e);
    } else if (S.live) S.live.pause(false);
    showCue(); tickClock();
    if (kind === 'prep') speak(e.name + '. ' + (w.b.sets > 1 ? 'Série ' + w.set + ' sur ' + w.b.sets + '. ' : '') + (w.side ? w.side + '. ' : '') + g.text + '.');
    else if (kind === 'rest') speak('Repos. Ensuite : ' + e.name + (w.side ? ', ' + w.side : '') + '.');
    else if (e.cues && e.cues[0]) speak(e.cues[0]);
  }
  function showCue() {
    var S = session, c = document.getElementById('p-cue'), cues = (S.exo && S.exo.cues) || [];
    if (!c || !cues.length) return;
    c.innerHTML = '<span>' + esc(cues[S.cueI % cues.length]) + '</span>'; S.cueI++; S.cueAt = S.elapsed;
  }
  function tickClock() {
    var c = document.getElementById('p-clock');
    if (c && session) c.textContent = mmss(session.elapsed / 1000);
  }
  function ring(frac) {
    var p = document.getElementById('p-prog');
    if (p) p.style.strokeDashoffset = String(100 - 100 * Math.max(0, Math.min(1, frac)));
  }
  function tick() {
    var S = session; if (!S) return;
    var now = Date.now(), dt = Math.min(1000, now - S.last); S.last = now;
    if (S.paused || S.ended) return;
    S.elapsed += dt; tickClock();
    var s = current(); if (!s || S.busy) return;
    if (S.elapsed - S.cueAt > 4500) showCue();
    if (s.kind === 'reps') { S.rep += dt; if (S.rep >= S.pace) { S.rep -= S.pace; onRep(S.count + 1); } return; }
    S.left -= dt;
    var whole = Math.max(0, Math.ceil(S.left / 1000)), c = document.getElementById('p-count');
    if (c) c.textContent = secText(S.left);
    ring(1 - S.left / S.total);
    if (whole <= 3 && whole >= 1 && S.lastBeep !== whole) { S.lastBeep = whole; beep(620, 110); }
    if (S.left <= 0) { beep(s.kind === 'time' ? 880 : 990, 420); advance(); }
  }
  function onRep(n) {
    var S = session; if (!S || S.paused || S.busy) return;
    var s = current(); if (!s || s.kind !== 'reps') return;
    S.count = n;
    var c = document.getElementById('p-count');
    if (c) { c.textContent = String(n); c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
    ring(n / S.goal.n);
    if (n >= S.goal.n) { S.busy = true; beep(880, 420); setTimeout(function () { if (session === S) advance(); }, 550); return; }
    beep(500, 70);
    if (S.goal.half && n === S.goal.half) speak('Changez de sens.');
  }
  function advance() {
    var S = session;
    if (S.override) S.override = null; else S.i++;
    showStep();
  }
  function goBack() {
    var S = session, s = current(), steps = S.steps;
    var cur = s.next ? steps.indexOf(s.next) : S.i, target = cur;
    var started = !s.next && (S.count > 0 || (S.total && S.total - S.left > 3000));
    if (!started) { for (var k = cur - 1; k >= 0; k--) if (steps[k].kind === 'reps' || steps[k].kind === 'time') { target = k; break; } }
    S.i = target; S.override = { kind: 'prep', sec: 5, next: steps[target] };
    showStep();
  }
  function setPaused(p) {
    var S = session; if (!S || S.ended) return;
    S.paused = p; if (S.live) S.live.pause(p);
    if (p) hush();
    var pl = app.querySelector('.player'), b = document.getElementById('p-pause'), ph = document.getElementById('p-phase');
    if (pl) pl.classList.toggle('paused', p);
    if (b) b.textContent = p ? 'Reprendre' : 'Pause';
    if (ph) { if (p) { ph.setAttribute('data-was', ph.textContent); ph.textContent = 'En pause'; } else if (ph.getAttribute('data-was')) ph.textContent = ph.getAttribute('data-was'); }
  }
  function showDone() {
    var S = session; S.ended = true;
    stopLive(); S.live = null;
    var min = Math.max(1, Math.round(S.elapsed / 60000));
    beep(990, 600); speak('Séance terminée. Bravo.');
    app.innerHTML = '<div class="finish"><div class="finish-check"><svg width="44" height="44" viewBox="0 0 44 44"><path d="M10 23 L19 32 L35 13"/></svg></div>' +
      '<h1>Séance faite</h1><p class="lead">' + esc(S.item.def.name) + ' · ' + min + ' minute' + (min > 1 ? 's' : '') + ' · ' + S.item.def.blocks.length + ' exercices</p>' +
      '<h3 style="margin-top:30px">Comment c’était ?</h3><div class="choice">' + ['Facile', 'Juste bien', 'Dur'].map(function (f, i) {
        return '<label><input type="radio" name="feel" value="' + f + '"' + (i === 1 ? ' checked' : '') + '><span>' + f + '</span></label>';
      }).join('') + '</div><p class="small muted" style="margin-top:12px">' + esc(D.program.feelHint) + '</p>' +
      '<h3>Poids utilisé</h3><label class="field"><input type="number" id="d-weight" min="2" max="60" step="1" value="' + esc(state.weight || '') + '"> kg</label>' +
      '<p style="margin-top:28px;display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" data-act="save">Enregistrer la séance</button><button class="btn ghost" data-act="discard">Ne pas la compter</button></p></div>';
  }
  function openSheet() {
    var S = session, s = current(), w = s.next || s, e = ex(w.b.ex);
    setPaused(true);
    var d = document.createElement('div');
    d.className = 'sheet';
    d.innerHTML = '<div class="sheet-in"><button class="btn primary sheet-close" data-act="close-sheet">Revenir à la séance</button>' + exerciseHtml(e) + '</div>';
    document.body.appendChild(d);
    var own = []; mountClips(d, own);
    d.addEventListener('click', function (ev) {
      if (ev.target.getAttribute('data-act') === 'close-sheet') { own.forEach(function (l) { l.stop(); }); d.remove(); }
    });
  }
  app.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act]'); if (!t || !session) return;
    var act = t.getAttribute('data-act'), S = session;
    if (act === 'quit') { confirmClick(t, 'Appuyer encore pour quitter', function () { leaveSession(); go('#/'); }); }
    else if (act === 'next') { hush(); advance(); }
    else if (act === 'back') { hush(); goBack(); }
    else if (act === 'pause') { setPaused(!S.paused); }
    else if (act === 'sheet') { openSheet(); }
    else if (act === 'save') {
      var w = document.getElementById('d-weight').value, feel = (document.querySelector('input[name=feel]:checked') || {}).value;
      state.done[S.item.key] = { date: new Date().toLocaleDateString('fr-FR'), day: today(), weight: w, feel: feel, min: Math.round(S.elapsed / 60000), at: Date.now() };
      if (w) { state.weight = w; state.prefsAt = Date.now(); }
      save(state).then(function (ok) { if (ok) { leaveSession(); go('#/'); } });
    }
    else if (act === 'discard') { leaveSession(); go('#/'); }
  });
  document.addEventListener('keydown', function (ev) {
    if (!session || session.ended || document.querySelector('.sheet')) return;
    if (ev.target && /INPUT/.test(ev.target.tagName)) return;
    if (ev.code === 'Space') { ev.preventDefault(); setPaused(!session.paused); }
    else if (ev.code === 'ArrowRight') { hush(); advance(); }
    else if (ev.code === 'ArrowLeft') { hush(); goBack(); }
  });

  /* ---------- routes ---------- */
  var MORE = { plus: 1, reglages: 1, confidentialite: 1, securite: 1, sources: 1 };
  function route() {
    if (!D) return;
    var h = cur.replace(/^#\/?/, ''), parts = h.split('/');
    if (session && parts[0] !== 'seance') leaveSession();
    stopLive();
    var sheet = document.querySelector('.sheet'); if (sheet) sheet.remove();
    Array.prototype.forEach.call(document.querySelectorAll('.nav a'), function (a) {
      var k = a.getAttribute('href').replace(/^#\/?/, '');
      a.classList.toggle('on', k === parts[0] || (k === 'exercices' && parts[0] === 'exercice') || (k === 'suivi' && parts[0] === 'jour') || (k === 'plus' && MORE[parts[0]] === 1));
    });
    if (parts[0] === 'seance') { if (!session || session.item.key !== parts[1]) startSession(parts[1]); return; }
    window.scrollTo(0, 0);
    if (parts[0] === 'programme') viewProgram();
    else if (parts[0] === 'exercices') viewExercises();
    else if (parts[0] === 'exercice') viewExercise(parts[1]);
    else if (parts[0] === 'securite') viewSafety();
    else if (parts[0] === 'sources') viewSources();
    else if (parts[0] === 'suivi') viewTrack();
    else if (parts[0] === 'jour') viewDay(parts[1]);
    else if (parts[0] === 'plus') viewMore();
    else if (parts[0] === 'reglages') viewSettings();
    else if (parts[0] === 'confidentialite') viewPrivacy();
    else viewHome();
  }
  window.addEventListener('hashchange', function () {
    var h = '#/'; try { h = location.hash || '#/'; } catch (e) {}
    /* Le lien personnel ouvert dans une page déjà chargée : on retire la clé de l'adresse, puis on ouvre. */
    if (/^#(k|g|t)=/.test(h)) {
      try { history.replaceState(null, '', location.pathname + location.search + '#/'); } catch (e) {}
      if (!session) V.unlock(h).then(function (r) { if (r.status === 'ok' || !D) start(r); }, function () {});
      return;
    }
    if (D && /^#\//.test(h) && h !== cur) { cur = h; route(); }
  });
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest ? ev.target.closest('a[href^="#/"]') : null;
    if (!a || ev.defaultPrevented || ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault(); if (D) go(a.getAttribute('href'));
  });

  /* ---------- démarrage ---------- */
  var volatile = false, installHint = false;
  function start(r) {
    if (!r || r.status !== 'ok') { viewGate(r || { status: 'error' }); return; }
    document.body.classList.remove('locked');
    D = r.content; state = r.state; volatile = !!r.volatile;
    document.title = 'Kettlebell';
    var standalone = false; try { standalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches; } catch (e) {}
    installHint = !!r.viaLink && !standalone && (/iPhone|iPad|Android/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)));
    try { cur = /^#\//.test(location.hash) ? location.hash : '#/'; } catch (e) { cur = '#/'; }
    V.on('remote', function (s) {
      state = s;
      if (!session && !document.querySelector('.sheet') && !/^#\/(jour|reglages)/.test(cur)) route();
    });
    V.on('status', function () { if (document.getElementById('sync-box') && !document.querySelector('#sync-box input:focus')) renderSync(); });
    route();
    if (r.syncError && cur === '#/') { var n = document.createElement('div'); n.className = 'note'; n.textContent = 'La synchronisation n’a pas pu être réglée : ' + r.syncError; app.insertBefore(n, app.firstChild); }
  }
  document.body.classList.add('locked');
  V.boot().then(start, function () { viewGate({ status: 'error' }); });
  if ('serviceWorker' in navigator && HTTP) { try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) {} }
})();
