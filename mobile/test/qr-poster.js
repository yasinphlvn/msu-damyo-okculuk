/* Emülatörün sanal odasında kameranın tam karşısına okutulacak karekodu asar.
   Küçük ve ortadadır: okuyucu yalnızca ekrandaki çerçevenin içine bakar.
   Oda emülatör açılırken okunur, bu yüzden emülatörden önce çalışır. */
import fs from 'node:fs';
import path from 'node:path';
import QRCode from '../../node_modules/qrcode/lib/index.js';

const room = path.join(process.env.ANDROID_HOME, 'emulator/resources');
await QRCode.toFile(path.join(room, 'okzar.png'), 'http://127.0.0.1:3995/?k=DAMYO', { width: 600 });
fs.appendFileSync(path.join(room, 'Toren1BD.posters'), '\nposter okzar\nsize 0.6 0.6\nposition 0.05 -0.25 -1.8\nrotation 0 0 0\ndefault okzar.png\n');
