(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ERP = factory();
  }
}(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  function cloneRaw(x) {
    return JSON.parse(JSON.stringify(x));
  }

  function fromValue(fv) {
    if (!fv || typeof fv !== 'object') return null;
    if ('nullValue' in fv) return null;
    if ('booleanValue' in fv) return !!fv.booleanValue;
    if ('integerValue' in fv) return Number(fv.integerValue);
    if ('doubleValue' in fv) return Number(fv.doubleValue);
    if ('stringValue' in fv) return String(fv.stringValue);
    if ('arrayValue' in fv) {
      var arr = fv.arrayValue && Array.isArray(fv.arrayValue.values) ? fv.arrayValue.values : [];
      return arr.map(fromValue);
    }
    if ('mapValue' in fv) {
      var fields = fv.mapValue && fv.mapValue.fields ? fv.mapValue.fields : {};
      return fromFields(fields);
    }
    return { __raw: cloneRaw(fv) };
  }

  function fromFields(fields) {
    var out = {};
    if (!fields || typeof fields !== 'object') return out;
    var keys = Object.keys(fields);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = fromValue(fields[keys[i]]);
    }
    return out;
  }

  function toValue(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return { nullValue: null };
      if (Number.isInteger(v)) return { integerValue: String(v) };
      return { doubleValue: v };
    }
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) {
      return { arrayValue: { values: v.map(toValue) } };
    }
    if (typeof v === 'object') {
      if (v.__raw && typeof v.__raw === 'object') {
        return cloneRaw(v.__raw);
      }
      return { mapValue: { fields: toFields(v) } };
    }
    return { stringValue: String(v) };
  }

  function toFields(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object') return out;
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (obj[k] !== undefined) {
        out[k] = toValue(obj[k]);
      }
    }
    return out;
  }

  function friendlyHttpError(status, bodyText) {
    var msg = '';
    try {
      var parsed = JSON.parse(bodyText);
      if (parsed && parsed.error && parsed.error.message) msg = String(parsed.error.message);
      else if (Array.isArray(parsed) && parsed[0] && parsed[0].error && parsed[0].error.message) msg = String(parsed[0].error.message);
    } catch (e) {
      msg = String(bodyText || '');
    }

    if (status === 400 && /api key/i.test(msg)) {
      return new Error('The ERP rejected the API key');
    }
    if (status === 403) {
      return new Error('The ERP refused access (check the Firestore rules and the API key restrictions)');
    }
    if (status === 404) {
      if (/database .* does not exist/i.test(msg)) {
        return new Error('ERP Firestore database not found: ' + msg);
      }
      return new Error('ERP database, collection or document not found\u2026');
    }
    if (status === 429) {
      return new Error('The ERP is busy, will try again');
    }
    var err = new Error(msg || ('ERP error (HTTP ' + status + ')'));
    err.status = status;
    err.body = bodyText;
    return err;
  }

  function getFetch(opts) {
    if (opts && typeof opts.fetch === 'function') return opts.fetch;
    if (typeof fetch === 'function') return fetch;
    throw new Error('fetch is not available');
  }

  async function requestJson(url, init, opts) {
    var fetchFn = getFetch(opts);
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (controller) {
      timer = setTimeout(function () { controller.abort(); }, 20000);
    }

    var res;
    try {
      var fetchInit = Object.assign({}, init || {});
      if (controller) fetchInit.signal = controller.signal;
      res = await fetchFn(url, fetchInit);
    } catch (e) {
      if (timer) clearTimeout(timer);
      throw new Error('Could not reach the ERP (check the internet)');
    }
    if (timer) clearTimeout(timer);

    var text = '';
    try { text = await res.text(); } catch (e) { text = ''; }

    if (!res.ok) {
      var err = friendlyHttpError(res.status, text);
      err.status = res.status;
      err.body = text;
      throw err;
    }

    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (e) {
      return {};
    }
  }

  function validateCfg(cfg) {
    if (!cfg || !cfg.projectId || !String(cfg.projectId).trim()) {
      throw new Error('Enter the ERP Project ID');
    }
    if (!cfg.apiKey || !String(cfg.apiKey).trim()) {
      throw new Error('Enter the ERP API key');
    }
  }

  var DEFAULT_DATABASE_ID = 'ai-studio-pluszonefinancee-81b56110-6dcb-4d53-93e5-bd5cf918283';

  function baseDocRoot(cfg) {
    var projectId = encodeURIComponent(String(cfg.projectId).trim());
    var dbId = encodeURIComponent(String(cfg.databaseId || DEFAULT_DATABASE_ID).trim() || DEFAULT_DATABASE_ID);
    return 'https://firestore.googleapis.com/v1/projects/' + projectId + '/databases/' + dbId + '/documents';
  }

  function fullDocName(cfg, docId) {
    var projectId = String(cfg.projectId).trim();
    var dbId = String(cfg.databaseId || DEFAULT_DATABASE_ID).trim() || DEFAULT_DATABASE_ID;
    var col = String(cfg.collection || 'erp_state').trim() || 'erp_state';
    return 'projects/' + projectId + '/databases/' + dbId + '/documents/' + col + '/' + docId;
  }

  async function fetchDocument(cfg, opts) {
    validateCfg(cfg);
    var col = encodeURIComponent(String(cfg.collection || 'erp_state').trim() || 'erp_state');
    var key = encodeURIComponent(String(cfg.apiKey).trim());
    var rootUrl = baseDocRoot(cfg);
    var docId = cfg.docId ? String(cfg.docId).trim() : '';

    if (docId) {
      var url = rootUrl + '/' + col + '/' + encodeURIComponent(docId) + '?key=' + key;
      var doc = await requestJson(url, { method: 'GET' }, opts);
      return { docId: docId, doc: doc };
    }

    var listUrl = rootUrl + '/' + col + '?key=' + key + '&pageSize=2';
    var listRes = await requestJson(listUrl, { method: 'GET' }, opts);
    var docs = Array.isArray(listRes.documents) ? listRes.documents : [];
    if (docs.length === 0) {
      throw new Error('ERP database, collection or document not found\u2026');
    }
    if (docs.length > 1) {
      throw new Error('Multiple documents in collection — enter the Document ID');
    }
    var single = docs[0];
    var parts = String(single.name || '').split('/');
    var foundId = parts[parts.length - 1];
    return { docId: foundId, doc: single };
  }

  function extractCollections(data) {
    var stateObj = (data && data.state && typeof data.state === 'object') ? data.state : {};
    var walletsRaw = (Array.isArray(data.wallets) && data.wallets.length > 0)
      ? data.wallets
      : (Array.isArray(stateObj.wallets) ? stateObj.wallets : (Array.isArray(data.wallets) ? data.wallets : []));
    var txRoot = Array.isArray(data.transactions) ? data.transactions : null;
    var txState = Array.isArray(stateObj.transactions) ? stateObj.transactions : null;
    var transactions = txRoot || [];
    var auditRoot = Array.isArray(data.auditLogs) ? data.auditLogs : null;
    var auditState = Array.isArray(stateObj.auditLogs) ? stateObj.auditLogs : null;
    var auditLogs = auditRoot || [];
    var recRoot = Array.isArray(data.receivables) ? data.receivables : null;
    var recState = Array.isArray(stateObj.receivables) ? stateObj.receivables : null;
    var deletedIds = []
      .concat(Array.isArray(data.deletedEntityIds) ? data.deletedEntityIds : [])
      .concat(Array.isArray(stateObj.deletedEntityIds) ? stateObj.deletedEntityIds : []);

    var activeWallets = walletsRaw.filter(function (w) {
      if (!w || typeof w !== 'object') return false;
      if (w.isArchived || w.isDisabled) return false;
      var st = String(w.status || '').toUpperCase();
      if (st === 'ARCHIVED' || st === 'DISABLED') return false;
      return true;
    }).map(function (w) {
      return {
        id: String(w.id || ''),
        name: String(w.name || w.id || ''),
        type: String(w.type || '')
      };
    });

    var custRoot = Array.isArray(data.customers) ? data.customers : [];
    var custState = Array.isArray(stateObj.customers) ? stateObj.customers : [];
    var custMap = {};
    function parseTs(v) {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string' && v.trim()) {
        var parsed = Date.parse(v);
        if (Number.isFinite(parsed)) return parsed;
      }
      return 0;
    }
    function addCustCandidate(rawName, rawPhone, rawTs) {
      var name = typeof rawName === 'string' ? rawName.trim() : '';
      if (!name || name.toLowerCase() === 'walk-in' || name.toLowerCase() === 'unnamed') return;
      var phone = typeof rawPhone === 'string' ? rawPhone.trim() : '';
      var ts = parseTs(rawTs);
      var key = name.toLowerCase();
      if (!custMap[key]) {
        custMap[key] = { name: name, phone: phone, updatedAt: ts };
      } else {
        if (ts >= custMap[key].updatedAt) {
          custMap[key].name = name;
          custMap[key].updatedAt = ts;
          if (phone) custMap[key].phone = phone;
        } else if (!custMap[key].phone && phone) {
          custMap[key].phone = phone;
        }
      }
    }
    var rawCustSources = custRoot.concat(custState);
    for (var ci = 0; ci < rawCustSources.length; ci++) {
      var rc = rawCustSources[ci];
      if (!rc || typeof rc !== 'object') continue;
      if (rc.isArchived || rc.isDeleted || rc.deleted) continue;
      addCustCandidate(rc.name || rc.customerName || rc.fullName || '', rc.phone || rc.customerPhone || rc.phoneNumber || '', rc.updatedAt || rc.lastUpdatedAt || rc.createdAt);
    }
    var rawRecSources = (recRoot || []).concat(recState || []);
    for (var ri = 0; ri < rawRecSources.length; ri++) {
      var rr = rawRecSources[ri];
      if (!rr || typeof rr !== 'object') continue;
      addCustCandidate(rr.customerName || rr.name || '', rr.customerPhone || rr.phone || '', rr.lastUpdatedAt || rr.date || rr.updatedAt);
    }
    var customers = Object.keys(custMap).map(function (k) { return custMap[k]; }).sort(function (a, b) {
      if ((b.updatedAt || 0) !== (a.updatedAt || 0)) return (b.updatedAt || 0) - (a.updatedAt || 0);
      return a.name.localeCompare(b.name);
    });

    return {
      wallets: activeWallets,
      transactions: transactions,
      txRoot: txRoot || [],
      txState: txState || [],
      receivables: recRoot || [],
      recRoot: recRoot || [],
      recState: recState || [],
      customers: customers,
      auditLogs: auditLogs,
      auditState: auditState || [],
      deletedIds: deletedIds
    };
  }

  async function test(cfg, opts) {
    var fetched = await fetchDocument(cfg, opts);
    var data = fromFields(fetched.doc.fields || {});
    var extracted = extractCollections(data);
    return {
      docId: fetched.docId,
      transactions: extracted.txRoot.length + extracted.txState.length,
      wallets: extracted.wallets,
      customers: extracted.customers
    };
  }

  function isConflictError(err) {
    if (!err) return false;
    if (err.status === 409) return true;
    var txt = String(err.body || err.message || '');
    return /FAILED_PRECONDITION|ABORTED/i.test(txt);
  }

  async function push(cfg, items, who, opts) {
    validateCfg(cfg);
    var list = Array.isArray(items) ? items : [];
    var recList = (opts && Array.isArray(opts.receivables)) ? opts.receivables : [];
    var key = encodeURIComponent(String(cfg.apiKey).trim());
    var commitUrl = baseDocRoot(cfg) + ':commit?key=' + key;
    var actorName = who || cfg.operator || 'Counter Operator';
    var nowIso = new Date(opts && opts.now ? opts.now : Date.now()).toISOString();

    for (var attempt = 1; attempt <= 4; attempt++) {
      var fetched = await fetchDocument(cfg, opts);
      var doc = fetched.doc;
      var data = fromFields(doc.fields || {});
      var extracted = extractCollections(data);

      if (extracted.wallets.length === 0) {
        throw new Error('No active wallets found in the ERP');
      }

      var activeWalletIds = {};
      for (var w = 0; w < extracted.wallets.length; w++) {
        activeWalletIds[extracted.wallets[w].id] = true;
      }

      var localWalletAliases = { cash: true, telebirr: true, cbe: true, ebirr: true };
      function resolveErpWalletId(rawWalletId) {
        if (rawWalletId && activeWalletIds[rawWalletId]) return rawWalletId;
        if (rawWalletId && localWalletAliases[rawWalletId]) {
          var normTarget = String(rawWalletId).toLowerCase().replace(/[^a-z0-9]/g, '');
          for (var wi = 0; wi < extracted.wallets.length; wi++) {
            var ew = extracted.wallets[wi];
            var normName = String(ew.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (normName === normTarget || normName.indexOf(normTarget) >= 0) {
              return ew.id;
            }
          }
          if (cfg.walletId && activeWalletIds[cfg.walletId]) {
            return cfg.walletId;
          }
          var cashW = extracted.wallets.find(function (xw) { return String(xw.type || '').toUpperCase() === 'CASH'; });
          return cashW ? cashW.id : extracted.wallets[0].id;
        }
        if (!rawWalletId) {
          if (cfg.walletId && activeWalletIds[cfg.walletId]) return cfg.walletId;
          var defCash = extracted.wallets.find(function (xw) { return String(xw.type || '').toUpperCase() === 'CASH'; });
          return defCash ? defCash.id : extracted.wallets[0].id;
        }
        return rawWalletId;
      }

      var existingTxIds = {};
      var allExisting = extracted.txRoot.concat(extracted.txState);
      for (var t = 0; t < allExisting.length; t++) {
        if (allExisting[t] && allExisting[t].id) existingTxIds[allExisting[t].id] = true;
      }
      var existingAuditIds = {};
      var allAudit = extracted.auditLogs.concat(extracted.auditState || []);
      for (var a = 0; a < allAudit.length; a++) {
        if (allAudit[a] && allAudit[a].id) existingAuditIds[allAudit[a].id] = true;
      }
      var deletedSet = {};
      for (var d = 0; d < extracted.deletedIds.length; d++) {
        deletedSet[extracted.deletedIds[d]] = true;
      }

      var nextTransactions = extracted.txRoot.slice();
      var nextReceivables = extracted.recRoot.slice();
      var nextAuditLogs = extracted.auditLogs.slice();
      var pushedIds = [];
      var pushedRecIds = [];

      for (var i = 0; i < list.length; i++) {
        var entry = list[i];
        var tx = cloneRaw(entry.tx || entry);
        var aud = entry.audit ? cloneRaw(entry.audit) : null;

        tx.walletId = resolveErpWalletId(tx.walletId);
        if (!activeWalletIds[tx.walletId]) {
          throw new Error('Selected wallet is not an active wallet in the ERP');
        }
        if (existingTxIds[tx.id] || deletedSet[tx.id]) {
          pushedIds.push(tx.id);
          continue;
        }

        existingTxIds[tx.id] = true;
        nextTransactions.push(tx);
        if (aud) {
          if (aud.diffAfter && aud.diffAfter.walletId !== undefined) aud.diffAfter.walletId = tx.walletId;
          if (!existingAuditIds[aud.id]) {
            existingAuditIds[aud.id] = true;
            nextAuditLogs.push(aud);
          }
        } else {
          var auditId = 'audit-counter-' + String(tx.id).replace(/^tx-counter-/, '');
          if (!existingAuditIds[auditId]) {
            existingAuditIds[auditId] = true;
            var auditRec = {
              id: auditId,
              timestamp: nowIso,
              actorId: 'counter-app',
              actorName: actorName,
              action: 'COUNTER_INCOME_SYNC',
              entity: 'Transaction',
              entityId: tx.id,
              diffAfter: {
                amount: tx.amount,
                walletId: tx.walletId,
                description: tx.description
              },
              branch: tx.branch || 'Main Branch'
            };
            nextAuditLogs.push(auditRec);
          }
        }
        pushedIds.push(tx.id);
      }

      for (var ri = 0; ri < recList.length; ri++) {
        var rEntry = recList[ri];
        var rec = cloneRaw(rEntry.rec || rEntry);
        var rAud = rEntry.audit ? cloneRaw(rEntry.audit) : null;
        if (!rec || !rec.id) continue;
        if (rec.walletId) {
          rec.walletId = resolveErpWalletId(rec.walletId);
        }
        if (deletedSet[rec.id]) {
          pushedRecIds.push(rec.id);
          continue;
        }
        var foundIdx = -1;
        for (var rj = 0; rj < nextReceivables.length; rj++) {
          if (nextReceivables[rj] && nextReceivables[rj].id === rec.id) {
            foundIdx = rj;
            break;
          }
        }
        if (foundIdx >= 0) nextReceivables[foundIdx] = rec;
        else nextReceivables.push(rec);

        if (rAud && !existingAuditIds[rAud.id]) {
          existingAuditIds[rAud.id] = true;
          nextAuditLogs.push(rAud);
        }
        pushedRecIds.push(rec.id);
      }

      var docName = doc.name || fullDocName(cfg, fetched.docId);
      var updatePayload = {
        transactions: nextTransactions,
        auditLogs: nextAuditLogs,
        updatedAt: nowIso,
        updatedBy: actorName
      };
      var maskFields = ['transactions', 'auditLogs', 'updatedAt', 'updatedBy'];
      if (recList.length > 0) {
        updatePayload.receivables = nextReceivables;
        maskFields = ['transactions', 'receivables', 'auditLogs', 'updatedAt', 'updatedBy'];
      }
      var updateFields = toFields(updatePayload);

      var writeObj = {
        update: {
          name: docName,
          fields: updateFields
        },
        updateMask: {
          fieldPaths: maskFields
        }
      };
      if (doc.updateTime) {
        writeObj.currentDocument = { updateTime: doc.updateTime };
      }
      var commitBody = { writes: [writeObj] };

      try {
        await requestJson(commitUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(commitBody)
        }, opts);
        return { docId: fetched.docId, txIds: pushedIds, recIds: pushedRecIds };
      } catch (err) {
        if (isConflictError(err)) {
          if (attempt < 4) continue;
          throw new Error('The ERP was being edited at the same time \u2014 will try again shortly');
        }
        throw err;
      }
    }

    throw new Error('The ERP was being edited at the same time \u2014 will try again shortly');
  }

  function buildTransaction(session, cfg, delta, n, now) {
    var idSuffix = n > 1 ? ('-' + n) : '';
    var id = 'tx-counter-' + session.id + idSuffix;
    var dateMs = (n === 1 && session.finishedAt) ? session.finishedAt : now;
    var stationsStr = (session.stationsUsed && session.stationsUsed.length > 0)
      ? session.stationsUsed.map(function (s) { return s.name; }).join(', ')
      : session.stationId;
    var suffix = n > 1 ? ' (rest paid)' : (session.paid ? '' : ' (advance)');
    var custTag = session.customerName ? (' · ' + session.customerName) : '';
    var description = stationsStr + ' - ' + session.id + custTag + suffix;

    var noteParts = ['Sent from Game Counter'];
    if (session.customerName) {
      noteParts.push('customer: ' + session.customerName);
    }
    var keys = Object.keys(session.items || {});
    for (var i = 0; i < keys.length; i++) {
      var it = session.items[keys[i]];
      if (it.count > 0) {
        noteParts.push(it.name + ' ' + it.count + ' games');
      }
      if (it.timer && it.timer.started) {
        var mins = Math.round(((it.timer.acc || 0) / 60000));
        noteParts.push(it.name + ' ' + mins + ' min');
      }
      var exSum = (it.extras || []).reduce(function (s, e) { return s + e.amount; }, 0);
      if (exSum > 0) {
        noteParts.push('extra birr ' + exSum);
      }
    }
    if ((session.deposit || 0) > 0) {
      noteParts.push('paid in advance ' + session.deposit);
    }
    if (session.walletName) {
      noteParts.push('wallet: ' + session.walletName);
    }
    if (session.split && session.split.on && session.split.players) {
      var plNotes = [];
      for (var p = 0; p < session.split.players.length; p++) {
        var pl = session.split.players[p];
        var amt = 0;
        for (var k = 0; k < keys.length; k++) {
          var item = session.items[keys[k]];
          if (item.byPlayer && item.byPlayer[pl.id]) {
            amt += item.byPlayer[pl.id] * item.gamePrice;
          }
        }
        if (amt > 0) plNotes.push(pl.name + ' ' + amt);
      }
      if (plNotes.length > 0) noteParts.push('loser pays: ' + plNotes.join(', '));
    }

    var branchName = (cfg.branch && String(cfg.branch).trim()) ? String(cfg.branch).trim() : 'Main Branch';
    var tx = {
      id: id,
      date: new Date(dateMs).toISOString(),
      type: 'INCOME',
      amount: delta,
      walletId: session.walletId || cfg.walletId || '',
      category: cfg.category || 'Game Revenue',
      description: description,
      creatorId: 'counter-app',
      creatorName: cfg.operator || 'Counter Operator',
      branch: branchName,
      notes: noteParts.join(' \u00b7 '),
      refType: 'GAME_SESSION',
      refId: session.stationId || session.id,
      source: 'manual',
      lastUpdatedAt: new Date(now).toISOString()
    };

    var audit = {
      id: 'audit-counter-' + session.id + idSuffix,
      timestamp: new Date(now).toISOString(),
      actorId: 'counter-app',
      actorName: cfg.operator || 'Counter Operator',
      action: 'COUNTER_INCOME_SYNC',
      entity: 'Transaction',
      entityId: id,
      diffAfter: {
        amount: tx.amount,
        walletId: tx.walletId,
        description: tx.description
      },
      branch: branchName
    };

    return { tx: tx, audit: audit };
  }

  function roundMoney(n) {
    var v = Math.round(Number(n) * 100) / 100;
    return v === 0 ? 0 : v;
  }

  function buildReceivable(session, cfg, now) {
    var total = roundMoney(session.total || 0);
    var paidAmount = session.paid ? total : roundMoney(Math.min(session.deposit || 0, total));
    var remainingAmount = session.paid ? 0 : roundMoney(Math.max(0, total - paidAmount));
    var status = session.paid ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'UNPAID');
    var stationsStr = (session.stationsUsed && session.stationsUsed.length > 0)
      ? session.stationsUsed.map(function (s) { return s.name; }).join(', ')
      : (session.stationId || '');
    var custName = (typeof session.customerName === 'string' && session.customerName.trim())
      ? session.customerName.trim()
      : 'Walk-in';
    var custPhone = typeof session.customerPhone === 'string' ? session.customerPhone.trim() : '';
    var branchName = (cfg.branch && String(cfg.branch).trim()) ? String(cfg.branch).trim() : 'Main Branch';
    var id = 'rec-counter-' + session.id;
    var noteParts = ['Sent from Game Counter', 'Receivable', 'customer: ' + custName];
    if (custPhone) noteParts.push('phone: ' + custPhone);
    if (session.walletName) noteParts.push('wallet: ' + session.walletName);

    var rec = {
      id: id,
      type: 'RECEIVABLE',
      customerName: custName,
      customerPhone: custPhone,
      date: new Date(session.finishedAt || now).toISOString(),
      amount: total,
      paidAmount: paidAmount,
      remainingAmount: remainingAmount,
      balance: remainingAmount,
      status: status,
      walletId: session.paid ? (session.walletId || cfg.walletId || '') : (session.walletId || ''),
      category: cfg.category || 'Game Revenue',
      branch: branchName,
      description: stationsStr + ' - ' + session.id + ' \u00b7 ' + custName,
      notes: noteParts.join(' \u00b7 '),
      refType: 'GAME_SESSION',
      refId: session.id,
      stationId: session.stationId || session.id,
      creatorId: 'counter-app',
      creatorName: cfg.operator || 'Counter Operator',
      source: 'manual',
      lastUpdatedAt: new Date(now).toISOString(),
      paidAt: session.paidAt ? new Date(session.paidAt).toISOString() : ''
    };

    var audit = {
      id: 'audit-rec-counter-' + session.id + '-' + status + '-' + Math.round(paidAmount * 100),
      timestamp: new Date(now).toISOString(),
      actorId: 'counter-app',
      actorName: cfg.operator || 'Counter Operator',
      action: 'COUNTER_RECEIVABLE_SYNC',
      entity: 'Receivable',
      entityId: id,
      diffAfter: {
        customerName: custName,
        amount: total,
        paidAmount: paidAmount,
        remainingAmount: remainingAmount,
        status: status
      },
      branch: branchName
    };

    return { rec: rec, audit: audit };
  }

  return {
    fromValue: fromValue,
    fromFields: fromFields,
    toValue: toValue,
    toFields: toFields,
    test: test,
    push: push,
    buildTransaction: buildTransaction,
    buildReceivable: buildReceivable
  };
}));
