/**
 * THE THRESHOLD — registrations + payment check
 * ------------------------------------------------------------
 * What it does
 *   • The website sends each registration here, then the InstaPay screenshot.
 *   • The screenshot is saved to your Drive and read (OCR).
 *   • If it shows EGP 550, your InstaPay name/handle and a new reference number,
 *     the visitor instantly gets the WhatsApp group link on the page.
 *   • Anything unclear is marked "Needs review" and you get an email.
 *
 * Setup (once, about 5 minutes)
 *   1. script.google.com → New project → paste this file → Save.
 *   2. Left sidebar: Services (+) → Drive API → Add.
 *   3. Fill in GROUP_LINK below (your WhatsApp group invite link).
 *   4. Run "setup" once and approve the permissions.
 *   5. Deploy → New deployment → type: Web app
 *        Execute as: Me    ·    Who has access: Anyone
 *      → Deploy → copy the Web app URL and send it to Claude.
 *   After any change to this code: Deploy → Manage deployments → Edit → Version: New version → Deploy.
 */

var CONFIG = {
  GROUP_LINK: 'https://chat.whatsapp.com/JnMm1B7pcFuEMhyQFpCvoS',
  AMOUNT: 600,
  // Words that must appear on the receipt (any one of them) to prove it went to you
  // Shown under "To" on the payer's receipt: your handle, or your masked name (e.g. MINA M****** ...)
  RECIPIENT_HINTS: ['mmikhail@instapay', 'mina m', 'مينا م', 'مينا ميشيل'],
  MAX_AGE_DAYS: 21,
  // While testing: a card with the words THRESHOLD TEST CARD passes and is marked TEST. Set to false before sharing the page.
  TEST_MODE: true,              // reject receipts older than this (only when a date is readable)
  NOTIFY_EMAIL: '',              // leave empty to email the script owner
  SHEET_NAME: 'THE THRESHOLD — Registrations & payments (private)',
  FOLDER_NAME: 'THE THRESHOLD — payment screenshots'
};

var HEADERS = ['Registered at', 'ID', 'Name', 'Email', 'WhatsApp', 'First time?', 'Updates?',
  'Status', 'Paid at', 'Reference', 'Amount seen', 'Recipient seen', 'Receipt date', 'Screenshot', 'Notes'];

function setup() {
  var ss = sheet_();
  var fol = folder_();
  Logger.log('Sheet: ' + ss.getParent().getUrl());
  Logger.log('Screenshots folder: ' + fol.getUrl());
  if (CONFIG.GROUP_LINK.indexOf('chat.whatsapp.com') === -1) Logger.log('⚠ Add your WhatsApp group link in CONFIG.GROUP_LINK');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.action === 'register') return json_(register_(d));
    if (d.action === 'payment') return json_(payment_(d));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() { return json_({ ok: true, service: 'THE THRESHOLD' }); }

/* ---------- registration ---------- */
function register_(d) {
  var sh = sheet_();
  var row = findRow_(sh, d.id);
  var vals = [new Date(), clean_(d.id), clean_(d.name), clean_(d.email), clean_(d.phone),
    clean_(d.first), d.updates ? 'Yes' : '', 'Registered · awaiting payment', '', '', '', '', '', '', ''];
  if (row) sh.getRange(row, 1, 1, 8).setValues([vals.slice(0, 8)]);
  else sh.appendRow(vals);
  return { ok: true };
}

/* ---------- payment ---------- */
function payment_(d) {
  var sh = sheet_();
  var row = findRow_(sh, d.id);
  if (!row) { register_(d); row = findRow_(sh, d.id); }

  var b64 = String(d.image || '').split(',').pop();
  if (!b64) return { ok: false, error: 'no image' };
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), d.mime || 'image/jpeg',
    'payment-' + clean_(d.name || 'guest').replace(/\s+/g, '-') + '-' + Date.now() + '.jpg');
  var file = folder_().createFile(blob);

  var text = ocr_(blob);
  var check = (CONFIG.TEST_MODE && /threshold\s*test\s*card/i.test(text))
    ? { ok: true, ref: 'TEST-' + Date.now(), amount: true, recipient: true, date: '', reasons: ['TEST CARD · not a payment'] }
    : checkReceipt_(text, sh);

  var status = check.ref && String(check.ref).indexOf('TEST-') === 0 ? 'TEST · not a payment' : (check.ok ? 'Paid · verified' : 'Paid · needs review');
  sh.getRange(row, 8, 1, 8).setValues([[status, new Date(), check.ref || '', check.amount ? 'Yes' : 'No',
    check.recipient ? 'Yes' : 'No', check.date || '', file.getUrl(), check.reasons.join('; ')]]);

  if (!check.ok) notify_(d, check, file.getUrl());

  return check.ok
    ? { ok: true, verified: true, link: CONFIG.GROUP_LINK }
    : { ok: true, verified: false };
}

function checkReceipt_(raw, sh) {
  var t = toLatinDigits_(String(raw || '')).replace(/\u200f|\u200e/g, '');
  var low = t.toLowerCase();
  var reasons = [];

  // 1. Amount: 550 (allowing 550.00 / 550,00 / EGP 550)
  var amount = new RegExp('(^|[^0-9])' + CONFIG.AMOUNT + '([.,]0{1,2})?(?![0-9])').test(t);
  if (!amount) reasons.push('amount ' + CONFIG.AMOUNT + ' not found');

  // 2. It is an InstaPay receipt, and the money went TO you (not from you)
  if (!/instapay|ipn|انستاباي|إنستاباي/i.test(t)) reasons.push('not an InstaPay receipt');
  var toPart = section_(low, ['\nto', ' to ', 'إلى', 'الى'], ['reference', 'الرقم المرجعي', 'رقم المرجع', 'date', 'التاريخ']);
  var fromPart = section_(low, ['from', 'من'], ['\nto', ' to ', 'إلى', 'الى']);
  var recipient = CONFIG.RECIPIENT_HINTS.some(function (h) { return toPart.indexOf(h.toLowerCase()) !== -1; });
  if (!recipient) reasons.push('your name/handle not found under "To"');
  if (fromPart.indexOf('mmikhail@instapay') !== -1 && toPart.indexOf('mmikhail@instapay') === -1) reasons.push('this is a transfer sent from your own account');

  // 3. Reference number (labelled "Reference" on the receipt), never used before
  var m = t.match(/(reference|الرقم المرجعي|رقم المرجع)[^0-9]{0,40}([0-9]{8,})/i);
  var ref = m ? m[2] : '';
  if (!ref) {
    var refs = (t.match(/[0-9]{8,}/g) || []).filter(function (r) { return !/^(01|201)[0-9]{9}$/.test(r); });
    refs.sort(function (a, b) { return b.length - a.length; });
    ref = refs[0] || '';
  }
  if (!ref) reasons.push('reference number not found');
  else if (refUsed_(sh, ref)) reasons.push('reference ' + ref + ' was already used');

  // 4. Date: if one is readable, it must be recent
  var date = findDate_(t);
  if (date) {
    var age = (Date.now() - date.getTime()) / 86400000;
    if (age > CONFIG.MAX_AGE_DAYS || age < -2) reasons.push('receipt date ' + date.toDateString() + ' out of range');
  }

  return { ok: reasons.length === 0, amount: amount, recipient: recipient, ref: ref,
    date: date ? Utilities.formatDate(date, 'Africa/Cairo', 'yyyy-MM-dd') : '', reasons: reasons, text: t };
}

/* ---------- helpers ---------- */
function ocr_(blob) {
  var res = Drive.Files.create({ name: 'ocr-tmp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'ar' });
  var text = DocumentApp.openById(res.id).getBody().getText();
  DriveApp.getFileById(res.id).setTrashed(true);
  return text;
}
function section_(text, starts, ends) {
  var i = -1, k;
  starts.forEach(function (w) { k = text.indexOf(w); if (k !== -1 && (i === -1 || k < i)) i = k; });
  if (i === -1) return '';
  var rest = text.slice(i + 1), j = rest.length;
  ends.forEach(function (w) { k = rest.indexOf(w); if (k !== -1 && k < j) j = k; });
  return rest.slice(0, j);
}
function toLatinDigits_(s) {
  return s.replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
          .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
}
function findDate_(t) {
  var m, months = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
  if ((m = t.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})\b/))) return new Date(+m[3], +m[2] - 1, +m[1]);
  if ((m = t.match(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = t.match(/\b(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(20\d{2})\b/)) && months[m[2].toLowerCase()] !== undefined)
    return new Date(+m[3], months[m[2].toLowerCase()], +m[1]);
  return null;
}
function refUsed_(sh, ref) {
  var n = sh.getLastRow(); if (n < 2) return false;
  return sh.getRange(2, 10, n - 1, 1).getValues().some(function (r) { return String(r[0]) === ref; });
}
function notify_(d, check, url) {
  var to = CONFIG.NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(to, 'THE THRESHOLD · payment to review · ' + clean_(d.name),
    'Name: ' + clean_(d.name) + '\nWhatsApp: ' + clean_(d.phone) + '\nEmail: ' + clean_(d.email) +
    '\nWhy it needs a look: ' + check.reasons.join('; ') + '\nScreenshot: ' + url +
    '\n\nIf it is fine, send them the group link: ' + CONFIG.GROUP_LINK);
}
function sheet_() {
  var files = DriveApp.getFilesByName(CONFIG.SHEET_NAME), ss;
  if (files.hasNext()) ss = SpreadsheetApp.open(files.next());
  else { ss = SpreadsheetApp.create(CONFIG.SHEET_NAME); ss.setSpreadsheetTimeZone('Africa/Cairo'); }
  var sh = ss.getSheets()[0];
  if (sh.getRange(1, 1).getValue() !== HEADERS[0]) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#512B33').setFontColor('#FFF9F1');
    sh.setFrozenRows(1);
  }
  return sh;
}
function folder_() {
  var it = DriveApp.getFoldersByName(CONFIG.FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.FOLDER_NAME);
}
function findRow_(sh, id) {
  if (!id) return 0;
  var n = sh.getLastRow(); if (n < 2) return 0;
  var ids = sh.getRange(2, 2, n - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}
function clean_(v) { return String(v == null ? '' : v).slice(0, 300); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* Try the checker on a receipt already in Drive: put its file ID below and run testReceipt */
function testReceipt() {
  var id = 'PASTE_A_DRIVE_FILE_ID';
  var text = ocr_(DriveApp.getFileById(id).getBlob());
  Logger.log(text);
  Logger.log(JSON.stringify(checkReceipt_(text, sheet_()), null, 1));
}
