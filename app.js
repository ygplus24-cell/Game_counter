(function () {
  'use strict';

  var Core = window.Core;
  var DB = window.DB;
  var ERP = window.ERP;

  var state = null;
  var tab = 'home'; // 'home' | 'reports' | 'history' | 'settings'
  var queue = Promise.resolve();

  // UI state
  var quickOpen = localStorage.getItem('pz-quick') !== '0';
  var selectedAct = {};      // stationId -> activityId
  var activeStationSheet = null; // { stId, type, aid?, extraKey? }
  var prepayDraft = {};      // itemKey -> { amount, paidMin }
  var prepayInputs = {};     // itemKey -> string
  var earlierInputs = {};    // itemKey -> string
  var adjustInputs = {};     // itemKey -> string
  var extraInputs = {};      // stationId -> string
  var depositInputs = {};    // stationId -> { add: '', set: '' }
  var playerInputs = {};     // stationId -> string
  var selectedWallet = {};   // stationId -> walletId
  var sheetSelectedWallet = {}; // sessionId -> walletId
  var customerInputs = {};   // stationId -> string
  var phoneInputs = {};      // stationId -> string
  var customerErrors = {};   // stationId -> string
  var finishUnpaidOpen = {}; // stationId -> boolean
  var sheetUnpaidMode = {};  // sessionId -> boolean
  var sheetCustomerInputs = {}; // sessionId -> string
  var sheetPhoneInputs = {}; // sessionId -> string
  var sheetCustomerErrors = {}; // sessionId -> string
  var payRecInputs = {};     // sessionId -> string
  var newCustInputs = { name: '', phone: '' };

  // Reports UI state
  var reportKind = 'day';
  var reportDate = Core.formatDateInput(Date.now());
  var reportFrom = reportDate;
  var reportTo = reportDate;

  // History UI state
  var historyFilter = 'all'; // 'all' | 'unpaid'
  var historyCustomerFilter = '';
  var historyLimit = 40;
  var activeSheetSessionId = null;
  var correctMode = false;

  // Alerts & Timers state
  var repeats = {};          // rKey -> { last, count }
  var silencedAlarms = {};   // rKey -> true
  var prevBlocks = {};       // itemKey -> blocks
  var wakeLock = null;
  var tickTimer = null;
  var bgWorker = null;
  var bgFallbackTimer = null;
  var alarmWakeTimer = null;
  var bgChecking = false;
  var pendingTestAlert = null; // { key, title, body, fireAt }
  var testWebTimer = null;
  var alarmLoopTimer = null;
  var alarmLoopTestUntil = 0;
  var audioUnlocked = false;
  var lastNativeNotifGranted = true;
  var audioCtx = null;
  var customSoundObj = null; // { name, dataUrl }

  // Bubble UI state
  var bubblePanelOpen = false;
  var bubbleActIdx = {};     // stationId -> activity index
  var bubbleAdjustInputs = {}; // stationId -> string
  var pipWindow = null;
  var videoPipVideo = null;
  var videoPipCanvas = null;
  var videoPipStream = null;

  // PWA / ERP runtime state
  var deferredInstallPrompt = null;
  var installBannerDismissed = localStorage.getItem('pz-install-dismissed') === '1';
  var erpStatus = { state: 'idle', msg: '' }; // 'idle' | 'syncing' | 'ok' | 'err'
  var toastTimer = null;
  var swHadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

  // Capacitor native plugins
  function getPlugins() {
    if (window.Capacitor && window.Capacitor.Plugins) {
      return window.Capacitor.Plugins;
    }
    return {};
  }

  function isNative() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  function isStandaloneApp() {
    if (isNative()) return true;
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return window.navigator.standalone === true;
  }

  function isIOSBrowser() {
    var ua = (window.navigator && window.navigator.userAgent ? window.navigator.userAgent : '').toLowerCase();
    return /iphone|ipad|ipod/.test(ua);
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, isError, duration) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (isError ? ' error' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, duration || (isError ? 4000 : 2800));
  }

  function enqueue(fn) {
    var next = queue.then(async function () {
      try {
        await fn();
      } catch (err) {
        toast(err && err.message ? err.message : String(err), true);
      }
    });
    queue = next.catch(function () {});
    return next;
  }

  async function flushDirty() {
    var dirty = Core.takeDirty(state);
    for (var i = 0; i < dirty.put.length; i++) {
      var s = Core.findSession(state, dirty.put[i]);
      if (s) await DB.putSession(s);
    }
    for (var j = 0; j < dirty.del.length; j++) {
      await DB.deleteSession(dirty.del[j]);
    }
  }

  function isUserTyping() {
    var ae = document.activeElement;
    if (!ae) return false;
    var tag = ae.tagName;
    return (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT');
  }

  function redrawIfIdle() {
    if (!isUserTyping()) {
      render();
    }
  }

  // ---- Audio & Alarms ----
  function getAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function unlockAudio() {
    if (audioUnlocked && audioCtx && audioCtx.state === 'running') return;
    try {
      var ctx = getAudioCtx();
      if (ctx) {
        if (ctx.state === 'suspended') {
          ctx.resume().then(function () { audioUnlocked = true; }).catch(function () {});
        } else {
          audioUnlocked = true;
        }
      }
    } catch (e) {}
  }

  function playBeepPattern(freqs, stepSec, durationSec) {
    try {
      var ctx = getAudioCtx();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      for (var i = 0; i < freqs.length; i++) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freqs[i];
        var start = t0 + i * stepSec;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.45, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + durationSec + 0.02);
      }
    } catch (e) {}
  }

  function playBlockBeep() {
    if (!state.settings.sound) return;
    playBeepPattern([660, 990], 0.14, 0.12);
  }

  function playAlertSound() {
    if (!state.settings.sound) return;
    var plugins = getPlugins();
    if (plugins.LocalNotifications && isNative()) {
      // Native channel plays the alert on Android
      return;
    }

    var fallback = function () {
      playBeepPattern([1046, 1568, 1046, 1568, 1046, 1568, 1046, 1568], 0.18, 0.14);
    };

    try {
      var src = (customSoundObj && customSoundObj.dataUrl) ? customSoundObj.dataUrl : './alarm.wav';
      var audio = new Audio(src);
      audio.volume = 1.0;
      var p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(fallback);
      }
    } catch (e) {
      fallback();
    }
  }

  async function postSwMessage(msg) {
    if (isNative() || !('serviceWorker' in navigator) || !navigator.serviceWorker) return;
    try {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage(msg);
        return;
      }
      var reg = await navigator.serviceWorker.ready;
      if (reg && reg.active) {
        reg.active.postMessage(msg);
      }
    } catch (e) {}
  }

  async function showWebAlarmNotification(title, body, key, sessionId, itemKey) {
    if (isNative() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    var now = Date.now();
    postSwMessage({ type: 'MARK_ALARM_SHOWN', key: key || 'alarm', at: now });

    var baseOpts = {
      body: body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: 'pz-alarm-' + (key || 'alarm'),
      renotify: true,
      requireInteraction: true,
      vibrate: [400, 150, 400, 150, 400],
      data: { key: key || '', sessionId: sessionId || '', itemKey: itemKey || '' }
    };

    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      try {
        var reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          var withAction = Object.assign({}, baseOpts, {
            actions: [{ action: 'stop', title: 'Stop alarm' }]
          });
          await reg.showNotification(title, withAction).catch(function () {
            return reg.showNotification(title, baseOpts);
          });
          return;
        }
      } catch (e) {}
    }

    try {
      new Notification(title, {
        body: body,
        icon: './icon-192.png',
        tag: 'pz-alarm-' + (key || 'alarm')
      });
    } catch (e) {}
  }

  async function ensureWebNotifPermission(fromGesture) {
    if (isNative() || typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'granted') {
      await syncWebAlerts();
      return 'granted';
    }
    if (Notification.permission === 'denied' || !fromGesture) {
      return Notification.permission;
    }
    try {
      var res = await Notification.requestPermission();
      if (res === 'granted') {
        await syncWebAlerts();
      }
      if (tab === 'settings') render();
      return res;
    } catch (e) {
      return Notification.permission || 'default';
    }
  }

  function maybeAutoRequestWebNotif() {
    if (isNative() || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'default') return;
    if (localStorage.getItem('pz-web-notif-asked') === '1') return;
    localStorage.setItem('pz-web-notif-asked', '1');
    ensureWebNotifPermission(true);
  }

  function alarmKey(sessionId, itemKey) {
    return sessionId + ':' + itemKey;
  }

  function stopAlarmFor(sessionId, itemKey) {
    var k = alarmKey(sessionId, itemKey);
    delete repeats[k];
    silencedAlarms[k] = true;
    cancelNativeLineAlerts(sessionId, itemKey);
    postSwMessage({ type: 'CANCEL_ALERT', key: k });
    if (listUnsilencedAlarms(Date.now()).length === 0) {
      var plg = getPlugins();
      if (plg.FloatingBubble && typeof plg.FloatingBubble.stopAlarmSound === 'function') {
        try { plg.FloatingBubble.stopAlarmSound(); } catch (e) {}
      }
    }
    ensureAlarmAudioLoop();
    updateAlarmBanner(Date.now());
    ensureBgAlertRunner();
  }

  function stopStationAlarms(stationId) {
    var s = Core.activeSessionFor(state, stationId);
    if (!s) return;
    var now = Date.now();
    var items = Core.alarmItems(s, now);
    for (var i = 0; i < items.length; i++) {
      stopAlarmFor(s.id, items[i].key);
    }
  }

  function listUnsilencedAlarms(now) {
    var list = [];
    if (!state || !state.sessions) return list;
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (!it || !it.timer || !it.timer.running || !Core.timeUp(it, now)) continue;
        var k = alarmKey(s.id, it.key);
        if (silencedAlarms[k]) continue;
        var ams = Core.alertMs(it);
        list.push({
          sessionId: s.id,
          itemKey: it.key,
          stationId: it.stationId,
          label: (it.stationName || s.stationId) + ' \u00b7 ' + (it.name || ''),
          overMs: ams > 0 ? Math.max(0, Core.itemMs(it, now) - ams) : 0
        });
      }
    }
    return list;
  }

  function anyUnsilencedAlarm(now) {
    if (alarmLoopTestUntil > now) return true;
    return listUnsilencedAlarms(now).length > 0;
  }

  function stopAllAlarms() {
    var now = Date.now();
    alarmLoopTestUntil = 0;
    pendingTestAlert = null;
    if (testWebTimer) {
      clearTimeout(testWebTimer);
      testWebTimer = null;
    }
    var list = listUnsilencedAlarms(now);
    for (var i = 0; i < list.length; i++) {
      stopAlarmFor(list[i].sessionId, list[i].itemKey);
    }
    postSwMessage({ type: 'CANCEL_ALERT', key: 'test-5s' });
    stopAlarmAudioLoop();
    updateAlarmBanner(now);
    var plg = getPlugins();
    if (plg.FloatingBubble && typeof plg.FloatingBubble.stopAlarmSound === 'function') {
      try { plg.FloatingBubble.stopAlarmSound(); } catch (e) {}
    }
  }

  function stopAlarmAudioLoop() {
    if (alarmLoopTimer) {
      clearInterval(alarmLoopTimer);
      alarmLoopTimer = null;
    }
  }

  function ensureAlarmAudioLoop() {
    var now = Date.now();
    var active = !isNative() && state && state.settings && state.settings.sound && anyUnsilencedAlarm(now);
    if (!active) {
      stopAlarmAudioLoop();
      return;
    }
    if (!alarmLoopTimer) {
      alarmLoopTimer = setInterval(function () {
        var cur = Date.now();
        if (isNative() || !state || !state.settings || !state.settings.sound || !anyUnsilencedAlarm(cur)) {
          stopAlarmAudioLoop();
          return;
        }
        playAlertSound();
        if (navigator.vibrate) {
          try { navigator.vibrate([350, 150, 350]); } catch (e) {}
        }
      }, 3200);
    }
  }

  function updateAlarmBanner(now) {
    var banner = document.getElementById('alarmBanner');
    if (!banner) return;
    var activeList = listUnsilencedAlarms(now);
    var hasTest = alarmLoopTestUntil > now;
    if (activeList.length === 0 && !hasTest) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }
    var msg;
    if (activeList.length > 0) {
      msg = 'TIME\'S UP \u00b7 ' + activeList.map(function (a) { return a.label; }).join(', ');
    } else {
      msg = 'TEST ALARM RINGING';
    }
    banner.innerHTML = '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(msg) + '</span>' +
      '<button class="btn-stop-banner" type="button" data-act="stop-all-alarms">Stop alarm</button>';
    banner.classList.remove('hidden');
  }

  function clearSilence(sessionId, itemKey) {
    var k = alarmKey(sessionId, itemKey);
    delete silencedAlarms[k];
    delete repeats[k];
  }

  function isAlarmActive(session, item, now) {
    if (!session || !item) return false;
    var k = alarmKey(session.id, item.key);
    if (silencedAlarms[k]) return false;
    return !!(item.timer && item.timer.running && Core.timeUp(item, now));
  }

  function countAlarmStations(now) {
    var count = 0;
    for (var i = 0; i < state.settings.stations.length; i++) {
      var st = state.settings.stations[i];
      var s = Core.activeSessionFor(state, st.id);
      if (s) {
        var items = Core.alarmItems(s, now);
        var hasUnsilenced = items.some(function (it) { return !silencedAlarms[alarmKey(s.id, it.key)]; });
        if (hasUnsilenced || items.length > 0) count++;
      }
    }
    return count;
  }

  async function updateWakeLock(now) {
    if (!('wakeLock' in navigator) || !navigator.wakeLock) return;
    var needLock = false;
    if (document.visibilityState === 'visible') {
      for (var i = 0; i < state.sessions.length; i++) {
        var s = state.sessions[i];
        if (s.status !== 'active') continue;
        var keys = Object.keys(s.items || {});
        for (var j = 0; j < keys.length; j++) {
          var it = s.items[keys[j]];
          if (it.timer && it.timer.running && Core.alertMs(it) > 0 && !it.alerted) {
            needLock = true;
            break;
          }
        }
        if (needLock) break;
      }
    }

    if (needLock && !wakeLock) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', function () { wakeLock = null; });
      } catch (e) {}
    } else if (!needLock && wakeLock) {
      try { await wakeLock.release(); } catch (e) {}
      wakeLock = null;
    }
  }

  function checkBlockChanges(now) {
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (!it.timer || !it.timer.running) continue;
        if (it.billByMinute) continue;
        var ch = Core.itemCharge(it, now);
        var prev = prevBlocks[it.key];
        if (typeof prev === 'number' && ch.blocks > prev && ch.blocks > 1) {
          playBlockBeep();
          toast(it.stationName + ' \u00b7 ' + it.name + ': new ' + it.interval + '-min block');
        }
        prevBlocks[it.key] = ch.blocks;
      }
    }
  }

  async function checkAlerts(now) {
    var due = Core.dueAlerts(state, now);
    var changed = false;
    var repeatFired = false;
    for (var i = 0; i < due.length; i++) {
      var d = due[i];
      d.item.alerted = true;
      Core.markPut(state, d.session);
      changed = true;

      var k = alarmKey(d.session.id, d.item.key);
      delete silencedAlarms[k];
      repeats[k] = { last: now, count: 0 };

      playAlertSound();
      if (navigator.vibrate) {
        try { navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
      }
      var minText = Core.formatMinutesText(d.minutes);
      toast(d.stationName + ' \u00b7 ' + d.item.name + ': ' + minText + ' is up', false, 9000);
      showWebAlarmNotification(d.stationName + ' \u00b7 ' + d.item.name, minText + ' is up', k, d.session.id, d.item.key);
    }

    if (changed) {
      await flushDirty();
      redrawIfIdle();
    }

    // Check 60s repeats for running alerted time-up lines
    for (var si = 0; si < state.sessions.length; si++) {
      var s = state.sessions[si];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var ji = 0; ji < keys.length; ji++) {
        var it = s.items[keys[ji]];
        if (!it.timer || !it.timer.running || !it.alerted || !Core.timeUp(it, now)) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;

        if (!repeats[rk]) {
          // App restarted while alarm is still ringing
          repeats[rk] = { last: now, count: 0 };
          repeatFired = true;
          playAlertSound();
          if (navigator.vibrate) {
            try { navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
          }
          showWebAlarmNotification(
            it.stationName + ' \u00b7 ' + it.name,
            Core.formatMinutesText(Core.alertMin(it)) + ' is up',
            rk,
            s.id,
            it.key
          );
        } else if (now - repeats[rk].last >= 60000 && repeats[rk].count < 30) {
          repeats[rk].last = now;
          repeats[rk].count += 1;
          repeatFired = true;
          playAlertSound();
          if (navigator.vibrate) {
            try { navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
          }
          showWebAlarmNotification(
            it.stationName + ' \u00b7 ' + it.name,
            Core.formatMinutesText(Core.alertMin(it)) + ' is still up',
            rk,
            s.id,
            it.key
          );
        }
      }
    }

    if (changed || repeatFired) {
      await syncWebAlerts();
      ensureBgAlertRunner();
    }

    ensureAlarmAudioLoop();
    updateAlarmBanner(now);
    updateWakeLock(now);
  }

  // ---- Background Alert Runner & Service Worker Sync ----
  function anyAlertMonitoringNeeded(now) {
    if (pendingTestAlert && pendingTestAlert.fireAt > now - 1000) return true;
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ams = Core.alertMs(it);
        if (!it.timer || !it.timer.running || ams <= 0) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;
        if (!it.alerted) return true;
        if (Core.timeUp(it, now) && (!repeats[rk] || repeats[rk].count < 30)) return true;
      }
    }
    return false;
  }

  function nextAlertDelayMs(now) {
    var minDelay = null;
    if (pendingTestAlert && pendingTestAlert.fireAt > now) {
      minDelay = pendingTestAlert.fireAt - now;
    }
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ams = Core.alertMs(it);
        if (!it.timer || !it.timer.running || ams <= 0) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;
        var d = null;
        if (!it.alerted) {
          d = Math.max(200, ams - Core.itemMs(it, now));
        } else if (Core.timeUp(it, now)) {
          if (!repeats[rk]) d = 200;
          else if (repeats[rk].count < 30) d = Math.max(200, (repeats[rk].last + 60000) - now);
        }
        if (d !== null && (minDelay === null || d < minDelay)) {
          minDelay = d;
        }
      }
    }
    return minDelay;
  }

  async function runBackgroundAlertCheck() {
    if (bgChecking) return;
    bgChecking = true;
    try {
      var now = Date.now();
      checkBlockChanges(now);
      await checkAlerts(now);
      ensureBgAlertRunner();
    } catch (e) {
    } finally {
      bgChecking = false;
    }
  }

  function stopBgAlertRunner() {
    if (bgWorker) {
      try { bgWorker.terminate(); } catch (e) {}
      bgWorker = null;
    }
    if (bgFallbackTimer) {
      clearInterval(bgFallbackTimer);
      bgFallbackTimer = null;
    }
    if (alarmWakeTimer) {
      clearTimeout(alarmWakeTimer);
      alarmWakeTimer = null;
    }
  }

  function ensureBgAlertRunner() {
    var now = Date.now();
    var hidden = document.visibilityState !== 'visible' && !isPipOpen();
    var needBg = hidden && anyAlertMonitoringNeeded(now);

    if (!needBg) {
      stopBgAlertRunner();
      return;
    }

    if (!bgWorker && !bgFallbackTimer) {
      var startedWorker = false;
      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        try {
          var code = 'setInterval(function(){postMessage(1);},1000);';
          var blob = new Blob([code], { type: 'application/javascript' });
          var wUrl = URL.createObjectURL(blob);
          bgWorker = new Worker(wUrl);
          URL.revokeObjectURL(wUrl);
          bgWorker.onmessage = function () {
            if (document.visibilityState === 'visible') {
              stopBgAlertRunner();
              return;
            }
            runBackgroundAlertCheck();
          };
          startedWorker = true;
        } catch (e) {
          bgWorker = null;
        }
      }
      if (!startedWorker) {
        bgFallbackTimer = setInterval(function () {
          if (document.visibilityState === 'visible') {
            stopBgAlertRunner();
            return;
          }
          runBackgroundAlertCheck();
        }, 1000);
      }
    }

    if (alarmWakeTimer) {
      clearTimeout(alarmWakeTimer);
      alarmWakeTimer = null;
    }
    var delay = nextAlertDelayMs(now);
    if (delay !== null) {
      var clamped = Math.max(200, Math.min(delay + 150, 2147483000));
      alarmWakeTimer = setTimeout(function () {
        alarmWakeTimer = null;
        runBackgroundAlertCheck();
      }, clamped);
    }
  }

  async function syncWebAlerts() {
    if (isNative() || !('serviceWorker' in navigator) || !navigator.serviceWorker) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      await postSwMessage({ type: 'CANCEL_ALL_ALERTS' });
      return;
    }

    var now = Date.now();
    var alerts = [];
    if (pendingTestAlert && pendingTestAlert.fireAt > now) {
      alerts.push({
        key: pendingTestAlert.key,
        sessionId: '',
        itemKey: '',
        title: pendingTestAlert.title,
        body: pendingTestAlert.body,
        fireAt: pendingTestAlert.fireAt,
        noRepeat: true
      });
    }

    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ams = Core.alertMs(it);
        if (!it.timer || !it.timer.running || ams <= 0) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;

        var title = it.stationName + ' \u00b7 ' + it.name;
        var body = Core.formatMinutesText(Core.alertMin(it)) + ' is up';
        var fireAt = null;
        if (!it.alerted) {
          var elapsed = Core.itemMs(it, now);
          fireAt = now + Math.max(250, ams - elapsed);
        } else if (Core.timeUp(it, now)) {
          if (repeats[rk] && repeats[rk].count < 30) {
            fireAt = Math.max(now + 1000, repeats[rk].last + 60000);
          }
        }
        if (fireAt !== null) {
          alerts.push({
            key: rk,
            sessionId: s.id,
            itemKey: it.key,
            title: title,
            body: body,
            fireAt: fireAt
          });
        }
      }
    }

    await postSwMessage({ type: 'SYNC_ALERTS', alerts: alerts });

    // Ongoing status-bar notification while timers are running in background (like ride/driver apps)
    var ongoingLines = [];
    var minRemain = null;
    for (var oi = 0; oi < state.sessions.length; oi++) {
      var os = state.sessions[oi];
      if (os.status !== 'active') continue;
      var oKeys = Object.keys(os.items || {});
      for (var oj = 0; oj < oKeys.length; oj++) {
        var oit = os.items[oKeys[oj]];
        if (!oit || !oit.timer || !oit.timer.running) continue;
        var oAms = Core.alertMs(oit);
        var oMs = Core.itemMs(oit, now);
        if (oAms > 0 && oMs < oAms) {
          var remMs = oAms - oMs;
          if (minRemain === null || remMs < minRemain) minRemain = remMs;
          ongoingLines.push((oit.stationName || os.stationId) + ': ' + Core.formatClock(remMs) + ' left');
        } else {
          ongoingLines.push((oit.stationName || os.stationId) + ': ' + Core.formatClock(oMs));
        }
      }
    }

    if (document.visibilityState !== 'visible' && ongoingLines.length > 0 && listUnsilencedAlarms(now).length === 0) {
      await postSwMessage({
        type: 'SHOW_ONGOING',
        title: 'PlusZone \u00b7 ' + ongoingLines.length + ' timer' + (ongoingLines.length > 1 ? 's' : '') + ' running',
        body: ongoingLines.slice(0, 3).join(' \u00b7 ')
      });
    } else {
      await postSwMessage({ type: 'CLEAR_ONGOING' });
    }
  }

  function buildNativeAlarmList(now) {
    var out = [];
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ams = Core.alertMs(it);
        if (!it.timer || !it.timer.running || ams <= 0) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;
        var elapsed = Core.itemMs(it, now);
        var fireAt = now + Math.max(500, ams - elapsed);
        if (!it.alerted) {
          out.push({
            id: stableHash(s.id + '|' + it.key + '|fg'),
            key: rk,
            sessionId: s.id,
            itemKey: it.key,
            stationId: it.stationId,
            actId: it.activityId || '',
            title: it.stationName + ' \u00b7 ' + it.name,
            body: Core.formatMinutesText(Core.alertMin(it)) + ' is up',
            triggerAt: fireAt
          });
        }
      }
    }
    return out;
  }

  async function syncNativeBackgroundService(now) {
    var plugins = getPlugins();
    if (!plugins.FloatingBubble || typeof plugins.FloatingBubble.syncBackgroundAlarms !== 'function') return;
    try {
      var nativeAlerts = buildNativeAlarmList(now);
      var running = anyTimerRunning();
      var snapJson = JSON.stringify(buildBubbleSnapshot(now));
      await plugins.FloatingBubble.syncBackgroundAlarms({
        hasActiveTimers: running,
        bubbleEnabled: !!(state && state.settings && state.settings.floatingBubble),
        soundOn: !!(state && state.settings && state.settings.sound),
        alertSoundUri: (state && state.settings && state.settings.alertSound && state.settings.alertSound.uri) || '',
        alertsJson: JSON.stringify(nativeAlerts),
        snapshotJson: snapJson
      });
    } catch (e) {}
  }

  async function syncAllAlerts(allowPrompt) {
    await syncNativeAlerts(allowPrompt);
    await syncNativeBackgroundService(Date.now());
    await syncWebAlerts();
    ensureBgAlertRunner();
    ensureAlarmAudioLoop();
  }

  // ---- Native Notifications & Ringtone ----
  function stableHash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h | 0) % 2000000000;
  }

  var scheduledNativeIds = {};

  async function cancelNativeLineAlerts(sessionId, itemKey) {
    var plugins = getPlugins();
    if (!plugins.LocalNotifications) return;
    var ids = [];
    for (var idx = 0; idx < 30; idx++) {
      var offset = idx * 60;
      var id = stableHash(sessionId + '|' + itemKey + '|' + offset);
      ids.push({ id: id });
      delete scheduledNativeIds[id];
    }
    try {
      await plugins.LocalNotifications.cancel({ notifications: ids });
    } catch (e) {}
  }

  async function syncNativeAlerts(allowPrompt) {
    var plugins = getPlugins();
    if (!plugins.LocalNotifications) return;

    try {
      var perm = await plugins.LocalNotifications.checkPermissions();
      var granted = !!(perm && perm.display === 'granted');
      if (!granted && allowPrompt) {
        var req = await plugins.LocalNotifications.requestPermissions();
        granted = !!(req && req.display === 'granted');
      }
      lastNativeNotifGranted = granted;
      if (!granted) return;
    } catch (e) {}

    var channelId = 'alarm-default';
    if (plugins.Ringtone) {
      try {
        var chRes = await plugins.Ringtone.ensureChannel({ uri: state.settings.alertSound.uri || '' });
        if (chRes && chRes.channelId) {
          channelId = chRes.channelId;
          await plugins.Ringtone.deleteOldChannels({ keep: channelId });
        }
      } catch (e) {}
    }

    var now = Date.now();
    var desired = {};
    var toSchedule = [];

    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ams = Core.alertMs(it);
        if (!it.timer || !it.timer.running || ams <= 0 || it.alerted) continue;
        var rk = alarmKey(s.id, it.key);
        if (silencedAlarms[rk]) continue;

        var elapsed = Core.itemMs(it, now);
        var remain = Math.max(1000, ams - elapsed);
        var baseAt = now + remain;

        for (var idx = 0; idx < 30; idx++) {
          var offset = idx * 60;
          var nid = stableHash(s.id + '|' + it.key + '|' + offset);
          desired[nid] = true;
          toSchedule.push({
            id: nid,
            title: it.stationName + ' \u00b7 ' + it.name,
            body: Core.formatMinutesText(Core.alertMin(it)) + ' is up',
            channelId: channelId,
            schedule: { at: new Date(baseAt + offset * 1000), allowWhileIdle: true },
            extra: { sessionId: s.id, itemKey: it.key }
          });
        }
      }
    }

    var toCancel = [];
    var prevIds = Object.keys(scheduledNativeIds);
    for (var p = 0; p < prevIds.length; p++) {
      if (!desired[prevIds[p]]) {
        toCancel.push({ id: Number(prevIds[p]) });
      }
    }

    try {
      if (toCancel.length > 0) {
        await plugins.LocalNotifications.cancel({ notifications: toCancel });
      }
      if (toSchedule.length > 0) {
        try {
          await plugins.LocalNotifications.schedule({ notifications: toSchedule });
        } catch (schedErr) {
          // Fallback without allowWhileIdle if exact alarm permission is denied on Android 12+
          var fallbackSched = toSchedule.map(function (n) {
            return {
              id: n.id,
              title: n.title,
              body: n.body,
              channelId: n.channelId,
              schedule: { at: n.schedule.at },
              extra: n.extra
            };
          });
          await plugins.LocalNotifications.schedule({ notifications: fallbackSched });
        }
      }
      scheduledNativeIds = desired;
    } catch (e) {}
  }

  // ---- Floating Bubble Snapshot & Sync ----
  function buildBubbleSnapshot(now) {
    var out = [];
    for (var i = 0; i < state.settings.stations.length; i++) {
      var st = state.settings.stations[i];
      var s = Core.activeSessionFor(state, st.id);
      var idx = bubbleActIdx[st.id] || 0;
      if (idx >= st.activities.length) idx = 0;
      var act = st.activities[idx];
      var key = st.id + ':' + act.id;
      var it = s && s.items ? s.items[key] : null;

      var mode = it ? it.mode : Core.defaultModeFor(state.settings, act);
      var kind = mode === 'time' ? 'time' : 'game';
      var count = it ? (it.count || 0) : 0;
      var tStatus = it ? Core.timerStatus(it) : 'idle';
      var elapsedMs = it ? Core.itemMs(it, now) : 0;
      var pMs = it ? Core.prepaidMs(it) : 0;
      var paidLeftMs = pMs > 0 ? Math.max(0, pMs - elapsedMs) : -1;
      var alarm = s && it ? isAlarmActive(s, it, now) : false;
      var blocked = !!(s && s.split && s.split.on && st.loserPays && act.versus && mode === 'game');

      var stationAlarm = false;
      var stationAlertRemainMs = -1;
      if (s && s.items) {
        var sKeys = Object.keys(s.items);
        for (var sk = 0; sk < sKeys.length; sk++) {
          var sit = s.items[sKeys[sk]];
          if (!sit || !sit.timer || !sit.timer.running) continue;
          var sRk = alarmKey(s.id, sit.key);
          if (silencedAlarms[sRk]) continue;
          if (Core.timeUp(sit, now)) {
            stationAlarm = true;
          } else {
            var sAms = Core.alertMs(sit);
            if (sAms > 0) {
              var sRem = Math.max(0, sAms - Core.itemMs(sit, now));
              if (stationAlertRemainMs < 0 || sRem < stationAlertRemainMs) {
                stationAlertRemainMs = sRem;
              }
            }
          }
        }
      }

      out.push({
        id: st.id,
        name: st.name,
        kind: kind,
        actId: act.id,
        actName: act.name,
        mode: mode,
        count: count,
        timerStatus: tStatus,
        elapsedMs: elapsedMs,
        paidLeftMs: paidLeftMs,
        alarm: alarm || stationAlarm,
        stationAlertRemainMs: stationAlertRemainMs,
        soundOn: !!state.settings.sound,
        nativeNotifGranted: !!lastNativeNotifGranted,
        blocked: blocked
      });
    }
    return out;
  }

  function hasDocPipSupport() {
    return typeof window !== 'undefined' &&
      'documentPictureInPicture' in window &&
      window.documentPictureInPicture &&
      typeof window.documentPictureInPicture.requestWindow === 'function';
  }

  function supportsVideoPip() {
    try {
      return typeof document !== 'undefined' &&
        !!document.pictureInPictureEnabled &&
        typeof HTMLCanvasElement !== 'undefined' &&
        typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
        typeof HTMLVideoElement !== 'undefined' &&
        typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function';
    } catch (e) {
      return false;
    }
  }

  function isVideoPipOpen() {
    return !!(videoPipVideo && document.pictureInPictureElement === videoPipVideo);
  }

  function isPipOpen() {
    return !!(pipWindow && !pipWindow.closed) || isVideoPipOpen();
  }

  function drawVideoPipFrame(now) {
    if (!videoPipCanvas) return;
    var ctx = videoPipCanvas.getContext('2d');
    if (!ctx) return;
    var W = videoPipCanvas.width;
    var H = videoPipCanvas.height;

    var alarms = listUnsilencedAlarms(now);
    var isAlarm = alarms.length > 0 || alarmLoopTestUntil > now;
    var blink = isAlarm && (Math.floor(now / 500) % 2 === 0);

    // Card background
    ctx.fillStyle = isAlarm ? (blink ? '#7f1d1d' : '#a32019') : '#16241c';
    ctx.fillRect(0, 0, W, H);

    // Header strip
    ctx.fillStyle = isAlarm ? '#d9433b' : '#2e9e5b';
    ctx.fillRect(0, 0, W, 54);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(isAlarm ? 'TIME\'S UP!' : 'PlusZone Live Timer', 18, 36);

    // Active timers rows
    var rows = [];
    for (var i = 0; i < state.settings.stations.length; i++) {
      var st = state.settings.stations[i];
      var s = Core.activeSessionFor(state, st.id);
      if (!s || !s.items) continue;
      var keys = Object.keys(s.items);
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (!it || !it.timer || (!it.timer.running && !it.timer.started)) continue;
        var ms = Core.itemMs(it, now);
        var ams = Core.alertMs(it);
        var up = Core.timeUp(it, now);
        rows.push({
          title: st.name + ' · ' + (it.name || ''),
          clock: Core.formatClock(ms),
          right: ams > 0
            ? (up ? ('UP +' + Core.formatClock(ms - ams)) : ('left ' + Core.formatClock(ams - ms)))
            : (it.timer.running ? 'RUNNING' : 'PAUSED'),
          up: up,
          running: !!it.timer.running
        });
      }
    }

    if (rows.length === 0) {
      ctx.fillStyle = '#c6e6d1';
      ctx.font = '600 22px system-ui, -apple-system, sans-serif';
      ctx.fillText('No active timers', 20, 120);
      ctx.fillStyle = '#9bb8a6';
      ctx.font = '500 18px system-ui, -apple-system, sans-serif';
      ctx.fillText('Start any timer to monitor here', 20, 155);
      return;
    }

    var maxRows = Math.min(4, rows.length);
    for (var r = 0; r < maxRows; r++) {
      var y = 86 + r * 46;
      var row = rows[r];
      ctx.fillStyle = row.up ? '#ffd7d5' : '#ffffff';
      ctx.font = '600 20px system-ui, -apple-system, sans-serif';
      ctx.fillText(row.title.slice(0, 18), 18, y);

      ctx.fillStyle = row.up ? '#ff9b96' : (row.running ? '#86efac' : '#cbd5e1');
      ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
      ctx.fillText(row.clock, 240, y);

      ctx.fillStyle = row.up ? '#ffffff' : '#fcd34d';
      ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
      ctx.fillText(row.right, 322, y);
    }
  }

  function cleanupVideoPip() {
    if (videoPipStream) {
      try {
        videoPipStream.getTracks().forEach(function (t) { t.stop(); });
      } catch (e) {}
      videoPipStream = null;
    }
    if (videoPipVideo && videoPipVideo.parentNode) {
      videoPipVideo.parentNode.removeChild(videoPipVideo);
    }
    videoPipVideo = null;
    videoPipCanvas = null;
  }

  async function openVideoPip() {
    if (!supportsVideoPip()) return false;
    if (isVideoPipOpen()) {
      toast('Floating timer already open');
      return true;
    }
    cleanupVideoPip();
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      videoPipCanvas = canvas;
      drawVideoPipFrame(Date.now());

      var stream = canvas.captureStream(2);
      videoPipStream = stream;

      var vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.srcObject = stream;
      vid.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;';
      document.body.appendChild(vid);
      videoPipVideo = vid;

      vid.addEventListener('leavepictureinpicture', function () {
        cleanupVideoPip();
        ensureTickLoop();
      });

      await vid.play();
      await vid.requestPictureInPicture();
      ensureTickLoop();
      toast('Floating timer active — alarms will ring even while using other apps');
      return true;
    } catch (err) {
      cleanupVideoPip();
      toast('Could not open floating timer: ' + (err && err.message ? err.message : 'blocked'), true);
      return false;
    }
  }

  function renderPipBubble(snap) {
    if (!isPipOpen()) return;
    var doc = pipWindow.document;
    var active = doc.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
    var root = doc.getElementById('pipBubbleRoot');
    if (!root) return;
    root.innerHTML = buildBubblePanelInnerHtml(snap, true);
  }

  function handleBubblePanelAction(el) {
    var bact = el.getAttribute('data-bact');
    var stId = el.getAttribute('data-st');
    var aid = el.getAttribute('data-aid');
    if (bact === 'popout') {
      openBubblePip();
    } else if (bact === 'close') {
      if (isPipOpen() && el.ownerDocument === pipWindow.document) {
        pipWindow.close();
      } else {
        bubblePanelOpen = false;
        syncBubble();
      }
    } else if (bact === 'open') {
      if (isPipOpen() && el.ownerDocument === pipWindow.document) {
        try { window.focus(); } catch (e) {}
        pipWindow.close();
      } else {
        bubblePanelOpen = false;
      }
      tab = 'home';
      render();
    } else if (bact === 'cycle') {
      handleBubbleAction({ type: 'cycle', stationId: stId });
    } else if (bact === 'inc' || bact === 'dec' || bact === 'timer' || bact === 'stop') {
      handleBubbleAction({ type: bact, stationId: stId, actId: aid, value: el.getAttribute('data-val') || undefined });
    } else if (bact === 'adj') {
      handleBubbleAction({ type: 'adjust', stationId: stId, actId: aid, value: Number(el.getAttribute('data-min')) });
    } else if (bact === 'adj-custom') {
      var val = bubbleAdjustInputs[stId];
      bubbleAdjustInputs[stId] = '';
      handleBubbleAction({ type: 'adjust', stationId: stId, actId: aid, value: Number(val) });
    }
  }

  async function openBubblePip() {
    if (!hasDocPipSupport()) return;
    if (isPipOpen()) {
      try { pipWindow.focus(); } catch (e) {}
      return;
    }
    try {
      var win = await window.documentPictureInPicture.requestWindow({ width: 340, height: 440 });
      pipWindow = win;
      var doc = win.document;
      doc.title = 'Quick Add — PlusZone';
      var cssHref = new URL('./styles.css', window.location.href).href;
      doc.head.innerHTML = '<link rel="stylesheet" href="' + esc(cssHref) + '"><style>body{padding:0;margin:0;min-height:auto;background:var(--card);} .bubble-panel.pip-mode{position:static;width:100%;max-height:100vh;height:100vh;border-radius:0;box-shadow:none;}</style>';
      doc.body.innerHTML = '<div id="pipBubbleRoot" class="bubble-panel pip-mode"></div>';

      doc.body.addEventListener('input', function (e) {
        var el = e.target;
        if (el && el.getAttribute('data-bbind') === 'adj') {
          bubbleAdjustInputs[el.getAttribute('data-st')] = el.value;
        }
      });
      doc.body.addEventListener('keydown', function (e) {
        if (!isEnterKey(e)) return;
        var el = e.target;
        if (el && el.getAttribute && el.getAttribute('data-bbind') === 'adj') {
          e.preventDefault();
          bubbleAdjustInputs[el.getAttribute('data-st')] = el.value;
          var form = el.closest('form');
          var btn = form ? form.querySelector('[data-bact="adj-custom"]') : null;
          if (btn) handleBubblePanelAction(btn);
        }
      });
      doc.body.addEventListener('submit', function (e) {
        var form = e.target;
        if (!form || !form.getAttribute || form.getAttribute('data-benter-act') !== 'adj-custom') return;
        e.preventDefault();
        var inp = form.querySelector('[data-bbind="adj"]');
        if (inp) bubbleAdjustInputs[inp.getAttribute('data-st')] = inp.value;
        var btn = form.querySelector('[data-bact="adj-custom"]');
        if (btn) handleBubblePanelAction(btn);
      });
      doc.body.addEventListener('click', function (e) {
        var el = e.target.closest('[data-bact]');
        if (!el) return;
        handleBubblePanelAction(el);
      });

      win.addEventListener('pagehide', function () {
        if (pipWindow === win) pipWindow = null;
        ensureTickLoop();
      });

      bubblePanelOpen = false;
      renderPipBubble(buildBubbleSnapshot(Date.now()));
      renderWebBubble(buildBubbleSnapshot(Date.now()));
      ensureTickLoop();
    } catch (err) {
      toast('Could not open floating window: ' + (err && err.message ? err.message : 'blocked'), true);
    }
  }

  async function syncBubble() {
    var plugins = getPlugins();
    var snap = buildBubbleSnapshot(Date.now());
    if (plugins.FloatingBubble) {
      try {
        var json = JSON.stringify(snap);
        var enabled = !!state.settings.floatingBubble;
        if (typeof plugins.FloatingBubble.setConfig === 'function') {
          await plugins.FloatingBubble.setConfig({ enabled: enabled, data: json });
        }
        var inApp = document.visibilityState === 'visible';
        if (!enabled || inApp) {
          await plugins.FloatingBubble.hide();
          return;
        }
        await plugins.FloatingBubble.show({ data: json });
      } catch (e) {}
    } else {
      renderWebBubble(snap);
      if (isPipOpen()) renderPipBubble(snap);
    }
  }

  function handleBubbleAction(payload) {
    if (!payload || !payload.stationId) return;
    enqueue(async function () {
      var now = Date.now();
      var st = Core.findStation(state.settings, payload.stationId);
      if (!st) return;
      var actId = payload.actId || st.activities[0].id;
      var s = Core.activeSessionFor(state, st.id);

      if (payload.type === 'cycle') {
        var curIdx = bubbleActIdx[st.id] || 0;
        bubbleActIdx[st.id] = (curIdx + 1) % st.activities.length;
      } else if (payload.type === 'inc') {
        Core.adjustCount(state, st.id, actId, 1, now);
      } else if (payload.type === 'dec') {
        Core.adjustCount(state, st.id, actId, -1, now);
      } else if (payload.type === 'timer') {
        var item = s && s.items[st.id + ':' + actId];
        var tStatus = item ? Core.timerStatus(item) : 'idle';
        var actName = payload.value;
        if (!actName) {
          if (tStatus === 'idle') actName = 'start';
          else if (tStatus === 'running') actName = 'pause';
          else actName = 'resume';
        }
        Core.timerAction(state, st.id, actId, actName, now, 0);
        if ((actName === 'pause' || actName === 'finish') && s) stopAlarmFor(s.id, st.id + ':' + actId);
      } else if (payload.type === 'adjust') {
        var adjVal = Number(payload.value);
        var adjItem = s && s.items[st.id + ':' + actId];
        var adjStatus = adjItem ? Core.timerStatus(adjItem) : 'idle';
        if (adjStatus === 'idle' && adjVal > 0) {
          Core.timerAction(state, st.id, actId, 'start', now, adjVal);
        } else {
          if (adjStatus === 'done' && adjVal > 0) {
            Core.timerAction(state, st.id, actId, 'resume', now);
          }
          Core.adjustTime(state, st.id, actId, adjVal, now);
        }
        var adjAfterS = Core.activeSessionFor(state, st.id);
        var adjAfterIt = adjAfterS && adjAfterS.items[st.id + ':' + actId];
        if (adjAfterS && adjAfterIt && !adjAfterIt.alerted) {
          clearSilence(adjAfterS.id, st.id + ':' + actId);
        }
      } else if (payload.type === 'stop') {
        if (s) stopAlarmFor(s.id, st.id + ':' + actId);
      }

      await flushDirty();
      await syncAllAlerts();
      await syncBubble();
      redrawIfIdle();
    });
  }

  // ---- Tick Loop (1s only when timer running & visible) ----
  function anyTimerRunning() {
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (it.timer && it.timer.running) return true;
      }
    }
    return false;
  }

  function anyLiveTickerNeeded() {
    if (anyTimerRunning()) return true;
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active' || !s.items) continue;
      var keys = Object.keys(s.items);
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (it && !Core.isEarlierLine(s, it) && (it.count || 0) > 0) return true;
      }
    }
    return false;
  }

  function lastMatchAddedAt(st, s) {
    if (!st || !s || !s.log || !s.log.length) return 0;
    for (var i = s.log.length - 1; i >= 0; i--) {
      var e = s.log[i];
      if (!e) continue;
      var isAdd = (e.a === '+' || (e.a === 'player' && e.action === '+'));
      if (!isAdd) continue;
      var item = e.key && s.items ? s.items[e.key] : null;
      if (item && Core.isEarlierLine(s, item)) continue;
      if (e.stationId === st.id || (item && item.stationId === st.id)) {
        return Number(e.t) || 0;
      }
    }
    return 0;
  }

  function formatLastAddedText(ts, now) {
    if (!ts || ts <= 0) return '';
    var min = Math.floor(Math.max(0, now - ts) / 60000);
    return 'last added ' + min + ' min ago';
  }

  function updateLiveElements(now) {
    var nodes = document.querySelectorAll('[data-live]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var kind = el.getAttribute('data-live');
      var sid = el.getAttribute('data-sid');
      var key = el.getAttribute('data-key');
      var s = Core.findSession(state, sid);
      if (!s) continue;

      if (kind === 'last-added') {
        var stIdAgo = el.getAttribute('data-st');
        var stObjAgo = Core.findStation(state.settings, stIdAgo);
        var agoTs = stObjAgo ? lastMatchAddedAt(stObjAgo, s) : 0;
        el.textContent = agoTs > 0 ? formatLastAddedText(agoTs, now) : '';
        continue;
      }

      if (kind === 'station-total') {
        el.textContent = Core.formatMoney(Core.sessionTotal(s, now), state.settings.currency);
        continue;
      }
      if (kind === 'balance-line') {
        var b = Core.balance(s, now);
        el.textContent = 'Total ' + Core.formatMoney(b.total, state.settings.currency) +
          ' \u00b7 Paid in advance ' + Core.formatMoney(b.deposit, state.settings.currency) +
          (b.refund > 0 ? (' \u00b7 Give back ' + Core.formatMoney(b.refund, state.settings.currency)) : (' \u00b7 Due ' + Core.formatMoney(b.due, state.settings.currency)));
        continue;
      }
      if (kind === 'balance-short') {
        var bs = Core.balance(s, now);
        var hasEar = el.getAttribute('data-earlier') === '1';
        var curCode = state.settings.currency;
        if (hasEar) {
          el.textContent = bs.refund > 0
            ? ('Moved+ \u00b7 Back ' + Core.formatMoney(bs.refund, curCode))
            : ('Moved+ \u00b7 Due ' + Core.formatMoney(bs.due, curCode));
        } else if (Core.isEmptySession(s)) {
          el.textContent = 'Ready';
        } else if (bs.refund > 0) {
          el.textContent = 'Adv ' + Core.formatMoney(bs.deposit, curCode) + ' \u00b7 Back ' + Core.formatMoney(bs.refund, curCode);
        } else {
          el.textContent = 'Adv ' + Core.formatMoney(bs.deposit, curCode) + ' \u00b7 Due ' + Core.formatMoney(bs.due, curCode);
        }
        continue;
      }

      var it = s.items && s.items[key];
      if (!it) continue;
      var ms = Core.itemMs(it, now);

      if (kind === 'clock') {
        el.textContent = Core.formatClock(ms);
        var cUp = Core.timeUp(it, now);
        var cSt = Core.timerStatus(it);
        el.classList.toggle('is-alarm', !!(cUp && cSt === 'running'));
        el.classList.toggle('is-running', !(cUp && cSt === 'running') && cSt === 'running');
        el.classList.toggle('is-paused', cSt === 'paused');
      } else if (kind === 'clock-dec') {
        var decSt = Core.timerStatus(it);
        el.disabled = (decSt === 'idle' || ms < 60000);
      } else if (kind === 'item-charge') {
        el.textContent = Core.formatMoney(Core.itemCharge(it, now).total, state.settings.currency);
      } else if (kind === 'blocks-started') {
        var bCh = Core.itemCharge(it, now);
        var bIv = it.interval || state.settings.interval;
        if (bCh.billByMinute) {
          el.textContent = (it.timer && it.timer.started)
            ? (bCh.billedMin + ' min exact (' + Core.formatMoney(Core.round2(it.timePrice / bIv), state.settings.currency) + '/min)')
            : 'Exact minute billing';
        } else {
          el.textContent = bCh.blocks + ' \u00d7 ' + bIv + ' min started';
        }
      } else if (kind === 'sw-exact-info' || kind === 'sw-exact-btn' || kind === 'sw-block-info' || kind === 'sw-block-btn') {
        var swCur = state.settings.currency;
        var swIv = it.interval || state.settings.interval;
        var swExactMin = Math.max(1, Math.round(ms / 60000));
        var swExactAmt = Core.round2((swExactMin / swIv) * it.timePrice);
        var swBlocks = Math.max(1, Math.ceil(ms / (swIv * 60000)));
        var swBlockAmt = Core.round2(swBlocks * it.timePrice);
        if (kind === 'sw-exact-info') {
          el.textContent = swExactMin + ' min \u00b7 ' + Core.formatMoney(swExactAmt, swCur);
        } else if (kind === 'sw-exact-btn') {
          el.textContent = 'Exact ' + swExactMin + 'm (' + Core.formatMoney(swExactAmt, swCur) + ') & Switch';
        } else if (kind === 'sw-block-info') {
          el.textContent = swBlocks + ' \u00d7 ' + swIv + ' min \u00b7 ' + Core.formatMoney(swBlockAmt, swCur);
        } else if (kind === 'sw-block-btn') {
          el.textContent = swIv + 'm block (' + Core.formatMoney(swBlockAmt, swCur) + ') & Switch';
        }
      } else if (kind === 'alert-status') {
        var ams = Core.alertMs(it);
        if (ams <= 0) {
          el.textContent = '';
          el.className = 'alert-status';
        } else if (ms >= ams) {
          el.textContent = "Time's up +" + Core.formatClock(ms - ams);
          el.className = 'alert-status up tabular';
        } else if (it.timer && it.timer.running) {
          el.textContent = 'rings in ' + Core.formatClock(ams - ms);
          el.className = 'alert-status tabular';
        } else {
          el.textContent = 'limit ' + Math.round(Core.alertMin(it)) + ' min';
          el.className = 'alert-status';
        }
      } else if (kind === 'alert-status-short') {
        var ams2 = Core.alertMs(it);
        if (ams2 <= 0) {
          el.textContent = '\u00b1m / Alert';
          el.classList.remove('is-over');
        } else if (ms >= ams2) {
          el.textContent = 'Up +' + Core.formatClock(ms - ams2);
          el.classList.add('is-over');
        } else if (it.timer && it.timer.running) {
          el.textContent = 'Ring ' + Core.formatClock(ams2 - ms);
          el.classList.remove('is-over');
        } else {
          el.textContent = 'Alert ' + Math.round(Core.alertMin(it)) + 'm';
          el.classList.remove('is-over');
        }
      } else if (kind === 'prepaid-left') {
        var pms = Core.prepaidMs(it);
        if (pms > 0) {
          if (ms > pms) {
            el.textContent = 'Overtime +' + Core.formatClock(ms - pms);
            el.className = 'prepay-left overtime tabular';
          } else {
            el.textContent = 'Time left: ' + Core.formatClock(pms - ms);
            el.className = 'prepay-left tabular';
          }
        }
      } else if (kind === 'prepaid-left-short') {
        var pms2 = Core.prepaidMs(it);
        if (pms2 > 0) {
          if (ms > pms2) {
            el.textContent = 'Over +' + Core.formatClock(ms - pms2);
            el.classList.add('is-over');
          } else {
            el.textContent = 'Left ' + Core.formatClock(pms2 - ms);
            el.classList.remove('is-over');
          }
        }
      }
    }
  }

  function ensureTickLoop() {
    var canTick = document.visibilityState === 'visible' || isPipOpen();
    var shouldRun = canTick && anyLiveTickerNeeded();
    if (shouldRun && !tickTimer) {
      tickTimer = setInterval(function () {
        var activeTick = document.visibilityState === 'visible' || isPipOpen();
        if (!activeTick || !anyLiveTickerNeeded()) {
          clearInterval(tickTimer);
          tickTimer = null;
          ensureBgAlertRunner();
          return;
        }
        var now = Date.now();
        updateLiveElements(now);
        updateAlarmBanner(now);
        if (isVideoPipOpen()) drawVideoPipFrame(now);
        if (anyTimerRunning()) {
          checkBlockChanges(now);
          checkAlerts(now);
          syncBubble();
        } else if (isPipOpen()) {
          syncBubble();
        }
      }, 1000);
    } else if (!shouldRun && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    ensureBgAlertRunner();
  }

  // ---- ERP Sync ----
  function updateHeaderPills() {
    var titleEl = document.getElementById('headerTitle');
    if (titleEl) {
      var bizName = (state.settings.business || 'PlusZone').trim();
      titleEl.textContent = bizName === 'PlusZone' ? 'PlusZone Game Counter' : (bizName + ' Game Counter');
    }

    var conn = document.getElementById('connPill');
    if (conn) {
      if (navigator.onLine) {
        conn.innerHTML = '<span class="conn-dot"></span>Online';
        conn.className = 'pill pill-conn online';
      } else {
        conn.innerHTML = '<span class="conn-dot"></span>Offline';
        conn.className = 'pill pill-conn offline';
      }
    }

    var erpPill = document.getElementById('erpPill');
    if (erpPill) {
      if (!state.settings.erp.enabled) {
        erpPill.className = 'pill pill-erp hidden';
      } else {
        var pendingTx = Core.erpPending(state.sessions, state.settings.erp);
        var pendingRec = Core.erpPendingReceivables(state.sessions, state.settings.erp);
        var pendingSeen = {};
        for (var pti = 0; pti < pendingTx.length; pti++) pendingSeen[pendingTx[pti].id] = true;
        for (var pri = 0; pri < pendingRec.length; pri++) pendingSeen[pendingRec[pri].id] = true;
        var pendingCount = Object.keys(pendingSeen).length;
        if (!navigator.onLine) {
          erpPill.textContent = pendingCount > 0 ? ('ERP: offline (' + pendingCount + ')') : 'ERP: offline';
          erpPill.className = 'pill pill-erp warn';
        } else if (erpStatus.state === 'err') {
          erpPill.textContent = 'ERP: error';
          erpPill.className = 'pill pill-erp err';
        } else if (pendingCount > 0) {
          erpPill.textContent = 'ERP: ' + pendingCount + ' waiting';
          erpPill.className = 'pill pill-erp warn';
        } else {
          erpPill.textContent = 'ERP: sent';
          erpPill.className = 'pill pill-erp ok';
        }
      }
    }
  }

  async function refreshErpWallets(silent) {
    var cfg = state.settings.erp;
    if (!cfg.enabled || !cfg.projectId || !cfg.apiKey) return false;
    if (!navigator.onLine) return false;
    try {
      var tres = await ERP.test(cfg);
      state.settings.erp.docId = tres.docId;
      state.settings.erp.wallets = tres.wallets;
      var hasValidDefault = tres.wallets.some(function (w) { return w.id === state.settings.erp.walletId; });
      if (!hasValidDefault && tres.wallets.length > 0) {
        var cash = tres.wallets.find(function (w) { return String(w.type).toUpperCase() === 'CASH'; });
        state.settings.erp.walletId = cash ? cash.id : tres.wallets[0].id;
      }
      Core.syncSavedCustomers(state.settings, state.sessions, tres.customers);
      await DB.putSettings(state.settings);
      erpStatus = { state: 'ok', msg: '' };
      updateHeaderPills();
      if (!silent) {
        toast('ERP connected (' + tres.wallets.length + ' wallets, ' + tres.transactions + ' transactions)');
      }
      if (tab === 'settings' || activeStationSheet) redrawIfIdle();
      return true;
    } catch (err) {
      if (!silent) throw err;
      erpStatus = { state: 'err', msg: err && err.message ? err.message : String(err) };
      updateHeaderPills();
      return false;
    }
  }

  async function syncErpSessions(targetSessionId) {
    var cfg = state.settings.erp;
    if (!cfg.enabled || !cfg.projectId || !cfg.apiKey) return;
    if (!navigator.onLine) {
      updateHeaderPills();
      return;
    }

    var pendingTx = Core.erpPending(state.sessions, cfg);
    var pendingRec = Core.erpPendingReceivables(state.sessions, cfg);
    var pendingMap = {};
    pendingTx.concat(pendingRec).forEach(function (s) {
      if (s && s.id) pendingMap[s.id] = s;
    });
    var pending = Object.keys(pendingMap).map(function (id) { return pendingMap[id]; }).sort(function (a, b) {
      return (a.finishedAt || 0) - (b.finishedAt || 0);
    });
    if (targetSessionId) {
      pending = pending.filter(function (s) { return s.id === targetSessionId; });
    }
    if (pending.length === 0) {
      erpStatus = { state: 'ok', msg: '' };
      updateHeaderPills();
      return;
    }

    erpStatus = { state: 'syncing', msg: '' };
    updateHeaderPills();

    try {
      for (var i = 0; i < pending.length; i++) {
        var s = pending[i];
        var delta = Core.erpDelta(s);
        var recSig = Core.erpReceivableSig(s);
        var needsRec = !!(recSig && (!s.erp || s.erp.recSig !== recSig));
        if (delta <= 0 && !needsRec) continue;

        var prevTxIds = (s.erp && Array.isArray(s.erp.txIds)) ? s.erp.txIds.slice() : [];
        var n = prevTxIds.length + 1;
        var now = Date.now();
        var txItems = delta > 0 ? [ERP.buildTransaction(s, cfg, delta, n, now)] : [];
        var recItems = needsRec ? [ERP.buildReceivable(s, cfg, now)] : [];
        var res = await ERP.push(cfg, txItems, cfg.operator, { now: now, receivables: recItems });
        s.erp = {
          sent: delta > 0 ? Core.erpTarget(s) : Core.erpSent(s),
          txIds: prevTxIds.concat(res.txIds || []),
          recSig: recSig || (s.erp && s.erp.recSig) || ''
        };
        Core.markPut(state, s);
      }
      await flushDirty();
      erpStatus = { state: 'ok', msg: '' };
      updateHeaderPills();
      if (tab === 'history' || activeSheetSessionId) redrawIfIdle();
    } catch (err) {
      erpStatus = { state: 'err', msg: err && err.message ? err.message : String(err) };
      updateHeaderPills();
      toast(erpStatus.msg, true);
    }
  }

  function buildPrepayPreviewHtml(stId, aid, key, stName, actName, tPrice, iv, cur, rawVal) {
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') return '';
    var num = Number(rawVal);
    if (!Number.isFinite(num) || num <= 0 || !Number.isInteger(num) || num % 5 !== 0) {
      return '<div class="muted-note" style="padding-top:2px;">Enter an amount in multiples of 5 birr</div>';
    }
    if (!tPrice || tPrice <= 0) {
      return '<div class="muted-note" style="color:var(--red);padding-top:2px;">Time price must be greater than 0</div>';
    }
    var paidMin = (num / tPrice) * iv;
    return '<div class="prepay-preview">' +
      '<span><strong>' + num + ' ' + esc(cur) + ' = ' + esc(Core.formatMinutesText(paidMin)) + '</strong> on ' + esc(stName + ' \u00b7 ' + actName) + '</span>' +
      '<div class="chip-row">' +
      '<button class="btn btn-xs btn-primary" type="button" data-act="prepay-confirm" data-st="' + esc(stId) + '" data-aid="' + esc(aid) + '" data-key="' + esc(key) + '" data-amt="' + num + '" data-paid="0">Pay for ' + num + ' ' + esc(cur) + '</button>' +
      '<button class="btn btn-xs" type="button" data-act="prepay-cancel" data-key="' + esc(key) + '">Clear</button>' +
      '</div></div>';
  }

  function renderCustomerPickChips(filterText, targetKind, targetId, cur, currentVal) {
    var allCount = Core.savedCustomers(state.settings, state.sessions, '').length;
    if (allCount === 0) return '';
    var list = Core.savedCustomers(state.settings, state.sessions, filterText);
    var trimmed = typeof filterText === 'string' ? filterText.trim() : '';
    var curLower = typeof currentVal === 'string' ? currentVal.trim().toLowerCase() : '';
    var html = '<div class="customer-pick-wrap">';
    if (list.length === 0) {
      html += '<div class="muted-note" style="font-size:12px;">No saved customer matches "' + esc(trimmed) + '" \u2014 will be remembered when saved.</div>';
      html += '</div>';
      return html;
    }
    html += '<div class="muted-note" style="font-size:12px;">' + (trimmed ? ('Matching customers (' + list.length + ')') : ('Saved customers (' + list.length + ') \u2014 tap to fill')) + '</div>';
    html += '<div class="customer-pick-list">';
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var isPicked = !!(curLower && curLower === c.key);
      var label = c.name + (c.phone ? (' \u00b7 ' + c.phone) : '') + (c.openDue > 0 ? (' (' + Core.formatMoney(c.openDue, cur) + ')') : '');
      var actAttr = targetKind === 'finish' ? 'pick-customer' : 'pick-sheet-customer';
      var idAttr = targetKind === 'finish' ? ('data-st="' + esc(targetId) + '"') : ('data-sid="' + esc(targetId) + '"');
      html += '<button class="btn btn-xs' + (isPicked ? ' btn-primary' : '') + '" type="button" data-act="' + actAttr + '" ' + idAttr + ' data-name="' + esc(c.name) + '" data-phone="' + esc(c.phone || '') + '">' + esc(label) + '</button>';
    }
    html += '</div></div>';
    return html;
  }

  // ---- Rendering ----
  function render() {
    if (!state) return;
    updateHeaderPills();
    ensureTickLoop();

    var navBtns = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < navBtns.length; i++) {
      navBtns[i].classList.toggle('active', navBtns[i].getAttribute('data-nav') === tab);
    }

    var view = document.getElementById('view');
    if (tab === 'home') view.innerHTML = renderHome();
    else if (tab === 'reports') view.innerHTML = renderReports();
    else if (tab === 'history') view.innerHTML = renderHistory();
    else if (tab === 'settings') view.innerHTML = renderSettings();

    if (activeSheetSessionId || activeStationSheet) {
      renderSheet();
    }
    updateAlarmBanner(Date.now());
    if (isVideoPipOpen()) drawVideoPipFrame(Date.now());
    syncBubble();
  }

  function shortActName(act) {
    if (!act) return '';
    if (act.id === 'fc-single') return 'Single';
    if (act.id === 'fc-multi') return 'Multi';
    if (act.id === 'gta6') return 'GTA 6';
    if (act.id === 'gta5') return 'GTA 5';
    if (act.id === 'car') return 'Car';
    if (act.id === 'vr') return 'VR';
    return String(act.name || act.id)
      .replace(/^FC27\s+/i, '')
      .replace(/Multiplayer/i, 'Multi')
      .replace(/Single Player/i, 'Single')
      .replace(/Simulator/i, '')
      .replace(/Games/i, '')
      .trim();
  }

  function moreGameLabel(act) {
    if (!act) return '';
    if (act.id === 'fc-single') return 'Single Player';
    if (act.id === 'fc-multi') return 'Multiplayer';
    if (act.id === 'gta6') return 'GTA 6';
    if (act.id === 'gta5') return 'GTA 5';
    if (act.id === 'car') return 'Car Simulator';
    if (act.id === 'vr') return 'VR Games';
    return String(act.name || act.id).replace(/^FC27\s+/i, '').trim();
  }

  function isPs5Station(st) {
    if (!st) return false;
    var id = String(st.id || '').toLowerCase();
    var name = String(st.name || '').toLowerCase();
    return id.indexOf('ps5') === 0 || name.indexOf('ps5') !== -1;
  }

  function stationVisualState(st, s, act, it, hasAlarm, now) {
    if (hasAlarm) return 'alarm';
    if (!s || Core.isEmptySession(s)) return 'free';
    if (it && Core.timerStatus(it) === 'paused') return 'paused';
    var hasRunning = false;
    var hasPaused = false;
    var keys = Object.keys(s.items || {});
    for (var i = 0; i < keys.length; i++) {
      var stIt = s.items[keys[i]];
      var stStatus = stIt ? Core.timerStatus(stIt) : 'idle';
      if (stStatus === 'running') hasRunning = true;
      else if (stStatus === 'paused') hasPaused = true;
    }
    if (hasPaused && !hasRunning) return 'paused';
    return isPs5Station(st) ? 'busy' : 'busy-green';
  }

  function orderedActivities(st) {
    var list = (st.activities || []).slice();
    list.sort(function (a, b) {
      function rank(x) {
        if (x.id === 'fc-single') return 0;
        if (x.id === 'fc-multi') return 1;
        if (x.id === 'gta6' || x.id === 'gta5') return 2;
        if (x.id === 'car') return 3;
        return 4;
      }
      return rank(a) - rank(b);
    });
    return list;
  }

  function stationGamesCount(st, s) {
    if (!s || !s.items) return 0;
    var total = 0;
    var keys = Object.keys(s.items);
    for (var i = 0; i < keys.length; i++) {
      var it = s.items[keys[i]];
      if (it && !Core.isEarlierLine(s, it) && it.stationId === st.id) {
        total += (it.count || 0);
      }
    }
    return total;
  }

  function stationExtrasSum(st, s) {
    if (!s || !s.items) return 0;
    var sum = 0;
    var keys = Object.keys(s.items);
    for (var i = 0; i < keys.length; i++) {
      var it = s.items[keys[i]];
      if (it && !Core.isEarlierLine(s, it) && it.stationId === st.id && it.extras) {
        for (var j = 0; j < it.extras.length; j++) sum += it.extras[j].amount;
      }
    }
    return Core.round2(sum);
  }

  function itemPlayDetail(it, now, cur) {
    var ch = Core.itemCharge(it, now);
    var parts = [];
    if (ch.games > 0) parts.push(ch.games === 1 ? '1 game' : (ch.games + ' games'));
    if (it.timer && it.timer.started) {
      parts.push(Core.formatClock(ch.ms) + (ch.billByMinute ? (' \u00b7 ' + ch.billedMin + 'm exact') : ''));
    }
    if (ch.extraAmount > 0) parts.push('+' + Core.formatMoney(ch.extraAmount, cur) + ' extra');
    if (parts.length === 0 && ch.prepaidAmount > 0) parts.push('pay for ' + Core.formatMoney(ch.prepaidAmount, cur));
    return { detail: parts.join(' + '), charge: ch };
  }

  var SVG_PLAY = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>';
  var SVG_PAUSE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>';
  var SVG_STOP = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"></rect></svg>';
  var SVG_CLOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15.5 14"></polyline></svg>';
  var SVG_BELL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>';
  var SVG_SWAP = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>';
  var SVG_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  var SR_SUBMIT = '<button class="sr-submit" type="submit" tabindex="-1" aria-hidden="true">Go</button>';

  function isEnterKey(e) {
    if (!e || e.isComposing) return false;
    return e.key === 'Enter' || e.keyCode === 13;
  }

  function activeActFor(st, s) {
    var chosen = selectedAct[st.id];
    if (chosen) {
      var found = Core.findActivity(st, chosen);
      if (found) return found;
    }
    if (s && s.items) {
      for (var i = 0; i < st.activities.length; i++) {
        var rAct = st.activities[i];
        var rIt = s.items[st.id + ':' + rAct.id];
        if (rIt && rIt.timer && rIt.timer.running) return rAct;
      }
    }
    return Core.findActivity(st, 'fc-single') || st.activities[0];
  }

  function renderHome() {
    var now = Date.now();
    var cur = state.settings.currency;
    var html = '';

    if (!isStandaloneApp() && !installBannerDismissed && (deferredInstallPrompt || isIOSBrowser())) {
      html += '<section class="install-banner">';
      html += '<div class="install-banner-info"><div class="install-banner-title">Install PlusZone App</div><div class="install-banner-sub">' + (deferredInstallPrompt ? 'Open full-screen offline from your home screen' : 'Add to your iPhone or iPad home screen') + '</div></div>';
      html += '<div class="install-banner-actions">';
      if (deferredInstallPrompt) {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="install-app">Install</button>';
      } else {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="ios-install-guide">How to install</button>';
      }
      html += '<button class="btn-close-x" type="button" data-act="dismiss-install" aria-label="Dismiss install banner">\u00d7</button>';
      html += '</div></section>';
    }

    // 1. Quick Add Bar at top (3x2 mobile, 6x1 desktop)
    html += '<section class="quick-wrap">';
    html += '<div class="quick-head">';
    html += '<span class="quick-title">Quick add</span>';
    html += '<div class="quick-head-actions">';
    if (!isNative() && (hasDocPipSupport() || supportsVideoPip()) && anyTimerRunning()) {
      html += '<button class="btn btn-xs btn-soft" data-act="bubble-popout" type="button">' + (isPipOpen() ? 'Floating active' : 'Float over apps') + '</button>';
    }
    html += '<button class="quick-toggle-btn" data-act="toggle-quick" type="button">' + (quickOpen ? 'Hide \u25b4' : 'Show \u25be') + '</button>';
    html += '</div></div>';
    if (quickOpen) {
      html += '<div class="quick-grid">';
      for (var q = 0; q < state.settings.stations.length; q++) {
        var qSt = state.settings.stations[q];
        var qSess = Core.activeSessionFor(state, qSt.id);
        var qAct = activeActFor(qSt, qSess);
        var qKey = qSt.id + ':' + qAct.id;
        var qItem = qSess && qSess.items ? qSess.items[qKey] : null;
        var qMode = qItem ? qItem.mode : Core.defaultModeFor(state.settings, qAct);
        var qBlocked = !!(qSess && qSess.split && qSess.split.on && qSt.loserPays && qAct.versus && qMode === 'game');
        var qAlarm = !!(qSess && qItem && isAlarmActive(qSess, qItem, now));
        var qCount = qItem ? (qItem.count || 0) : 0;
        var qTStatus = qItem ? Core.timerStatus(qItem) : 'idle';
        var qMs = qItem ? Core.itemMs(qItem, now) : 0;
        var qIsUp = !!(qSess && qItem && Core.timeUp(qItem, now));
        var minusDisabled = !qBlocked && (qMode === 'game' ? qCount <= 0 : (qTStatus === 'idle' || qMs < 60000));
        var hasMultiActs = (qSt.activities && qSt.activities.length > 1);
        var qState = stationVisualState(qSt, qSess, qAct, qItem, qAlarm, now);
        var qClockCls = (qAlarm || (qIsUp && qTStatus === 'running')) ? ' is-alarm' : (qTStatus === 'running' ? ' is-running' : (qTStatus === 'paused' ? ' is-paused' : ''));

        html += '<div class="quick-cell qcell state-' + qState + (qAlarm ? ' alarm' : '') + '">';
        html += '<div class="quick-top">';
        html += '<button class="quick-st" type="button" data-act="scroll-st" data-st="' + esc(qSt.id) + '">' + esc(qSt.name) + '</button>';
        if (hasMultiActs) {
          html += '<button class="quick-cycle" type="button" data-act="quick-cycle" data-st="' + esc(qSt.id) + '" title="Switch game">' + esc(shortActName(qAct)) + ' \u27f3</button>';
        } else {
          html += '<span class="quick-act-label">' + esc(shortActName(qAct)) + '</span>';
        }
        html += '</div>';
        html += '<div class="quick-controls' + (qMode === 'time' ? ' is-time' : '') + '">';
        html += '<button class="quick-btn qb minus" type="button" data-act="quick-dec" data-st="' + esc(qSt.id) + '" data-aid="' + esc(qAct.id) + '"' + (qMode === 'time' && qSess && qItem ? (' data-live="clock-dec" data-sid="' + esc(qSess.id) + '" data-key="' + esc(qKey) + '"') : '') + (minusDisabled ? ' disabled' : '') + ' aria-label="Decrease">\u2212</button>';
        if (qMode === 'time') {
          html += '<button class="quick-mid qn is-time tabular' + qClockCls + '" type="button" data-act="open-sheet" data-panel="timed" data-st="' + esc(qSt.id) + '" data-aid="' + esc(qAct.id) + '"' + (qSess && qItem ? (' data-live="clock" data-sid="' + esc(qSess.id) + '" data-key="' + esc(qKey) + '"') : '') + '>' + Core.formatClock(qMs) + '</button>';
        } else if (qBlocked) {
          html += '<button class="quick-mid qn tabular" type="button" data-act="open-sheet" data-panel="split" data-st="' + esc(qSt.id) + '" data-aid="' + esc(qAct.id) + '">' + qCount + '</button>';
        } else {
          html += '<button class="quick-mid qn tabular" type="button" data-act="scroll-st" data-st="' + esc(qSt.id) + '">' + qCount + '</button>';
        }
        html += '<button class="quick-btn qb plus' + (qMode === 'time' ? ' is-time' : '') + '" type="button" data-act="quick-inc" data-st="' + esc(qSt.id) + '" data-aid="' + esc(qAct.id) + '" aria-label="' + (qMode === 'time' ? 'Start or add 1 minute' : 'Add game') + '">+</button>';
        html += '</div></div>';
      }
      html += '</div>';
    }
    html += '</section>';

    // 2. Spacious Station Cards with unified counter & timer between - and +
    html += '<div class="stations-grid">';

    for (var i = 0; i < state.settings.stations.length; i++) {
      var st = state.settings.stations[i];
      var s = Core.activeSessionFor(state, st.id);
      var empty = !s || Core.isEmptySession(s);
      var bal = s ? Core.balance(s, now) : { total: 0, deposit: 0, due: 0, refund: 0 };
      var hasAlarm = !!(s && Core.alarmItems(s, now).length > 0);
      var hasActiveAlarm = !!(s && Core.alarmItems(s, now).some(function (aIt) { return !silencedAlarms[alarmKey(s.id, aIt.key)]; }));

      var act = activeActFor(st, s);
      var key = st.id + ':' + act.id;
      var it = s && s.items ? s.items[key] : null;
      var mode = it ? it.mode : Core.defaultModeFor(state.settings, act);
      var gPrice = it ? it.gamePrice : act.price;
      var tPrice = it ? it.timePrice : act.timePrice;
      var iv = it ? it.interval : state.settings.interval;
      var stState = stationVisualState(st, s, act, it, hasAlarm, now);
      var exSum = stationExtrasSum(st, s);

      var earlierKeys = s ? Object.keys(s.items || {}).filter(function (k) {
        return k !== key && Core.isItemUsed(s.items[k]);
      }) : [];

      html += '<article id="card-' + esc(st.id) + '" class="card station-card state-' + stState + (hasAlarm ? ' alarm-active' : '') + '">';

      // 1. Station Header
      html += '<div class="st-head chead">';
      html += '<div class="st-head-left">';
      html += '<h2 class="st-name">' + esc(st.name) + '</h2>';
      if (!empty && s) {
        var fromTime = s.startedAt ? new Date(s.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        html += '<span class="st-sess-meta sid tabular">' + esc(s.id) + (fromTime ? (' \u00b7 from ' + esc(fromTime)) : '') + '</span>';
      }
      html += '</div>';
      if (stState === 'alarm') {
        html += '<span class="st-chip alarm">Time\'s up</span>';
      } else if (stState === 'paused') {
        html += '<span class="st-chip paused">Paused</span>';
      } else if (stState === 'busy') {
        html += '<span class="st-chip busy">In use</span>';
      } else if (stState === 'busy-green') {
        html += '<span class="st-chip busy-green">In use</span>';
      } else {
        html += '<span class="st-chip free">Free</span>';
      }
      html += '</div>';

      if (hasActiveAlarm) {
        html += '<button class="btn red big btn-stop-alarm" type="button" data-act="stop-alarm" data-st="' + esc(st.id) + '">Stop alarm</button>';
      }

      // 2. Active Game Name + Billing Mode Toggle
      html += '<div class="st-act-row">';
      html += '<span class="st-act-name">' + esc(act.name) + '</span>';
      if (act.billing === 'both') {
        html += '<div class="seg-toggle" role="group" aria-label="Billing mode">';
        html += '<button class="seg-btn' + (mode === 'game' ? ' active' : '') + '" type="button" data-act="set-mode" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-mode="game">Per game</button>';
        html += '<button class="seg-btn' + (mode === 'time' ? ' active' : '') + '" type="button" data-act="set-mode" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-mode="time">Per ' + iv + ' min</button>';
        html += '</div>';
      } else {
        html += '<span class="st-mode-fixed">' + (act.billing === 'time' ? ('Per ' + iv + ' min') : 'Per game') + '</span>';
      }
      html += '</div>';

      // 3. Rate + Live Total Line
      html += '<div class="st-rate-line tabular">';
      if (mode === 'time') {
        html += '<span>' + Core.formatMoney(tPrice, cur) + ' / ' + iv + ' min \u00b7 </span>';
      } else {
        html += '<span>' + Core.formatMoney(gPrice, cur) + ' / game \u00b7 </span>';
      }
      html += '<strong class="st-rate-total"' + (s ? (' data-live="station-total" data-sid="' + esc(s.id) + '"') : '') + '>' + Core.formatMoney(bal.total, cur) + '</strong>';
      html += '</div>';

      // 4. Unified 1-Counter / Timer Body
      html += '<div class="st-body">';
      if (mode === 'game') {
        var count = it ? (it.count || 0) : 0;
        var splitOn = !!(s && s.split && s.split.on && st.loserPays && act.versus);
        var agoTs = count > 0 ? lastMatchAddedAt(st, s) : 0;

        html += '<div class="st-game-row">';
        html += '<div class="st-game-info">';
        html += '<span class="st-timer-sub">' + (count === 1 ? '1 game played' : (count + ' games played')) + '</span>';
        if (agoTs > 0 && s) {
          html += '<span class="ago tabular" data-live="last-added" data-sid="' + esc(s.id) + '" data-st="' + esc(st.id) + '">' + esc(formatLastAddedText(agoTs, now)) + '</span>';
        }
        html += '</div>';
        html += '<div class="ctl st-game-counter">';
        if (splitOn) {
          html += '<button class="rb cap-dec" type="button" data-act="open-sheet" data-panel="split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" aria-label="Subtract player game">\u2212</button>';
          html += '<button class="st-mid-btn cnt tabular" type="button" data-act="open-sheet" data-panel="split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + count + '</button>';
          html += '<button class="rb plus cap-add" type="button" data-act="open-sheet" data-panel="split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" aria-label="Add player game">+</button>';
        } else {
          html += '<button class="rb cap-dec" type="button" data-act="dec" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '"' + (count <= 0 ? ' disabled' : '') + ' aria-label="Remove 1 game">\u2212</button>';
          html += '<span class="cnt tabular">' + count + '</span>';
          html += '<button class="rb plus cap-add" type="button" data-act="inc" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" aria-label="Add 1 game">+</button>';
        }
        html += '</div>';
        html += '</div>';

        if (st.loserPays && act.versus) {
          html += '<div class="st-pill-row">';
          html += '<div class="seg-toggle seg-sm" role="group" aria-label="Split mode">';
          html += '<button class="seg-btn' + (!splitOn ? ' active' : '') + '" type="button" data-act="toggle-split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-on="0">Shared</button>';
          html += '<button class="seg-btn' + (splitOn ? ' active' : '') + '" type="button" data-act="toggle-split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-on="1">Loser pays</button>';
          html += '</div>';
          if (splitOn) {
            html += '<button class="pill-choice cap-game" type="button" data-act="open-sheet" data-panel="split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Assign player scores</button>';
          }
          html += '</div>';
        }
      } else {
        var tStatus = it ? Core.timerStatus(it) : 'idle';
        var ms = it ? Core.itemMs(it, now) : 0;
        var ams = it ? Core.alertMs(it) : 0;
        var pMs = it ? Core.prepaidMs(it) : 0;
        var isUp = !!(s && it && Core.timeUp(it, now));
        var itemChCard = it ? Core.itemCharge(it, now) : { blocks: 0, billedMin: 0, billByMinute: false };
        var blocksCount = itemChCard.blocks;
        var tMinusDisabled = (tStatus === 'idle' || ms < 60000);
        var clockCls = (hasAlarm || (isUp && tStatus === 'running')) ? ' is-alarm' : (tStatus === 'running' ? ' is-running' : (tStatus === 'paused' ? ' is-paused' : ''));

        html += '<div class="st-timer-main head">';
        html += '<div class="ctl timer-ctl">';
        html += '<button class="rb btn-ctl cap-dec" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="-1"' + (s && it ? (' data-live="clock-dec" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + (tMinusDisabled ? ' disabled' : '') + ' aria-label="Subtract 1 minute">\u2212</button>';
        html += '<button class="st-clock-text clock tabular' + clockCls + '" type="button" data-act="open-sheet" data-panel="timed" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '"' + (s && it ? (' data-live="clock" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + ' title="Open timer details">' + Core.formatClock(ms) + '</button>';
        html += '<button class="rb plus btn-ctl primary cap-add" type="button" data-act="t-clock-inc" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" aria-label="Add 1 minute">+</button>';
        html += '</div>';
        html += '<div class="st-timer-btns tbtns">';
        if (tStatus === 'idle') {
          html += '<button class="btn-cap btn-start-green" type="button" data-act="t-start" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '"><span>Start</span></button>';
        } else if (tStatus === 'running') {
          html += '<button class="btn-cap btn-pause-blue" type="button" data-act="t-pause" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_PAUSE + '<span>Pause</span></button>';
          html += '<button class="btn-cap-xs btn-stop-timer" type="button" data-act="t-finish" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_STOP + '<span>Finish</span></button>';
        } else if (tStatus === 'paused') {
          html += '<button class="btn-cap btn-start-green" type="button" data-act="t-resume" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_PLAY + '<span>Resume</span></button>';
          html += '<button class="btn-cap-xs btn-stop-timer" type="button" data-act="t-finish" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_STOP + '<span>Finish</span></button>';
        } else {
          html += '<button class="btn-cap btn-start-green" type="button" data-act="t-resume" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_PLAY + '<span>Resume</span></button>';
        }
        html += '</div></div>';
        html += '<div class="st-timer-sub-row">';
        var subText = (itemChCard.billByMinute)
          ? (itemChCard.billedMin + ' min exact (' + Core.formatMoney(Core.round2(tPrice / iv), cur) + '/min)')
          : (blocksCount + ' \u00d7 ' + iv + ' min started');
        html += '<span class="st-timer-sub tabular"' + (s && it ? (' data-live="blocks-started" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + '>' + esc(subText) + '</span>';
        if (pMs > 0 && s && it) {
          if (ms > pMs) {
            html += '<span class="prepay-left overtime tabular" data-live="prepaid-left" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">Overtime +' + Core.formatClock(ms - pMs) + '</span>';
          } else {
            html += '<span class="prepay-left tabular" data-live="prepaid-left" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">Time left: ' + Core.formatClock(pMs - ms) + '</span>';
          }
        } else if (tStatus !== 'idle') {
          html += '<button class="pill-bill-mode' + (it && it.billByMinute ? ' active' : '') + '" type="button" data-act="t-bill-min" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" title="Charge exact minutes played instead of full ' + iv + '-minute block">' + (it && it.billByMinute ? 'Exact min \u2713' : 'Exact min') + '</button>';
        }
        html += '</div>';

        if (tStatus === 'idle') {
          html += '<form class="st-pill-row" data-enter-act="t-start-earlier">';
          html += '<label class="st-row-label" for="card-se-' + esc(key) + '">Started earlier</label>';
          html += '<input id="card-se-' + esc(key) + '" class="input-pill-num input-earlier cap-time-input" type="number" inputmode="numeric" enterkeyhint="go" min="0" max="600" placeholder="minutes ago" data-bind="earlier-input" data-key="' + esc(key) + '" value="' + esc(earlierInputs[key] || '') + '" />';
          html += '<span class="st-row-unit">min ago</span>';
          html += '<button class="btn sm btn-cap-sm btn-start-green" type="button" data-act="t-start-earlier" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Start</button>';
          html += SR_SUBMIT + '</form>';
        } else {
          html += '<form class="st-pill-row" data-enter-act="t-adj-custom">';
          html += '<span class="st-row-label">Adjust time</span>';
          html += '<button class="btn pale sm btn-adj" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="-1">\u22121</button>';
          html += '<button class="btn pale sm btn-adj" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="1">+1</button>';
          html += '<button class="btn pale sm btn-adj" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="5">+5</button>';
          html += '<input class="input-pill-num input-adj" type="number" inputmode="numeric" enterkeyhint="done" placeholder="\u00b1 min" data-bind="adj-input" data-key="' + esc(key) + '" value="' + esc(adjustInputs[key] || '') + '" />';
          html += '<button class="btn sm btn-cap-sm btn-start-green" type="button" data-act="t-adj-custom" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Apply</button>';
          html += SR_SUBMIT + '</form>';
        }

        var limitVal = it && it.limitMin > 0 ? String(it.limitMin) : '';
        html += '<form class="st-pill-row limit-row" data-enter-act="limit-input">';
        html += '<label class="st-row-label" for="card-al-' + esc(key) + '">Alert at</label>';
        html += '<button class="pbtn pbtn-step" type="button" data-act="limit-step" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-delta="-1" aria-label="Decrease alert minutes">\u2212</button>';
        html += '<input id="card-al-' + esc(key) + '" class="input-pill-num input-alert cap-alert-input" type="number" inputmode="numeric" enterkeyhint="done" min="0" max="600" placeholder="min" data-act="limit-input" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" value="' + esc(limitVal) + '" />';
        html += '<button class="pbtn pbtn-step" type="button" data-act="limit-step" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-delta="1" aria-label="Increase alert minutes">+</button>';
        html += '<span class="st-row-unit">min</span>';
        if (ams > 0 && s && it) {
          var stText = ms >= ams ? ("Time's up +" + Core.formatClock(ms - ams)) : (tStatus === 'running' ? ('rings in ' + Core.formatClock(ams - ms)) : ('limit ' + Math.round(Core.alertMin(it)) + ' min'));
          html += '<span class="alert-status limtxt' + (ms >= ams ? ' up' : '') + ' tabular" data-live="alert-status" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">' + esc(stText) + '</span>';
        }
        html += SR_SUBMIT + '</form>';
      }
      html += '</div>'; // st-body

      // 5. Switch Game + Money Actions flowing together below hairline divider
      var acts = orderedActivities(st);
      var otherActs = acts.filter(function (a) { return a.id !== act.id; });
      html += '<div class="st-actions-wrap">';
      if (otherActs.length > 0) {
        html += '<span class="st-row-label">Switch game</span>';
        for (var g = 0; g < otherActs.length; g++) {
          var gAct = otherActs[g];
          html += '<button class="pill-choice cap-game" type="button" data-act="switch-act" data-st="' + esc(st.id) + '" data-aid="' + esc(gAct.id) + '">' + esc(moreGameLabel(gAct)) + '</button>';
        }
      }
      if (mode === 'time') {
        html += '<button class="pill-action-birr-time" type="button" data-act="open-sheet" data-panel="timed" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + SVG_CLOCK + '<span>Pay for birr</span></button>';
      }
      html += '<button class="pill-action-extra" type="button" data-act="open-sheet" data-panel="extra" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">' + (exSum > 0 ? ('Add birr (' + exSum + ')') : 'Add birr') + '</button>';
      html += '<button class="pill-action-deposit" type="button" data-act="open-sheet" data-panel="deposit" data-st="' + esc(st.id) + '">' + (bal.deposit > 0 ? ('Deposit (' + Core.formatMoney(bal.deposit, cur) + ')') : 'Deposit') + '</button>';
      html += '</div>';

      // 6. Session Footer (Moved items, Balance, Transfer & Checkout)
      if (!empty || bal.deposit > 0 || earlierKeys.length > 0) {
        html += '<div class="st-foot">';
        if (earlierKeys.length > 0) {
          var hasMovedCard = earlierKeys.some(function (k) { return Core.isEarlierLine(s, s.items[k]); });
          var hasSameCard = earlierKeys.some(function (k) { return !Core.isEarlierLine(s, s.items[k]); });
          var boxTitle = (hasMovedCard && hasSameCard)
            ? 'Other & moved games'
            : (hasMovedCard ? 'Moved from earlier' : 'Other games in session');
          html += '<button class="st-moved-box" type="button" data-act="open-sheet" data-panel="earlier" data-st="' + esc(st.id) + '">';
          html += '<div class="st-moved-head"><span>' + boxTitle + '</span><span class="st-moved-edit">Manage</span></div>';
          for (var ekCard = 0; ekCard < earlierKeys.length; ekCard++) {
            var mIt = s.items[earlierKeys[ekCard]];
            var mInfo = itemPlayDetail(mIt, now, cur);
            var mLabel = Core.isEarlierLine(s, mIt) ? ((mIt.stationName || mIt.stationId) + ' \u00b7 ' + mIt.name) : mIt.name;
            html += '<div class="st-moved-row">';
            html += '<span class="st-moved-name">' + esc(mLabel) + (mInfo.detail ? (' <span class="st-moved-detail">(' + esc(mInfo.detail) + ')</span>') : '') + '</span>';
            html += '<strong class="st-moved-amt tabular" data-live="item-charge" data-sid="' + esc(s.id) + '" data-key="' + esc(mIt.key) + '">' + Core.formatMoney(mInfo.charge.total, cur) + '</strong>';
            html += '</div>';
          }
          html += '</button>';
        }
        var balText = 'Total ' + Core.formatMoney(bal.total, cur) +
          ' \u00b7 Paid in advance ' + Core.formatMoney(bal.deposit, cur) +
          (bal.refund > 0 ? (' \u00b7 Give back ' + Core.formatMoney(bal.refund, cur)) : (' \u00b7 Due ' + Core.formatMoney(bal.due, cur)));
        html += '<div class="st-bal tabular"' + (s ? (' data-live="balance-line" data-sid="' + esc(s.id) + '"') : '') + '>' + esc(balText) + '</div>';
        html += '<div class="st-foot-btns">';
        html += '<button class="btn-foot cap-move" type="button" data-act="open-sheet" data-panel="move" data-st="' + esc(st.id) + '"' + (empty ? ' disabled' : '') + '>' + SVG_SWAP + '<span>Move</span></button>';
        html += '<button class="btn-foot cap-finish" type="button" data-act="open-sheet" data-panel="finish" data-st="' + esc(st.id) + '">' + SVG_CHECK + '<span>Finish session</span></button>';
        html += '</div>';
        html += '</div>';
      }

      html += '</article>';
    }

    html += '</div>';
    return html;
  }

  function renderStationSheet(pan) {
    var cur = state.settings.currency;
    var now = Date.now();
    var st = Core.findStation(state.settings, pan.stId);
    if (!st) return '<div class="muted-note">Station not found</div>';

    var s = Core.activeSessionFor(state, st.id);
    var bal = s ? Core.balance(s, now) : { total: 0, deposit: 0, due: 0, refund: 0 };
    var act = pan.aid ? Core.findActivity(st, pan.aid) : activeActFor(st, s);
    if (!act) act = st.activities[0];
    var key = st.id + ':' + act.id;
    var it = s && s.items ? s.items[key] : null;
    var mode = it ? it.mode : Core.defaultModeFor(state.settings, act);
    var tPrice = it ? it.timePrice : act.timePrice;
    var iv = it ? it.interval : state.settings.interval;
    var ch = it ? Core.itemCharge(it, now) : { total: 0, ms: 0, games: 0 };

    var html = '<div class="sheet-head">';
    html += '<div style="display:flex;align-items:center;gap:8px;min-width:0;"><strong>' + esc(st.name) + '</strong><span class="st-total tabular"' + (s ? (' data-live="station-total" data-sid="' + esc(s.id) + '"') : '') + '>' + Core.formatMoney(bal.total, cur) + '</span></div>';
    html += '<button class="btn-close-x" type="button" data-act="close-sheet" aria-label="Close">\u00d7</button>';
    html += '</div>';

    if (pan.type === 'timed') {
      var tStatus = it ? Core.timerStatus(it) : 'idle';
      var ms = it ? Core.itemMs(it, now) : 0;
      var isUp = s && it ? Core.timeUp(it, now) : false;
      var ams = it ? Core.alertMs(it) : 0;
      var pMs = it ? Core.prepaidMs(it) : 0;
      var hasActiveAlarm = !!(s && it && isAlarmActive(s, it, now));

      html += '<div class="act-top">';
      html += '<div class="act-info"><span class="act-name">' + esc(act.name) + '</span><span class="act-price">' + Core.formatMoney(tPrice, cur) + ' / ' + iv + ' min</span></div>';
      html += '<span class="act-charge tabular"' + (s && it ? (' data-live="item-charge" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + '>' + Core.formatMoney(ch.total, cur) + '</span>';
      html += '</div>';

      if (hasActiveAlarm) {
        html += '<div class="alarm-banner"><span class="alarm-banner-text">TIME\'S UP</span><button class="btn btn-danger btn-sm" type="button" data-act="stop-alarm" data-st="' + esc(st.id) + '">Stop alarm</button></div>';
      }

      html += '<div class="timer-box' + (isUp && tStatus === 'running' ? ' timeup' : '') + '">';
      var shMinusDis = (tStatus === 'idle' || ms < 60000);
      var shClockCls = (isUp && tStatus === 'running') ? ' is-alarm' : (tStatus === 'running' ? ' is-running' : (tStatus === 'paused' ? ' is-paused' : ''));
      html += '<div class="timer-main">';
      html += '<div class="ctl timer-ctl">';
      html += '<button class="rb" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="-1"' + (s && it ? (' data-live="clock-dec" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + (shMinusDis ? ' disabled' : '') + ' aria-label="Subtract 1 minute">\u2212</button>';
      html += '<span class="timer-clock st-clock-text tabular' + shClockCls + '"' + (s && it ? (' data-live="clock" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '"') : '') + '>' + Core.formatClock(ms) + '</span>';
      html += '<button class="rb plus" type="button" data-act="t-clock-inc" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" aria-label="Add 1 minute">+</button>';
      html += '</div>';
      html += '<div class="timer-btns">';
      if (tStatus === 'idle') {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="t-start" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Start</button>';
      } else if (tStatus === 'running') {
        html += '<button class="btn btn-sm btn-blue" type="button" data-act="t-pause" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Pause</button>';
        html += '<button class="btn btn-xs btn-stop-timer" type="button" data-act="t-finish" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Finish</button>';
      } else if (tStatus === 'paused') {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="t-resume" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Resume</button>';
        html += '<button class="btn btn-xs btn-stop-timer" type="button" data-act="t-finish" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Finish</button>';
      } else {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="t-resume" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '">Resume</button>';
      }
      html += '</div></div>';

      if (pMs === 0) {
        html += '<div class="chip-row" style="justify-content:space-between;align-items:center;">';
        html += '<span class="muted-note" style="font-size:12.5px;">Rate billing</span>';
        html += '<div class="seg-toggle seg-sm">';
        html += '<button class="seg-btn' + (!(it && it.billByMinute) ? ' active' : '') + '" type="button" data-act="t-bill-min-set" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-val="0">Per ' + iv + ' min (' + Core.formatMoney(tPrice, cur) + ')</button>';
        html += '<button class="seg-btn' + ((it && it.billByMinute) ? ' active' : '') + '" type="button" data-act="t-bill-min-set" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-val="1">Exact min (' + Core.formatMoney(Core.round2(tPrice / iv), cur) + '/m)</button>';
        html += '</div></div>';
      }

      if (tStatus === 'idle') {
        html += '<form class="started-earlier" data-enter-act="t-start-earlier">';
        html += '<label for="se-' + esc(key) + '">Played earlier</label>';
        html += '<input id="se-' + esc(key) + '" class="input input-sm" type="number" inputmode="numeric" enterkeyhint="go" min="0" max="600" placeholder="min" data-bind="earlier-input" data-key="' + esc(key) + '" value="' + esc(earlierInputs[key] || '') + '" />';
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="t-start-earlier" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Start running</button>';
        html += '<button class="btn btn-sm btn-soft" type="button" data-act="t-log-earlier" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Log exact</button>';
        html += SR_SUBMIT + '</form>';
        html += '<div class="chip-row">';
        html += '<span class="muted-note" style="font-size:12px;">Quick fill:</span>';
        var earlyPresets = [5, 7, 8, 10, 15];
        for (var ep = 0; ep < earlyPresets.length; ep++) {
          html += '<button class="btn btn-xs" type="button" data-act="fill-earlier" data-key="' + esc(key) + '" data-min="' + earlyPresets[ep] + '">' + earlyPresets[ep] + 'm</button>';
        }
        html += '</div>';
      }

      var limitVal = it && it.limitMin > 0 ? String(it.limitMin) : '';
      html += '<form class="alert-row" data-enter-act="limit-input">';
      html += '<span style="font-weight:600;color:var(--muted);">Alert at</span>';
      html += '<button class="btn btn-xs" type="button" data-act="limit-step" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-delta="-1">\u22121</button>';
      html += '<input class="input input-sm" type="number" inputmode="numeric" enterkeyhint="done" min="0" max="600" placeholder="min" data-act="limit-input" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" value="' + esc(limitVal) + '" />';
      html += '<button class="btn btn-xs" type="button" data-act="limit-step" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-delta="1">+1</button>';
      if (ams > 0 && it) {
        var stText = ms >= ams ? ("Time's up +" + Core.formatClock(ms - ams)) : (tStatus === 'running' ? ('rings in ' + Core.formatClock(ams - ms)) : ('limit ' + Math.round(Core.alertMin(it)) + ' min'));
        html += '<span class="alert-status' + (ms >= ams ? ' up' : '') + ' tabular" data-live="alert-status" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">' + esc(stText) + '</span>';
      }
      html += SR_SUBMIT + '</form>';
      html += '<div class="chip-row">';
      var limPresets = [5, 7, 8, 10, 15];
      for (var lp = 0; lp < limPresets.length; lp++) {
        html += '<button class="btn btn-xs' + (it && it.limitMin === limPresets[lp] ? ' btn-primary' : '') + '" type="button" data-act="limit-set" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-val="' + limPresets[lp] + '">' + limPresets[lp] + 'm</button>';
      }
      if (it && it.limitMin > 0) {
        html += '<button class="btn btn-xs btn-ghost" type="button" data-act="limit-set" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-val="0">Clear</button>';
      }
      html += '</div>';

      if (tStatus !== 'idle') {
        html += '<form class="adjust-row" data-enter-act="t-adj-custom">';
        html += '<button class="btn btn-xs" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="-1">\u22121m</button>';
        html += '<button class="btn btn-xs" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="1">+1m</button>';
        html += '<button class="btn btn-xs" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-min="5">+5m</button>';
        html += '<input class="input input-sm" type="number" inputmode="numeric" enterkeyhint="done" placeholder="\u00b1min" data-bind="adj-input" data-key="' + esc(key) + '" value="' + esc(adjustInputs[key] || '') + '" />';
        html += '<button class="btn btn-xs btn-soft" type="button" data-act="t-adj-custom" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Apply</button>';
        html += SR_SUBMIT + '</form>';
      }

      html += '<div class="prepay-box">';
      html += '<div class="prepay-head">';
      html += '<span class="prepay-title">Pay for birr</span>';
      if (pMs > 0 && s && it) {
        if (ms > pMs) {
          html += '<span class="prepay-left overtime tabular" data-live="prepaid-left" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">Overtime +' + Core.formatClock(ms - pMs) + '</span>';
        } else {
          html += '<span class="prepay-left tabular" data-live="prepaid-left" data-sid="' + esc(s.id) + '" data-key="' + esc(key) + '">Time left: ' + Core.formatClock(pMs - ms) + '</span>';
        }
      }
      html += '</div>';

      html += '<form class="chip-row" data-enter-act="prepay-add-btn">';
      var pPresets = [5, 10, 20, 50, 100];
      for (var pp = 0; pp < pPresets.length; pp++) {
        html += '<button class="btn btn-xs" type="button" data-act="prepay-preview" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '" data-amt="' + pPresets[pp] + '">' + pPresets[pp] + '</button>';
      }
      html += '<input class="input input-sm" type="number" step="5" inputmode="numeric" enterkeyhint="go" placeholder="' + esc(cur) + '" data-bind="prepay-input" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '" value="' + esc(prepayInputs[key] || '') + '" />';
      html += '<button class="btn btn-xs btn-primary" type="button" data-act="prepay-add-btn" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-key="' + esc(key) + '">Pay for birr</button>';
      html += SR_SUBMIT + '</form>';

      html += '<div data-prepay-live="' + esc(key) + '">' + buildPrepayPreviewHtml(st.id, act.id, key, st.name, act.name, tPrice, iv, cur, prepayInputs[key]) + '</div>';

      if (it && it.prepaid && it.prepaid.length > 0) {
        for (var pi2 = 0; pi2 < it.prepaid.length; pi2++) {
          var pr = it.prepaid[pi2];
          var prMin = (pr.amount / tPrice) * iv;
          var prTime = new Date(pr.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          var isPrPaid = pr.paid !== false;
          html += '<div class="list-item">';
          html += '<span>' + esc(prTime) + ' \u00b7 Pay for <strong>' + pr.amount + ' ' + esc(cur) + '</strong> = ' + esc(Core.formatMinutesText(prMin)) + (isPrPaid ? ' <span class="muted-note">(paid)</span>' : '') + '</span>';
          html += '<div class="chip-row">';
          if (!isPrPaid) {
            html += '<button class="btn btn-xs btn-soft" type="button" data-act="prepay-mark-paid" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-idx="' + pi2 + '">Paid</button>';
          }
          html += '<button class="btn btn-xs btn-ghost" type="button" data-act="prepay-undo" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-idx="' + pi2 + '">\u00d7</button>';
          html += '</div></div>';
        }
      }
      html += '</div>'; // prepay-box
      html += '</div>'; // timer-box
    } else if (pan.type === 'split') {
      var splitOn = !!(s && s.split && s.split.on && st.loserPays && act.versus);
      var splitAgoTs = (s && stationGamesCount(st, s) > 0) ? lastMatchAddedAt(st, s) : 0;
      html += '<div class="act-top"><span class="act-name">' + esc(act.name) + ' \u00b7 Loser pays</span>';
      html += '<div class="seg-toggle">';
      html += '<button class="seg-btn' + (!splitOn ? ' active' : '') + '" type="button" data-act="toggle-split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-on="0">Shared</button>';
      html += '<button class="seg-btn' + (splitOn ? ' active' : '') + '" type="button" data-act="toggle-split" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-on="1">Loser pays</button>';
      html += '</div></div>';
      if (splitAgoTs > 0 && s) {
        html += '<span class="ago tabular" data-live="last-added" data-sid="' + esc(s.id) + '" data-st="' + esc(st.id) + '">' + esc(formatLastAddedText(splitAgoTs, now)) + '</span>';
      }

      if (splitOn && s && s.split) {
        var pTots = Core.playerTotals(s, now);
        html += '<div class="split-box">';
        for (var pi = 0; pi < pTots.players.length; pi++) {
          var pl = pTots.players[pi];
          var pGames = (it && it.byPlayer && it.byPlayer[pl.id]) || 0;
          html += '<div class="player-row">';
          html += '<button class="player-name-btn" type="button" data-act="rename-player" data-st="' + esc(st.id) + '" data-pid="' + esc(pl.id) + '">' + esc(pl.name) + ' <span class="muted-note">(' + Core.formatMoney(pl.amount, cur) + ')</span></button>';
          html += '<div class="counter-group">';
          html += '<button class="btn btn-xs" type="button" data-act="p-dec" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-pid="' + esc(pl.id) + '"' + (pGames <= 0 ? ' disabled' : '') + '>\u2212</button>';
          html += '<span class="tabular" style="min-width:24px;text-align:center;font-weight:700;">' + pGames + '</span>';
          html += '<button class="btn btn-xs btn-primary" type="button" data-act="p-inc" data-st="' + esc(st.id) + '" data-aid="' + esc(act.id) + '" data-pid="' + esc(pl.id) + '">+</button>';
          if (pTots.players.length > 2 && pl.games === 0) {
            html += '<button class="btn btn-xs btn-ghost" type="button" data-act="rm-player" data-st="' + esc(st.id) + '" data-pid="' + esc(pl.id) + '">\u00d7</button>';
          }
          html += '</div></div>';
        }
        if (pTots.players.length < 6) {
          html += '<form class="chip-row" style="margin-top:4px;" data-enter-act="add-player">';
          html += '<input class="input" style="flex:1;min-width:120px;" type="text" maxlength="16" enterkeyhint="done" placeholder="Player name" data-bind="player-input" data-st="' + esc(st.id) + '" value="' + esc(playerInputs[st.id] || '') + '" />';
          html += '<button class="btn btn-sm btn-soft" type="button" data-act="add-player" data-st="' + esc(st.id) + '">+ Add player</button>';
          html += SR_SUBMIT + '</form>';
        }
        html += '</div>';
      } else {
        html += '<div class="muted-note">Switch to Loser pays above to assign games per player.</div>';
      }
    } else if (pan.type === 'extra') {
      var targetAct = act;
      var targetMode = mode;
      var gameActs = st.activities.filter(function (a) {
        var xIt = s && s.items ? s.items[st.id + ':' + a.id] : null;
        return (xIt ? xIt.mode : Core.defaultModeFor(state.settings, a)) === 'game';
      });
      if (targetMode !== 'game' && gameActs.length > 0) {
        targetAct = gameActs[0];
      }
      var targetKey = st.id + ':' + targetAct.id;
      var targetIt = s && s.items ? s.items[targetKey] : null;

      html += '<div style="font-weight:700;">Add birr (' + esc(shortActName(targetAct)) + ')</div>';
      if (gameActs.length > 1) {
        html += '<div class="chip-row">';
        for (var ga = 0; ga < gameActs.length; ga++) {
          var gA = gameActs[ga];
          html += '<button class="btn btn-xs' + (gA.id === targetAct.id ? ' btn-primary' : '') + '" type="button" data-act="pick-extra-line" data-st="' + esc(st.id) + '" data-aid="' + esc(gA.id) + '">' + esc(shortActName(gA)) + '</button>';
        }
        html += '</div>';
      }
      html += '<div class="chip-row">';
      for (var ea = 0; ea < state.settings.extraAmounts.length; ea++) {
        var amt = state.settings.extraAmounts[ea];
        html += '<button class="btn btn-sm" type="button" data-act="do-extra" data-st="' + esc(st.id) + '" data-aid="' + esc(targetAct.id) + '" data-amt="' + amt + '">+' + amt + '</button>';
      }
      html += '</div>';
      html += '<form class="chip-row" data-enter-act="do-extra-custom">';
      html += '<input class="input" style="flex:1;" type="number" step="0.01" inputmode="decimal" enterkeyhint="go" placeholder="Other amount" data-bind="extra-input" data-st="' + esc(st.id) + '" value="' + esc(extraInputs[st.id] || '') + '" />';
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="do-extra-custom" data-st="' + esc(st.id) + '" data-aid="' + esc(targetAct.id) + '">Add</button>';
      html += SR_SUBMIT + '</form>';
      if (targetIt && targetIt.extras && targetIt.extras.length > 0) {
        html += '<div class="chip-row">';
        for (var exi = 0; exi < targetIt.extras.length; exi++) {
          html += '<span class="pill">Extra +' + Core.formatMoney(targetIt.extras[exi].amount, cur) + ' <button type="button" class="btn-ghost" style="border:none;cursor:pointer;font-weight:800;padding:0 4px;" data-act="undo-extra" data-st="' + esc(st.id) + '" data-aid="' + esc(targetAct.id) + '" data-idx="' + exi + '">\u00d7</button></span>';
        }
        html += '</div>';
      }
    } else if (pan.type === 'deposit') {
      html += '<div style="font-weight:700;">Deposit</div>';
      html += '<div class="chip-row">';
      var depQuick = [50, 100, 200, 500];
      for (var dq = 0; dq < depQuick.length; dq++) {
        html += '<button class="btn btn-sm" type="button" data-act="do-dep" data-st="' + esc(st.id) + '" data-amt="' + depQuick[dq] + '">+' + depQuick[dq] + '</button>';
      }
      html += '</div>';
      var di = depositInputs[st.id] || { add: '', set: '' };
      html += '<form class="chip-row" data-enter-act="do-dep-custom">';
      html += '<input class="input" style="flex:1;" type="number" step="0.01" inputmode="decimal" enterkeyhint="go" placeholder="Add another amount" data-bind="dep-add" data-st="' + esc(st.id) + '" value="' + esc(di.add || '') + '" />';
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="do-dep-custom" data-st="' + esc(st.id) + '">Add</button>';
      html += SR_SUBMIT + '</form>';
      html += '<form class="chip-row" data-enter-act="do-dep-set">';
      html += '<input class="input" style="flex:1;" type="number" step="0.01" inputmode="decimal" enterkeyhint="done" placeholder="Paid in total" data-bind="dep-set" data-st="' + esc(st.id) + '" value="' + esc(di.set || '') + '" />';
      html += '<button class="btn btn-sm btn-soft" type="button" data-act="do-dep-set" data-st="' + esc(st.id) + '">Set total</button>';
      html += SR_SUBMIT + '</form>';
      if (s && s.deposits && s.deposits.length > 0) {
        for (var dp = 0; dp < s.deposits.length; dp++) {
          var dep = s.deposits[dp];
          html += '<div class="list-item">';
          html += '<span>' + (dep.prepaid ? 'Pay for birr: ' : (dep.adjust ? 'Adjusted: ' : 'Deposit: ')) + '<strong>' + Core.formatMoney(dep.amount, cur) + '</strong></span>';
          if (!dep.prepaid) {
            html += '<button class="btn btn-xs btn-ghost" type="button" data-act="rm-dep" data-st="' + esc(st.id) + '" data-idx="' + dp + '">\u00d7</button>';
          }
          html += '</div>';
        }
      }
    } else if (pan.type === 'move') {
      html += '<div style="font-weight:700;">Move ' + esc(st.name) + ' to</div>';
      if (s) {
        var mvKeys = Object.keys(s.items || {}).filter(function (k) { return Core.isItemUsed(s.items[k]); });
        if (mvKeys.length > 0) {
          html += '<div class="panel-box">';
          for (var mvi = 0; mvi < mvKeys.length; mvi++) {
            var mvIt = s.items[mvKeys[mvi]];
            var mvInfo = itemPlayDetail(mvIt, now, cur);
            html += '<div class="list-item"><span>' + esc((mvIt.stationName || mvIt.stationId) + ' \u00b7 ' + mvIt.name) + (mvInfo.detail ? (' (' + esc(mvInfo.detail) + ')') : '') + '</span><strong class="tabular">' + Core.formatMoney(mvInfo.charge.total, cur) + '</strong></div>';
          }
          html += '</div>';
        }
      }
      html += '<div class="chip-row">';
      for (var mi = 0; mi < state.settings.stations.length; mi++) {
        var target = state.settings.stations[mi];
        if (target.id === st.id) continue;
        var ts = Core.activeSessionFor(state, target.id);
        var tBusy = ts && !Core.isEmptySession(ts);
        var tJoinCls = tBusy ? (isPs5Station(target) ? ' btn-amber' : ' btn-soft') : '';
        html += '<button class="btn btn-sm' + tJoinCls + '" type="button" data-act="do-move" data-st="' + esc(st.id) + '" data-to="' + esc(target.id) + '">' + (tBusy ? ('Join ' + esc(target.name)) : esc(target.name)) + '</button>';
      }
      html += '</div>';
    } else if (pan.type === 'earlier') {
      html += '<div style="font-weight:700;">Manage session games</div>';
      var curActEar = activeActFor(st, s);
      var curKeyEar = st.id + ':' + curActEar.id;
      var earlierKeys = s ? Object.keys(s.items || {}).filter(function (k) {
        return k !== curKeyEar && Core.isItemUsed(s.items[k]);
      }) : [];
      if (earlierKeys.length === 0) {
        html += '<div class="muted-note">No other games in session.</div>';
      } else {
        for (var ek = 0; ek < earlierKeys.length; ek++) {
          var eIt = s.items[earlierKeys[ek]];
          var eInfo = itemPlayDetail(eIt, now, cur);
          var eIsMoved = Core.isEarlierLine(s, eIt);
          var eHasPrepaid = !!(eIt.prepaid && eIt.prepaid.length > 0);
          var eLabel = (eIsMoved ? ((eIt.stationName || eIt.stationId) + ' \u00b7 ') : '') + eIt.name;
          html += '<div class="list-item">';
          html += '<span style="min-width:0;flex:1;">' + esc(eLabel) + (eInfo.detail ? (' (' + esc(eInfo.detail) + ')') : '') + ' \u00b7 <strong class="tabular" data-live="item-charge" data-sid="' + esc(s.id) + '" data-key="' + esc(eIt.key) + '">' + Core.formatMoney(eInfo.charge.total, cur) + '</strong></span>';
          html += '<div class="chip-row" style="flex-shrink:0;">';
          if (eIt.mode === 'game') {
            html += '<button class="btn btn-xs" type="button" data-act="earlier-dec" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '"' + ((eIt.count || 0) <= 0 ? ' disabled' : '') + ' aria-label="Subtract game">\u2212</button>';
            html += '<span class="tabular" style="min-width:22px;text-align:center;font-weight:700;">' + (eIt.count || 0) + '</span>';
            html += '<button class="btn btn-xs btn-primary" type="button" data-act="earlier-inc" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '" aria-label="Add game">+</button>';
          } else if (eIt.mode === 'time' && eIt.timer && eIt.timer.started) {
            var eMs = Core.itemMs(eIt, now);
            html += '<button class="btn btn-xs" type="button" data-act="earlier-t-adj" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '" data-min="-1"' + (eMs < 60000 ? ' disabled' : '') + ' aria-label="Subtract 1 minute">\u2212</button>';
            html += '<span class="tabular" style="min-width:44px;text-align:center;font-weight:700;" data-live="clock" data-sid="' + esc(s.id) + '" data-key="' + esc(eIt.key) + '">' + Core.formatClock(eMs) + '</span>';
            html += '<button class="btn btn-xs btn-primary" type="button" data-act="earlier-t-adj" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '" data-min="1" aria-label="Add 1 minute">+</button>';
            if (!eHasPrepaid) {
              var eIv = eIt.interval || state.settings.interval;
              html += '<button class="btn btn-xs' + (eIt.billByMinute ? ' btn-primary' : ' btn-soft') + '" type="button" data-act="earlier-bill-min" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '" title="Toggle exact minute billing">' + (eIt.billByMinute ? 'Exact' : (eIv + 'm')) + '</button>';
            }
          }
          if (!eIsMoved) {
            html += '<button class="btn btn-xs btn-soft" type="button" data-act="earlier-open" data-st="' + esc(st.id) + '" data-aid="' + esc(eIt.activityId) + '">Open</button>';
          }
          html += '<button class="btn btn-xs btn-ghost" type="button" data-act="earlier-rm" data-st="' + esc(st.id) + '" data-key="' + esc(eIt.key) + '" aria-label="Remove charge">\u00d7</button>';
          html += '</div></div>';
        }
      }
    } else if (pan.type === 'switch') {
      var prevActSw = Core.findActivity(st, pan.aid) || act;
      var toActSw = Core.findActivity(st, pan.toAid) || st.activities[0];
      var prevKeySw = st.id + ':' + prevActSw.id;
      var prevItSw = s && s.items ? s.items[prevKeySw] : null;
      var prevMsSw = prevItSw ? Core.itemMs(prevItSw, now) : 0;
      var prevIvSw = (prevItSw && prevItSw.interval) || state.settings.interval;
      var prevTpSw = (prevItSw && prevItSw.timePrice !== undefined) ? prevItSw.timePrice : prevActSw.timePrice;
      var prevHasPreSw = !!(prevItSw && Core.prepaidMs(prevItSw) > 0);
      var swExMin = Math.max(1, Math.round(prevMsSw / 60000));
      var swExAmt = Core.round2((swExMin / prevIvSw) * prevTpSw);
      var swBlkCnt = Math.max(1, Math.ceil(prevMsSw / (prevIvSw * 60000)));
      var swBlkAmt = Core.round2(swBlkCnt * prevTpSw);
      var leftMinSw = (prevIvSw - (swExMin % prevIvSw)) % prevIvSw;

      var toKeySw = st.id + ':' + toActSw.id;
      var toItSw = s && s.items ? s.items[toKeySw] : null;
      var toIvSw = (toItSw && toItSw.interval) || state.settings.interval;
      var resolvedNextMode = pan.nextMode || (toItSw ? toItSw.mode : Core.defaultModeFor(state.settings, toActSw));
      if (toActSw.billing === 'time' || toActSw.type === 'gta') resolvedNextMode = 'time';
      if (toActSw.billing === 'game') resolvedNextMode = 'game';
      var nextBillMinSw = !!pan.nextBillMin;
      var nextLimSw = Number(pan.nextLimitMin) || 0;
      var autoStartSw = !!pan.autoStart;

      html += '<div style="font-weight:700;">Switch game <span class="muted-note" style="font-weight:400;">' + esc(prevActSw.name) + ' \u2192 ' + esc(toActSw.name) + '</span></div>';
      html += '<div class="switch-box">';
      html += '<div class="switch-row-top"><strong>' + esc(prevActSw.name) + '</strong><span class="muted-note">' + Core.formatMoney(prevTpSw, cur) + ' / ' + prevIvSw + ' min</span></div>';
      html += '<div class="timer-main">';
      html += '<div class="ctl timer-ctl">';
      html += '<button class="rb" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(prevActSw.id) + '" data-min="-1"' + (s && prevItSw ? (' data-live="clock-dec" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + (prevMsSw < 60000 ? ' disabled' : '') + ' aria-label="Subtract 1 minute">\u2212</button>';
      html += '<span class="timer-clock st-clock-text tabular is-running"' + (s && prevItSw ? (' data-live="clock" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + '>' + Core.formatClock(prevMsSw) + '</span>';
      html += '<button class="rb plus" type="button" data-act="t-adj" data-st="' + esc(st.id) + '" data-aid="' + esc(prevActSw.id) + '" data-min="1" aria-label="Add 1 minute">+</button>';
      html += '</div></div>';
      if (!prevHasPreSw) {
        html += '<div class="switch-summary">';
        html += '<div class="switch-opt"><span>Exact min</span><strong class="tabular"' + (s && prevItSw ? (' data-live="sw-exact-info" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + '>' + swExMin + ' min \u00b7 ' + Core.formatMoney(swExAmt, cur) + '</strong></div>';
        html += '<div class="switch-opt"><span>Per ' + prevIvSw + 'm block</span><strong class="tabular"' + (s && prevItSw ? (' data-live="sw-block-info" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + '>' + swBlkCnt + ' \u00d7 ' + prevIvSw + ' min \u00b7 ' + Core.formatMoney(swBlkAmt, cur) + '</strong></div>';
        html += '</div>';
      }
      html += '</div>';

      html += '<div class="switch-box">';
      html += '<div class="switch-row-top"><strong>Next: ' + esc(toActSw.name) + '</strong><span class="muted-note">' + (resolvedNextMode === 'game' ? (Core.formatMoney(toActSw.price, cur) + ' / game') : (Core.formatMoney(toActSw.timePrice, cur) + ' / ' + toIvSw + 'm')) + '</span></div>';
      if (toActSw.billing === 'both' || toActSw.billing === 'time') {
        html += '<div class="seg-toggle seg-sm">';
        if (toActSw.billing === 'both') {
          html += '<button class="seg-btn' + (resolvedNextMode === 'game' ? ' active' : '') + '" type="button" data-act="sw-next-mode" data-mode="game">Per game</button>';
        }
        html += '<button class="seg-btn' + (resolvedNextMode === 'time' && !nextBillMinSw ? ' active' : '') + '" type="button" data-act="sw-next-mode" data-mode="block">Per ' + toIvSw + 'm</button>';
        html += '<button class="seg-btn' + (resolvedNextMode === 'time' && nextBillMinSw ? ' active' : '') + '" type="button" data-act="sw-next-mode" data-mode="exact">Exact min</button>';
        html += '</div>';
      }
      if (resolvedNextMode === 'time') {
        html += '<div class="chip-row" style="align-items:center;">';
        html += '<span class="muted-note" style="font-size:12px;">Alert at</span>';
        if (leftMinSw > 0) {
          html += '<button class="btn btn-xs' + (nextLimSw === leftMinSw ? ' btn-primary' : ' btn-soft') + '" type="button" data-act="sw-next-limit" data-val="' + leftMinSw + '">Left ' + leftMinSw + 'm</button>';
        }
        var swPresets = [5, 7, 8, 10];
        for (var swi = 0; swi < swPresets.length; swi++) {
          html += '<button class="btn btn-xs' + (nextLimSw === swPresets[swi] ? ' btn-primary' : '') + '" type="button" data-act="sw-next-limit" data-val="' + swPresets[swi] + '">' + swPresets[swi] + 'm</button>';
        }
        html += '<button class="btn btn-xs' + (nextLimSw === 0 ? ' btn-primary' : '') + '" type="button" data-act="sw-next-limit" data-val="0">None</button>';
        html += '</div>';
        html += '<label class="toggle-row" style="padding:2px 0;"><span>Start next timer right away</span><input type="checkbox" data-act="sw-toggle-autostart"' + (autoStartSw ? ' checked' : '') + ' /></label>';
      }
      html += '</div>';

      html += '<div class="chip-row" style="flex-direction:column;align-items:stretch;">';
      if (!prevHasPreSw) {
        html += '<button class="btn btn-primary" type="button" data-act="do-switch" data-st="' + esc(st.id) + '" data-finish="exact"' + (s && prevItSw ? (' data-live="sw-exact-btn" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + '>Exact ' + swExMin + 'm (' + Core.formatMoney(swExAmt, cur) + ') &amp; Switch</button>';
      }
      html += '<button class="btn ' + (prevHasPreSw ? 'btn-primary' : 'btn-soft') + '" type="button" data-act="do-switch" data-st="' + esc(st.id) + '" data-finish="block"' + (s && prevItSw ? (' data-live="sw-block-btn" data-sid="' + esc(s.id) + '" data-key="' + esc(prevKeySw) + '"') : '') + '>' + prevIvSw + 'm block (' + Core.formatMoney(swBlkAmt, cur) + ') &amp; Switch</button>';
      html += '<button class="btn" type="button" data-act="do-switch" data-st="' + esc(st.id) + '" data-finish="pause">Pause &amp; Switch</button>';
      html += '</div>';
    } else if (pan.type === 'finish') {
      html += '<div style="font-weight:700;">Finish ' + esc(st.name) + '</div>';
      if (s) {
        var fKeys = Object.keys(s.items || {});
        for (var fi = 0; fi < fKeys.length; fi++) {
          var fIt = s.items[fKeys[fi]];
          if (!Core.isItemUsed(fIt)) continue;
          var fInfo = itemPlayDetail(fIt, now, cur);
          html += '<div class="list-item"><span>' + esc(fIt.stationName + ' \u00b7 ' + fIt.name) + (fInfo.detail ? (' (' + esc(fInfo.detail) + ')') : '') + '</span><strong class="tabular">' + Core.formatMoney(fInfo.charge.total, cur) + '</strong></div>';
        }
      }
      html += '<div class="tabular" style="font-size:16px;font-weight:700;padding-top:4px;">Total: ' + Core.formatMoney(bal.total, cur) + (bal.deposit > 0 ? (' \u00b7 Paid in advance: ' + Core.formatMoney(bal.deposit, cur)) : '') + (bal.due > 0 ? (' \u00b7 Due: ' + Core.formatMoney(bal.due, cur)) : '') + '</div>';

      var isEmptyFin = !s || Core.isEmptySession(s);
      var wallets = Core.availableWallets(state.settings);
      if (wallets.length > 0 && !isEmptyFin) {
        var curW = selectedWallet[st.id] || state.settings.erp.walletId || wallets[0].id;
        if (!wallets.some(function (wl) { return wl.id === curW; })) {
          curW = wallets[0].id;
        }
        html += '<div><div class="muted-note" style="margin-bottom:6px;font-weight:600;color:var(--tx);">Payment wallet</div><div class="chip-row">';
        for (var wi = 0; wi < wallets.length; wi++) {
          var w = wallets[wi];
          html += '<button class="btn btn-sm' + (w.id === curW ? ' btn-primary' : '') + '" type="button" data-act="pick-wallet" data-st="' + esc(st.id) + '" data-wid="' + esc(w.id) + '">' + esc(w.name) + '</button>';
        }
        html += '</div></div>';
      }

      if (bal.deposit < bal.total && !isEmptyFin && finishUnpaidOpen[st.id]) {
        var cErr = customerErrors[st.id] || '';
        var finishCustVal = customerInputs[st.id] || '';
        html += '<form class="unpaid-reg-box' + (cErr ? ' is-error' : '') + '" data-enter-act="do-finish">';
        html += '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>Register receivable</strong><span class="muted-note">Balance ' + Core.formatMoney(bal.due, cur) + '</span></div>';
        html += '<input id="finish-cust-' + esc(st.id) + '" class="input" type="text" maxlength="60" enterkeyhint="done" placeholder="Customer name (required)" data-bind="customer-input" data-st="' + esc(st.id) + '" value="' + esc(finishCustVal) + '" />';
        html += '<input class="input" type="tel" maxlength="30" enterkeyhint="done" placeholder="Phone (optional)" data-bind="phone-input" data-st="' + esc(st.id) + '" value="' + esc(phoneInputs[st.id] || '') + '" />';
        if (cErr) {
          html += '<div class="field-error">' + esc(cErr) + '</div>';
        }
        html += '<div data-cust-list="finish-' + esc(st.id) + '">' + renderCustomerPickChips(finishCustVal, 'finish', st.id, cur, finishCustVal) + '</div>';
        html += '<div class="chip-row">';
        html += '<button class="btn btn-sm btn-amber" type="button" data-act="do-finish" data-st="' + esc(st.id) + '" data-paid="0">Save receivable</button>';
        html += '<button class="btn btn-sm" type="button" data-act="cancel-unpaid-reg" data-st="' + esc(st.id) + '">Cancel</button>';
        html += '</div>' + SR_SUBMIT + '</form>';
      }

      html += '<div class="chip-row">';
      if (bal.deposit >= bal.total) {
        var finLabel = bal.refund > 0 ? ('Finish \u00b7 give back ' + Core.formatMoney(bal.refund, cur)) : 'Finish';
        html += '<button class="btn btn-primary" type="button" data-act="do-finish" data-st="' + esc(st.id) + '" data-paid="1">' + esc(finLabel) + '</button>';
        html += '<button class="btn" type="button" data-act="close-sheet">Keep going</button>';
      } else {
        html += '<button class="btn btn-primary" type="button" data-act="do-finish" data-st="' + esc(st.id) + '" data-paid="1">Paid</button>';
        if (!finishUnpaidOpen[st.id]) {
          html += '<button class="btn btn-amber" type="button" data-act="start-unpaid-reg" data-st="' + esc(st.id) + '">Receivable (Not paid)</button>';
        }
        html += '<button class="btn" type="button" data-act="close-sheet">Keep going</button>';
      }
      html += '</div>';
    }

    return html;
  }

  function renderReports() {
    var cur = state.settings.currency;
    var range = Core.reportRange(reportKind, reportDate, reportFrom, reportTo, Date.now());
    var rep = Core.buildReport(state.sessions, range.startMs, range.endMs, state.settings);

    var html = '<section class="card plain">';
    html += '<div class="chip-row">';
    var kinds = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']];
    for (var k = 0; k < kinds.length; k++) {
      html += '<button class="btn btn-sm' + (reportKind === kinds[k][0] ? ' btn-primary' : '') + '" type="button" data-act="rep-kind" data-kind="' + kinds[k][0] + '">' + kinds[k][1] + '</button>';
    }
    html += '</div>';
    html += '<div class="chip-row" style="margin-top:10px;">';
    if (reportKind === 'custom') {
      html += '<div class="field-row" style="flex:1;"><label>From</label><input class="input" type="date" data-act="rep-from" value="' + esc(reportFrom) + '" /></div>';
      html += '<div class="field-row" style="flex:1;"><label>To</label><input class="input" type="date" data-act="rep-to" value="' + esc(reportTo) + '" /></div>';
    } else {
      html += '<div class="field-row" style="flex:1;"><label>Date</label><input class="input" type="date" data-act="rep-date" value="' + esc(reportDate) + '" /></div>';
    }
    html += '</div></section>';

    html += '<section class="card plain kpi-hero">';
    html += '<span class="kpi-hero-label">Collected</span>';
    html += '<span class="kpi-big tabular">' + Core.formatMoney(rep.collected, cur) + '</span>';
    html += '</section>';

    html += '<section class="card plain">';
    html += '<div class="kpi-grid">';
    html += '<div class="kpi-sub"><div class="kpi-label">Receivables</div><div class="kpi-val tabular">' + Core.formatMoney(rep.unpaid, cur) + '</div></div>';
    html += '<div class="kpi-sub"><div class="kpi-label">Deposits on receivables</div><div class="kpi-val tabular">' + Core.formatMoney(rep.depositsOnUnpaid, cur) + '</div></div>';
    html += '<div class="kpi-sub"><div class="kpi-label">Sessions</div><div class="kpi-val tabular">' + rep.count + ' <span class="muted-note">(' + rep.paidCount + ' paid / ' + rep.unpaidCount + ' rec)</span></div></div>';
    html += '<div class="kpi-sub"><div class="kpi-label">Game totals</div><div class="muted-note" style="margin-top:4px;">FC27: ' + rep.games.fc.games + ' games, ' + rep.games.fc.minutes + 'm<br/>GTA: ' + rep.games.gta.games + ' games, ' + rep.games.gta.minutes + 'm<br/>Car: ' + rep.games.car.games + ' games, ' + rep.games.car.minutes + 'm<br/>VR: ' + rep.games.vr.games + ' games</div></div>';
    html += '</div></section>';

    html += renderBarsCard('By wallet', rep.byWallet, cur);
    html += renderBarsCard('Receivables by customer', rep.byCustomer || [], cur, 'No receivables in this range.');
    html += renderBarsCard('By station', rep.byStation, cur);
    html += renderBarsCard('By game', rep.byGame, cur);
    return html;
  }

  function renderBarsCard(title, rows, cur, emptyMsg) {
    var html = '<section class="card plain"><h3 style="margin:0 0 8px 0;font-size:15px;">' + esc(title) + '</h3>';
    if (rows.length === 0) {
      html += '<div class="muted-note">' + esc(emptyMsg || 'No paid sessions in this range.') + '</div>';
    } else {
      var max = rows[0].amount || 1;
      for (var i = 0; i < rows.length; i++) {
        var pct = Math.round((rows[i].amount / max) * 100);
        html += '<div class="bar-row">';
        html += '<div class="bar-head"><span>' + esc(rows[i].name) + '</span><span class="tabular">' + Core.formatMoney(rows[i].amount, cur) + '</span></div>';
        html += '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;"></div></div>';
        html += '</div>';
      }
    }
    html += '</section>';
    return html;
  }

  function renderHistory() {
    var cur = state.settings.currency;
    var issues = state.settings.erp.enabled ? Core.erpIssues(state.sessions, state.settings.erp) : [];
    var html = '';

    if (issues.length > 0) {
      html += '<div class="warn-box">ERP sync warning: the following sessions were lowered after sending and must be adjusted by hand in the ERP: <strong>' +
        issues.map(function (s) { return esc(s.id); }).join(', ') + '</strong></div>';
    }

    var recSummary = Core.buildReceivables(state.sessions);
    html += '<section class="card plain"><div class="chip-row">';
    html += '<button class="btn btn-sm' + (historyFilter === 'all' ? ' btn-primary' : '') + '" type="button" data-act="hist-filter" data-val="all">All sessions</button>';
    html += '<button class="btn btn-sm' + (historyFilter === 'unpaid' ? ' btn-primary' : '') + '" type="button" data-act="hist-filter" data-val="unpaid">Receivables' + (recSummary.count > 0 ? (' (' + recSummary.count + ')') : '') + '</button>';
    html += '</div></section>';

    if (historyFilter === 'unpaid') {
      html += '<section class="card plain receivables-summary">';
      html += '<div class="rec-sum-top"><div><div class="muted-note">Total receivables due</div><div class="rec-sum-total tabular">' + Core.formatMoney(recSummary.totalDue, cur) + '</div></div>';
      html += '<div class="muted-note" style="text-align:right;">' + recSummary.count + ' open · ' + recSummary.customers.length + ' customers</div></div>';
      if (recSummary.customers.length > 0) {
        html += '<div class="chip-row">';
        html += '<button class="btn btn-xs' + (!historyCustomerFilter ? ' btn-primary' : '') + '" type="button" data-act="hist-cust-filter" data-cust="">All</button>';
        for (var rci = 0; rci < recSummary.customers.length; rci++) {
          var rc = recSummary.customers[rci];
          html += '<button class="btn btn-xs' + (historyCustomerFilter === rc.key ? ' btn-primary' : '') + '" type="button" data-act="hist-cust-filter" data-cust="' + esc(rc.key) + '">' + esc(rc.name) + ' \u00b7 ' + Core.formatMoney(rc.due, cur) + '</button>';
        }
        html += '</div>';
      }
      html += '</section>';
    }

    var list = state.sessions.filter(function (s) {
      if (s.status !== 'completed') return false;
      if (historyFilter === 'unpaid') {
        if (s.paid) return false;
        if (historyCustomerFilter) {
          var cKey = ((typeof s.customerName === 'string' && s.customerName.trim()) ? s.customerName.trim() : 'Unnamed').toLowerCase();
          if (cKey !== historyCustomerFilter) return false;
        }
      }
      return true;
    }).sort(function (a, b) {
      return (b.finishedAt || 0) - (a.finishedAt || 0);
    });

    html += '<section class="card plain" style="padding:0;">';
    if (list.length === 0) {
      html += '<div style="padding:16px;" class="muted-note">' + (historyFilter === 'unpaid' ? 'No open receivables.' : 'No completed sessions yet.') + '</div>';
    } else {
      var shown = list.slice(0, historyLimit);
      for (var i = 0; i < shown.length; i++) {
        var s = shown[i];
        var stNames = (s.stationsUsed || []).map(function (x) { return x.name; }).join(', ') || s.stationId;
        var summary = Core.sessionSummaryText(s, s.finishedAt);
        var corrected = (s.audit || []).some(function (a) {
          return (a.changes || []).some(function (c) { return c.field !== 'paid'; });
        });
        var recDue = !s.paid ? Core.receivableBalance(s) : 0;
        var isPartial = !s.paid && (s.deposit || 0) > 0 && recDue < (s.total || 0);
        html += '<div class="history-row" data-act="open-session" data-sid="' + esc(s.id) + '">';
        html += '<div style="min-width:0;">';
        html += '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">';
        html += '<strong>' + esc(s.id) + '</strong>';
        html += '<span class="status-chip ' + (s.paid ? 'paid' : 'unpaid') + '">' + (s.paid ? 'Paid' : (isPartial ? 'Partial' : 'Receivable')) + '</span>';
        if (s.customerName) {
          html += '<span class="status-chip customer">' + esc(s.customerName + (s.customerPhone ? (' \u00b7 ' + s.customerPhone) : '')) + '</span>';
        }
        if (s.paid && (s.walletName || s.walletId)) {
          var histW = Core.resolveWallet(state.settings, s.walletId);
          html += '<span class="status-chip wallet">' + esc(s.walletName || (histW ? histW.name : s.walletId)) + '</span>';
        }
        if (corrected) html += '<span class="muted-note">corrected</span>';
        html += '</div>';
        html += '<div class="muted-note" style="margin-top:2px;">' + esc(stNames + (summary ? (' \u00b7 ' + summary) : '')) + '</div>';
        html += '</div>';
        if (!s.paid) {
          html += '<div class="history-amount-col"><div class="history-amount rec-due tabular">Due ' + Core.formatMoney(recDue, cur) + '</div>' + (isPartial ? ('<div class="muted-note tabular">of ' + Core.formatMoney(s.total, cur) + '</div>') : '') + '</div>';
        } else {
          html += '<div class="history-amount tabular">' + Core.formatMoney(s.total, cur) + '</div>';
        }
        html += '</div>';
      }
      if (list.length > historyLimit) {
        html += '<div style="padding:12px;text-align:center;"><button class="btn btn-sm" type="button" data-act="hist-more">Show more</button></div>';
      }
    }
    html += '</section>';
    return html;
  }

  function renderSheet() {
    var backdrop = document.getElementById('sheetBackdrop');
    var sheet = document.getElementById('sheet');
    if (activeStationSheet && activeStationSheet.type === 'ios-install') {
      backdrop.classList.remove('hidden');
      sheet.innerHTML = '<div class="sheet-head"><strong>Install on iPhone / iPad</strong><button class="btn-close-x" type="button" data-act="close-sheet" aria-label="Close">\u00d7</button></div>' +
        '<div class="panel-box">' +
        '<div style="font-size:14px;line-height:1.5;">1. Tap the <strong>Share</strong> icon in Safari.<br/>2. Scroll down and tap <strong>Add to Home Screen</strong>.<br/>3. Open <strong>Game Counter</strong> from your home screen to run full-screen offline.</div>' +
        '</div>' +
        '<button class="btn btn-primary" type="button" data-act="close-sheet">Got it</button>';
      return;
    }
    if (activeStationSheet) {
      backdrop.classList.remove('hidden');
      sheet.innerHTML = renderStationSheet(activeStationSheet);
      return;
    }
    var s = Core.findSession(state, activeSheetSessionId);
    if (!s) {
      backdrop.classList.add('hidden');
      return;
    }

    backdrop.classList.remove('hidden');
    var cur = state.settings.currency;
    var durMin = Math.round(Math.max(0, (s.finishedAt || Date.now()) - s.startedAt) / 60000);
    var recDueSheet = !s.paid ? Core.receivableBalance(s) : 0;
    var isPartialSheet = !s.paid && (s.deposit || 0) > 0 && recDueSheet < (s.total || 0);
    var html = '';

    html += '<div class="sheet-head">';
    var hdrWallet = s.paid && (s.walletName || s.walletId) ? (s.walletName || Core.resolveWallet(state.settings, s.walletId).name) : '';
    html += '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><strong>' + esc(s.id) + '</strong><span class="status-chip ' + (s.paid ? 'paid' : 'unpaid') + '">' + (s.paid ? 'Paid' : (isPartialSheet ? 'Partial' : 'Receivable')) + '</span>' + (s.customerName ? ('<span class="status-chip customer">' + esc(s.customerName) + '</span>') : '') + (hdrWallet ? ('<span class="status-chip wallet">' + esc(hdrWallet) + '</span>') : '') + '</div>';
    html += '<button class="btn-close-x" type="button" data-act="close-sheet" aria-label="Close">\u00d7</button>';
    html += '</div>';

    html += '<div class="muted-note">' + new Date(s.startedAt).toLocaleString() + ' \u2192 ' + (s.finishedAt ? new Date(s.finishedAt).toLocaleTimeString() : '') + ' (' + durMin + ' min)</div>';
    if (s.customerName || s.customerPhone) {
      html += '<div class="muted-note">Customer: <strong style="color:var(--tx);">' + esc(s.customerName || 'Unnamed') + '</strong>' + (s.customerPhone ? (' \u00b7 ' + esc(s.customerPhone)) : '') + '</div>';
    }

    if (!correctMode) {
      // Lines
      var keys = Object.keys(s.items || {});
      for (var i = 0; i < keys.length; i++) {
        var it = s.items[keys[i]];
        if (!Core.isItemUsed(it)) continue;
        var ch = Core.itemCharge(it, s.finishedAt);
        var mathParts = [];
        if (ch.games > 0) mathParts.push(ch.games + ' \u00d7 ' + it.gamePrice);
        if (it.timer && it.timer.started) {
          if (ch.prepaidAmount > 0) {
            var pMin = (ch.prepaidAmount / it.timePrice) * it.interval;
            mathParts.push('pay for ' + ch.prepaidAmount + ' = ' + Core.formatMinutesText(pMin) + (ch.overBlocks > 0 ? (', then ' + ch.overBlocks + ' more blocks \u00d7 ' + it.timePrice) : ''));
          } else if (ch.billByMinute) {
            mathParts.push(Core.formatClock(ch.ms) + ' played, ' + ch.billedMin + ' min exact \u00d7 ' + Core.round2(it.timePrice / it.interval) + '/min');
          } else {
            mathParts.push(Core.formatClock(ch.ms) + ' played, ' + ch.blocks + ' \u00d7 ' + it.timePrice + ' (per ' + it.interval + ' min)');
          }
        }
        if (ch.extraAmount > 0) mathParts.push('extra ' + ch.extraAmount);
        html += '<div class="list-item"><span><strong>' + esc(it.stationName + ' \u00b7 ' + it.name) + '</strong><br/><span class="muted-note">' + esc(mathParts.join(' + ')) + '</span></span><strong class="tabular">' + Core.formatMoney(ch.total, cur) + '</strong></div>';
      }

      if (s.split && s.split.on) {
        var pt = Core.playerTotals(s, s.finishedAt);
        html += '<div class="panel-box"><strong style="font-size:13px;">Loser pays</strong>';
        for (var pi = 0; pi < pt.players.length; pi++) {
          html += '<div class="list-item"><span>' + esc(pt.players[pi].name) + ' (' + pt.players[pi].games + ')</span><span class="tabular">' + Core.formatMoney(pt.players[pi].amount, cur) + '</span></div>';
        }
        if (pt.shared.amount > 0) {
          html += '<div class="list-item"><span>Shared</span><span class="tabular">' + Core.formatMoney(pt.shared.amount, cur) + '</span></div>';
        }
        html += '</div>';
      }

      html += '<div class="tabular" style="font-weight:700;">Total: ' + Core.formatMoney(s.total, cur) + ' \u00b7 Paid/Deposit: ' + Core.formatMoney(s.deposit, cur) + (!s.paid ? (' \u00b7 Balance due: <span style="color:#92400e;">' + Core.formatMoney(recDueSheet, cur) + '</span>') : (s.refund > 0 ? (' \u00b7 Refund: ' + Core.formatMoney(s.refund, cur)) : '')) + '</div>';

      if (!s.paid) {
        var histWallets = Core.availableWallets(state.settings);
        if (histWallets.length > 0) {
          var curSheetW = sheetSelectedWallet[s.id] || state.settings.erp.walletId || histWallets[0].id;
          if (!histWallets.some(function (wl) { return wl.id === curSheetW; })) curSheetW = histWallets[0].id;
          html += '<div><div class="muted-note" style="margin-bottom:6px;font-weight:600;color:var(--tx);">Payment wallet</div><div class="chip-row">';
          for (var hwi = 0; hwi < histWallets.length; hwi++) {
            var hw = histWallets[hwi];
            html += '<button class="btn btn-sm' + (hw.id === curSheetW ? ' btn-primary' : '') + '" type="button" data-act="pick-sheet-wallet" data-sid="' + esc(s.id) + '" data-wid="' + esc(hw.id) + '">' + esc(hw.name) + '</button>';
          }
          html += '</div></div>';
        }

        html += '<form class="receivable-pay-box" data-enter-act="rec-pay-amount">';
        html += '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>Collect receivable</strong><span class="muted-note tabular">Balance due: ' + Core.formatMoney(recDueSheet, cur) + '</span></div>';
        html += '<div class="chip-row">';
        html += '<input class="input" style="flex:1;min-width:120px;" type="number" step="0.01" min="0.01" inputmode="decimal" enterkeyhint="go" placeholder="Partial amount" data-bind="rec-pay-input" data-sid="' + esc(s.id) + '" value="' + esc(payRecInputs[s.id] || '') + '" />';
        html += '<button class="btn btn-sm btn-soft" type="button" data-act="rec-pay-amount" data-sid="' + esc(s.id) + '">Collect part</button>';
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="rec-pay-full" data-sid="' + esc(s.id) + '">Settle full (' + Core.formatMoney(recDueSheet, cur) + ')</button>';
        html += '</div>' + SR_SUBMIT + '</form>';
      }

      if (s.paid && sheetUnpaidMode[s.id]) {
        var sErr = sheetCustomerErrors[s.id] || '';
        var sheetCustVal = sheetCustomerInputs[s.id] !== undefined ? sheetCustomerInputs[s.id] : (s.customerName || '');
        html += '<form class="unpaid-reg-box' + (sErr ? ' is-error' : '') + '" data-enter-act="sheet-unpaid-confirm">';
        html += '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>Register receivable</strong><span class="muted-note">Customer name required</span></div>';
        html += '<input id="sheet-cust-' + esc(s.id) + '" class="input" type="text" maxlength="60" enterkeyhint="done" placeholder="Customer name (required)" data-bind="sheet-customer-input" data-sid="' + esc(s.id) + '" value="' + esc(sheetCustVal) + '" />';
        html += '<input class="input" type="tel" maxlength="30" enterkeyhint="done" placeholder="Phone (optional)" data-bind="sheet-phone-input" data-sid="' + esc(s.id) + '" value="' + esc(sheetPhoneInputs[s.id] !== undefined ? sheetPhoneInputs[s.id] : (s.customerPhone || '')) + '" />';
        if (sErr) {
          html += '<div class="field-error">' + esc(sErr) + '</div>';
        }
        html += '<div data-cust-list="sheet-' + esc(s.id) + '">' + renderCustomerPickChips(sheetCustVal, 'sheet', s.id, cur, sheetCustVal) + '</div>';
        html += '<div class="chip-row">';
        html += '<button class="btn btn-sm btn-amber" type="button" data-act="sheet-unpaid-confirm" data-sid="' + esc(s.id) + '">Save receivable</button>';
        html += '<button class="btn btn-sm" type="button" data-act="sheet-unpaid-cancel" data-sid="' + esc(s.id) + '">Cancel</button>';
        html += '</div>' + SR_SUBMIT + '</form>';
      }

      html += '<div class="chip-row">';
      if (s.paid && !sheetUnpaidMode[s.id]) {
        html += '<button class="btn btn-sm" type="button" data-act="sheet-paid" data-sid="' + esc(s.id) + '" data-paid="0">Move to receivables</button>';
      }
      html += '<button class="btn btn-sm" type="button" data-act="sheet-edit-start">Correct session</button>';
      html += '</div>';
    } else {
      // Correct session form
      html += '<form id="correctForm" class="settings-group">';
      var cKeys = Object.keys(s.items || {});
      for (var ci = 0; ci < cKeys.length; ci++) {
        var cit = s.items[cKeys[ci]];
        if (!Core.isItemUsed(cit)) continue;
        var cCh = Core.itemCharge(cit, s.finishedAt);
        html += '<div class="panel-box"><strong>' + esc(cit.stationName + ' \u00b7 ' + cit.name) + '</strong>';
        html += '<div class="field-row"><label>Games</label><input class="input" type="number" min="0" step="1" name="count:' + esc(cit.key) + '" value="' + (cit.count || 0) + '" /></div>';
        if (s.split && s.split.on && s.split.players) {
          for (var sp = 0; sp < s.split.players.length; sp++) {
            var spl = s.split.players[sp];
            var sg = (cit.byPlayer && cit.byPlayer[spl.id]) || 0;
            html += '<div class="field-row"><label>' + esc(spl.name) + ' games</label><input class="input" type="number" min="0" step="1" name="player:' + esc(cit.key) + ':' + esc(spl.id) + '" value="' + sg + '" /></div>';
          }
        }
        if (cit.mode === 'time' || (cit.timer && cit.timer.started)) {
          html += '<div class="field-row"><label>Minutes</label><input class="input" type="number" min="0" step="0.1" name="min:' + esc(cit.key) + '" value="' + Core.round2(cCh.ms / 60000) + '" /></div>';
          if (cCh.prepaidAmount === 0) {
            html += '<label class="toggle-row"><span>Bill exact minutes played</span><input type="checkbox" name="billmin:' + esc(cit.key) + '"' + (cit.billByMinute ? ' checked' : '') + ' /></label>';
          }
        }
        html += '<div class="field-row"><label>Extra birr</label><input class="input" type="number" min="0" step="0.01" name="extra:' + esc(cit.key) + '" value="' + cCh.extraAmount + '" /></div>';
        html += '</div>';
      }
      html += '<div class="field-row"><label>Deposit</label><input class="input" type="number" min="0" step="0.01" name="deposit" value="' + (s.deposit || 0) + '" /></div>';
      html += '<label class="toggle-row"><span>Paid</span><input type="checkbox" name="paid"' + (s.paid ? ' checked' : '') + ' /></label>';
      html += '<div class="field-row"><label>Customer name (required for receivable)</label><input class="input" type="text" maxlength="60" name="customerName" value="' + esc(s.customerName || '') + '" placeholder="Customer name for receivable" /></div>';
      html += '<div class="field-row"><label>Customer phone (optional)</label><input class="input" type="tel" maxlength="30" name="customerPhone" value="' + esc(s.customerPhone || '') + '" placeholder="Phone (optional)" /></div>';
      var corrWallets = Core.availableWallets(state.settings);
      if (corrWallets.length > 0) {
        var corrCurW = s.walletId || state.settings.erp.walletId || corrWallets[0].id;
        html += '<div class="field-row"><label>Wallet</label><select class="select" name="walletId">';
        for (var cwi = 0; cwi < corrWallets.length; cwi++) {
          var cw = corrWallets[cwi];
          html += '<option value="' + esc(cw.id) + '"' + (cw.id === corrCurW ? ' selected' : '') + '>' + esc(cw.name) + '</option>';
        }
        html += '</select></div>';
      }
      html += '<div class="field-row"><label>Reason (required)</label><input class="input" type="text" name="reason" placeholder="Why is this being corrected?" required /></div>';
      html += '<div class="chip-row"><button class="btn btn-primary" type="submit">Save correction</button><button class="btn" type="button" data-act="sheet-edit-cancel">Cancel</button></div>';
      html += '</form>';
    }

    // Audit trail (open by default)
    if (s.audit && s.audit.length > 0) {
      html += '<details open><summary style="font-weight:700;cursor:pointer;">Audit trail (' + s.audit.length + ')</summary>';
      for (var ai = 0; ai < s.audit.length; ai++) {
        var a = s.audit[ai];
        var chStr = (a.changes || []).map(function (c) { return c.field + ': ' + c.from + ' \u2192 ' + c.to; }).join(', ');
        html += '<div class="muted-note" style="padding:4px 0;">' + new Date(a.t).toLocaleString() + ' \u2014 <strong>' + esc(a.reason) + '</strong> (' + esc(chStr) + ')</div>';
      }
      html += '</details>';
    }

    // Every adjustment (collapsible)
    html += '<details><summary style="font-weight:700;cursor:pointer;">Every adjustment (' + (s.log || []).length + ')</summary>';
    for (var li = 0; li < (s.log || []).length; li++) {
      var l = s.log[li];
      html += '<div class="muted-note" style="padding:2px 0;">' + new Date(l.t).toLocaleTimeString() + ' \u00b7 ' + esc(Core.logText(l)) + '</div>';
    }
    html += '</details>';

    // ERP status
    if (state.settings.erp.enabled) {
      var sent = Core.erpSent(s);
      var delta = Core.erpDelta(s);
      var sRecSig = Core.erpReceivableSig(s);
      var sRecPending = !!(sRecSig && (!s.erp || s.erp.recSig !== sRecSig));
      html += '<div class="panel-box">';
      var erpLine = 'ERP status: Sent ' + Core.formatMoney(sent, cur);
      if (delta > 0) erpLine += ' \u00b7 Pending ' + Core.formatMoney(delta, cur);
      else if (delta < 0) erpLine += ' \u00b7 Over-sent by ' + Core.formatMoney(-delta, cur) + ' (fix in ERP)';
      if (sRecPending) erpLine += ' \u00b7 Receivable pending sync';
      else if (delta === 0) erpLine += ' \u00b7 Up to date';
      html += '<div style="font-size:13px;font-weight:700;">' + erpLine + '</div>';
      if (delta > 0 || sRecPending) {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="erp-send-one" data-sid="' + esc(s.id) + '">Send now</button>';
      }
      html += '</div>';
    }

    sheet.innerHTML = html;
  }

  function renderSettings() {
    var stg = state.settings;
    var erp = stg.erp;
    var plugins = getPlugins();
    var native = isNative() || !!plugins.Ringtone;
    var html = '';

    // 1. Business
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Business</h3>';
    html += '<div class="field-row"><label>Business name</label><input class="input" type="text" data-set="business" value="' + esc(stg.business) + '" /></div>';
    html += '<div class="field-row"><label>Currency</label><input class="input" type="text" data-set="currency" value="' + esc(stg.currency) + '" /></div>';
    html += '<label class="toggle-row"><span>Sound on</span><input type="checkbox" data-set="sound"' + (stg.sound ? ' checked' : '') + ' /></label>';
    html += '</section>';

    // 2. Billing
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Billing</h3>';
    html += '<label class="toggle-row"><span>Auto-start new sessions</span><input type="checkbox" data-set="autoStart"' + (stg.autoStart ? ' checked' : '') + ' /></label>';
    html += '<div class="field-row"><label>Time block interval (minutes)</label><input class="input" type="number" min="1" step="1" data-set="interval" value="' + stg.interval + '" /></div>';
    html += '<div class="field-row"><label>Default Car Simulator mode</label><select class="select" data-set="carMode"><option value="game"' + (stg.carMode === 'game' ? ' selected' : '') + '>Per game</option><option value="time"' + (stg.carMode === 'time' ? ' selected' : '') + '>Timed</option></select></div>';
    html += '<div class="field-row"><label>Add birr quick buttons (comma separated, max 8)</label><input class="input" type="text" data-set="extraAmounts" value="' + esc(stg.extraAmounts.join(', ')) + '" /></div>';
    html += '<div class="muted-note">New prices apply only to new lines, never to lines already started or completed sessions.</div>';
    html += '</section>';

    // 3. One section per station
    for (var i = 0; i < stg.stations.length; i++) {
      var st = stg.stations[i];
      var hasVersus = st.activities.some(function (a) { return !!a.versus; });
      html += '<section class="card plain settings-group"><h3 style="margin:0;">' + esc(st.name) + '</h3>';
      html += '<div class="field-row"><label>Station name</label><input class="input" type="text" data-st-set="name" data-sidx="' + i + '" value="' + esc(st.name) + '" /></div>';
      if (hasVersus) {
        html += '<label class="toggle-row"><span>Offer loser pays</span><input type="checkbox" data-st-set="loserPays" data-sidx="' + i + '"' + (st.loserPays ? ' checked' : '') + ' /></label>';
      }
      for (var j = 0; j < st.activities.length; j++) {
        var a = st.activities[j];
        html += '<div class="activity-edit-grid">';
        html += '<div class="field-row field-name"><label>Activity</label><input class="input" type="text" data-act-set="name" data-sidx="' + i + '" data-aidx="' + j + '" value="' + esc(a.name) + '" /></div>';
        if (a.billing !== 'time') {
          html += '<div class="field-row"><label>Per game</label><input class="input" type="number" min="0" step="0.01" data-act-set="price" data-sidx="' + i + '" data-aidx="' + j + '" value="' + a.price + '" /></div>';
        }
        if (a.billing !== 'game') {
          html += '<div class="field-row"><label>Per block</label><input class="input" type="number" min="0" step="0.01" data-act-set="timePrice" data-sidx="' + i + '" data-aidx="' + j + '" value="' + a.timePrice + '" /></div>';
        }
        html += '</div>';
      }
      html += '</section>';
    }

    // 4. Alerts
    html += '<section class="card plain settings-group">';
    if (native) {
      html += '<h3 style="margin:0;">Background alerts</h3>';
      html += '<div class="muted-note">Current alert sound: <strong>' + esc(stg.alertSound.title || 'Default') + '</strong></div>';
      html += '<div class="chip-row">';
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="allow-notif">Allow notifications &amp; exact alarms</button>';
      if (plugins.FloatingBubble && typeof plugins.FloatingBubble.requestBatteryExemption === 'function') {
        html += '<button class="btn btn-sm" type="button" data-act="battery-exemption">Allow unrestricted battery</button>';
      }
      html += '<button class="btn btn-sm" type="button" data-act="test-alert-10">Test alert (10 s)</button>';
      html += '<button class="btn btn-sm" type="button" data-act="pick-ringtone">Choose alert sound</button>';
      html += '<button class="btn btn-sm" type="button" data-act="default-ringtone">Use default</button>';
      html += '</div>';
      html += '<div class="muted-note">Set this app\'s battery usage to <strong>Unrestricted</strong> in Android Settings so alarms ring continuously when locked or in other apps.</div>';
    } else {
      var webPerm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
      var permLabel = webPerm === 'granted' ? 'Allowed' : (webPerm === 'denied' ? 'Blocked in browser settings' : (webPerm === 'default' ? 'Not enabled yet' : 'Not supported in this browser'));
      html += '<h3 style="margin:0;">Background alerts &amp; sound</h3>';
      html += '<div class="muted-note">Background notifications: <strong>' + esc(permLabel) + '</strong></div>';
      html += '<div class="muted-note">Current sound: <strong>' + esc(customSoundObj ? customSoundObj.name : 'Default alarm') + '</strong></div>';
      html += '<div class="chip-row">';
      if (webPerm === 'default') {
        html += '<button class="btn btn-sm btn-primary" type="button" data-act="allow-web-notif">Allow background notifications</button>';
      }
      html += '<button class="btn btn-sm' + (webPerm === 'granted' ? ' btn-primary' : '') + '" type="button" data-act="test-web-alert-5">Test alert (5 s)</button>';
      html += '<button class="btn btn-sm" type="button" data-act="test-web-sound">Test sound</button>';
      html += '<label class="btn btn-sm" style="cursor:pointer;">Choose a sound file<input type="file" accept="audio/*" class="hidden" data-act="web-sound-file" /></label>';
      if (customSoundObj) {
        html += '<button class="btn btn-sm" type="button" data-act="clear-web-sound">Use default</button>';
      }
      html += '</div>';
      if (webPerm === 'denied') {
        html += '<div class="muted-note">Notifications are blocked. Open your browser Site Settings for this app and set Notifications to Allow so alarms pop up while you are in another app.</div>';
      } else {
        html += '<div class="muted-note">Allow notifications and set Chrome / this app\'s Battery to <strong>Unrestricted</strong> in Android Settings so alarms still ring while switching to other apps.</div>';
      }
    }
    html += '</section>';

    // 5. Floating bubble
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Floating bubble</h3>';
    html += '<label class="toggle-row"><span>Show bubble when outside app</span><input type="checkbox" data-set="floatingBubble"' + (stg.floatingBubble ? ' checked' : '') + ' /></label>';
    if (plugins.FloatingBubble) {
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="bubble-perm">Allow "Display over other apps"</button>';
      html += '<div class="muted-note">Hidden while inside the app. Grant Display over other apps so the + button and active timer alarm appear automatically over TikTok and other apps.</div>';
    } else if (hasDocPipSupport()) {
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="bubble-popout">Float outside app</button>';
      html += '<div class="muted-note">Opens an always-on-top Quick Add window outside the app without showing any button over your home screen.</div>';
    } else if (supportsVideoPip()) {
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="bubble-popout">Float live timer over apps</button>';
      html += '<div class="muted-note">Opens a small floating countdown window over TikTok and other apps (without pausing their sound) so Chrome keeps the alarm active and rings right on time.</div>';
    } else {
      html += '<div class="muted-note">Website browsers and TWA wrapper APKs cannot draw over other apps. Build and install the native Capacitor APK (from <code>apk/</code> or GitHub Actions) to get <code>SYSTEM_ALERT_WINDOW</code> and the floating bubble over TikTok and other apps.</div>';
    }
    html += '</section>';

    // 6. Plus Game Zone ERP
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Plus Game Zone ERP</h3>';
    html += '<label class="toggle-row"><span>Enable ERP sync</span><input type="checkbox" data-erp-set="enabled"' + (erp.enabled ? ' checked' : '') + ' /></label>';
    html += '<label class="toggle-row"><span>Auto-send after finishing</span><input type="checkbox" data-erp-set="auto"' + (erp.auto ? ' checked' : '') + ' /></label>';
    html += '<div class="field-row"><label>Project ID</label><input class="input" type="text" data-erp-set="projectId" value="' + esc(erp.projectId) + '" /></div>';
    html += '<div class="field-row"><label>API Key</label><input class="input" type="text" data-erp-set="apiKey" value="' + esc(erp.apiKey) + '" /></div>';
    html += '<div class="field-row"><label>Database ID</label><input class="input" type="text" data-erp-set="databaseId" value="' + esc(erp.databaseId) + '" /></div>';
    html += '<div class="field-row"><label>Collection</label><input class="input" type="text" data-erp-set="collection" value="' + esc(erp.collection) + '" /></div>';
    html += '<div class="field-row"><label>Document ID (optional)</label><input class="input" type="text" data-erp-set="docId" value="' + esc(erp.docId) + '" /></div>';
    html += '<div class="field-row"><label>Default wallet</label><select class="select" data-erp-set="walletId">';
    if (!erp.wallets || erp.wallets.length === 0) {
      html += '<option value="">Test connection to load wallets</option>';
    } else {
      for (var w = 0; w < erp.wallets.length; w++) {
        var wl = erp.wallets[w];
        html += '<option value="' + esc(wl.id) + '"' + (wl.id === erp.walletId ? ' selected' : '') + '>' + esc(wl.name + (wl.type ? (' (' + wl.type + ')') : '')) + '</option>';
      }
    }
    html += '</select></div>';
    html += '<div class="field-row"><label>Category</label><input class="input" type="text" data-erp-set="category" value="' + esc(erp.category) + '" /></div>';
    html += '<div class="field-row"><label>Branch</label><input class="input" type="text" data-erp-set="branch" value="' + esc(erp.branch) + '" /></div>';
    html += '<div class="field-row"><label>Operator name</label><input class="input" type="text" data-erp-set="operator" value="' + esc(erp.operator) + '" /></div>';
    html += '<div class="chip-row">';
    html += '<button class="btn btn-sm btn-soft" type="button" data-act="erp-test">Test connection</button>';
    html += '<button class="btn btn-sm btn-primary" type="button" data-act="erp-send-all">Send now</button>';
    if (erp.enabled || erp.projectId || erp.apiKey || erp.databaseId) {
      html += '<button class="btn btn-sm" type="button" data-act="erp-disconnect">Disconnect Firebase</button>';
    }
    html += '</div>';
    if (erpStatus.msg) {
      html += '<div class="warn-box">' + esc(erpStatus.msg) + '</div>';
    }
    html += '</section>';

    // 7. Receivable customers directory
    var dirCustomers = Core.savedCustomers(stg, state.sessions, '').filter(function (c) { return c.saved; });
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Receivable customers (' + dirCustomers.length + ')</h3>';
    html += '<div class="muted-note">Saved customers appear as one-tap choices when registering a receivable.</div>';
    html += '<form class="chip-row" data-enter-act="save-customer">';
    html += '<input class="input" style="flex:1.4;min-width:130px;" type="text" maxlength="60" enterkeyhint="done" placeholder="Customer name" data-bind="new-cust-name" value="' + esc(newCustInputs.name) + '" />';
    html += '<input class="input" style="flex:1;min-width:110px;" type="tel" maxlength="30" enterkeyhint="done" placeholder="Phone (optional)" data-bind="new-cust-phone" value="' + esc(newCustInputs.phone) + '" />';
    html += '<button class="btn btn-sm btn-primary" type="button" data-act="save-customer">+ Save</button>';
    html += SR_SUBMIT + '</form>';
    if (dirCustomers.length === 0) {
      html += '<div class="muted-note">No saved receivable customers yet.</div>';
    } else {
      html += '<div class="customer-dir-list">';
      for (var dci = 0; dci < dirCustomers.length; dci++) {
        var dc = dirCustomers[dci];
        html += '<div class="customer-dir-row">';
        html += '<div style="min-width:0;"><strong>' + esc(dc.name) + '</strong>' + (dc.phone ? (' <span class="muted-note">\u00b7 ' + esc(dc.phone) + '</span>') : '') + (dc.openDue > 0 ? (' <span class="muted-note">\u00b7 due ' + Core.formatMoney(dc.openDue, stg.currency) + '</span>') : '') + '</div>';
        html += '<button class="btn btn-xs btn-ghost" type="button" data-act="forget-customer" data-key="' + esc(dc.name) + '" aria-label="Remove ' + esc(dc.name) + '">\u00d7</button>';
        html += '</div>';
      }
      html += '</div>';
    }
    html += '</section>';

    // 8. Backup
    html += '<section class="card plain settings-group"><h3 style="margin:0;">Backup</h3>';
    html += '<div class="chip-row">';
    html += '<button class="btn btn-sm btn-soft" type="button" data-act="export-backup">Export backup</button>';
    html += '<label class="btn btn-sm" style="cursor:pointer;">Import backup<input type="file" accept="application/json,.json" class="hidden" data-act="import-backup" /></label>';
    if (!isStandaloneApp() && deferredInstallPrompt) {
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="install-app">Install app</button>';
    } else if (!isStandaloneApp() && isIOSBrowser()) {
      html += '<button class="btn btn-sm btn-primary" type="button" data-act="ios-install-guide">Install on iPhone / iPad</button>';
    }
    html += '</div>';
    html += '<div class="muted-note">Storage: ' + (DB.usingIndexedDB() ? 'IndexedDB (persistent)' : 'localStorage fallback') + (isStandaloneApp() ? ' \u00b7 Running as installed app' : '') + '</div>';
    html += '</section>';

    return html;
  }

  // ---- Web Floating Bubble ----
  var bubbleDrag = null;

  function buildBubblePanelInnerHtml(snap, inPip) {
    var html = '<div class="bubble-panel-head"><span>Quick Add</span>';
    html += '<div style="display:flex;align-items:center;gap:6px;">';
    if (!inPip && hasDocPipSupport()) {
      html += '<button class="btn btn-xs btn-primary" type="button" data-bact="popout">Float outside app</button>';
    }
    html += '<button class="btn btn-xs btn-soft" style="border-radius:99px;font-size:18px;font-weight:700;" type="button" data-bact="close">\u00d7</button>';
    html += '</div></div>';
    html += '<div class="bubble-panel-body">';
    for (var i = 0; i < snap.length; i++) {
      var r = snap[i];
      html += '<div class="bubble-row' + (r.alarm ? ' alarm' : '') + '">';
      html += '<div class="bubble-row-top">';
      html += '<strong>' + esc(r.name) + '</strong>';
      html += '<button class="quick-cycle" type="button" data-bact="cycle" data-st="' + esc(r.id) + '">\u27f3 ' + esc(r.actName) + '</button>';
      html += '</div>';

      if (r.alarm) {
        html += '<div class="bubble-row-controls"><span style="color:var(--red);font-weight:800;font-size:12px;">TIME\'S UP</span><button class="btn btn-xs btn-danger" type="button" data-bact="stop" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '">Stop</button></div>';
      }

      if (r.blocked) {
        html += '<div class="muted-note">Tap the player in the app</div>';
      } else if (r.kind === 'game') {
        html += '<div class="bubble-row-controls">';
        html += '<button class="btn btn-xs" type="button" data-bact="dec" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '"' + (r.count <= 0 ? ' disabled' : '') + '>\u2212</button>';
        html += '<span class="tabular" style="min-width:28px;text-align:center;font-weight:800;">' + r.count + '</span>';
        html += '<button class="btn btn-xs btn-primary" type="button" data-bact="inc" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '">+</button>';
        html += '</div>';
      } else {
        // Timed line in bubble (clock between minus and plus + Start/Pause)
        var tLabel = r.timerStatus === 'idle' ? 'Start' : (r.timerStatus === 'running' ? 'Pause' : 'Resume');
        var bClockCls = r.alarm ? ' is-alarm' : (r.timerStatus === 'running' ? ' is-running' : (r.timerStatus === 'paused' ? ' is-paused' : ''));
        var bMinusDis = (r.timerStatus === 'idle' || r.elapsedMs < 60000);
        html += '<div class="bubble-row-controls">';
        html += '<button class="btn btn-xs" type="button" data-bact="adj" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '" data-min="-1"' + (bMinusDis ? ' disabled' : '') + ' aria-label="Subtract 1 minute">\u2212</button>';
        html += '<span class="bubble-clock tabular' + bClockCls + '">' + Core.formatClock(r.elapsedMs) + '</span>';
        html += '<button class="btn btn-xs btn-primary" type="button" data-bact="adj" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '" data-min="1" aria-label="Add 1 minute">+</button>';
        html += '<button class="btn btn-xs btn-primary" type="button" data-bact="timer" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '">' + tLabel + '</button>';
        if (r.timerStatus === 'running' || r.timerStatus === 'paused') {
          html += '<button class="btn btn-xs btn-stop-timer" type="button" data-bact="timer" data-val="finish" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '">Finish</button>';
        }
        if (r.paidLeftMs >= 0) {
          html += '<span class="muted-note tabular">left ' + Core.formatClock(r.paidLeftMs) + '</span>';
        }
        html += '</div>';
        if (r.timerStatus !== 'idle') {
          html += '<form class="bubble-row-controls" data-benter-act="adj-custom">';
          html += '<button class="btn btn-xs" type="button" data-bact="adj" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '" data-min="-1">\u22121</button>';
          html += '<button class="btn btn-xs" type="button" data-bact="adj" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '" data-min="1">+1</button>';
          html += '<button class="btn btn-xs" type="button" data-bact="adj" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '" data-min="5">+5</button>';
          html += '<input class="input input-sm" style="width:68px;" type="number" inputmode="numeric" enterkeyhint="done" placeholder="min" data-bbind="adj" data-st="' + esc(r.id) + '" value="' + esc(bubbleAdjustInputs[r.id] || '') + '" />';
          html += '<button class="btn btn-xs btn-soft" type="button" data-bact="adj-custom" data-st="' + esc(r.id) + '" data-aid="' + esc(r.actId) + '">Apply</button>';
          html += SR_SUBMIT + '</form>';
        }
      }
      html += '</div>';
    }
    html += '</div>';
    if (!inPip && !hasDocPipSupport()) {
      html += '<div class="muted-note" style="padding:4px 10px 6px;border-top:1px solid var(--ln);background:var(--card);">To keep this + button visible outside the browser, use the Android APK and allow "Display over other apps".</div>';
    }
    html += '<div class="bubble-panel-foot">';
    html += '<button class="btn btn-sm btn-primary" type="button" data-bact="open">Open counter</button>';
    html += '<button class="btn btn-sm" type="button" data-bact="close">Close</button>';
    html += '</div>';
    return html;
  }

  function renderWebBubble() {
    var wrap = document.getElementById('webBubbleWrap');
    if (!wrap) return;
    bubblePanelOpen = false;
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
  }

  // ---- Event Delegation ----
  function setupEvents() {
    // Bottom nav
    document.querySelector('.bottom-nav').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-nav]');
      if (!btn) return;
      tab = btn.getAttribute('data-nav');
      render();
    });

    document.getElementById('gearBtn').addEventListener('click', function () {
      tab = 'settings';
      render();
    });

    document.getElementById('erpPill').addEventListener('click', function () {
      tab = 'settings';
      render();
    });

    document.getElementById('reloadBtn').addEventListener('click', function () {
      window.location.reload();
    });

    function trySwitchActivity(stId, aid, now) {
      var stSw = Core.findStation(state.settings, stId);
      var sSw = Core.activeSessionFor(state, stId);
      if (!stSw) return true;
      var prevActSw = activeActFor(stSw, sSw);
      if (prevActSw && prevActSw.id !== aid && sSw && sSw.items) {
        var prevItSw = sSw.items[stId + ':' + prevActSw.id];
        var prevStatusSw = prevItSw ? Core.timerStatus(prevItSw) : 'idle';
        if (prevItSw && prevItSw.mode === 'time' && (prevStatusSw === 'running' || prevStatusSw === 'paused')) {
          var toActSw = Core.findActivity(stSw, aid);
          var toItSw = sSw.items[stId + ':' + aid];
          var defNextMode = (toActSw && (toActSw.billing === 'time' || toActSw.type === 'gta'))
            ? 'time'
            : (toItSw ? toItSw.mode : (toActSw ? Core.defaultModeFor(state.settings, toActSw) : 'game'));
          activeSheetSessionId = null;
          correctMode = false;
          activeStationSheet = {
            stId: stId,
            type: 'switch',
            aid: prevActSw.id,
            toAid: aid,
            nextMode: defNextMode,
            nextBillMin: !!(toItSw && toItSw.billByMinute),
            nextLimitMin: (toItSw && toItSw.limitMin > 0) ? toItSw.limitMin : 0,
            autoStart: prevStatusSw === 'running'
          };
          renderSheet();
          return false;
        }
      }
      switchStationActivity(stId, aid, now);
      return true;
    }

    function switchStationActivity(stId, aid, now) {
      var stSw = Core.findStation(state.settings, stId);
      var sSw = Core.activeSessionFor(state, stId);
      if (!stSw) return;
      selectedAct[stId] = aid;
      var nextActSw = Core.findActivity(stSw, aid);
      var nextItSw = sSw && sSw.items ? sSw.items[stId + ':' + aid] : null;
      if (nextActSw && (nextActSw.billing === 'time' || nextActSw.type === 'gta') && nextItSw) {
        nextItSw.billing = 'time';
        if (nextItSw.mode !== 'time') {
          Core.setMode(state, stId, aid, 'time', now);
        }
      }
    }

    function decrementStationGame(stId, aid, now) {
      var stDec = Core.findStation(state.settings, stId);
      var sDec = Core.activeSessionFor(state, stId);
      var curActObj = stDec ? Core.findActivity(stDec, aid) : null;
      if (sDec && sDec.split && sDec.split.on && stDec && stDec.loserPays && curActObj && curActObj.versus) {
        activeSheetSessionId = null;
        correctMode = false;
        activeStationSheet = { stId: stId, type: 'split', aid: aid };
        renderSheet();
        return false;
      }
      Core.adjustCount(state, stId, aid, -1, now);
      return true;
    }

    function handleActionClick(el) {
      var act = el.getAttribute('data-act');
      if (act === 'limit-input' || act === 'rep-date' || act === 'rep-from' || act === 'rep-to' || act === 'web-sound-file' || act === 'import-backup') {
        return;
      }
      var stId = el.getAttribute('data-st');
      var aid = el.getAttribute('data-aid');
      var key = el.getAttribute('data-key');

      if (act === 'toggle-quick') {
        quickOpen = !quickOpen;
        localStorage.setItem('pz-quick', quickOpen ? '1' : '0');
        render();
        return;
      }
      if (act === 'scroll-st') {
        var card = document.getElementById('card-' + stId);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (act === 'open-sheet') {
        activeSheetSessionId = null;
        correctMode = false;
        activeStationSheet = {
          stId: stId,
          type: el.getAttribute('data-panel'),
          aid: aid || null
        };
        renderSheet();
        return;
      }
      if (act === 'close-sheet') {
        activeSheetSessionId = null;
        activeStationSheet = null;
        correctMode = false;
        finishUnpaidOpen = {};
        customerErrors = {};
        sheetUnpaidMode = {};
        sheetCustomerErrors = {};
        payRecInputs = {};
        document.getElementById('sheetBackdrop').classList.add('hidden');
        return;
      }
      if (act === 'pick-extra-line') {
        if (activeStationSheet) {
          activeStationSheet.aid = aid;
          renderSheet();
        }
        return;
      }
      if (act === 'pick-wallet') {
        selectedWallet[stId] = el.getAttribute('data-wid');
        render();
        return;
      }
      if (act === 'pick-sheet-wallet') {
        var sidW = el.getAttribute('data-sid');
        if (sidW) sheetSelectedWallet[sidW] = el.getAttribute('data-wid');
        render();
        return;
      }
      if (act === 'start-unpaid-reg') {
        finishUnpaidOpen[stId] = true;
        delete customerErrors[stId];
        renderSheet();
        var custInpFocus = document.getElementById('finish-cust-' + stId);
        if (custInpFocus) custInpFocus.focus();
        return;
      }
      if (act === 'cancel-unpaid-reg') {
        delete finishUnpaidOpen[stId];
        delete customerErrors[stId];
        renderSheet();
        return;
      }
      if (act === 'pick-customer') {
        customerInputs[stId] = el.getAttribute('data-name') || '';
        phoneInputs[stId] = el.getAttribute('data-phone') || '';
        delete customerErrors[stId];
        renderSheet();
        return;
      }
      if (act === 'pick-sheet-customer') {
        var sidC = el.getAttribute('data-sid');
        if (sidC) {
          sheetCustomerInputs[sidC] = el.getAttribute('data-name') || '';
          sheetPhoneInputs[sidC] = el.getAttribute('data-phone') || '';
          delete sheetCustomerErrors[sidC];
          renderSheet();
        }
        return;
      }
      if (act === 'sheet-unpaid-cancel') {
        var sidUc = el.getAttribute('data-sid');
        if (sidUc) {
          delete sheetUnpaidMode[sidUc];
          delete sheetCustomerErrors[sidUc];
          renderSheet();
        }
        return;
      }
      if (act === 'prepay-cancel') {
        delete prepayDraft[key];
        delete prepayInputs[key];
        render();
        return;
      }
      if (act === 'prepay-preview') {
        var rawAmt = el.getAttribute('data-amt');
        prepayInputs[key] = String(rawAmt);
        var stP = Core.findStation(state.settings, stId);
        var actP = Core.findActivity(stP, aid);
        var sP = Core.activeSessionFor(state, stId);
        var itP = sP && sP.items ? sP.items[key] : null;
        var tp = itP ? itP.timePrice : actP.timePrice;
        var iv = itP ? itP.interval : state.settings.interval;
        prepayDraft[key] = { amount: Number(rawAmt), paidMin: (Number(rawAmt) / tp) * iv };
        render();
        return;
      }
      if (act === 'rep-kind') {
        reportKind = el.getAttribute('data-kind');
        render();
        return;
      }
      if (act === 'hist-filter') {
        historyFilter = el.getAttribute('data-val');
        if (historyFilter !== 'unpaid') historyCustomerFilter = '';
        historyLimit = 40;
        render();
        return;
      }
      if (act === 'hist-cust-filter') {
        historyCustomerFilter = el.getAttribute('data-cust') || '';
        historyLimit = 40;
        render();
        return;
      }
      if (act === 'hist-more') {
        historyLimit += 40;
        render();
        return;
      }
      if (act === 'open-session') {
        activeStationSheet = null;
        activeSheetSessionId = el.getAttribute('data-sid');
        correctMode = false;
        renderSheet();
        return;
      }
      if (act === 'sheet-edit-start') {
        correctMode = true;
        renderSheet();
        return;
      }
      if (act === 'sheet-edit-cancel') {
        correctMode = false;
        renderSheet();
        return;
      }
      if (act === 'fill-earlier') {
        earlierInputs[key] = String(el.getAttribute('data-min') || '');
        var seInp = document.getElementById('se-' + key);
        if (seInp) seInp.value = earlierInputs[key];
        var cardSeInp = document.getElementById('card-se-' + key);
        if (cardSeInp) cardSeInp.value = earlierInputs[key];
        return;
      }
      if (act === 'sw-next-mode') {
        if (activeStationSheet && activeStationSheet.type === 'switch') {
          var swM = el.getAttribute('data-mode');
          if (swM === 'game') {
            activeStationSheet.nextMode = 'game';
            activeStationSheet.nextBillMin = false;
          } else if (swM === 'exact') {
            activeStationSheet.nextMode = 'time';
            activeStationSheet.nextBillMin = true;
          } else {
            activeStationSheet.nextMode = 'time';
            activeStationSheet.nextBillMin = false;
          }
          renderSheet();
        }
        return;
      }
      if (act === 'sw-next-limit') {
        if (activeStationSheet && activeStationSheet.type === 'switch') {
          activeStationSheet.nextLimitMin = Math.max(0, Math.min(600, Number(el.getAttribute('data-val')) || 0));
          renderSheet();
        }
        return;
      }
      if (act === 'sw-toggle-autostart') {
        if (activeStationSheet && activeStationSheet.type === 'switch') {
          activeStationSheet.autoStart = !!el.checked;
        }
        return;
      }

      // State-changing actions via serialized queue
      enqueue(async function () {
        var now = Date.now();
        if (act === 'switch-act') {
          if (!trySwitchActivity(stId, aid, now)) return;
        } else if (act === 'quick-cycle') {
          var qStCyc = Core.findStation(state.settings, stId);
          var qSCyc = Core.activeSessionFor(state, stId);
          if (qStCyc) {
            var qActs = orderedActivities(qStCyc);
            var qCurAct = activeActFor(qStCyc, qSCyc);
            var qCurIdx = 0;
            for (var qi = 0; qi < qActs.length; qi++) {
              if (qActs[qi].id === qCurAct.id) { qCurIdx = qi; break; }
            }
            var qNextAct = qActs[(qCurIdx + 1) % qActs.length];
            if (!trySwitchActivity(stId, qNextAct.id, now)) return;
          }
        } else if (act === 'do-switch') {
          var panSw = activeStationSheet;
          if (!panSw || panSw.type !== 'switch' || panSw.stId !== stId) return;
          var stSwObj = Core.findStation(state.settings, stId);
          var sSwCur = Core.activeSessionFor(state, stId);
          var prevAidSw = panSw.aid;
          var toAidSw = panSw.toAid;
          var finModeSw = el.getAttribute('data-finish');
          var prevItAct = sSwCur && sSwCur.items ? sSwCur.items[stId + ':' + prevAidSw] : null;
          if (prevItAct) {
            var prevTSt = Core.timerStatus(prevItAct);
            if (finModeSw === 'pause') {
              if (prevTSt === 'running') Core.timerAction(state, stId, prevAidSw, 'pause', now);
              stopAlarmFor(sSwCur.id, prevItAct.key);
            } else {
              var useExactSw = (finModeSw === 'exact');
              if (prevTSt === 'running' || prevTSt === 'paused') {
                Core.timerAction(state, stId, prevAidSw, 'finish', now, { billByMinute: useExactSw });
              } else {
                Core.setBillByMinute(state, stId, prevAidSw, useExactSw, now);
              }
              stopAlarmFor(sSwCur.id, prevItAct.key);
            }
          }
          selectedAct[stId] = toAidSw;
          var toActObjSw = stSwObj ? Core.findActivity(stSwObj, toAidSw) : null;
          var targetModeSw = panSw.nextMode || (toActObjSw ? Core.defaultModeFor(state.settings, toActObjSw) : 'game');
          if (toActObjSw && (toActObjSw.billing === 'time' || toActObjSw.type === 'gta')) targetModeSw = 'time';
          if (toActObjSw && toActObjSw.billing === 'game') targetModeSw = 'game';
          var sSwNext = Core.activeSessionFor(state, stId);
          var toItNext = sSwNext && sSwNext.items ? sSwNext.items[stId + ':' + toAidSw] : null;
          var curToMode = toItNext ? toItNext.mode : (toActObjSw ? Core.defaultModeFor(state.settings, toActObjSw) : 'game');
          if (toActObjSw && targetModeSw !== curToMode) {
            Core.setMode(state, stId, toAidSw, targetModeSw, now);
          }
          if (targetModeSw === 'time') {
            Core.setBillByMinute(state, stId, toAidSw, !!panSw.nextBillMin, now);
            var wantLim = Number(panSw.nextLimitMin) || 0;
            if (wantLim > 0) {
              Core.setLimit(state, stId, toAidSw, wantLim, now);
            }
            if (panSw.autoStart) {
              var sAuto = Core.activeSessionFor(state, stId);
              var toItAuto = sAuto && sAuto.items ? sAuto.items[stId + ':' + toAidSw] : null;
              var autoSt = toItAuto ? Core.timerStatus(toItAuto) : 'idle';
              if (autoSt === 'idle') Core.timerAction(state, stId, toAidSw, 'start', now, 0);
              else if (autoSt === 'paused' || autoSt === 'done') Core.timerAction(state, stId, toAidSw, 'resume', now);
              if (wantLim > 0) maybeAutoRequestWebNotif();
            }
          }
          activeStationSheet = null;
          document.getElementById('sheetBackdrop').classList.add('hidden');
          toast('Switched to ' + (toActObjSw ? toActObjSw.name : 'next game'));
        } else if (act === 'quick-inc' || act === 'quick-dec') {
          var qS = Core.activeSessionFor(state, stId);
          var qStObj = Core.findStation(state.settings, stId);
          var qActObj = Core.findActivity(qStObj, aid);
          var qIt = qS && qS.items ? qS.items[stId + ':' + aid] : null;
          var qMode = qIt ? qIt.mode : Core.defaultModeFor(state.settings, qActObj);
          if (qMode === 'time') {
            var qStatus = qIt ? Core.timerStatus(qIt) : 'idle';
            if (act === 'quick-inc') {
              if (qStatus === 'idle') {
                Core.timerAction(state, stId, aid, 'start', now, 0);
                maybeAutoRequestWebNotif();
              } else {
                Core.adjustTime(state, stId, aid, 1, now);
              }
            } else {
              Core.adjustTime(state, stId, aid, -1, now);
            }
            var qAs = Core.activeSessionFor(state, stId);
            var qAit = qAs && qAs.items[stId + ':' + aid];
            if (qAs && qAit && !qAit.alerted) clearSilence(qAs.id, qAit.key);
          } else {
            var qSplitOn = !!(qS && qS.split && qS.split.on && qStObj && qStObj.loserPays && qActObj && qActObj.versus);
            if (qSplitOn) {
              activeSheetSessionId = null;
              correctMode = false;
              activeStationSheet = { stId: stId, type: 'split', aid: aid };
              renderSheet();
              return;
            }
            if (act === 'quick-inc') {
              Core.adjustCount(state, stId, aid, 1, now);
            } else {
              if (!decrementStationGame(stId, aid, now)) return;
            }
          }
        } else if (act === 'inc') {
          Core.adjustCount(state, stId, aid, 1, now);
        } else if (act === 'dec') {
          if (!decrementStationGame(stId, aid, now)) return;
        } else if (act === 'set-mode') {
          Core.setMode(state, stId, aid, el.getAttribute('data-mode'), now);
        } else if (act === 't-start') {
          Core.timerAction(state, stId, aid, 'start', now, 0);
          maybeAutoRequestWebNotif();
        } else if (act === 't-clock-inc') {
          var tciS = Core.activeSessionFor(state, stId);
          var tciIt = tciS && tciS.items ? tciS.items[stId + ':' + aid] : null;
          var tciStatus = tciIt ? Core.timerStatus(tciIt) : 'idle';
          if (tciStatus === 'idle') {
            Core.timerAction(state, stId, aid, 'start', now, 1);
            maybeAutoRequestWebNotif();
          } else {
            if (tciStatus === 'done') {
              Core.timerAction(state, stId, aid, 'resume', now);
            }
            Core.adjustTime(state, stId, aid, 1, now);
          }
          var tciAs = Core.activeSessionFor(state, stId);
          var tciAit = tciAs && tciAs.items[stId + ':' + aid];
          if (tciAs && tciAit && !tciAit.alerted) clearSilence(tciAs.id, tciAit.key);
        } else if (act === 't-start-preset') {
          var presetBack = Number(el.getAttribute('data-min')) || 0;
          Core.timerAction(state, stId, aid, 'start', now, presetBack);
          maybeAutoRequestWebNotif();
        } else if (act === 't-start-earlier') {
          var back = earlierInputs[key] || 0;
          Core.timerAction(state, stId, aid, 'start', now, back);
          delete earlierInputs[key];
          maybeAutoRequestWebNotif();
        } else if (act === 't-log-earlier') {
          var logMin = earlierInputs[key];
          Core.logTimeFinished(state, stId, aid, logMin, now, { billByMinute: true });
          delete earlierInputs[key];
          toast('Logged ' + Math.round(Number(logMin)) + ' min exact');
        } else if (act === 't-bill-min') {
          var bms = Core.activeSessionFor(state, stId);
          var bmit = bms && bms.items ? bms.items[stId + ':' + aid] : null;
          Core.setBillByMinute(state, stId, aid, !(bmit && bmit.billByMinute), now);
        } else if (act === 't-bill-min-set') {
          Core.setBillByMinute(state, stId, aid, el.getAttribute('data-val') === '1', now);
        } else if (act === 't-pause') {
          Core.timerAction(state, stId, aid, 'pause', now);
          var ps = Core.activeSessionFor(state, stId);
          if (ps) stopAlarmFor(ps.id, stId + ':' + aid);
        } else if (act === 't-resume') {
          Core.timerAction(state, stId, aid, 'resume', now);
          maybeAutoRequestWebNotif();
        } else if (act === 't-finish') {
          Core.timerAction(state, stId, aid, 'finish', now);
          var fs = Core.activeSessionFor(state, stId);
          if (fs) stopAlarmFor(fs.id, stId + ':' + aid);
        } else if (act === 't-adj' || act === 't-adj-custom') {
          var dm = act === 't-adj' ? el.getAttribute('data-min') : adjustInputs[key];
          Core.adjustTime(state, stId, aid, dm, now);
          if (act === 't-adj-custom') delete adjustInputs[key];
          var as = Core.activeSessionFor(state, stId);
          var ait = as && as.items[stId + ':' + aid];
          if (as && ait && !ait.alerted) clearSilence(as.id, ait.key);
        } else if (act === 'limit-set') {
          var presetLim = Math.max(0, Math.min(600, Number(el.getAttribute('data-val')) || 0));
          Core.setLimit(state, stId, aid, presetLim, now);
          var lsp = Core.activeSessionFor(state, stId);
          if (lsp) clearSilence(lsp.id, stId + ':' + aid);
          if (presetLim > 0) maybeAutoRequestWebNotif();
        } else if (act === 'limit-step') {
          var ls = Core.activeSessionFor(state, stId);
          var lit2 = ls && ls.items[stId + ':' + aid];
          var curLim = lit2 ? (lit2.limitMin || 0) : 0;
          var nextLim = Math.max(0, Math.min(600, curLim + Number(el.getAttribute('data-delta'))));
          Core.setLimit(state, stId, aid, nextLim, now);
          if (ls) clearSilence(ls.id, stId + ':' + aid);
          if (nextLim > 0) maybeAutoRequestWebNotif();
        } else if (act === 'prepay-confirm' || act === 'prepay-add-btn') {
          var pAmt = act === 'prepay-confirm' ? Number(el.getAttribute('data-amt')) : prepayInputs[key];
          var isPaidNow = act === 'prepay-confirm' ? (el.getAttribute('data-paid') === '1') : false;
          Core.addPrepay(state, stId, aid, pAmt, now, null, { paid: isPaidNow });
          delete prepayDraft[key];
          delete prepayInputs[key];
          var prs = Core.activeSessionFor(state, stId);
          if (prs) clearSilence(prs.id, stId + ':' + aid);
          maybeAutoRequestWebNotif();
        } else if (act === 'prepay-mark-paid') {
          Core.markPrepayPaid(state, stId, aid, Number(el.getAttribute('data-idx')), now);
        } else if (act === 'prepay-undo') {
          Core.removePrepay(state, stId, aid, Number(el.getAttribute('data-idx')), now);
        } else if (act === 'stop-alarm') {
          stopStationAlarms(stId);
        } else if (act === 'toggle-split') {
          Core.toggleSplit(state, stId, aid, el.getAttribute('data-on') === '1', now);
        } else if (act === 'add-player') {
          Core.addPlayer(state, stId, playerInputs[stId] || '', now);
          playerInputs[stId] = '';
        } else if (act === 'rename-player') {
          var pid = el.getAttribute('data-pid');
          var newName = window.prompt('Rename player (max 16 chars):');
          if (newName !== null) Core.renamePlayer(state, stId, pid, newName, now);
        } else if (act === 'rm-player') {
          Core.removePlayer(state, stId, el.getAttribute('data-pid'), now);
        } else if (act === 'p-inc' || act === 'p-dec') {
          Core.playerAdjust(state, stId, aid, el.getAttribute('data-pid'), act === 'p-inc' ? 1 : -1, now);
        } else if (act === 'earlier-dec') {
          Core.adjustCount(state, stId, null, -1, now, key);
        } else if (act === 'earlier-inc') {
          Core.adjustCount(state, stId, null, 1, now, key);
        } else if (act === 'earlier-t-adj') {
          var eAdjMin = Number(el.getAttribute('data-min'));
          Core.adjustTime(state, stId, null, eAdjMin, now, key);
          var es = Core.activeSessionFor(state, stId);
          var eit = es && es.items ? es.items[key] : null;
          if (es && eit && !eit.alerted) clearSilence(es.id, eit.key);
        } else if (act === 'earlier-bill-min') {
          var ebS = Core.activeSessionFor(state, stId);
          var ebIt = ebS && ebS.items ? ebS.items[key] : null;
          if (ebIt) Core.setBillByMinute(state, stId, null, !ebIt.billByMinute, now, key);
        } else if (act === 'earlier-open') {
          selectedAct[stId] = aid;
          activeStationSheet = null;
          document.getElementById('sheetBackdrop').classList.add('hidden');
        } else if (act === 'earlier-rm') {
          Core.removeItem(state, stId, key, now);
        } else if (act === 'do-extra' || act === 'do-extra-custom') {
          var eAmt = act === 'do-extra' ? el.getAttribute('data-amt') : extraInputs[stId];
          Core.addExtra(state, stId, aid, eAmt, now);
          if (act === 'do-extra-custom') extraInputs[stId] = '';
        } else if (act === 'undo-extra') {
          Core.removeExtra(state, stId, aid, Number(el.getAttribute('data-idx')), now);
        } else if (act === 'do-dep' || act === 'do-dep-custom') {
          var dAmt = act === 'do-dep' ? el.getAttribute('data-amt') : (depositInputs[stId] && depositInputs[stId].add);
          Core.addDeposit(state, stId, dAmt, now);
          if (depositInputs[stId]) depositInputs[stId].add = '';
        } else if (act === 'do-dep-set') {
          var sAmt = depositInputs[stId] && depositInputs[stId].set;
          Core.setDeposit(state, stId, sAmt, now);
          if (depositInputs[stId]) depositInputs[stId].set = '';
        } else if (act === 'rm-dep') {
          Core.removeDeposit(state, stId, Number(el.getAttribute('data-idx')), now);
        } else if (act === 'do-move') {
          var msess = Core.activeSessionFor(state, stId);
          if (msess) {
            Object.keys(msess.items || {}).forEach(function (k) { stopAlarmFor(msess.id, k); });
            var mres = Core.moveSession(state, msess.id, el.getAttribute('data-to'), now);
            activeStationSheet = null;
            delete selectedAct[stId];
            document.getElementById('sheetBackdrop').classList.add('hidden');
            toast(mres.joined ? 'Sessions joined' : 'Session moved');
          }
        } else if (act === 'do-finish') {
          var fsess = Core.activeSessionFor(state, stId);
          var paidFlag = el.getAttribute('data-paid') === '1';
          var custName = (customerInputs[stId] || '').trim();
          var custPhone = (phoneInputs[stId] || '').trim();
          var hasUsedItems = !!(fsess && Object.keys(fsess.items || {}).some(function (k) { return Core.isItemUsed(fsess.items[k]); }));
          var fBal = fsess ? Core.balance(fsess, now) : { total: 0, deposit: 0 };
          if (!paidFlag && hasUsedItems && fBal.deposit < fBal.total && !custName) {
            finishUnpaidOpen[stId] = true;
            customerErrors[stId] = 'Enter the customer\'s name to save receivable';
            renderSheet();
            var cInp = document.getElementById('finish-cust-' + stId);
            if (cInp) cInp.focus();
            return;
          }
          if (fsess) {
            Object.keys(fsess.items || {}).forEach(function (k) { stopAlarmFor(fsess.id, k); });
          }
          var availW = Core.availableWallets(state.settings);
          var wId = selectedWallet[stId] || state.settings.erp.walletId || (availW[0] ? availW[0].id : '');
          if (availW.length > 0 && !availW.some(function (wl) { return wl.id === wId; })) {
            wId = availW[0].id;
          }
          var pickedW = Core.resolveWallet(state.settings, wId);
          var fres = Core.finishSession(state, stId, paidFlag, now, wId, pickedW ? pickedW.name : '', custName, custPhone);
          if (fres && !fres.discarded && fres.session && fres.session.customerName) {
            await DB.putSettings(state.settings);
          }
          activeStationSheet = null;
          delete selectedAct[stId];
          delete selectedWallet[stId];
          delete customerInputs[stId];
          delete phoneInputs[stId];
          delete customerErrors[stId];
          delete finishUnpaidOpen[stId];
          document.getElementById('sheetBackdrop').classList.add('hidden');
          if (fres.discarded) {
            toast(fres.refund > 0 ? ('Discarded empty session \u00b7 Refund ' + Core.formatMoney(fres.refund, state.settings.currency)) : 'Empty session cleared');
          } else {
            var wLabel = (fres.session && fres.session.paid && fres.session.walletName)
              ? (' \u00b7 ' + fres.session.walletName)
              : ((fres.session && !fres.session.paid && fres.session.customerName) ? (' \u00b7 Receivable: ' + fres.session.customerName) : '');
            toast('Session saved' + wLabel + (fres.refund > 0 ? (' \u00b7 Give back ' + Core.formatMoney(fres.refund, state.settings.currency)) : ''));
            if (state.settings.erp.enabled && state.settings.erp.auto) {
              setTimeout(function () { syncErpSessions(fres.session.id); }, 400);
            }
          }
        } else if (act === 'rec-pay-amount' || act === 'rec-pay-full') {
          var sidRec = el.getAttribute('data-sid');
          var sRec = Core.findSession(state, sidRec);
          if (!sRec) return;
          var remRec = Core.receivableBalance(sRec);
          var amtRec = act === 'rec-pay-full' ? remRec : payRecInputs[sidRec];
          var recWallets = Core.availableWallets(state.settings);
          var recWid = sheetSelectedWallet[sidRec] || state.settings.erp.walletId || (recWallets[0] ? recWallets[0].id : '');
          var recRes = Core.payReceivable(state, sidRec, amtRec, now, recWid);
          delete payRecInputs[sidRec];
          if (recRes.settled) {
            delete sheetSelectedWallet[sidRec];
            toast('Receivable settled (' + Core.formatMoney(recRes.paidAmount, state.settings.currency) + ')');
          } else {
            toast('Collected ' + Core.formatMoney(recRes.paidAmount, state.settings.currency) + ' \u00b7 Remaining ' + Core.formatMoney(recRes.remaining, state.settings.currency));
          }
          if (state.settings.erp.enabled && state.settings.erp.auto) syncErpSessions(sidRec);
        } else if (act === 'sheet-paid' || act === 'sheet-unpaid-confirm') {
          var sidPaid = el.getAttribute('data-sid');
          var paidVal = act === 'sheet-unpaid-confirm' ? false : (el.getAttribute('data-paid') === '1');
          var sObjPaid = Core.findSession(state, sidPaid);
          var sheetCustName;
          var sheetCustPhone;
          if (!paidVal) {
            var typedCust = sheetCustomerInputs[sidPaid] !== undefined
              ? sheetCustomerInputs[sidPaid]
              : (sObjPaid && sObjPaid.customerName ? sObjPaid.customerName : '');
            var typedPhone = sheetPhoneInputs[sidPaid] !== undefined
              ? sheetPhoneInputs[sidPaid]
              : (sObjPaid && sObjPaid.customerPhone ? sObjPaid.customerPhone : '');
            sheetCustName = String(typedCust || '').trim();
            sheetCustPhone = String(typedPhone || '').trim();
            if (!sheetCustName) {
              sheetUnpaidMode[sidPaid] = true;
              if (act === 'sheet-unpaid-confirm') {
                sheetCustomerErrors[sidPaid] = 'Enter the customer\'s name to save receivable';
              } else {
                delete sheetCustomerErrors[sidPaid];
              }
              renderSheet();
              var scInp = document.getElementById('sheet-cust-' + sidPaid);
              if (scInp) scInp.focus();
              return;
            }
          }
          var sheetWallets = Core.availableWallets(state.settings);
          var sheetWid = paidVal ? (sheetSelectedWallet[sidPaid] || state.settings.erp.walletId || (sheetWallets[0] ? sheetWallets[0].id : '')) : '';
          Core.setPaid(state, sidPaid, paidVal, now, sheetWid, sheetCustName, sheetCustPhone);
          if (!paidVal && sheetCustName) {
            await DB.putSettings(state.settings);
          }
          delete sheetSelectedWallet[sidPaid];
          delete sheetUnpaidMode[sidPaid];
          delete sheetCustomerInputs[sidPaid];
          delete sheetPhoneInputs[sidPaid];
          delete sheetCustomerErrors[sidPaid];
          if (state.settings.erp.enabled && state.settings.erp.auto) syncErpSessions(sidPaid);
        } else if (act === 'erp-send-one') {
          await syncErpSessions(el.getAttribute('data-sid'));
        } else if (act === 'erp-test') {
          if (!state.settings.erp.enabled) throw new Error('Firebase ERP is disconnected. Turn on Enable ERP sync first.');
          toast('Testing ERP connection...');
          await refreshErpWallets(false);
        } else if (act === 'erp-send-all') {
          if (!state.settings.erp.enabled) throw new Error('Firebase ERP is disconnected. Turn on Enable ERP sync first.');
          await syncErpSessions(null);
        } else if (act === 'erp-disconnect') {
          state.settings.erp.enabled = false;
          state.settings.erp.projectId = '';
          state.settings.erp.apiKey = '';
          state.settings.erp.databaseId = '';
          state.settings.erp.appId = '';
          state.settings.erp.authDomain = '';
          state.settings.erp.storageBucket = '';
          state.settings.erp.messagingSenderId = '';
          state.settings.erp.configUrl = '';
          state.settings.erp.walletId = '';
          state.settings.erp.wallets = [];
          erpStatus = { state: 'idle', msg: '' };
          await DB.putSettings(state.settings);
          updateHeaderPills();
          toast('Firebase ERP disconnected');
        } else if (act === 'export-backup') {
          var bk = Core.exportBackup(state, now);
          var blob = new Blob([JSON.stringify(bk, null, 2)], { type: 'application/json' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'pluszone-backup-' + Core.formatDateInput(now) + '.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          toast('Backup exported');
        } else if (act === 'install-app') {
          if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            var choice = await deferredInstallPrompt.userChoice;
            if (choice && choice.outcome === 'accepted') {
              toast('App installed');
            }
            deferredInstallPrompt = null;
          }
        } else if (act === 'ios-install-guide') {
          activeSheetSessionId = null;
          correctMode = false;
          activeStationSheet = { stId: null, type: 'ios-install' };
          renderSheet();
          return;
        } else if (act === 'dismiss-install') {
          installBannerDismissed = true;
          localStorage.setItem('pz-install-dismissed', '1');
          render();
          return;
        } else if (act === 'test-web-sound') {
          unlockAudio();
          playAlertSound();
          toast('Playing alert sound');
        } else if (act === 'allow-web-notif') {
          unlockAudio();
          var wpRes = await ensureWebNotifPermission(true);
          if (wpRes === 'granted') {
            toast('Background notifications enabled');
          } else if (wpRes === 'denied') {
            toast('Notifications blocked in browser settings', true);
          } else {
            toast('Notification permission dismissed');
          }
        } else if (act === 'stop-all-alarms') {
          stopAllAlarms();
        } else if (act === 'test-web-alert-5') {
          unlockAudio();
          await ensureWebNotifPermission(true);
          if (testWebTimer) {
            clearTimeout(testWebTimer);
            testWebTimer = null;
          }
          var testAt = Date.now() + 5000;
          pendingTestAlert = {
            key: 'test-5s',
            title: 'PlusZone Test Alert',
            body: 'Background alarm check (5 s)',
            fireAt: testAt
          };
          testWebTimer = setTimeout(function () {
            testWebTimer = null;
            pendingTestAlert = null;
            alarmLoopTestUntil = Date.now() + 18000;
            playAlertSound();
            if (navigator.vibrate) {
              try { navigator.vibrate([350, 150, 350, 150, 350]); } catch (e) {}
            }
            toast('Test alarm ringing — tap Stop alarm to silence');
            showWebAlarmNotification('PlusZone Test Alert', 'Background alarm check (5 s)', 'test-5s', '', '');
            ensureAlarmAudioLoop();
            updateAlarmBanner(Date.now());
            ensureBgAlertRunner();
          }, 5000);
          toast('Test alert scheduled in 5 seconds — you can switch apps now');
        } else if (act === 'clear-web-sound') {
          customSoundObj = null;
          await DB.putMeta('alertSoundFile', null);
          toast('Using default alarm sound');
        } else if (act === 'allow-notif') {
          var plg = getPlugins();
          if (plg.LocalNotifications) {
            var npRes = await plg.LocalNotifications.requestPermissions();
            lastNativeNotifGranted = !!(npRes && npRes.display === 'granted');
            if (plg.LocalNotifications.checkExactNotificationSetting) {
              var ex = await plg.LocalNotifications.checkExactNotificationSetting();
              if (ex && ex.exact_alarm !== 'granted' && plg.LocalNotifications.changeExactNotificationSetting) {
                await plg.LocalNotifications.changeExactNotificationSetting();
              }
            }
          }
        } else if (act === 'battery-exemption') {
          var plgBat = getPlugins();
          if (plgBat.FloatingBubble && typeof plgBat.FloatingBubble.requestBatteryExemption === 'function') {
            await plgBat.FloatingBubble.requestBatteryExemption();
          }
        } else if (act === 'test-alert-10') {
          var plg2 = getPlugins();
          if (plg2.LocalNotifications) {
            var perm2 = await plg2.LocalNotifications.checkPermissions();
            if (!perm2 || perm2.display !== 'granted') {
              perm2 = await plg2.LocalNotifications.requestPermissions();
            }
            lastNativeNotifGranted = !!(perm2 && perm2.display === 'granted');
            var chId = 'alarm-default';
            if (plg2.Ringtone) {
              var cr = await plg2.Ringtone.ensureChannel({ uri: state.settings.alertSound.uri || '' });
              if (cr && cr.channelId) chId = cr.channelId;
            }
            try {
              await plg2.LocalNotifications.schedule({
                notifications: [{
                  id: 999999,
                  title: 'PlusZone Test Alert',
                  body: 'Alert sound check',
                  channelId: chId,
                  schedule: { at: new Date(Date.now() + 10000), allowWhileIdle: true }
                }]
              });
            } catch (e) {
              await plg2.LocalNotifications.schedule({
                notifications: [{
                  id: 999999,
                  title: 'PlusZone Test Alert',
                  body: 'Alert sound check',
                  channelId: chId,
                  schedule: { at: new Date(Date.now() + 10000) }
                }]
              });
            }
            toast('Test alert scheduled in 10 seconds');
          }
        } else if (act === 'pick-ringtone') {
          var plg3 = getPlugins();
          if (plg3.Ringtone) {
            var rres = await plg3.Ringtone.pick({ currentUri: state.settings.alertSound.uri || '' });
            if (rres && !rres.cancelled) {
              state.settings.alertSound = { uri: rres.uri || '', title: rres.title || 'Selected ringtone' };
              await DB.putSettings(state.settings);
              toast('Alert sound updated');
            }
          }
        } else if (act === 'default-ringtone') {
          state.settings.alertSound = { uri: '', title: '' };
          await DB.putSettings(state.settings);
          toast('Alert sound reset to default');
        } else if (act === 'bubble-perm') {
          var plg4 = getPlugins();
          if (plg4.FloatingBubble) {
            await plg4.FloatingBubble.requestPermission();
            await syncBubble();
          }
        } else if (act === 'bubble-popout') {
          if (hasDocPipSupport()) {
            await openBubblePip();
          } else if (supportsVideoPip()) {
            await openVideoPip();
          }
        } else if (act === 'save-customer') {
          var cleanNewCust = String(newCustInputs.name || '').trim();
          if (!cleanNewCust) throw new Error('Enter customer name');
          Core.rememberCustomer(state.settings, cleanNewCust, newCustInputs.phone || '', now);
          newCustInputs = { name: '', phone: '' };
          await DB.putSettings(state.settings);
          toast('Customer saved');
        } else if (act === 'forget-customer') {
          var fKey = el.getAttribute('data-key') || '';
          if (Core.forgetCustomer(state.settings, fKey)) {
            await DB.putSettings(state.settings);
            toast('Customer removed');
          }
        }

        await flushDirty();
        await syncAllAlerts();
        render();
      });
    }

    function handleBoundInput(el) {
      var bind = el.getAttribute('data-bind');
      var stId = el.getAttribute('data-st');
      var key = el.getAttribute('data-key');

      if (bind === 'earlier-input') earlierInputs[key] = el.value;
      else if (bind === 'adj-input') adjustInputs[key] = el.value;
      else if (bind === 'prepay-input') {
        prepayInputs[key] = el.value;
        var stIn = el.getAttribute('data-st');
        var aidIn = el.getAttribute('data-aid');
        var stObjIn = Core.findStation(state.settings, stIn);
        var actObjIn = Core.findActivity(stObjIn, aidIn);
        var sIn = Core.activeSessionFor(state, stIn);
        var itIn = sIn && sIn.items ? sIn.items[key] : null;
        var tpIn = itIn ? itIn.timePrice : (actObjIn ? actObjIn.timePrice : 0);
        var ivIn = itIn ? itIn.interval : state.settings.interval;
        var liveWrap = document.querySelector('[data-prepay-live="' + key + '"]');
        if (liveWrap && stObjIn && actObjIn) {
          liveWrap.innerHTML = buildPrepayPreviewHtml(stIn, aidIn, key, stObjIn.name, actObjIn.name, tpIn, ivIn, state.settings.currency, el.value);
        }
      }
      else if (bind === 'extra-input') extraInputs[stId] = el.value;
      else if (bind === 'player-input') playerInputs[stId] = el.value;
      else if (bind === 'customer-input') {
        customerInputs[stId] = el.value;
        delete customerErrors[stId];
        var errBox = el.closest('.unpaid-reg-box');
        if (errBox) {
          errBox.classList.remove('is-error');
          var errMsg = errBox.querySelector('.field-error');
          if (errMsg) errMsg.remove();
        }
        var fListWrap = document.querySelector('[data-cust-list="finish-' + stId + '"]');
        if (fListWrap) {
          fListWrap.innerHTML = renderCustomerPickChips(el.value, 'finish', stId, state.settings.currency, el.value);
        }
      } else if (bind === 'phone-input') {
        phoneInputs[stId] = el.value;
      } else if (bind === 'sheet-customer-input') {
        var sidCust = el.getAttribute('data-sid');
        if (sidCust) {
          sheetCustomerInputs[sidCust] = el.value;
          delete sheetCustomerErrors[sidCust];
          var sErrBox = el.closest('.unpaid-reg-box');
          if (sErrBox) {
            sErrBox.classList.remove('is-error');
            var sErrMsg = sErrBox.querySelector('.field-error');
            if (sErrMsg) sErrMsg.remove();
          }
          var sListWrap = document.querySelector('[data-cust-list="sheet-' + sidCust + '"]');
          if (sListWrap) {
            sListWrap.innerHTML = renderCustomerPickChips(el.value, 'sheet', sidCust, state.settings.currency, el.value);
          }
        }
      } else if (bind === 'sheet-phone-input') {
        var sidPh = el.getAttribute('data-sid');
        if (sidPh) sheetPhoneInputs[sidPh] = el.value;
      } else if (bind === 'new-cust-name') {
        newCustInputs.name = el.value;
      } else if (bind === 'new-cust-phone') {
        newCustInputs.phone = el.value;
      } else if (bind === 'rec-pay-input') {
        var sidRp = el.getAttribute('data-sid');
        if (sidRp) payRecInputs[sidRp] = el.value;
      }
      else if (bind === 'dep-add') {
        if (!depositInputs[stId]) depositInputs[stId] = {};
        depositInputs[stId].add = el.value;
      } else if (bind === 'dep-set') {
        if (!depositInputs[stId]) depositInputs[stId] = {};
        depositInputs[stId].set = el.value;
      }
    }

    function handleLimitChange(el) {
      var stId = el.getAttribute('data-st');
      var aid = el.getAttribute('data-aid');
      if (Number(el.value) > 0) maybeAutoRequestWebNotif();
      enqueue(async function () {
        Core.setLimit(state, stId, aid, el.value, Date.now());
        var ls = Core.activeSessionFor(state, stId);
        if (ls) clearSilence(ls.id, stId + ':' + aid);
        await flushDirty();
        await syncAllAlerts();
        render();
      });
    }

    function saveSettingsField(el) {
      var setKey = el.getAttribute('data-set');
      var erpKey = el.getAttribute('data-erp-set');
      var stSetKey = el.getAttribute('data-st-set');
      var actSetKey = el.getAttribute('data-act-set');
      if (!setKey && !erpKey && !stSetKey && !actSetKey) return false;

      enqueue(async function () {
        if (setKey) {
          if (setKey === 'sound' || setKey === 'autoStart' || setKey === 'floatingBubble') {
            state.settings[setKey] = !!el.checked;
            if (setKey === 'floatingBubble' && el.checked) {
              var plg = getPlugins();
              if (plg.FloatingBubble) {
                var p = await plg.FloatingBubble.hasPermission();
                if (!p || !p.granted) await plg.FloatingBubble.requestPermission();
              }
            }
          } else if (setKey === 'interval') {
            var iv = Math.round(Number(el.value));
            if (!Number.isFinite(iv) || iv < 1) throw new RangeError('Interval must be at least 1 minute');
            state.settings.interval = iv;
          } else if (setKey === 'extraAmounts') {
            var arr = el.value.split(',').map(function (x) { return Core.round2(Number(x.trim())); }).filter(function (n) { return Number.isFinite(n) && n > 0; }).slice(0, 8);
            if (arr.length === 0) throw new RangeError('Enter at least one positive number');
            state.settings.extraAmounts = arr;
          } else {
            var v = el.value.trim();
            if (!v) throw new Error('Value cannot be empty');
            state.settings[setKey] = v;
          }
        } else if (erpKey) {
          if (erpKey === 'enabled' || erpKey === 'auto') {
            state.settings.erp[erpKey] = !!el.checked;
            if (erpKey === 'enabled' && !el.checked) {
              erpStatus = { state: 'idle', msg: '' };
            }
          } else {
            state.settings.erp[erpKey] = el.value.trim();
          }
        } else if (stSetKey) {
          var sidx = Number(el.getAttribute('data-sidx'));
          var st = state.settings.stations[sidx];
          if (stSetKey === 'loserPays') st.loserPays = !!el.checked;
          else if (stSetKey === 'name') st.name = el.value.trim() || st.id;
        } else if (actSetKey) {
          var sidx2 = Number(el.getAttribute('data-sidx'));
          var aidx2 = Number(el.getAttribute('data-aidx'));
          var aObj = state.settings.stations[sidx2].activities[aidx2];
          if (actSetKey === 'name') aObj.name = el.value.trim() || aObj.id;
          else {
            var pv = Core.round2(Number(el.value));
            if (!Number.isFinite(pv) || pv < 0) throw new RangeError('Price must be 0 or more');
            aObj[actSetKey] = pv;
          }
        }

        state.settings = Core.mergeSettings(state.settings);
        await DB.putSettings(state.settings);
        updateHeaderPills();
        if (setKey === 'floatingBubble') await syncBubble();
        if (setKey === 'extraAmounts' || erpKey === 'enabled') render();
        toast('Settings saved');
      });
      return true;
    }

    function syncFormBoundInputs(form) {
      if (!form) return;
      var bound = form.querySelectorAll('[data-bind]');
      for (var i = 0; i < bound.length; i++) {
        handleBoundInput(bound[i]);
      }
    }

    function triggerEnterForm(form) {
      if (!form || !form.getAttribute) return false;
      var actName = form.getAttribute('data-enter-act');
      if (!actName) return false;
      syncFormBoundInputs(form);
      if (actName === 'limit-input') {
        var limInp = form.querySelector('[data-act="limit-input"]');
        if (limInp) {
          limInp.setAttribute('data-enter-saved', limInp.value);
          handleLimitChange(limInp);
          limInp.blur();
          return true;
        }
        return false;
      }
      var btn = form.querySelector('[data-act="' + actName + '"]');
      if (btn && !btn.disabled) {
        handleActionClick(btn);
        return true;
      }
      return false;
    }

    function handleEnterInTarget(target, e) {
      if (!target) return false;
      if (target.closest && target.closest('button, a, summary')) return false;

      var correctForm = target.closest ? target.closest('#correctForm') : null;
      if (correctForm) {
        e.preventDefault();
        if (typeof correctForm.requestSubmit === 'function') correctForm.requestSubmit();
        else correctForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        return true;
      }

      var enterForm = target.closest ? target.closest('form[data-enter-act]') : null;
      if (enterForm) {
        e.preventDefault();
        triggerEnterForm(enterForm);
        return true;
      }

      var actAttr = target.getAttribute ? target.getAttribute('data-act') : '';
      if (actAttr === 'rep-date') { e.preventDefault(); reportDate = target.value; render(); return true; }
      if (actAttr === 'rep-from') { e.preventDefault(); reportFrom = target.value; render(); return true; }
      if (actAttr === 'rep-to') { e.preventDefault(); reportTo = target.value; render(); return true; }
      if (actAttr === 'limit-input') {
        e.preventDefault();
        target.setAttribute('data-enter-saved', target.value);
        handleLimitChange(target);
        target.blur();
        return true;
      }

      if (target.getAttribute && (target.hasAttribute('data-set') || target.hasAttribute('data-erp-set') || target.hasAttribute('data-st-set') || target.hasAttribute('data-act-set'))) {
        e.preventDefault();
        target.setAttribute('data-enter-saved', target.value);
        saveSettingsField(target);
        target.blur();
        return true;
      }

      return false;
    }

    function findSheetPrimaryEnterButton(sheetEl) {
      if (!sheetEl || !activeStationSheet) return null;
      var t = activeStationSheet.type;
      if (t === 'finish') {
        if (finishUnpaidOpen[activeStationSheet.stId]) {
          return sheetEl.querySelector('[data-act="do-finish"][data-paid="0"]');
        }
        return sheetEl.querySelector('[data-act="do-finish"][data-paid="1"]');
      }
      if (t === 'switch') {
        return sheetEl.querySelector('.btn-primary[data-act="do-switch"]');
      }
      if (t === 'timed') {
        return sheetEl.querySelector('[data-act="t-start"], [data-act="t-pause"], [data-act="t-resume"]');
      }
      if (t === 'ios-install') {
        return sheetEl.querySelector('[data-act="close-sheet"]');
      }
      return null;
    }

    // Main view clicks
    document.getElementById('view').addEventListener('click', function (e) {
      var el = e.target.closest('[data-act]');
      if (!el) return;
      handleActionClick(el);
    });

    // Inputs & settings live updates
    document.getElementById('view').addEventListener('input', function (e) {
      handleBoundInput(e.target);
    });

    document.getElementById('view').addEventListener('keydown', function (e) {
      if (!isEnterKey(e)) return;
      if (handleEnterInTarget(e.target, e)) {
        e.stopPropagation();
      }
    });

    document.getElementById('view').addEventListener('submit', function (e) {
      var form = e.target;
      if (!form || !form.getAttribute || !form.hasAttribute('data-enter-act')) return;
      e.preventDefault();
      e.stopPropagation();
      triggerEnterForm(form);
    });

    document.getElementById('view').addEventListener('change', function (e) {
      var el = e.target;
      var act = el.getAttribute('data-act');

      if (act === 'rep-date') { reportDate = el.value; render(); return; }
      if (act === 'rep-from') { reportFrom = el.value; render(); return; }
      if (act === 'rep-to') { reportTo = el.value; render(); return; }

      if (act === 'limit-input') {
        var savedLim = el.getAttribute('data-enter-saved');
        if (savedLim !== null && savedLim === el.value) {
          el.removeAttribute('data-enter-saved');
          return;
        }
        el.removeAttribute('data-enter-saved');
        handleLimitChange(el);
        return;
      }

      if (act === 'web-sound-file' && el.files && el.files[0]) {
        var file = el.files[0];
        var reader = new FileReader();
        reader.onload = function () {
          enqueue(async function () {
            customSoundObj = { name: file.name, dataUrl: reader.result };
            await DB.putMeta('alertSoundFile', customSoundObj);
            toast('Sound file saved');
            render();
          });
        };
        reader.readAsDataURL(file);
        return;
      }

      if (act === 'import-backup' && el.files && el.files[0]) {
        var bFile = el.files[0];
        var bReader = new FileReader();
        bReader.onload = function () {
          enqueue(async function () {
            var parsed = JSON.parse(bReader.result);
            var validated = Core.validateBackup(parsed);
            if (!window.confirm('Import backup? This replaces all current sessions and settings.')) return;
            await DB.replaceAll(validated);
            state = Core.createState(validated.settings, validated.sessions);
            Core.ensureActiveSessions(state, Date.now());
            if (Core.syncSavedCustomers(state.settings, state.sessions)) {
              await DB.putSettings(state.settings);
            }
            await flushDirty();
            toast('Backup imported');
            render();
          });
        };
        bReader.readAsText(bFile);
        return;
      }

      var savedSet = el.getAttribute('data-enter-saved');
      if (savedSet !== null && savedSet === el.value) {
        el.removeAttribute('data-enter-saved');
        return;
      }
      el.removeAttribute('data-enter-saved');
      saveSettingsField(el);
    });

    // Sheet events
    document.getElementById('sheetBackdrop').addEventListener('click', function (e) {
      if (e.target.id === 'sheetBackdrop') {
        activeSheetSessionId = null;
        activeStationSheet = null;
        correctMode = false;
        finishUnpaidOpen = {};
        customerErrors = {};
        sheetUnpaidMode = {};
        sheetCustomerErrors = {};
        payRecInputs = {};
        document.getElementById('sheetBackdrop').classList.add('hidden');
        return;
      }
      var el = e.target.closest('[data-act]');
      if (!el) return;
      handleActionClick(el);
    });

    document.getElementById('sheetBackdrop').addEventListener('input', function (e) {
      handleBoundInput(e.target);
    });

    document.getElementById('sheetBackdrop').addEventListener('keydown', function (e) {
      if (!isEnterKey(e)) return;
      if (handleEnterInTarget(e.target, e)) {
        e.stopPropagation();
      }
    });

    document.getElementById('sheetBackdrop').addEventListener('change', function (e) {
      var el = e.target;
      if (el.getAttribute('data-act') === 'limit-input') {
        var savedLim = el.getAttribute('data-enter-saved');
        if (savedLim !== null && savedLim === el.value) {
          el.removeAttribute('data-enter-saved');
          return;
        }
        el.removeAttribute('data-enter-saved');
        handleLimitChange(el);
      }
    });

    document.getElementById('sheetBackdrop').addEventListener('submit', function (e) {
      if (e.target && e.target.getAttribute && e.target.hasAttribute('data-enter-act')) {
        e.preventDefault();
        e.stopPropagation();
        triggerEnterForm(e.target);
        return;
      }
      if (e.target.id !== 'correctForm') return;
      e.preventDefault();
      var form = e.target;
      var fd = new FormData(form);
      var reason = fd.get('reason');
      var changes = { items: {}, deposit: Number(fd.get('deposit')), paid: fd.get('paid') === 'on' };
      var formCust = fd.get('customerName');
      if (formCust !== null) changes.customerName = String(formCust);
      var formPhone = fd.get('customerPhone');
      if (formPhone !== null) changes.customerPhone = String(formPhone);
      var formWalletId = fd.get('walletId');
      if (formWalletId) changes.walletId = String(formWalletId);

      fd.forEach(function (val, k) {
        if (k.indexOf('count:') === 0) {
          var ik = k.slice(6);
          if (!changes.items[ik]) changes.items[ik] = {};
          changes.items[ik].count = Number(val);
        } else if (k.indexOf('min:') === 0) {
          var ik2 = k.slice(4);
          if (!changes.items[ik2]) changes.items[ik2] = {};
          changes.items[ik2].minutes = Number(val);
        } else if (k.indexOf('extra:') === 0) {
          var ik3 = k.slice(6);
          if (!changes.items[ik3]) changes.items[ik3] = {};
          changes.items[ik3].extra = Number(val);
        } else if (k.indexOf('player:') === 0) {
          var rest = k.slice(7);
          var sep = rest.lastIndexOf(':');
          var ik4 = rest.slice(0, sep);
          var pid = rest.slice(sep + 1);
          if (!changes.items[ik4]) changes.items[ik4] = {};
          if (!changes.items[ik4].byPlayer) changes.items[ik4].byPlayer = {};
          changes.items[ik4].byPlayer[pid] = Number(val);
        }
      });
      var bmBoxes = form.querySelectorAll('input[name^="billmin:"]');
      for (var bmi = 0; bmi < bmBoxes.length; bmi++) {
        var bmKey = bmBoxes[bmi].name.slice(8);
        if (!changes.items[bmKey]) changes.items[bmKey] = {};
        changes.items[bmKey].billByMinute = !!bmBoxes[bmi].checked;
      }

      var sid = activeSheetSessionId;
      enqueue(async function () {
        Core.correctSession(state, sid, changes, reason, Date.now());
        if (changes.customerName && changes.customerName.trim()) {
          await DB.putSettings(state.settings);
        }
        await flushDirty();
        correctMode = false;
        render();
        toast('Session corrected');
        if (state.settings.erp.enabled && state.settings.erp.auto) syncErpSessions(sid);
      });
    });

    // Web Floating Bubble drag & panel events
    var bWrap = document.getElementById('webBubbleWrap');
    bWrap.addEventListener('pointerdown', function (e) {
      if (!e.target.closest('#webBubbleFab')) return;
      var pos = state.settings.bubblePos || { x: 0, y: 200 };
      bubbleDrag = {
        startX: e.clientX,
        startY: e.clientY,
        origX: parseFloat(bWrap.style.left) || pos.x,
        origY: parseFloat(bWrap.style.top) || pos.y,
        moved: false
      };
      e.target.setPointerCapture(e.pointerId);
    });
    bWrap.addEventListener('pointermove', function (e) {
      if (!bubbleDrag) return;
      var dx = e.clientX - bubbleDrag.startX;
      var dy = e.clientY - bubbleDrag.startY;
      if (Math.hypot(dx, dy) > 9) bubbleDrag.moved = true;
      var maxX = Math.max(8, window.innerWidth - 68);
      var maxY = Math.max(56, window.innerHeight - 130);
      var nx = Math.max(8, Math.min(maxX, bubbleDrag.origX + dx));
      var ny = Math.max(56, Math.min(maxY, bubbleDrag.origY + dy));
      bWrap.style.left = nx + 'px';
      bWrap.style.top = ny + 'px';
    });
    bWrap.addEventListener('pointerup', function () {
      if (!bubbleDrag) return;
      var moved = bubbleDrag.moved;
      var nx = Math.round(parseFloat(bWrap.style.left) || 0);
      var ny = Math.round(parseFloat(bWrap.style.top) || 200);
      bubbleDrag = null;
      if (!moved) {
        bubblePanelOpen = !bubblePanelOpen;
        syncBubble();
      } else {
        state.settings.bubblePos = { x: nx, y: ny };
        enqueue(async function () { await DB.putSettings(state.settings); });
      }
    });
    bWrap.addEventListener('input', function (e) {
      var el = e.target;
      if (el.getAttribute('data-bbind') === 'adj') {
        bubbleAdjustInputs[el.getAttribute('data-st')] = el.value;
      }
    });
    bWrap.addEventListener('keydown', function (e) {
      if (!isEnterKey(e)) return;
      var el = e.target;
      if (el && el.getAttribute && el.getAttribute('data-bbind') === 'adj') {
        e.preventDefault();
        e.stopPropagation();
        bubbleAdjustInputs[el.getAttribute('data-st')] = el.value;
        var form = el.closest('form');
        var btn = form ? form.querySelector('[data-bact="adj-custom"]') : null;
        if (btn) handleBubblePanelAction(btn);
      }
    });
    bWrap.addEventListener('submit', function (e) {
      var form = e.target;
      if (!form || !form.getAttribute || form.getAttribute('data-benter-act') !== 'adj-custom') return;
      e.preventDefault();
      e.stopPropagation();
      var inp = form.querySelector('[data-bbind="adj"]');
      if (inp) bubbleAdjustInputs[inp.getAttribute('data-st')] = inp.value;
      var btn = form.querySelector('[data-bact="adj-custom"]');
      if (btn) handleBubblePanelAction(btn);
    });
    bWrap.addEventListener('click', function (e) {
      var el = e.target.closest('[data-bact]');
      if (!el) return;
      handleBubblePanelAction(el);
    });

    // Global Enter on open modal sheets (when no button/input is manually focused) + Escape to close
    document.addEventListener('keydown', function (e) {
      var backdrop = document.getElementById('sheetBackdrop');
      if (!backdrop || backdrop.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        var closeBtn = backdrop.querySelector('[data-act="close-sheet"]');
        if (closeBtn) handleActionClick(closeBtn);
        return;
      }
      if (!isEnterKey(e)) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select, button, a, summary')) return;
      var primaryBtn = findSheetPrimaryEnterButton(document.getElementById('sheet'));
      if (primaryBtn && !primaryBtn.disabled) {
        e.preventDefault();
        handleActionClick(primaryBtn);
      }
    });

    // Global urgent alarm banner stop button
    var alarmBanner = document.getElementById('alarmBanner');
    if (alarmBanner) {
      alarmBanner.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act="stop-all-alarms"]');
        if (btn) handleActionClick(btn);
      });
    }

    // Unlock Web Audio on first user interaction without grabbing external media focus
    document.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
    document.addEventListener('keydown', unlockAudio, { capture: true, passive: true });

    // Visibility & online/offline
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        var now = Date.now();
        checkAlerts(now);
        redrawIfIdle();
        syncBubble();
        ensureTickLoop();
        syncAllAlerts();
      } else {
        syncAllAlerts();
        syncBubble();
        ensureTickLoop();
        updateWakeLock(Date.now());
      }
    });

    window.addEventListener('online', function () {
      updateHeaderPills();
      refreshErpWallets(true).then(function () {
        syncErpSessions(null);
      });
    });
    window.addEventListener('offline', updateHeaderPills);

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (tab === 'home' || tab === 'settings') redrawIfIdle();
    });

    window.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      toast('Installed to home screen');
      if (tab === 'home' || tab === 'settings') redrawIfIdle();
    });
  }

  // ---- Init ----
  async function init() {
    await DB.open();
    var loaded = await DB.load();
    var settings = Core.mergeSettings(loaded.settings);
    var dirtySettings = false;
    if (!settings.erp.device) {
      settings.erp.device = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
      dirtySettings = true;
    }

    customSoundObj = await DB.getMeta('alertSoundFile');
    state = Core.createState(settings, loaded.sessions);
    Core.ensureActiveSessions(state, Date.now());
    if (Core.syncSavedCustomers(state.settings, state.sessions)) {
      dirtySettings = true;
    }
    if (dirtySettings) await DB.putSettings(state.settings);
    await flushDirty();

    // Shortcut ?go= handling
    try {
      var params = new URLSearchParams(window.location.search);
      var go = params.get('go');
      if (go === 'home' || go === 'reports' || go === 'history' || go === 'settings') {
        tab = go;
      }
      if (params.has('go')) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (e) {}

    // Service Worker registration (http/https only)
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').then(function () {
        syncWebAlerts();
      }).catch(function () {});
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (swHadController) {
          var banner = document.getElementById('updateBanner');
          if (banner) banner.classList.remove('hidden');
        }
        swHadController = true;
        syncWebAlerts();
      });
      navigator.serviceWorker.addEventListener('message', function (event) {
        var msg = event && event.data;
        if (msg && msg.type === 'STOP_ALARM' && msg.sessionId && msg.itemKey) {
          stopAlarmFor(msg.sessionId, msg.itemKey);
          syncWebAlerts();
          render();
        }
      });
    }

    // Native listeners
    var plugins = getPlugins();
    if (plugins.FloatingBubble) {
      plugins.FloatingBubble.addListener('bubbleAction', function (payload) {
        handleBubbleAction(payload);
      });
      // Replay queued actions stored while WebView was asleep
      if (typeof plugins.FloatingBubble.drainPendingActions === 'function') {
        try {
          var drained = await plugins.FloatingBubble.drainPendingActions();
          if (drained && Array.isArray(drained.actions)) {
            for (var i = 0; i < drained.actions.length; i++) {
              handleBubbleAction(drained.actions[i]);
            }
          }
        } catch (e) {}
      }
      if (state.settings.floatingBubble && !localStorage.getItem('pz-bubble-perm-hint')) {
        try {
          var bPerm = await plugins.FloatingBubble.hasPermission();
          if (!bPerm || !bPerm.granted) {
            localStorage.setItem('pz-bubble-perm-hint', '1');
            toast('Allow "Display over other apps" in Settings to show the + button outside the app', false, 6000);
          }
        } catch (e) {}
      }
    }
    if (plugins.LocalNotifications) {
      plugins.LocalNotifications.addListener('localNotificationActionPerformed', function (info) {
        var extra = info && info.notification && info.notification.extra;
        if (extra && extra.sessionId && extra.itemKey) {
          stopAlarmFor(extra.sessionId, extra.itemKey);
          syncAllAlerts();
          render();
        }
      });
      try {
        var perm = await plugins.LocalNotifications.checkPermissions();
        lastNativeNotifGranted = !!(perm && perm.display === 'granted');
        if (!lastNativeNotifGranted && !localStorage.getItem('pz-notif-hint')) {
          localStorage.setItem('pz-notif-hint', '1');
          toast('Allow notifications & exact alarms in Settings for locked-screen alerts', false, 5000);
        }
      } catch (e) {}
    }

    setupEvents();
    render();
    await checkAlerts(Date.now());
    await syncAllAlerts();
    refreshErpWallets(true).then(function () {
      syncErpSessions(null);
    });
  }

  init();
}());
