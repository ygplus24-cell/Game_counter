const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..', '..');
const wwwDir = path.resolve(__dirname, '..', 'www');

const files = [
  'index.html',
  'styles.css',
  'core.js',
  'db.js',
  'erp.js',
  'app.js',
  'sw.js',
  'manifest.json',
  'alarm.wav',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'screenshot-mobile.png',
  'screenshot-wide.png'
];

fs.mkdirSync(wwwDir, { recursive: true });

for (const file of files) {
  const src = path.join(rootDir, file);
  const dst = path.join(wwwDir, file);
  if (!fs.existsSync(src)) {
    throw new Error('Missing web asset: ' + src);
  }
  fs.copyFileSync(src, dst);
}

console.log('Copied ' + files.length + ' web files to apk/www');
