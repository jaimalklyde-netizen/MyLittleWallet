/**
 * Copie de secours MyLittleWallet. Le serveur envoie une copie de chaque compte ; le script ajoute ou met à jour,
 * pour chaque compte, un onglet par tableau, préfixé par l'adresse du compte (« awa@x.fr · Mouvements »).
 * Rien n'est effacé : une ligne déjà présente est mise à jour (même id), une nouvelle ligne est ajoutée à la suite.
 * L'application ne lit jamais cette feuille : elle ne sert qu'en cas de perte ou de casse de l'appareil.
 *
 * Installation (une seule fois) :
 * 1. Ouvrir la feuille Google de secours > Extensions > Apps Script. Coller ce fichier.
 * 2. Engrenage « Paramètres du projet » > Propriétés du script > Ajouter : TOKEN = un long mot de passe aléatoire.
 *    Le même jeton doit être saisi sur Render dans GSHEET_MIRROR_TOKEN.
 * 3. Déployer > Nouveau déploiement > Type : Application Web. Exécuter en tant que : Moi.
 *    Qui a accès : Tout le monde. Copier l'adresse (se termine par /exec) : elle va dans GSHEET_MIRROR_URL sur Render.
 *    L'adresse est un secret : ne la publie pas.
 */

function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  const expected = props.getProperty('TOKEN');
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return ContentService.createTextOutput('format');
  }
  if (!expected || body.token !== expected) {
    return ContentService.createTextOutput('refusé');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const account = body.compte || 'compte';
  const tabs = body.tabs || {};
  Object.keys(tabs).forEach((name) => mergeTab(ss, tabName(account, name), tabs[name]));
  mergeTab(ss, tabName(account, 'Dernière copie'), [{ 'copie le': body.exportedAt }]);
  return ContentService.createTextOutput('ok');
}

// Nom d'onglet : compte · tableau. Les caractères interdits par Google Sheets sont remplacés, 100 caractères au plus.
function tabName(account, name) {
  return (account + ' · ' + name).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 100);
}

// Ajoute ou met à jour les lignes de l'onglet. Les lignes existantes sont relues, fusionnées puis réécrites :
// aucune ligne n'est perdue, une ligne au même identifiant est remplacée par la version envoyée.
function mergeTab(ss, name, rows) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const incoming = rows || [];
  if (incoming.length === 0) {
    if (sheet.getLastRow() === 0) sheet.getRange(1, 1).setValue('Aucune donnée');
    return;
  }
  const current = readSheet(sheet);
  const headers = current.headers.slice();
  const byKey = {};
  const order = [];
  current.rows.forEach((row) => {
    const key = keyOf(row);
    if (!(key in byKey)) order.push(key);
    byKey[key] = row;
  });
  incoming.forEach((row) => {
    const key = keyOf(row);
    if (!(key in byKey)) order.push(key);
    byKey[key] = row;
    Object.keys(row).forEach((column) => {
      if (headers.indexOf(column) === -1) headers.push(column);
    });
  });
  const matrix = [headers];
  order.forEach((key) => {
    matrix.push(headers.map((header) => cellValue(byKey[key][header])));
  });
  // Écriture d'abord, effacement ensuite : une erreur d'écriture ne vide pas l'onglet.
  sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
  const oldRows = sheet.getLastRow();
  const oldCols = sheet.getLastColumn();
  if (oldRows > matrix.length) sheet.getRange(matrix.length + 1, 1, oldRows - matrix.length, oldCols).clearContent();
  if (oldCols > headers.length) sheet.getRange(1, headers.length + 1, matrix.length, oldCols - headers.length).clearContent();
  sheet.setFrozenRows(1);
}

// Contenu actuel de l'onglet : en-têtes et lignes sous forme d'objets (une clé par en-tête).
function readSheet(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) return { headers: [], rows: [] };
  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  if (lastRow === 1 && values[0][0] === 'Aucune donnée') return { headers: [], rows: [] };
  const headers = values[0].map((header) => String(header));
  const rows = values.slice(1).map((line) => {
    const row = {};
    headers.forEach((header, index) => {
      const cell = line[index];
      row[header] = cell instanceof Date ? cell.toISOString() : cell;
    });
    return row;
  });
  return { headers: headers, rows: rows };
}

// Clé d'une ligne : son identifiant (avec le tableau, le type ou le champ quand ils existent).
// Une ligne sans identifiant (« Dernière copie ») a une clé fixe : elle est remplacée à chaque copie.
function keyOf(row) {
  const parts = ['kind', 'store', 'id', 'champ']
    .filter((field) => row[field] !== undefined && row[field] !== null && row[field] !== '')
    .map((field) => field + '=' + String(row[field]));
  return parts.length > 0 ? parts.join('|') : '*';
}

// Valeur de cellule. Un texte commençant par = + - @ devient du texte (pas une formule).
function cellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
  return value;
}
