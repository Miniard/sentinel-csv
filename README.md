# Sentinel CSV

Prototype d'audit automatique de fichiers CSV. On importe un export, l'application
détecte les anomalies, analyse les KPI, classe les problèmes par gravité, rédige un
résumé et propose un plan d'action — le tout dans un tableau de bord avec graphiques.

**Aucun LLM n'est branché.** L'analyse comme le résumé sortent d'un moteur de règles
déterministe qui tourne entièrement dans le navigateur. C'est assumé et affiché sur le
site : deux analyses du même fichier produisent exactement le même texte, chaque chiffre
cité vient d'un calcul. Conséquences : pas de clé d'API, pas de coût par analyse, aucune
donnée envoyée à un tiers, et un déploiement sur simple hébergement statique.

L'application marche avec **n'importe quel CSV**, pas seulement les jeux de démonstration.

---

## Déploiement sur Netlify

Site 100 % statique, sans build. Trois options :

**1. Glisser-déposer (le plus rapide)**
Aller sur [app.netlify.com/drop](https://app.netlify.com/drop) et y déposer le dossier
`applink` entier. Le site est en ligne en quelques secondes.

**2. Netlify CLI**
```bash
npm i -g netlify-cli
netlify deploy --dir . --prod
```

**3. Git**
Connecter le dépôt dans Netlify. `netlify.toml` est déjà configuré :
build command vide, `publish = "."`, plus les en-têtes de sécurité.

> La CSP déclarée dans `netlify.toml` est volontairement stricte
> (`default-src 'none'; connect-src 'none'`) : elle interdit à la page toute requête
> réseau. C'est la garantie technique de la promesse « rien ne sort de votre navigateur ».
> L'application a été testée sous cette CSP exacte.

## Développement local

Ouvrir `index.html` directement dans un navigateur suffit (aucun module ES, aucun
`fetch` : les jeux de démonstration sont embarqués dans `js/samples.js`). Pour servir
en HTTP :

```bash
npx serve .
```

---

## Structure

```
index.html          page unique (accueil + rapport + pédagogie)
styles.css          thème clair/sombre, tokens de couleur
netlify.toml        publication + en-têtes de sécurité
js/
  csv.js            parser CSV tolérant
  profile.js        typage et statistiques par colonne
  analyze.js        moteur de règles, KPI, séries temporelles
  narrative.js      rédaction du résumé et des recommandations
  charts.js         graphiques SVG maison
  app.js            interface et orchestration
  samples.js        jeux de démonstration embarqués (générés)
samples/            les mêmes jeux en .csv téléchargeables
```

Zéro dépendance : pas de framework, pas de librairie de graphiques, pas de CDN.

---

## Ce que fait le moteur

**1 · Lecture.** Détection du séparateur (`,` `;` tabulation `|`) par stabilité du nombre
de colonnes, guillemets RFC 4180 (`""` échappé, virgules et retours à la ligne protégés),
BOM UTF-8, fins de ligne CRLF/LF/CR. Si le décodage UTF-8 produit des caractères de
remplacement, le fichier est redécodé en Windows-1252 — le cas classique d'un export Excel
français. Les valeurs brutes sont conservées : c'est le profileur qui signale les espaces
superflus, pas le parser qui les masque.

**2 · Profilage.** Chaque colonne est typée par vote majoritaire (seuil 70 % des valeurs
non vides) : nombre, date, booléen, catégorie, identifiant, e-mail, URL, texte. Le
parseur numérique accepte `1 234,56` comme `1,234.56`, les symboles monétaires, les
pourcentages et les négatifs entre parenthèses. Le parseur de dates reconnaît l'ISO et
les formats à deux chiffres, en déduisant l'ordre jour/mois des valeurs elles-mêmes
(un jour supérieur à 12 tranche ; à défaut la convention française s'applique et
l'ambiguïté est signalée).

**3 · Détection.** 23 contrôles répartis en cinq familles : structure, complétude et
doublons, format et cohérence, valeurs et distribution, séries temporelles. Les valeurs
aberrantes utilisent un z robuste sur la MAD (seuil 3,5) plutôt que l'écart-type, qui
serait lui-même contaminé par les valeurs extrêmes.

**4 · Restitution.** Chaque anomalie porte une gravité, un nombre d'occurrences, la
colonne concernée, des exemples localisés par numéro de ligne et une recommandation.
Le score de qualité vaut 100 moins la somme pondérée des anomalies (critique 15,
élevé 8, moyen 3,5, faible 1), borné à 0.

### Garde-fous contre les faux positifs

Un détecteur qui crie au loup ne sert à rien. Quatre garde-fous ont été ajoutés après
avoir observé de vrais faux positifs sur les jeux de test :

- **Clés étrangères.** `id_utilisateur` dans un journal d'accès contient légitimement
  des répétitions. L'anomalie « identifiant dupliqué » n'est levée que si la colonne est
  quasi unique (≥ 90 % de valeurs distinctes).
- **Faible cardinalité.** Sur une colonne `quantite` allant de 1 à 9, l'écart médian est
  minuscule et tout le haut de la plage serait signalé comme aberrant. Le contrôle exige
  au moins 15 valeurs distinctes.
- **Séries peu denses.** Sur ~1 embauche par mois, un « pic » n'est que du bruit de
  Poisson. La détection de pics sur une somme exige au moins 3 lignes par période en
  médiane ; sur une moyenne, elle s'applique sans cette condition.
- **Week-ends.** Des jours manquants majoritairement samedi/dimanche sont décrits comme
  cohérents avec une activité en jours ouvrés, pas comme un trou de données.

### Agrégations correctes

Toutes les mesures ne s'additionnent pas. Une latence, un taux ou un prix unitaire se
résument par une **moyenne** ; un solde est un **stock** et non un flux, donc écarté au
profit d'un flux (débit, crédit). Le choix de l'indicateur principal privilégie un total
métier (`montant`, `chiffre_affaires`) sur un prix unitaire.

---

## Jeux de démonstration

Quatre fichiers **100 % synthétiques**, générés avec des anomalies volontaires. Aucune
donnée réelle, aucune personne réelle. Ils couvrent volontairement une plage de qualité :

| Fichier | Lignes | Score | Ce qu'il illustre |
|---|---|---|---|
| `ventes_ecommerce.csv` | 251 | 15 / 100 | doublons, aberrants, e-mails invalides, pourcentage hors bornes, pic et chute |
| `logs_api.csv` | 366 | 52 / 100 | fenêtre d'incident en pas horaire, latence moyenne, casse incohérente |
| `transactions_bancaires.csv` | 131 | 42 / 100 | date impossible (31/02), catégories manquantes, montant aberrant |
| `effectifs_rh.csv` | 96 | 68 / 100 | matricule dupliqué, salaire aberrant, embauche future |

Pour les régénérer, voir le script de génération (déterministe, graine fixe) utilisé pour
produire `js/samples.js` et `samples/`.

---

## Choix de conception des graphiques

Marques fines (barres ≤ 24 px, extrémité arrondie côté donnée, ligne de 2 px), grille en
filet non appuyée, gap de 2 px en couleur de fond entre marques adjacentes, et un tooltip
au survol **comme au clavier** sur chaque graphique. Chaque graphique dispose d'une **vue
tableau** équivalente : aucune valeur n'est accessible uniquement par la couleur ou le
survol.

Les niveaux de gravité utilisent une palette de **statut** (critique, élevé, moyen,
faible), volontairement distincte des couleurs de série. Ces quatre teintes ne passent pas
les seuils d'une palette *catégorielle* — jaune et orange y sont proches, et le gris de
« faible » est sous le plancher de saturation. C'est assumé : la règle applicable aux
couleurs de statut impose alors la mitigation « libellé + valeur », et chaque barre porte
effectivement son libellé de gravité et son compte. La couleur ne porte jamais seule
l'information.

## Accessibilité

Navigation clavier complète (dépôt de fichier, filtres, dépliage des anomalies,
graphiques). La série temporelle se parcourt aux flèches gauche/droite, avec le même
tooltip qu'au survol. Thème clair et sombre, chacun avec ses propres valeurs de couleur.
`prefers-reduced-motion` est respecté.

---

## Limites connues

- Plafond de 15 Mo et 200 000 lignes par fichier — au-delà, l'analyse est tronquée et
  l'application le signale explicitement.
- L'analyse est synchrone : un très gros fichier fige brièvement l'interface. Un Web
  Worker serait la suite logique.
- Le résumé suit des gabarits. C'est le point où un LLM apporterait de la fluidité —
  la détection, elle, n'en a pas besoin.
