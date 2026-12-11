const fs = require('fs');
const path = require('path');

const noBubble = process.argv.includes('--no-bubble');
const apkDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(apkDir, '..');
const androidDir = path.join(apkDir, 'android');
const appDir = path.join(androidDir, 'app');
const mainDir = path.join(appDir, 'src', 'main');
const javaPkgDir = path.join(mainDir, 'java', 'com', 'pluszone', 'gamecounter');
const resDir = path.join(mainDir, 'res');
const manifestPath = path.join(mainDir, 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  throw new Error('Android project not found at ' + androidDir + '. Run npx cap add android first.');
}

// 1. Patch AndroidManifest.xml permissions
let manifest = fs.readFileSync(manifestPath, 'utf8');
const perms = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.VIBRATE',
  'android.permission.POST_NOTIFICATIONS'
];
if (!noBubble) {
  perms.push('android.permission.SYSTEM_ALERT_WINDOW');
}

for (const perm of perms) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n    <application`
    );
  }
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

// 2. Copy native Java files
fs.mkdirSync(javaPkgDir, { recursive: true });
const nativeDir = path.join(apkDir, 'native');

let mainActivity = fs.readFileSync(path.join(nativeDir, 'MainActivity.java'), 'utf8');
if (noBubble) {
  mainActivity = mainActivity.replace(/^\s*registerPlugin\(FloatingBubblePlugin\.class\);\s*\r?\n/m, '');
}
fs.writeFileSync(path.join(javaPkgDir, 'MainActivity.java'), mainActivity, 'utf8');
fs.copyFileSync(path.join(nativeDir, 'RingtonePlugin.java'), path.join(javaPkgDir, 'RingtonePlugin.java'));

if (!noBubble) {
  fs.copyFileSync(path.join(nativeDir, 'BubbleController.java'), path.join(javaPkgDir, 'BubbleController.java'));
  fs.copyFileSync(path.join(nativeDir, 'FloatingBubblePlugin.java'), path.join(javaPkgDir, 'FloatingBubblePlugin.java'));
}

// 3. Copy launcher icons and set background color #2E9E5B
const iconsSrc = path.join(apkDir, 'icons');
if (fs.existsSync(iconsSrc)) {
  for (const entry of fs.readdirSync(iconsSrc)) {
    if (!entry.startsWith('mipmap-')) continue;
    const srcSub = path.join(iconsSrc, entry);
    const dstSub = path.join(resDir, entry);
    fs.mkdirSync(dstSub, { recursive: true });
    for (const file of fs.readdirSync(srcSub)) {
      fs.copyFileSync(path.join(srcSub, file), path.join(dstSub, file));
    }
  }
}

const valuesDir = path.join(resDir, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#2E9E5B</color>\n</resources>\n`,
  'utf8'
);

// 4. Copy alarm.wav to res/raw
const rawDir = path.join(resDir, 'raw');
fs.mkdirSync(rawDir, { recursive: true });
fs.copyFileSync(path.join(rootDir, 'alarm.wav'), path.join(rawDir, 'alarm.wav'));

console.log('Patched Android project' + (noBubble ? ' (--no-bubble)' : ''));
