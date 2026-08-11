/* =============================================================
   charts.js — Graphiques SVG maison (aucune librairie externe).
   Marques fines, grille en filet, tooltip au survol et au clavier,
   vue tableau équivalente pour chaque graphique.
   ============================================================= */
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var nfmt = global.Analyzer.nfmt;

  function s(name, attrs) {
    var e = document.createElementNS(NS, name);
    if (attrs) for (var k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    return e;
  }
  function text(x, y, str, cls, anchor) {
    var t = s('text', { x: x, y: y, class: cls || 'ax', 'text-anchor': anchor || 'start' });
    t.textContent = str;
    return t;
  }
  function truncate(str, maxPx, perChar) {
    var max = Math.max(3, Math.floor(maxPx / (perChar || 6.4)));
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
  }
  function niceTicks(max, count) {
    if (!(max > 0)) return [0, 1];
    var raw = max / (count || 4);
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    var ticks = [];
    for (var v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
    if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
  }

  /* ------------------------------------------------------------ tooltip */
  var tip = null;
  function getTip() {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'chart-tip';
      tip.setAttribute('role', 'status');
      tip.hidden = true;
      document.body.appendChild(tip);
    }
    return tip;
  }
  function showTip(x, y, rows, title) {
    var t = getTip();
    t.textContent = '';
    if (title) {
      var h = document.createElement('div');
      h.className = 'chart-tip__title';
      h.textContent = title;
      t.appendChild(h);
    }
    rows.forEach(function (r) {
      var line = document.createElement('div');
      line.className = 'chart-tip__row';
      if (r.color) {
        var key = document.createElement('span');
        key.className = 'chart-tip__key';
        key.style.background = r.color;
        line.appendChild(key);
      }
      var val = document.createElement('strong');
      val.textContent = r.value;
      line.appendChild(val);
      if (r.label) {
        var lab = document.createElement('span');
        lab.className = 'chart-tip__label';
        lab.textContent = r.label;
        line.appendChild(lab);
      }
      t.appendChild(line);
    });
    t.hidden = false;
    var w = t.offsetWidth, hgt = t.offsetHeight;
    var left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8);
    var top = y - hgt - 14;
    if (top < 8) top = y + 18;
    t.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
  }
  function hideTip() { if (tip) tip.hidden = true; }
  global.addEventListener('scroll', hideTip, true);

  /* ------------------------------------------------- montage responsive */
  function mount(host, render) {
    var last = 0, tries = 0, timer = 0;
    function draw() {
      var w = host.clientWidth;
      if (!w) {                       // pas encore mis en page : on repasse
        if (tries++ < 20) { clearTimeout(timer); timer = setTimeout(draw, 50); }
        return;
      }
      last = w;
      host.textContent = '';
      host.appendChild(render(w));
    }
    draw();
    if (global.ResizeObserver) {
      var ro = new ResizeObserver(function () {
        var w = host.clientWidth;
        if (!w || Math.abs(w - last) < 12) return;
        clearTimeout(timer);
        timer = setTimeout(draw, 80);   // setTimeout : rAF est bridé hors premier plan
      });
      ro.observe(host);
    }
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /* =================================================== barres horizontales */
  /* data : [{label, value, color, sub}] — une valeur par barre.            */
  function barsH(host, opts) {
    var data = opts.data.filter(function (d) { return d.value > 0 || opts.keepZero; });
    if (!data.length) { host.appendChild(emptyState()); return null; }

    mount(host, function (W) {
      var rowH = opts.rowH || 34;
      var padT = 8, padB = 26;
      var labelW = Math.min(opts.labelW || 150, Math.max(90, W * 0.34));
      var valueW = 66;
      var plotW = Math.max(40, W - labelW - valueW - 12);
      var H = padT + data.length * rowH + padB;
      var max = Math.max.apply(null, data.map(function (d) { return d.value; }));
      var ticks = niceTicks(max, 4);
      var scaleMax = ticks[ticks.length - 1] || 1;
      var x0 = labelW + 8;

      var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img' });
      svg.appendChild(title(opts.aria || 'Diagramme en barres'));

      /* grille */
      ticks.forEach(function (t) {
        var x = x0 + (t / scaleMax) * plotW;
        svg.appendChild(s('line', { x1: x, y1: padT, x2: x, y2: H - padB, class: t === 0 ? 'axis' : 'grid' }));
        svg.appendChild(text(x, H - padB + 16, nfmt(t), 'ax', 'middle'));
      });

      data.forEach(function (d, i) {
        var bandY = padT + i * rowH;
        var bh = Math.min(24, rowH - 10);
        var y = bandY + (rowH - bh) / 2;
        var w = d.value > 0 ? Math.max(2, (d.value / scaleMax) * plotW) : 0;
        var color = d.color || 'var(--series-1)';

        var g = s('g', { class: 'bar-row', tabindex: '0', role: 'listitem' });
        g.appendChild(s('rect', { x: 0, y: bandY, width: W, height: rowH, class: 'hit' }));

        var lab = text(0, y + bh / 2 + 4, truncate(d.label, labelW - 6), 'lbl');
        g.appendChild(lab);

        /* extrémité arrondie côté donnée, carrée sur la ligne de base */
        if (w > 0) {
          var r = Math.min(4, w / 2);
          var path = 'M' + x0 + ' ' + y + ' H' + (x0 + w - r) + ' a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r +
            ' V' + (y + bh - r) + ' a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + r + ' H' + x0 + ' Z';
          var bar = s('path', { d: path, class: 'mark' });
          bar.style.fill = color;
          g.appendChild(bar);
        }

        g.appendChild(text(x0 + w + 8, y + bh / 2 + 4, opts.format ? opts.format(d.value) : nfmt(d.value), 'val'));

        var label = d.label, sub = d.sub;
        function on(ev) {
          var r2 = g.getBoundingClientRect();
          showTip(r2.left + Math.min(r2.width, x0 + w), r2.top + rowH / 2,
            [{ value: (opts.format ? opts.format(d.value) : nfmt(d.value)) + (opts.unit ? ' ' + opts.unit : ''), label: sub || opts.measure || '', color: color }], label);
        }
        g.addEventListener('pointerenter', on);
        g.addEventListener('focus', on);
        g.addEventListener('pointerleave', hideTip);
        g.addEventListener('blur', hideTip);
        svg.appendChild(g);
      });
      return svg;
    });

    return {
      columns: [opts.labelHeader || 'Libellé', opts.valueHeader || 'Valeur'],
      rows: data.map(function (d) { return [d.label, opts.format ? opts.format(d.value) : nfmt(d.value)]; }),
    };
  }

  /* ============================================== série temporelle (ligne) */
  function timeline(host, ts, opts) {
    opts = opts || {};
    var pts = ts.points;
    if (pts.length < 2) { host.appendChild(emptyState()); return null; }

    mount(host, function (W) {
      var H = opts.height || 260;
      var padL = 56, padR = 18, padT = 14, padB = 30;
      var plotW = Math.max(40, W - padL - padR), plotH = H - padT - padB;
      var vals = pts.map(function (p) { return p.value; });
      var max = Math.max.apply(null, vals), min = Math.min.apply(null, vals);
      var lo = Math.min(0, min);
      var ticks = niceTicks(max - lo, 4).map(function (t) { return t + lo; });
      var top = ticks[ticks.length - 1], bottom = ticks[0];
      var span = (top - bottom) || 1;

      var X = function (i) { return padL + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW); };
      var Y = function (v) { return padT + plotH - ((v - bottom) / span) * plotH; };

      var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'chart', tabindex: '0',
        role: 'img', 'aria-label': 'Évolution de ' + ts.measureName + ' par ' + ts.unitLabel });

      ticks.forEach(function (t) {
        svg.appendChild(s('line', { x1: padL, y1: Y(t), x2: padL + plotW, y2: Y(t), class: t === 0 ? 'axis' : 'grid' }));
        svg.appendChild(text(padL - 10, Y(t) + 4, nfmt(t), 'ax', 'end'));
      });

      /* étiquettes d'axe X, espacées pour ne jamais se chevaucher */
      var step = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(plotW / 78))));
      for (var i = 0; i < pts.length; i += step) {
        svg.appendChild(text(X(i), H - padB + 18, pts[i].label, 'ax', 'middle'));
      }

      /* aire (lavis 10 %) + ligne 2 px */
      var dLine = pts.map(function (p, i2) { return (i2 ? 'L' : 'M') + X(i2) + ' ' + Y(p.value); }).join(' ');
      var area = s('path', { d: dLine + ' L' + X(pts.length - 1) + ' ' + Y(bottom) + ' L' + X(0) + ' ' + Y(bottom) + ' Z', class: 'area' });
      svg.appendChild(area);
      svg.appendChild(s('path', { d: dLine, class: 'line' }));

      /* Médiane de référence : trait seul, sans étiquette — sur une série
         dense elle se poserait forcément sur la courbe. La valeur est
         rappelée dans le sous-titre de la carte et dans l'infobulle.    */
      var yMed = Y(ts.median);
      svg.appendChild(s('line', { x1: padL, y1: yMed, x2: padL + plotW, y2: yMed, class: 'ref' }));

      /* marqueurs d'anomalie */
      ts.anomalies.forEach(function (a) {
        var g = s('g', { class: 'anom' });
        g.appendChild(s('circle', { cx: X(a.i), cy: Y(a.value), r: 6.5, class: 'anom-ring' }));
        g.appendChild(s('circle', { cx: X(a.i), cy: Y(a.value), r: 4.5, class: 'anom-dot' }));
        svg.appendChild(g);
      });
      /* on n'étiquette que l'anomalie la plus marquée */
      if (ts.anomalies.length) {
        var worst = ts.anomalies.slice().sort(function (a, b) { return b.z - a.z; })[0];
        var lx = X(worst.i), ly = Y(worst.value);
        var anchor = lx > padL + plotW * 0.7 ? 'end' : 'start';
        var above = ly > padT + 34;
        svg.appendChild(text(lx + (anchor === 'end' ? -10 : 10), above ? ly - 14 : ly + 22,
          (worst.value > ts.median ? 'pic ' : 'chute ') + nfmt(worst.value), 'anom-lbl', anchor));
      }

      /* curseur + tooltip */
      var cross = s('line', { x1: 0, y1: padT, x2: 0, y2: padT + plotH, class: 'crosshair' });
      cross.style.opacity = '0';
      svg.appendChild(cross);
      var focusDot = s('circle', { r: 4.5, class: 'focus-dot' });
      focusDot.style.opacity = '0';
      svg.appendChild(focusDot);

      var cursor = -1;
      function place(i3) {
        if (i3 < 0 || i3 >= pts.length) return;
        cursor = i3;
        var p = pts[i3];
        cross.setAttribute('x1', X(i3)); cross.setAttribute('x2', X(i3));
        cross.style.opacity = '1';
        focusDot.setAttribute('cx', X(i3)); focusDot.setAttribute('cy', Y(p.value));
        focusDot.style.opacity = '1';
        var box = svg.getBoundingClientRect();
        var rows = [{ value: nfmt(p.value), label: ts.measureName, color: cssVar('--series-1') }];
        if (!ts.isCount) rows.push({ value: nfmt(p.count), label: 'lignes' });
        if (p.anomaly) rows.push({ value: p.value > ts.median ? 'Pic détecté' : 'Chute détectée', label: 'écart au régime normal', color: cssVar('--status-critical') });
        showTip(box.left + X(i3), box.top + Y(p.value), rows, p.label);
      }
      svg.addEventListener('pointermove', function (e) {
        var box = svg.getBoundingClientRect();
        var rel = e.clientX - box.left - padL;
        var i4 = Math.round((rel / plotW) * (pts.length - 1));
        place(Math.max(0, Math.min(pts.length - 1, i4)));
      });
      svg.addEventListener('pointerleave', function () {
        cross.style.opacity = '0'; focusDot.style.opacity = '0'; hideTip();
      });
      svg.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') { place(Math.min(pts.length - 1, cursor + 1)); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { place(Math.max(0, cursor - 1)); e.preventDefault(); }
        else if (e.key === 'Home') { place(0); e.preventDefault(); }
        else if (e.key === 'End') { place(pts.length - 1); e.preventDefault(); }
      });
      svg.addEventListener('focus', function () { if (cursor < 0) place(0); });
      svg.addEventListener('blur', function () {
        cross.style.opacity = '0'; focusDot.style.opacity = '0'; hideTip();
      });
      return svg;
    });

    return {
      columns: [ts.dateName, ts.measureName, 'Lignes', 'Statut'],
      rows: pts.map(function (p) {
        return [p.label, nfmt(p.value), nfmt(p.count), p.anomaly ? (p.value > ts.median ? 'Pic' : 'Chute') : 'Normal'];
      }),
    };
  }

  /* ============================================== histogramme (colonnes) */
  function histogram(host, dist) {
    if (!dist) { host.appendChild(emptyState()); return null; }
    mount(host, function (W) {
      var H = 240, padL = 52, padR = 16, padT = 14, padB = 40;
      var plotW = Math.max(40, W - padL - padR), plotH = H - padT - padB;
      var bins = dist.bins;
      var max = Math.max.apply(null, bins.map(function (b) { return b.n; }));
      var ticks = niceTicks(max, 4);
      var top = ticks[ticks.length - 1] || 1;
      var bw = plotW / bins.length;

      var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img',
        'aria-label': 'Distribution de ' + dist.column });

      ticks.forEach(function (t) {
        var y = padT + plotH - (t / top) * plotH;
        svg.appendChild(s('line', { x1: padL, y1: y, x2: padL + plotW, y2: y, class: t === 0 ? 'axis' : 'grid' }));
        svg.appendChild(text(padL - 10, y + 4, nfmt(t), 'ax', 'end'));
      });

      bins.forEach(function (b, i) {
        var h = b.n ? Math.max(2, (b.n / top) * plotH) : 0;
        if (!h) return;
        var x = padL + i * bw + 1;
        var w = Math.max(1, bw - 2);              // gap de 2 px en couleur de fond
        var y = padT + plotH - h;
        var r = Math.min(4, w / 2, h);
        var out = b.from > dist.highFence || b.to < dist.lowFence;
        var g = s('g', { class: 'bar-row', tabindex: '0' });
        g.appendChild(s('rect', { x: padL + i * bw, y: padT, width: bw, height: plotH, class: 'hit' }));
        var path = 'M' + x + ' ' + (y + h) + ' V' + (y + r) + ' a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + (-r) +
          ' H' + (x + w - r) + ' a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + ' V' + (y + h) + ' Z';
        var bar = s('path', { d: path, class: 'mark' });
        bar.style.fill = out ? 'var(--status-critical)' : 'var(--series-1)';
        g.appendChild(bar);
        function on() {
          var box = svg.getBoundingClientRect();
          showTip(box.left + padL + i * bw + bw / 2, box.top + y,
            [{ value: nfmt(b.n) + ' lignes', label: 'entre ' + nfmt(b.from) + ' et ' + nfmt(b.to),
              color: out ? cssVar('--status-critical') : cssVar('--series-1') }],
            out ? 'Zone atypique' : dist.column);
        }
        g.addEventListener('pointerenter', on);
        g.addEventListener('focus', on);
        g.addEventListener('pointerleave', hideTip);
        g.addEventListener('blur', hideTip);
        svg.appendChild(g);
      });

      /* Repères statistiques. Les deux traits sont toujours tracés ; en
         revanche deux étiquettes trop proches se chevaucheraient, on ne
         garde alors que le seuil, qui explique les colonnes rouges.      */
      var refs = [{ v: dist.med, label: 'médiane' }, { v: dist.highFence, label: 'seuil atypique' }]
        .filter(function (m) { return m.v >= dist.lo && m.v <= dist.hi; })
        .map(function (m) { m.x = padL + ((m.v - dist.lo) / (dist.hi - dist.lo)) * plotW; return m; });
      var crowded = refs.length === 2 && Math.abs(refs[0].x - refs[1].x) < 90;
      refs.forEach(function (m, i) {
        svg.appendChild(s('line', { x1: m.x, y1: padT, x2: m.x, y2: padT + plotH, class: 'ref' }));
        if (crowded && i === 0) return;
        svg.appendChild(text(m.x, padT - 2, m.label, 'ref-lbl', m.x > padL + plotW * 0.8 ? 'end' : 'start'));
      });

      svg.appendChild(text(padL, H - 8, nfmt(dist.lo), 'ax', 'start'));
      svg.appendChild(text(padL + plotW / 2, H - 8, dist.column, 'ax-title', 'middle'));
      svg.appendChild(text(padL + plotW, H - 8, nfmt(dist.hi), 'ax', 'end'));
      return svg;
    });

    return {
      columns: ['Intervalle', 'Lignes'],
      rows: dist.bins.map(function (b) { return [nfmt(b.from) + ' → ' + nfmt(b.to), nfmt(b.n)]; })
        .concat(dist.below ? [['< ' + nfmt(dist.lo) + ' (hors plage)', nfmt(dist.below)]] : [])
        .concat(dist.above ? [['> ' + nfmt(dist.hi) + ' (hors plage)', nfmt(dist.above)]] : []),
    };
  }

  function emptyState() {
    var p = document.createElement('p');
    p.className = 'chart-empty';
    p.textContent = 'Données insuffisantes pour ce graphique.';
    return p;
  }
  function title(str) { var t = s('title'); t.textContent = str; return t; }

  global.Charts = { barsH: barsH, timeline: timeline, histogram: histogram, hideTip: hideTip };
})(window);
