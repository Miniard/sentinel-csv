/* Générateur déterministe des jeux de données de démonstration.
   Produit : js/samples.js  +  samples/*.csv                              */
const fs = require('fs');
const path = require('path');

const OUT_JS = process.argv[2];
const OUT_DIR = process.argv[3];

let seed = 987654321;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
function rf(a, b, d = 2) { return +(a + rnd() * (b - a)).toFixed(d); }
function gauss(mu, sd) { return mu + sd * (Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd())); }

const pad = (n, l = 2) => String(n).padStart(l, '0');
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function dow(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
function toCsv(headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",;\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [headers.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n') + '\n';
}

/* ------------------------------------------------------------------ 1. Ventes */
function ventes() {
  const H = ['date', 'commande_id', 'canal', 'categorie', 'produit', 'region',
    'quantite', 'prix_unitaire', 'remise_pct', 'montant_ttc', 'statut', 'email_client'];
  const canaux = ['Web', 'Web', 'Web', 'Mobile', 'Mobile', 'Marketplace', 'Boutique'];
  const cats = {
    'Informatique': ['Ordinateur portable 14"', 'Clavier mécanique', 'Écran 27 pouces', 'Station d\'accueil'],
    'Téléphonie': ['Smartphone 128 Go', 'Coque renforcée', 'Chargeur rapide 65W'],
    'Audio': ['Casque sans fil', 'Enceinte nomade', 'Micro USB'],
    'Accessoires': ['Sac de transport', 'Câble USB-C 2m', 'Souris ergonomique'],
    'Maison connectée': ['Ampoule connectée', 'Thermostat intelligent', 'Prise connectée'],
  };
  const catNames = Object.keys(cats);
  const regions = ['Île-de-France', 'Île-de-France', 'Auvergne-Rhône-Alpes', 'Occitanie',
    'Nouvelle-Aquitaine', 'Hauts-de-France', 'Bretagne', 'Grand Est', 'PACA'];
  const statuts = ['Livrée', 'Livrée', 'Livrée', 'Livrée', 'Expédiée', 'En préparation', 'Annulée', 'Retournée'];
  const start = '2025-01-06';
  const rows = [];
  let oid = 10240;

  for (let d = 0; d < 84; d++) {
    const date = addDays(start, d);
    const wd = dow(date);
    let base = 2.4 + d * 0.022;                       // légère croissance
    if (wd === 0 || wd === 6) base *= 0.55;           // creux week-end
    if (d === 45) base *= 4.6;                        // pic anormal (soldes non déclarées)
    if (d === 61) base *= 0.12;                       // chute anormale (panne paiement)
    const n = Math.max(0, Math.round(gauss(base, 0.8)));
    for (let i = 0; i < n; i++) {
      const cat = pick(catNames);
      const prod = pick(cats[cat]);
      const q = rnd() < 0.82 ? ri(1, 3) : ri(4, 9);
      const pu = +(gauss({ 'Informatique': 620, 'Téléphonie': 410, 'Audio': 140,
        'Accessoires': 32, 'Maison connectée': 58 }[cat], 60)).toFixed(2);
      const rem = rnd() < 0.72 ? 0 : pick([5, 10, 10, 15, 20, 25]);
      const montant = +(q * Math.max(9, pu) * (1 - rem / 100) * 1.2).toFixed(2);
      rows.push([date, 'CMD-' + (oid++), pick(canaux), cat, prod, pick(regions),
        q, Math.max(9, pu).toFixed(2), rem, montant, pick(statuts),
        `client.${ri(1000, 9999)}@exemple.fr`]);
    }
  }

  // ---- anomalies volontaires -------------------------------------------
  const at = (i) => rows[Math.floor(i * rows.length)];
  ['0.07', '0.19', '0.31', '0.44', '0.58', '0.77', '0.88'].forEach((p) => { at(+p)[5] = ''; });
  ['0.12', '0.49', '0.83'].forEach((p) => { at(+p)[9] = ''; });
  ['0.22', '0.66'].forEach((p) => { at(+p)[11] = ''; });
  at(0.15)[5] = 'ile-de-france';
  at(0.34)[5] = 'ILE-DE-FRANCE';
  at(0.53)[5] = ' Île-de-France ';
  at(0.71)[5] = 'Ile de France';
  at(0.28)[6] = -3;                                  // quantité négative
  at(0.62)[6] = 0;
  at(0.41)[9] = 48250.00;                            // montants aberrants
  at(0.86)[9] = 61980.00;
  at(0.09)[7] = 'gratuit';                           // type mixte (vraie erreur de format)
  at(0.57)[7] = 'sur devis';
  at(0.03)[7] = 'N/A';                               // marqueur textuel de valeur absente
  at(0.94)[4] = ' Clavier mécanique';                // espaces superflus
  at(0.13)[3] = 'informatique ';
  at(0.24)[8] = 145;                                 // pourcentage hors bornes
  at(0.68)[0] = '2027-11-04';                        // date future
  at(0.05)[11] = 'client1234(at)exemple.fr';         // e-mails invalides
  at(0.47)[11] = 'jean.dupont@';
  at(0.91)[11] = 'contact@@exemple.fr';
  rows.splice(Math.floor(rows.length * 0.36), 0, rows[Math.floor(rows.length * 0.36)].slice());
  rows.splice(Math.floor(rows.length * 0.74), 0, rows[Math.floor(rows.length * 0.74)].slice());
  const dup = rows[Math.floor(rows.length * 0.2)].slice();
  rows.push(dup);
  return toCsv(H, rows);
}

/* -------------------------------------------------------------- 2. Logs API */
function logsApi() {
  const H = ['horodatage', 'endpoint', 'methode', 'code_statut', 'temps_reponse_ms',
    'taille_reponse_ko', 'id_utilisateur', 'region_serveur', 'cache'];
  const eps = ['/api/v1/orders', '/api/v1/orders', '/api/v1/products', '/api/v1/products',
    '/api/v1/auth/login', '/api/v1/search', '/api/v1/cart', '/api/v1/checkout', '/api/v1/users/me'];
  const regions = ['eu-west-1', 'eu-west-1', 'eu-west-3', 'us-east-1'];
  const rows = [];
  const start = '2025-03-03';
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const traffic = h >= 8 && h <= 21 ? ri(2, 4) : ri(0, 2);
      for (let k = 0; k < traffic; k++) {
        const ep = pick(eps);
        const incident = d === 4 && h >= 13 && h <= 17;      // fenêtre d'incident
        let code = 200;
        const r = rnd();
        if (incident && r < 0.42) code = 500;
        else if (r < 0.04) code = 404;
        else if (r < 0.06) code = 401;
        else if (r < 0.07) code = 429;
        let ms = Math.max(12, Math.round(gauss(ep === '/api/v1/search' ? 240 : 118, 45)));
        if (incident) ms = Math.round(gauss(2400, 700));
        if (code === 500) ms = Math.round(gauss(3100, 800));
        rows.push([
          `${addDays(start, d)} ${pad(h)}:${pad(ri(0, 59))}:${pad(ri(0, 59))}`,
          ep, ep.includes('login') || ep.includes('checkout') ? 'POST' : pick(['GET', 'GET', 'GET', 'POST']),
          code, Math.max(8, ms), rf(0.4, 180, 1),
          rnd() < 0.14 ? '' : 'usr_' + ri(1000, 1400),
          pick(regions), rnd() < 0.55 ? 'HIT' : 'MISS',
        ]);
      }
    }
  }
  const at = (i) => rows[Math.floor(i * rows.length)];
  at(0.11)[4] = 148000;                       // latence aberrante
  at(0.63)[4] = -42;                          // valeur négative impossible
  at(0.29)[3] = '';                           // code manquant
  at(0.72)[3] = 'ERR';                        // type mixte
  at(0.38)[8] = 'hit';                        // casse incohérente
  at(0.55)[8] = 'Hit';
  at(0.81)[7] = 'EU-WEST-1';
  rows.push(rows[Math.floor(rows.length * 0.4)].slice());
  rows.push(rows[Math.floor(rows.length * 0.4)].slice());
  return toCsv(H, rows);
}

/* ------------------------------------------------------- 3. Transactions bancaires */
function finance() {
  const H = ['date_operation', 'compte', 'libelle', 'categorie', 'moyen_paiement',
    'debit', 'credit', 'solde_apres'];
  const cats = ['Fournisseurs', 'Salaires', 'Loyer', 'Logiciels SaaS', 'Marketing',
    'Déplacements', 'Encaissement client', 'Frais bancaires', 'Impôts & taxes'];
  const moyens = ['Virement', 'Virement', 'Carte', 'Prélèvement', 'Chèque'];
  const comptes = ['FR76-3000-1001', 'FR76-3000-1001', 'FR76-3000-1002'];
  const rows = [];
  let solde = 84250.4;
  for (let d = 0; d < 182; d++) {
    const date = addDays('2024-10-01', d);
    const wd = dow(date);
    if (wd === 0 || wd === 6) continue;
    const n = ri(0, 2);
    for (let i = 0; i < n; i++) {
      const cat = pick(cats);
      const encaissement = cat === 'Encaissement client';
      const montant = +Math.abs(gauss(encaissement ? 4200 : 980, encaissement ? 1800 : 700)).toFixed(2);
      const deb = encaissement ? '' : montant.toFixed(2);
      const cre = encaissement ? montant.toFixed(2) : '';
      solde += encaissement ? montant : -montant;
      rows.push([date, pick(comptes),
        (encaissement ? 'VIR RECU ' : 'PAIEMENT ') + pick(['ALPHA SAS', 'BETA SARL', 'GAMMA SA',
          'DELTA GROUP', 'OMEGA STUDIO', 'ZETA CONSEIL']),
        cat, pick(moyens), deb, cre, solde.toFixed(2)]);
    }
  }
  const at = (i) => rows[Math.floor(i * rows.length)];
  ['0.08', '0.26', '0.44', '0.61', '0.79', '0.93'].forEach((p) => { at(+p)[3] = ''; });
  at(0.17)[5] = '-1250.00';                   // débit négatif = double négation
  at(0.51)[5] = '187400.00';                  // montant aberrant
  at(0.35)[0] = '31/02/2025';                 // date impossible
  at(0.88)[0] = '2026-12-15';                 // date future
  at(0.22)[7] = '';                           // solde manquant
  at(0.66)[4] = 'carte';                      // casse incohérente
  at(0.7)[4] = 'CARTE';
  rows.push(rows[Math.floor(rows.length * 0.3)].slice());
  return toCsv(H, rows);
}

/* --------------------------------------------------------------- 4. Effectifs RH */
function rh() {
  const H = ['matricule', 'nom_complet', 'departement', 'poste', 'type_contrat',
    'date_embauche', 'salaire_brut_annuel', 'temps_travail_pct', 'manager', 'site'];
  const prenoms = ['Camille', 'Nadia', 'Yanis', 'Sofia', 'Lucas', 'Aya', 'Mehdi', 'Chloé',
    'Rayan', 'Inès', 'Théo', 'Lina', 'Amine', 'Jade', 'Noah', 'Sarah', 'Adam', 'Léa'];
  const noms = ['Bernard', 'Moreau', 'Lefèvre', 'Benali', 'Girard', 'Rossi', 'Dubois',
    'Nguyen', 'Haddad', 'Fontaine', 'Marchand', 'Silva', 'Perrin', 'Klein'];
  const deps = ['Ingénierie', 'Ingénierie', 'Ingénierie', 'Produit', 'Ventes', 'Ventes',
    'Marketing', 'Support', 'Finance', 'RH'];
  const postes = {
    'Ingénierie': ['Développeur back-end', 'Développeur front-end', 'Data engineer', 'SRE'],
    'Produit': ['Product manager', 'Product designer'],
    'Ventes': ['Account executive', 'SDR', 'Responsable grands comptes'],
    'Marketing': ['Growth manager', 'Content manager'],
    'Support': ['Chargé de support', 'Responsable support'],
    'Finance': ['Contrôleur de gestion', 'Comptable'],
    'RH': ['Chargé de recrutement', 'HRBP'],
  };
  const sites = ['Paris', 'Paris', 'Lyon', 'Nantes', 'Télétravail'];
  const rows = [];
  for (let i = 0; i < 96; i++) {
    const dep = pick(deps);
    const poste = pick(postes[dep]);
    const salBase = { 'Ingénierie': 54000, 'Produit': 56000, 'Ventes': 46000,
      'Marketing': 44000, 'Support': 34000, 'Finance': 48000, 'RH': 42000 }[dep];
    rows.push([
      'MAT-' + pad(1001 + i, 4),
      pick(prenoms) + ' ' + pick(noms),
      dep, poste,
      rnd() < 0.78 ? 'CDI' : pick(['CDD', 'Alternance', 'Stage']),
      addDays('2018-01-08', ri(0, 2600)),
      Math.round(gauss(salBase, 7000) / 100) * 100,
      rnd() < 0.86 ? 100 : pick([80, 90, 60]),
      pick(prenoms) + ' ' + pick(noms),
      pick(sites),
    ]);
  }
  const at = (i) => rows[Math.floor(i * rows.length)];
  rows[12][0] = rows[11][0];                  // matricule dupliqué
  rows[57][0] = rows[56][0];
  at(0.31)[6] = '';                           // salaires manquants
  at(0.64)[6] = '';
  at(0.42)[6] = 412000;                       // salaire aberrant
  at(0.19)[6] = 9200;                         // salaire anormalement bas
  at(0.73)[5] = '2027-04-01';                 // embauche future
  at(0.26)[2] = 'ingenierie';                 // casse incohérente
  at(0.55)[2] = 'INGENIERIE';
  at(0.85)[2] = 'Ingéniérie';
  at(0.48)[7] = 0;                            // temps de travail nul
  at(0.09)[9] = ' Paris';
  return toCsv(H, rows);
}

/* ------------------------------------------------------------------- écriture */
const datasets = [
  { id: 'ventes', file: 'ventes_ecommerce.csv', label: 'Ventes e-commerce',
    desc: '12 colonnes · commandes sur 3 mois', icon: 'cart', csv: ventes() },
  { id: 'logs', file: 'logs_api.csv', label: 'Logs API',
    desc: '9 colonnes · 7 jours de trafic', icon: 'pulse', csv: logsApi() },
  { id: 'finance', file: 'transactions_bancaires.csv', label: 'Transactions bancaires',
    desc: '8 colonnes · 6 mois d\'écritures', icon: 'bank', csv: finance() },
  { id: 'rh', file: 'effectifs_rh.csv', label: 'Effectifs RH',
    desc: '10 colonnes · 96 collaborateurs', icon: 'people', csv: rh() },
];

fs.mkdirSync(OUT_DIR, { recursive: true });
datasets.forEach((d) => fs.writeFileSync(path.join(OUT_DIR, d.file), d.csv, 'utf8'));

const js = `/* Jeux de données de démonstration — 100 % synthétiques, générés
   aléatoirement avec des anomalies volontaires. Aucune donnée réelle,
   aucune personne réelle. Embarqués dans le bundle pour que la démo
   fonctionne hors-ligne et sans requête réseau. */
window.SAMPLES = [
${datasets.map((d) => `  {
    id: ${JSON.stringify(d.id)},
    file: ${JSON.stringify(d.file)},
    label: ${JSON.stringify(d.label)},
    desc: ${JSON.stringify(d.desc)},
    icon: ${JSON.stringify(d.icon)},
    csv: ${JSON.stringify(d.csv)},
  },`).join('\n')}
];
`;
fs.writeFileSync(OUT_JS, js, 'utf8');

datasets.forEach((d) => {
  const lines = d.csv.trim().split('\n').length - 1;
  console.log(`${d.file.padEnd(30)} ${String(lines).padStart(5)} lignes  ${(d.csv.length / 1024).toFixed(1)} Ko`);
});
console.log('→ ' + OUT_JS);
