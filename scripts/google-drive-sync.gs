/**
 * ============================================================================
 * MSÜ Deniz Astsubay Meslek Yüksekokulu — Okçuluk Takımı Skor Sistemi
 * Google Drive Bulut Hafıza Köprüsü (Google Apps Script)
 * Brand: Y·G APEX™ — Designed by Dr. Yasin Gökşin
 * ============================================================================
 *
 * KURULUM (Sadece 1 kez, ~60 saniye):
 * 1. Google hesabınızla (Drive hesabınız) https://script.google.com adresine gidin.
 * 2. "Yeni Proje" oluşturun ve bu kodun tamamını yapıştırın.
 * 3. Sağ üstte "Dağıt" (Deploy) -> "Yeni Dağıtım" (New deployment) tıklayın.
 * 4. Tür olarak "Web uygulaması" (Web app) seçin:
 *      - Açıklama: MSU DAMYO Okculuk Bulut Kayit
 *      - Yürütülecek kişi: Ben (Me)
 *      - Erişimi olan kişiler: Herkes (Anyone)
 * 5. "Dağıt" deyip izinleri onaylayın ve verilen Web Uygulaması URL'sini kopyalayın.
 * 6. Uygulamadaki Yönetici Paneli -> "Google Drive Bulut Hafıza" bölümüne yapıştırın.
 *
 * NE YAPAR?
 * - Google Drive'ınızda otomatik olarak "MSU_DAMYO_Okculuk_Kayitlari" klasörü açar.
 * - Her kayıt/güncellemede:
 *     1) "MSU_DAMYO_Okculuk_Skor_Tablosu" Google E-Tablosunu canlı günceller
 *        (Müsabaka, Antrenman ve Özet sekmeleri ayrı ayrı, stil sıralı!)
 *     2) "msu_damyo_latest_backup.json" tam yedek dosyasını günceller
 *        (Render yeniden başlasa bile tek tıkla Drive'dan geri yüklenebilir!)
 *     3) Oturum arşivlendiğinde tarih damgalı kalıcı JSON arşivi kaydeder.
 */

var FOLDER_NAME = 'MSU_DAMYO_Okculuk_Kayitlari';
var SHEET_NAME = 'MSU_DAMYO_Okculuk_Skor_Tablosu';
var BACKUP_JSON_NAME = 'msu_damyo_latest_backup.json';

function getOrCreateFolder_() {
  var folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(FOLDER_NAME);
}

function getOrCreateSpreadsheet_(folder) {
  var files = folder.getFilesByName(SHEET_NAME);
  if (files.hasNext()) {
    return SpreadsheetApp.openById(files.next().getId());
  }
  var ss = SpreadsheetApp.create(SHEET_NAME);
  var ssFile = DriveApp.getFileById(ss.getId());
  folder.addFile(ssFile);
  DriveApp.getRootFolder().removeFile(ssFile);
  return ss;
}

function writeSheetTab_(ss, tabName, rows) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }
  sheet.clear();

  var headers = [
    'Oturum', 'Tarih', 'Saat', 'Kayıt Tarihi/Saati', 'Son Güncelleme',
    'Mod', 'Kategori', 'Mesafe',
    'Sıra', 'Ad Soyad', 'Sınıf/Rütbe', 'Toplam Puan',
    '1. Yarı', '2. Yarı', '10+X', 'X', 'Atılan Ok',
    'Seri', 'Ok Ort.', 'En İyi Seri', 'Seri Detayları (Tarih/Saatli)'
  ];

  var values = [headers];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    values.push([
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
    ]);
  }

  sheet.getRange(1, 1, values.length, headers.length).setValues(values);
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setBackground('#0B1A33');
  headerRange.setFontColor('#F5DE8A');
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function saveJsonFile_(folder, fileName, jsonObj) {
  var content = JSON.stringify(jsonObj, null, 2);
  var files = folder.getFilesByName(fileName);
  if (files.hasNext()) {
    var file = files.next();
    file.setContent(content);
    return file;
  }
  return folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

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
    var folder = getOrCreateFolder_();

    if (action === 'restore') {
      var files = folder.getFilesByName(BACKUP_JSON_NAME);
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

    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        service: 'MSU DAMYO Okçuluk Google Drive Köprüsü (Y·G APEX)',
        folderUrl: folder.getUrl()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
