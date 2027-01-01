/**
 * ============================================================================
 * OKZAR Canlı Okçuluk Skoru
 * Google Drive Bulut Hafıza Köprüsü (Google Apps Script)
 * ============================================================================
 *
 * KURULUM (Sadece 1 kez, ~60 saniye):
 * 1. Google hesabınızla (Drive hesabınız) https://script.google.com adresine gidin.
 * 2. "Yeni Proje" oluşturun ve bu kodun tamamını yapıştırın.
 * 3. Sağ üstte "Dağıt" (Deploy) -> "Yeni Dağıtım" (New deployment) tıklayın.
 * 4. Tür olarak "Web uygulaması" (Web app) seçin:
 *      - Açıklama: OKZAR Bulut Kayit
 *      - Yürütülecek kişi: Ben (Me)
 *      - Erişimi olan kişiler: Herkes (Anyone)
 * 5. "Dağıt" deyip izinleri onaylayın ve verilen Web Uygulaması URL'sini kopyalayın.
 * 6. Uygulamadaki Yönetici Paneli -> "Google Drive Bulut Hafıza" bölümüne yapıştırın.
 *
 * NE YAPAR?
 * - Google Drive'ınızda otomatik olarak "OKZAR_Kayitlari" klasörü açar.
 * - Her kayıt/güncellemede:
 *     1) "OKZAR_Skor_Tablosu" Google E-Tablosunu canlı günceller
 *        (Müsabaka, Antrenman ve Özet sekmeleri ayrı ayrı, stil sıralı!)
 *     2) "okzar_latest_backup.json" tam yedek dosyasını günceller
 *        (Render yeniden başlasa bile tek tıkla Drive'dan geri yüklenebilir!)
 *     3) Oturum arşivlendiğinde tarih damgalı kalıcı JSON arşivi kaydeder.
 * - Son atışından 24 saat geçen kayıtları kalıcı arşive alır:
 *     "Atis_Arsivi_YYYY-AA.json" dosyaları + E-Tabloda "Kalıcı Arşiv" sekmesi.
 *     Uygulama, kaydı buradan geri okuyup doğrulamadan kendi hafızasından silmez.
 *
 * - Yönetici şifresi unutulursa tek kullanımlık kodu bu Google
 *     hesabının e-postasına gönderir.
 *
 * - İlk kulübün dosyaları "OKZAR_Kayitlari" klasöründedir. Sonradan açılan her
 *     kulübün dosyaları "Kulupler / KOD" alt klasöründe ayrı tutulur.
 *
 * ESKİ SÜRÜMÜ KULLANIYORSANIZ: Bu kodu mevcut projenize yapıştırıp kaydedin. Üstteki
 * listeden "epostaIzniVer" işlevini seçip "Çalıştır" deyin ve izinleri onaylayın. İzin
 * verilmeden dağıtılırsa yedekleme de durur. Deneme e-postası gelince
 * "Dağıt" -> "Dağıtımları yönet" -> kalem simgesi -> Sürüm: "Yeni sürüm" -> "Dağıt".
 * Böylece web uygulaması URL'si değişmez.
 */

var FOLDER_NAME = 'OKZAR_Kayitlari';
var SHEET_NAME = 'OKZAR_Skor_Tablosu';
var BACKUP_JSON_NAME = 'okzar_latest_backup.json';
// Uygulamanın eski adıyla açılmış dosyalar ilk kullanımda yeni ada taşınır.
var LEGACY_NAMES = {};
LEGACY_NAMES[FOLDER_NAME] = 'MSU_DAMYO_Okculuk_Kayitlari';
LEGACY_NAMES[SHEET_NAME] = 'MSU_DAMYO_Okculuk_Skor_Tablosu';
LEGACY_NAMES[BACKUP_JSON_NAME] = 'msu_damyo_latest_backup.json';
var CLUBS_FOLDER_NAME = 'Kulupler';
var CLUB_VERSION = 1;
var CLUB_ = ''; // bu isteğin kulübü; boşsa ilk kulüp
var ARCHIVE_VERSION = 1;
var ARCHIVE_TAB = 'Kalıcı Arşiv';
var ARCHIVE_FILE_PATTERN = /^Atis_Arsivi_(\d{4}-\d{2})\.json$/;
// Uygulamanın okumadığı eski tam yedek kopyaları. Hesabını silen sporcu bunlardan da çıkarılır.
var COPIES_VERSION = 1;
var SHEET_HEADERS = [
  'Oturum', 'Tarih', 'Saat', 'Kayıt Tarihi/Saati', 'Son Güncelleme',
  'Mod', 'Kategori', 'Mesafe',
  'Sıra', 'Ad Soyad', 'Sınıf/Rütbe', 'Toplam Puan',
  '1. Yarı', '2. Yarı', '10+X', 'X', 'Atılan Ok',
  'Seri', 'Ok Ort.', 'En İyi Seri', 'Seri Detayları (Tarih/Saatli)'
];

function selectClub_(e) {
  CLUB_ = (e && e.parameter && e.parameter.club) || '';
  if (CLUB_ && !/^[A-Z0-9]{3,12}$/.test(CLUB_)) throw new Error('Geçersiz kulüp kodu.');
}

// Aynı anda gelen iki istek aynı adla iki klasör açmasın
function getOrCreateSubfolder_(parent, name) {
  var found = parent.getFoldersByName(name);
  if (found.hasNext()) return found.next();
  var lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    found = parent.getFoldersByName(name);
    return found.hasNext() ? found.next() : parent.createFolder(name);
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateFolder_() {
  var root = getOrCreateRootFolder_();
  if (!CLUB_) return root;
  return getOrCreateSubfolder_(getOrCreateSubfolder_(root, CLUBS_FOLDER_NAME), CLUB_);
}

function getOrCreateRootFolder_() {
  var folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  var legacy = DriveApp.getFoldersByName(LEGACY_NAMES[FOLDER_NAME]);
  if (legacy.hasNext()) {
    return legacy.next().setName(FOLDER_NAME);
  }
  return DriveApp.createFolder(FOLDER_NAME);
}

function filesByName_(folder, name) {
  var files = folder.getFilesByName(name);
  if (files.hasNext() || !LEGACY_NAMES[name]) {
    return files;
  }
  var legacy = folder.getFilesByName(LEGACY_NAMES[name]);
  if (legacy.hasNext()) {
    legacy.next().setName(name);
  }
  return folder.getFilesByName(name);
}

function getOrCreateSpreadsheet_(folder) {
  var files = filesByName_(folder, SHEET_NAME);
  if (files.hasNext()) {
    return SpreadsheetApp.openById(files.next().getId());
  }
  var ss = SpreadsheetApp.create(SHEET_NAME);
  var ssFile = DriveApp.getFileById(ss.getId());
  folder.addFile(ssFile);
  DriveApp.getRootFolder().removeFile(ssFile);
  return ss;
}

function sheetRowValues_(r) {
  return [
    r.sessionTitle || '',
    r.dateOnly || '',
    r.timeOnly || '',
    r.createdAtFormatted || r.date || '',
    r.updatedAtFormatted || r.date || '',
    r.mode || '',
    r.discipline || '',
    r.distance || '',
    r.rank || '',
    r.name || '',
    r.rankTitle || '',
    r.totalScore || 0,
    r.firstHalf || 0,
    r.secondHalf || 0,
    r.tensAndXs || 0,
    r.xs || 0,
    r.arrowsShot || 0,
    r.endsCompleted || 0,
    r.averagePerArrow || 0,
    r.bestEnd || 0,
    r.endsSummary || ''
  ];
}

function styleHeader_(sheet, columnCount) {
  var headerRange = sheet.getRange(1, 1, 1, columnCount);
  headerRange.setBackground('#0B1A33');
  headerRange.setFontColor('#F5DE8A');
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function writeSheetTab_(ss, tabName, rows) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }
  sheet.clear();

  var values = [SHEET_HEADERS].concat(rows.map(sheetRowValues_));
  sheet.getRange(1, 1, values.length, SHEET_HEADERS.length).setValues(values);
  styleHeader_(sheet, SHEET_HEADERS.length);
}

function saveJsonFile_(folder, fileName, jsonObj) {
  var content = JSON.stringify(jsonObj, null, 2);
  var files = filesByName_(folder, fileName);
  if (files.hasNext()) {
    var file = files.next();
    file.setContent(content);
    return file;
  }
  return folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
}

// ----------------------------------------------------------------------------
// KALICI ATIŞ ARŞİVİ
// ----------------------------------------------------------------------------
function jsonOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function archiveFileName_(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) throw new Error('Geçersiz arşiv ayı: ' + month);
  return 'Atis_Arsivi_' + month + '.json';
}

function findArchiveFile_(folder, month) {
  var files = folder.getFilesByName(archiveFileName_(month));
  while (files.hasNext()) {
    var file = files.next();
    if (!file.isTrashed()) return file;
  }
  return null;
}

// Bozuk dosyada hata verir; asla boş kabul edip üzerine yazmaz.
function readArchiveRecords_(file) {
  if (!file) return {};
  var parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  if (!parsed || !parsed.records) throw new Error('Arşiv dosyası okunamadı: ' + file.getName());
  return parsed.records;
}

function writeArchiveRecords_(folder, file, month, records) {
  var content = JSON.stringify({ archiveVersion: ARCHIVE_VERSION, month: month, records: records }, null, 2);
  if (file) {
    file.setContent(content);
  } else {
    folder.createFile(archiveFileName_(month), content, MimeType.PLAIN_TEXT);
  }
}

function recordTime_(rec) {
  return new Date(rec.updatedAt || rec.createdAt || 0).getTime() || 0;
}

// Kayıt kimliği son sütundadır; aynı kayıt tekrar gelirse satırı güncellenir.
function archiveSheetIds_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, SHEET_HEADERS.length + 1, lastRow - 1, 1).getValues()
    .map(function (row) { return String(row[0]); });
}

function upsertArchiveRows_(ss, entries) {
  var width = SHEET_HEADERS.length + 1;
  var sheet = ss.getSheetByName(ARCHIVE_TAB);
  if (!sheet) sheet = ss.insertSheet(ARCHIVE_TAB);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, width).setValues([SHEET_HEADERS.concat(['Kayıt No'])]);
    styleHeader_(sheet, width);
  }
  var ids = archiveSheetIds_(sheet);
  var added = [];
  entries.forEach(function (entry) {
    var values = sheetRowValues_(entry.row).concat([entry.id]);
    var at = ids.indexOf(entry.id);
    if (at >= 0) {
      sheet.getRange(at + 2, 1, 1, width).setValues([values]);
    } else {
      added.push(values);
    }
  });
  if (added.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, added.length, width).setValues(added);
  }
}

function archiveRecords_(data) {
  var folder = getOrCreateFolder_();
  var file = findArchiveFile_(folder, data.month);
  var records = readArchiveRecords_(file);
  var entries = [];
  data.records.forEach(function (rec, i) {
    var existing = records[rec.id];
    // Drive'daki kopya daha yeniyse eskisiyle ezme
    if (existing && recordTime_(existing) > recordTime_(rec)) return;
    records[rec.id] = rec;
    entries.push({ id: rec.id, row: data.rows[i] });
  });
  if (entries.length > 0) {
    writeArchiveRecords_(folder, file, data.month, records);
    upsertArchiveRows_(getOrCreateSpreadsheet_(folder), entries);
  }
  return { ok: true, stored: entries.length };
}

function deleteArchivedRecord_(data) {
  var folder = getOrCreateFolder_();
  var file = findArchiveFile_(folder, data.month);
  var records = readArchiveRecords_(file);
  if (records[data.id]) {
    delete records[data.id];
    writeArchiveRecords_(folder, file, data.month, records);
  }
  var sheet = getOrCreateSpreadsheet_(folder).getSheetByName(ARCHIVE_TAB);
  if (sheet) {
    var at = archiveSheetIds_(sheet).indexOf(String(data.id));
    if (at >= 0) sheet.deleteRow(at + 2);
  }
  return { ok: true };
}

function withArchiveLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function listArchiveMonths_(folder) {
  var months = [];
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    var match = ARCHIVE_FILE_PATTERN.exec(file.getName());
    if (match && !file.isTrashed()) {
      months.push({ month: match[1], updatedAt: file.getLastUpdated().getTime() });
    }
  }
  return months;
}

// Canlı yedek ve aylık atış arşivi dışındaki bütün JSON dosyaları
function isCopyName_(name) {
  return /\.json$/.test(name) && name !== BACKUP_JSON_NAME && name !== LEGACY_NAMES[BACKUP_JSON_NAME] && !ARCHIVE_FILE_PATTERN.test(name);
}

function listCopies_(folder) {
  var names = [];
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    if (isCopyName_(file.getName()) && !file.isTrashed()) names.push(file.getName());
  }
  return names;
}

function findCopy_(name) {
  if (!isCopyName_(String(name))) throw new Error('Geçersiz kopya adı.');
  var files = getOrCreateFolder_().getFilesByName(name);
  if (!files.hasNext()) throw new Error('Kopya bulunamadı: ' + name);
  return files.next();
}

function saveCopy_(data) {
  if (!data.copy || !(data.copy.backupState || data.copy.records)) throw new Error('Boş kopya kaydedilmez.');
  findCopy_(data.name).setContent(JSON.stringify(data.copy, null, 2));
  return { ok: true };
}

// Alıcı her zaman bu betiğin sahibidir; istekle başka bir adres verilemez.
function mailOwner_(subject, body) {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), subject, body, { name: 'OKZAR' });
}

function mailOwnerCode_(data) {
  if (!/^\d{8}$/.test(String(data.code))) throw new Error('Geçersiz kod.');
  mailOwner_('OKZAR yönetici şifre sıfırlama kodu',
    'OKZAR yönetici kodun: ' + data.code +
    '\n\n' + Number(data.minutes) + ' dakika geçerlidir ve bir kez kullanılır.' +
    '\nBu kodu kimseyle paylaşma. Kodu sen istemediysen bir şey yapman gerekmez.');
  return { ok: true };
}

// Dağıtmadan önce editörde bir kez çalıştırın: Google izinleri sorar ve deneme e-postası gelir.
function epostaIzniVer() {
  getOrCreateFolder_();
  mailOwner_('OKZAR e-posta denemesi', 'E-posta izni tamam. Şimdi yeni sürümü dağıtabilirsin.');
}

function doPost(e) {
  try {
    selectClub_(e);
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

    if (data.action === 'archive_records') {
      return jsonOutput_(withArchiveLock_(function () { return archiveRecords_(data); }));
    }
    if (data.action === 'archive_delete') {
      return jsonOutput_(withArchiveLock_(function () { return deleteArchivedRecord_(data); }));
    }

    if (data.action === 'copy_save') {
      return jsonOutput_(withArchiveLock_(function () { return saveCopy_(data); }));
    }

    if (data.action === 'owner_mail') {
      return jsonOutput_(mailOwnerCode_(data));
    }

    var folder = getOrCreateFolder_();
    var ss = getOrCreateSpreadsheet_(folder);

    var allRows = Array.isArray(data.rows) ? data.rows : [];
    var compRows = allRows.filter(function (r) { return r.mode === 'Müsabaka'; });
    var trainRows = allRows.filter(function (r) { return r.mode === 'Antrenman'; });

    writeSheetTab_(ss, 'Müsabaka Skorları', compRows);
    writeSheetTab_(ss, 'Antrenman Skorları', trainRows);
    writeSheetTab_(ss, 'Tüm Kayıtlar', allRows);

    // Varsayılan boş "Sayfa1" / "Sheet1" varsa temizle
    var defaultSheet = ss.getSheetByName('Sheet1') || ss.getSheetByName('Sayfa1');
    if (defaultSheet && ss.getSheets().length > 1) {
      ss.deleteSheet(defaultSheet);
    }

    // Güncel tam JSON yedeğini kaydet (geri yükleme için)
    var backupFile = saveJsonFile_(folder, BACKUP_JSON_NAME, data);

    // Eğer oturum arşivleme tetiklendiyse tarih damgalı kalıcı snapshot ekle
    if (data.triggerReason === 'archive_reset') {
      var stamp = Utilities.formatDate(new Date(), 'Europe/Istanbul', 'yyyy-MM-dd_HH-mm');
      saveJsonFile_(folder, 'Arsiv_' + stamp + '.json', data);
    }

    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        syncedAt: new Date().toISOString(),
        rowsSaved: allRows.length,
        folderUrl: folder.getUrl(),
        sheetUrl: ss.getUrl(),
        backupFileUrl: backupFile.getUrl()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({
        ok: false,
        error: String(err)
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'status';
    selectClub_(e);

    if (action === 'club_info') {
      return jsonOutput_({ ok: true, clubVersion: CLUB_VERSION, ownerMail: true, club: CLUB_ });
    }

    var folder = getOrCreateFolder_();

    if (action === 'restore') {
      var files = filesByName_(folder, BACKUP_JSON_NAME);
      if (!files.hasNext()) {
        return ContentService
          .createTextOutput(JSON.stringify({ ok: false, error: 'Drive üzerinde yedek dosyası bulunamadı.' }))
          .setMimeType(ContentService.MimeType.JSON);
      }
      var content = files.next().getBlob().getDataAsString('UTF-8');
      var parsed = JSON.parse(content);
      return ContentService
        .createTextOutput(JSON.stringify({
          ok: true,
          syncedAt: parsed.syncedAt || null,
          backupState: parsed.backupState || null
        }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'archive_info') {
      return jsonOutput_({ ok: true, archiveVersion: ARCHIVE_VERSION, months: listArchiveMonths_(folder), copiesVersion: COPIES_VERSION, copies: listCopies_(folder) });
    }

    if (action === 'copy_read') {
      return jsonOutput_({ ok: true, copy: JSON.parse(findCopy_(e.parameter.name).getBlob().getDataAsString('UTF-8')) });
    }

    if (action === 'archive_month') {
      var month = e.parameter.month;
      return jsonOutput_({ ok: true, month: month, records: readArchiveRecords_(findArchiveFile_(folder, month)) });
    }

    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        service: 'OKZAR Google Drive Köprüsü',
        folderUrl: folder.getUrl()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
