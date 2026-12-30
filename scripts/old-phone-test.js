/* Eski iPhone'ların (iOS 14-16.3) tanımadığı yazımları arar. Bunlardan biri bile
   dosyanın tamamını çalışmaz yapabilir; giriş ekranı 2026-12-29'da böyle bozuldu.
   `node scripts/old-phone-test.js` */
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'public', 'js');
const UNSUPPORTED = {
  'geriye bakan düzenli ifade': /\(\?<[=!]/,
  '.at()': /\.at\(/,
  'Object.hasOwn': /Object\.hasOwn\(/,
  structuredClone: /\bstructuredClone\(/,
  'findLast': /\.findLast(Index)?\(/,
  'toSorted / toReversed / toSpliced': /\.to(Sorted|Reversed|Spliced)\(/,
  'Object.groupBy': /\.groupBy\(/,
};

const problems = [];
for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
  fs.readFileSync(path.join(DIR, file), 'utf8').split('\n').forEach((line, i) => {
    for (const [name, re] of Object.entries(UNSUPPORTED)) if (re.test(line)) problems.push(`public/js/${file}:${i + 1} ${name}`);
  });
}
if (problems.length) {
  console.error(`Eski iPhone'larda çalışmayacak ${problems.length} satır:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log("Tamam: eski iPhone'ların tanımadığı yazım yok.");
