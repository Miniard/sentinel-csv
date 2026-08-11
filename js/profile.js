/* =============================================================
   profile.js — Inférence de type et statistiques par colonne.
   Aucun modèle, aucun appel réseau : uniquement des heuristiques
   déterministes (regex, quantiles, MAD).
   ============================================================= */
(function (global) {
  'use strict';

  /* ---------------------------------------------------------------- utils */
  var DIACRITICS = /[̀-ͯ]/g;

  function norm(v) {
    return String(v == null ? '' : v)
      .normalize ? String(v).normalize('NFD').replace(DIACRITICS, '').trim().toLowerCase().replace(/\s+/g, ' ')
      : String(v).trim().toLowerCase();
  }
  function normKey(v) { return norm(v); }

  /* ------------------------------------------------------------- nombres */
  var NUM_SHAPE = /^-?[\d.,]+(?:[eE][-+]?\d+)?$/;

  function toNumber(s) {
    if (s === null || s === undefined) return NaN;
    var t = String(s).trim();
    if (!t) return NaN;
    var neg = false;
    if (/^\(.+\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    t = t.replace(/[\s   ']/g, '');
    t = t.replace(/^[+]/, '');
    t = t.replace(/[€$£¥%]/g, '');
    t = t.replace(/^(?:EUR|USD|GBP|CHF)/i, '').replace(/(?:EUR|USD|GBP|CHF)$/i, '');
    if (t === '' || t === '-' || !NUM_SHAPE.test(t)) return NaN;

    var lastDot = t.lastIndexOf('.'), lastComma = t.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      if (lastComma > lastDot) t = t.replace(/\./g, '').replace(/,/g, '.');   // 1.234,56
      else t = t.replace(/,/g, '');                                           // 1,234.56
    } else if (lastComma > -1) {
      var pc = t.split(',');
      var groups = pc.slice(1).every(function (p) { return p.length === 3; });
      // « 1,234 » ou « 1,234,567 » → séparateur de milliers ; « 12,5 » → décimale
      if (groups && /^-?\d{1,3}$/.test(pc[0])) t = t.replace(/,/g, '');
      else if (pc.length > 2) return NaN;
      else t = t.replace(/,/g, '.');
    } else if (lastDot > -1) {
      var pd = t.split('.');
      if (pd.length > 2) {
        if (pd.slice(1).every(function (p) { return p.length === 3; })) t = t.replace(/\./g, '');
        else return NaN;
      }
    }
    var v = Number(t);
    if (!isFinite(v)) return NaN;
    return neg ? -v : v;
  }

  /* --------------------------------------------------------------- dates */
  var ISO_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
  var EU_RE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

  function daysInMonth(y, m) { return [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }

  function build(y, m, d, hh, mi, ss) {
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= daysInMonth(y, m))) return null;
    return {
      y: y, m: m, d: d,
      ts: Date.UTC(y, m - 1, d, hh || 0, mi || 0, ss || 0),
      hasTime: hh !== undefined && hh !== null,
    };
  }

  /* Renvoie null si la chaîne n'a pas la forme d'une date,
     { invalid:true } si elle a la forme mais n'existe pas (31/02).      */
  function toDate(s, order) {
    if (s === null || s === undefined) return null;
    var t = String(s).trim();
    if (!t) return null;
    var m = ISO_RE.exec(t);
    if (m) {
      var r = build(+m[1], +m[2], +m[3], m[4] ? +m[4] : undefined, +m[5], +m[6]);
      return r || { invalid: true };
    }
    m = EU_RE.exec(t);
    if (m) {
      var y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900;
      var a = +m[1], b = +m[2];
      var day = order === 'MDY' ? b : a;
      var mon = order === 'MDY' ? a : b;
      var r2 = build(y, mon, day, m[4] ? +m[4] : undefined, +m[5], +m[6]);
      return r2 || { invalid: true };
    }
    return null;
  }

  /* Détermine l'ordre jour/mois d'une colonne à partir des valeurs. */
  function detectDateOrder(values) {
    var firstOver12 = false, secondOver12 = false, seen = 0;
    for (var i = 0; i < values.length; i++) {
      var m = EU_RE.exec(String(values[i]).trim());
      if (!m) continue;
      seen++;
      if (+m[1] > 12) firstOver12 = true;
      if (+m[2] > 12) secondOver12 = true;
    }
    if (!seen) return { order: 'YMD', ambiguous: false };
    if (firstOver12 && !secondOver12) return { order: 'DMY', ambiguous: false };
    if (secondOver12 && !firstOver12) return { order: 'MDY', ambiguous: false };
    if (firstOver12 && secondOver12) return { order: 'DMY', ambiguous: true, conflict: true };
    return { order: 'DMY', ambiguous: true };   // par défaut : convention française
  }

  /* ------------------------------------------------------- motifs texte */
  var RE = {
    email: /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/,
    emailish: /@/,
    url: /^(https?:\/\/|www\.)\S+$/i,
    bool: /^(true|false|vrai|faux|oui|non|yes|no|y|n|o|0|1)$/i,
    boolStrict: /^(true|false|vrai|faux|oui|non|yes|no)$/i,
    idName: /(^|_|\b)(id|uuid|guid|matricule|code|ref|reference|sku|numero|num|no)($|_|\b)/i,
    amountName: /(montant|amount|prix|price|total|ca\b|chiffre|revenu|revenue|sales|salaire|salary|solde|debit|credit|cout|cost|budget|valeur|value|ttc|ht\b|marge)/i,
    qtyName: /(quantite|quantity|qty|nombre|nb_|count|stock|effectif|unites|units|age|duree|temps|ms$|_ms|poids|taille)/i,
    pctName: /(pct|pourcent|percent|taux|rate|_%|ratio)/i,
    dateName: /(date|jour|day|mois|month|annee|year|horodat|timestamp|created|updated|debut|fin|periode)/i,
    statusName: /(statut|status|etat|state|code_statut|type|categorie|category|canal|channel|region|departement|niveau|level)/i,
  };

  var MISSING_TOKENS = ['n/a', 'na', 'null', 'nul', '-', '--', 'nan', 'none', 'nc',
    'non renseigne', 'non renseigné', 'inconnu', 'undefined', '#n/a', '?', 'vide', 'aucun'];

  function isMissingToken(v) { return MISSING_TOKENS.indexOf(norm(v)) !== -1; }

  /* ---------------------------------------------------------- quantiles */
  function quantile(sorted, p) {
    if (!sorted.length) return NaN;
    var i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }

  function numericStats(vals) {
    var sorted = vals.slice().sort(function (a, b) { return a - b; });
    var n = sorted.length, sum = 0, zeros = 0, negatives = 0;
    for (var i = 0; i < n; i++) {
      sum += sorted[i];
      if (sorted[i] === 0) zeros++;
      else if (sorted[i] < 0) negatives++;
    }
    var mean = sum / n, sd = 0;
    for (var j = 0; j < n; j++) sd += (sorted[j] - mean) * (sorted[j] - mean);
    sd = n > 1 ? Math.sqrt(sd / (n - 1)) : 0;
    var med = quantile(sorted, 0.5);
    var devs = sorted.map(function (v) { return Math.abs(v - med); }).sort(function (a, b) { return a - b; });
    return {
      n: n, sum: sum, mean: mean, sd: sd, min: sorted[0], max: sorted[n - 1],
      q1: quantile(sorted, 0.25), med: med, q3: quantile(sorted, 0.75),
      p01: quantile(sorted, 0.01), p99: quantile(sorted, 0.99),
      mad: quantile(devs, 0.5), zeros: zeros, negatives: negatives, sorted: sorted,
    };
  }

  /* ------------------------------------------------------------ profilage */
  function profileColumn(name, index, raw) {
    var col = {
      index: index, name: name, key: normKey(name),
      total: raw.length, empty: 0, missingTokens: 0, whitespace: 0,
      values: raw,
    };

    /* `clean` = valeur débarrassée de ses espaces de bord ; c'est elle qui
       sert au typage et aux regroupements. `values` garde le brut affiché. */
    var clean = new Array(raw.length);
    var nonEmpty = [], nonEmptyIdx = [];
    for (var i = 0; i < raw.length; i++) {
      var v = raw[i] === null || raw[i] === undefined ? '' : String(raw[i]);
      var sv = v.trim();
      clean[i] = sv;
      if (sv === '') { col.empty++; continue; }
      if (v !== sv) col.whitespace++;
      if (isMissingToken(sv)) { col.empty++; col.missingTokens++; continue; }
      nonEmpty.push(sv); nonEmptyIdx.push(i);
    }
    col.clean = clean;
    col.filled = nonEmpty.length;
    col.emptyRate = col.total ? col.empty / col.total : 0;

    /* -- comptages de formes ------------------------------------------- */
    var dOrder = detectDateOrder(nonEmpty);
    col.dateOrder = dOrder.order;
    col.dateAmbiguous = dOrder.ambiguous;
    col.dateConflict = !!dOrder.conflict;

    var nNum = 0, nDate = 0, nDateInvalid = 0, nBool = 0, nEmail = 0, nEmailish = 0, nUrl = 0;
    var nums = [], numIdx = [], dates = [], dateIdx = [];
    var freq = Object.create(null), normFreq = Object.create(null);

    for (var k = 0; k < nonEmpty.length; k++) {
      var s = nonEmpty[k], ri = nonEmptyIdx[k];
      var num = toNumber(s);
      if (num === num) { nNum++; nums.push(num); numIdx.push(ri); }
      var dt = toDate(s, col.dateOrder);
      if (dt) {
        if (dt.invalid) nDateInvalid++;
        else { nDate++; dates.push(dt); dateIdx.push(ri); }
      }
      if (RE.boolStrict.test(s)) nBool++;
      if (RE.email.test(s)) nEmail++;
      else if (RE.emailish.test(s)) nEmailish++;
      if (RE.url.test(s)) nUrl++;

      freq[s] = (freq[s] || 0) + 1;
      var nk = norm(s);
      (normFreq[nk] || (normFreq[nk] = [])).push(s);
    }

    var f = col.filled || 1;
    col.distinct = Object.keys(freq).length;
    col.distinctRate = col.filled ? col.distinct / col.filled : 0;
    col.freq = freq;
    col.normGroups = normFreq;

    var top = Object.keys(freq).map(function (v) { return [v, freq[v]]; })
      .sort(function (a, b) { return b[1] - a[1]; });
    col.topValues = top.slice(0, 12);

    /* -- décision de type ---------------------------------------------- */
    var rNum = nNum / f, rDate = (nDate + nDateInvalid) / f, rBool = nBool / f;
    var pureDigits = nonEmpty.length && nonEmpty.every(function (s) { return /^\d+$/.test(s.trim()); });

    var type;
    if (col.filled === 0) type = 'empty';
    else if (rDate >= 0.7 && (!pureDigits || RE.dateName.test(name))) type = 'date';
    else if (rBool >= 0.9 && col.distinct <= 3) type = 'boolean';
    else if (rNum >= 0.7) type = 'number';
    else if (nEmail / f >= 0.5 || (RE.emailish.test(name) || /mail/i.test(name)) && (nEmail + nEmailish) / f >= 0.5) type = 'email';
    else if (nUrl / f >= 0.7) type = 'url';
    else if (col.distinct <= Math.max(25, col.filled * 0.05) && col.distinct > 0) type = 'category';
    else type = 'text';

    /* Un identifiant reste un identifiant même s'il est numérique — mais un
       nom en « code_… » ne suffit pas : il faut une cardinalité élevée,
       sinon « code_statut » (6 valeurs) serait pris pour une clé.        */
    var looksUnique = col.distinctRate > 0.92 && col.filled > 8;
    var namedId = RE.idName.test(name) && col.distinct > Math.max(12, col.filled * 0.5);
    if (namedId || (looksUnique && (type === 'text' || type === 'number' && RE.idName.test(name)))) {
      col.isId = true;
      if (type === 'number' || type === 'text') type = 'id';
    }

    col.type = type;
    col.numMatch = rNum; col.dateMatch = rDate;
    col.invalidDates = nDateInvalid;
    col.emailInvalid = type === 'email' ? nEmailish : 0;

    /* -- sémantique (d'après le nom + les valeurs) ---------------------- */
    col.isPercent = RE.pctName.test(name) ||
      (nonEmpty.length > 0 && nonEmpty.filter(function (s) { return /%\s*$/.test(s); }).length / f > 0.7);
    col.isAmount = type === 'number' && RE.amountName.test(name);
    col.isQuantity = type === 'number' && RE.qtyName.test(name);
    col.isDateLike = type === 'date';
    col.isCategorical = type === 'category' || type === 'boolean' ||
      (type === 'number' && col.distinct <= 12 && RE.statusName.test(name));

    /* -- valeurs qui ne respectent pas le type dominant ----------------- */
    col.mismatches = [];
    if (type === 'number') {
      for (var a = 0; a < nonEmpty.length; a++) {
        if (toNumber(nonEmpty[a]) !== toNumber(nonEmpty[a])) {
          if (col.mismatches.length < 200) col.mismatches.push({ row: nonEmptyIdx[a], value: nonEmpty[a] });
        }
      }
    } else if (type === 'date') {
      for (var b = 0; b < nonEmpty.length; b++) {
        var d2 = toDate(nonEmpty[b], col.dateOrder);
        if (!d2 || d2.invalid) {
          if (col.mismatches.length < 200) col.mismatches.push({ row: nonEmptyIdx[b], value: nonEmpty[b] });
        }
      }
    } else if (type === 'email') {
      for (var c = 0; c < nonEmpty.length; c++) {
        if (!RE.email.test(nonEmpty[c])) {
          if (col.mismatches.length < 200) col.mismatches.push({ row: nonEmptyIdx[c], value: nonEmpty[c] });
        }
      }
    }

    /* -- statistiques --------------------------------------------------- */
    if (type === 'number' && nums.length) {
      col.stats = numericStats(nums);
      col.nums = nums; col.numIdx = numIdx;
    }
    if (type === 'date' && dates.length) {
      var ts = dates.map(function (d) { return d.ts; }).sort(function (x, y) { return x - y; });
      col.dates = dates; col.dateIdx = dateIdx;
      /* Plage « utile » = hors dates futures, pour que quelques valeurs
         erronées ne fassent pas croire à un historique de trois ans.   */
      var horizon = Date.now() + 86400000;
      var valid = ts.filter(function (t) { return t <= horizon; });
      if (!valid.length) valid = ts;
      col.dateStats = {
        min: ts[0], max: ts[ts.length - 1], n: ts.length,
        spanDays: Math.round((ts[ts.length - 1] - ts[0]) / 86400000),
        validMin: valid[0], validMax: valid[valid.length - 1],
        validSpanDays: Math.round((valid[valid.length - 1] - valid[0]) / 86400000),
        excluded: ts.length - valid.length,
        hasTime: dates.some(function (d) { return d.hasTime; }),
      };
    }
    return col;
  }

  function profile(parsed) {
    var cols = [];
    for (var c = 0; c < parsed.headers.length; c++) {
      var raw = new Array(parsed.rows.length);
      for (var r = 0; r < parsed.rows.length; r++) raw[r] = parsed.rows[r][c];
      cols.push(profileColumn(parsed.headers[c], c, raw));
    }
    return cols;
  }

  var TYPE_LABEL = {
    number: 'Numérique', date: 'Date', boolean: 'Booléen', category: 'Catégorie',
    text: 'Texte', id: 'Identifiant', email: 'E-mail', url: 'URL', empty: 'Vide',
  };

  global.Profiler = {
    profile: profile, profileColumn: profileColumn,
    toNumber: toNumber, toDate: toDate, norm: norm, quantile: quantile,
    numericStats: numericStats, isMissingToken: isMissingToken,
    TYPE_LABEL: TYPE_LABEL, RE: RE,
  };
})(window);
