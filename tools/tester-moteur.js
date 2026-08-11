/* Test du moteur (sans DOM) : parse → profile → analyze → narrative */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.argv[2];
const sandbox = { console, Date, Math, JSON, Intl, TextDecoder, Float64Array, Uint8Array, Array, Object, String, Number, isFinite, parseInt, parseFloat };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

['js/csv.js', 'js/profile.js', 'js/analyze.js', 'js/narrative.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
});

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.log('   ✗ ' + msg); } else { console.log('   ✓ ' + msg); }
}

const files = fs.readdirSync(path.join(ROOT, 'samples'));
const results = {};

files.forEach((f) => {
  const text = fs.readFileSync(path.join(ROOT, 'samples', f), 'utf8');
  const parsed = sandbox.CSVKit.parse(text);
  const cols = sandbox.Profiler.profile(parsed);
  const report = sandbox.Analyzer.analyze(parsed, cols);
  const nar = sandbox.Narrative.write(report);
  results[f] = { parsed, cols, report, nar };

  console.log('\n══════════ ' + f);
  console.log('  séparateur=' + JSON.stringify(parsed.delimiter) + '  lignes=' + parsed.rows.length +
    '  colonnes=' + parsed.headers.length + '  malformées=' + parsed.malformedCount);
  console.log('  types : ' + cols.map((c) => c.name + ':' + c.type).join(', '));
  console.log('  score=' + report.score + ' (' + report.grade + ')  anomalies=' + report.issues.length +
    '  ' + JSON.stringify(report.counts));
  if (report.timeseries) {
    console.log('  série : ' + report.timeseries.points.length + ' pts / ' + report.timeseries.unit +
      ', mesure=' + report.timeseries.measureName + ', anomalies=' + report.timeseries.anomalies.length +
      ', trous=' + report.timeseries.gaps);
  } else console.log('  série : aucune');
  console.log('  KPI : ' + report.kpis.map((k) => k.label + '=' + k.value).join(' | '));
  console.log('  --- anomalies ---');
  report.issues.forEach((i) => {
    console.log('   [' + i.severity.padEnd(8) + '] ' + i.title + (i.column ? ' « ' + i.column + ' »' : '') +
      '  n=' + i.count);
  });
  console.log('  --- résumé ---');
  nar.paragraphs.forEach((p) => console.log('   ' + p));
  console.log('  --- reco (' + nar.recommendations.length + ') ---');
  nar.recommendations.slice(0, 3).forEach((r) => console.log('   ' + r.rank + '. [' + r.severity + '] ' + r.text.slice(0, 90) + '…  (' + r.scope + ')'));
});

/* ------------------------------------------------- assertions ciblées */
console.log('\n\n══════════ ASSERTIONS');
const V = results['ventes_ecommerce.csv'];
const rules = (r) => V.report.issues.filter((i) => i.rule === r);
const colOf = (n) => V.cols.find((c) => c.name === n);

console.log(' ventes_ecommerce.csv — anomalies injectées volontairement');
check(V.parsed.delimiter === ',', 'séparateur virgule détecté');
check(colOf('date').type === 'date', 'colonne date typée « date »');
check(colOf('montant_ttc').type === 'number', 'montant_ttc typé « number »');
check(colOf('commande_id').type === 'id', 'commande_id typé « id »');
check(colOf('email_client').type === 'email', 'email_client typé « email »');
check(colOf('categorie').type === 'category', 'categorie typée « category »');
check(rules('doublons').length > 0, 'lignes dupliquées détectées');
check(rules('manquant').some((i) => i.column === 'region'), 'valeurs manquantes sur region');
check(rules('casse').some((i) => i.column === 'region'), 'variantes de casse sur region');
check(rules('negatif').some((i) => i.column === 'quantite'), 'quantité négative détectée');
check(rules('aberrant').some((i) => i.column === 'montant_ttc'), 'montants aberrants détectés');
check(rules('format').some((i) => i.column === 'prix_unitaire'), 'types mixtes sur prix_unitaire');
check(rules('format').some((i) => i.column === 'email_client'), 'e-mails invalides détectés');
check(rules('hors_borne').some((i) => i.column === 'remise_pct'), 'remise > 100 % détectée');
check(rules('date_future').length > 0, 'date future détectée');
check(rules('variation').length > 0, 'pic/chute temporel détecté');
check(rules('espaces').length > 0, 'espaces superflus détectés');
check(V.report.timeseries && V.report.timeseries.unit === 'day', 'agrégation journalière');
check(V.report.primary.measureCol.name === 'montant_ttc', 'mesure principale = montant_ttc (et non prix_unitaire)');
check(!rules('aberrant').some((i) => i.column === 'quantite'), 'pas de faux positif « aberrant » sur quantite (1–9)');
check(V.report.columns.find((c) => c.name === 'code_statut' || c.name === 'canal').type !== 'id', 'une colonne à faible cardinalité n\'est pas prise pour un identifiant');
check(V.report.score < 60, 'score dégradé (' + V.report.score + ')');

console.log('\n logs_api.csv');
const L = results['logs_api.csv'];
check(L.cols.find((c) => c.name === 'horodatage').type === 'date', 'horodatage typé « date »');
check(L.report.issues.some((i) => i.rule === 'aberrant' && i.column === 'temps_reponse_ms'), 'latence aberrante détectée');
check(L.report.issues.some((i) => i.rule === 'format' && i.column === 'code_statut'), 'valeur « ERR » détectée dans code_statut');
check(L.report.issues.some((i) => i.rule === 'casse'), 'casse incohérente détectée (HIT/Hit/hit)');
check(L.report.issues.some((i) => i.rule === 'doublons'), 'doublons de logs détectés');

console.log('\n transactions_bancaires.csv');
const F = results['transactions_bancaires.csv'];
check(F.report.issues.some((i) => i.rule === 'format' && i.column === 'date_operation'), 'date impossible 31/02 détectée');
check(F.report.issues.some((i) => i.rule === 'manquant' && i.column === 'categorie'), 'catégories manquantes détectées');
check(F.report.issues.some((i) => i.rule === 'aberrant'), 'montant aberrant détecté');

console.log('\n effectifs_rh.csv');
const R = results['effectifs_rh.csv'];
check(R.report.issues.some((i) => i.rule === 'id_duplique' && i.column === 'matricule'), 'matricule dupliqué détecté');
check(R.report.issues.some((i) => i.rule === 'aberrant' && i.column === 'salaire_brut_annuel'), 'salaire aberrant détecté');
check(R.report.issues.some((i) => i.rule === 'date_future'), 'embauche future détectée');
check(R.report.issues.some((i) => i.rule === 'casse' && i.column === 'departement'), 'departement : casse incohérente');

/* ------------------------------------------------ robustesse / cas limites */
console.log('\n cas limites');
function run(text, label) {
  try {
    const p = sandbox.CSVKit.parse(text);
    if (p.empty || !p.rows.length) return { ok: true, note: 'vide', parsed: p };
    const c = sandbox.Profiler.profile(p);
    const rep = sandbox.Analyzer.analyze(p, c);
    const n = sandbox.Narrative.write(rep);
    return { ok: true, parsed: p, report: rep, nar: n };
  } catch (e) { return { ok: false, err: e }; }
}

const cases = [
  ['a;b;c\n1;2;3\n4;5;6', 'point-virgule'],
  ['a\tb\tc\n1\t2\t3\n4\t5\t6', 'tabulation'],
  ['a|b\n1|2\n3|4', 'barre verticale'],
  ['﻿col1,col2\n1,2', 'BOM UTF-8'],
  ['a,b\r\n1,2\r\n3,4\r\n', 'CRLF'],
  ['name,note\n"Dupont, Jean","dit ""Jeannot"""\n"Multi\nligne",ok', 'guillemets + virgule + retour ligne'],
  ['a,b\n1,2,3,4\n5', 'lignes de largeur variable'],
  ['montant\n"1 234,56"\n"2 000,00"\n"98,10"', 'nombres français'],
  ['montant\n"1,234.56"\n"2,000.00"\n"98.10"', 'nombres anglo-saxons'],
  ['d\n01/02/2025\n15/02/2025\n28/02/2025', 'dates JJ/MM/AAAA'],
  ['d\n02/01/2025\n02/15/2025\n02/28/2025', 'dates MM/JJ/AAAA'],
  ['x,y\n,\n,\n,', 'colonnes toutes vides'],
  ['seul\n', 'en-tête sans données'],
  ['', 'fichier vide'],
  ['une seule colonne\nvaleur1\nvaleur2\nvaleur3', 'une colonne'],
  ['a,a,a\n1,2,3', 'en-têtes dupliqués'],
  [',b,\n1,2,3', 'en-têtes vides'],
];
cases.forEach(([txt, label]) => {
  const r = run(txt, label);
  check(r.ok, 'ne plante pas : ' + label + (r.err ? ' → ' + r.err.message : ''));
});

// vérifications fines sur quelques cas
const fr = run('montant\n"1 234,56"\n"2 000,00"\n"98,10"');
check(Math.abs(fr.report.columns[0].stats.sum - (1234.56 + 2000 + 98.10)) < 0.01,
  'somme correcte en format français (' + fr.report.columns[0].stats.sum + ')');
const en = run('montant\n"1,234.56"\n"2,000.00"\n"98.10"');
check(Math.abs(en.report.columns[0].stats.sum - (1234.56 + 2000 + 98.10)) < 0.01,
  'somme correcte en format anglo-saxon (' + en.report.columns[0].stats.sum + ')');
const dmy = run('d\n01/02/2025\n15/02/2025\n28/02/2025');
check(dmy.report.columns[0].dateOrder === 'DMY', 'ordre JJ/MM détecté');
const mdy = run('d\n02/01/2025\n02/15/2025\n02/28/2025');
check(mdy.report.columns[0].dateOrder === 'MDY', 'ordre MM/JJ détecté');
const q = run('name,note\n"Dupont, Jean","dit ""Jeannot"""\n"Multi\nligne",ok');
check(q.parsed.rows[0][0] === 'Dupont, Jean', 'virgule protégée conservée');
check(q.parsed.rows[0][1] === 'dit "Jeannot"', 'guillemets échappés décodés');
check(q.parsed.rows[1][0] === 'Multi\nligne', 'retour à la ligne dans une cellule');
const dupH = run('a,a,a\n1,2,3');
check(dupH.parsed.headers.join(',') === 'a,a (2),a (3)', 'en-têtes dupliqués renommés : ' + dupH.parsed.headers.join(','));
const emptyH = run(',b,\n1,2,3');
check(emptyH.parsed.headers[0] === 'Colonne 1' && emptyH.parsed.headers[2] === 'Colonne 3', 'en-têtes vides nommés');
const ragged = run('a,b\n1,2,3,4\n5');
check(ragged.report.issues.some((i) => i.rule === 'structure'), 'lignes de largeur variable signalées');

/* ------------------------------------- déterminisme (promesse du site) */
const t1 = sandbox.Narrative.write(sandbox.Analyzer.analyze(
  sandbox.CSVKit.parse(fs.readFileSync(path.join(ROOT, 'samples/ventes_ecommerce.csv'), 'utf8')),
  sandbox.Profiler.profile(sandbox.CSVKit.parse(fs.readFileSync(path.join(ROOT, 'samples/ventes_ecommerce.csv'), 'utf8')))));
check(JSON.stringify(t1.paragraphs) === JSON.stringify(V.nar.paragraphs), 'résumé strictement identique en réexécution');

console.log('\n' + (failures ? '✗ ' + failures + ' ASSERTION(S) EN ÉCHEC' : '✓ toutes les assertions passent'));
process.exit(failures ? 1 : 0);
