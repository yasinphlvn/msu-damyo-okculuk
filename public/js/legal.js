/* Yasal metinlerde veri sorumlusu ve iletişim bilgisi yönetici panelinden gelir. */
(function () {
  'use strict';

  const { controller, contact } = window.OKZAR_SITE;
  const isEn = window.I18n.lang === 'en';
  for (const box of document.querySelectorAll('[data-controller]')) {
    box.textContent = controller || (isEn ? 'The site manager has not entered this yet.' : 'Site yöneticisi bu bilgiyi henüz eklemedi.');
  }
  for (const box of document.querySelectorAll('[data-contact]')) {
    if (!contact) {
      box.textContent = isEn ? 'Ask your coach until an address is added here.' : 'Buraya bir adres eklenene kadar antrenörüne başvurabilirsin.';
      continue;
    }
    const link = document.createElement('a');
    link.href = `mailto:${contact}`;
    link.textContent = contact;
    box.replaceChildren(link);
  }
})();
