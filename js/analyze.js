/* =============================================================
   analyze.js — Moteur de règles : anomalies, gravité, KPI,
   séries temporelles. Déterministe, exécuté dans le navigateur.
   ============================================================= */
(function (global) {
  'use strict';

  var P = global.Profiler;
  var SEV = { critique: 0, eleve: 1, moyen: 2, faible: 3 };
  var SEV_LABEL = { critique: 'Critique', eleve: 'Élevé', moyen: 'Moyen', faible: 'Faible' };
  var WEIGHT = { critique: 15, eleve: 8, moyen: 3.5, faible: 1 };
  var MOJIBAKE = /Ã©|Ã¨|Ã |Ã§|Ã»|Ã´|Ã¹|Ã®|â€™|â€œ|Â°|�/;

  function pct(x) { return (x * 100).toFixed(x < 0.01 && x > 0 ? 2 : 1).replace('.', ',') + ' %'; }
  function nfmt(n) {
    if (!isFinite(n)) return '—';
    var abs = Math.abs(n);
    var d = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 1 ? 2 : 4;
    return n.toLocaleString('fr-FR', { maximumFractionDigits: d });
  }
  function plural(n, s, p) { return n + ' ' + (n > 1 ? (p || s + 's') : s); }

  /* ------------------------------------------------------------ analyse */
  function analyze(parsed, cols) {
    var rowCount = parsed.rows.length;
    var issues = [];
    var seq = 0;

    function lineOf(r) { return (parsed.lineOf && parsed.lineOf[r]) || r + 2; }
    function add(o) {
      o.id = 'iss-' + (++seq);
      o.examples = (o.examples || []).slice(0, 6);
      o.rows = o.rows || [];
      issues.push(o);
      return o;
    }
    function ex(rowIdx, value) {
      return { line: lineOf(rowIdx), row: rowIdx, value: value };
    }

    /* -- R1 · lignes malformées ---------------------------------------- */
    if (parsed.malformedCount > 0) {
      var mRate = parsed.malformedCount / Math.max(1, rowCount);
      add({
        rule: 'structure', severity: mRate > 0.01 ? 'critique' : 'eleve',
        title: 'Lignes au format incorrect',
        column: null, count: parsed.malformedCount, rate: mRate,
        detail: plural(parsed.malformedCount, 'ligne') + ' n\'ont pas le même nombre de colonnes que l\'en-tête (' +
          parsed.headers.length + '). Elles ont été complétées ou tronquées pour permettre l\'analyse.',
        examples: parsed.malformed.slice(0, 6).map(function (m) {
          return { line: m.line, value: m.got + ' champs au lieu de ' + m.expected };
        }),
        reco: 'Vérifier l\'export source : séparateur présent dans un champ non protégé par des guillemets, ou retour à la ligne dans une cellule.',
      });
    }

    /* -- R2 · fichier tronqué ------------------------------------------ */
    if (parsed.truncated) {
      add({
        rule: 'troncature', severity: 'moyen', title: 'Fichier tronqué pour l\'analyse',
        column: null, count: rowCount, rate: 0,
        detail: 'Le fichier dépasse la limite de traitement. Seules les ' + nfmt(rowCount) +
          ' premières lignes ont été analysées.',
        reco: 'Découper le fichier ou traiter le volume complet côté serveur.',
      });
    }

    /* -- R3 · lignes dupliquées ---------------------------------------- */
    (function () {
      var seen = Object.create(null), dupRows = [], firstOf = Object.create(null);
      for (var r = 0; r < rowCount; r++) {
        var key = parsed.rows[r].join('');
        if (seen[key]) { dupRows.push(r); }
        else { seen[key] = 1; firstOf[key] = r; }
      }
      if (dupRows.length) {
        var rate = dupRows.length / rowCount;
        add({
          rule: 'doublons', severity: rate > 0.05 ? 'eleve' : rate > 0.005 ? 'moyen' : 'faible',
          title: 'Lignes strictement identiques',
          column: null, count: dupRows.length, rate: rate,
          detail: plural(dupRows.length, 'ligne') + ' ' + (dupRows.length > 1 ? 'sont des copies exactes' : 'est une copie exacte') +
            ' d\'une ligne précédente (' + pct(rate) + ' du fichier). Risque de double comptage dans tous les totaux.',
          examples: dupRows.slice(0, 6).map(function (r2) {
            return ex(r2, parsed.rows[r2].slice(0, 3).join(' · ') + '…');
          }),
          rows: dupRows,
          reco: 'Dédupliquer avant tout calcul d\'agrégat, puis identifier la cause côté export (double envoi, jointure trop large).',
        });
      }
    })();

    /* -- Parcours des colonnes ------------------------------------------ */
    cols.forEach(function (col) {
      var name = col.name;

      /* R4 · colonne entièrement vide */
      if (col.filled === 0) {
        add({
          rule: 'colonne_vide', severity: 'moyen', title: 'Colonne entièrement vide',
          column: name, count: rowCount, rate: 1,
          detail: 'La colonne « ' + name + ' » ne contient aucune valeur exploitable.',
          reco: 'Supprimer la colonne de l\'export ou corriger le mapping qui l\'alimente.',
        });
        return;
      }

      /* R5 · valeurs manquantes */
      if (col.emptyRate > 0.005) {
        var sev = col.emptyRate > 0.5 ? 'critique' : col.emptyRate > 0.2 ? 'eleve' :
          col.emptyRate > 0.05 ? 'moyen' : 'faible';
        var missRows = [];
        for (var i = 0; i < col.clean.length && missRows.length < 2000; i++) {
          var v = col.clean[i];
          if (v === '' || P.isMissingToken(v)) missRows.push(i);
        }
        add({
          rule: 'manquant', severity: sev, title: 'Valeurs manquantes',
          column: name, count: col.empty, rate: col.emptyRate,
          detail: plural(col.empty, 'valeur') + ' manquante' + (col.empty > 1 ? 's' : '') + ' sur ' +
            nfmt(col.total) + ' (' + pct(col.emptyRate) + ')' +
            (col.missingTokens ? ', dont ' + col.missingTokens + ' marqueur(s) textuel(s) type « N/A ».' : '.'),
          examples: missRows.slice(0, 6).map(function (r) { return ex(r, '(vide)'); }),
          rows: missRows,
          reco: col.emptyRate > 0.2
            ? 'Colonne trop incomplète pour être utilisée telle quelle : rendre le champ obligatoire à la source ou l\'exclure des analyses.'
            : 'Définir une règle de remplissage par défaut et contrôler la saisie à la source.',
        });
      }

      /* R6 · espaces superflus */
      if (col.whitespace > 0) {
        add({
          rule: 'espaces', severity: 'faible', title: 'Espaces en début ou fin de valeur',
          column: name, count: col.whitespace, rate: col.whitespace / col.total,
          detail: plural(col.whitespace, 'valeur') + ' comporte' + (col.whitespace > 1 ? 'nt' : '') +
            ' des espaces superflus, ce qui crée des doublons invisibles lors des regroupements.',
          reco: 'Appliquer un TRIM systématique à l\'import.',
        });
      }

      /* R7 · colonne constante */
      if (col.distinct === 1 && col.filled > 3) {
        add({
          rule: 'constante', severity: 'faible', title: 'Colonne constante',
          column: name, count: col.filled, rate: 1,
          detail: 'Toutes les lignes portent la même valeur : « ' + col.topValues[0][0] + ' ». Aucun pouvoir discriminant.',
          reco: 'Écarter la colonne des analyses ou vérifier que le filtre d\'export n\'est pas trop restrictif.',
        });
      }

      /* R8 · casse / accents incohérents dans les catégories */
      if (col.type === 'category' || col.type === 'text' || col.type === 'boolean') {
        var variants = [];
        Object.keys(col.normGroups).forEach(function (k) {
          var uniq = [];
          col.normGroups[k].forEach(function (v) { if (uniq.indexOf(v) === -1) uniq.push(v); });
          if (uniq.length > 1) variants.push({ key: k, forms: uniq });
        });
        if (variants.length) {
          var affected = variants.reduce(function (a, g) {
            return a + g.forms.reduce(function (b, f) { return b + col.freq[f]; }, 0);
          }, 0);
          var maxForms = variants.reduce(function (a, g) { return Math.max(a, g.forms.length); }, 0);
          /* On pointe les lignes portant une variante minoritaire, pour que
             l'aperçu du fichier les mette en évidence.                    */
          var oddForms = Object.create(null);
          variants.forEach(function (g) {
            var main = g.forms.slice().sort(function (a, b) { return col.freq[b] - col.freq[a]; })[0];
            g.forms.forEach(function (f) { if (f !== main) oddForms[f] = 1; });
          });
          var caseRows = [];
          for (var ci = 0; ci < col.clean.length && caseRows.length < 2000; ci++) {
            if (oddForms[col.clean[ci]]) caseRows.push(ci);
          }
          add({
            rows: caseRows,
            rule: 'casse', severity: variants.length > 2 || maxForms > 2 ? 'moyen' : 'faible',
            title: 'Libellés incohérents (casse, accents, espaces)',
            column: name, count: affected, rate: affected / col.total,
            detail: plural(variants.length, 'groupe') + ' de valeurs désignent la même chose sous plusieurs orthographes. ' +
              'Les regroupements et les totaux par catégorie sont faussés.',
            examples: variants.slice(0, 6).map(function (g) {
              return { line: null, value: g.forms.map(function (f) { return '« ' + f + ' »'; }).join(' = ') };
            }),
            reco: 'Normaliser les libellés (minuscules + suppression des accents) ou passer par un référentiel fermé.',
          });
        }
      }

      /* R9 · types mixtes / formats invalides */
      if (col.mismatches.length) {
        var mr = col.mismatches.length / col.filled;
        var titleMap = {
          number: 'Valeurs non numériques dans une colonne numérique',
          date: 'Dates invalides ou format non reconnu',
          email: 'Adresses e-mail invalides',
        };
        add({
          rule: 'format', severity: mr > 0.15 ? 'critique' : 'eleve',
          title: titleMap[col.type] || 'Valeurs au format inattendu',
          column: name, count: col.mismatches.length, rate: mr,
          detail: plural(col.mismatches.length, 'valeur') + ' ne respecte' + (col.mismatches.length > 1 ? 'nt' : '') +
            ' pas le format dominant de la colonne (' + (P.TYPE_LABEL[col.type] || col.type).toLowerCase() +
            '). Ces lignes seront ignorées ou provoqueront une erreur dans les traitements en aval.',
          examples: col.mismatches.slice(0, 6).map(function (m) { return ex(m.row, m.value); }),
          rows: col.mismatches.map(function (m) { return m.row; }),
          reco: 'Typer la colonne à la source et rejeter les valeurs non conformes plutôt que de les laisser passer.',
        });
      }

      /* R10 · format de date ambigu */
      if (col.type === 'date' && col.dateAmbiguous) {
        add({
          rule: 'date_ambigue', severity: col.dateConflict ? 'eleve' : 'moyen',
          title: 'Format de date ambigu',
          column: name, count: col.filled, rate: 1,
          detail: col.dateConflict
            ? 'La colonne mélange des dates jour/mois et mois/jour : certaines lignes sont forcément mal interprétées.'
            : 'Impossible de trancher entre JJ/MM/AAAA et MM/JJ/AAAA (aucun jour supérieur à 12). La convention française a été appliquée.',
          reco: 'Exporter les dates au format ISO 8601 (AAAA-MM-JJ) pour lever toute ambiguïté.',
        });
      }

      /* R11 · dates futures / hors plage */
      if (col.type === 'date' && col.dates) {
        var now = Date.now(), future = [], ancient = [];
        for (var d = 0; d < col.dates.length; d++) {
          if (col.dates[d].ts > now + 86400000) future.push(d);
          else if (col.dates[d].y < 1990) ancient.push(d);
        }
        if (future.length) {
          add({
            rule: 'date_future', severity: future.length / col.filled > 0.05 ? 'eleve' : 'moyen',
            title: 'Dates dans le futur',
            column: name, count: future.length, rate: future.length / col.filled,
            detail: plural(future.length, 'date') + ' postérieure' + (future.length > 1 ? 's' : '') +
              ' à aujourd\'hui. Souvent le signe d\'une erreur de saisie ou d\'un décalage de fuseau horaire.',
            examples: future.slice(0, 6).map(function (d2) {
              return ex(col.dateIdx[d2], col.values[col.dateIdx[d2]]);
            }),
            rows: future.map(function (d2) { return col.dateIdx[d2]; }),
            reco: 'Ajouter un contrôle « date ≤ aujourd\'hui » à la saisie, sauf si les dates prévisionnelles sont attendues.',
          });
        }
        if (ancient.length) {
          add({
            rule: 'date_ancienne', severity: 'faible', title: 'Dates anormalement anciennes',
            column: name, count: ancient.length, rate: ancient.length / col.filled,
            detail: plural(ancient.length, 'date') + ' antérieure' + (ancient.length > 1 ? 's' : '') + ' à 1990.',
            examples: ancient.slice(0, 6).map(function (d3) {
              return ex(col.dateIdx[d3], col.values[col.dateIdx[d3]]);
            }),
            reco: 'Vérifier les valeurs par défaut du système source (1900-01-01, 1970-01-01…).',
          });
        }
      }

      /* R12 · doublons d'identifiant.
         Uniquement sur une colonne quasi unique : « id_utilisateur » dans un
         journal d'accès est une clé étrangère, ses répétitions sont normales
         et les signaler serait un faux positif de gravité critique.        */
      if ((col.isId || col.type === 'id') && col.distinctRate >= 0.9) {
        var dupIds = [], dupRows2 = [], dupSet = Object.create(null);
        Object.keys(col.freq).forEach(function (v) { if (col.freq[v] > 1) { dupIds.push(v); dupSet[v] = 1; } });
        if (dupIds.length) {
          for (var q = 0; q < col.clean.length && dupRows2.length < 2000; q++) {
            if (dupSet[col.clean[q]]) dupRows2.push(q);
          }
          add({
            rule: 'id_duplique', severity: 'critique', title: 'Identifiant dupliqué',
            column: name, count: dupIds.length, rate: dupIds.length / Math.max(1, col.distinct),
            detail: plural(dupIds.length, 'identifiant') + ' apparaî' + (dupIds.length > 1 ? 'ssent' : 't') +
              ' plusieurs fois dans « ' + name + ' », qui devrait être unique. Les jointures sur cette clé vont dupliquer des lignes.',
            examples: dupIds.slice(0, 6).map(function (v) {
              return { line: null, value: v + ' × ' + col.freq[v] };
            }),
            rows: dupRows2,
            reco: 'Poser une contrainte d\'unicité sur la clé et arbitrer les doublons (dernière version gagnante ou fusion).',
          });
        }
      }

      /* R13 · cardinalité anormale pour une colonne de type catégorie */
      if (P.RE.statusName.test(name) && col.distinctRate > 0.9 && col.filled > 20 && !col.isId) {
        add({
          rule: 'cardinalite', severity: 'faible', title: 'Cardinalité anormalement élevée',
          column: name, count: col.distinct, rate: col.distinctRate,
          detail: 'La colonne « ' + name + ' » ressemble à une catégorie mais contient ' + nfmt(col.distinct) +
            ' valeurs distinctes pour ' + nfmt(col.filled) + ' lignes (' + pct(col.distinctRate) + ' d\'unicité).',
          reco: 'Vérifier qu\'il s\'agit bien d\'une dimension et non d\'un champ libre.',
        });
      }

      /* R14 · encodage suspect */
      var moji = 0, mojiEx = [];
      for (var e = 0; e < col.values.length; e++) {
        if (col.values[e] && MOJIBAKE.test(col.values[e])) {
          moji++;
          if (mojiEx.length < 6) mojiEx.push(ex(e, col.values[e]));
        }
      }
      if (moji) {
        add({
          rule: 'encodage', severity: 'moyen', title: 'Caractères mal encodés',
          column: name, count: moji, rate: moji / col.total,
          detail: plural(moji, 'valeur') + ' contient' + (moji > 1 ? 'nent' : '') +
            ' des séquences typiques d\'un problème d\'encodage (UTF-8 lu comme Latin-1).',
          examples: mojiEx,
          reco: 'Réexporter le fichier en UTF-8 et déclarer l\'encodage à l\'import.',
        });
      }

      /* ---- Règles numériques ------------------------------------------- */
      if (col.type === 'number' && col.stats) {
        var s = col.stats;

        /* R15 · valeurs négatives impossibles */
        if (s.negatives > 0 && (col.isAmount || col.isQuantity || col.isPercent)) {
          var negRows = [];
          for (var n1 = 0; n1 < col.nums.length && negRows.length < 2000; n1++) {
            if (col.nums[n1] < 0) negRows.push(col.numIdx[n1]);
          }
          add({
            rule: 'negatif', severity: 'eleve', title: 'Valeurs négatives inattendues',
            column: name, count: s.negatives, rate: s.negatives / s.n,
            detail: plural(s.negatives, 'valeur') + ' négative' + (s.negatives > 1 ? 's' : '') + ' dans « ' + name +
              ' », qui devrait rester positif (minimum observé : ' + nfmt(s.min) + ').',
            examples: negRows.slice(0, 6).map(function (r3) { return ex(r3, col.values[r3]); }),
            rows: negRows,
            reco: 'Séparer le signe du montant (colonne sens débit/crédit) ou corriger les avoirs saisis en négatif.',
          });
        }

        /* R16 · pourcentage hors bornes */
        if (col.isPercent) {
          var oob = [];
          for (var n2 = 0; n2 < col.nums.length; n2++) {
            var vv = col.nums[n2];
            if (vv < 0 || vv > 100) oob.push(col.numIdx[n2]);
          }
          if (oob.length) {
            add({
              rule: 'hors_borne', severity: 'eleve', title: 'Pourcentages hors de l\'intervalle 0–100',
              column: name, count: oob.length, rate: oob.length / s.n,
              detail: plural(oob.length, 'valeur') + ' sort' + (oob.length > 1 ? 'ent' : '') +
                ' de l\'intervalle attendu pour un pourcentage (max observé : ' + nfmt(s.max) + ').',
              examples: oob.slice(0, 6).map(function (r4) { return ex(r4, col.values[r4]); }),
              rows: oob,
              reco: 'Contrôler l\'unité : ratio (0–1) et pourcentage (0–100) sont probablement mélangés.',
            });
          }
        }

        /* R17 · valeurs aberrantes (z robuste sur la MAD).
           On exige une vraie diversité de valeurs : sur une colonne à faible
           cardinalité (quantité de 1 à 9, note de 1 à 5…), l'écart médian est
           minuscule et tout le haut de la plage serait signalé à tort.     */
        if (s.n >= 12 && col.distinct >= 15) {
          var scale = s.mad > 0 ? 1.4826 * s.mad : s.sd;
          if (scale > 0) {
            var out = [], extreme = 0, maxZ = 0;
            for (var n3 = 0; n3 < col.nums.length; n3++) {
              var z = Math.abs(col.nums[n3] - s.med) / scale;
              if (z > 3.5) {
                out.push({ row: col.numIdx[n3], v: col.nums[n3], z: z });
                if (z > 10) extreme++;
                if (z > maxZ) maxZ = z;
              }
            }
            if (out.length && out.length / s.n < 0.25) {
              out.sort(function (a, b) { return b.z - a.z; });
              add({
                rule: 'aberrant', severity: extreme > 0 ? 'eleve' : 'moyen',
                title: 'Valeurs aberrantes',
                column: name, count: out.length, rate: out.length / s.n,
                detail: plural(out.length, 'valeur') + ' s\'écarte' + (out.length > 1 ? 'nt' : '') +
                  ' fortement de la distribution (médiane ' + nfmt(s.med) + ', écart robuste ' + nfmt(scale) +
                  '). La plus extrême vaut ' + nfmt(out[0].v) + ', soit ' + nfmt(out[0].z) + '× l\'écart médian.',
                examples: out.slice(0, 6).map(function (o) { return ex(o.row, nfmt(o.v)); }),
                rows: out.map(function (o) { return o.row; }),
                reco: 'Isoler ces lignes avant de calculer une moyenne : les remonter au métier, ou basculer sur la médiane.',
              });
            }
          }
        }

        /* R18 · zéros massifs sur un montant */
        if (col.isAmount && s.zeros / s.n > 0.2) {
          add({
            rule: 'zeros', severity: 'moyen', title: 'Proportion élevée de zéros',
            column: name, count: s.zeros, rate: s.zeros / s.n,
            detail: pct(s.zeros / s.n) + ' des valeurs de « ' + name + ' » valent exactement 0, ' +
              'ce qui écrase les moyennes.',
            reco: 'Distinguer « zéro réel » et « valeur non renseignée » : un montant inconnu ne doit pas valoir 0.',
          });
        }
      }
    });

    /* -- Séries temporelles --------------------------------------------- */
    var primary = pickPrimary(cols);
    var ts = primary.dateCol ? buildTimeseries(primary, cols, rowCount) : null;

    if (ts && ts.points.length >= 8) {
      /* R19 · pics et chutes */
      if (ts.anomalies.length) {
        var worst = ts.anomalies.slice().sort(function (a, b) { return b.z - a.z; })[0];
        add({
          rule: 'variation', severity: worst.z > 6 ? 'eleve' : 'moyen',
          title: 'Variations inhabituelles dans le temps',
          column: ts.measureName, count: ts.anomalies.length, rate: ts.anomalies.length / ts.points.length,
          detail: plural(ts.anomalies.length, 'période') + ' s\'écarte' + (ts.anomalies.length > 1 ? 'nt' : '') +
            ' nettement du régime habituel de « ' + ts.measureName + ' ». Le plus marqué : ' +
            worst.label + ' à ' + nfmt(worst.value) + ' contre ' + nfmt(ts.median) + ' en médiane (' +
            (worst.value > ts.median ? '+' : '') + nfmt((worst.value / (ts.median || 1) - 1) * 100) + ' %).',
          examples: ts.anomalies.slice(0, 6).map(function (a) {
            return { line: null, value: a.label + ' → ' + nfmt(a.value) + ' (' + (a.value > ts.median ? 'pic' : 'chute') + ')' };
          }),
          reco: 'Rapprocher ces dates des opérations commerciales, incidents techniques ou reprises de données avant de conclure.',
        });
      }
      /* R20 · périodes manquantes (un week-end vide n'est pas une alerte) */
      if (ts.gaps > 0) {
        var weekendOnly = ts.gaps > 3 && ts.gapWeekend / ts.gaps > 0.7;
        add({
          rule: 'trou_temporel',
          severity: weekendOnly ? 'faible' : ts.gaps / (ts.points.length + ts.gaps) > 0.15 ? 'moyen' : 'faible',
          title: weekendOnly ? 'Périodes sans données (essentiellement des week-ends)' : 'Périodes sans aucune donnée',
          column: primary.dateCol.name, count: ts.gaps, rate: ts.gaps / (ts.points.length + ts.gaps),
          detail: plural(ts.gaps, ts.unitLabel) + ' sans la moindre ligne entre ' + ts.points[0].label +
            ' et ' + ts.points[ts.points.length - 1].label +
            (weekendOnly
              ? ', dont ' + ts.gapWeekend + ' tombent un samedi ou un dimanche : cohérent avec une activité en jours ouvrés.'
              : '.'),
          examples: ts.gapLabels.slice(0, 6).map(function (g) { return { line: null, value: g }; }),
          reco: weekendOnly
            ? 'Rien à corriger si l\'activité est en jours ouvrés ; sinon vérifier la collecte du week-end.'
            : 'Vérifier si ces trous sont normaux (fermeture, saisonnalité) ou s\'il manque un lot de données.',
        });
      }
      /* R21 · dérive de tendance */
      if (ts.points.length >= 12 && !ts.sparse && ts.drift !== null && Math.abs(ts.drift) > 0.3) {
        add({
          rule: 'derive', severity: Math.abs(ts.drift) > 0.6 ? 'moyen' : 'faible',
          title: ts.drift > 0 ? 'Accélération en fin de période' : 'Décrochage en fin de période',
          column: ts.measureName, count: ts.points.length, rate: Math.abs(ts.drift),
          detail: 'Sur le dernier quart de la période, « ' + ts.measureName + ' » évolue de ' +
            (ts.drift > 0 ? '+' : '') + nfmt(ts.drift * 100) + ' % par rapport aux trois quarts précédents.',
          reco: 'Confirmer que la période récente est complète : un export partiel produit exactement ce signal.',
        });
      }
    }

    /* -- Tri, score, regroupement --------------------------------------- */
    issues.sort(function (a, b) {
      var d = SEV[a.severity] - SEV[b.severity];
      return d !== 0 ? d : (b.count || 0) - (a.count || 0);
    });

    var penalty = issues.reduce(function (acc, is) { return acc + WEIGHT[is.severity]; }, 0);
    var score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
    var counts = { critique: 0, eleve: 0, moyen: 0, faible: 0 };
    issues.forEach(function (is) { counts[is.severity]++; });

    var filledCells = cols.reduce(function (a, c) { return a + c.filled; }, 0);
    var totalCells = rowCount * cols.length || 1;

    return {
      meta: {
        rows: rowCount, cols: cols.length, cells: totalCells, filledCells: filledCells,
        completeness: filledCells / totalCells,
        delimiter: parsed.delimiter, truncated: parsed.truncated,
      },
      columns: cols,
      issues: issues,
      counts: counts,
      score: score,
      grade: score >= 90 ? 'Excellente' : score >= 75 ? 'Bonne' : score >= 55 ? 'Moyenne' :
        score >= 35 ? 'Faible' : 'Critique',
      primary: primary,
      timeseries: ts,
      topCategories: buildTopCategories(primary, cols, rowCount),
      distribution: buildDistribution(primary.measureCol),
      completenessByCol: cols.map(function (c) {
        return { name: c.name, rate: c.total ? c.filled / c.total : 0, type: c.type };
      }),
      kpis: buildKpis(cols, primary, rowCount, filledCells / totalCells),
    };
  }

  /* --------------------------------------------- choix des colonnes clés */
  function pickPrimary(cols) {
    var dateCol = null, measureCol = null, categoryCol = null;

    cols.forEach(function (c) {
      if (c.type !== 'date' || !c.dateStats) return;
      var score = c.filled + (P.RE.dateName.test(c.name) ? 1e6 : 0) + (c.dateStats.spanDays > 0 ? 1e5 : 0);
      if (!dateCol || score > dateCol._s) { dateCol = c; dateCol._s = score; }
    });

    /* Mesure principale : un total métier prime sur un prix unitaire — la
       somme des « montant » a du sens, celle des « prix_unitaire » non.  */
    var TOTAL_NAME = /(montant|total|chiffre|revenu|revenue|sales|amount|\bca\b|salaire|salary|budget|marge)/i;
    var UNIT_NAME = /(unitaire|unit_|_unit|par_|moyen|median)/i;
    /* Un stock (solde, encours) ne s'additionne pas : on lui préfère un flux. */
    var STOCK_NAME = /(solde|balance|encours|cumul|stock|reste|restant)/i;
    cols.forEach(function (c) {
      if (c.type !== 'number' || !c.stats || c.isId || c.isPercent) return;
      var score = c.filled + (TOTAL_NAME.test(c.name) ? 2e6 : c.isAmount ? 1e6 : 0) +
        (c.isQuantity ? 1e4 : 0) + (c.distinctRate > 0.3 ? 1e3 : 0) -
        (UNIT_NAME.test(c.name) ? 5e5 : 0) - (STOCK_NAME.test(c.name) ? 15e5 : 0);
      if (!measureCol || score > measureCol._s) { measureCol = c; measureCol._s = score; }
    });

    /* Dimension d'analyse : une vraie catégorie métier avant un canal. */
    var DIM_NAME = /(categor|famille|segment|region|departement|pays|produit|service|type)/i;
    cols.forEach(function (c) {
      if (c.isId) return;
      var d = c.distinct;
      if (!(c.type === 'category' || c.type === 'boolean') || d < 2 || d > 40) return;
      var score = (DIM_NAME.test(c.name) ? 2e6 : P.RE.statusName.test(c.name) ? 1e6 : 0) +
        (d <= 12 ? 1e4 : 0) + c.filled;
      if (!categoryCol || score > categoryCol._s) { categoryCol = c; categoryCol._s = score; }
    });

    return { dateCol: dateCol, measureCol: measureCol, categoryCol: categoryCol };
  }

  /* ---------------------------------------------------- séries temporelles */
  var MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  /* Certaines mesures ne s'additionnent pas : une latence, un taux ou un
     prix se résument par une moyenne, pas par une somme.               */
  var RATE_NAME = /(ms$|_ms|duree|temps|latence|delai|taux|rate|ratio|score|note|age|pct|pourcent|moyen|prix|price|unitaire|temperature|vitesse|niveau)/i;

  function buildTimeseries(primary, cols, rowCount) {
    var dc = primary.dateCol, mc = primary.measureCol;
    if (!dc || !dc.dateStats) return null;
    var span = dc.dateStats.validSpanDays;      // hors dates futures
    /* Des horodatages sur quelques jours méritent un pas horaire : c'est à
       cette échelle qu'un incident de production se voit.              */
    var unit = (dc.dateStats.hasTime && span <= 14) || span <= 3 ? 'hour'
      : span <= 200 ? 'day' : span <= 900 ? 'week' : 'month';
    var unitLabel = { hour: 'heure', day: 'jour', week: 'semaine', month: 'mois' }[unit];
    var stepMs = { hour: 3600000, day: 86400000, week: 604800000, month: 0 }[unit];

    function bucketTs(ts) {
      var d = new Date(ts);
      if (unit === 'hour') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
      if (unit === 'day') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      if (unit === 'week') {
        var day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        var wd = (new Date(day).getUTCDay() + 6) % 7;
        return day - wd * 86400000;
      }
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    }
    function label(ts) {
      var d = new Date(ts);
      if (unit === 'hour') return String(d.getUTCDate()).padStart(2, '0') + '/' +
        String(d.getUTCMonth() + 1).padStart(2, '0') + ' ' + String(d.getUTCHours()).padStart(2, '0') + 'h';
      if (unit === 'month') return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
      return String(d.getUTCDate()).padStart(2, '0') + ' ' + MONTHS[d.getUTCMonth()];
    }

    /* Table valeur-par-ligne : évite un indexOf quadratique. */
    var byRow = null, hasVal = null;
    if (mc && mc.numIdx) {
      byRow = new Float64Array(rowCount); hasVal = new Uint8Array(rowCount);
      for (var m = 0; m < mc.numIdx.length; m++) { byRow[mc.numIdx[m]] = mc.nums[m]; hasVal[mc.numIdx[m]] = 1; }
    }

    var mode = !mc ? 'count' : RATE_NAME.test(mc.name) ? 'avg' : 'sum';
    var buckets = Object.create(null);
    var horizon = Date.now() + 86400000;
    for (var i = 0; i < dc.dates.length; i++) {
      if (dc.dates[i].ts > horizon) continue;             // dates futures traitées à part
      var b = bucketTs(dc.dates[i].ts);
      var rec = buckets[b] || (buckets[b] = { ts: b, count: 0, sum: 0, nVal: 0 });
      rec.count++;
      var ridx = dc.dateIdx[i];
      if (byRow && hasVal[ridx]) { rec.sum += byRow[ridx]; rec.nVal++; }
    }

    var keys = Object.keys(buckets).map(Number).sort(function (a, b2) { return a - b2; });
    if (!keys.length) return null;

    var points = keys.map(function (k) {
      var r = buckets[k];
      var v = mode === 'count' ? r.count : mode === 'avg' ? (r.nVal ? r.sum / r.nVal : 0) : r.sum;
      return { ts: k, label: label(k), value: v, count: r.count };
    });

    /* trous — un week-end sans écriture n'est pas une anomalie */
    var gaps = 0, gapLabels = [], gapWeekend = 0;
    if (unit === 'day' || unit === 'hour') {
      for (var g = 1; g < keys.length; g++) {
        var missing = Math.round((keys[g] - keys[g - 1]) / stepMs) - 1;
        for (var x = 1; x <= missing && gaps < 5000; x++) {
          var mts = keys[g - 1] + x * stepMs;
          gaps++;
          var wd = new Date(mts).getUTCDay();
          if (wd === 0 || wd === 6) gapWeekend++;
          if (gapLabels.length < 6) gapLabels.push(label(mts));
        }
      }
    }

    /* Densité : une somme calculée sur 1 ligne par période varie surtout au
       gré du hasard ; on la mémorise pour ne pas crier au pic pour rien.  */
    var counts = points.map(function (p) { return p.count; }).sort(function (a, b) { return a - b; });
    var medianCount = P.quantile(counts, 0.5);

    /* anomalies : z robuste */
    var vals = points.map(function (p) { return p.value; });
    var sorted = vals.slice().sort(function (a, b3) { return a - b3; });
    var med = P.quantile(sorted, 0.5);
    var devs = vals.map(function (v) { return Math.abs(v - med); }).sort(function (a, b4) { return a - b4; });
    var mad = P.quantile(devs, 0.5);
    var scale = mad > 0 ? 1.4826 * mad : (P.numericStats(vals).sd || 0);
    var anomalies = [];
    var enoughDensity = mode === 'avg' || medianCount >= 3;
    if (scale > 0 && points.length >= 8 && enoughDensity) {
      points.forEach(function (p, idx) {
        var z = Math.abs(p.value - med) / scale;
        if (z > 3.5) { p.anomaly = true; anomalies.push({ i: idx, label: p.label, value: p.value, z: z }); }
      });
    }

    /* dérive */
    var drift = null;
    if (points.length >= 12) {
      var cut = Math.floor(points.length * 0.75);
      var head = vals.slice(0, cut), tail = vals.slice(cut);
      var mh = head.reduce(function (a, b5) { return a + b5; }, 0) / head.length;
      var mt = tail.reduce(function (a, b6) { return a + b6; }, 0) / tail.length;
      if (mh !== 0) drift = mt / mh - 1;
    }

    return {
      unit: unit, unitLabel: unitLabel, points: points, anomalies: anomalies,
      gaps: gaps, gapLabels: gapLabels, gapWeekend: gapWeekend, median: med, drift: drift,
      mode: mode, medianCount: medianCount, sparse: !enoughDensity,
      measureName: mc ? (mode === 'avg' ? mc.name + ' (moyenne)' : mc.name) : 'Nombre de lignes',
      dateName: dc.name, isCount: !mc,
    };
  }

  /* ------------------------------------------------------- top catégories */
  function buildTopCategories(primary, cols, rowCount) {
    var cc = primary.categoryCol, mc = primary.measureCol;
    if (!cc) return null;
    var agg = Object.create(null);
    var useSum = !!mc;
    var avg = !!mc && RATE_NAME.test(mc.name);   // une latence se moyenne, ne s'additionne pas
    var byRow = null;
    if (useSum) {
      byRow = Object.create(null);
      for (var m = 0; m < mc.numIdx.length; m++) byRow[mc.numIdx[m]] = mc.nums[m];
    }
    for (var i = 0; i < cc.clean.length; i++) {
      var k = cc.clean[i];
      if (k === '') continue;
      var rec = agg[k] || (agg[k] = { label: k, count: 0, sum: 0, nVal: 0 });
      rec.count++;
      if (useSum && byRow[i] !== undefined) { rec.sum += byRow[i]; rec.nVal++; }
    }
    var items = Object.keys(agg).map(function (k2) {
      var r = agg[k2];
      r.value = !useSum ? r.count : avg ? (r.nVal ? r.sum / r.nVal : 0) : r.sum;
      return r;
    }).sort(function (a, b) { return b.value - a.value; });

    var top = items.slice(0, 8);
    if (items.length > 8) {
      var restLabel = 'Autres (' + (items.length - 8) + ')';
      var rest = items.slice(8).reduce(function (a, r) {
        a.count += r.count; a.sum += r.sum; a.nVal += r.nVal; return a;
      }, { label: restLabel, count: 0, sum: 0, nVal: 0 });
      rest.value = !useSum ? rest.count : avg ? (rest.nVal ? rest.sum / rest.nVal : 0) : rest.sum;
      top.push(rest);
    }
    return {
      column: cc.name,
      measure: !useSum ? 'Nombre de lignes' : avg ? mc.name + ' (moyenne)' : mc.name,
      useSum: useSum, avg: avg, items: top, total: items.length,
    };
  }

  /* ---------------------------------------------------------- histogramme */
  function buildDistribution(mc) {
    if (!mc || !mc.stats || mc.stats.n < 12) return null;
    var s = mc.stats;
    var lo = s.p01, hi = s.p99;
    if (!(hi > lo)) { lo = s.min; hi = s.max; }
    if (!(hi > lo)) return null;
    var nb = 24, bins = new Array(nb);
    for (var i = 0; i < nb; i++) bins[i] = { from: lo + (hi - lo) * i / nb, to: lo + (hi - lo) * (i + 1) / nb, n: 0 };
    var below = 0, above = 0;
    for (var k = 0; k < mc.nums.length; k++) {
      var v = mc.nums[k];
      if (v < lo) { below++; continue; }
      if (v > hi) { above++; continue; }
      var idx = Math.min(nb - 1, Math.floor((v - lo) / (hi - lo) * nb));
      bins[idx].n++;
    }
    var iqr = s.q3 - s.q1;
    return {
      column: mc.name, bins: bins, below: below, above: above,
      lowFence: s.q1 - 1.5 * iqr, highFence: s.q3 + 1.5 * iqr,
      med: s.med, mean: s.mean, min: s.min, max: s.max, lo: lo, hi: hi,
    };
  }

  /* ------------------------------------------------------------------ KPI */
  function buildKpis(cols, primary, rowCount, completeness) {
    var k = [];
    k.push({ label: 'Lignes analysées', value: nfmt(rowCount), sub: cols.length + ' colonnes' });
    k.push({
      label: 'Complétude des cellules', value: pct(completeness),
      sub: nfmt(Math.round((1 - completeness) * rowCount * cols.length)) + ' cellules vides',
      tone: completeness > 0.98 ? 'good' : completeness > 0.9 ? 'warning' : 'critical',
    });

    var mc = primary.measureCol;
    if (mc && mc.stats) {
      var unit = mc.isAmount && !RATE_NAME.test(mc.name) ? ' €' : '';
      var isRate = RATE_NAME.test(mc.name);
      k.push(isRate ? {
        label: mc.name + ' (moyenne)', value: nfmt(mc.stats.mean),
        sub: 'médiane ' + nfmt(mc.stats.med) + ' · maximum ' + nfmt(mc.stats.max),
      } : {
        label: 'Total ' + mc.name, value: nfmt(mc.stats.sum) + unit,
        sub: 'moyenne ' + nfmt(mc.stats.mean) + unit + ' · médiane ' + nfmt(mc.stats.med) + unit,
      });
      k.push({
        label: 'Amplitude ' + mc.name, value: nfmt(mc.stats.min) + ' → ' + nfmt(mc.stats.max),
        sub: 'écart-type ' + nfmt(mc.stats.sd),
      });
    }
    var dc = primary.dateCol;
    if (dc && dc.dateStats) {
      var f = function (ts) {
        var d = new Date(ts);
        return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear();
      };
      k.push({
        label: 'Période couverte', value: dc.dateStats.validSpanDays + ' jours',
        sub: f(dc.dateStats.validMin) + ' → ' + f(dc.dateStats.validMax) +
          (dc.dateStats.excluded ? ' · ' + dc.dateStats.excluded + ' date(s) future(s) exclue(s)' : ''),
        tone: dc.dateStats.excluded ? 'warning' : null,
      });
    }
    var cc = primary.categoryCol;
    if (cc) {
      k.push({
        label: cc.name, value: nfmt(cc.distinct) + ' valeurs',
        sub: 'principale : ' + cc.topValues[0][0] + ' (' + pct(cc.topValues[0][1] / Math.max(1, cc.filled)) + ')',
      });
    }
    return k;
  }

  global.Analyzer = {
    analyze: analyze, SEV_LABEL: SEV_LABEL, SEV_ORDER: SEV,
    nfmt: nfmt, pct: pct, plural: plural,
  };
})(window);
