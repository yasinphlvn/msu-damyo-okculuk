/* ==========================================================================
   Yönetici: sporcunun adını, bölümünü, branşını ve sınıfını düzeltme
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const FIELDS = ['name', 'department', 'branch', 'rankTitle'];
  const S = { opts: null, profiles: [], id: '' };

  const text = (p) => [p.department, p.branch, p.rankTitle].filter(Boolean).join(' • ');
  const close = () => $('identity-modal').classList.add('hidden');

  function showError(message) {
    $('identity-error').textContent = message;
    $('identity-error').classList.toggle('hidden', !message);
  }

  function open(id) {
    const p = S.profiles.find((x) => x.id === id);
    if (!p) return;
    S.id = id;
    const inputs = $('identity-form').elements;
    for (const field of FIELDS) inputs.namedItem(field).value = p[field];
    $('identity-username').textContent = `@${p.username}`;
    showError('');
    $('identity-modal').classList.remove('hidden');
    inputs.namedItem('name').focus();
  }

  async function save(e) {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const resp = await S.opts.adminFetch(`/api/admin/profiles/${encodeURIComponent(S.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, form.elements.namedItem(f).value]))),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error);
      close();
      S.opts.showToast('Sporcu bilgileri güncellendi.', 'success');
      S.opts.reload();
    } catch (err) {
      showError(err.message || 'Bilgiler kaydedilemedi.');
    } finally {
      btn.disabled = false;
    }
  }

  function init(opts) {
    S.opts = opts;
    $('adm-pane-profiles').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-identity-edit]');
      if (btn) open(btn.dataset.identityEdit);
    });
    $('identity-close').addEventListener('click', close);
    $('identity-modal').addEventListener('click', (e) => {
      if (e.target === $('identity-modal')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    $('identity-form').addEventListener('submit', save);
  }

  window.AdminIdentity = { init, text, update: (profiles) => { S.profiles = profiles; } };
})();
