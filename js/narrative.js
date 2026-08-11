/* =============================================================
   narrative.js — Rédaction automatique du résumé et des
   recommandations. Génération par gabarits + règles, SANS modèle
   de langage : la sortie est déterministe et vérifiable.
   ============================================================= */
(function (global) {
  'use strict';

  var A = global.Analyzer;
  var nfmt = A.nfmt, pct = A.pct;

  function fdate(ts) {
    var d = new Date(ts);
    return String(d.getUTCDate()).padStart(2, '0') + '/' +
      String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear();
  }
  function list(arr) {
    if (arr.length === 1) return arr[0];
    return arr.slice(0, -1).join(', ') + ' et ' + arr[arr.length - 1];
  }

  function write(report) {
    var m = report.meta, c = report.counts, paras = [];
    var total = report.issues.length;
    var blocking = c.critique + c.eleve;

    /* ---------------------------------------------------- 1. cadrage */
    var p1 = 'Le fichier contient ' + nfmt(m.rows) + ' lignes réparties sur ' + m.cols +
      ' colonnes, soit ' + nfmt(m.cells) + ' cellules dont ' + pct(m.completeness) + ' sont renseignées.';
    var dc = report.primary.dateCol;
    if (dc && dc.dateStats) {
      p1 += ' Les données couvrent ' + dc.dateStats.validSpanDays + ' jours, du ' +
        fdate(dc.dateStats.validMin) + ' au ' + fdate(dc.dateStats.validMax) + ' (colonne « ' + dc.name + ' »)' +
        (dc.dateStats.excluded ? ', ' + dc.dateStats.excluded + ' date(s) postérieure(s) à aujourd\'hui étant écartée(s) de la période' : '') + '.';
    }
    var typed = {};
    report.columns.forEach(function (col) { typed[col.type] = (typed[col.type] || 0) + 1; });
    var typeBits = Object.keys(typed).map(function (t) {
      return typed[t] + ' ' + (global.Profiler.TYPE_LABEL[t] || t).toLowerCase() + (typed[t] > 1 ? 's' : '');
    });
    p1 += ' Typage automatique : ' + list(typeBits) + '.';
    paras.push(p1);

    /* ------------------------------------------- 2. verdict anomalies */
    var p2;
    if (total === 0) {
      p2 = 'Aucune anomalie n\'a été détectée par les 23 contrôles appliqués : structure homogène, ' +
        'aucun doublon, aucune valeur hors norme. Le fichier est directement exploitable.';
    } else {
      var bits = [];
      if (c.critique) bits.push(c.critique + ' critique' + (c.critique > 1 ? 's' : ''));
      if (c.eleve) bits.push(c.eleve + ' de gravité élevée');
      if (c.moyen) bits.push(c.moyen + ' de gravité moyenne');
      if (c.faible) bits.push(c.faible + ' mineure' + (c.faible > 1 ? 's' : ''));
      p2 = total + ' anomalie' + (total > 1 ? 's ont' : ' a') + ' été détectée' + (total > 1 ? 's' : '') +
        ' : ' + list(bits) + '. ';
      var worst = report.issues.slice(0, 3);
      p2 += (worst.length > 1 ? 'Les points les plus structurants sont' : 'Le point le plus structurant est') + ' : ' +
        list(worst.map(function (is) {
          return is.title.toLowerCase() + (is.column ? ' sur « ' + is.column + ' »' : '') +
            ' (' + nfmt(is.count) + (is.rate ? ', ' + pct(is.rate) : '') + ')';
        })) + '.';
      if (blocking === 0) {
        p2 += ' Aucune anomalie bloquante : les écarts relevés relèvent de l\'hygiène de données.';
      } else {
        p2 += ' ' + blocking + ' anomalie' + (blocking > 1 ? 's sont' : ' est') +
          ' à traiter avant toute exploitation décisionnelle des chiffres.';
      }
    }
    paras.push(p2);

    /* ------------------------------------------------ 3. lecture métier */
    var mc = report.primary.measureCol;
    if (mc && mc.stats) {
      var s = mc.stats;
      var skew = s.mean !== 0 ? (s.mean - s.med) / (Math.abs(s.mean) || 1) : 0;
      var isRate = report.timeseries && report.timeseries.mode === 'avg';
      var p3 = isRate
        ? 'Sur l\'indicateur principal « ' + mc.name + ' », la moyenne s\'établit à ' + nfmt(s.mean) +
          ' pour une médiane de ' + nfmt(s.med) + ', avec un maximum observé à ' + nfmt(s.max) + '.'
        : 'Sur l\'indicateur principal « ' + mc.name + ' », le cumul atteint ' + nfmt(s.sum) +
          ' pour une moyenne de ' + nfmt(s.mean) + ' et une médiane de ' + nfmt(s.med) + '.';
      if (Math.abs(skew) > 0.15) {
        p3 += ' L\'écart entre moyenne et médiane (' + nfmt(Math.abs(s.mean - s.med)) + ') indique une distribution ' +
          (skew > 0 ? 'tirée vers le haut par quelques valeurs très élevées' : 'tirée vers le bas par quelques valeurs très faibles') +
          ' : la moyenne est ici un mauvais résumé.';
      }
      var outIssue = report.issues.filter(function (i) { return i.rule === 'aberrant' && i.column === mc.name; })[0];
      if (outIssue) {
        p3 += ' ' + nfmt(outIssue.count) + ' valeur' + (outIssue.count > 1 ? 's sont' : ' est') +
          ' statistiquement aberrante' + (outIssue.count > 1 ? 's' : '') + ' et tire' + (outIssue.count > 1 ? 'nt' : '') +
          (isRate ? ' la moyenne vers le haut.' : ' directement ce cumul.');
      }
      paras.push(p3);
    }

    var tc = report.topCategories;
    if (tc && tc.items.length > 1) {
      var first = tc.items[0], last = tc.items[tc.items.length - 1];
      var p4;
      if (tc.avg) {
        /* Une moyenne ne se répartit pas en parts : on compare les extrêmes. */
        p4 = 'Par « ' + tc.column + ' », l\'écart le plus net porte sur ' + first.label +
          ' (' + nfmt(first.value) + ' en moyenne) contre ' + last.label + ' (' + nfmt(last.value) +
          '), soit un rapport de ' + nfmt(last.value ? first.value / last.value : 0) + '× sur ' +
          tc.total + ' valeurs distinctes.';
      } else {
        var sum = tc.items.reduce(function (a, i) { return a + i.value; }, 0);
        var share = sum ? first.value / sum : 0;
        p4 = 'La répartition par « ' + tc.column + ' » est ' + (share > 0.5 ? 'très concentrée' :
          share > 0.3 ? 'concentrée' : 'relativement équilibrée') + ' : ' + first.label +
          ' représente à elle seule ' + pct(share) + ' de ' + (tc.useSum ? tc.measure.toLowerCase() : 'l\'ensemble des lignes') +
          ', sur ' + tc.total + ' valeurs distinctes.';
      }
      var caseIssue = report.issues.filter(function (i) { return i.rule === 'casse' && i.column === tc.column; })[0];
      if (caseIssue) {
        p4 += ' Attention : cette colonne comporte des libellés en double orthographe, ce classement est donc' +
          ' à retraiter avant publication.';
      }
      paras.push(p4);
    }

    /* --------------------------------------------------- 4. temporalité */
    var ts = report.timeseries;
    if (ts && ts.points.length >= 8) {
      var p5 = 'Dans le temps, « ' + ts.measureName + ' » se situe autour de ' + nfmt(ts.median) +
        ' par ' + ts.unitLabel + '.';
      if (ts.anomalies.length) {
        var sorted = ts.anomalies.slice().sort(function (a, b) { return b.z - a.z; }).slice(0, 3);
        p5 += ' ' + A.plural(ts.anomalies.length, 'période') + ' sort' + (ts.anomalies.length > 1 ? 'ent' : '') +
          ' du régime normal : ' + list(sorted.map(function (a) {
            return a.label + ' (' + nfmt(a.value) + ', ' + (a.value > ts.median ? 'pic' : 'chute') + ')';
          })) + '.';
      } else if (ts.sparse) {
        p5 += ' La série est trop peu dense (' + nfmt(ts.medianCount) + ' ligne(s) par ' + ts.unitLabel +
          ' en médiane) pour que la détection de pics soit fiable : elle n\'a pas été appliquée ici.';
      } else {
        p5 += ' Aucun pic ni décrochage significatif n\'a été relevé sur la période.';
      }
      if (ts.drift !== null && Math.abs(ts.drift) > 0.3) {
        p5 += ' Le dernier quart de la période évolue de ' + (ts.drift > 0 ? '+' : '') +
          nfmt(ts.drift * 100) + ' % par rapport au reste, ce qui peut aussi traduire un export incomplet.';
      }
      if (ts.gaps > 0) {
        p5 += ' ' + A.plural(ts.gaps, ts.unitLabel) + ' ' + (ts.gaps > 1 ? 'sont' : 'est') +
          ' totalement absent' + (ts.gaps > 1 ? 's' : '') + ' du fichier.';
      }
      paras.push(p5);
    }

    /* ------------------------------------------------------ 5. conclusion */
    var verdict;
    if (report.score >= 90) verdict = 'Qualité globale ' + report.grade.toLowerCase() + ' (' + report.score + '/100) : le jeu de données peut alimenter un reporting en l\'état, sous réserve des points mineurs listés ci-dessous.';
    else if (report.score >= 75) verdict = 'Qualité globale ' + report.grade.toLowerCase() + ' (' + report.score + '/100) : exploitable après un nettoyage léger, principalement sur la complétude et l\'harmonisation des libellés.';
    else if (report.score >= 55) verdict = 'Qualité globale ' + report.grade.toLowerCase() + ' (' + report.score + '/100) : un nettoyage est nécessaire avant de communiquer des chiffres issus de ce fichier.';
    else verdict = 'Qualité globale ' + report.grade.toLowerCase() + ' (' + report.score + '/100) : les anomalies relevées remettent en cause la fiabilité des agrégats. Une reprise à la source est recommandée.';
    paras.push(verdict);

    /* ------------------------------------------------- recommandations */
    var byRule = Object.create(null), order = [];
    report.issues.forEach(function (is) {
      var g = byRule[is.rule];
      if (!g) { g = byRule[is.rule] = { rule: is.rule, severity: is.severity, reco: is.reco, cols: [], count: 0 }; order.push(g); }
      if (A.SEV_ORDER[is.severity] < A.SEV_ORDER[g.severity]) g.severity = is.severity;
      if (is.column && g.cols.indexOf(is.column) === -1) g.cols.push(is.column);
      g.count += is.count || 0;
    });
    order.sort(function (a, b) { return A.SEV_ORDER[a.severity] - A.SEV_ORDER[b.severity] || b.count - a.count; });

    var recos = order.filter(function (g) { return g.reco; }).slice(0, 8).map(function (g, i) {
      return {
        rank: i + 1, severity: g.severity, text: g.reco,
        scope: g.cols.length ? (g.cols.length > 3 ? g.cols.slice(0, 3).join(', ') + ' +' + (g.cols.length - 3) : g.cols.join(', ')) : 'Fichier entier',
      };
    });

    var headline = total === 0
      ? 'Fichier sain : aucune anomalie détectée sur ' + nfmt(m.rows) + ' lignes.'
      : (blocking > 0
        ? blocking + ' anomalie' + (blocking > 1 ? 's' : '') + ' bloquante' + (blocking > 1 ? 's' : '') +
          ' sur ' + total + ' détectée' + (total > 1 ? 's' : '') + ' — score de qualité ' + report.score + '/100.'
        : total + ' anomalie' + (total > 1 ? 's' : '') + ' mineure' + (total > 1 ? 's' : '') +
          ' détectée' + (total > 1 ? 's' : '') + ' — score de qualité ' + report.score + '/100.');

    return { headline: headline, paragraphs: paras, recommendations: recos };
  }

  global.Narrative = { write: write };
})(window);
