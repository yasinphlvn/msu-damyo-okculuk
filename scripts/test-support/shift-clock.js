/* Test yardımcısı: `node -r` ile yüklenir; CLOCK_FILE içindeki milisaniye kadar ileri saat gösterir. */
const fs = require('fs');
const RealDate = Date;
const shift = () => (fs.existsSync(process.env.CLOCK_FILE) ? Number(fs.readFileSync(process.env.CLOCK_FILE, 'utf8')) : 0);
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [RealDate.now() + shift()]));
  }
  static now() {
    return RealDate.now() + shift();
  }
};
