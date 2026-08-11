/* =============================================================
   csv.js — Parser CSV tolérant, 100 % navigateur.
   Gère : détection du séparateur, guillemets RFC 4180 ("" échappé),
   BOM UTF-8, fins de ligne CRLF/LF/CR, lignes malformées, troncature.
   ============================================================= */
(function (global) {
  'use strict';

  var CANDIDATES = [',', ';', '\t', '|'];
  var MAX_ROWS = 200000;

  /* Découpe une ligne simple (utilisé seulement pour le sondage). */
  function countFields(line, delim) {
    var n = 1, q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (c === '"') q = !q;
      else if (c === delim && !q) n++;
    }
    return n;
  }

  /* Le bon séparateur est celui qui donne le nombre de colonnes le plus
     stable d'une ligne à l'autre (et strictement supérieur à 1).       */
  function detectDelimiter(text) {
    var probe = text.slice(0, 64 * 1024).split(/\r\n|\n|\r/).filter(function (l) {
      return l.trim() !== '';
    }).slice(0, 25);
    if (!probe.length) return ',';

    var best = ',', bestScore = -1;
    CANDIDATES.forEach(function (d) {
      var counts = probe.map(function (l) { return countFields(l, d); });
      var first = counts[0];
      if (first < 2) return;
      var stable = counts.filter(function (c) { return c === first; }).length;
      // On privilégie la stabilité, puis le nombre de colonnes.
      var score = (stable / counts.length) * 100 + Math.min(first, 40);
      if (score > bestScore) { bestScore = score; best = d; }
    });
    return best;
  }

  function parse(text, opts) {
    opts = opts || {};
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);      // BOM
    var delim = opts.delimiter || detectDelimiter(text);
    var maxRows = opts.maxRows || MAX_ROWS;

    var records = [], lineOf = [];
    var field = '', row = [], inQuotes = false;
    var i = 0, len = text.length, line = 1, recStart = 1;
    var quotedField = false;

    /* La valeur brute est conservée telle quelle : c'est au profileur de
       signaler les espaces superflus, pas au parser de les masquer.     */
    function endField() { row.push(field); field = ''; quotedField = false; }
    function endRecord() {
      endField();
      // On ignore les lignes totalement vides.
      var empty = row.length === 1 && row[0] === '';
      if (!empty) { records.push(row); lineOf.push(recStart); }
      row = [];
      recStart = line;
    }

    while (i < len) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        if (c === '\n') line++;
        field += c; i++; continue;
      }
      if (c === '"') { inQuotes = true; quotedField = true; i++; continue; }
      if (c === delim) { endField(); i++; continue; }
      if (c === '\r') {
        if (text[i + 1] === '\n') i++;
        i++; line++; endRecord();
        if (records.length >= maxRows) break;
        continue;
      }
      if (c === '\n') {
        i++; line++; endRecord();
        if (records.length >= maxRows) break;
        continue;
      }
      field += c; i++;
    }
    if (field !== '' || row.length) endRecord();

    var truncated = i < len;

    if (!records.length) {
      return { headers: [], rows: [], delimiter: delim, malformed: [], truncated: false, empty: true };
    }

    /* --- En-têtes ------------------------------------------------------ */
    var rawHeaders = records.shift();
    var headerLine = lineOf.shift();
    var seen = Object.create(null);
    var headers = rawHeaders.map(function (h, idx) {
      var name = String(h == null ? '' : h).trim().replace(/^"|"$/g, '');
      if (!name) name = 'Colonne ' + (idx + 1);
      if (seen[name] !== undefined) { seen[name]++; name = name + ' (' + seen[name] + ')'; }
      else seen[name] = 1;
      return name;
    });

    /* --- Normalisation de la largeur des lignes ------------------------ */
    var width = headers.length, malformed = [];
    var rows = new Array(records.length);
    for (var r = 0; r < records.length; r++) {
      var rec = records[r];
      if (rec.length !== width) {
        if (malformed.length < 50) {
          malformed.push({ line: lineOf[r], expected: width, got: rec.length });
        } else { malformed.push(null); }
        if (rec.length < width) {
          while (rec.length < width) rec.push('');
        } else {
          rec = rec.slice(0, width);
        }
      }
      rows[r] = rec;
    }

    return {
      headers: headers,
      rows: rows,
      delimiter: delim,
      headerLine: headerLine,
      lineOf: lineOf,
      malformed: malformed.filter(Boolean),
      malformedCount: malformed.length,
      truncated: truncated,
      empty: false,
    };
  }

  function delimiterLabel(d) {
    return d === '\t' ? 'tabulation' : d === ';' ? 'point-virgule' : d === '|' ? 'barre verticale' : 'virgule';
  }

  global.CSVKit = { parse: parse, detectDelimiter: detectDelimiter, delimiterLabel: delimiterLabel };
})(window);
