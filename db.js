(function (root) {
  'use strict';

  var DB_NAME = 'pluszone-game-counter';
  var DB_VERSION = 1;
  var LS_KEY = 'pluszone-game-counter-data';

  var _db = null;
  var _useIdb = false;

  function clone(x) {
    return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  }

  function lsRead() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return { settings: null, sessions: [], meta: {} };
      var parsed = JSON.parse(raw);
      return {
        settings: parsed && parsed.settings ? parsed.settings : null,
        sessions: parsed && Array.isArray(parsed.sessions) ? parsed.sessions : [],
        meta: parsed && parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {}
      };
    } catch (e) {
      return { settings: null, sessions: [], meta: {} };
    }
  }

  function lsWrite(data) {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  }

  function open() {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      try { navigator.storage.persist().catch(function () {}); } catch (e) {}
    }

    return new Promise(function (resolve) {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        _useIdb = false;
        resolve(false);
        return;
      }

      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains('sessions')) {
            db.createObjectStore('sessions', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'key' });
          }
        };
        req.onsuccess = function (ev) {
          _db = ev.target.result;
          _useIdb = true;
          resolve(true);
        };
        req.onerror = function () {
          _db = null;
          _useIdb = false;
          resolve(false);
        };
        req.onblocked = function () {
          _db = null;
          _useIdb = false;
          resolve(false);
        };
      } catch (e) {
        _db = null;
        _useIdb = false;
        resolve(false);
      }
    });
  }

  function usingIndexedDB() {
    return _useIdb && !!_db;
  }

  function idbReq(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB request failed')); };
    });
  }

  function load() {
    if (!usingIndexedDB()) {
      var d = lsRead();
      return Promise.resolve({ settings: clone(d.settings), sessions: clone(d.sessions) });
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['meta', 'sessions'], 'readonly');
      var metaStore = tx.objectStore('meta');
      var sessStore = tx.objectStore('sessions');

      var settingsRec = null;
      var sessions = [];

      var r1 = metaStore.get('settings');
      r1.onsuccess = function () { settingsRec = r1.result; };

      var r2 = sessStore.getAll();
      r2.onsuccess = function () { sessions = Array.isArray(r2.result) ? r2.result : []; };

      tx.oncomplete = function () {
        resolve({
          settings: settingsRec ? clone(settingsRec.value) : null,
          sessions: clone(sessions)
        });
      };
      tx.onerror = function () {
        reject(tx.error || new Error('Failed to load from IndexedDB'));
      };
    });
  }

  function putSession(s) {
    var copy = clone(s);
    if (!usingIndexedDB()) {
      var d = lsRead();
      var idx = d.sessions.findIndex(function (x) { return x.id === copy.id; });
      if (idx >= 0) d.sessions[idx] = copy;
      else d.sessions.push(copy);
      lsWrite(d);
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['sessions'], 'readwrite');
      tx.objectStore('sessions').put(copy);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Failed to save session')); };
    });
  }

  function deleteSession(id) {
    if (!usingIndexedDB()) {
      var d = lsRead();
      d.sessions = d.sessions.filter(function (x) { return x.id !== id; });
      lsWrite(d);
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['sessions'], 'readwrite');
      tx.objectStore('sessions').delete(id);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Failed to delete session')); };
    });
  }

  function putSettings(settings) {
    var copy = clone(settings);
    if (!usingIndexedDB()) {
      var d = lsRead();
      d.settings = copy;
      lsWrite(d);
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put({ key: 'settings', value: copy });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Failed to save settings')); };
    });
  }

  function replaceAll(payload) {
    var settingsCopy = clone(payload.settings);
    var sessionsCopy = clone(payload.sessions || []);

    if (!usingIndexedDB()) {
      var d = lsRead();
      d.settings = settingsCopy;
      d.sessions = sessionsCopy;
      lsWrite(d);
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['meta', 'sessions'], 'readwrite');
      var metaStore = tx.objectStore('meta');
      var sessStore = tx.objectStore('sessions');

      sessStore.clear();
      metaStore.put({ key: 'settings', value: settingsCopy });
      for (var i = 0; i < sessionsCopy.length; i++) {
        sessStore.put(sessionsCopy[i]);
      }

      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Failed to replace data')); };
    });
  }

  function getMeta(key) {
    if (!usingIndexedDB()) {
      var d = lsRead();
      return Promise.resolve(d.meta && d.meta[key] !== undefined ? clone(d.meta[key]) : null);
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['meta'], 'readonly');
      var req = tx.objectStore('meta').get(key);
      req.onsuccess = function () {
        resolve(req.result ? clone(req.result.value) : null);
      };
      req.onerror = function () { reject(req.error || new Error('Failed to read meta')); };
    });
  }

  function putMeta(key, value) {
    var copy = clone(value);
    if (!usingIndexedDB()) {
      var d = lsRead();
      if (!d.meta) d.meta = {};
      if (copy === null || copy === undefined) delete d.meta[key];
      else d.meta[key] = copy;
      lsWrite(d);
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var tx = _db.transaction(['meta'], 'readwrite');
      var store = tx.objectStore('meta');
      if (copy === null || copy === undefined) store.delete(key);
      else store.put({ key: key, value: copy });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Failed to write meta')); };
    });
  }

  root.DB = {
    open: open,
    usingIndexedDB: usingIndexedDB,
    load: load,
    putSession: putSession,
    deleteSession: deleteSession,
    putSettings: putSettings,
    replaceAll: replaceAll,
    getMeta: getMeta,
    putMeta: putMeta
  };
}(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this)));
