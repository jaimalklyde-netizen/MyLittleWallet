/**
 * Copie de secours MyLittleWallet. Le serveur envoie une copie complète de chaque compte ; le script réécrit,
 * pour chaque compte, un onglet par tableau, préfixé par l'adresse du compte (« awa@x.fr · Mouvements »).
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
  Object.keys(tabs).forEach((name) => writeTab(ss, tabName(account, name), tabs[name]));
  writeTab(ss, tabName(account, 'Dernière copie'), [{ 'copie le': body.exportedAt }]);
  return ContentService.createTextOutput('ok');
}

// Nom d'onglet : compte · tableau. Les caractères interdits par Google Sheets sont remplacés, 100 caractères au plus.
function tabName(account, name) {
  return (account + ' · ' + name).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 100);
}

// Réécrit l'onglet : en-têtes = toutes les clés rencontrées, une ligne par enregistrement.
function writeTab(ss, name, rows) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  sheet.clearContents();
  if (!rows || rows.length === 0) {
    sheet.getRange(1, 1).setValue('Aucune donnée');
    return;
  }
  const columns = [];
  rows.forEach((row) => {
    Object.keys(row).forEach((key) => {
      if (columns.indexOf(key) === -1) columns.push(key);
    });
  });
  const values = [columns].concat(rows.map((row) => columns.map((key) => cellValue(row[key]))));
  sheet.getRange(1, 1, values.length, columns.length).setValues(values);
  sheet.setFrozenRows(1);
}

// Valeur de cellule. Un texte commençant par = + - @ devient du texte (pas une formule).
function cellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
  return value;
}
