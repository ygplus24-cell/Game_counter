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
  assert.strictEqual(def.layout, 7);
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
  assert.strictEqual(def.erp.enabled, false);
  assert.strictEqual(def.erp.projectId, '');
  assert.strictEqual(def.erp.apiKey, '');
  assert.strictEqual(def.erp.databaseId, '');
  assert.strictEqual(def.erp.collection, 'erp_state');
  assert.strictEqual(def.erp.docId, 'main');
  assert.strictEqual(def.erp.category, 'Game Revenue');
  assert.strictEqual(def.erp.branch, 'Main Branch');
});

check(() => {
  // Garbage inputs must never crash
  for (const g of [null, undefined, 42, 'bad', [], { business: '   ', interval: -5, stations: [{ id: '' }] }]) {
    const m = Core.mergeSettings(g);
    assert.strictEqual(m.business, 'PlusZone');
    assert.strictEqual(m.interval, 10);
    assert.strictEqual(m.stations.length, 6);
    assert.strictEqual(m.layout, 7);
  }
  // Migration from old layout clears disconnected Plus Game Zone Firebase project
  const mLegacyFirebase = Core.mergeSettings({
    layout: 6,
    erp: {
      enabled: true,
      projectId: 'gen-lang-client-0153646909',
      apiKey: 'AIzaSyCxEIQmh5Ym5R3X3bt8ZRp0YlaNvO3cT94',
      databaseId: 'ai-studio-pluszonefinancee-81b56110-6dcb-4d53-93e5-bd5cf918283',
      wallets: [{ id: 'w1', name: 'Cash', type: 'CASH' }],
      category: 'Daily Income'
    }
  });
  assert.strictEqual(mLegacyFirebase.layout, 7);
  assert.strictEqual(mLegacyFirebase.erp.enabled, false);
  assert.strictEqual(mLegacyFirebase.erp.projectId, '');
  assert.strictEqual(mLegacyFirebase.erp.apiKey, '');
  assert.strictEqual(mLegacyFirebase.erp.databaseId, '');
  assert.deepStrictEqual(mLegacyFirebase.erp.wallets, []);
  assert.strictEqual(mLegacyFirebase.erp.category, 'Game Revenue');
  assert.strictEqual(mLegacyFirebase.erp.branch, 'Main Branch');

  // Migration from old layout + valid custom ERP disconnects sync on upgrade while keeping custom projectId
  const m2 = Core.mergeSettings({
    layout: 2,
    business: '  MyShop  ',
    interval: 15.4,
    carMode: 'time',
    extraAmounts: [10, -5, 20, 30, 40, 50, 60, 70, 80, 90],
    erp: { enabled: true, projectId: 'proj-1', collection: 123 }
  });
  assert.strictEqual(m2.layout, 7);
  assert.strictEqual(m2.business, 'MyShop');
  assert.strictEqual(m2.interval, 15);
  assert.strictEqual(m2.carMode, 'time');
  assert.strictEqual(m2.extraAmounts.length, 8);
  assert.strictEqual(m2.floatingBubble, true);
  assert.strictEqual(m2.erp.enabled, false);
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

  // Manage moved charges (+/- on moved game count and moved timer minutes, even if moved to a station without that activity)
  Core.adjustCount(st, 'ps4-1', null, 1, T0 + 10 * 60000, 'ps5-1:fc-single');
  assert.strictEqual(j2.session.items['ps5-1:fc-single'].count, 6);
  Core.adjustCount(st, 'ps4-1', null, -1, T0 + 10 * 60000, 'ps5-1:fc-single');
  assert.strictEqual(j2.session.items['ps5-1:fc-single'].count, 5);
  Core.adjustTime(st, 'ps4-1', null, 2, T0 + 10 * 60000, 'ps5-1:gta6');
  assert.strictEqual(Core.itemMs(j2.session.items['ps5-1:gta6'], T0 + 10 * 60000), 7 * 60000);
  Core.adjustTime(st, 'ps4-1', null, -1, T0 + 10 * 60000, 'ps5-1:gta6');
  assert.strictEqual(Core.itemMs(j2.session.items['ps5-1:gta6'], T0 + 10 * 60000), 6 * 60000);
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
  assert.throws(() => Core.finishSession(st, 'vr', false, T0 + 5000), /Customer name is required/);
  assert.throws(() => Core.finishSession(st, 'vr', false, T0 + 5000, '', '', '   '), /Customer name is required/);
  const fin = Core.finishSession(st, 'vr', false, T0 + 5000, '', '', '  Abebe  ');
  assert.strictEqual(fin.discarded, false);
  assert.strictEqual(fin.session.total, 60);
  assert.strictEqual(fin.session.paid, false);
  assert.strictEqual(fin.session.customerName, 'Abebe');
  assert.ok(Core.logText(fin.session.log[fin.session.log.length - 1]).includes('Abebe'));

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
  Core.finishSession(st, 'vr', false, sun + 1000, '', '', 'Kebede');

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
      if (upd.transactions) serverDoc.fields.transactions = upd.transactions;
      if (upd.receivables) serverDoc.fields.receivables = upd.receivables;
      if (upd.auditLogs) serverDoc.fields.auditLogs = upd.auditLogs;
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

  // Payment wallets (Cash, Telebirr, CBE, E-birr) on finish, setPaid, correctSession, report, and ERP alias mapping
  check(() => {
    const st = Core.createState(null, []);
    Core.ensureActiveSessions(st, T0);
    const wallets = Core.availableWallets(st.settings);
    assert.deepStrictEqual(wallets.map(w => w.name), ['Cash', 'Telebirr', 'CBE', 'E-birr']);

    Core.adjustCount(st, 'ps5-1', 'fc-single', 2, T0 + 1000); // 40 Telebirr
    const finTel = Core.finishSession(st, 'ps5-1', true, T0 + 2000, 'telebirr', 'Telebirr');
    assert.strictEqual(finTel.session.walletId, 'telebirr');
    assert.strictEqual(finTel.session.walletName, 'Telebirr');
    assert.ok(Core.logText(finTel.session.log[finTel.session.log.length - 1]).includes('Telebirr'));

    Core.adjustCount(st, 'ps5-2', 'fc-single', 3, T0 + 3000); // 60 CBE
    const finCbe = Core.finishSession(st, 'ps5-2', true, T0 + 4000, 'cbe');
    assert.strictEqual(finCbe.session.walletId, 'cbe');
    assert.strictEqual(finCbe.session.walletName, 'CBE');

    Core.adjustCount(st, 'vr', 'vr', 1, T0 + 5000); // 30 Unpaid -> then paid via E-birr
    const finUnpaid = Core.finishSession(st, 'vr', false, T0 + 6000, 'ebirr', '', 'Dawit');
    assert.strictEqual(finUnpaid.session.paid, false);
    assert.strictEqual(finUnpaid.session.customerName, 'Dawit');
    assert.strictEqual(finUnpaid.session.walletId, undefined);
    Core.setPaid(st, finUnpaid.session.id, true, T0 + 7000, 'ebirr');
    assert.strictEqual(finUnpaid.session.walletId, 'ebirr');
    assert.strictEqual(finUnpaid.session.walletName, 'E-birr');
    assert.strictEqual(finUnpaid.session.customerName, 'Dawit');

    // Marking a paid session without customerName back to unpaid requires a customer name
    assert.throws(() => Core.setPaid(st, finTel.session.id, false, T0 + 7500), /Customer name is required/);
    Core.setPaid(st, finTel.session.id, false, T0 + 7600, '', 'Yonas');
    assert.strictEqual(finTel.session.paid, false);
    assert.strictEqual(finTel.session.customerName, 'Yonas');
    assert.throws(() => Core.correctSession(st, finTel.session.id, { customerName: '' }, 'Clear name', T0 + 7700), /Customer name is required/);
    assert.deepStrictEqual(Core.recentCustomerNames(st.sessions, 5), ['Dawit', 'Yonas']);

    // Correct wallet from CBE to Cash
    Core.correctSession(st, finCbe.session.id, { walletId: 'cash' }, 'Customer paid cash', T0 + 8000);
    assert.strictEqual(finCbe.session.walletId, 'cash');
    assert.strictEqual(finCbe.session.walletName, 'Cash');

    const dayRng = Core.reportRange('day', Core.formatDateInput(T0), null, null, T0);
    const rep = Core.buildReport(st.sessions, dayRng.startMs, dayRng.endMs, st.settings);
    assert.strictEqual(rep.collected, 90);
    assert.strictEqual(rep.unpaid, 40);
    assert.deepStrictEqual(
      rep.byWallet.map(w => [w.name, w.amount]),
      [['Cash', 60], ['E-birr', 30]]
    );
  });

  // ERP alias resolution & Plus Game Zone transaction/audit shape
  const defCfg = Core.defaultSettings().erp;
  const built = ERP.buildTransaction(
    { id: 'S-LOCAL-1', stationId: 'ps5-1', items: {}, paid: true, walletId: 'telebirr', walletName: 'Telebirr', customerName: 'Dawit', finishedAt: T0 },
    defCfg,
    40,
    1,
    T0
  );
  assert.strictEqual(built.tx.id, 'tx-counter-S-LOCAL-1');
  assert.strictEqual(built.tx.category, 'Game Revenue');
  assert.strictEqual(built.tx.branch, 'Main Branch');
  assert.strictEqual(built.tx.refType, 'GAME_SESSION');
  assert.strictEqual(built.tx.refId, 'ps5-1');
  assert.ok(built.tx.notes.includes('customer: Dawit'));
  assert.strictEqual(built.audit.id, 'audit-counter-S-LOCAL-1');
  assert.strictEqual(built.audit.entityId, 'tx-counter-S-LOCAL-1');
  assert.strictEqual(built.audit.branch, 'Main Branch');

  const aliasPush = await ERP.push(cfg, [built], 'Op', { fetch: mockFetch, now: T0 });
  assert.strictEqual(aliasPush.txIds[0], 'tx-counter-S-LOCAL-1');
  checks++;

  // Receivables grouping, partial/full collection, customer phone, report byCustomer, and ERP receivable sync
  const stRec = Core.createState(null, []);
  Core.ensureActiveSessions(stRec, T0);
  Core.adjustCount(stRec, 'ps5-1', 'fc-single', 3, T0 + 100); // 60 -> unpaid 0 deposit
  const fRec1 = Core.finishSession(stRec, 'ps5-1', false, T0 + 200, '', '', 'Abebe', '0911223344');
  assert.strictEqual(fRec1.session.customerPhone, '0911223344');
  assert.strictEqual(Core.receivableBalance(fRec1.session), 60);

  Core.adjustCount(stRec, 'ps5-2', 'fc-single', 2, T0 + 300); // 40 -> same customer case-insensitive
  Core.addDeposit(stRec, 'ps5-2', 10, T0 + 350);
  const fRec2 = Core.finishSession(stRec, 'ps5-2', false, T0 + 400, '', '', 'abebe');
  assert.strictEqual(Core.receivableBalance(fRec2.session), 30);

  let recGrp = Core.buildReceivables(stRec.sessions);
  assert.strictEqual(recGrp.count, 2);
  assert.strictEqual(recGrp.totalDue, 90);
  assert.strictEqual(recGrp.customers.length, 1);
  assert.strictEqual(recGrp.customers[0].due, 90);
  assert.strictEqual(recGrp.customers[0].phone, '0911223344');
  const recentRecCust = Core.recentCustomers(stRec.sessions, 5);
  assert.strictEqual(recentRecCust[0].openDue, 90);
  assert.strictEqual(recentRecCust[0].phone, '0911223344');

  const dayRngRec = Core.reportRange('day', Core.formatDateInput(T0), null, null, T0);
  const repRec = Core.buildReport(stRec.sessions, dayRngRec.startMs, dayRngRec.endMs, stRec.settings);
  assert.strictEqual(repRec.unpaid, 90);
  assert.strictEqual(repRec.byCustomer.length, 1);
  assert.strictEqual(repRec.byCustomer[0].amount, 90);

  // 0-deposit unpaid session is pending receivable sync even with delta === 0
  assert.strictEqual(Core.erpDelta(fRec1.session), 0);
  assert.strictEqual(Core.erpPendingReceivables(stRec.sessions, cfg).length, 2);

  // Push 0-deposit receivable to ERP
  const builtRec1 = ERP.buildReceivable(fRec1.session, defCfg, T0 + 500);
  assert.strictEqual(builtRec1.rec.id, 'rec-counter-' + fRec1.session.id);
  assert.strictEqual(builtRec1.rec.status, 'UNPAID');
  assert.strictEqual(builtRec1.rec.remainingAmount, 60);
  assert.strictEqual(builtRec1.rec.customerPhone, '0911223344');

  const recPush1 = await ERP.push(cfg, [], 'Op', { fetch: mockFetch, now: T0 + 500, receivables: [builtRec1] });
  assert.deepStrictEqual(recPush1.recIds, [builtRec1.rec.id]);
  assert.deepStrictEqual(lastCommitBody.writes[0].updateMask.fieldPaths, ['transactions', 'receivables', 'auditLogs', 'updatedAt', 'updatedBy']);
  fRec1.session.erp = { sent: 0, txIds: [], recSig: Core.erpReceivableSig(fRec1.session) };

  // Partial payment 25 ETB via Telebirr
  assert.throws(() => Core.payReceivable(stRec, fRec1.session.id, 100, T0 + 600, 'telebirr'), /exceeds remaining balance/);
  const partRes = Core.payReceivable(stRec, fRec1.session.id, 25, T0 + 600, 'telebirr');
  assert.strictEqual(partRes.settled, false);
  assert.strictEqual(partRes.remaining, 35);
  assert.strictEqual(Core.erpDelta(fRec1.session), 25);
  assert.strictEqual(Core.erpPendingReceivables(stRec.sessions, cfg).length, 2); // fRec1 changed from UNPAID -> PARTIAL

  // Push partial payment tx + updated receivable (upserts in place!)
  const partTx = ERP.buildTransaction(fRec1.session, defCfg, 25, 1, T0 + 600);
  const partRecBuilt = ERP.buildReceivable(fRec1.session, defCfg, T0 + 600);
  assert.strictEqual(partRecBuilt.rec.status, 'PARTIAL');
  assert.strictEqual(partRecBuilt.rec.paidAmount, 25);
  assert.strictEqual(partRecBuilt.rec.remainingAmount, 35);
  await ERP.push(cfg, [partTx], 'Op', { fetch: mockFetch, now: T0 + 600, receivables: [partRecBuilt] });
  fRec1.session.erp = { sent: 25, txIds: [partTx.tx.id], recSig: Core.erpReceivableSig(fRec1.session) };

  // Remaining 35 ETB settled via CBE
  const fullRes = Core.payReceivable(stRec, fRec1.session.id, 35, T0 + 700, 'cbe');
  assert.strictEqual(fullRes.settled, true);
  assert.strictEqual(fRec1.session.paid, true);
  assert.strictEqual(fRec1.session.walletId, 'cbe');
  assert.strictEqual(Core.receivableBalance(fRec1.session), 0);
  assert.strictEqual(Core.erpDelta(fRec1.session), 35);

  const settleTx = ERP.buildTransaction(fRec1.session, defCfg, 35, 2, T0 + 700);
  const settleRecBuilt = ERP.buildReceivable(fRec1.session, defCfg, T0 + 700);
  assert.strictEqual(settleRecBuilt.rec.status, 'PAID');
  assert.strictEqual(settleRecBuilt.rec.remainingAmount, 0);
  await ERP.push(cfg, [settleTx], 'Op', { fetch: mockFetch, now: T0 + 700, receivables: [settleRecBuilt] });
  const afterRecDoc = ERP.fromFields(serverDoc.fields);
  const recEntries = afterRecDoc.receivables.filter(r => r.id === builtRec1.rec.id);
  assert.strictEqual(recEntries.length, 1); // upserted cleanly without duplicating
  assert.strictEqual(recEntries[0].status, 'PAID');
  assert.strictEqual(recEntries[0].paidAmount, 60);

  // Correcting phone updates audit trail
  Core.correctSession(stRec, fRec2.session.id, { customerPhone: '0922334455' }, 'Added phone', T0 + 800);
  assert.strictEqual(fRec2.session.customerPhone, '0922334455');
  checks++;

  // Saved receivable customers directory, auto-remembering, search filter, and ERP customer sync
  check(() => {
    const stCust = Core.createState(null, []);
    Core.ensureActiveSessions(stCust, T0);

    // Explicitly save a customer before any session
    assert.strictEqual(Core.rememberCustomer(stCust.settings, 'Dawit', '0911111111', T0), true);
    assert.strictEqual(stCust.settings.customers.length, 1);
    assert.strictEqual(stCust.settings.customers[0].phone, '0911111111');

    // Re-remembering same name without phone preserves existing phone and avoids duplicate
    Core.rememberCustomer(stCust.settings, 'dawit', '', T0 + 100);
    assert.strictEqual(stCust.settings.customers.length, 1);
    assert.strictEqual(stCust.settings.customers[0].phone, '0911111111');

    // Finish unpaid session auto-remembers new customer
    Core.adjustCount(stCust, 'ps5-1', 'fc-single', 2, T0 + 200); // 40
    Core.finishSession(stCust, 'ps5-1', false, T0 + 300, '', '', 'Yonas', '0922222222');
    assert.strictEqual(stCust.settings.customers.length, 2);
    assert.strictEqual(stCust.settings.customers[0].name, 'Yonas');

    // setPaid(..., false, ...) and correctSession({ customerName }) also remember customers
    Core.adjustCount(stCust, 'ps5-2', 'fc-single', 1, T0 + 400); // 20
    const paidFin = Core.finishSession(stCust, 'ps5-2', true, T0 + 500, 'cash');
    Core.setPaid(stCust, paidFin.session.id, false, T0 + 600, '', 'Hanna', '0933333333');
    assert.ok(stCust.settings.customers.some(c => c.name === 'Hanna' && c.phone === '0933333333'));

    Core.correctSession(stCust, paidFin.session.id, { customerName: 'Samuel', customerPhone: '0944444444' }, 'Updated customer', T0 + 700);
    assert.ok(stCust.settings.customers.some(c => c.name === 'Samuel' && c.phone === '0944444444'));

    // mergeSettings preserves customers cleanly across reloads & backups
    const reloadedSettings = Core.mergeSettings(JSON.parse(JSON.stringify(stCust.settings)));
    assert.strictEqual(reloadedSettings.customers.length, 4);

    // savedCustomers lists all remembered + openDue, and filters by name or phone
    const allSaved = Core.savedCustomers(reloadedSettings, stCust.sessions, '');
    assert.strictEqual(allSaved.length, 4);
    const yonasMatch = Core.savedCustomers(reloadedSettings, stCust.sessions, 'yon');
    assert.strictEqual(yonasMatch.length, 1);
    assert.strictEqual(yonasMatch[0].name, 'Yonas');
    assert.strictEqual(yonasMatch[0].openDue, 40);
    const phoneMatch = Core.savedCustomers(reloadedSettings, stCust.sessions, '091111');
    assert.strictEqual(phoneMatch.length, 1);
    assert.strictEqual(phoneMatch[0].name, 'Dawit');

    // forgetCustomer removes case-insensitively
    assert.strictEqual(Core.forgetCustomer(reloadedSettings, 'DAWIT'), true);
    assert.strictEqual(reloadedSettings.customers.length, 3);
    assert.strictEqual(Core.forgetCustomer(reloadedSettings, 'missing'), false);

    // syncSavedCustomers merges session history + ERP customers without duplicates
    assert.strictEqual(Core.syncSavedCustomers(reloadedSettings, stRec.sessions, [
      { name: 'Yonas', phone: '', updatedAt: T0 },
      { name: 'Bekele', phone: '0955555555', updatedAt: T0 + 900 }
    ]), true);
    assert.ok(reloadedSettings.customers.some(c => c.name === 'Bekele' && c.phone === '0955555555'));
    assert.ok(reloadedSettings.customers.some(c => c.name.toLowerCase() === 'abebe' && c.phone === '0922334455'));
  });

  // ERP.test returns deduplicated customers from receivables
  const testWithRecRes = await ERP.test(cfg, { fetch: mockFetch });
  assert.ok(Array.isArray(testWithRecRes.customers));
  assert.ok(testWithRecRes.customers.some(c => c.name === 'Abebe' && c.phone === '0911223344'));
  checks++;

  // Exact-minute billing: setBillByMinute, logTimeFinished, timerAction billByMinute, moveSession, correctSession
  check(() => {
    const stExact = Core.createState(null, []);
    Core.ensureActiveSessions(stExact, T0);

    // PS5 1 GTA 6 is 30 ETB / 10 min => 7 min exact = 21 ETB, 8 min exact = 24 ETB
    Core.timerAction(stExact, 'ps5-1', 'gta6', 'start', T0, 0);
    let active5 = Core.activeSessionFor(stExact, 'ps5-1');
    let gtaIt = active5.items['ps5-1:gta6'];
    // Default block billing charges full 10-min block (30 ETB) at 7 min
    assert.strictEqual(Core.itemCharge(gtaIt, T0 + 7 * 60000).total, 30);

    // Enabling exact minute billing charges 7 * 3 = 21 ETB, and 8 * 3 = 24 ETB
    Core.setBillByMinute(stExact, 'ps5-1', 'gta6', true, T0 + 7 * 60000);
    const ch7 = Core.itemCharge(gtaIt, T0 + 7 * 60000);
    assert.strictEqual(ch7.billByMinute, true);
    assert.strictEqual(ch7.billedMin, 7);
    assert.strictEqual(ch7.total, 21);
    const ch8 = Core.itemCharge(gtaIt, T0 + 8 * 60000);
    assert.strictEqual(ch8.billedMin, 8);
    assert.strictEqual(ch8.total, 24);

    // Finishing with { billByMinute: false } switches back to block billing cleanly
    Core.timerAction(stExact, 'ps5-1', 'gta6', 'finish', T0 + 7 * 60000, { billByMinute: false });
    assert.strictEqual(Core.itemCharge(gtaIt, T0 + 7 * 60000).total, 30);

    // Starting and finishing FC27 on PS5 1 (20/10) with billByMinute: true for 8m => 16 ETB
    Core.setMode(stExact, 'ps5-1', 'fc-single', 'time', T0 + 7 * 60000);
    Core.timerAction(stExact, 'ps5-1', 'fc-single', 'start', T0 + 7 * 60000, { backMin: 0, billByMinute: true });
    Core.timerAction(stExact, 'ps5-1', 'fc-single', 'finish', T0 + 15 * 60000);
    assert.strictEqual(Core.itemCharge(active5.items['ps5-1:fc-single'], T0 + 15 * 60000).total, 16);

    // Both GTA 6 (30) + FC27 (16) = 46 ETB in session total
    assert.strictEqual(Core.sessionTotal(active5, T0 + 15 * 60000), 46);

    // PS4 2 FC27 (15 ETB / 10 min): logTimeFinished 7 min exact => 10.5 ETB
    Core.setMode(stExact, 'ps4-2', 'fc-single', 'time', T0);
    assert.throws(() => Core.logTimeFinished(stExact, 'ps4-2', 'fc-single', 0, T0), /between 1 and 600/);
    const logged = Core.logTimeFinished(stExact, 'ps4-2', 'fc-single', 7, T0, { billByMinute: true });
    assert.strictEqual(Core.timerStatus(logged), 'done');
    assert.strictEqual(Core.itemCharge(logged, T0).total, 10.5);
    const sPs42 = Core.activeSessionFor(stExact, 'ps4-2');
    assert.ok(Core.logText(sPs42.log[sPs42.log.length - 1]).includes('logged 7 min (exact min)'));

    // Already-started line rejects logTimeFinished
    assert.throws(() => Core.logTimeFinished(stExact, 'ps4-2', 'fc-single', 5, T0), /already started/);

    // moveSession preserves separate lines when billByMinute differs on the exact same item key
    Core.setMode(stExact, 'ps4-3', 'fc-single', 'time', T0);
    Core.logTimeFinished(stExact, 'ps4-3', 'fc-single', 10, T0, { billByMinute: false });
    const sPs43 = Core.activeSessionFor(stExact, 'ps4-3');
    Core.moveSession(stExact, sPs42.id, 'ps4-3', T0 + 1000);
    assert.strictEqual(Core.sessionTotal(sPs43, T0 + 1000), 25.5); // 15 block + 10.5 exact
    // Now start a fresh session on ps4-2 with block billing (billByMinute: false) and move it to ps4-3 too
    Core.setMode(stExact, 'ps4-2', 'fc-single', 'time', T0 + 2000);
    Core.logTimeFinished(stExact, 'ps4-2', 'fc-single', 10, T0 + 2000, { billByMinute: false });
    const sPs42b = Core.activeSessionFor(stExact, 'ps4-2');
    Core.moveSession(stExact, sPs42b.id, 'ps4-3', T0 + 3000);
    assert.strictEqual(Core.sessionTotal(sPs43, T0 + 3000), 40.5); // 15 + 10.5 exact + 15 block kept separate

    // correctSession can toggle billByMinute and records audit diff
    const finExact = Core.finishSession(stExact, 'ps5-1', true, T0 + 20 * 60000, 'cash');
    assert.strictEqual(finExact.session.total, 46);
    Core.correctSession(stExact, finExact.session.id, {
      items: { 'ps5-1:gta6': { billByMinute: true } }
    }, 'Player only played 7 min', T0 + 21 * 60000);
    assert.strictEqual(finExact.session.total, 37); // 21 + 16
    assert.ok(finExact.session.audit[0].changes.some(c => c.field.includes('billing') && c.to === 'exact min'));
  });
}

runErpTests().then(() => {
  console.log(checks + ' checks passed');
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
