# 🏹 MSÜ Deniz Astsubay Meslek Yüksekokulu — Okçuluk Takımı Canlı Skor Sistemi

**Y·G APEX™ — Sports Science & Precision Systems**  
*Sistem Mimarisi & Tasarım: **Dr. Yasin Gökşin***

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yasinphlvn/msu-damyo-okculuk)

Milli Savunma Üniversitesi Deniz Astsubay Meslek Yüksekokulu Okçuluk Takımı için geliştirilmiş; sporcuların kendi telefonlarından anlık bağlanarak seri puanlarını girebildiği, **Müsabaka** ve **Antrenman** modlarının tamamen ayrıldığı, **4 Uluslararası World Archery (WA)** kategorisinde otomatik stil bazlı canlı sıralama sunan ve **Google Drive bulut hafızasına** otomatik kayıt yapabilen tam donanımlı okçuluk skor platformudur.

---

## ✨ Öne Çıkan Özellikler

- **🎬 EA-Games Tarzı Marka Açılışı (`Y·G APEX™`):** Dr. Yasin Gökşin imzalı uluslararası spor bilimleri marka açılış animasyonu, Web Audio sinematik ok/yay ses tasarımı ve uygulama içi etkileşimli marka vitrini.
- **🇹🇷 Deniz Astsubay & Modern Okçuluk Teması:** Türk Deniz Kuvvetleri laciverti, tören pirinç altını, Türk kırmızısı vurgular, özel çapa + ok + ay-yıldız arması ve resmi World Archery hedef halkası renkleri.
- **🔊 Gerçek Zamanlı Okçuluk Ses & Animasyon Motoru:** Her ok girişinde yay kirişi + ok uçuşu + hedefe saplanma sesi; **10 puan** ve **X (İç 10)** girişlerinde alkış efekti, fanfar ve altın/kırmızı parçacık animasyonları; tam puanlı seride **Mükemmel Seri** kutlaması!
- **🎯 4 Uluslararası World Archery Kategorisi (Ayrı Otomatik Sıralama):**
  1. **Klasik Yay — Kapalı Salon (18m):** 20 seri × 3 ok (60 ok, maks 600 puan)
  2. **Klasik Yay — Açık Hava (70m):** 12 seri × 6 ok (72 ok, maks 720 puan)
  3. **Makaralı Yay — Kapalı Salon (18m):** 20 seri × 3 ok (60 ok, maks 600 puan, WA İç 10 kuralı)
  4. **Makaralı Yay — Açık Hava (50m):** 12 seri × 6 ok (72 ok, maks 720 puan)
  - Her stil **yalnızca kendi kategorisindeki ve kendi modundaki** sporcularla resmi WA eşitlik bozma kuralına (`Toplam Puan → 10+X → X`) göre otomatik sıralanır.
- **🔐 Yönetici Komuta Paneli (`/admin`, Varsayılan PIN: `2026`):**
  - Tüm sporcuların canlı puanları, detaylı seri/ok inceleme, anlık atış akışı, QR kod katılım, müsabaka kilidi, arşivleme ve 4 kategoriyi aynı anda gösteren **Projeksiyon / Salon Ekranı**.
- **☁️ Google Drive Otomatik Bulut Hafıza:**
  - `scripts/google-drive-sync.gs` Apps Script köprüsü ile kişisel Google Drive'ınızda otomatik **`MSU_DAMYO_Okculuk_Kayitlari`** klasörü, canlı **Google E-Tablo (Sheets)** ve tek tıkla geri yüklenebilir **JSON Bulut Yedeği** oluşturur.

---

## 🚀 Ücretsiz Online Yayınlama

### Seçenek 1: Render.com (Kalıcı HTTPS Link — Ücretsiz)
1. Bu projeyi GitHub hesabınıza yükleyin.
2. Render.com üzerinden `render.yaml` Blueprint ile dağıtın.
3. Oluşan `https://msu-damyo-okculuk.onrender.com` linkini sporcularla paylaşın.

### Seçenek 2: Bilgisayardan Tek Tıkla Online (`START-FREE-ONLINE.bat`)
- Windows'ta `START-FREE-ONLINE.bat`, macOS/Linux'ta `START-FREE-ONLINE.command` dosyasını çalıştırın — Cloudflare Tunnel anında ücretsiz HTTPS linki üretir.

---

## 💻 Yerel Çalıştırma & Test

```bash
npm install
npm start
```

- **Sporcu & Giriş Ekranı:** `http://localhost:3000/`
- **Yönetici Komuta Paneli:** `http://localhost:3000/admin` (Varsayılan PIN: `2026`)
- **Otomatik Doğrulama & Yük Testi:** `npm test`
