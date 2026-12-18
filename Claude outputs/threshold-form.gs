/**
 * THE THRESHOLD — registration form builder
 * In script.google.com, open your existing project, click + (Add a file) → Script,
 * name it "threshold", paste this whole file, Save, choose "buildThresholdForm" and Run.
 * Then copy the FIELD IDS block from the Execution log and send it to Claude.
 */
function buildThresholdForm() {
  var form = FormApp.create('THE THRESHOLD | Registration');
  form.setDescription('THE THRESHOLD · 26 December 2026 · 2:00 – 5:00 PM · Carla’s House, Maadi');
  form.setCollectEmail(false);
  form.setConfirmationMessage('You’re one step closer to the threshold. With love, Nada & Mina');
  try { form.setRequireLogin(false); } catch (e) {}

  form.addTextItem().setTitle('Full Name').setRequired(true);
  form.addTextItem().setTitle('Email Address').setRequired(true)
    .setValidation(FormApp.createTextValidation().requireTextIsEmail().build());
  form.addTextItem().setTitle('Mobile / WhatsApp Number').setRequired(true);
  form.addMultipleChoiceItem().setTitle('Is this your first experience with us?')
    .setChoiceValues(['Yes', 'No']).setRequired(true);
  form.addCheckboxItem().setTitle('Updates (optional)')
    .setChoiceValues(['Yes']).setRequired(false);

  var ss = SpreadsheetApp.create('THE THRESHOLD — Registrations (private)');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  try { ss.setSpreadsheetTimeZone('Africa/Cairo'); } catch (e) {}

  // Field IDs for the website form
  var resp = form.createResponse();
  form.getItems().forEach(function (it) {
    var t = it.getType();
    if (t === FormApp.ItemType.TEXT) resp.withItemResponse(it.asTextItem().createResponse('x'));
    else if (t === FormApp.ItemType.MULTIPLE_CHOICE) resp.withItemResponse(it.asMultipleChoiceItem().createResponse('Yes'));
    else if (t === FormApp.ItemType.CHECKBOX) resp.withItemResponse(it.asCheckboxItem().createResponse(['Yes']));
  });
  var ids = resp.toPrefilledUrl().match(/entry\.\d+/g) || [];
  var titles = form.getItems().map(function (it) { return it.getTitle(); });
  Logger.log('FORM LINK: ' + form.getPublishedUrl());
  Logger.log('FIELD IDS:\n' + ids.map(function (id, i) { return id + '  ←  ' + titles[i]; }).join('\n'));
  Logger.log('SHEET (private): ' + ss.getUrl());
  Logger.log('IMPORTANT: open the form → Settings → Responses → turn OFF "Restrict to users in MediHiveRx".');
}
