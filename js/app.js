/* =============================================================
   app.js — Interface : import, pipeline d'analyse, rendu du rapport.
   Tout s'exécute dans le navigateur ; aucune requête réseau n'est
   émise par l'application.
   ============================================================= */
(function () {
  'use strict';

  var A = window.Analyzer, P = window.Profiler, C = window.Charts;
  var nfmt = A.nfmt, pctf = A.pct;
  var MAX_BYTES = 15 * 1024 * 1024;

  var SEV_META = {
    critique: { label: 'Critique', color: 'var(--status-critical)', icon: '!' },
    eleve: { label: 'Élevé', color: 'var(--status-serious)', icon: '▲' },
    moyen: { label: 'Moyen', color: 'var(--status-warning)', icon: '~' },
    faible: { label: 'Faible', color: 'var(--muted)', icon: '·' },
  };

  var state = { report: null, narrative: null, parsed: null, cols: null, fileName: '', filter: 'all', onlyFlagged: false };

  /* ------------------------------------------------------------ helpers */
  function h(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'class') e.className = props[k];
      else if (k === 'text') e.textContent = props[k];
      /* Par le CSSOM et non par setAttribute('style') : la CSS de production
         interdit les attributs `style` inline (style-src 'self').        */
      else if (k === 'style') e.style.cssText = props[k];
      else if (k === 'html') e.innerHTML = props[k];        // gabarits internes uniquement
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]);
      else if (props[k] !== null && props[k] !== undefined && props[k] !== false) e.setAttribute(k, props[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function $(id) { return document.getElementById(id); }
  /* setTimeout seul : requestAnimationFrame est fortement bridé dès que
     l'onglet n'est pas au premier plan, ce qui figerait la progression. */
  function tick(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function bytes(n) { return n < 1024 ? n + ' o' : n < 1048576 ? (n / 1024).toFixed(1).replace('.', ',') + ' Ko' : (n / 1048576).toFixed(1).replace('.', ',') + ' Mo'; }

  /* -------------------------------------------------------------- thème */
  (function theme() {
    var saved = null;
    try { saved = localStorage.getItem('sentinel-theme'); } catch (e) {}
    if (saved) document.documentElement.setAttribute('data-theme', saved);
    $('theme-toggle').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      var next = cur ? (cur === 'dark' ? 'light' : 'dark') : (sysDark ? 'light' : 'dark');
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('sentinel-theme', next); } catch (e) {}
      if (state.report) render(state.report, state.narrative);   // redessine les SVG aux bonnes couleurs
    });
  })();

  /* ------------------------------------------------------- jeux d'essai */
  var ICONS = {
    cart: 'M6 7h13l-1.3 8.2a2 2 0 01-2 1.7H9.6a2 2 0 01-2-1.7L6 4.5H3.5M9 21h.01M17 21h.01',
    pulse: 'M3 12h4l2.5-7 4 14L16 12h5',
    bank: 'M4 10h16M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3l9-5z',
    people: 'M16 20v-1.5a4 4 0 00-4-4H7a4 4 0 00-4 4V20M9.5 7.5a3 3 0 106 0 3 3 0 00-6 0zM17 14.2a4 4 0 013 3.8V20',
  };
  function buildSamples() {
    var host = $('samples');
    (window.SAMPLES || []).forEach(function (sp) {
      var btn = h('button', { class: 'sample', type: 'button', onclick: function () { runSample(sp); } }, [
        h('span', { class: 'sample__icon' }, [iconSvg(ICONS[sp.icon])]),
        h('span', { class: 'sample__body' }, [
          h('strong', { text: sp.label }),
          h('span', { class: 'sample__desc', text: sp.desc }),
        ]),
        h('span', { class: 'sample__go', 'aria-hidden': 'true', text: '→' }),
      ]);
      host.appendChild(btn);
    });
  }
  function iconSvg(d) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7'); svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path'); p.setAttribute('d', d);
    svg.appendChild(p); return svg;
  }

  /* ------------------------------------------------------------ import */
  function showError(msg) {
    var el = $('drop-error');
    el.textContent = msg; el.hidden = false;
  }
  function clearError() { $('drop-error').hidden = true; }

  function setupDropzone() {
    var dz = $('dropzone'), input = $('file-input');
    dz.addEventListener('click', function () { input.click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', function () {
      if (input.files && input.files[0]) handleFile(input.files[0]);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('is-over'); });
    });
    dz.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  /* Décodage : UTF-8 d'abord ; repli Windows-1252 si le texte revient
     truffé de caractères de remplacement (export Excel FR classique). */
  function decode(buffer) {
    var utf8 = new TextDecoder('utf-8').decode(buffer);
    var bad = (utf8.match(/�/g) || []).length;
    if (bad > 0 && bad / Math.max(1, utf8.length) > 0.0001) {
      try {
        var alt = new TextDecoder('windows-1252').decode(buffer);
        return { text: alt, encoding: 'Windows-1252 (repli)' };
      } catch (e) { /* décodeur indisponible */ }
    }
    return { text: utf8, encoding: 'UTF-8' };
  }

  function handleFile(file) {
    clearError();
    var name = (file.name || '').toLowerCase();
    if (!/\.(csv|tsv|txt)$/.test(name) && file.type && file.type.indexOf('text') === -1) {
      showError('Format non pris en charge. Attendu : .csv, .tsv ou .txt.');
      return;
    }
    if (file.size > MAX_BYTES) {
      showError('Fichier trop volumineux (' + bytes(file.size) + '). Limite : 15 Mo.');
      return;
    }
    if (file.size === 0) { showError('Le fichier est vide.'); return; }

    var reader = new FileReader();
    reader.onerror = function () { showError('Impossible de lire le fichier.'); };
    reader.onload = function () {
      var d = decode(reader.result);
      runPipeline(d.text, file.name, file.size, d.encoding);
    };
    reader.readAsArrayBuffer(file);
  }

  function runSample(sp) {
    clearError();
    runPipeline(sp.csv, sp.file, sp.csv.length, 'UTF-8', true);
  }

  /* ---------------------------------------------------------- pipeline */
  var STEPS = [
    'Lecture du fichier et détection du séparateur',
    'Profilage et typage des colonnes',
    'Exécution des 23 contrôles',
    'Analyse des séries temporelles et des KPI',
    'Rédaction du résumé et des recommandations',
  ];

  function setupProgress(fileName, size, encoding) {
    $('progress').hidden = false;
    $('report').hidden = true;
    $('progress-file').textContent = fileName + ' · ' + bytes(size) + ' · ' + encoding;
    var ol = $('progress-steps');
    ol.textContent = '';
    STEPS.forEach(function (s, i) {
      ol.appendChild(h('li', { class: 'step', id: 'step-' + i }, [
        h('span', { class: 'step__dot', 'aria-hidden': 'true' }),
        h('span', { text: s }),
      ]));
    });
    $('progress').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function stepState(i, cls) {
    var el = $('step-' + i);
    if (el) el.className = 'step ' + cls;
  }

  async function runPipeline(text, fileName, size, encoding, isSample) {
    C.hideTip();
    state.fileName = fileName;
    state.isSample = !!isSample;
    state.encoding = encoding;
    state.size = size;
    setupProgress(fileName, size, encoding);

    try {
      stepState(0, 'is-running'); await tick(140);
      var parsed = window.CSVKit.parse(text);
      if (parsed.empty || !parsed.headers.length) {
        $('progress').hidden = true;
        showError('Aucune donnée exploitable : le fichier ne contient pas de ligne d\'en-tête lisible.');
        document.getElementById('import').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (!parsed.rows.length) {
        $('progress').hidden = true;
        showError('Le fichier ne contient qu\'une ligne d\'en-tête, sans données.');
        return;
      }
      stepState(0, 'is-done');

      stepState(1, 'is-running'); await tick(160);
      var cols = P.profile(parsed);
      stepState(1, 'is-done');

      stepState(2, 'is-running'); await tick(180);
      var report = A.analyze(parsed, cols);
      stepState(2, 'is-done');

      stepState(3, 'is-running'); await tick(150);
      stepState(3, 'is-done');

      stepState(4, 'is-running'); await tick(160);
      var narrative = window.Narrative.write(report);
      stepState(4, 'is-done');
      await tick(180);

      state.parsed = parsed; state.cols = cols; state.report = report; state.narrative = narrative;
      state.filter = 'all'; state.onlyFlagged = false;
      $('progress').hidden = true;
      render(report, narrative);
      $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      $('progress').hidden = true;
      showError('Erreur pendant l\'analyse : ' + (err && err.message ? err.message : err));
      if (window.console) console.error(err);
    }
  }

  /* ============================================================ RENDU */
  function render(report, nar) {
    var root = $('report');
    root.hidden = false;
    root.textContent = '';

    root.appendChild(reportHead(report));
    root.appendChild(scorecard(report, nar));
    root.appendChild(kpiGrid(report));
    root.appendChild(summaryCard(nar));
    root.appendChild(chartsGrid(report));
    root.appendChild(issuesSection(report));
    root.appendChild(recosSection(nar));
    root.appendChild(previewSection(report));

    /* Une fois tout en page, les graphiques connaissent leur largeur. */
    Array.prototype.forEach.call(root.querySelectorAll('.chart-card'), function (c) {
      if (c._build) c._build();
    });
  }

  /* ------------------------------------------------------------ en-tête */
  function reportHead(report) {
    var chips = [
      nfmt(report.meta.rows) + ' lignes',
      report.meta.cols + ' colonnes',
      'séparateur : ' + window.CSVKit.delimiterLabel(report.meta.delimiter),
      state.encoding,
    ];
    return h('div', { class: 'rep-head' }, [
      h('div', {}, [
        h('p', { class: 'rep-head__eyebrow', text: state.isSample ? 'Jeu de données d\'exemple' : 'Votre fichier' }),
        h('h2', { class: 'rep-head__title', text: state.fileName }),
        h('div', { class: 'chips' }, chips.map(function (c) { return h('span', { class: 'chip', text: c }); })),
      ]),
      h('div', { class: 'rep-head__actions' }, [
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: exportJson }, ['Exporter le rapport (JSON)']),
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: copySummary, id: 'copy-btn' }, ['Copier le résumé']),
        h('button', { class: 'btn', type: 'button', onclick: reset }, ['Analyser un autre fichier']),
      ]),
    ]);
  }

  function reset() {
    $('report').hidden = true;
    state.report = null;
    document.getElementById('import').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* --------------------------------------------------------- score card */
  function scoreTone(score) {
    return score >= 75 ? 'good' : score >= 55 ? 'warning' : score >= 35 ? 'serious' : 'critical';
  }
  function scorecard(report, nar) {
    var tone = scoreTone(report.score);
    var R = 52, circ = 2 * Math.PI * R;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 128 128'); svg.setAttribute('class', 'gauge'); svg.setAttribute('aria-hidden', 'true');
    var track = document.createElementNS(ns, 'circle');
    track.setAttribute('cx', 64); track.setAttribute('cy', 64); track.setAttribute('r', R);
    track.setAttribute('class', 'gauge__track');
    var arc = document.createElementNS(ns, 'circle');
    arc.setAttribute('cx', 64); arc.setAttribute('cy', 64); arc.setAttribute('r', R);
    arc.setAttribute('class', 'gauge__arc');
    arc.setAttribute('stroke-dasharray', circ);
    arc.setAttribute('stroke-dashoffset', circ);
    arc.style.stroke = 'var(--status-' + tone + ')';
    svg.appendChild(track); svg.appendChild(arc);
    setTimeout(function () {
      arc.setAttribute('stroke-dashoffset', circ * (1 - report.score / 100));
    }, 60);

    var counts = report.counts;
    var legend = ['critique', 'eleve', 'moyen', 'faible'].map(function (k) {
      return h('li', { class: 'sev-legend__item' }, [
        h('span', { class: 'dot', style: 'background:' + SEV_META[k].color }),
        h('b', { text: String(counts[k]) }),
        h('span', { text: SEV_META[k].label }),
      ]);
    });

    return h('section', { class: 'card scorecard' }, [
      h('div', { class: 'scorecard__gauge' }, [
        svg,
        h('div', { class: 'scorecard__figure' }, [
          h('strong', { class: 'hero-figure', text: String(report.score) }),
          h('span', { class: 'scorecard__outof', text: '/ 100' }),
        ]),
      ]),
      h('div', { class: 'scorecard__body' }, [
        h('p', { class: 'scorecard__label', text: 'Score de qualité des données' }),
        h('p', { class: 'scorecard__grade tone-' + tone, text: 'Qualité ' + report.grade.toLowerCase() }),
        h('p', { class: 'scorecard__head', text: nar.headline }),
        h('ul', { class: 'sev-legend' }, legend),
        h('p', { class: 'scorecard__note', text: 'Score indicatif : 100 moins la somme pondérée des anomalies (critique 15, élevé 8, moyen 3,5, faible 1).' }),
      ]),
    ]);
  }

  /* ---------------------------------------------------------- KPI tiles */
  function kpiGrid(report) {
    return h('div', { class: 'kpi-grid' }, report.kpis.map(function (k) {
      return h('div', { class: 'card kpi' + (k.tone ? ' kpi--' + k.tone : '') }, [
        h('p', { class: 'kpi__label', text: k.label }),
        h('p', { class: 'kpi__value', text: k.value }),
        k.sub ? h('p', { class: 'kpi__sub', text: k.sub }) : null,
      ]);
    }));
  }

  /* ------------------------------------------------------------ résumé */
  function summaryCard(nar) {
    var body = h('div', { class: 'summary__body' });
    nar.paragraphs.forEach(function (p, i) {
      body.appendChild(h('p', { class: i === nar.paragraphs.length - 1 ? 'summary__verdict' : '', text: p }));
    });
    return h('section', { class: 'card summary' }, [
      h('div', { class: 'summary__head' }, [
        h('h3', { text: 'Résumé automatique' }),
        h('span', { class: 'badge badge--rule', text: 'Moteur de règles · sans LLM' }),
      ]),
      body,
      h('p', { class: 'summary__foot', text: 'Texte assemblé à partir des résultats de l\'analyse : deux exécutions sur le même fichier produisent exactement le même résumé.' }),
    ]);
  }

  /* --------------------------------------------------------- graphiques */
  function chartCard(title, subtitle, builder) {
    var host = h('div', { class: 'chart-host' });
    var tableWrap = h('div', { class: 'chart-table', hidden: 'hidden' });
    var card = h('section', { class: 'card chart-card' }, [
      h('div', { class: 'chart-card__head' }, [
        h('div', {}, [h('h3', { text: title }), subtitle ? h('p', { class: 'chart-card__sub', text: subtitle }) : null]),
        h('button', {
          class: 'toggle', type: 'button', 'aria-pressed': 'false',
          onclick: function (e) {
            var on = tableWrap.hidden;
            tableWrap.hidden = !on;
            host.hidden = on;
            e.currentTarget.setAttribute('aria-pressed', String(on));
            e.currentTarget.textContent = on ? 'Graphique' : 'Tableau';
          },
        }, ['Tableau']),
      ]),
      host, tableWrap,
    ]);
    /* Le tracé attend que la carte soit en page : avant insertion,
       clientWidth vaut 0 et le SVG serait dimensionné à néant.        */
    card._build = function () {
      var desc = builder(host);
      if (desc) tableWrap.appendChild(buildTable(desc.columns, desc.rows));
    };
    return card;
  }

  function buildTable(columns, rows) {
    var thead = h('thead', {}, [h('tr', {}, columns.map(function (c) { return h('th', { text: c, scope: 'col' }); }))]);
    var tbody = h('tbody', {}, rows.map(function (r) {
      return h('tr', {}, r.map(function (v, i) { return h(i === 0 ? 'th' : 'td', { text: String(v), scope: i === 0 ? 'row' : null }); }));
    }));
    return h('div', { class: 'table-scroll' }, [h('table', { class: 'data-table' }, [thead, tbody])]);
  }

  function chartsGrid(report) {
    var grid = h('div', { class: 'charts-grid' });
    var counts = report.counts;

    grid.appendChild(chartCard('Anomalies par niveau de gravité',
      report.issues.length + ' anomalie' + (report.issues.length > 1 ? 's' : '') + ' au total',
      function (host) {
        return C.barsH(host, {
          data: ['critique', 'eleve', 'moyen', 'faible'].map(function (k) {
            return { label: SEV_META[k].label, value: counts[k], color: SEV_META[k].color, sub: 'anomalies' };
          }),
          keepZero: true, labelW: 90, rowH: 38, labelHeader: 'Gravité', valueHeader: 'Anomalies',
          aria: 'Nombre d\'anomalies par gravité',
        });
      }));

    if (report.timeseries && report.timeseries.points.length >= 2) {
      var ts = report.timeseries;
      grid.appendChild(chartCard('Évolution de « ' + ts.measureName + " » dans le temps",
        'Par ' + ts.unitLabel + ' sur « ' + ts.dateName + ' » · médiane ' + nfmt(ts.median) +
        ' · ' + (ts.anomalies.length ? ts.anomalies.length + ' période(s) hors norme'
          : ts.sparse ? 'série trop peu dense pour conclure' : 'aucune variation hors norme'),
        function (host) { return C.timeline(host, ts); }));
    }

    if (report.topCategories) {
      var tc = report.topCategories;
      grid.appendChild(chartCard('Répartition par « ' + tc.column + ' »',
        (!tc.useSum ? 'Nombre de lignes' : tc.avg ? 'Moyenne de ' + tc.measure : 'Somme de ' + tc.measure) +
        ' · ' + tc.total + ' valeurs distinctes',
        function (host) {
          return C.barsH(host, {
            data: tc.items.map(function (it) {
              return { label: it.label, value: it.value, sub: tc.useSum ? tc.measure : 'lignes' };
            }),
            labelHeader: tc.column, valueHeader: tc.useSum ? tc.measure : 'Lignes',
            aria: 'Répartition par ' + tc.column,
          });
        }));
    }

    if (report.distribution) {
      var d = report.distribution;
      grid.appendChild(chartCard('Distribution de « ' + d.column + ' »',
        'Entre le 1er et le 99e centile · les colonnes rouges sortent du seuil d\'atypie',
        function (host) { return C.histogram(host, d); }));
    }

    grid.appendChild(chartCard('Taux de remplissage par colonne',
      'Part des cellules renseignées',
      function (host) {
        return C.barsH(host, {
          data: report.completenessByCol.slice().sort(function (a, b) { return a.rate - b.rate; })
            .map(function (c) {
              return {
                label: c.name, value: +(c.rate * 100).toFixed(1), sub: P.TYPE_LABEL[c.type] || c.type,
                color: c.rate < 0.5 ? 'var(--status-critical)' : c.rate < 0.8 ? 'var(--status-warning)' : 'var(--series-1)',
              };
            }),
          format: function (v) { return String(v).replace('.', ',') + ' %'; },
          labelW: 190, labelHeader: 'Colonne', valueHeader: 'Remplissage',
          aria: 'Taux de remplissage par colonne',
        });
      }));

    return grid;
  }

  /* --------------------------------------------------------- anomalies */
  function issuesSection(report) {
    var listHost = h('div', { class: 'issues__list' });

    function paint() {
      listHost.textContent = '';
      var items = report.issues.filter(function (i) { return state.filter === 'all' || i.severity === state.filter; });
      if (!items.length) {
        listHost.appendChild(h('p', { class: 'empty', text: 'Aucune anomalie pour ce niveau de gravité.' }));
        return;
      }
      items.forEach(function (is) { listHost.appendChild(issueRow(is)); });
    }

    var filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filtrer par gravité' },
      [{ k: 'all', label: 'Toutes (' + report.issues.length + ')' }].concat(
        ['critique', 'eleve', 'moyen', 'faible'].map(function (k) {
          return { k: k, label: SEV_META[k].label + ' (' + report.counts[k] + ')', color: SEV_META[k].color };
        })
      ).map(function (f) {
        var btn = h('button', {
          class: 'filter' + (state.filter === f.k ? ' is-active' : ''), type: 'button',
          'aria-pressed': String(state.filter === f.k),
          onclick: function () {
            state.filter = f.k;
            Array.prototype.forEach.call(filters.children, function (c) {
              c.classList.remove('is-active'); c.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('is-active'); btn.setAttribute('aria-pressed', 'true');
            paint();
          },
        }, [f.color ? h('span', { class: 'dot', style: 'background:' + f.color }) : null, f.label]);
        return btn;
      }));

    paint();

    return h('section', { class: 'issues' }, [
      h('div', { class: 'section-head' }, [
        h('h3', { text: 'Anomalies détectées' }),
        h('p', { class: 'section-sub', text: 'Classées par gravité, puis par nombre de lignes concernées. Chaque anomalie indique la colonne et des exemples de lignes.' }),
      ]),
      filters,
      listHost,
    ]);
  }

  function issueRow(is) {
    var meta = SEV_META[is.severity];
    var body = h('div', { class: 'issue__body', hidden: 'hidden' }, [
      h('p', { class: 'issue__detail', text: is.detail }),
      is.examples && is.examples.length ? h('div', { class: 'issue__examples' }, [
        h('p', { class: 'issue__examples-title', text: 'Exemples' }),
        h('ul', {}, is.examples.map(function (e) {
          return h('li', {}, [
            e.line ? h('code', { class: 'line-no', text: 'ligne ' + e.line }) : null,
            h('span', { text: String(e.value) }),
          ]);
        })),
      ]) : null,
      h('p', { class: 'issue__reco' }, [h('b', { text: 'Recommandation — ' }), is.reco || '—']),
    ]);

    var head = h('button', {
      class: 'issue__head', type: 'button', 'aria-expanded': 'false',
      onclick: function (e) {
        var open = body.hidden;
        body.hidden = !open;
        e.currentTarget.setAttribute('aria-expanded', String(open));
        e.currentTarget.classList.toggle('is-open', open);
      },
    }, [
      h('span', { class: 'issue__sev', style: 'background:' + meta.color, 'aria-hidden': 'true' }),
      h('span', { class: 'issue__main' }, [
        h('span', { class: 'issue__title', text: is.title }),
        h('span', { class: 'issue__meta' }, [
          h('span', { class: 'issue__sev-label', text: meta.label }),
          is.column ? h('code', { class: 'issue__col', text: is.column }) : null,
          h('span', { text: nfmt(is.count) + (is.rate ? ' · ' + pctf(is.rate) : '') }),
        ]),
      ]),
      h('span', { class: 'issue__chevron', 'aria-hidden': 'true', text: '⌄' }),
    ]);

    return h('article', { class: 'issue issue--' + is.severity }, [head, body]);
  }

  /* ---------------------------------------------------- recommandations */
  function recosSection(nar) {
    if (!nar.recommendations.length) {
      return h('section', { class: 'card recos' }, [
        h('h3', { text: 'Recommandations' }),
        h('p', { class: 'empty', text: 'Aucune action corrective nécessaire : le fichier a passé les 23 contrôles.' }),
      ]);
    }
    return h('section', { class: 'card recos' }, [
      h('div', { class: 'section-head' }, [
        h('h3', { text: 'Plan d\'action recommandé' }),
        h('p', { class: 'section-sub', text: 'Ordonné par impact sur la fiabilité des chiffres.' }),
      ]),
      h('ol', { class: 'recos__list' }, nar.recommendations.map(function (r) {
        return h('li', { class: 'reco' }, [
          h('span', { class: 'reco__rank', text: String(r.rank) }),
          h('div', {}, [
            h('p', { class: 'reco__text', text: r.text }),
            h('p', { class: 'reco__scope' }, [
              h('span', { class: 'badge badge--' + r.severity, text: SEV_META[r.severity].label }),
              h('code', { text: r.scope }),
            ]),
          ]),
        ]);
      })),
    ]);
  }

  /* ------------------------------------------------------- aperçu données */
  function previewSection(report) {
    var parsed = state.parsed;
    var flagged = Object.create(null);            // ligne -> { colonne -> gravité }
    var flaggedRows = [];
    report.issues.forEach(function (is) {
      if (!is.rows || !is.rows.length) return;
      var colIdx = -1;
      if (is.column) {
        for (var c = 0; c < report.columns.length; c++) if (report.columns[c].name === is.column) { colIdx = c; break; }
      }
      is.rows.forEach(function (r) {
        var rec = flagged[r];
        if (!rec) { rec = flagged[r] = {}; flaggedRows.push(r); }
        var key = colIdx === -1 ? '*' : colIdx;
        if (!rec[key] || A.SEV_ORDER[is.severity] < A.SEV_ORDER[rec[key]]) rec[key] = is.severity;
      });
    });
    flaggedRows.sort(function (a, b) { return a - b; });

    var tableHost = h('div', {});
    var LIMIT = 60;

    function paint() {
      tableHost.textContent = '';
      var rowIdx = state.onlyFlagged ? flaggedRows.slice(0, LIMIT)
        : Array.from({ length: Math.min(LIMIT, parsed.rows.length) }, function (_, i) { return i; });

      if (!rowIdx.length) {
        tableHost.appendChild(h('p', { class: 'empty', text: 'Aucune ligne en anomalie à afficher.' }));
        return;
      }

      var thead = h('thead', {}, [h('tr', {}, [h('th', { class: 'num', text: '#', scope: 'col' })].concat(
        report.columns.map(function (c) {
          return h('th', { scope: 'col' }, [
            h('span', { class: 'th-name', text: c.name }),
            h('span', { class: 'th-type', text: P.TYPE_LABEL[c.type] || c.type }),
          ]);
        })
      ))]);

      var tbody = h('tbody', {}, rowIdx.map(function (r) {
        var rec = flagged[r] || {};
        var cells = [h('th', { class: 'num', scope: 'row', text: String((parsed.lineOf && parsed.lineOf[r]) || r + 2) })];
        report.columns.forEach(function (c, ci) {
          var sev = rec[ci];
          var v = parsed.rows[r][ci];
          cells.push(h('td', {
            class: (sev ? 'cell-flag cell-flag--' + sev : '') + (v === '' ? ' cell-empty' : ''),
            title: sev ? 'Anomalie ' + SEV_META[sev].label.toLowerCase() : null,
          }, [v === '' ? h('span', { class: 'nil', text: '∅' }) : document.createTextNode(String(v))]));
        });
        return h('tr', { class: rec['*'] ? 'row-flag' : '' }, cells);
      }));

      tableHost.appendChild(h('div', { class: 'table-scroll table-scroll--tall' }, [
        h('table', { class: 'data-table data-table--preview' }, [thead, tbody]),
      ]));
      tableHost.appendChild(h('p', { class: 'preview__foot', text:
        state.onlyFlagged
          ? 'Affichage de ' + Math.min(LIMIT, flaggedRows.length) + ' ligne(s) en anomalie sur ' + nfmt(flaggedRows.length) + '.'
          : 'Affichage des ' + rowIdx.length + ' premières lignes sur ' + nfmt(parsed.rows.length) + '. Les cellules colorées portent une anomalie.' }));
    }

    var toggle = h('button', {
      class: 'toggle', type: 'button', 'aria-pressed': 'false',
      onclick: function (e) {
        state.onlyFlagged = !state.onlyFlagged;
        e.currentTarget.setAttribute('aria-pressed', String(state.onlyFlagged));
        e.currentTarget.textContent = state.onlyFlagged ? 'Toutes les lignes' : 'Lignes en anomalie';
        paint();
      },
    }, ['Lignes en anomalie']);

    paint();

    return h('section', { class: 'card preview' }, [
      h('div', { class: 'chart-card__head' }, [
        h('div', {}, [
          h('h3', { text: 'Aperçu du fichier' }),
          h('p', { class: 'chart-card__sub', text: nfmt(flaggedRows.length) + ' ligne(s) portent au moins une anomalie sur ' + nfmt(parsed.rows.length) + '.' }),
        ]),
        toggle,
      ]),
      tableHost,
    ]);
  }

  /* ------------------------------------------------------------ exports */
  function exportJson() {
    var r = state.report, n = state.narrative;
    var payload = {
      genere_le: new Date().toISOString(),
      moteur: 'Sentinel CSV — moteur de règles déterministe, aucun LLM',
      fichier: { nom: state.fileName, taille_octets: state.size, encodage: state.encoding, separateur: r.meta.delimiter },
      synthese: {
        score_qualite: r.score, appreciation: r.grade, titre: n.headline,
        lignes: r.meta.rows, colonnes: r.meta.cols, completude: +(r.meta.completeness * 100).toFixed(2),
        anomalies: r.counts,
      },
      resume: n.paragraphs,
      colonnes: r.columns.map(function (c) {
        return {
          nom: c.name, type: c.type, remplissage_pct: +((c.filled / (c.total || 1)) * 100).toFixed(2),
          valeurs_distinctes: c.distinct,
          stats: c.stats ? { min: c.stats.min, max: c.stats.max, moyenne: c.stats.mean, mediane: c.stats.med, somme: c.stats.sum } : null,
        };
      }),
      anomalies: r.issues.map(function (i) {
        return {
          regle: i.rule, gravite: i.severity, titre: i.title, colonne: i.column,
          occurrences: i.count, taux: i.rate ? +(i.rate * 100).toFixed(2) : null,
          detail: i.detail, exemples: i.examples, recommandation: i.reco,
        };
      }),
      recommandations: n.recommendations,
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: 'rapport-' + state.fileName.replace(/\.[^.]+$/, '') + '.json' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function copySummary() {
    var n = state.narrative, r = state.report;
    var txt = 'AUDIT — ' + state.fileName + '\n' +
      'Score de qualité : ' + r.score + '/100 (' + r.grade.toLowerCase() + ')\n' +
      n.headline + '\n\n' + n.paragraphs.join('\n\n') +
      '\n\nPLAN D\'ACTION\n' + n.recommendations.map(function (x) {
        return x.rank + '. [' + SEV_META[x.severity].label + '] ' + x.text + '  (' + x.scope + ')';
      }).join('\n') +
      '\n\nAnalysé avec Sentinel CSV — moteur de règles déterministe, sans LLM.';
    var btn = $('copy-btn');
    function ok() { btn.textContent = 'Résumé copié ✓'; setTimeout(function () { btn.textContent = 'Copier le résumé'; }, 2200); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(ok, fallback);
    } else fallback();
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;opacity:0' });
      ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { btn.textContent = 'Copie impossible'; }
      ta.remove();
    }
  }

  /* --------------------------------------------------------------- init */
  buildSamples();
  setupDropzone();
})();
