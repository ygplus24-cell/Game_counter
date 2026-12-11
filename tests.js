import assert from 'node:assert';
import './core.js';
import './erp.js';
const Core = globalThis.Core;
const ERP = globalThis.ERP;

let checks = 0;
function check(fn) {
  fn();
  checks++;
}

const T0 = new Date(2026, 11, 10, 12, 0, 0, 0).getTime(); // 2026-12-10 12:00:00 local

// 1. Default settings & mergeSettings
check(() => {
  const def = Core.defaultSettings();
  assert.strictEqual(def.business, 'PlusZone');
  assert.strictEqual(def.currency, 'ETB');
  assert.strictEqual(def.interval, 10);
  assert.strictEqual(def.floatingBubble, true);
  assert.strictEqual(def.layout, 5);
  assert.deepStrictEqual(def.stations.map(s => s.id), ['ps5-1', 'ps5-2', 'ps4-1', 'ps4-2', 'ps4-3', 'vr']);
  assert.strictEqual(def.stations[5].loserPays, false);
  assert.strictEqual(def.stations[0].loserPays, false);
  for (const id of ['ps5-1', 'ps5-2', 'ps4-1', 'ps4-2', 'ps4-3']) {
    const stn = Core.findStation(def, id);
    assert.strictEqual(Core.findActivity(stn, 'fc-multi'), null);
    const fc = Core.findActivity(stn, 'fc-single');
    assert.ok(fc);
    assert.strictEqual(fc.billing, 'both');
  }
  assert.strictEqual(def.erp.projectId, '');
  assert.strictEqual(def.erp.apiKey, '');
});

check(() => {
  // Garbage inputs must never crash
  for (const g of [null, undefined, 42, 'bad', [], { business: '   ', interval: -5, stations: [{ id: '' }] }]) {
    const m = Core.mergeSettings(g);
    assert.strictEqual(m.business, 'PlusZone');
    assert.strictEqual(m.interval, 10);
    assert.strictEqual(m.stations.length, 6);
    assert.strictEqual(m.layout, 5);
  }
  // Migration from old layout + valid overrides
  const m2 = Core.mergeSettings({
    layout: 2,
    business: '  MyShop  ',
    interval: 15.4,
    carMode: 'time',
    extraAmounts: [10, -5, 20, 30, 40, 50, 60, 70, 80, 90],
    erp: { enabled: true, projectId: 'proj-1', collection: 123 }
  });
  assert.strictEqual(m2.layout, 5);
  assert.strictEqual(m2.business, 'MyShop');
  assert.strictEqual(m2.interval, 15);
  assert.strictEqual(m2.carMode, 'time');
  assert.strictEqual(m2.extraAmounts.length, 8);
  assert.strictEqual(m2.floatingBubble, true);
  assert.strictEqual(m2.erp.enabled, true);
  assert.strictEqual(m2.erp.projectId, 'proj-1');
  assert.strictEqual(m2.erp.collection, 'erp_state');
});

// 2. Per-game billing, count limits, mode switching
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 1, T0 + 1000);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 1, T0 + 2000);
  const s = Core.activeSessionFor(st, 'ps5-1');
  assert.strictEqual(s.items['ps5-1:fc-single'].count, 2);
  assert.strictEqual(Core.sessionTotal(s, T0 + 2000), 40);

  Core.adjustCount(st, 'ps5-1', 'fc-single', -1, T0 + 3000);
  Core.adjustCount(st, 'ps5-1', 'fc-single', -1, T0 + 4000);
  assert.throws(() => Core.adjustCount(st, 'ps5-1', 'fc-single', -1, T0 + 5000), /Count is already 0/);

  Core.setMode(st, 'ps5-1', 'fc-single', 'time', T0 + 6000);
  assert.throws(() => Core.adjustCount(st, 'ps5-1', 'fc-single', 1, T0 + 7000), /Switch FC27 Single Player to per-game billing first/);
});

// 3. Timed billing: block rounding, minimum 1 block, pause/resume/finish, started earlier, adjustTime
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'ps5-1', 'gta6', 'time', T0);
  assert.throws(() => Core.timerAction(st, 'ps5-1', 'gta6', 'start', T0, -1), /Started time must be between 0 and 600 minutes ago/);
  assert.throws(() => Core.timerAction(st, 'ps5-1', 'gta6', 'start', T0, 601), /Started time must be between 0 and 600 minutes ago/);

  Core.timerAction(st, 'ps5-1', 'gta6', 'start', T0, 0);
  const s = Core.activeSessionFor(st, 'ps5-1');
  const it = s.items['ps5-1:gta6'];
  // Minimum 1 block right at start (0 ms) and up to 10 min
  assert.strictEqual(Core.itemCharge(it, T0).blocks, 1);
  assert.strictEqual(Core.itemCharge(it, T0).total, 30);
  assert.strictEqual(Core.itemCharge(it, T0 + 10 * 60000).blocks, 1);
  // 10 min + 1 ms -> 2 blocks
  assert.strictEqual(Core.itemCharge(it, T0 + 10 * 60000 + 1).blocks, 2);
  assert.strictEqual(Core.itemCharge(it, T0 + 10 * 60000 + 1).total, 60);

  // Pause & resume
  Core.timerAction(st, 'ps5-1', 'gta6', 'pause', T0 + 5 * 60000);
  assert.strictEqual(Core.timerStatus(it), 'paused');
  assert.strictEqual(Core.itemMs(it, T0 + 25 * 60000), 5 * 60000);
  Core.timerAction(st, 'ps5-1', 'gta6', 'resume', T0 + 25 * 60000);
  assert.strictEqual(Core.timerStatus(it), 'running');
  assert.strictEqual(Core.itemMs(it, T0 + 26 * 60000), 6 * 60000);

  // Adjust time limits
  assert.throws(() => Core.adjustTime(st, 'ps5-1', 'gta6', -10, T0 + 26 * 60000), /That is more than the time played/);
  Core.adjustTime(st, 'ps5-1', 'gta6', 5, T0 + 26 * 60000);
  assert.strictEqual(Core.itemMs(it, T0 + 26 * 60000), 11 * 60000);

  // Finish timer
  Core.timerAction(st, 'ps5-1', 'gta6', 'finish', T0 + 26 * 60000);
  assert.strictEqual(Core.timerStatus(it), 'done');

  // Started earlier 15 min ago
  Core.setMode(st, 'ps4-1', 'fc-single', 'time', T0);
  Core.timerAction(st, 'ps4-1', 'fc-single', 'start', T0, 15);
  const it2 = Core.activeSessionFor(st, 'ps4-1').items['ps4-1:fc-single'];
  assert.strictEqual(Core.itemMs(it2, T0), 15 * 60000);
  assert.strictEqual(Core.itemCharge(it2, T0).blocks, 2);
  assert.strictEqual(Core.itemCharge(it2, T0).total, 30);
});

// 4. Pay upfront = time (Section 7)
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'ps5-1', 'fc-single', 'time', T0); // 20/block
  Core.setMode(st, 'ps4-1', 'fc-single', 'time', T0); // 15/block
  Core.setMode(st, 'ps5-2', 'gta6', 'time', T0);      // 30/block

  for (const bad of [0, 3, 7, 12, 2.5, -5, '', null, undefined]) {
    assert.throws(() => Core.addPrepay(st, 'ps5-1', 'fc-single', bad, T0), /Enter an amount in multiples of 5 birr/);
  }

  // Exact millisecond conversions
  Core.addPrepay(st, 'ps5-1', 'fc-single', 5, T0); // 2 min 30 s = 150000 ms
  let s5 = Core.activeSessionFor(st, 'ps5-1');
  let it5 = s5.items['ps5-1:fc-single'];
  assert.strictEqual(Core.prepaidMs(it5), 150000);
  assert.strictEqual(Core.formatMinutesText(Core.alertMin(it5)), '2 min 30 s');
  assert.strictEqual(s5.deposits.length, 1);
  assert.strictEqual(s5.deposits[0].prepaid, true);
  assert.strictEqual(s5.deposits[0].amount, 5);

  Core.addPrepay(st, 'ps4-1', 'fc-single', 5, T0); // 3 min 20 s = 200000 ms
  const it4 = Core.activeSessionFor(st, 'ps4-1').items['ps4-1:fc-single'];
  assert.strictEqual(Core.prepaidMs(it4), 200000);
  assert.strictEqual(Core.formatMinutesText(Core.alertMin(it4)), '3 min 20 s');

  Core.addPrepay(st, 'ps5-2', 'gta6', 5, T0); // 1 min 40 s = 100000 ms
  const itGta = Core.activeSessionFor(st, 'ps5-2').items['ps5-2:gta6'];
  assert.strictEqual(Core.prepaidMs(itGta), 100000);
  assert.strictEqual(Core.formatMinutesText(Core.alertMin(itGta)), '1 min 40 s');

  // Accumulating payments resets alerted and adds time
  Core.timerAction(st, 'ps5-1', 'fc-single', 'start', T0, 0);
  assert.strictEqual(Core.timeUp(it5, T0 + 150000), true);
  it5.alerted = true;
  Core.addPrepay(st, 'ps5-1', 'fc-single', 10, T0 + 150000); // total 15 -> 7 min 30 s (450000 ms)
  assert.strictEqual(it5.alerted, false);
  assert.strictEqual(Core.prepaidMs(it5), 450000);
  assert.strictEqual(Core.timeUp(it5, T0 + 150000), false);

  // Overtime blocks & bill = prepaid + overtime
  // At 8 min (480000 ms): 0.5 min over -> 1 overBlock * 20 = 20 -> total 15 + 20 = 35
  const chOver = Core.itemCharge(it5, T0 + 8 * 60000);
  assert.strictEqual(chOver.prepaidAmount, 15);
  assert.strictEqual(chOver.overBlocks, 1);
  assert.strictEqual(chOver.timeAmount, 35);
  assert.strictEqual(Core.balance(s5, T0 + 8 * 60000).due, 20);

  // Undo removes matching deposit
  Core.removePrepay(st, 'ps5-1', 'fc-single', 1, T0 + 160000);
  assert.strictEqual(Core.prepaidTotal(it5), 5);
  assert.strictEqual(Core.depositTotal(s5), 5);

  // Finishing early still bills prepaid amount
  const fin = Core.finishSession(st, 'ps4-1', true, T0 + 60000); // played 0 min, paid 5
  assert.strictEqual(fin.session.total, 5);
  assert.strictEqual(fin.session.deposit, 5);
  assert.strictEqual(fin.session.refund, 0);
});

// 4b. Pay for birr (no deposit until paid, exact minutes + alert, no 'promise' text)
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'ps5-1', 'fc-single', 'time', T0); // 20/block -> 15 birr = 7 min 30 s
  Core.addPrepay(st, 'ps5-1', 'fc-single', 15, T0, null, { paid: false });
  const s = Core.activeSessionFor(st, 'ps5-1');
  const it = s.items['ps5-1:fc-single'];
  assert.strictEqual(Core.prepaidMs(it), 450000);
  assert.strictEqual(Core.depositTotal(s), 0);
  assert.strictEqual(Core.balance(s, T0).total, 15);
  assert.strictEqual(Core.balance(s, T0).due, 15);
  const logMsg = Core.logText(s.log[s.log.length - 1]);
  assert.ok(logMsg.includes('pay for 15 = 7 min 30 s'));
  assert.ok(!logMsg.toLowerCase().includes('promise'));

  // Removing an unpaid entry does not remove other deposits
  Core.addDeposit(st, 'ps5-1', 10, T0 + 500);
  Core.removePrepay(st, 'ps5-1', 'fc-single', 0, T0 + 1000);
  assert.strictEqual(Core.depositTotal(s), 10);

  // Marking an entry as paid adds its deposit
  Core.addPrepay(st, 'ps5-1', 'fc-single', 20, T0 + 2000, null, { paid: false });
  assert.strictEqual(Core.depositTotal(s), 10);
  Core.markPrepayPaid(st, 'ps5-1', 'fc-single', 0, T0 + 3000);
  assert.strictEqual(Core.depositTotal(s), 30);
});

// 5. Deposits (add, set total, undo, remove, refund & due)
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 3, T0); // 60
  Core.addDeposit(st, 'ps5-1', 50, T0 + 100);
  const s = Core.activeSessionFor(st, 'ps5-1');
  assert.strictEqual(Core.balance(s, T0 + 100).due, 10);
  Core.setDeposit(st, 'ps5-1', 100, T0 + 200);
  assert.strictEqual(Core.depositTotal(s), 100);
  assert.strictEqual(Core.balance(s, T0 + 200).refund, 40);
  Core.undoDeposit(st, 'ps5-1', T0 + 300);
  assert.strictEqual(Core.depositTotal(s), 50);
  Core.removeDeposit(st, 'ps5-1', 0, T0 + 400);
  assert.strictEqual(Core.depositTotal(s), 0);
});

// 6. Loser pays (with custom versus-enabled station)
check(() => {
  const customCfg = {
    stations: [
      {
        id: 'custom-1',
        name: 'Custom 1',
        loserPays: true,
        activities: [
          { id: 'fc-multi', name: 'FC27 Multiplayer', type: 'fc', billing: 'both', price: 20, timePrice: 20, versus: true }
        ]
      }
    ]
  };
  const st = Core.createState(customCfg, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'custom-1', 'fc-multi', 'time', T0);
  assert.throws(() => Core.toggleSplit(st, 'custom-1', 'fc-multi', true, T0), /Loser pays works with per-game billing/);
  Core.setMode(st, 'custom-1', 'fc-multi', 'game', T0);

  Core.toggleSplit(st, 'custom-1', 'fc-multi', true, T0);
  assert.throws(() => Core.adjustCount(st, 'custom-1', 'fc-multi', 1, T0), /Loser pays is on: tap \+ on the player who lost/);
  assert.throws(() => Core.adjustCount(st, 'custom-1', 'fc-multi', -1, T0), /Tap \u2212 on the player whose game to remove/);

  Core.playerAdjust(st, 'custom-1', 'fc-multi', 'p1', 1, T0);
  Core.playerAdjust(st, 'custom-1', 'fc-multi', 'p1', 1, T0);
  Core.playerAdjust(st, 'custom-1', 'fc-multi', 'p2', 1, T0);
  const s = Core.activeSessionFor(st, 'custom-1');
  const pt = Core.playerTotals(s, T0);
  assert.strictEqual(pt.players[0].amount, 40);
  assert.strictEqual(pt.players[1].amount, 20);

  assert.throws(() => Core.removePlayer(st, 'custom-1', 'p1', T0), /At least 2 players/);
  Core.addPlayer(st, 'custom-1', 'Alex', T0);
  assert.throws(() => Core.addPlayer(st, 'custom-1', 'alex', T0), /already exists/);
  assert.throws(() => Core.removePlayer(st, 'custom-1', 'p1', T0), /Cannot remove a player who has games/);
  const p3 = s.split.players[2];
  Core.removePlayer(st, 'custom-1', p3.id, T0);
  assert.strictEqual(s.split.players.length, 2);
});

// 7. Move and join
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'ps5-1', 'gta6', 'time', T0);
  Core.timerAction(st, 'ps5-1', 'gta6', 'start', T0, 0);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 2, T0 + 1000);
  Core.addDeposit(st, 'ps5-1', 30, T0 + 2000);

  const s1 = Core.activeSessionFor(st, 'ps5-1');
  // Move to free/empty ps5-2 at +5 min
  const mv = Core.moveSession(st, s1.id, 'ps5-2', T0 + 5 * 60000);
  assert.strictEqual(mv.joined, false);
  assert.strictEqual(s1.stationId, 'ps5-2');
  assert.strictEqual(s1.items['ps5-1:gta6'].timer.running, false);
  assert.strictEqual(s1.items['ps5-1:gta6'].timer.acc, 5 * 60000);
  // Auto-started fresh empty session on ps5-1
  assert.ok(Core.activeSessionFor(st, 'ps5-1'));
  assert.strictEqual(Core.isEmptySession(Core.activeSessionFor(st, 'ps5-1')), true);

  // Join into busy ps4-1 (which has different fc-single price 15 vs 20)
  Core.adjustCount(st, 'ps4-1', 'fc-single', 1, T0 + 6 * 60000);
  const sTarget = Core.activeSessionFor(st, 'ps4-1');
  const joinRes = Core.moveSession(st, s1.id, 'ps4-1', T0 + 7 * 60000);
  assert.strictEqual(joinRes.joined, true);
  assert.strictEqual(joinRes.session.id, sTarget.id);
  assert.strictEqual(Core.depositTotal(sTarget), 30);
  assert.strictEqual(sTarget.items['ps5-1:fc-single'].count, 2);
  assert.strictEqual(sTarget.items['ps4-1:fc-single'].count, 1);

  // Join two sessions with same key & same price
  Core.adjustCount(st, 'ps5-1', 'fc-single', 3, T0 + 8 * 60000);
  const s3 = Core.activeSessionFor(st, 'ps5-1');
  const j2 = Core.moveSession(st, s3.id, 'ps4-1', T0 + 9 * 60000);
  assert.strictEqual(j2.joined, true);
  // ps5-1:fc-single had price 20 on both -> combined count = 5
  assert.strictEqual(j2.session.items['ps5-1:fc-single'].count, 5);
});

// 8. Finish (discard empty, completed totals, paid/unpaid) & corrections/audit
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  const emptyId = Core.activeSessionFor(st, 'ps4-2').id;
  const disc = Core.finishSession(st, 'ps4-2', true, T0 + 1000);
  assert.strictEqual(disc.discarded, true);
  assert.strictEqual(Core.findSession(st, emptyId), null);

  Core.adjustCount(st, 'vr', 'vr', 2, T0 + 2000); // 60
  const fin = Core.finishSession(st, 'vr', false, T0 + 5000);
  assert.strictEqual(fin.discarded, false);
  assert.strictEqual(fin.session.total, 60);
  assert.strictEqual(fin.session.paid, false);

  assert.throws(() => Core.correctSession(st, fin.session.id, { items: { 'vr:vr': { count: 3 } } }, '', T0 + 6000), /Reason is required/);
  assert.throws(() => Core.correctSession(st, fin.session.id, { items: { 'vr:vr': { count: 2 } } }, 'no change', T0 + 6000), /Nothing was changed/);

  Core.correctSession(st, fin.session.id, { items: { 'vr:vr': { count: 3 } }, paid: true }, 'Added missed game', T0 + 7000);
  assert.strictEqual(fin.session.total, 90);
  assert.strictEqual(fin.session.paid, true);
  assert.strictEqual(fin.session.audit.length, 1);
  assert.strictEqual(fin.session.audit[0].changes.length, 2);
});

// 9. Reports (Monday week, collected vs unpaid, by station/game)
check(() => {
  const mon = new Date(2026, 11, 7, 10, 0, 0, 0).getTime();  // Mon Dec 7 2026
  const sun = new Date(2026, 11, 13, 18, 0, 0, 0).getTime(); // Sun Dec 13 2026
  const rng = Core.reportRange('week', '2026-12-10', null, null, T0);
  assert.strictEqual(new Date(rng.startMs).getDay(), 1); // Monday

  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, mon);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 2, mon); // 40 paid
  Core.finishSession(st, 'ps5-1', true, mon + 1000);

  Core.adjustCount(st, 'vr', 'vr', 2, sun); // 60 unpaid, 20 deposit
  Core.addDeposit(st, 'vr', 20, sun);
  Core.finishSession(st, 'vr', false, sun + 1000);

  const rep = Core.buildReport(st.sessions, rng.startMs, rng.endMs);
  assert.strictEqual(rep.collected, 40);
  assert.strictEqual(rep.unpaid, 40);
  assert.strictEqual(rep.depositsOnUnpaid, 20);
  assert.strictEqual(rep.count, 2);
  assert.strictEqual(rep.byStation.length, 1);
  assert.strictEqual(rep.byStation[0].id, 'ps5-1');
});

// 10. Backup validation
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  const bk = Core.exportBackup(st, T0);
  const ok = Core.validateBackup(bk);
  assert.strictEqual(ok.sessions.length, 6);
  assert.throws(() => Core.validateBackup({ app: 'Wrong' }), /Not a PlusZone/);
  const dup = Core.clone(bk);
  dup.sessions.push(Core.clone(dup.sessions[0]));
  assert.throws(() => Core.validateBackup(dup), /Duplicate session id/);
});

// 11. Alerts (dueAlerts, alerted reset on adjust, sessionAlarm)
check(() => {
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.setMode(st, 'ps5-1', 'fc-single', 'time', T0);
  Core.setLimit(st, 'ps5-1', 'fc-single', 5, T0);
  Core.timerAction(st, 'ps5-1', 'fc-single', 'start', T0, 0);

  assert.strictEqual(Core.dueAlerts(st, T0 + 4 * 60000).length, 0);
  const due = Core.dueAlerts(st, T0 + 5 * 60000);
  assert.strictEqual(due.length, 1);
  assert.strictEqual(Core.sessionAlarm(due[0].session, T0 + 5 * 60000), true);
  due[0].item.alerted = true;
  assert.strictEqual(Core.dueAlerts(st, T0 + 5 * 60000).length, 0);

  // Adjusting time below alert or extending limit resets alerted
  Core.adjustTime(st, 'ps5-1', 'fc-single', -2, T0 + 5 * 60000);
  assert.strictEqual(due[0].item.alerted, false);
});

// 12. ERP value conversion & simulated Firestore push + erpDelta/erpIssues
async function runErpTests() {
  check(() => {
    const sample = {
      str: 'hello',
      intVal: 42,
      dblVal: 12.5,
      boolVal: true,
      nilVal: null,
      arr: [1, 'two', { nested: false }],
      rawTs: { __raw: { timestampValue: '2026-12-10T10:00:00Z' } }
    };
    const fields = ERP.toFields(sample);
    const back = ERP.fromFields(fields);
    assert.deepStrictEqual(back, sample);
  });

  // Simulated Firestore
  let serverDoc = {
    name: 'projects/test-proj/databases/(default)/documents/erp_state/main',
    updateTime: '2026-12-10T10:00:00Z',
    fields: ERP.toFields({
      wallets: [
        { id: 'w-cash', name: 'Cash', type: 'CASH', balance: 5000 },
        { id: 'w-arch', name: 'Old', type: 'CASH', isArchived: true, balance: 100 }
      ],
      transactions: [{ id: 'tx-existing', amount: 10 }],
      deletedEntityIds: ['tx-deleted'],
      auditLogs: []
    })
  };

  let commitAttempts = 0;
  let lastCommitBody = null;
  const mockFetch = async (url, init) => {
    if ((!init || init.method === 'GET') && url.includes('/documents/erp_state/main')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(serverDoc) };
    }
    if (init && init.method === 'POST' && url.includes(':commit')) {
      commitAttempts++;
      if (commitAttempts === 1) {
        // Simulate optimistic-lock conflict on 1st attempt
        return { ok: false, status: 409, text: async () => JSON.stringify({ error: { message: 'FAILED_PRECONDITION' } }) };
      }
      lastCommitBody = JSON.parse(init.body);
      const upd = lastCommitBody.writes[0].update.fields;
      serverDoc.fields.transactions = upd.transactions;
      serverDoc.fields.auditLogs = upd.auditLogs;
      serverDoc.updateTime = '2026-12-10T10:01:00Z';
      return { ok: true, status: 200, text: async () => JSON.stringify({ writeResults: [{}] }) };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };

  const cfg = {
    enabled: true,
    projectId: 'test-proj',
    apiKey: 'fake-key',
    databaseId: '(default)',
    collection: 'erp_state',
    docId: 'main',
    walletId: 'w-cash',
    device: 'AB12',
    since: 0
  };

  const testRes = await ERP.test(cfg, { fetch: mockFetch });
  assert.strictEqual(testRes.wallets.length, 1); // archived excluded
  assert.strictEqual(testRes.wallets[0].id, 'w-cash');
  checks++;

  // Bad wallet rejected
  await assert.rejects(
    ERP.push(cfg, [{ id: 'tx-1', walletId: 'w-arch', amount: 20 }], 'Op', { fetch: mockFetch }),
    /not an active wallet/
  );
  checks++;

  // Push with duplicate, deleted id, conflict retry, and untouched wallet balances
  const pushRes = await ERP.push(cfg, [
    { id: 'tx-existing', walletId: 'w-cash', amount: 10, description: 'dup' },
    { id: 'tx-deleted', walletId: 'w-cash', amount: 10, description: 'del' },
    { id: 'tx-new-1', walletId: 'w-cash', amount: 50, description: 'PS5 1 - S1' }
  ], 'Op', { fetch: mockFetch, now: T0 });

  assert.strictEqual(commitAttempts, 2);
  assert.strictEqual(pushRes.txIds.length, 3);
  const committedData = ERP.fromFields(serverDoc.fields);
  assert.strictEqual(committedData.transactions.length, 2); // existing + tx-new-1
  assert.strictEqual(committedData.wallets[0].balance, 5000); // wallet balance untouched!
  assert.deepStrictEqual(lastCommitBody.writes[0].updateMask.fieldPaths, ['transactions', 'auditLogs', 'updatedAt', 'updatedBy']);
  checks++;

  // erpDelta & erpIssues
  const st = Core.createState(null, []);
  Core.ensureActiveSessions(st, T0);
  Core.adjustCount(st, 'ps5-1', 'fc-single', 3, T0); // 60
  const fin = Core.finishSession(st, 'ps5-1', true, T0 + 1000);
  assert.strictEqual(Core.erpDelta(fin.session), 60);
  fin.session.erp = { sent: 60, txIds: ['tx-1'] };
  assert.strictEqual(Core.erpDelta(fin.session), 0);
  Core.correctSession(st, fin.session.id, { items: { 'ps5-1:fc-single': { count: 2 } } }, 'Correction', T0 + 2000); // 40
  assert.strictEqual(Core.erpDelta(fin.session), -20);
  assert.strictEqual(Core.erpIssues(st.sessions, cfg).length, 1);
  checks++;
  // GTA 5 on PS4s & always-timed GTA 5 / GTA 6
  check(() => {
    const def = Core.defaultSettings();
    for (const id of ['ps4-1', 'ps4-2', 'ps4-3']) {
      const stn = Core.findStation(def, id);
      const gta5 = Core.findActivity(stn, 'gta5');
      assert.ok(gta5, id + ' should have gta5');
      assert.strictEqual(gta5.type, 'gta');
      assert.strictEqual(gta5.billing, 'time');
      assert.strictEqual(Core.defaultModeFor(def, gta5), 'time');
    }
    for (const id of ['ps5-1', 'ps5-2']) {
      const stn = Core.findStation(def, id);
      const gta6 = Core.findActivity(stn, 'gta6');
      assert.ok(gta6);
      assert.strictEqual(gta6.billing, 'time');
      assert.strictEqual(Core.defaultModeFor(def, gta6), 'time');
    }

    // Legacy saved settings migration removes Multiplayer from PS5/PS4, adds GTA 5 to PS4s, keeps FC27 both, and forces GTA billing='time'
    const legacy = {
      layout: 5,
      stations: [
        { id: 'ps5-1', name: 'PS5 1', loserPays: true, activities: [{ id: 'fc-multi', name: 'FC27 Multiplayer', type: 'fc', billing: 'both', price: 20, timePrice: 20, versus: true }, { id: 'fc-single', name: 'FC27 Single Player', type: 'fc', billing: 'game', price: 20, timePrice: 20 }, { id: 'gta6', name: 'GTA 6', type: 'gta', billing: 'both', price: 30, timePrice: 30 }] },
        { id: 'ps4-1', name: 'PS4 1', loserPays: true, activities: [{ id: 'fc-multi', name: 'FC27 Multiplayer', type: 'fc', billing: 'both', price: 18, timePrice: 18, versus: true }, { id: 'fc-single', name: 'FC27 Single Player', type: 'fc', billing: 'time', price: 18, timePrice: 18 }, { id: 'car', name: 'Car Simulator', type: 'car', billing: 'both', price: 20, timePrice: 20 }] },
        { id: 'ps4-2', name: 'PS4 2', loserPays: true, activities: [{ id: 'fc-multi', name: 'FC27 Multiplayer', type: 'fc', billing: 'both', price: 15, timePrice: 15, versus: true }] },
        { id: 'ps4-3', name: 'PS4 3', loserPays: true, activities: [{ id: 'fc-single', name: 'FC27 Single Player', type: 'fc', billing: 'both', price: 15, timePrice: 15 }] }
      ]
    };
    const merged = Core.mergeSettings(legacy);
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps5-1'), 'fc-multi'), null);
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps4-1'), 'fc-multi'), null);
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps4-2'), 'fc-multi'), null);
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps5-1'), 'fc-single').billing, 'both');
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps4-1'), 'fc-single').billing, 'both');
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps4-2'), 'fc-single').billing, 'both');
    assert.strictEqual(Core.findActivity(Core.findStation(merged, 'ps5-1'), 'gta6').billing, 'time');
    const ps41Gta = Core.findActivity(Core.findStation(merged, 'ps4-1'), 'gta5');
    assert.ok(ps41Gta);
    assert.strictEqual(ps41Gta.billing, 'time');
    assert.strictEqual(ps41Gta.timePrice, 18);
    assert.ok(Core.findActivity(Core.findStation(merged, 'ps4-2'), 'gta5'));
    assert.ok(Core.findActivity(Core.findStation(merged, 'ps4-3'), 'gta5'));

    // Switching GTA 5 or GTA 6 back to game mode is disallowed
    const stGta = Core.createState(null, [{
      id: 'S-LEGACY',
      stationId: 'ps5-1',
      stationName: 'PS5 1',
      status: 'active',
      items: {
        'ps5-1:gta6': {
          key: 'ps5-1:gta6', stationId: 'ps5-1', stationName: 'PS5 1',
          actId: 'gta6', name: 'GTA 6', type: 'gta', billing: 'both', mode: 'game',
          gamePrice: 30, timePrice: 30, interval: 10, count: 0,
          timer: { acc: 0, since: null, running: false, started: false, done: false }
        }
      }
    }]);
    Core.ensureActiveSessions(stGta, T0);
    const activePs5 = Core.activeSessionFor(stGta, 'ps5-1');
    assert.strictEqual(activePs5.items['ps5-1:gta6'].mode, 'time');
    assert.strictEqual(activePs5.items['ps5-1:gta6'].billing, 'time');
    assert.throws(() => Core.setMode(stGta, 'ps5-1', 'gta6', 'game', T0), /does not support game mode/);
    assert.throws(() => Core.setMode(stGta, 'ps4-1', 'gta5', 'game', T0), /does not support game mode/);
  });
}

runErpTests().then(() => {
  console.log(checks + ' checks passed');
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
