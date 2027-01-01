# OKZAR: Canlı Okçuluk Skoru

**Aim. Release. Rule.**  
**Tasarım ve geliştirme: DR. YASİN GÖKŞİN** · Y·G APEX™

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yasinphlvn/msu-damyo-okculuk)

Sporcuların kendi telefonlarından anlık bağlanarak seri puanlarını girebildiği, **Müsabaka** ve **Antrenman** modlarının tamamen ayrıldığı, **4 Uluslararası World Archery (WA)** kategorisinde otomatik stil bazlı canlı sıralama sunan ve **Google Drive bulut hafızasına** otomatik kayıt yapabilen tam donanımlı okçuluk skor platformudur.

---

## ✨ Öne Çıkan Özellikler

- **🎬 OKZAR Açılışı:** Nişan, bırakış ve altına saplanan oktan logo doğar; yay kirişiyle çalınan üç notalık ses imzası sloganı getirir. Telefonlar dokunmadan ses çalmadığı için ilk açılış dokunma bekler.
- **🎯 OKZAR Tasarımı:** Gece laciverti, altın sarısı ve resmi World Archery hedef renkleri.
- **🔊 Gerçek Zamanlı Okçuluk Ses & Animasyon Motoru:** Her ok girişinde yay kirişi + ok uçuşu + hedefe saplanma sesi; **10 puan** ve **X (İç 10)** girişlerinde alkış efekti, fanfar ve altın/kırmızı parçacık animasyonları; tam puanlı seride **Mükemmel Seri** kutlaması!
- **🎯 4 Uluslararası World Archery Kategorisi (Ayrı Otomatik Sıralama):**
  1. **Klasik Yay — Kapalı Salon (18m):** 20 seri × 3 ok (60 ok, maks 600 puan)
  2. **Klasik Yay — Açık Hava (70m):** 12 seri × 6 ok (72 ok, maks 720 puan)
  3. **Makaralı Yay — Kapalı Salon (18m):** 20 seri × 3 ok (60 ok, maks 600 puan, WA İç 10 kuralı)
  4. **Makaralı Yay — Açık Hava (50m):** 12 seri × 6 ok (72 ok, maks 720 puan)
  - Her stil **yalnızca kendi kategorisindeki ve kendi modundaki** sporcularla resmi WA eşitlik bozma kuralına (`Toplam Puan → 10+X → X`) göre otomatik sıralanır.
- **🔐 Antrenör Paneli (`/antrenor`, ilk kulübün varsayılan şifresi: `2026`):**
  - Tüm sporcuların canlı puanları, detaylı seri/ok inceleme, anlık atış akışı, **akıllı çoklu cihaz QR kodu (Online HTTPS + Yerel Wi-Fi otomatik algılama)**, **tam ekran QR büyütme**, **sporcu katılım şifresi / QR otomatik doğrulama**, WhatsApp/tek tık davet paylaşımı, müsabaka kilidi, arşivleme ve 4 kategoriyi aynı anda gösteren **Projeksiyon / Salon Ekranı**.
- **📄 Toplu PDF Analizleri:** Yönetici panelindeki sekmeden dönem, mod, kategori ve sporcu seçilir; takım özeti, bireysel analizler, grafikler ve renkli ok dökümü uygulamadaki görünümüyle tek PDF'te alınır.
- **👤 Kalıcı Sporcu Profilleri:**
  - Sporcular kullanıcı adı ve şifreyle kaydolur; istatistiklerini **Profilim** ekranında her cihazdan görür. Profilsiz atış da mümkündür.
  - Profil, oturum özetlerini kendi içinde saklar; ham atış kayıtları silinse de istatistikler kalır.
  - Giriş ekranlarındaki **Şifremi unuttum** düğmesi sporcuyu antrenörüne, antrenörü yöneticiye bildirir. Şifre kendiliğinden değişmez.
  - Ad, bölüm, branş ve sınıf sonradan değişebilir: sporcu **Profilim > Bilgilerimi Düzenle**, yönetici **Sporcu Profilleri > Bilgileri Düzenle**. Atışlar, rekorlar ve kemer hesaba bağlıdır, değişmez.
  - Yönetici, **Sporcu Profilleri** sekmesinden şifre sıfırlayabilir ve profil silebilir.
  - Sporcu **Profilim** ekranından fotoğraf ekler. Fotoğraf, yönetici **Sporcu Profilleri** sekmesinde onaylayınca sıralamada, düelloda ve projeksiyonda görünür; Drive yedeğiyle birlikte saklanır.
  - Render'da kalıcılık için Drive adresini servis ayarlarındaki **Environment** bölümüne `GDRIVE_WEBHOOK_URL` olarak ekleyin. Yalnızca panele yazılan adres yeniden başlatmada kaybolur.
- **🛡️ Puan Güvenliği:**
  - Skor kartını yalnızca onu açan cihaz, profille açıldıysa yalnızca profil sahibi değiştirebilir. Misafir sporcu telefon değiştirirse yönetici, **İncele** penceresinden **Cihaz Değişimine İzin Ver** der.
  - Düzeltilen ve silinen seriler eski değerleriyle kaydedilir ve **İncele** penceresinde görünür.
  - 15 dakikada aynı adresten 8, toplamda 30 hatalı PIN denemesinden sonra yönetici girişi bekletilir.
- **🏟️ Ayrı Kulüpler:** Tek sitede her kulübün sporcuları, sıralaması, düelloları, elemeleri, duyuruları, süresi, arşivi ve yönetici PIN'i ayrıdır (`lib/clubs.js`, `lib/club.js`).
  - **Yönetici (`/yonetici`)** kulüp başvurularını onaylar, kulüp açar ve kapatır, kulüp ve sporcu şifrelerini sıfırlar, her kulübün paneline girer, işlem geçmişini görür. Drive ve yayın adresi gibi sistem ayarları yalnızca yöneticinindir. Şifresini ilk kulübün şifresiyle bir kez belirler; varsayılan şifre kabul edilmez. Unutulursa **Şifremi unuttum** düğmesi, Drive yedeğinin tutulduğu Google hesabının e-postasına 15 dakikalık tek kullanımlık kod gönderir (güncel Apps Script ve `epostaIzniVer` işlevinin bir kez çalıştırılması gerekir). E-posta gelmiyorsa Render'da `OWNER_PASSWORD` tanımlanır.
  - **Antrenör (`/antrenor`)** kulüp koduyla birlikte kendi kullanıcı adı ve şifresiyle ya da ortak kulüp şifresiyle girer, isterse aynı sayfadan yeni kulüp için başvurur. Kendi kulübünün adını değiştirir, yeni sporcuları ve fotoğrafları onaylar, duyuru gönderir. Sporcu onayı panelden kapatılabilir; `ATHLETE_APPROVAL=off` yeni kulüpler için varsayılanı kapatır.
  - **Antrenör hesapları (`lib/coaches.js`):** Kulüpte ilk açılan hesap baş antrenördür; panelin **Antrenörler** sekmesinden hesap açar, kapatır, şifre yeniler, ortak kulüp şifresini değiştirir ve kimin ne yaptığını görür. Ortak şifreyle giriş, baş antrenör veya yönetici kapatana kadar çalışır. Yönetici kulüp şifresini yenilerse ortak giriş yeniden açılır.
  - Sporcu ilk açılışta kulüp kodunu yazar veya kulübün karekodunu okutur; telefon kulübü hatırlar. Kayıtlı sporcu kod yerine kullanıcı adı ve şifresiyle girer, kulübü kendiliğinden bulunur. Kulüp, menüdeki **Kulüp Değiştir** ile değişir. Kulüp ayrımından önce kullanılan telefonlar ve eski karekodlar ilk kulübe girer.
- **🌐 Dil:** Ekranlar Türkçe ve İngilizce kullanılabilir (TR / EN düğmesi, seçim cihazda saklanır). Metinler kodda Türkçe yazılır, İngilizcesi `public/js/lang-en.js` dosyasındadır. Yeni metinden sonra `npm install --no-save acorn && node scripts/i18n-scan.js` eksikleri listeler. Saat uygulaması, Excel dosyaları ve Drive tabloları Türkçedir.
  - Sporcu karekodu okutur ya da kulüp kodunu yazar (`/k/KOD` kısa adrestir). Telefon kulübü hatırlar.
  - Kulüp ayrımından önceki kayıtlar ilk kulübündür (kodu `DAMYO`, `FIRST_CLUB_CODE` ile değişir). Dosyaları, Drive yedeği ve adresleri aynı kalır.
  - Diğer kulüplerin yedeği aynı Drive'da `OKZAR_Kayitlari/Kulupler/KOD` klasöründedir. Yeni kulüp açmadan önce Apps Script kodunu güncelleyip yeni sürüm olarak dağıtın; eski kodla kulüp açılmaz.
- **📴 Bağlantı Kopunca Puan Koruma:** Girilen oklar ve gönderilemeyen seriler telefonda saklanır, bağlantı gelince birer kez gönderilir.
- **⚔️ Eleme Maçları:** Müsabaka sıralamasından 4-32 kişilik tablo kurulur. Klasik yayda set, makaralı yayda toplam puan sistemi uygulanır. Sporcular puanlarını telefondan girer; tablo projeksiyonda canlı izlenir. Tablolar yönetici silene kadar saklanır.
- **🔥 Düello:** Sporcu, **Düello** sekmesinden kendi kategorisindeki çevrimiçi rakibini davet eder veya bağlantı göndererek çağırır. VS girişiyle başlayan maçta oklar set tamamlanınca iki telefonda aynı anda açılır; eşitlikte tek ok atılır. Düello skor kartını ve sıralamayı etkilemez, son hareketten 24 saat sonra silinir.
- **📺 Final Gecesi:** Antrenör panelinde **Projeksiyon Ekranı > Final Gecesi**. Süren düello veya eleme maçı televizyon yayını gibi akar: sporcu tanıtımı, canlı skor, set tamamlanınca tek tek açılan oklar, maçı bitirebilecek son okta "kazanmak için en az 9 gerekiyor" bekleyişi ve kazanan. Tamamlanmamış setin okları perdeye gönderilmez. Canlı nabız yalnızca **Profilim > Saatim** bölümünde ayrıca izin veren sporcuda görünür (saat uygulaması 0.6), saklanmaz.
- **🟥 Ceza Puanı:** Yönetici, panelin **Cezalar** sekmesinden bir sporcuya eksi puan verir. Sonraki okların puanı önce cezadan düşer; ceza bitip yönetici onaylayana kadar sporcu sıralamaya ve yeni eleme tablolarına giremez. Ceza sporcunun sonraki kartında da sürer. Ham atışlar ve analizler değişmez. İptal edilen cezanın puanı geri verilir.
- **👻 Hayalet Rakip:** Sporcu, **Düello** sekmesinde kendi rekoruna ya da izin veren Altın Kemer sahibinin serisine karşı düello yapar. Hayalet, skor kartında art arda atılmış en iyi 15 oku atar; kategoriler karışmaz, eşitlikte kendi serisinden rastgele bir ok atar. Kemer sahibinin izni baştan kapalıdır ve kapatılınca süren düellolar da biter. Sonuç sıralamayı, kemeri ve rekoru değiştirmez (`lib/ghosts.js`, test: `npm run test:ghost`).
- **⏱️ Resmî Atış Süresi:** Yönetici panelindeki **Atış Süresi** sekmesinden yürütülür, `/sure` adresi projeksiyona yansıtılır. World Archery Kitap 3 (27.01.2026) kurallarıyla: 10 sn hazırlık (2 sinyal), atış (1 sinyal), son 30 sn sarı ışık, puanlama (3 sinyal), acil durdurma (5 sinyal). Salonda 3, açık havada 6 ok; ok başına 30 veya 40 sn; AB/CD dönüşümü; finalde ok başına 20 sn sıralı atış. Düelloda iki taraf hazır olunca başlar, antrenmanda isteğe bağlıdır.
- **🎯 Hedefler, Rozetler ve Karşılaştırma:** Yönetici, kayıtlı sporcuya hedef ve not verir. Sporcu ilerlemesini ve rozetlerini **Profilim** ekranında görür. En çok 4 sporcunun 12 haftalık ortalaması karşılaştırılabilir.
- **🏹 Yay Ayarı ve Atış Değerlendirme:** Sporcu **Hedefte işaretle** ile okun yerini dokunarak girer, istediğinde **Atışlarımı Değerlendir**'e basar. Kurallar `public/js/tuning.js` içindedir, kaynakları dosyanın başında yazar.
  - Nişangâh önerisi en az 3 seri ve 9 okta aynı yöndeki belirgin kaymada çıkar; dağınık grupta önce tekrar önerilir. Dikey/yatay uzama, son serilerde açılma ve aşağı inme ayrıca bildirilir.
  - **Yay Kartım** klasik ve makaralı yay ayarlarını, mesafe başına nişangâh değerlerini ve ayar geçmişini profilde saklar; ayar öncesi ve sonrası grupları karşılaştırır.
  - **Ayar Testleri:** klasikte tüysüz ok ve uzaklaşarak atış; makaralıda kâğıt, tüysüz ok ve uzaklaşarak atış. Sağ ve sol el ayrı yorumlanır.
  - **Oklarım** numaralı okların yerlerini karşılaştırır ve gruptan sürekli ayrılan oku gösterir. Açık havada işaretlenen rüzgâr, rüzgârla aynı yöndeki kaymada kalıcı nişangâh önerisini durdurur.
- **🧰 Malzeme Bakımı:** **Yay ve Atış > Bakım** sekmesi kiriş, mum, makaralıda yıllık servis tarihini ve o günden beri atılan oku izler; zamanı gelince atış hazırlığı ekranında ve (kiriş ile servis için) antrenör listesinde hatırlatır. Her atıştan önce kiriş, kol ve ok kontrolü listesi vardır. Sınırlar Hoyt ve Easton kılavuzlarındandır, kaynakları `public/js/gear-rules.js` başında yazar.
- **📖 Sezon Hikâyem:** Kayıtlı sporcu **Profilim** ekranından sezon özetini dokunarak izler, son sayfada başarı kartını seçip görsel ya da video olarak paylaşır: ok sayısı, en iyi tur, ortalama gelişimi, düellolar, Altın Kemer ve haftanın okçusu birincilikleri. Salon sezonu 1 Ekim - 31 Mart, açık hava sezonu 1 Nisan - 30 Eylül'dür (`lib/season-story.js`). Bitmiş düelloların yalnızca sonucu 400 gün saklanır; rakibin adı paylaşılan karta yazılmaz, süren cezası olan sporcu paylaşamaz.
  - Her kart tek başarıyı anlatır: rekor, Altın Kemer, unvan, haftanın okçusu, gelişim, düello, emek (`lib/story-cards.js`, `public/js/story-cards.js`). Elmas çerçeve yalnızca rekor kırana ve kemeri elinde tutana çıkar.
  - Sekiz unvan (Buz Gibi, Son Ok Ustası, Düello Avcısı, Yükselen Yıldız, Son Düzlük Ustası, Altın Göz, Metronom, Yorulmaz) sporcunun kendi kayıtlarından hesaplanır ve gerekçesiyle görünür.
  - 11 saniyelik dikey videoyu telefon kendisi hazırlar (WebCodecs, `public/js/card-video.js`), sunucuya video gitmez. Desteklemeyen telefonda yalnızca görsel paylaşılır.
  - Resmî tur bitince kişisel rekor kırıldıysa kart kendiliğinden açılır; kemer düellosu kazanılınca sonuç ekranında kart düğmesi çıkar. Karekod kulübün sayfasını açar, katılım şifresi içermez.
- **📅 Antrenmanım:** Haftalık plan, ok yükü ve müsabaka hazırlığı (`public/js/training-rules.js`, `lib/training.js`). Güç çalışmaları antrenör onayından sonra açılır. Omuz durumu yalnızca sporcunun izniyle saklanır, antrenöre ancak ayrıca paylaşılırsa gösterilir.
- **🔥 Baskı Antrenmanı:** Son 64'ten finale altı maç anı (`public/js/pressure-rules.js`, `lib/pressure.js`). Gereken puan sporcunun kendi atış dağılımından seçilir. Sonuçlar sıralamaya girmez, oklar yüke eklenir. Baskı altındaki başarı, normal atışa göre beklenenle karşılaştırılır; şansla açıklanabilen fark bulgu sayılmaz. Test: `npm run test:pressure`.
  - **Gelişimim** son 120 günün oturumlarından en çok puan kazandıracak adımları, eğilimi, ısınma ve yorulma etkisini, müsabaka farkını çıkarır (`public/js/insights.js`). Rastgele dalgalanma bulgu sayılmaz; çıkan adımlar haftalık plana girer.
  - **Tahminim** son 60 günün oturumlarından beklenen yarışma puanı aralığını, hesabın geçmiş turlarda ne kadar tuttuğunu ve puanın hangi halkada, turun hangi bölümünde, hedefin hangi yanında kaybedildiğini gösterir (`public/js/score-forecast.js`). Aynı bölüm antrenör ekranında da vardır.
- **🧑‍🏫 Antrenör Ekranı:** Yönetici panelinde **Sporcu Profilleri > Sporcuyu Aç**; değerlendirme, ayar geçmişi, yük, müsabaka, numaralı oklar ve plan onayı.
- **🗑️ Hesap Silme ve Gizlilik:** Sporcu hesabını **Profilim > Hesabımı sil** bölümünden ya da uygulama yüklü değilse `/hesap-sil` sayfasından şifresiyle siler. Silme emri önce Drive yedeğine yazılır; yazılamazsa hesap silinmez. Ardından atış arşivi ve eski yedek kopyaları temizlenir, eski bir yedek hesabı geri getiremez. Yeni bir kişisel kayıt türü eklenince `lib/erasure.js` içindeki `forget` da güncellenmelidir. Eski kopyaların temizliği için Apps Script kodunun güncel sürümü gerekir. Metinler: `/gizlilik`, `/kvkk`, `/acik-riza`.
- **✅ Karekodla Yoklama:** Antrenör panelin **Yoklama** sekmesinden **Karekodu Göster**'e basar; sporcu telefonunun kamerasıyla okutur (ya da ekrandaki 6 haneli kodu menüdeki yoklama satırına yazar) ve profiliyle geldi sayılır. Kod 30 saniyede bir değişir, en çok 3 dakika geçerlidir; daha eski bir fotoğraf geçmez. Antrenör gelenleri ve gelmeyenleri tek listede görür, elle **Geldi / İzinli / Gelmedi** işaretler, son 30 günü düzeltebilir. Yalnızca onaylı profiller listelenir (`lib/attendance.js`, test: `npm run test:attendance`).
- **🔔 Duyurular:** Yönetici **Duyurular** sekmesinden herkese veya seçtiği sporculara duyuru gönderir, kimin okuduğunu görür ve duyuruyu silebilir. Uygulaması açık olan sporcu anında, diğerleri uygulamayı açınca görür. Bireysel duyuru yalnızca alıcısına gönderilir (`lib/announcements.js`). Uygulama kapalıyken telefona bildirim gitmez.
- **🗄️ Kalıcı Veritabanı:** Render ortam değişkenlerine `DATABASE_URL` (PostgreSQL, örneğin ücretsiz Neon) eklenince bütün kulüplerin kayıtları veritabanında durur; değişiklik saniyenin altında yazılır, açılışta kayıtlar oradan gelir (`lib/database.js`).
  - Boş veritabanı ilk açılışta Drive yedeğinden kendiliğinden dolar. Drive yedeği ve arşivi aynen sürer; 24 saatte arşive giden atışların kopyası veritabanında da kalır.
  - Veritabanına ulaşılamazsa uygulama Drive ile çalışmayı sürdürür, bağlantı gelince ikisi birleşir. Durum `/api/health` içindeki `database` alanında ve `/yonetici` sayfasındadır.
  - Bireysel Okçu alanı da kendi satırlarında durur. Veritabanı bağlıyken eski Apps Script kulüp açmayı engellemez; o kulübün Drive yedeği betik güncellenince başlar.
  - `DATABASE_URL` yoksa her şey eskisi gibi çalışır. Test: `TEST_DATABASE_URL=... npm run test:database` (deneme veritabanı ister, canlı adresi yazmayın).
- **☁️ Google Drive Otomatik Bulut Hafıza:**
  - `scripts/google-drive-sync.gs` Apps Script köprüsü ile kişisel Google Drive'ınızda otomatik **`OKZAR_Kayitlari`** klasörü, canlı **Google E-Tablo (Sheets)** ve tek tıkla geri yüklenebilir **JSON Bulut Yedeği** oluşturur.
  - **24 saat sonra arşiv:** Son atışının üzerinden 24 saat geçen kayıtlar Drive'daki aylık `Atis_Arsivi_YYYY-AA.json` dosyasına ve E-Tablo'nun **Kalıcı Arşiv** sekmesine yazılır. Kayıt Drive'dan geri okunup doğrulandıktan sonra uygulamadan silinir; doğrulanamazsa silinmez. Yönetici analizleri ve CSV çıktıları arşivi de içerir. Sunucu uykudaysa arşivleme uyandığında yapılır.
  - **Drive'ı daha önce bağladıysanız** arşivleme için Apps Script kodunu güncelleyin: yönetici panelinden güncel kodu kopyalayıp aynı projeye yapıştırın, ardından *Dağıt → Dağıtımları yönet → Düzenle → Yeni sürüm* ile dağıtın. Link değişmez.

---

## 🖥️ Masaüstü Başlatma Kısayolu Kurulumu (Tek Tıkla)

- **Windows:** `MASAUSTU-KISAYOL-OLUSTUR.bat` dosyasını çift tıklayın → Masaüstünüzde **`OKZAR Baslat`** kısayolu otomatik oluşur.
- **macOS:** `MASAUSTU-KISAYOL-OLUSTUR.command` dosyasını çift tıklayın → Masaüstünüzde **`OKZAR-Baslat.command`** oluşur.
- **Linux:** `./MASAUSTU-KISAYOL-OLUSTUR.sh` çalıştırın → Masaüstünüzde **`OKZAR Başlat`** kısayolu oluşur.

> Masaüstü kısayolunu açtığınızda sunucu başlar, ücretsiz **Cloudflare HTTPS** tüneli açılır, Yönetici Panelindeki **QR kodu bu HTTPS linkine otomatik güncellenir** ve tarayıcı otomatik açılır. İnternet yoksa aynı ağdaki **Wi-Fi / Hotspot IP** adresiyle çalışmaya devam eder.

---

## 📱 Tüm Cihazlarda QR & Şifre Paylaşımı

1. Antrenör panelinden (`/antrenor`) **Oturum, Kilit & Arşivler** sekmesine girerek isterseniz **Sporcu Katılım Şifresi** belirleyip *"Katılımda QR veya Şifre Zorunlu Olsun"* seçeneğini açabilirsiniz.
2. **QR Kodunu Büyüt** ile ekrana yansıtılan QR kodu okutan tüm telefon/tabletler (`?code=...` üzerinden) şifreyi otomatik doğrulayarak hemen katılır.
3. **Davet Linki & Şifre Paylaş** butonuyla link ve şifreyi WhatsApp/SMS üzerinden paylaşabilirsiniz; linki manuel açan cihazlar paylaşılan şifreyi girerek bağlanır.

---

## 🚀 Ücretsiz Online Yayınlama

### Seçenek 1: Render.com (7/24 Kalıcı HTTPS Link — Ücretsiz)
1. Yukarıdaki **Deploy to Render** butonuna tıklayın veya Render.com üzerinden `render.yaml` Blueprint ile dağıtın.
2. Render'ın verdiği `https://….onrender.com` linkini tüm cihazlarda kullanın.

### Seçenek 2: Bilgisayardan Tek Tıkla Online (`START-FREE-ONLINE.bat` / `.command`)
- Masaüstündeki başlatma kısayoluna çift tıklayın — Cloudflare Tunnel anında ücretsiz HTTPS linki üretir ve QR kodunu günceller.

---

## ⌚ Samsung Saat (Galaxy Watch 4 ve üzeri, deneme sürümü)

Saat uygulaması `wear/` klasöründedir (Wear OS 3+). Antrenman, müsabaka, düello ve eleme maçlarında her okta **ATTIM**'a basılır, seri sonunda puan saatten girilir. Süren düello veya eleme maçı skor kartının önüne geçer, biten maçın sonucu saatte görünür. Düello saatten de başlatılır: **Düello**'ya dokunup rakip seçilir, gelen davet saatten kabul edilir; puan ve izin verildiyse atış anı nabzı sporcunun profiline kaydedilir.

- **Derleme:** GitHub'daki "Saat uygulaması" iş akışı `okzar-saat.apk` dosyasını üretir ve Wear OS emülatöründe dener. Yerelde: `cd wear && ./gradlew assembleRelease` (Android SDK gerekir).
- **Kurulum:** Saatte geliştirici seçenekleri ve kablosuz hata ayıklama açılır, aynı Wi-Fi'deki bilgisayardan `adb pair`, `adb connect` ve `adb install okzar-saat.apk` çalıştırılır.
- **Eşleştirme:** Saatteki 6 haneli kod telefonda **Profilim > Saatim** bölümüne yazılır.
- **Nabız ve puan analizi:** Aynı bölümde seriler nabza göre düşük, orta ve yüksek diye üçe ayrılıp ok ortalamaları karşılaştırılır. Her kategori ayrı hesaplanır ve en az 12 nabızlı seri ister (`lib/pulse-analysis.js`).
- **Nabız:** Sağlık verisidir. Yalnızca açık izinle saklanır, sadece sporcunun kendi profilinde görünür. Final Gecesi perdesindeki canlı nabız ayrı izin ister ve saklanmaz (`lib/final-night.js`).

---

## 📲 Android Uygulaması (Google Play)

`mobile/` klasörü, sporcu arayüzünü (`public/`) gerçek bir telefon uygulamasına çevirir. Arayüz uygulamanın içindedir, kayıtlar sunucuda durur. Altyapı Capacitor'dır; aynı klasörden sonra iPhone uygulaması da çıkarılabilir (`npx cap add ios`, Mac gerekir).

- **İnternetsiz:** Uygulama bağlantı yokken açılır, açık skor kartına puan girilir, seriler bağlantı gelince gönderilir.
- **Karekod ve kamera:** Kulüp, düello ve yoklama karekodları uygulamanın içinden okunur; profil fotoğrafı kamerayla çekilir.
- **Bildirim:** Duyuru ve düello daveti uygulama kapalıyken de gelir (Firebase kurulumu gerekir).
- Antrenör ve yönetici sayfaları tarayıcıda açılır.

**Deneme sürümü:** [okzar.apk](https://github.com/yasinphlvn/msu-damyo-okculuk/releases/download/mobil-deneme/okzar.apk) dosyasını telefonda indirip açın, "bilinmeyen uygulama" iznini verin. Google Play sürümüne geçerken önce bunu kaldırın; imzaları farklıdır.

**Arayüz değişince:** Site hemen güncellenir, uygulama ise mağazaya yeni sürüm yüklenince. Sunucu eski uygulamayla çalışamayacak biçimde değişirse `lib/store-app.js` içindeki `MIN_BUILD` artırılır; eski sürüm kullanıcıyı mağazaya yönlendirir.

Ayarlar (hiçbiri depoya yazılmaz):

| Nerede | Ad | Ne işe yarar |
| --- | --- | --- |
| GitHub → Settings → Secrets → Actions | `PLAY_UPLOAD_KEYSTORE`, `PLAY_UPLOAD_PASSWORD` | Play'e yüklenecek `okzar-play.aab` dosyasını imzalar (PKCS12, base64; anahtar adı `okzar`) |
| GitHub → aynı yer | `GOOGLE_SERVICES_JSON` | Uygulamada bildirimi açar (Firebase'deki Android uygulamasının dosyası) |
| Render → Environment | `FIREBASE_SERVICE_ACCOUNT` | Sunucunun bildirim göndermesi (Firebase hizmet hesabı JSON'u) |
| Render → Environment | `ANDROID_CERT_SHA256` | okzar bağlantılarının doğrudan uygulamada açılması (Play Console → Uygulama imzalama) |

Derleme ve emülatör denemesi GitHub Actions'taki "Mağaza uygulaması" iş akışındadır. Yerelde Node 24 ve Android SDK gerekir: `cd mobile && npm ci && npm run sync && npx cap open android`.

## 💻 Yerel Çalıştırma & Test

```bash
npm install
npm run online   # Sunucu + Otomatik HTTPS Tünel + Yönetici Paneli
# veya yalnızca yerel sunucu:
npm start
```

- **Sporcu & Giriş Ekranı:** `http://localhost:3000/`
- **Antrenör Paneli:** `http://localhost:3000/antrenor` (Kulüp kodu `DAMYO`, varsayılan şifre `2026`)
- **Yönetici Paneli:** `http://localhost:3000/yonetici`
- **Otomatik Doğrulama & Yük Testi:** `npm test`
- **Profil Testi (kendi sunucusunu açar):** `npm run test:profiles`
- **Puan Güvenliği Testi (kendi sunucusunu açar):** `npm run test:guard`
- **Drive Arşiv Testi (sunucu gerektirmez):** `npm run test:archive`
- **Eleme, Hedef ve Bağlantı Testi (kendi sunucusunu açar):** `npm run test:features`
- **Ceza Puanı Testi (kendi sunucusunu açar):** `npm run test:penalty`
- **Akıllı Saat Testi (kendi sunucusunu açar):** `npm run test:watch`
- **Final Gecesi Testi (kendi sunucusunu açar):** `npm run test:final`
- **Atış Süresi Testi (kendi sunucusunu açar):** `npm run test:clock`
- **Yay Ayarı ve Değerlendirme Testi (kendi sunucusunu açar):** `npm run test:tuning`
- **Malzeme Bakımı Testi (kendi sunucusunu açar):** `npm run test:gear`
- **Antrenman ve Antrenör Ekranı Testi (kendi sunucusunu açar):** `npm run test:training`
- **Profil Fotoğrafı Testi (kendi sunucusunu açar):** `npm run test:photos`
- **Hesap Silme Testi (kendi sunucusunu açar):** `npm run test:erasure`
- **Kulüp Ayrımı Testi (kendi sunucusunu açar):** `npm run test:clubs`
- **Antrenör Hesapları Testi (kendi sunucusunu açar):** `npm run test:coaches`
- **Duyuru Testi (kendi sunucusunu açar):** `npm run test:announcements`
