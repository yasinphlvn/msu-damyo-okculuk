/* Uygulama dışından hesap silme sayfası (/hesap-sil) */
(function () {
  'use strict';

  const RETRY_MS = 3000;
  const $ = (id) => document.getElementById(id);
  let clubs = []; // bu kullanıcı adı ve şifrenin açtığı hesaplar

  function say(message) {
    $('erase-note').textContent = message;
    $('erase-note').classList.toggle('hidden', !message);
  }

  async function post(path, body, token) {
    for (;;) {
      const resp = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      }).catch(() => {
        throw new Error('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
      });
      const data = await resp.json().catch(() => ({}));
      if (data.ok) return data;
      if (!data.notReady) throw new Error(data.error || 'İşlem tamamlanamadı.');
      say('Sunucu uyanıyor, bekle...');
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }

  /** Aynı ad ve şifre birden çok kulüpteyse hangisinin silineceğini sorar. */
  async function pickClub(password) {
    if (!clubs.length) {
      clubs = (await post('/api/athlete/find-club', { username: $('erase-username').value, password })).clubs;
      if (clubs.length > 1) {
        $('erase-club').replaceChildren(...clubs.map((c, i) => new Option(c.name, i)));
        $('erase-clubs').classList.remove('hidden');
        throw new Error('Bu bilgilerle birden çok kulüpte hesabın var. Birini seçip yeniden onayla.');
      }
    }
    return clubs[clubs.length > 1 ? Number($('erase-club').value) : 0];
  }

  function forget() {
    clubs = [];
    $('erase-clubs').classList.add('hidden');
  }
  $('erase-username').addEventListener('input', forget);
  $('erase-password').addEventListener('input', forget);

  $('erase-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    const label = btn.textContent;
    const password = $('erase-password').value;
    say('');
    btn.disabled = true;
    btn.textContent = 'Siliniyor, bekle...';
    try {
      const club = await pickClub(password);
      await post(`/k/${club.code}/api/profile/delete`, { password }, club.token);
      $('erase-form').classList.add('hidden');
      $('erase-done').classList.remove('hidden');
    } catch (err) {
      say(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
})();
