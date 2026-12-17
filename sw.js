const CACHE_NAME = 'pz-game-counter-v36';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './core.js',
  './db.js',
  './erp.js',
  './app.js',
  './manifest.json',
  './alarm.wav',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './screenshot-mobile.png',
  './screenshot-wide.png'
];

const scheduledAlerts = new Map();
const lastShownAt = new Map();

function clearAlertTimers(key) {
  if (!key) return;
  const entry = scheduledAlerts.get(key);
  if (entry && Array.isArray(entry.timers)) {
    for (let i = 0; i < entry.timers.length; i++) {
      clearTimeout(entry.timers[i]);
    }
  }
  scheduledAlerts.delete(key);
}

function clearAllAlertTimers() {
  for (const key of Array.from(scheduledAlerts.keys())) {
    clearAlertTimers(key);
  }
}

function closeNotificationsByTag(tag) {
  if (!self.registration || !self.registration.getNotifications) return Promise.resolve();
  return self.registration.getNotifications(tag ? { tag } : undefined)
    .then((list) => {
      for (let i = 0; i < list.length; i++) {
        if (!tag && list[i].tag === 'pz-ongoing-timer') continue;
        list[i].close();
      }
    })
    .catch(() => {});
}

function showAlarmNotification(alert) {
  if (!self.registration || !self.registration.showNotification) return Promise.resolve();
  const key = alert.key || 'alarm';
  lastShownAt.set(key, Date.now());
  const title = alert.title || 'PlusZone Timer';
  const baseOpts = {
    body: alert.body || 'Time is up',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: 'pz-alarm-' + key,
    renotify: true,
    requireInteraction: true,
    vibrate: [500, 150, 500, 150, 500],
    data: {
      key,
      sessionId: alert.sessionId || '',
      itemKey: alert.itemKey || ''
    }
  };
  const optsWithAction = Object.assign({}, baseOpts, {
    actions: [{ action: 'stop', title: 'Stop alarm' }]
  });
  return self.registration.showNotification(title, optsWithAction)
    .catch(() => self.registration.showNotification(title, baseOpts))
    .catch(() => {});
}

function showOngoingNotification(payload) {
  if (!self.registration || !self.registration.showNotification) return Promise.resolve();
  const title = (payload && payload.title) || 'PlusZone Timer running';
  const body = (payload && payload.body) || 'Counting in background';
  return self.registration.showNotification(title, {
    body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: 'pz-ongoing-timer',
    silent: true,
    renotify: false,
    requireInteraction: true,
    data: { key: 'pz-ongoing-timer', ongoing: true }
  }).catch(() => {});
}

function clearOngoingNotification() {
  if (!self.registration || !self.registration.getNotifications) return Promise.resolve();
  return self.registration.getNotifications({ tag: 'pz-ongoing-timer' })
    .then((list) => {
      for (let i = 0; i < list.length; i++) {
        list[i].close();
      }
    })
    .catch(() => {});
}

function scheduleAlertEntry(alert) {
  if (!alert || !alert.key || typeof alert.fireAt !== 'number') return;
  clearAlertTimers(alert.key);

  const timers = [];
  const firstDelay = Math.max(0, alert.fireAt - Date.now());
  const offsets = alert.noRepeat ? [0] : [0, 15000, 30000, 60000, 120000, 180000, 240000, 300000, 420000, 540000];

  for (let idx = 0; idx < offsets.length; idx++) {
    const delay = firstDelay + offsets[idx];
    const minGap = idx === 0 ? 10000 : 12000;
    const tid = setTimeout(() => {
      const prevShown = lastShownAt.get(alert.key) || 0;
      if (Date.now() - prevShown >= minGap) {
        showAlarmNotification(alert);
      }
    }, delay);
    timers.push(tid);
  }

  scheduledAlerts.set(alert.key, { alert, timers });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === 'SYNC_ALERTS') {
    clearAllAlertTimers();
    const alerts = Array.isArray(data.alerts) ? data.alerts : [];
    for (let i = 0; i < alerts.length; i++) {
      scheduleAlertEntry(alerts[i]);
    }
  } else if (data.type === 'MARK_ALARM_SHOWN') {
    if (data.key) {
      lastShownAt.set(data.key, typeof data.at === 'number' ? data.at : Date.now());
    }
  } else if (data.type === 'CANCEL_ALERT') {
    if (data.key) {
      clearAlertTimers(data.key);
      event.waitUntil(closeNotificationsByTag('pz-alarm-' + data.key));
    }
  } else if (data.type === 'CANCEL_ALL_ALERTS') {
    clearAllAlertTimers();
    event.waitUntil(closeNotificationsByTag(''));
  } else if (data.type === 'SHOW_ONGOING') {
    event.waitUntil(showOngoingNotification(data));
  } else if (data.type === 'CLEAR_ONGOING') {
    event.waitUntil(clearOngoingNotification());
  }
});

self.addEventListener('notificationclick', (event) => {
  const notif = event.notification;
  const data = (notif && notif.data) || {};
  notif.close();

  if (data.key) {
    clearAlertTimers(data.key);
  }

  const msg = {
    type: 'STOP_ALARM',
    key: data.key || '',
    sessionId: data.sessionId || '',
    itemKey: data.itemKey || ''
  };

  if (event.action === 'stop') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (let i = 0; i < clients.length; i++) {
          clients[i].postMessage(msg);
        }
      })
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients && clients.length > 0) {
        for (let i = 0; i < clients.length; i++) {
          clients[i].postMessage(msg);
        }
        if (typeof clients[0].focus === 'function') {
          return clients[0].focus();
        }
        return undefined;
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html');
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Cross-origin requests (e.g., Firestore ERP) go straight to network
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(req, { ignoreSearch: url.pathname.endsWith('index.html') || url.pathname === '/' }).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkFetch);
          return cached;
        }

        return networkFetch.then((res) => {
          if (res) return res;
          return cache.match('./index.html');
        });
      });
    })
  );
});
