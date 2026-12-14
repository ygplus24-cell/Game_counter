(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Core = factory();
  }
}(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var SETTINGS_LAYOUT = 6;

  function round2(n) {
    var v = Math.round(Number(n) * 100) / 100;
    return v === 0 ? 0 : v;
  }

  function clone(x) {
    return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function pad3(n) {
    if (n < 10) return '00' + n;
    if (n < 100) return '0' + n;
    return String(n);
  }

  function dateKey(ms) {
    var d = new Date(ms);
    return String(d.getFullYear()) + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  function formatMoney(n, currency) {
    var r = round2(n || 0);
    var num = r % 1 === 0 ? String(r) : r.toFixed(2);
    return currency ? num + ' ' + currency : num;
  }

  function formatClock(ms) {
    var totalSec = Math.max(0, Math.floor(ms / 1000));
    var min = Math.floor(totalSec / 60);
    var sec = totalSec % 60;
    return pad2(min) + ':' + pad2(sec);
  }

  function formatMinutesText(minutes) {
    var totalSec = Math.max(0, Math.round(minutes * 60));
    var m = Math.floor(totalSec / 60);
    var s = totalSec % 60;
    if (m === 0) return s + ' s';
    if (s === 0) return m + ' min';
    return m + ' min ' + pad2(s) + ' s';
  }

  function defaultStations() {
    function ps5Acts() {
      return [
        { id: 'fc-single', name: 'FC27 Single Player', type: 'fc', billing: 'both', price: 20, timePrice: 20 },
        { id: 'gta6', name: 'GTA 6', type: 'gta', billing: 'time', price: 30, timePrice: 30 }
      ];
    }
    function ps4Acts(withCar) {
      var list = [
        { id: 'fc-single', name: 'FC27 Single Player', type: 'fc', billing: 'both', price: 15, timePrice: 15 },
        { id: 'gta5', name: 'GTA 5', type: 'gta', billing: 'time', price: 15, timePrice: 15 }
      ];
      if (withCar) {
        list.push({ id: 'car', name: 'Car Simulator', type: 'car', billing: 'both', price: 20, timePrice: 20 });
      }
      return list;
    }
    return [
      { id: 'ps5-1', name: 'PS5 1', loserPays: false, activities: ps5Acts() },
      { id: 'ps5-2', name: 'PS5 2', loserPays: false, activities: ps5Acts() },
      { id: 'ps4-1', name: 'PS4 1', loserPays: false, activities: ps4Acts(true) },
      { id: 'ps4-2', name: 'PS4 2', loserPays: false, activities: ps4Acts(false) },
      { id: 'ps4-3', name: 'PS4 3', loserPays: false, activities: ps4Acts(false) },
      { id: 'vr', name: 'VR', loserPays: false, activities: [
        { id: 'vr', name: 'VR Games', type: 'vr', billing: 'game', price: 30, timePrice: 0 }
      ] }
    ];
  }

  function defaultSettings() {
    return {
      business: 'PlusZone',
      currency: 'ETB',
      sound: true,
      carMode: 'game',
      interval: 10,
      autoStart: true,
      extraAmounts: [5, 10, 50, 100, 200],
      floatingBubble: true,
      bubblePos: { x: 0, y: 200 },
      alertSound: { uri: '', title: '' },
      layout: SETTINGS_LAYOUT,
      erp: {
        enabled: true,
        auto: true,
        projectId: 'gen-lang-client-0153646909',
        apiKey: 'AIzaSyCxEIQmh5Ym5R3X3bt8ZRp0YlaNvO3cT94',
        databaseId: 'ai-studio-pluszonefinancee-81b56110-6dcb-4d53-93e5-bd5cf918283',
        collection: 'erp_state',
        docId: 'main',
        appId: '1:595590509037:web:f525e6b8a2337f3d1177e4',
        authDomain: 'gen-lang-client-0153646909.firebaseapp.com',
        storageBucket: 'gen-lang-client-0153646909.firebasestorage.app',
        messagingSenderId: '595590509037',
        configUrl: 'https://ais-pre-nqwcqmker5nm46aj573rhx-590474478740.europe-west1.run.app/api/firebase-config',
        walletId: '',
        wallets: [],
        category: 'Game Revenue',
        branch: 'Main Branch',
        operator: '',
        since: 0,
        device: ''
      },
      customers: [],
      stations: defaultStations()
    };
  }

  function defaultWallets() {
    return [
      { id: 'cash', name: 'Cash', type: 'CASH' },
      { id: 'telebirr', name: 'Telebirr', type: 'MOBILE' },
      { id: 'cbe', name: 'CBE', type: 'BANK' },
      { id: 'ebirr', name: 'E-birr', type: 'MOBILE' }
    ];
  }

  function availableWallets(settings) {
    var erp = settings && settings.erp;
    if (erp && erp.enabled && Array.isArray(erp.wallets) && erp.wallets.length > 0) {
      return erp.wallets;
    }
    return defaultWallets();
  }

  function resolveWallet(settings, walletId) {
    var list = availableWallets(settings);
    if (walletId) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === walletId) return list[i];
      }
      var defs = defaultWallets();
      for (var j = 0; j < defs.length; j++) {
        if (defs[j].id === walletId) return defs[j];
      }
    }
    var erpId = settings && settings.erp && settings.erp.walletId;
    if (erpId) {
      for (var k = 0; k < list.length; k++) {
        if (list[k].id === erpId) return list[k];
      }
    }
    return list[0] || defaultWallets()[0];
  }

  function validActivity(a) {
    if (!a || typeof a !== 'object') return false;
    if (typeof a.id !== 'string' || !a.id.trim()) return false;
    if (typeof a.name !== 'string') return false;
    if (a.billing !== 'game' && a.billing !== 'time' && a.billing !== 'both') return false;
    if (typeof a.price !== 'number' || !Number.isFinite(a.price) || a.price < 0) return false;
    if (typeof a.timePrice !== 'number' || !Number.isFinite(a.timePrice) || a.timePrice < 0) return false;
    return true;
  }

  function validStation(st) {
    if (!st || typeof st !== 'object') return false;
    if (typeof st.id !== 'string' || !st.id.trim()) return false;
    if (typeof st.name !== 'string') return false;
    if (!Array.isArray(st.activities) || st.activities.length === 0) return false;
    for (var i = 0; i < st.activities.length; i++) {
      if (!validActivity(st.activities[i])) return false;
    }
    return true;
  }

  function normalizeStation(st) {
    var hasVersus = false;
    var acts = st.activities.map(function (a) {
      var type = a.type;
      if (type !== 'fc' && type !== 'gta' && type !== 'car' && type !== 'vr') {
        if (a.id.indexOf('gta') >= 0) type = 'gta';
        else if (a.id.indexOf('car') >= 0) type = 'car';
        else if (a.id.indexOf('vr') >= 0) type = 'vr';
        else type = 'fc';
      }
      var actId = a.id.trim();
      var billing = (type === 'gta' || actId === 'gta5' || actId === 'gta6') ? 'time' : a.billing;
      var act = {
        id: actId,
        name: a.name.trim() || actId,
        type: type,
        billing: billing,
        price: round2(a.price),
        timePrice: round2(a.timePrice)
      };
      if (a.versus === true || act.id === 'fc-multi') {
        act.versus = true;
        hasVersus = true;
      }
      return act;
    });
    return {
      id: st.id.trim(),
      name: st.name.trim() || st.id.trim(),
      loserPays: hasVersus ? !!st.loserPays : false,
      activities: acts
    };
  }

  function mergeSettings(saved) {
    var out = defaultSettings();
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      return out;
    }

    var savedLayout = typeof saved.layout === 'number' && Number.isFinite(saved.layout) ? saved.layout : 1;

    if (typeof saved.business === 'string' && saved.business.trim()) {
      out.business = saved.business.trim();
    }
    if (typeof saved.currency === 'string' && saved.currency.trim()) {
      out.currency = saved.currency.trim();
    }
    if (typeof saved.sound === 'boolean') {
      out.sound = saved.sound;
    }
    if (saved.carMode === 'game' || saved.carMode === 'time') {
      out.carMode = saved.carMode;
    }
    if (typeof saved.interval === 'number' && Number.isFinite(saved.interval)) {
      var iv = Math.round(saved.interval);
      if (iv >= 1) out.interval = iv;
    }
    if (typeof saved.autoStart === 'boolean') {
      out.autoStart = saved.autoStart;
    }
    if (Array.isArray(saved.extraAmounts)) {
      var extras = [];
      for (var i = 0; i < saved.extraAmounts.length && extras.length < 8; i++) {
        var n = Number(saved.extraAmounts[i]);
        if (Number.isFinite(n) && n > 0) {
          extras.push(round2(n));
        }
      }
      if (extras.length > 0) out.extraAmounts = extras;
    }
    if (typeof saved.floatingBubble === 'boolean') {
      out.floatingBubble = saved.floatingBubble;
    }
    if (saved.bubblePos && typeof saved.bubblePos === 'object' && !Array.isArray(saved.bubblePos)) {
      if (typeof saved.bubblePos.x === 'number' && Number.isFinite(saved.bubblePos.x) &&
          typeof saved.bubblePos.y === 'number' && Number.isFinite(saved.bubblePos.y)) {
        out.bubblePos = { x: Math.round(saved.bubblePos.x), y: Math.round(saved.bubblePos.y) };
      }
    }
    if (saved.alertSound && typeof saved.alertSound === 'object' && !Array.isArray(saved.alertSound)) {
      out.alertSound = {
        uri: typeof saved.alertSound.uri === 'string' ? saved.alertSound.uri : '',
        title: typeof saved.alertSound.title === 'string' ? saved.alertSound.title : ''
      };
    }

    if (Array.isArray(saved.stations) && saved.stations.length > 0 && saved.stations.every(validStation)) {
      out.stations = saved.stations.map(normalizeStation);
    }

    // Remove Multiplayer from PS5/PS4, keep FC27 (and Car) billable per game or per 10 min, and ensure PS4s include GTA 5
    for (var si = 0; si < out.stations.length; si++) {
      var stItem = out.stations[si];
      var isPs5 = stItem.id === 'ps5-1' || stItem.id === 'ps5-2';
      var isPs4 = stItem.id === 'ps4-1' || stItem.id === 'ps4-2' || stItem.id === 'ps4-3';
      if (isPs5 || isPs4) {
        var multiAct = stItem.activities.find(function (a) { return a.id === 'fc-multi'; });
        stItem.activities = stItem.activities.filter(function (a) { return a.id !== 'fc-multi'; });
        var hasSingle = stItem.activities.some(function (a) { return a.id === 'fc-single'; });
        if (!hasSingle && multiAct) {
          stItem.activities.unshift({
            id: 'fc-single',
            name: 'FC27 Single Player',
            type: 'fc',
            billing: 'both',
            price: multiAct.price,
            timePrice: multiAct.timePrice
          });
        }
        for (var bi = 0; bi < stItem.activities.length; bi++) {
          var ba = stItem.activities[bi];
          if (ba.id === 'fc-single' || ba.id === 'car' || ba.type === 'car') {
            ba.billing = 'both';
            if (ba.timePrice <= 0 && ba.price > 0) ba.timePrice = ba.price;
            if (ba.price <= 0 && ba.timePrice > 0) ba.price = ba.timePrice;
          }
        }
        stItem.loserPays = stItem.activities.some(function (a) { return !!a.versus; }) ? !!stItem.loserPays : false;
      }
      if (isPs4) {
        var hasGta = stItem.activities.some(function (a) { return a.id === 'gta5' || a.type === 'gta'; });
        if (!hasGta) {
          var refAct = stItem.activities.find(function (a) { return a.id === 'fc-single'; });
          var gtaPrice = refAct && refAct.timePrice > 0 ? refAct.timePrice : 15;
          var gta5Act = { id: 'gta5', name: 'GTA 5', type: 'gta', billing: 'time', price: gtaPrice, timePrice: gtaPrice };
          var carIdx = -1;
          for (var ai = 0; ai < stItem.activities.length; ai++) {
            if (stItem.activities[ai].id === 'car' || stItem.activities[ai].type === 'car') {
              carIdx = ai;
              break;
            }
          }
          if (carIdx >= 0) stItem.activities.splice(carIdx, 0, gta5Act);
          else stItem.activities.push(gta5Act);
        }
      }
    }

    if (saved.erp && typeof saved.erp === 'object' && !Array.isArray(saved.erp)) {
      var erpKeys = Object.keys(out.erp);
      for (var k = 0; k < erpKeys.length; k++) {
        var key = erpKeys[k];
        var defVal = out.erp[key];
        var sv = saved.erp[key];
        if (key === 'wallets') {
          if (Array.isArray(sv)) {
            out.erp.wallets = sv.filter(function (w) {
              return w && typeof w === 'object' && typeof w.id === 'string';
            }).map(function (w) {
              return { id: w.id, name: String(w.name || w.id), type: String(w.type || '') };
            });
          }
        } else if (typeof sv === typeof defVal) {
          if (typeof defVal === 'string') {
            var trimmed = sv.trim();
            if (key === 'databaseId' || key === 'collection' || key === 'category') {
              if (trimmed) out.erp[key] = trimmed;
            } else {
              out.erp[key] = trimmed;
            }
          } else if (typeof defVal === 'number') {
            if (Number.isFinite(sv) && sv >= 0) out.erp[key] = sv;
          } else {
            out.erp[key] = sv;
          }
        }
      }
    }

    if (Array.isArray(saved.customers)) {
      out.customers = normalizeCustomers(saved.customers);
    }

    // Migrations keyed on saved.layout
    if (savedLayout < 5) {
      if (typeof saved.floatingBubble !== 'boolean') out.floatingBubble = true;
      if (!out.alertSound) out.alertSound = { uri: '', title: '' };
    }
    if (savedLayout < 6) {
      var defErp = defaultSettings().erp;
      var savedProj = saved.erp && typeof saved.erp.projectId === 'string' ? saved.erp.projectId.trim() : '';
      if (!savedProj) {
        out.erp.enabled = true;
        out.erp.auto = true;
        out.erp.projectId = defErp.projectId;
        out.erp.apiKey = defErp.apiKey;
        out.erp.databaseId = defErp.databaseId;
        out.erp.collection = defErp.collection;
        out.erp.docId = defErp.docId;
        out.erp.appId = defErp.appId;
        out.erp.authDomain = defErp.authDomain;
        out.erp.storageBucket = defErp.storageBucket;
        out.erp.messagingSenderId = defErp.messagingSenderId;
        out.erp.configUrl = defErp.configUrl;
        if (!out.erp.category || out.erp.category === 'Daily Income') out.erp.category = defErp.category;
        if (!out.erp.branch) out.erp.branch = defErp.branch;
      }
    }
    out.layout = SETTINGS_LAYOUT;
    return out;
  }

  function findStation(settings, stationId) {
    for (var i = 0; i < settings.stations.length; i++) {
      if (settings.stations[i].id === stationId) return settings.stations[i];
    }
    return null;
  }

  function findActivity(station, actId) {
    if (!station) return null;
    for (var i = 0; i < station.activities.length; i++) {
      if (station.activities[i].id === actId) return station.activities[i];
    }
    return null;
  }

  function normalizeSession(s) {
    var out = clone(s);
    if (!out.items || typeof out.items !== 'object') out.items = {};
    if (!Array.isArray(out.stationsUsed)) out.stationsUsed = [];
    if (!Array.isArray(out.deposits)) out.deposits = [];
    if (!Array.isArray(out.log)) out.log = [];
    if (!Array.isArray(out.audit)) out.audit = [];
    if (typeof out.total !== 'number') out.total = 0;
    if (typeof out.deposit !== 'number') out.deposit = 0;
    if (typeof out.refund !== 'number') out.refund = 0;
    if (typeof out.customerName === 'string') {
      var cleanCust = out.customerName.trim();
      if (cleanCust) out.customerName = cleanCust;
      else delete out.customerName;
    }
    if (typeof out.customerPhone === 'string') {
      var cleanPhone = out.customerPhone.trim();
      if (cleanPhone) out.customerPhone = cleanPhone;
      else delete out.customerPhone;
    }
    if (out.status === 'active') {
      var itemKeys = Object.keys(out.items);
      for (var ik = 0; ik < itemKeys.length; ik++) {
        var it = out.items[itemKeys[ik]];
        if (it && (it.type === 'gta' || it.actId === 'gta5' || it.actId === 'gta6')) {
          it.type = 'gta';
          it.billing = 'time';
          it.mode = 'time';
        }
      }
    }
    return out;
  }

  function createState(settings, sessions) {
    return {
      settings: mergeSettings(settings),
      sessions: Array.isArray(sessions) ? sessions.map(normalizeSession) : [],
      dirty: { put: {}, del: {} }
    };
  }

  function markPut(state, session) {
    if (!session || !session.id) return;
    state.dirty.put[session.id] = true;
    delete state.dirty.del[session.id];
  }

  function markDel(state, sessionId) {
    if (!sessionId) return;
    state.dirty.del[sessionId] = true;
    delete state.dirty.put[sessionId];
  }

  function takeDirty(state) {
    var res = {
      put: Object.keys(state.dirty.put),
      del: Object.keys(state.dirty.del)
    };
    state.dirty = { put: {}, del: {} };
    return res;
  }

  function findSession(state, sessionId) {
    for (var i = 0; i < state.sessions.length; i++) {
      if (state.sessions[i].id === sessionId) return state.sessions[i];
    }
    return null;
  }

  function activeSessionFor(state, stationId) {
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status === 'active' && s.stationId === stationId) return s;
    }
    return null;
  }

  function nextSessionId(state, now) {
    var prefix = 'S' + dateKey(now) + '-';
    var maxNum = 0;
    for (var i = 0; i < state.sessions.length; i++) {
      var id = state.sessions[i].id || '';
      if (id.indexOf(prefix) === 0) {
        var n = parseInt(id.slice(prefix.length), 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return prefix + pad3(maxNum + 1);
  }

  function isItemUsed(it) {
    if (!it) return false;
    if ((it.count || 0) > 0) return true;
    if (it.timer && it.timer.started) return true;
    if (it.extras && it.extras.length > 0) return true;
    if (it.prepaid && it.prepaid.length > 0) return true;
    return false;
  }

  function isEmptySession(s) {
    if (!s) return true;
    if (s.deposits && s.deposits.length > 0) return false;
    var keys = Object.keys(s.items || {});
    for (var i = 0; i < keys.length; i++) {
      if (isItemUsed(s.items[keys[i]])) return false;
    }
    return true;
  }

  function ensureActiveSession(state, stationId, now) {
    var existing = activeSessionFor(state, stationId);
    if (existing) return existing;
    var st = findStation(state.settings, stationId);
    if (!st) throw new Error('Unknown station: ' + stationId);
    var s = {
      id: nextSessionId(state, now),
      status: 'active',
      stationId: st.id,
      startedAt: now,
      finishedAt: null,
      items: {},
      stationsUsed: [{ id: st.id, name: st.name }],
      deposits: [],
      log: [{ t: now, a: 'start', stationId: st.id, stationName: st.name }],
      audit: [],
      total: 0,
      deposit: 0,
      refund: 0,
      paid: null,
      paidAt: null
    };
    state.sessions.push(s);
    markPut(state, s);
    return s;
  }

  function ensureActiveSessions(state, now) {
    if (!state.settings.autoStart) return;
    for (var i = 0; i < state.settings.stations.length; i++) {
      var st = state.settings.stations[i];
      if (!activeSessionFor(state, st.id)) {
        ensureActiveSession(state, st.id, now);
      }
    }
  }

  function touchSessionStart(s, now) {
    if (isEmptySession(s)) {
      s.startedAt = now;
    }
  }

  function defaultModeFor(settings, act) {
    if (act.billing === 'game') return 'game';
    if (act.billing === 'time') return 'time';
    if (act.type === 'car') return settings.carMode === 'time' ? 'time' : 'game';
    return 'game';
  }

  function ensureItem(state, session, station, act, itemKey) {
    var key = itemKey || (station.id + ':' + act.id);
    if (session.items[key]) return session.items[key];
    var it = {
      key: key,
      stationId: station.id,
      stationName: station.name,
      actId: act.id,
      name: act.name,
      type: act.type,
      billing: act.billing,
      mode: defaultModeFor(state.settings, act),
      gamePrice: act.price,
      timePrice: act.timePrice,
      interval: state.settings.interval,
      limitMin: 0,
      alerted: false,
      extras: [],
      prepaid: [],
      count: 0,
      byPlayer: {},
      timer: { acc: 0, since: null, running: false, started: false, done: false }
    };
    session.items[key] = it;
    return it;
  }

  function resolveItem(state, stationId, actId, itemKey, now, createIfMissing) {
    var st = findStation(state.settings, stationId);
    if (!st) throw new Error('Unknown station: ' + stationId);
    var session = createIfMissing ? ensureActiveSession(state, stationId, now) : activeSessionFor(state, stationId);
    if (!session) throw new Error('No active session on ' + st.name);

    if (itemKey && session.items[itemKey]) {
      return { station: st, session: session, item: session.items[itemKey], act: findActivity(st, session.items[itemKey].actId) };
    }
    var act = findActivity(st, actId);
    if (!act) throw new Error('Unknown activity: ' + actId);
    var key = itemKey || (st.id + ':' + act.id);
    var item = session.items[key];
    if (!item) {
      if (!createIfMissing) throw new Error('Item not started');
      item = ensureItem(state, session, st, act, key);
    }
    return { station: st, session: session, item: item, act: act };
  }

  function itemMs(item, now) {
    if (!item || !item.timer) return 0;
    var t = item.timer;
    var live = t.running && t.since != null ? Math.max(0, now - t.since) : 0;
    return Math.max(0, (t.acc || 0) + live);
  }

  function timerStatus(item) {
    var t = item && item.timer;
    if (!t) return 'idle';
    if (t.running) return 'running';
    if (!t.started) return 'idle';
    return t.done ? 'done' : 'paused';
  }

  function prepaidTotal(item) {
    if (!item || !Array.isArray(item.prepaid) || item.prepaid.length === 0) return 0;
    var sum = 0;
    for (var i = 0; i < item.prepaid.length; i++) sum += item.prepaid[i].amount;
    return round2(sum);
  }

  function prepaidMs(item) {
    var total = prepaidTotal(item);
    if (total <= 0 || !item.timePrice || item.timePrice <= 0) return 0;
    return Math.round((total / item.timePrice) * item.interval * 60000);
  }

  function alertMs(item) {
    if (!item) return 0;
    if (item.prepaid && item.prepaid.length > 0) return prepaidMs(item);
    if (item.limitMin && item.limitMin > 0) return item.limitMin * 60000;
    return 0;
  }

  function alertMin(item) {
    if (!item) return 0;
    if (item.prepaid && item.prepaid.length > 0) return prepaidMs(item) / 60000;
    return item.limitMin || 0;
  }

  function timeUp(item, now) {
    var ams = alertMs(item);
    return ams > 0 && !!(item.timer && item.timer.started) && itemMs(item, now) >= ams;
  }

  function itemCharge(item, now) {
    var games = item.count || 0;
    var gameAmount = round2(games * item.gamePrice);
    var ms = itemMs(item, now);
    var interval = item.interval || 10;
    var intervalMs = interval * 60000;
    var started = !!(item.timer && item.timer.started);
    var pTotal = prepaidTotal(item);
    var hasPrepaid = !!(item.prepaid && item.prepaid.length > 0);

    var blocks = started ? Math.max(1, Math.ceil(ms / intervalMs)) : 0;
    var overBlocks = 0;
    var billedMin = 0;
    var billByMinute = !!(item.billByMinute && !hasPrepaid);
    var timeAmount = 0;

    if (hasPrepaid) {
      var paidMin = item.timePrice > 0 ? (pTotal / item.timePrice) * interval : 0;
      var elapsedMin = ms / 60000;
      var overMin = Math.max(0, elapsedMin - paidMin);
      overBlocks = overMin > 0.0001 ? Math.ceil(overMin / interval - 1e-9) : 0;
      timeAmount = round2(pTotal + overBlocks * item.timePrice);
    } else if (billByMinute) {
      if (started) {
        billedMin = Math.max(1, Math.round(ms / 60000));
        timeAmount = round2((billedMin / interval) * item.timePrice);
      }
    } else {
      timeAmount = round2(blocks * item.timePrice);
    }

    var extraAmount = 0;
    if (Array.isArray(item.extras)) {
      for (var i = 0; i < item.extras.length; i++) {
        extraAmount += item.extras[i].amount;
      }
    }
    extraAmount = round2(extraAmount);

    var total = round2(gameAmount + timeAmount + extraAmount);
    return {
      games: games,
      blocks: blocks,
      billedMin: billedMin,
      billByMinute: billByMinute,
      ms: ms,
      gameAmount: gameAmount,
      timeAmount: timeAmount,
      extraAmount: extraAmount,
      prepaidAmount: pTotal,
      overBlocks: overBlocks,
      total: total
    };
  }

  function sessionTotal(session, now) {
    var keys = Object.keys(session.items || {});
    var sum = 0;
    for (var i = 0; i < keys.length; i++) {
      sum += itemCharge(session.items[keys[i]], now).total;
    }
    return round2(sum);
  }

  function depositTotal(session) {
    var deps = session.deposits || [];
    var sum = 0;
    for (var i = 0; i < deps.length; i++) sum += deps[i].amount;
    return round2(sum);
  }

  function balance(session, now) {
    var total = session.status === 'completed' ? round2(session.total || 0) : sessionTotal(session, now);
    var deposit = session.status === 'completed' ? round2(session.deposit || 0) : depositTotal(session);
    return {
      total: total,
      deposit: deposit,
      due: round2(Math.max(0, total - deposit)),
      refund: round2(Math.max(0, deposit - total))
    };
  }

  function isEarlierLine(session, item) {
    return item.stationId !== session.stationId || item.key.indexOf('#') >= 0;
  }

  function adjustCount(state, stationId, actId, delta, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;
    var st = r.station;
    var act = r.act;

    if (item.mode !== 'game') {
      throw new Error('Switch ' + item.name + ' to per-game billing first');
    }

    var isCurrentStationVersus = !isEarlierLine(session, item) && st.loserPays && act && act.versus;
    if (isCurrentStationVersus && session.split && session.split.on) {
      if (delta > 0) throw new Error('Loser pays is on: tap + on the player who lost');
      throw new Error('Tap \u2212 on the player whose game to remove');
    }

    var next = (item.count || 0) + delta;
    if (next < 0) throw new RangeError('Count is already 0');

    touchSessionStart(session, now);
    item.count = next;
    session.log.push({
      t: now,
      a: delta > 0 ? '+' : '-',
      key: item.key,
      stationId: item.stationId,
      stationName: item.stationName,
      actId: item.actId,
      name: item.name,
      delta: delta,
      count: item.count
    });
    markPut(state, session);
    return item;
  }

  function setMode(state, stationId, actId, mode, now, itemKey) {
    if (mode !== 'game' && mode !== 'time') throw new Error('Invalid mode');
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;

    if (item.billing !== 'both' && item.billing !== mode) {
      throw new Error(item.name + ' does not support ' + mode + ' mode');
    }
    if (item.mode === mode) return item;

    if (item.timer && item.timer.running) {
      item.timer.acc += Math.max(0, now - item.timer.since);
      item.timer.running = false;
      item.timer.since = null;
      session.log.push({
        t: now,
        a: 'timer',
        action: 'pause',
        reason: 'mode change',
        key: item.key,
        stationName: item.stationName,
        name: item.name,
        ms: item.timer.acc
      });
    }

    item.mode = mode;
    session.log.push({
      t: now,
      a: 'mode',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      mode: mode
    });
    markPut(state, session);
    return item;
  }

  function timerAction(state, stationId, actId, action, now, opts) {
    var backMinRaw = 0;
    var itemKey = null;
    if (typeof opts === 'number' || typeof opts === 'string') {
      backMinRaw = opts;
    } else if (opts && typeof opts === 'object') {
      backMinRaw = opts.backMin !== undefined ? opts.backMin : 0;
      itemKey = opts.itemKey || null;
    }

    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;

    if (item.mode !== 'time') {
      throw new Error('Switch ' + item.name + ' to timed billing first');
    }

    var t = item.timer;
    var status = timerStatus(item);

    if (action === 'start') {
      if (status !== 'idle') throw new Error('Timer already started');
      var b = 0;
      if (backMinRaw !== '' && backMinRaw !== null && backMinRaw !== undefined) {
        var parsed = Number(backMinRaw);
        if (typeof backMinRaw === 'boolean' || !Number.isFinite(parsed)) {
          throw new RangeError('Started time must be between 0 and 600 minutes ago');
        }
        b = Math.round(parsed);
        if (b < 0 || b > 600) {
          throw new RangeError('Started time must be between 0 and 600 minutes ago');
        }
      }
      touchSessionStart(session, now);
      t.started = true;
      t.running = true;
      t.since = now;
      t.done = false;
      t.acc = b * 60000;
      if (opts && typeof opts === 'object' && opts.billByMinute !== undefined) {
        item.billByMinute = !!opts.billByMinute;
      }
      var ams = alertMs(item);
      if (ams > 0 && t.acc < ams) {
        item.alerted = false;
      }
      session.log.push({
        t: now,
        a: 'timer',
        action: 'start',
        key: item.key,
        stationName: item.stationName,
        name: item.name,
        backMin: b
      });
    } else if (action === 'pause') {
      if (status !== 'running') throw new Error('Timer is not running');
      t.acc += Math.max(0, now - t.since);
      t.running = false;
      t.since = null;
      session.log.push({
        t: now,
        a: 'timer',
        action: 'pause',
        key: item.key,
        stationName: item.stationName,
        name: item.name,
        ms: t.acc
      });
    } else if (action === 'resume') {
      if (status !== 'paused' && status !== 'done') throw new Error('Timer is not paused');
      t.running = true;
      t.since = now;
      t.done = false;
      session.log.push({
        t: now,
        a: 'timer',
        action: 'resume',
        key: item.key,
        stationName: item.stationName,
        name: item.name
      });
    } else if (action === 'finish') {
      if (status !== 'running' && status !== 'paused') throw new Error('Timer is not active');
      if (status === 'running') {
        t.acc += Math.max(0, now - t.since);
      }
      t.running = false;
      t.since = null;
      t.done = true;
      if (opts && typeof opts === 'object' && opts.billByMinute !== undefined) {
        item.billByMinute = !!opts.billByMinute;
      }
      session.log.push({
        t: now,
        a: 'timer',
        action: 'finish',
        key: item.key,
        stationName: item.stationName,
        name: item.name,
        ms: t.acc,
        billByMinute: !!item.billByMinute
      });
    } else {
      throw new Error('Unknown timer action: ' + action);
    }

    markPut(state, session);
    return item;
  }

  function setBillByMinute(state, stationId, actId, on, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;
    if (item.mode !== 'time') {
      throw new Error('Switch ' + item.name + ' to timed billing first');
    }
    var next = !!on;
    if (!!item.billByMinute === next) return item;
    item.billByMinute = next;
    session.log.push({
      t: now,
      a: 'bill-min',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      on: next
    });
    markPut(state, session);
    return item;
  }

  function logTimeFinished(state, stationId, actId, minutes, now, opts) {
    var parsed = Number(minutes);
    if (typeof minutes === 'boolean' || minutes === '' || minutes === null || minutes === undefined || !Number.isFinite(parsed) || parsed <= 0 || parsed > 600) {
      throw new RangeError('Played minutes must be between 1 and 600');
    }
    var m = Math.round(parsed);
    if (m < 1 || m > 600) {
      throw new RangeError('Played minutes must be between 1 and 600');
    }
    var itemKey = opts && typeof opts === 'object' ? (opts.itemKey || null) : null;
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;
    if (item.mode !== 'time') {
      throw new Error('Switch ' + item.name + ' to timed billing first');
    }
    if (timerStatus(item) !== 'idle') {
      throw new Error('Timer already started');
    }
    touchSessionStart(session, now);
    item.timer = {
      acc: m * 60000,
      since: null,
      running: false,
      started: true,
      done: true
    };
    if (opts && typeof opts === 'object' && opts.billByMinute !== undefined) {
      item.billByMinute = !!opts.billByMinute;
    }
    session.log.push({
      t: now,
      a: 'timer',
      action: 'log',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      minutes: m,
      billByMinute: !!item.billByMinute
    });
    markPut(state, session);
    return item;
  }

  function adjustTime(state, stationId, actId, deltaMin, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, false);
    var item = r.item;
    var session = r.session;
    var t = item.timer;

    if (!t || !t.started) throw new Error('Start the timer first');
    var d = Number(deltaMin);
    if (typeof deltaMin === 'boolean' || deltaMin === '' || deltaMin === null || !Number.isFinite(d) || d === 0 || Math.abs(d) > 600) {
      throw new RangeError('Adjustment must be between -600 and 600 minutes');
    }

    var curMs = itemMs(item, now);
    var deltaMs = Math.round(d * 60000);
    if (curMs + deltaMs < 0) {
      throw new RangeError('That is more than the time played');
    }

    if (t.running && t.acc + deltaMs < 0) {
      t.acc = curMs + deltaMs;
      t.since = now;
    } else {
      t.acc += deltaMs;
    }

    var ams = alertMs(item);
    if (ams > 0 && itemMs(item, now) < ams) {
      item.alerted = false;
    }

    session.log.push({
      t: now,
      a: 'timer',
      action: 'adjust',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      deltaMin: d
    });
    markPut(state, session);
    return item;
  }

  function setLimit(state, stationId, actId, limitMin, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;

    var n = 0;
    if (limitMin !== '' && limitMin !== null && limitMin !== undefined && limitMin !== 0 && limitMin !== '0') {
      n = Number(limitMin);
      if (typeof limitMin === 'boolean' || !Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 600) {
        throw new RangeError('Alert time must be between 1 and 600 minutes');
      }
    }

    item.limitMin = n;
    item.alerted = false;
    markPut(state, session);
    return item;
  }

  function addExtra(state, stationId, actId, amount, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;

    if (item.mode !== 'game') {
      throw new Error('Add birr is for per-game lines');
    }
    if (amount === '' || amount === null || amount === undefined || typeof amount === 'boolean') {
      throw new RangeError('Enter a valid amount');
    }
    var n = round2(Number(amount));
    if (!Number.isFinite(Number(amount)) || n <= 0 || n > 100000) {
      throw new RangeError('Amount must be between 0.01 and 100000');
    }

    touchSessionStart(session, now);
    item.extras.push({ t: now, amount: n, kind: 'money' });
    session.log.push({
      t: now,
      a: 'extra',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      amount: n
    });
    markPut(state, session);
    return item;
  }

  function removeExtra(state, stationId, actId, index, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, false);
    var item = r.item;
    var session = r.session;

    if (!Array.isArray(item.extras) || index < 0 || index >= item.extras.length) {
      throw new RangeError('Extra not found');
    }
    var rem = item.extras.splice(index, 1)[0];
    item.alerted = false;
    session.log.push({
      t: now,
      a: 'extra-undo',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      amount: rem.amount
    });
    markPut(state, session);
    return rem;
  }

  function addPrepay(state, stationId, actId, amount, now, itemKey, opts) {
    if (amount === '' || amount === null || amount === undefined || typeof amount === 'boolean') {
      throw new RangeError('Enter an amount in multiples of 5 birr');
    }
    var n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n) || n % 5 !== 0) {
      throw new RangeError('Enter an amount in multiples of 5 birr');
    }

    var isPaid = true;
    if (opts === false) isPaid = false;
    else if (opts && typeof opts === 'object' && opts.paid === false) isPaid = false;

    var r = resolveItem(state, stationId, actId, itemKey, now, true);
    var item = r.item;
    var session = r.session;

    if (item.mode !== 'time') {
      throw new Error('Switch ' + item.name + ' to timed billing first');
    }
    if (!item.timePrice || item.timePrice <= 0) {
      throw new Error('Time price must be greater than 0');
    }

    touchSessionStart(session, now);
    var paidMin = (n / item.timePrice) * item.interval;
    item.prepaid.push({ t: now, amount: n, paid: isPaid });
    item.alerted = false;
    if (isPaid) {
      session.deposits.push({ t: now, amount: n, prepaid: true });
    }
    session.log.push({
      t: now,
      a: 'prepay',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      amount: n,
      paidMin: paidMin,
      paid: isPaid
    });
    markPut(state, session);
    return { item: item, paidMin: paidMin, paid: isPaid };
  }

  function markPrepayPaid(state, stationId, actId, index, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, false);
    var item = r.item;
    var session = r.session;
    if (!Array.isArray(item.prepaid) || index < 0 || index >= item.prepaid.length) {
      throw new RangeError('Entry not found');
    }
    var entry = item.prepaid[index];
    if (entry.paid !== false) return entry;
    entry.paid = true;
    session.deposits.push({ t: entry.t, amount: entry.amount, prepaid: true });
    session.log.push({
      t: now,
      a: 'prepay-paid',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      amount: entry.amount
    });
    markPut(state, session);
    return entry;
  }

  function removePrepay(state, stationId, actId, index, now, itemKey) {
    var r = resolveItem(state, stationId, actId, itemKey, now, false);
    var item = r.item;
    var session = r.session;

    if (!Array.isArray(item.prepaid) || index < 0 || index >= item.prepaid.length) {
      throw new RangeError('Prepaid entry not found');
    }
    var rem = item.prepaid.splice(index, 1)[0];

    if (rem.paid !== false) {
      var depIdx = -1;
      for (var i = session.deposits.length - 1; i >= 0; i--) {
        var d = session.deposits[i];
        if (d.prepaid && d.amount === rem.amount && d.t === rem.t) {
          depIdx = i;
          break;
        }
      }
      if (depIdx < 0) {
        for (var j = session.deposits.length - 1; j >= 0; j--) {
          var d2 = session.deposits[j];
          if (d2.prepaid && d2.amount === rem.amount) {
            depIdx = j;
            break;
          }
        }
      }
      if (depIdx >= 0) {
        session.deposits.splice(depIdx, 1);
      }
    }

    item.alerted = false;
    session.log.push({
      t: now,
      a: 'prepay-undo',
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      amount: rem.amount,
      paid: rem.paid !== false
    });
    markPut(state, session);
    return rem;
  }

  function addDeposit(state, stationId, amount, now) {
    if (amount === '' || amount === null || amount === undefined || typeof amount === 'boolean') {
      throw new RangeError('Enter a positive deposit amount');
    }
    var a = round2(Number(amount));
    if (!Number.isFinite(Number(amount)) || a <= 0) {
      throw new RangeError('Enter a positive deposit amount');
    }
    var session = ensureActiveSession(state, stationId, now);
    touchSessionStart(session, now);
    session.deposits.push({ t: now, amount: a });
    session.log.push({ t: now, a: 'deposit', amount: a });
    markPut(state, session);
    return session;
  }

  function setDeposit(state, stationId, total, now) {
    if (total === '' || total === null || total === undefined || typeof total === 'boolean') {
      throw new RangeError('Enter a valid deposit total');
    }
    var t = round2(Number(total));
    if (!Number.isFinite(Number(total)) || t < 0) {
      throw new RangeError('Enter a valid deposit total');
    }
    var session = ensureActiveSession(state, stationId, now);
    var cur = depositTotal(session);
    var diff = round2(t - cur);
    if (diff === 0) return session;
    touchSessionStart(session, now);
    session.deposits.push({ t: now, amount: diff, adjust: true });
    session.log.push({ t: now, a: 'deposit-set', total: t, diff: diff });
    markPut(state, session);
    return session;
  }

  function undoDeposit(state, stationId, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.deposits || session.deposits.length === 0) {
      throw new RangeError('No deposit to undo');
    }
    var rem = session.deposits.pop();
    session.log.push({ t: now, a: 'deposit-undo', amount: rem.amount });
    markPut(state, session);
    return rem;
  }

  function removeDeposit(state, stationId, index, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.deposits || index < 0 || index >= session.deposits.length) {
      throw new RangeError('Deposit not found');
    }
    var rem = session.deposits.splice(index, 1)[0];
    session.log.push({ t: now, a: 'deposit-undo', amount: rem.amount });
    markPut(state, session);
    return rem;
  }

  function toggleSplit(state, stationId, actId, on, now) {
    var r = resolveItem(state, stationId, actId, null, now, true);
    var st = r.station;
    var act = r.act;
    var item = r.item;
    var session = r.session;

    if (!st.loserPays || !act || !act.versus) {
      throw new Error('Loser pays is not available for this game');
    }
    if (item.mode !== 'game') {
      throw new Error('Loser pays works with per-game billing');
    }

    if (!session.split) {
      session.split = {
        on: !!on,
        players: [
          { id: 'p1', name: 'Player 1' },
          { id: 'p2', name: 'Player 2' }
        ]
      };
    } else {
      session.split.on = !!on;
    }

    session.log.push({ t: now, a: 'split', on: !!on });
    markPut(state, session);
    return session.split;
  }

  function validatePlayerName(players, name, excludeId) {
    var clean = String(name || '').trim();
    if (!clean) throw new Error('Player name cannot be empty');
    if (clean.length > 16) throw new Error('Player name max 16 characters');
    var lower = clean.toLowerCase();
    for (var i = 0; i < players.length; i++) {
      if (players[i].id !== excludeId && players[i].name.toLowerCase() === lower) {
        throw new Error('Player name already exists');
      }
    }
    return clean;
  }

  function addPlayer(state, stationId, name, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.split || !session.split.on) {
      throw new Error('Turn on Loser pays first');
    }
    if (session.split.players.length >= 6) {
      throw new RangeError('Maximum 6 players allowed');
    }
    var clean = validatePlayerName(session.split.players, name, null);
    var maxN = 0;
    for (var i = 0; i < session.split.players.length; i++) {
      var n = parseInt(String(session.split.players[i].id).replace(/^p/, ''), 10);
      if (Number.isFinite(n) && n > maxN) maxN = n;
    }
    var pl = { id: 'p' + (maxN + 1), name: clean };
    session.split.players.push(pl);
    session.log.push({ t: now, a: 'player', action: 'add', name: clean });
    markPut(state, session);
    return pl;
  }

  function renamePlayer(state, stationId, playerId, newName, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.split) throw new Error('No players');
    var clean = validatePlayerName(session.split.players, newName, playerId);
    for (var i = 0; i < session.split.players.length; i++) {
      if (session.split.players[i].id === playerId) {
        session.split.players[i].name = clean;
        session.log.push({ t: now, a: 'player', action: 'rename', name: clean });
        markPut(state, session);
        return session.split.players[i];
      }
    }
    throw new Error('Player not found');
  }

  function playerGameCount(session, playerId) {
    var total = 0;
    var keys = Object.keys(session.items || {});
    for (var i = 0; i < keys.length; i++) {
      var bp = session.items[keys[i]].byPlayer;
      if (bp && bp[playerId]) total += bp[playerId];
    }
    return total;
  }

  function removePlayer(state, stationId, playerId, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.split) throw new Error('No players');
    if (session.split.players.length <= 2) {
      throw new RangeError('At least 2 players are required');
    }
    if (playerGameCount(session, playerId) > 0) {
      throw new Error('Cannot remove a player who has games');
    }
    var idx = -1;
    for (var i = 0; i < session.split.players.length; i++) {
      if (session.split.players[i].id === playerId) { idx = i; break; }
    }
    if (idx < 0) throw new Error('Player not found');
    var rem = session.split.players.splice(idx, 1)[0];
    session.log.push({ t: now, a: 'player', action: 'remove', name: rem.name });
    markPut(state, session);
    return rem;
  }

  function playerAdjust(state, stationId, actId, playerId, delta, now) {
    var r = resolveItem(state, stationId, actId, null, now, true);
    var st = r.station;
    var act = r.act;
    var item = r.item;
    var session = r.session;

    if (!st.loserPays || !act || !act.versus || !session.split || !session.split.on) {
      throw new Error('Loser pays is not active');
    }
    if (item.mode !== 'game') {
      throw new Error('Loser pays works with per-game billing');
    }

    var pl = null;
    for (var i = 0; i < session.split.players.length; i++) {
      if (session.split.players[i].id === playerId) { pl = session.split.players[i]; break; }
    }
    if (!pl) throw new Error('Player not found');

    if (!item.byPlayer) item.byPlayer = {};
    var curP = item.byPlayer[playerId] || 0;
    if (curP + delta < 0) throw new RangeError('Player count is already 0');
    if ((item.count || 0) + delta < 0) throw new RangeError('Count is already 0');

    touchSessionStart(session, now);
    var nextP = curP + delta;
    if (nextP === 0) delete item.byPlayer[playerId];
    else item.byPlayer[playerId] = nextP;
    item.count = (item.count || 0) + delta;

    session.log.push({
      t: now,
      a: 'player',
      action: delta > 0 ? '+' : '-',
      playerId: playerId,
      playerName: pl.name,
      key: item.key,
      stationName: item.stationName,
      name: item.name,
      count: item.count
    });
    markPut(state, session);
    return item;
  }

  function playerTotals(session, now) {
    var players = (session.split && session.split.players) ? session.split.players : [];
    var map = {};
    var resPlayers = players.map(function (p) {
      var obj = { id: p.id, name: p.name, games: 0, amount: 0 };
      map[p.id] = obj;
      return obj;
    });

    var assignedGames = 0;
    var assignedAmount = 0;
    var totalGames = 0;

    var keys = Object.keys(session.items || {});
    for (var i = 0; i < keys.length; i++) {
      var it = session.items[keys[i]];
      totalGames += it.count || 0;
      if (it.byPlayer) {
        var pids = Object.keys(it.byPlayer);
        for (var j = 0; j < pids.length; j++) {
          var pid = pids[j];
          var g = it.byPlayer[pid] || 0;
          if (g > 0 && map[pid]) {
            var amt = round2(g * it.gamePrice);
            map[pid].games += g;
            map[pid].amount = round2(map[pid].amount + amt);
            assignedGames += g;
            assignedAmount = round2(assignedAmount + amt);
          }
        }
      }
    }

    var sessTot = session.status === 'completed' ? round2(session.total || 0) : sessionTotal(session, now);
    return {
      players: resPlayers,
      shared: {
        games: Math.max(0, totalGames - assignedGames),
        amount: round2(Math.max(0, sessTot - assignedAmount))
      }
    };
  }

  function removeItem(state, stationId, itemKey, now) {
    var session = activeSessionFor(state, stationId);
    if (!session || !session.items[itemKey]) throw new Error('Item not found');
    var rem = session.items[itemKey];
    delete session.items[itemKey];
    session.log.push({
      t: now,
      a: 'remove',
      key: itemKey,
      stationName: rem.stationName,
      name: rem.name
    });
    markPut(state, session);
    return rem;
  }

  function pauseAllTimers(session, now) {
    var keys = Object.keys(session.items || {});
    for (var i = 0; i < keys.length; i++) {
      var it = session.items[keys[i]];
      if (it.timer && it.timer.running) {
        it.timer.acc += Math.max(0, now - it.timer.since);
        it.timer.running = false;
        it.timer.since = null;
      }
    }
  }

  function moveSession(state, sessionId, toStationId, now) {
    var session = findSession(state, sessionId);
    if (!session || session.status !== 'active') throw new Error('Session is not active');
    var toSt = findStation(state.settings, toStationId);
    if (!toSt) throw new Error('Unknown station: ' + toStationId);
    if (session.stationId === toStationId) throw new Error('Already on that station');

    var fromId = session.stationId;
    var fromSt = findStation(state.settings, fromId);
    var fromName = fromSt ? fromSt.name : fromId;

    pauseAllTimers(session, now);

    var target = activeSessionFor(state, toStationId);

    if (!target || isEmptySession(target)) {
      if (target) {
        var tIdx = state.sessions.indexOf(target);
        if (tIdx >= 0) state.sessions.splice(tIdx, 1);
        markDel(state, target.id);
      }
      session.stationId = toStationId;
      if (!session.stationsUsed.some(function (u) { return u.id === toSt.id; })) {
        session.stationsUsed.push({ id: toSt.id, name: toSt.name });
      }
      session.log.push({
        t: now,
        a: 'move',
        fromId: fromId,
        fromName: fromName,
        toId: toSt.id,
        toName: toSt.name
      });
      markPut(state, session);
      if (state.settings.autoStart) {
        ensureActiveSession(state, fromId, now);
      }
      return { joined: false, session: session };
    }

    // Join into busy target
    pauseAllTimers(target, now);

    // Merge players by name first so byPlayer can be mapped
    var playerMap = {};
    if (session.split && session.split.players && session.split.players.length > 0) {
      if (!target.split) {
        target.split = { on: !!session.split.on, players: [] };
      } else if (session.split.on) {
        target.split.on = true;
      }
      for (var p = 0; p < session.split.players.length; p++) {
        var sp = session.split.players[p];
        var spLower = sp.name.toLowerCase();
        var match = null;
        for (var q = 0; q < target.split.players.length; q++) {
          if (target.split.players[q].name.toLowerCase() === spLower) {
            match = target.split.players[q];
            break;
          }
        }
        if (match) {
          playerMap[sp.id] = match.id;
        } else {
          var newId = sp.id;
          var usedIds = target.split.players.map(function (x) { return x.id; });
          if (usedIds.indexOf(newId) >= 0) {
            var maxN = 0;
            for (var u = 0; u < usedIds.length; u++) {
              var num = parseInt(usedIds[u].replace(/^p/, ''), 10);
              if (Number.isFinite(num) && num > maxN) maxN = num;
            }
            newId = 'p' + (maxN + 1);
          }
          target.split.players.push({ id: newId, name: sp.name });
          playerMap[sp.id] = newId;
        }
      }
    }

    var itemKeys = Object.keys(session.items || {});
    for (var i = 0; i < itemKeys.length; i++) {
      var src = session.items[itemKeys[i]];
      if (!isItemUsed(src)) continue;

      var dst = target.items[src.key];
      if (dst && dst.gamePrice === src.gamePrice && dst.timePrice === src.timePrice && dst.interval === src.interval && !!dst.billByMinute === !!src.billByMinute) {
        dst.count = (dst.count || 0) + (src.count || 0);
        dst.extras = (dst.extras || []).concat(clone(src.extras || []));
        dst.prepaid = (dst.prepaid || []).concat(clone(src.prepaid || []));
        if (src.byPlayer) {
          if (!dst.byPlayer) dst.byPlayer = {};
          var bpKeys = Object.keys(src.byPlayer);
          for (var b = 0; b < bpKeys.length; b++) {
            var oldPid = bpKeys[b];
            var mappedPid = playerMap[oldPid] || oldPid;
            dst.byPlayer[mappedPid] = (dst.byPlayer[mappedPid] || 0) + src.byPlayer[oldPid];
          }
        }
        dst.timer.acc = (dst.timer.acc || 0) + (src.timer ? src.timer.acc || 0 : 0);
        dst.timer.started = !!(dst.timer.started || (src.timer && src.timer.started));
        dst.timer.done = !!(dst.timer.done && (!src.timer || !src.timer.started || src.timer.done));
        if (src.limitMin > 0 && (!dst.limitMin || dst.limitMin === 0)) {
          dst.limitMin = src.limitMin;
        }
        dst.alerted = false;
      } else {
        var newKey = dst ? (src.key + '#' + session.id) : src.key;
        var copy = clone(src);
        copy.key = newKey;
        if (copy.byPlayer) {
          var remapped = {};
          var cKeys = Object.keys(copy.byPlayer);
          for (var c = 0; c < cKeys.length; c++) {
            var op = cKeys[c];
            var mp = playerMap[op] || op;
            remapped[mp] = (remapped[mp] || 0) + copy.byPlayer[op];
          }
          copy.byPlayer = remapped;
        }
        target.items[newKey] = copy;
      }
    }

    target.deposits = (target.deposits || []).concat(clone(session.deposits || [])).sort(function (a, b) {
      return a.t - b.t;
    });

    for (var su = 0; su < (session.stationsUsed || []).length; su++) {
      var uSt = session.stationsUsed[su];
      if (!target.stationsUsed.some(function (x) { return x.id === uSt.id; })) {
        target.stationsUsed.push(clone(uSt));
      }
    }

    target.startedAt = Math.min(target.startedAt, session.startedAt);
    target.log = (target.log || []).concat(clone(session.log || []));
    target.log.push({
      t: now,
      a: 'merge',
      fromId: fromId,
      fromName: fromName,
      toId: toSt.id,
      toName: toSt.name,
      mergedId: session.id
    });
    target.log.sort(function (a, b) { return a.t - b.t; });

    var sIdx = state.sessions.indexOf(session);
    if (sIdx >= 0) state.sessions.splice(sIdx, 1);
    markDel(state, session.id);
    markPut(state, target);

    if (state.settings.autoStart) {
      ensureActiveSession(state, fromId, now);
    }
    return { joined: true, session: target };
  }

  function receivableBalance(s) {
    if (!s || s.status !== 'completed' || s.paid) return 0;
    var depApplied = Math.min(s.deposit || 0, s.total || 0);
    return round2(Math.max(0, (s.total || 0) - depApplied));
  }

  function buildReceivables(sessions) {
    var map = {};
    var totalDue = 0;
    var count = 0;
    var list = Array.isArray(sessions) ? sessions : [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || s.status !== 'completed' || s.paid) continue;
      var due = receivableBalance(s);
      var total = round2(s.total || 0);
      var paid = round2(Math.min(s.deposit || 0, total));
      var name = (typeof s.customerName === 'string' && s.customerName.trim()) ? s.customerName.trim() : 'Unnamed';
      var key = name.toLowerCase();
      if (!map[key]) {
        map[key] = {
          key: key,
          name: name,
          phone: s.customerPhone || '',
          count: 0,
          total: 0,
          paid: 0,
          due: 0,
          latestAt: 0,
          sessionIds: []
        };
      }
      var rec = map[key];
      rec.count += 1;
      rec.total = round2(rec.total + total);
      rec.paid = round2(rec.paid + paid);
      rec.due = round2(rec.due + due);
      if (!rec.phone && s.customerPhone) rec.phone = s.customerPhone;
      if ((s.finishedAt || 0) > rec.latestAt) rec.latestAt = s.finishedAt || 0;
      rec.sessionIds.push(s.id);
      totalDue = round2(totalDue + due);
      count += 1;
    }
    var customers = Object.values(map).sort(function (a, b) {
      if (b.due !== a.due) return b.due - a.due;
      return (b.latestAt || 0) - (a.latestAt || 0);
    });
    return { totalDue: totalDue, count: count, customers: customers };
  }

  function normalizeCustomers(list) {
    if (!Array.isArray(list)) return [];
    var byKey = {};
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var name = '';
      var phone = '';
      var updatedAt = 0;
      if (typeof item === 'string') {
        name = item.trim();
      } else if (item && typeof item === 'object') {
        name = typeof item.name === 'string' ? item.name.trim() : '';
        phone = typeof item.phone === 'string' ? item.phone.trim() : '';
        updatedAt = (typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0) ? item.updatedAt : 0;
      }
      if (!name) continue;
      var key = name.toLowerCase();
      var prev = byKey[key];
      if (!prev) {
        byKey[key] = { name: name, phone: phone, updatedAt: updatedAt };
      } else {
        if (updatedAt >= prev.updatedAt) {
          prev.name = name;
          prev.updatedAt = updatedAt;
          if (phone) prev.phone = phone;
        } else if (!prev.phone && phone) {
          prev.phone = phone;
        }
      }
    }
    return Object.keys(byKey).map(function (k) { return byKey[k]; }).sort(function (a, b) {
      if ((b.updatedAt || 0) !== (a.updatedAt || 0)) return (b.updatedAt || 0) - (a.updatedAt || 0);
      return a.name.localeCompare(b.name);
    });
  }

  function rememberCustomer(settings, name, phone, now) {
    if (!settings || typeof settings !== 'object') return false;
    var cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) return false;
    var cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    var ts = (typeof now === 'number' && Number.isFinite(now)) ? now : Date.now();
    if (!Array.isArray(settings.customers)) settings.customers = [];
    var key = cleanName.toLowerCase();
    var existingIdx = -1;
    for (var i = 0; i < settings.customers.length; i++) {
      var c = settings.customers[i];
      if (c && typeof c.name === 'string' && c.name.trim().toLowerCase() === key) {
        existingIdx = i;
        break;
      }
    }
    if (existingIdx >= 0) {
      var prev = settings.customers[existingIdx];
      var mergedPhone = cleanPhone || (prev.phone || '');
      var mergedName = (cleanName === key && prev.name && prev.name !== key) ? prev.name : cleanName;
      var changed = prev.name !== mergedName || (prev.phone || '') !== mergedPhone || existingIdx !== 0;
      settings.customers.splice(existingIdx, 1);
      settings.customers.unshift({
        name: mergedName,
        phone: mergedPhone,
        updatedAt: Math.max(prev.updatedAt || 0, ts)
      });
      return changed;
    }
    settings.customers.unshift({
      name: cleanName,
      phone: cleanPhone,
      updatedAt: ts
    });
    return true;
  }

  function forgetCustomer(settings, nameOrKey) {
    if (!settings || !Array.isArray(settings.customers)) return false;
    var key = String(nameOrKey || '').trim().toLowerCase();
    if (!key) return false;
    var beforeLen = settings.customers.length;
    settings.customers = settings.customers.filter(function (c) {
      return !(c && typeof c.name === 'string' && c.name.trim().toLowerCase() === key);
    });
    return settings.customers.length !== beforeLen;
  }

  function syncSavedCustomers(settings, sessions, extraCustomers) {
    if (!settings || typeof settings !== 'object') return false;
    if (!Array.isArray(settings.customers)) settings.customers = [];
    var changed = false;
    var sessList = Array.isArray(sessions) ? sessions.slice().sort(function (a, b) {
      return (a.finishedAt || 0) - (b.finishedAt || 0);
    }) : [];
    for (var i = 0; i < sessList.length; i++) {
      var s = sessList[i];
      if (!s || s.status !== 'completed' || !s.customerName) continue;
      if (rememberCustomer(settings, s.customerName, s.customerPhone || '', s.finishedAt || s.startedAt || 0)) {
        changed = true;
      }
    }
    var extras = Array.isArray(extraCustomers) ? extraCustomers : [];
    for (var j = 0; j < extras.length; j++) {
      var ex = extras[j];
      if (!ex) continue;
      var exName = typeof ex === 'string' ? ex : ex.name;
      var exPhone = typeof ex === 'object' ? (ex.phone || '') : '';
      var exAt = typeof ex === 'object' && typeof ex.updatedAt === 'number' ? ex.updatedAt : 0;
      if (rememberCustomer(settings, exName, exPhone, exAt)) {
        changed = true;
      }
    }
    return changed;
  }

  function savedCustomers(settings, sessions, query) {
    var openByLower = {};
    var recSummary = buildReceivables(sessions);
    for (var r = 0; r < recSummary.customers.length; r++) {
      openByLower[recSummary.customers[r].key] = recSummary.customers[r].due;
    }

    var map = {};
    var savedList = (settings && Array.isArray(settings.customers)) ? settings.customers : [];
    for (var si = 0; si < savedList.length; si++) {
      var sc = savedList[si];
      if (!sc || typeof sc.name !== 'string' || !sc.name.trim()) continue;
      var sName = sc.name.trim();
      var sKey = sName.toLowerCase();
      map[sKey] = {
        key: sKey,
        name: sName,
        phone: typeof sc.phone === 'string' ? sc.phone.trim() : '',
        openDue: openByLower[sKey] || 0,
        lastAt: sc.updatedAt || 0,
        saved: true
      };
    }

    var sessList = Array.isArray(sessions) ? sessions : [];
    for (var i = 0; i < sessList.length; i++) {
      var s = sessList[i];
      if (!s || s.status !== 'completed' || typeof s.customerName !== 'string' || !s.customerName.trim()) continue;
      var name = s.customerName.trim();
      var key = name.toLowerCase();
      var ts = s.finishedAt || s.startedAt || 0;
      var ph = typeof s.customerPhone === 'string' ? s.customerPhone.trim() : '';
      if (!map[key]) {
        map[key] = {
          key: key,
          name: name,
          phone: ph,
          openDue: openByLower[key] || 0,
          lastAt: ts,
          saved: false
        };
      } else {
        if (ts > map[key].lastAt) {
          map[key].lastAt = ts;
          map[key].name = name;
        }
        if (!map[key].phone && ph) map[key].phone = ph;
      }
    }

    var out = Object.keys(map).map(function (k) { return map[k]; });
    var q = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (q) {
      out = out.filter(function (c) {
        return c.key.indexOf(q) >= 0 || (c.phone && c.phone.toLowerCase().indexOf(q) >= 0);
      });
    }
    out.sort(function (a, b) {
      if (q) {
        var aStarts = a.key.indexOf(q) === 0 ? 1 : 0;
        var bStarts = b.key.indexOf(q) === 0 ? 1 : 0;
        if (bStarts !== aStarts) return bStarts - aStarts;
      }
      if ((b.lastAt || 0) !== (a.lastAt || 0)) return (b.lastAt || 0) - (a.lastAt || 0);
      if (b.openDue !== a.openDue) return b.openDue - a.openDue;
      return a.name.localeCompare(b.name);
    });
    return out;
  }

  function recentCustomers(sessions, limit, settings) {
    var maxItems = (limit === 0 || limit === null) ? Infinity : (limit || 6);
    var openByLower = {};
    var phoneByLower = {};
    var recSummary = buildReceivables(sessions);
    for (var r = 0; r < recSummary.customers.length; r++) {
      openByLower[recSummary.customers[r].key] = recSummary.customers[r].due;
      if (recSummary.customers[r].phone) phoneByLower[recSummary.customers[r].key] = recSummary.customers[r].phone;
    }
    var savedList = (settings && Array.isArray(settings.customers)) ? settings.customers : [];
    for (var sl = 0; sl < savedList.length; sl++) {
      var sc = savedList[sl];
      if (sc && typeof sc.name === 'string' && sc.name.trim()) {
        var sk = sc.name.trim().toLowerCase();
        if (sc.phone && !phoneByLower[sk]) phoneByLower[sk] = sc.phone.trim();
      }
    }
    var list = (Array.isArray(sessions) ? sessions : []).filter(function (s) {
      return s && s.status === 'completed' && typeof s.customerName === 'string' && s.customerName.trim();
    }).slice().sort(function (a, b) {
      return (b.finishedAt || 0) - (a.finishedAt || 0);
    });
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var name = list[i].customerName.trim();
      var lower = name.toLowerCase();
      var ph = list[i].customerPhone || '';
      if (ph && !phoneByLower[lower]) phoneByLower[lower] = ph;
      if (!seen[lower] && out.length < maxItems) {
        var entry = {
          name: name,
          phone: ph || phoneByLower[lower] || '',
          openDue: openByLower[lower] || 0
        };
        seen[lower] = entry;
        out.push(entry);
      } else if (seen[lower] && !seen[lower].phone && ph) {
        seen[lower].phone = ph;
      }
    }
    for (var j = 0; j < savedList.length && out.length < maxItems; j++) {
      var sc2 = savedList[j];
      if (!sc2 || typeof sc2.name !== 'string' || !sc2.name.trim()) continue;
      var sName = sc2.name.trim();
      var sLower = sName.toLowerCase();
      if (!seen[sLower]) {
        var sEntry = {
          name: sName,
          phone: (sc2.phone || phoneByLower[sLower] || ''),
          openDue: openByLower[sLower] || 0
        };
        seen[sLower] = sEntry;
        out.push(sEntry);
      }
    }
    return out;
  }

  function recentCustomerNames(sessions, limit, settings) {
    return recentCustomers(sessions, limit, settings).map(function (c) { return c.name; });
  }

  function finishSession(state, stationId, paid, now, walletId, walletName, customerName, customerPhone) {
    var session = activeSessionFor(state, stationId);
    if (!session) throw new Error('No active session on station');

    var keys = Object.keys(session.items || {});
    var anyUsed = false;
    for (var i = 0; i < keys.length; i++) {
      var it = session.items[keys[i]];
      if (it.timer && it.timer.started) {
        if (it.timer.running) {
          it.timer.acc += Math.max(0, now - it.timer.since);
        }
        it.timer.running = false;
        it.timer.since = null;
        it.timer.done = true;
      }
      if (isItemUsed(it)) anyUsed = true;
    }

    if (!anyUsed) {
      var idx = state.sessions.indexOf(session);
      if (idx >= 0) state.sessions.splice(idx, 1);
      markDel(state, session.id);
      var refundEmpty = depositTotal(session);
      if (state.settings.autoStart) {
        ensureActiveSession(state, stationId, now);
      }
      return { discarded: true, refund: refundEmpty };
    }

    var total = sessionTotal(session, now);
    var deposit = depositTotal(session);
    var refund = round2(Math.max(0, deposit - total));
    var isPaid = deposit >= total ? true : !!paid;
    var cleanCustomer = typeof customerName === 'string' ? customerName.trim() : '';
    var cleanPhone = typeof customerPhone === 'string' ? customerPhone.trim() : '';
    if (!isPaid && !cleanCustomer) {
      throw new Error('Customer name is required for unpaid sessions');
    }

    var resolvedWallet = isPaid ? resolveWallet(state.settings, walletId) : null;
    var finalWalletId = isPaid ? (walletId || (state.settings && state.settings.erp && state.settings.erp.walletId) || (resolvedWallet ? resolvedWallet.id : '')) : '';
    var finalWalletName = isPaid ? (walletName || (resolvedWallet ? resolvedWallet.name : '')) : '';

    session.status = 'completed';
    session.finishedAt = now;
    session.total = total;
    session.deposit = deposit;
    session.refund = refund;
    session.paid = isPaid;
    session.paidAt = isPaid ? now : null;
    if (cleanCustomer) session.customerName = cleanCustomer;
    else delete session.customerName;
    if (cleanPhone) session.customerPhone = cleanPhone;
    else delete session.customerPhone;
    if (cleanCustomer) {
      rememberCustomer(state.settings, cleanCustomer, cleanPhone, now);
    }
    if (finalWalletId) session.walletId = finalWalletId;
    else delete session.walletId;
    if (finalWalletName) session.walletName = finalWalletName;
    else delete session.walletName;
    var endLog = {
      t: now,
      a: 'end',
      total: total,
      deposit: deposit,
      refund: refund,
      paid: isPaid,
      walletId: finalWalletId,
      walletName: finalWalletName
    };
    if (cleanCustomer) endLog.customerName = cleanCustomer;
    if (cleanPhone) endLog.customerPhone = cleanPhone;
    session.log.push(endLog);
    markPut(state, session);

    if (state.settings.autoStart) {
      ensureActiveSession(state, stationId, now);
    }
    return { discarded: false, session: session, refund: refund };
  }

  function setPaid(state, sessionId, paid, now, walletId, customerName, customerPhone) {
    var session = findSession(state, sessionId);
    if (!session || session.status !== 'completed') {
      throw new Error('Only completed sessions can be updated');
    }
    var next = !!paid;
    var prevCust = typeof session.customerName === 'string' ? session.customerName.trim() : '';
    var nextCust = customerName !== undefined ? String(customerName || '').trim() : prevCust;
    var prevPhone = typeof session.customerPhone === 'string' ? session.customerPhone.trim() : '';
    var nextPhone = customerPhone !== undefined ? String(customerPhone || '').trim() : prevPhone;
    if (!next && !nextCust) {
      throw new Error('Customer name is required for unpaid sessions');
    }

    var resolvedW = next ? resolveWallet(state.settings, walletId || session.walletId) : null;
    var nextWId = next ? (walletId || session.walletId || (resolvedW ? resolvedW.id : '')) : '';
    var nextWName = next && resolvedW ? resolvedW.name : '';
    if (!!session.paid === next && (!next || (session.walletId || '') === nextWId) && nextCust === prevCust && nextPhone === prevPhone) return session;

    var before = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid,
      walletName: session.walletName || '',
      customerName: prevCust,
      customerPhone: prevPhone
    };
    var changes = [];
    if (!!session.paid !== next) {
      changes.push({ field: 'paid', from: before.paid, to: next });
    }
    if (next && nextWName && nextWName !== before.walletName) {
      changes.push({ field: 'wallet', from: before.walletName || 'None', to: nextWName });
    }
    if (nextCust !== prevCust) {
      changes.push({ field: 'customer', from: prevCust || 'None', to: nextCust || 'None' });
    }
    if (nextPhone !== prevPhone) {
      changes.push({ field: 'phone', from: prevPhone || 'None', to: nextPhone || 'None' });
    }

    session.paid = next;
    session.paidAt = next ? now : null;
    if (nextCust) session.customerName = nextCust;
    else delete session.customerName;
    if (nextPhone) session.customerPhone = nextPhone;
    else delete session.customerPhone;
    if (nextCust) {
      rememberCustomer(state.settings, nextCust, nextPhone, now);
    }
    if (next && nextWId) {
      session.walletId = nextWId;
      session.walletName = nextWName;
    } else if (!next) {
      delete session.walletId;
      delete session.walletName;
    }
    var after = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid,
      walletName: session.walletName || '',
      customerName: session.customerName || '',
      customerPhone: session.customerPhone || ''
    };

    session.audit.push({
      t: now,
      reason: next ? ('Marked as paid' + (nextWName ? (' (' + nextWName + ')') : '')) : ('Marked as unpaid' + (nextCust ? (' (' + nextCust + ')') : '')),
      before: before,
      after: after,
      changes: changes
    });
    markPut(state, session);
    return session;
  }

  function payReceivable(state, sessionId, amount, now, walletId) {
    var session = findSession(state, sessionId);
    if (!session || session.status !== 'completed') {
      throw new Error('Only completed sessions can be updated');
    }
    if (session.paid) {
      throw new Error('Receivable is already settled');
    }
    var amt = round2(Number(amount));
    if (amount === '' || amount === null || amount === undefined || typeof amount === 'boolean' || !Number.isFinite(amt) || amt <= 0) {
      throw new RangeError('Enter a positive payment amount');
    }
    var rem = receivableBalance(session);
    if (amt > rem + 0.001) {
      throw new RangeError('Amount exceeds remaining balance (' + rem + ')');
    }
    var payAmt = Math.min(amt, rem);
    var w = resolveWallet(state.settings, walletId || session.walletId);
    var wId = w ? w.id : '';
    var wName = w ? w.name : '';

    var before = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid
    };

    session.deposits.push({
      t: now,
      amount: payAmt,
      receivable: true,
      walletId: wId,
      walletName: wName
    });
    session.deposit = depositTotal(session);
    var newRem = round2(Math.max(0, (session.total || 0) - Math.min(session.deposit || 0, session.total || 0)));
    var changes = [
      { field: 'deposit', from: before.deposit, to: session.deposit }
    ];
    if (wName) {
      changes.push({ field: 'payment', from: 0, to: payAmt + ' (' + wName + ')' });
    }
    if (newRem <= 0) {
      session.paid = true;
      session.paidAt = now;
      if (wId) session.walletId = wId;
      if (wName) session.walletName = wName;
      changes.push({ field: 'paid', from: false, to: true });
    }
    session.log.push({
      t: now,
      a: 'receivable-pay',
      amount: payAmt,
      walletId: wId,
      walletName: wName,
      remaining: newRem
    });
    var after = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid
    };
    session.audit.push({
      t: now,
      reason: newRem <= 0
        ? ('Receivable settled' + (wName ? (' (' + wName + ')') : ''))
        : ('Receivable partial payment ' + payAmt + (wName ? (' (' + wName + ')') : '')),
      before: before,
      after: after,
      changes: changes
    });
    markPut(state, session);
    return {
      session: session,
      paidAmount: payAmt,
      remaining: newRem,
      settled: !!session.paid
    };
  }

  function correctSession(state, sessionId, changes, reason, now) {
    var session = findSession(state, sessionId);
    if (!session || session.status !== 'completed') {
      throw new Error('Only completed sessions can be corrected');
    }
    var cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw new Error('Reason is required');
    }
    if (!changes || typeof changes !== 'object') {
      throw new Error('Nothing was changed');
    }

    var targetPaid = changes.paid !== undefined ? !!changes.paid : !!session.paid;
    var targetCustomer = changes.customerName !== undefined
      ? String(changes.customerName || '').trim()
      : String(session.customerName || '').trim();
    if (!targetPaid && !targetCustomer) {
      throw new Error('Customer name is required for unpaid sessions');
    }

    var before = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid
    };
    var diffs = [];

    if (changes.items && typeof changes.items === 'object') {
      var itemKeys = Object.keys(changes.items);
      for (var i = 0; i < itemKeys.length; i++) {
        var key = itemKeys[i];
        var it = session.items[key];
        if (!it) continue;
        var ch = changes.items[key];
        if (!ch || typeof ch !== 'object') continue;

        if (ch.count !== undefined) {
          var c = Number(ch.count);
          if (!Number.isFinite(c) || !Number.isInteger(c) || c < 0) {
            throw new RangeError('Counts must be whole numbers 0 or more');
          }
          if (c !== (it.count || 0)) {
            diffs.push({ field: it.stationName + ' · ' + it.name + ' games', from: it.count || 0, to: c });
            it.count = c;
          }
        }

        if (ch.byPlayer && typeof ch.byPlayer === 'object') {
          if (!it.byPlayer) it.byPlayer = {};
          var pids = Object.keys(ch.byPlayer);
          var playerSum = 0;
          var anyPlayerChanged = false;
          for (var p = 0; p < pids.length; p++) {
            var pid = pids[p];
            var pc = Number(ch.byPlayer[pid]);
            if (!Number.isFinite(pc) || !Number.isInteger(pc) || pc < 0) {
              throw new RangeError('Player counts must be whole numbers 0 or more');
            }
            var prevP = it.byPlayer[pid] || 0;
            if (pc !== prevP) {
              anyPlayerChanged = true;
              var pName = pid;
              if (session.split && session.split.players) {
                for (var q = 0; q < session.split.players.length; q++) {
                  if (session.split.players[q].id === pid) { pName = session.split.players[q].name; break; }
                }
              }
              diffs.push({ field: it.stationName + ' · ' + pName + ' games', from: prevP, to: pc });
              if (pc === 0) delete it.byPlayer[pid];
              else it.byPlayer[pid] = pc;
            }
          }
          if (anyPlayerChanged && ch.count === undefined) {
            var allPids = Object.keys(it.byPlayer);
            for (var k = 0; k < allPids.length; k++) playerSum += it.byPlayer[allPids[k]] || 0;
            if (playerSum > it.count) it.count = playerSum;
          }
        }

        if (ch.minutes !== undefined) {
          var m = Number(ch.minutes);
          if (!Number.isFinite(m) || m < 0) {
            throw new RangeError('Minutes must be 0 or more');
          }
          var prevMin = round2(itemMs(it, now) / 60000);
          if (Math.abs(m - prevMin) > 0.001) {
            diffs.push({ field: it.stationName + ' · ' + it.name + ' min', from: prevMin, to: round2(m) });
            it.timer = { acc: Math.round(m * 60000), since: null, running: false, started: m > 0, done: m > 0 };
          }
        }

        if (ch.billByMinute !== undefined) {
          var bm = !!ch.billByMinute;
          if (bm !== !!it.billByMinute) {
            diffs.push({ field: it.stationName + ' · ' + it.name + ' billing', from: it.billByMinute ? 'exact min' : 'block', to: bm ? 'exact min' : 'block' });
            it.billByMinute = bm;
          }
        }

        if (ch.extra !== undefined) {
          var ex = round2(Number(ch.extra));
          if (!Number.isFinite(Number(ch.extra)) || ex < 0) {
            throw new RangeError('Extra birr must be 0 or more');
          }
          var prevEx = round2((it.extras || []).reduce(function (s, e) { return s + e.amount; }, 0));
          if (ex !== prevEx) {
            diffs.push({ field: it.stationName + ' · ' + it.name + ' extra', from: prevEx, to: ex });
            it.extras = ex > 0 ? [{ t: now, amount: ex, kind: 'money', adjust: true }] : [];
          }
        }
      }
    }

    if (changes.deposit !== undefined) {
      var dep = round2(Number(changes.deposit));
      if (!Number.isFinite(Number(changes.deposit)) || dep < 0) {
        throw new RangeError('Deposit must be 0 or more');
      }
      if (dep !== round2(session.deposit || 0)) {
        diffs.push({ field: 'deposit', from: round2(session.deposit || 0), to: dep });
        var depDiff = round2(dep - depositTotal(session));
        if (depDiff !== 0) {
          session.deposits.push({ t: now, amount: depDiff, adjust: true });
        }
        session.deposit = dep;
      }
    }

    if (changes.paid !== undefined) {
      var np = !!changes.paid;
      if (np !== !!session.paid) {
        diffs.push({ field: 'paid', from: !!session.paid, to: np });
        session.paid = np;
        session.paidAt = np ? (session.paidAt || now) : null;
        if (!np) {
          delete session.walletId;
          delete session.walletName;
        }
      }
    }

    if (changes.customerName !== undefined) {
      var nextCustCorr = String(changes.customerName || '').trim();
      var prevCustCorr = session.customerName || '';
      if (nextCustCorr !== prevCustCorr) {
        diffs.push({ field: 'customer', from: prevCustCorr || 'None', to: nextCustCorr || 'None' });
        if (nextCustCorr) session.customerName = nextCustCorr;
        else delete session.customerName;
      }
    }

    if (changes.customerPhone !== undefined) {
      var nextPhoneCorr = String(changes.customerPhone || '').trim();
      var prevPhoneCorr = session.customerPhone || '';
      if (nextPhoneCorr !== prevPhoneCorr) {
        diffs.push({ field: 'phone', from: prevPhoneCorr || 'None', to: nextPhoneCorr || 'None' });
        if (nextPhoneCorr) session.customerPhone = nextPhoneCorr;
        else delete session.customerPhone;
      }
    }

    if (changes.walletId !== undefined && session.paid) {
      var nextW = resolveWallet(state.settings, changes.walletId);
      var prevWId = session.walletId || '';
      var prevWName = session.walletName || '';
      if (nextW && nextW.id !== prevWId) {
        diffs.push({ field: 'wallet', from: prevWName || prevWId || 'None', to: nextW.name });
        session.walletId = nextW.id;
        session.walletName = nextW.name;
      }
    }

    if (diffs.length === 0) {
      throw new Error('Nothing was changed');
    }

    session.total = sessionTotal(session, now);
    session.refund = round2(Math.max(0, session.deposit - session.total));

    var after = {
      total: session.total,
      deposit: session.deposit,
      refund: session.refund,
      paid: !!session.paid
    };

    session.audit.push({
      t: now,
      reason: cleanReason,
      before: before,
      after: after,
      changes: diffs
    });
    if (session.customerName) {
      rememberCustomer(state.settings, session.customerName, session.customerPhone || '', now);
    }
    markPut(state, session);
    return session;
  }

  function dueAlerts(state, now) {
    var list = [];
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (s.status !== 'active') continue;
      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        if (it.timer && it.timer.running && !it.alerted && timeUp(it, now)) {
          list.push({
            session: s,
            item: it,
            stationName: it.stationName,
            minutes: alertMin(it)
          });
        }
      }
    }
    return list;
  }

  function alarmItems(session, now) {
    if (!session || session.status !== 'active') return [];
    var out = [];
    var keys = Object.keys(session.items || {});
    for (var i = 0; i < keys.length; i++) {
      var it = session.items[keys[i]];
      if (it.timer && it.timer.running && timeUp(it, now)) {
        out.push(it);
      }
    }
    return out;
  }

  function sessionAlarm(session, now) {
    return alarmItems(session, now).length > 0;
  }

  function logText(e) {
    if (!e) return '';
    var prefix = (e.stationName && e.name) ? (e.stationName + ' \u00b7 ' + e.name) : '';
    switch (e.a) {
      case 'start': return 'Started session on ' + (e.stationName || e.stationId || '');
      case '+': return prefix + ' +1 \u2192 ' + e.count;
      case '-': return prefix + ' \u22121 \u2192 ' + e.count;
      case 'mode': return prefix + ' switched to ' + (e.mode === 'time' ? 'timed billing' : 'per-game billing');
      case 'bill-min': return prefix + (e.on ? ' switched to exact-minute billing' : ' switched to block billing');
      case 'timer':
        if (e.action === 'start') return prefix + ' timer started' + (e.backMin ? ' (' + e.backMin + ' min ago)' : '');
        if (e.action === 'pause') return prefix + ' paused' + (e.reason ? ' (' + e.reason + ')' : '');
        if (e.action === 'resume') return prefix + ' resumed';
        if (e.action === 'finish') return prefix + ' timer finished' + (e.billByMinute ? ' (exact min)' : '');
        if (e.action === 'log') return prefix + ' logged ' + e.minutes + ' min' + (e.billByMinute ? ' (exact min)' : '');
        if (e.action === 'adjust') return prefix + ' time adjusted ' + (e.deltaMin > 0 ? '+' : '') + e.deltaMin + ' min';
        return prefix + ' timer updated';
      case 'extra': return prefix + ' +' + e.amount + ' extra birr';
      case 'extra-undo': return prefix + ' removed ' + e.amount + ' extra birr';
      case 'prepay': return prefix + ': pay for ' + e.amount + ' = ' + formatMinutesText(e.paidMin);
      case 'prepay-paid': return prefix + ': marked ' + e.amount + ' as paid';
      case 'prepay-undo': return prefix + ': removed pay for ' + e.amount;
      case 'deposit': return 'Deposit +' + e.amount;
      case 'deposit-set': return 'Deposit set to ' + e.total;
      case 'deposit-undo': return 'Removed deposit ' + e.amount;
      case 'split': return e.on ? 'Loser pays turned on' : 'Loser pays turned off';
      case 'player':
        if (e.action === 'add') return 'Added player ' + e.name;
        if (e.action === 'rename') return 'Renamed player to ' + e.name;
        if (e.action === 'remove') return 'Removed player ' + e.name;
        if (e.action === '+') return prefix + ' (' + e.playerName + ') +1 \u2192 ' + e.count;
        if (e.action === '-') return prefix + ' (' + e.playerName + ') \u22121 \u2192 ' + e.count;
        return 'Player updated';
      case 'remove': return 'Removed ' + prefix;
      case 'move': return 'Moved ' + e.fromName + ' \u2192 ' + e.toName;
      case 'merge': return 'Joined ' + e.fromName + ' into ' + e.toName;
      case 'receivable-pay': return 'Receivable payment ' + e.amount + (e.walletName ? (' (' + e.walletName + ')') : '') + (e.remaining > 0 ? (' \u00b7 left ' + e.remaining) : ' \u00b7 settled');
      case 'end': return 'Session finished (' + (e.paid ? ('Paid' + (e.walletName ? (' \u00b7 ' + e.walletName) : '')) : ('Receivable' + (e.customerName ? (' \u00b7 ' + e.customerName) : ''))) + ', total ' + e.total + ')';
      default: return String(e.a || 'Change');
    }
  }

  function dayStartMs(dateStr) {
    var parts = String(dateStr).split('-');
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10) - 1;
    var d = parseInt(parts[2], 10);
    return new Date(y, m, d, 0, 0, 0, 0).getTime();
  }

  function formatDateInput(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function reportRange(kind, dateStr, fromStr, toStr, now) {
    var refStr = dateStr || formatDateInput(now);
    var ref = new Date(dayStartMs(refStr));
    if (kind === 'day') {
      var s = ref.getTime();
      var e = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1).getTime();
      return { startMs: s, endMs: e };
    }
    if (kind === 'week') {
      // Monday-start week
      var dow = ref.getDay(); // 0=Sun..6=Sat
      var diffToMon = dow === 0 ? -6 : 1 - dow;
      var mon = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + diffToMon);
      var nextMon = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7);
      return { startMs: mon.getTime(), endMs: nextMon.getTime() };
    }
    if (kind === 'month') {
      var ms0 = new Date(ref.getFullYear(), ref.getMonth(), 1).getTime();
      var ms1 = new Date(ref.getFullYear(), ref.getMonth() + 1, 1).getTime();
      return { startMs: ms0, endMs: ms1 };
    }
    if (kind === 'custom') {
      var f = dayStartMs(fromStr || refStr);
      var tDate = new Date(dayStartMs(toStr || refStr));
      var tEnd = new Date(tDate.getFullYear(), tDate.getMonth(), tDate.getDate() + 1).getTime();
      if (tEnd < f) {
        var tmp = f;
        f = dayStartMs(toStr || refStr);
        var t2 = new Date(tmp);
        tEnd = new Date(t2.getFullYear(), t2.getMonth(), t2.getDate() + 1).getTime();
      }
      return { startMs: f, endMs: tEnd };
    }
    return reportRange('day', refStr, null, null, now);
  }

  function buildReport(sessions, startMs, endMs, settings) {
    var collected = 0;
    var unpaid = 0;
    var depositsOnUnpaid = 0;
    var count = 0;
    var paidCount = 0;
    var unpaidCount = 0;

    var games = {
      fc: { games: 0, minutes: 0 },
      gta: { games: 0, minutes: 0 },
      car: { games: 0, minutes: 0 },
      vr: { games: 0 }
    };

    var stationMap = {};
    var gameMap = {};
    var walletMap = {};
    var customerMap = {};

    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      if (s.status !== 'completed') continue;
      if (!s.finishedAt || s.finishedAt < startMs || s.finishedAt >= endMs) continue;

      count++;
      if (s.paid) {
        paidCount++;
        collected = round2(collected + (s.total || 0));
        if ((s.total || 0) > 0) {
          var wKey = s.walletId || 'unspecified';
          var wResolved = (settings && s.walletId) ? resolveWallet(settings, s.walletId) : null;
          var wName = s.walletName || (wResolved ? wResolved.name : (s.walletId || 'Cash'));
          if (!walletMap[wKey]) walletMap[wKey] = { id: wKey, name: wName, amount: 0 };
          walletMap[wKey].amount = round2(walletMap[wKey].amount + (s.total || 0));
        }
      } else {
        unpaidCount++;
        var depApplied = Math.min(s.deposit || 0, s.total || 0);
        var remDue = round2(Math.max(0, (s.total || 0) - depApplied));
        unpaid = round2(unpaid + remDue);
        depositsOnUnpaid = round2(depositsOnUnpaid + (s.deposit || 0));
        if (remDue > 0) {
          var cName = (typeof s.customerName === 'string' && s.customerName.trim()) ? s.customerName.trim() : 'Unnamed';
          var cKey = cName.toLowerCase();
          if (!customerMap[cKey]) customerMap[cKey] = { id: cKey, name: cName, amount: 0 };
          customerMap[cKey].amount = round2(customerMap[cKey].amount + remDue);
        }
      }

      var keys = Object.keys(s.items || {});
      for (var j = 0; j < keys.length; j++) {
        var it = s.items[keys[j]];
        var ch = itemCharge(it, s.finishedAt);
        var minPlayed = it.timer && it.timer.started ? Math.round(ch.ms / 60000) : 0;

        if (it.type === 'fc') {
          games.fc.games += ch.games;
          games.fc.minutes += minPlayed;
        } else if (it.type === 'gta') {
          games.gta.games += ch.games;
          games.gta.minutes += minPlayed;
        } else if (it.type === 'car') {
          games.car.games += ch.games;
          games.car.minutes += minPlayed;
        } else if (it.type === 'vr') {
          games.vr.games += ch.games;
        }

        if (s.paid && ch.total > 0) {
          var stId = it.stationId || s.stationId;
          var stName = it.stationName || stId;
          if (!stationMap[stId]) stationMap[stId] = { id: stId, name: stName, amount: 0 };
          stationMap[stId].amount = round2(stationMap[stId].amount + ch.total);

          var gKey = it.actId || it.name;
          if (!gameMap[gKey]) gameMap[gKey] = { id: gKey, name: it.name, amount: 0 };
          gameMap[gKey].amount = round2(gameMap[gKey].amount + ch.total);
        }
      }
    }

    var byStation = Object.values(stationMap).sort(function (a, b) { return b.amount - a.amount; });
    var byGame = Object.values(gameMap).sort(function (a, b) { return b.amount - a.amount; });
    var byWallet = Object.values(walletMap).sort(function (a, b) { return b.amount - a.amount; });
    var byCustomer = Object.values(customerMap).sort(function (a, b) { return b.amount - a.amount; });

    return {
      collected: collected,
      unpaid: unpaid,
      depositsOnUnpaid: depositsOnUnpaid,
      count: count,
      paidCount: paidCount,
      unpaidCount: unpaidCount,
      games: games,
      byStation: byStation,
      byGame: byGame,
      byWallet: byWallet,
      byCustomer: byCustomer
    };
  }

  function erpTarget(s) {
    if (!s || s.status !== 'completed') return 0;
    return round2(s.paid ? (s.total || 0) : Math.min(s.deposit || 0, s.total || 0));
  }

  function erpSent(s) {
    return round2((s && s.erp && typeof s.erp.sent === 'number') ? s.erp.sent : 0);
  }

  function erpDelta(s) {
    return round2(erpTarget(s) - erpSent(s));
  }

  function erpEligible(s, cfg) {
    var since = cfg && typeof cfg.since === 'number' ? cfg.since : 0;
    return !!(s && s.status === 'completed' && (s.total || 0) > 0 && (s.finishedAt || 0) >= since);
  }

  function erpReceivableSig(s) {
    if (!s || s.status !== 'completed' || (s.total || 0) <= 0) return '';
    var hadRec = !!(s.erp && s.erp.recSig);
    if (s.paid && !hadRec) return '';
    var total = round2(s.total || 0);
    var paidAmt = s.paid ? total : round2(Math.min(s.deposit || 0, total));
    var stStr = s.paid ? 'PAID' : (paidAmt > 0 ? 'PARTIAL' : 'UNPAID');
    return [stStr, total, paidAmt, s.customerName || '', s.customerPhone || '', s.walletId || ''].join('|');
  }

  function erpPendingReceivables(sessions, cfg) {
    return sessions
      .filter(function (s) {
        if (!erpEligible(s, cfg)) return false;
        var sig = erpReceivableSig(s);
        return !!(sig && (!s.erp || s.erp.recSig !== sig));
      })
      .sort(function (a, b) { return (a.finishedAt || 0) - (b.finishedAt || 0); });
  }

  function erpPending(sessions, cfg) {
    return sessions
      .filter(function (s) { return erpEligible(s, cfg) && erpDelta(s) > 0; })
      .sort(function (a, b) { return (a.finishedAt || 0) - (b.finishedAt || 0); });
  }

  function erpIssues(sessions, cfg) {
    return sessions
      .filter(function (s) { return erpEligible(s, cfg) && erpDelta(s) < 0; })
      .sort(function (a, b) { return (a.finishedAt || 0) - (b.finishedAt || 0); });
  }

  function exportBackup(state, now) {
    return {
      app: 'PlusZone Game Counter',
      version: 1,
      exportedAt: now,
      settings: clone(state.settings),
      sessions: clone(state.sessions)
    };
  }

  function validateBackup(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid backup file');
    }
    if (data.app !== 'PlusZone Game Counter') {
      throw new Error('Not a PlusZone Game Counter backup');
    }
    if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) {
      throw new Error('Backup is missing settings');
    }
    if (!Array.isArray(data.sessions)) {
      throw new Error('Backup is missing sessions');
    }

    var seenIds = {};
    var activeStations = {};
    var cleanSessions = [];

    for (var i = 0; i < data.sessions.length; i++) {
      var s = data.sessions[i];
      if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id.trim()) {
        throw new Error('Backup has a session without an id');
      }
      if (seenIds[s.id]) {
        throw new Error('Duplicate session id in backup: ' + s.id);
      }
      seenIds[s.id] = true;

      if (s.status !== 'active' && s.status !== 'completed') {
        throw new Error('Invalid session status in backup: ' + s.id);
      }
      if (!s.items || typeof s.items !== 'object' || Array.isArray(s.items)) {
        throw new Error('Session missing items: ' + s.id);
      }
      if (!Array.isArray(s.log)) {
        throw new Error('Session missing log: ' + s.id);
      }
      if (s.status === 'active') {
        if (!s.stationId) throw new Error('Active session missing stationId: ' + s.id);
        if (activeStations[s.stationId]) {
          throw new Error('More than one active session on station ' + s.stationId);
        }
        activeStations[s.stationId] = true;
      }

      var copy = normalizeSession(s);
      if (!Array.isArray(s.audit)) copy.audit = [];
      cleanSessions.push(copy);
    }

    return {
      settings: mergeSettings(data.settings),
      sessions: cleanSessions
    };
  }

  function sessionSummaryText(s, now) {
    var parts = [];
    var keys = Object.keys(s.items || {});
    for (var i = 0; i < keys.length; i++) {
      var it = s.items[keys[i]];
      if (!isItemUsed(it)) continue;
      var ch = itemCharge(it, now || s.finishedAt || s.startedAt);
      var label = it.name.replace(' Multiplayer', '').replace(' Single Player', '').replace(' Games', '');
      var pieces = [];
      if (ch.games > 0) pieces.push(String(ch.games));
      if (it.timer && it.timer.started) {
        var mins = Math.round(ch.ms / 60000);
        if (mins >= 60) {
          var h = Math.floor(mins / 60);
          var rm = mins % 60;
          pieces.push(rm > 0 ? (h + 'h ' + rm + 'm') : (h + 'h'));
        } else {
          pieces.push(mins + 'm');
        }
      }
      if (pieces.length === 0 && ch.extraAmount > 0) pieces.push('+' + ch.extraAmount);
      if (pieces.length === 0 && ch.prepaidAmount > 0) pieces.push('pay for ' + ch.prepaidAmount);
      parts.push(label + ' ' + pieces.join(' + '));
    }
    return parts.join(' \u00b7 ');
  }

  return {
    SETTINGS_LAYOUT: SETTINGS_LAYOUT,
    round2: round2,
    clone: clone,
    dateKey: dateKey,
    formatMoney: formatMoney,
    formatClock: formatClock,
    formatMinutesText: formatMinutesText,
    formatDateInput: formatDateInput,
    defaultStations: defaultStations,
    defaultSettings: defaultSettings,
    defaultWallets: defaultWallets,
    availableWallets: availableWallets,
    resolveWallet: resolveWallet,
    validActivity: validActivity,
    validStation: validStation,
    mergeSettings: mergeSettings,
    findStation: findStation,
    findActivity: findActivity,
    createState: createState,
    markPut: markPut,
    markDel: markDel,
    takeDirty: takeDirty,
    findSession: findSession,
    activeSessionFor: activeSessionFor,
    nextSessionId: nextSessionId,
    isItemUsed: isItemUsed,
    isEmptySession: isEmptySession,
    ensureActiveSession: ensureActiveSession,
    ensureActiveSessions: ensureActiveSessions,
    defaultModeFor: defaultModeFor,
    ensureItem: ensureItem,
    itemMs: itemMs,
    timerStatus: timerStatus,
    prepaidTotal: prepaidTotal,
    prepaidMs: prepaidMs,
    alertMs: alertMs,
    alertMin: alertMin,
    timeUp: timeUp,
    itemCharge: itemCharge,
    sessionTotal: sessionTotal,
    depositTotal: depositTotal,
    balance: balance,
    isEarlierLine: isEarlierLine,
    adjustCount: adjustCount,
    setMode: setMode,
    timerAction: timerAction,
    setBillByMinute: setBillByMinute,
    logTimeFinished: logTimeFinished,
    adjustTime: adjustTime,
    setLimit: setLimit,
    addExtra: addExtra,
    removeExtra: removeExtra,
    addPrepay: addPrepay,
    markPrepayPaid: markPrepayPaid,
    removePrepay: removePrepay,
    addDeposit: addDeposit,
    setDeposit: setDeposit,
    undoDeposit: undoDeposit,
    removeDeposit: removeDeposit,
    toggleSplit: toggleSplit,
    addPlayer: addPlayer,
    renamePlayer: renamePlayer,
    removePlayer: removePlayer,
    playerAdjust: playerAdjust,
    playerTotals: playerTotals,
    removeItem: removeItem,
    moveSession: moveSession,
    receivableBalance: receivableBalance,
    buildReceivables: buildReceivables,
    rememberCustomer: rememberCustomer,
    forgetCustomer: forgetCustomer,
    syncSavedCustomers: syncSavedCustomers,
    savedCustomers: savedCustomers,
    recentCustomers: recentCustomers,
    recentCustomerNames: recentCustomerNames,
    finishSession: finishSession,
    setPaid: setPaid,
    payReceivable: payReceivable,
    correctSession: correctSession,
    dueAlerts: dueAlerts,
    alarmItems: alarmItems,
    sessionAlarm: sessionAlarm,
    logText: logText,
    reportRange: reportRange,
    buildReport: buildReport,
    erpTarget: erpTarget,
    erpSent: erpSent,
    erpDelta: erpDelta,
    erpEligible: erpEligible,
    erpReceivableSig: erpReceivableSig,
    erpPendingReceivables: erpPendingReceivables,
    erpPending: erpPending,
    erpIssues: erpIssues,
    exportBackup: exportBackup,
    validateBackup: validateBackup,
    sessionSummaryText: sessionSummaryText
  };
}));
