/* Code QR (mode octets, correction d'erreur moyenne). Sert à passer un lien d'un écran à un autre appareil sans l'envoyer par un service. */
(function () {
  'use strict';
  var ECC = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
  var BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
  function rawModules(v) {
    var r = (16 * v + 128) * v + 64;
    if (v >= 2) { var a = Math.floor(v / 7) + 2; r -= (25 * a - 10) * a - 55; if (v >= 7) r -= 36; }
    return r;
  }
  function dataCodewords(v) { return Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v]; }
  function mul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; }
  function divisor(n) {
    var r = []; for (var i = 0; i < n - 1; i++) r.push(0); r.push(1);
    var root = 1;
    for (i = 0; i < n; i++) {
      for (var j = 0; j < r.length; j++) { r[j] = mul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = mul(root, 2);
    }
    return r;
  }
  function remainder(data, div) {
    var r = div.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift(); r.push(0);
      div.forEach(function (c, i) { r[i] ^= mul(c, f); });
    });
    return r;
  }
  function make(text, forceMask) {
    var bytes = Array.prototype.slice.call(new TextEncoder().encode(text));
    var v, cap;
    for (v = 1; v <= 40; v++) { cap = dataCodewords(v) * 8; if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap) break; }
    if (v > 40) throw new Error('texte trop long');
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }

    /* blocs et correction d'erreur */
    var nb = BLOCKS[v], el = ECC[v], rawCw = Math.floor(rawModules(v) / 8), nShort = nb - rawCw % nb, shortLen = Math.floor(rawCw / nb);
    var blocks = [], div = divisor(el), k = 0;
    for (i = 0; i < nb; i++) {
      var len = shortLen - el + (i < nShort ? 0 : 1), dat = data.slice(k, k + len); k += len;
      var ecc = remainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var out = [];
    for (i = 0; i < blocks[0].length; i++) blocks.forEach(function (bl, j) { if (i !== shortLen - el || j >= nShort) out.push(bl[i]); });

    /* grille */
    var n = v * 4 + 17, m = [], fn = [];
    for (i = 0; i < n; i++) { m.push(new Array(n).fill(false)); fn.push(new Array(n).fill(false)); }
    function set(x, y, dark) { m[y][x] = !!dark; fn[y][x] = true; }
    for (i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
        if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
      }
    }
    finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
    var al = [];
    if (v > 1) {
      var na = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((n - 13) / (na * 2 - 2)) * 2;
      al = [6]; for (var pos = n - 7; al.length < na; pos -= step) al.splice(1, 0, pos);
    }
    al.forEach(function (ax, a) {
      al.forEach(function (ay, b) {
        if ((a === 0 && b === 0) || (a === 0 && b === al.length - 1) || (a === al.length - 1 && b === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
    function format(mask) {
      var d = (0 << 3) | mask, rem = d;   // 0 = niveau moyen
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var f = ((d << 10) | rem) ^ 0x5412;
      function bit(i) { return ((f >>> i) & 1) !== 0; }
      for (i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
      for (i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
      set(8, n - 8, true);
    }
    format(0);
    if (v >= 7) {
      var rem = v; for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var vb = (v << 12) | rem;
      for (i = 0; i < 18; i++) { var dk = ((vb >>> i) & 1) !== 0, a = n - 11 + i % 3, bq = Math.floor(i / 3); set(a, bq, dk); set(bq, a, dk); }
    }
    var idx = 0;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < n; vert++) for (j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
        if (!fn[y][x] && idx < out.length * 8) { m[y][x] = ((out[idx >>> 3] >>> (7 - (idx & 7))) & 1) !== 0; idx++; }
      }
    }
    function flip(mask) {
      for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
        if (fn[y][x]) continue;
        var inv = mask === 0 ? (x + y) % 2 === 0 : mask === 1 ? y % 2 === 0 : mask === 2 ? x % 3 === 0 : mask === 3 ? (x + y) % 3 === 0 :
          mask === 4 ? (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0 : mask === 5 ? x * y % 2 + x * y % 3 === 0 :
          mask === 6 ? (x * y % 2 + x * y % 3) % 2 === 0 : ((x + y) % 2 + x * y % 3) % 2 === 0;
        if (inv) m[y][x] = !m[y][x];
      }
    }
    /* Le masque le plus lisible : peu de longues bandes, peu de carrés pleins, autant de clair que de sombre. */
    function penalty() {
      var p = 0, dark = 0, x, y, run, col;
      for (y = 0; y < n; y++) {
        for (x = 0, run = 0, col = null; x < n; x++) { if (m[y][x] === col) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { col = m[y][x]; run = 1; } if (m[y][x]) dark++; }
      }
      for (x = 0; x < n; x++) for (y = 0, run = 0, col = null; y < n; y++) { if (m[y][x] === col) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { col = m[y][x]; run = 1; } }
      for (y = 0; y < n - 1; y++) for (x = 0; x < n - 1; x++) { var c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
      p += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
      return p;
    }
    var best = forceMask, low = Infinity;
    if (best === undefined) for (i = 0; i < 8; i++) { flip(i); format(i); var pn = penalty(); if (pn < low) { low = pn; best = i; } flip(i); }
    flip(best); format(best);
    return { n: n, mask: best, version: v, get: function (x, y) { return m[y][x]; } };
  }
  /* Dessin en SVG : sombre sur fond blanc, avec la marge blanche que les lecteurs attendent. */
  function svg(text) {
    var q = make(text), n = q.n, d = '', x, y;
    for (y = 0; y < n; y++) for (x = 0; x < n; x++) if (q.get(x, y)) d += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (n + 8) + ' ' + (n + 8) + '" shape-rendering="crispEdges" role="img" aria-label="Code QR du lien"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  var api = { make: make, svg: svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.KBQR = api;
})();
