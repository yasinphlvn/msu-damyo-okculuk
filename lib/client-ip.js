// Sitenin arkasında çalıştığı vekil sunucular ziyaretçinin adresini başlıkta taşır. Render'ın önündeki
// Cloudflare "cf-connecting-ip" başlığını kendisi yazar; "x-forwarded-for" başlığının başını ise ziyaretçi
// uydurabilir. Deneme sınırları adrese göre saydığı için güvenilir olan tek değer bırakılır.

/** @param {import('http').Server} server istekleri, dinleyiciler görmeden önce düzeltir */
function trustProxyAddress(server) {
  if (!process.env.RENDER) return;
  const fix = (req) => {
    const ip = req.headers['cf-connecting-ip'];
    if (ip) req.headers['x-forwarded-for'] = String(ip);
  };
  server.prependListener('request', fix);
  server.prependListener('upgrade', fix);
}

module.exports = { trustProxyAddress };
