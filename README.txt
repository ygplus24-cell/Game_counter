PlusZone Game Counter — Setup & User Guide
==========================================

1. INSTALL AS A WEBSITE (PWA)
-----------------------------
- Upload all root web files (index.html, styles.css, core.js, db.js, erp.js,
  app.js, sw.js, manifest.json, alarm.wav, icon-192.png, icon-512.png) to any
  HTTPS static host (Netlify, Cloudflare Pages, GitHub Pages, Vercel, etc.).
- Open the site in Chrome on Android, tap the browser menu (three dots), and
  choose "Install app" (or use the "Install app" button inside Settings).
- After the first load, the app works completely offline.

2. TRY ON A COMPUTER
--------------------
From the project root directory, run:
  python3 -m http.server 8000
Then open http://localhost:8000 in your browser.
Run the logic test suite with:
  node tests.js

3. ERP SETUP (FIREBASE FIRESTORE)
---------------------------------
- Open Settings -> "Plus Game Zone ERP".
- Enter your Firestore Project ID, Web API Key, Database ID (usually
  "(default)"), Collection (usually "erp_state"), and Document ID (leave blank
  if the collection contains only one document).
- Tap "Test connection" to verify access and load active wallets. Pick a
  Default wallet (CASH is selected automatically if available).
- Turn on "Enable ERP sync" and optionally "Auto-send after finishing".
- Sessions finished while offline are queued automatically and sent when back
  online.

4. BUILDING THE ANDROID APK ON GITHUB
-------------------------------------
- Push this repository to GitHub (main or master branch) or run the
  "Build Android APK" workflow manually under Actions -> Run workflow.
- Once finished, download the artifact named "PlusZone-Game-Counter-apk"
  containing app-debug.apk and install it on the shop phone.

5. NOTIFICATIONS, EXACT ALARMS & BATTERY
----------------------------------------
- Open Settings -> "Background alerts" and tap "Allow notifications & exact
  alarms". Grant both permissions so alarms fire even when the screen is off.
- Open Android Settings -> Apps -> PlusZone Game Counter -> Battery and set
  battery usage to "Unrestricted". Without this, Android may delay alarms.
- Use "Test alert (10 s)" in Settings to verify locked-screen ringing.

6. CHOOSING THE ALERT SOUND
---------------------------
- Android APK: In Settings -> "Background alerts", tap "Choose alert sound" to
  pick any ringtone, notification, or alarm sound from the phone. Tap "Use
  default" to restore the built-in alarm sound.
- Website / PWA: Browsers cannot access system ringtones. Use "Choose a sound
  file" in Settings -> "Alarm sound" to upload a custom audio file. For alarms
  while the phone is locked, use the Android app.

7. FLOATING BUBBLE SETUP
------------------------
- The floating "+" bubble is enabled by default in Settings -> "Floating
  bubble".
- On the Android APK, grant the "Display over other apps" permission when
  prompted (or via the button in Settings) so the bubble stays visible over
  other apps.
- Drag the bubble anywhere on screen; tap it to open the compact Quick Add
  panel for all stations.

8. HOME-SCREEN SHORTCUTS
------------------------
- Long-press the installed PlusZone Game Counter icon on Android to jump
  directly to Quick add, Reports, History, or Settings.

9. UPDATING THE APP
-------------------
- When a new version of the website is deployed (with a bumped cache version in
  sw.js), a banner reading "A new version is ready" appears at the top with a
  "Reload" button.

10. SEPARATE STORAGE BETWEEN WEBSITE & APK
------------------------------------------
- The website/PWA (browser IndexedDB) and the Android APK (WebView IndexedDB)
  keep their data in separate storage containers.
- To move sessions and settings between the website and the APK, use Settings ->
  Backup -> "Export backup" on one and "Import backup" on the other.
