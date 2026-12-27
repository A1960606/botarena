import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOrders } from '../game/src/orders.js';
import { validateBid, resolveOrder, runDuel, hashDuelLog } from '../game/src/engine.js';
import { sprint, marge, taktik, zufall } from '../game/src/bots.js';

const parcel = { size: 3, ceiling: 14 }; // Cost is 9.

test('invalid bids become passes with a specific reason', () => {
  for (const [bid, capacity, reason] of [
    [8, 3, /cost/i],
    [9, 3, /cost/i],
    [15, 3, /ceiling/i],
    [10, 2, /capacity/i],
    [10.5, 3, /integer/i],
  ]) {
    const result = validateBid(bid, parcel, capacity);
    assert.equal(result.valid, false);
    assert.equal(result.pass, true);
    assert.match(result.reason, reason);
  }
});

test('bids from cost + 1 through the ceiling are valid with exact capacity', () => {
  for (const bid of [10, 14]) {
    const result = validateBid(bid, parcel, 3);
    assert.equal(result.valid, true);
    assert.equal(result.pass, false);
  }
});

test('only the lower valid bidder spends size and earns bid minus cost', () => {
  const result = resolveOrder(parcel, 14, 12, 5, 3);
  assert.equal(result.winner, 'seat2');
  assert.deepEqual(result.scoreDeltas, { seat1: 0, seat2: 3 });
  assert.deepEqual(result.capacitiesAfter, { seat1: 5, seat2: 0 });
  assert.match(result.explanation, /lower/i);
  assert.equal(resolveOrder(parcel, 12, 14).winner, 'seat1');
});

test('seat 1 has priority only on ties between valid bids', () => {
  const tie = resolveOrder(parcel, 10, 10);
  assert.equal(tie.winner, 'seat1');
  assert.match(tie.explanation, /tie.*priority/i);
  const short = resolveOrder(parcel, 10, 10, 2, 3);
  assert.equal(short.winner, 'seat2');
  assert.match(short.bids.seat1.reason, /capacity/i);
  assert.equal(resolveOrder(parcel, 9, 14).winner, 'seat2');
  assert.equal(resolveOrder(parcel, 9, 9).winner, null);
});

test('two passes leave both scores and capacities unchanged', () => {
  const result = resolveOrder(parcel, null, 0, 11, 7);
  assert.equal(result.winner, null);
  assert.deepEqual(result.scoreDeltas, { seat1: 0, seat2: 0 });
  assert.deepEqual(result.capacitiesAfter, { seat1: 11, seat2: 7 });
  assert.match(result.explanation, /pass/i);
});

test('seeds produce repeatable 30-order schedules within both integer ranges', () => {
  for (const seed of [0, 1, 12345, 0xffffffff]) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, 30);
    assert.deepEqual(generateOrders(seed), orders);
    for (const { size, ceiling } of orders) {
      assert.ok(Number.isInteger(size) && size >= 1 && size <= 5);
      assert.ok(Number.isInteger(ceiling) && ceiling >= 8 && ceiling <= 28);
    }
  }
  assert.notDeepEqual(generateOrders(0), generateOrders(1));
});

test('duel reuses the schedule, swaps seats, resets state and totals by bot, not seat', () => {
  const snapshots = { sprint: [], marge: [] };
  const watch = bot => ({
    ...bot,
    decide(state) {
      snapshots[bot.id].push(state);
      return bot.decide(state);
    },
  });
  const log = runDuel(12345, watch(sprint), watch(marge));
  const schedule = generateOrders(12345);
  assert.equal(log.seed, 12345);
  assert.deepEqual(log.botIds, ['sprint', 'marge']);
  assert.deepEqual(log.legs.map(leg => leg.botIds), [['sprint', 'marge'], ['marge', 'sprint']]);

  const totals = { sprint: 0, marge: 0 };
  for (const [legNumber, leg] of log.legs.entries()) {
    assert.deepEqual(leg.orders.map(record => record.order), schedule);
    const capacities = { seat1: 24, seat2: 24 };
    const scores = { seat1: 0, seat2: 0 };
    for (const [index, record] of leg.orders.entries()) {
      const { size, ceiling } = schedule[index];
      assert.equal(record.orderIndex, index);
      assert.match(record.explanation, /\S/);
      for (const [seat, id] of Object.entries(leg.seats)) {
        const state = snapshots[id][legNumber * 30 + index];
        assert.equal(state.orderIndex, index);
        assert.equal(state.size, size);
        assert.equal(state.ceiling, ceiling);
        assert.equal(state.ordersRemaining, 30 - index);
        assert.equal(state.remainingCapacity, capacities[seat]);
        assert.equal(state.currentScore, scores[seat]);
        assert.equal(state.history.length, index);
        if (index > 0) {
          const previous = leg.orders[index - 1];
          assert.equal(state.history.at(-1).winner, previous.winner);
          assert.deepEqual(state.history.at(-1).bids, {
            seat1: previous.bids.seat1.bid, seat2: previous.bids.seat2.bid,
          });
        }
      }
      if (record.winner !== null) {
        const seat = record.winner;
        const { bid, valid } = record.bids[seat];
        assert.equal(valid, true);
        assert.equal(record.winnerBotId, leg.seats[seat]);
        capacities[seat] -= size;
        scores[seat] += bid - 3 * size;
        assert.ok(capacities[seat] >= 0);
      }
      assert.deepEqual(record.capacitiesAfter, capacities);
      assert.deepEqual(record.scoresAfter, scores);
    }
    assert.deepEqual(leg.scores, scores);
    for (const [seat, id] of Object.entries(leg.seats)) totals[id] += scores[seat];
  }
  assert.deepEqual(log.totals, totals);
  assert.notEqual(totals.sprint, totals.marge);
  assert.equal(log.winnerBotId, totals.sprint > totals.marge ? 'sprint' : 'marge');
});

test('a bot cannot reveal its sealed bid through the other seat’s state', () => {
  const seen = [];
  const writer = { ...sprint, decide(state) {
    state.order.secret = 8;
    if (state.history.length) state.history.at(-1).bids.secret = 8;
    return 8;
  } };
  const reader = { ...marge, decide(state) {
    seen.push(state);
    return null;
  } };
  runDuel(23, writer, reader);
  assert.equal(seen.length, 60);
  for (const state of seen) {
    assert.equal(state.order.secret, undefined);
    assert.equal(state.history.at(-1)?.bids.secret, undefined);
  }
});

test('seat priority balances out over both legs for identical strategies', () => {
  const log = runDuel(47, sprint, { ...sprint, id: 'twin' });
  assert.ok(log.totals.sprint > 0);
  assert.equal(log.totals.sprint, log.totals.twin);
  assert.equal(log.winnerBotId, null);
});

test('invalid offers are recorded as passes with reasons, never winners', () => {
  const underbidder = { ...sprint, id: 'under', decide: state => 3 * state.size };
  const log = runDuel(5, underbidder, sprint);
  assert.equal(log.totals.under, 0);
  assert.equal(log.winnerBotId, sprint.id);
  for (const leg of log.legs) {
    const seat = leg.botIds[0] === underbidder.id ? 'seat1' : 'seat2';
    for (const record of leg.orders) {
      assert.equal(record.bids[seat].pass, true);
      assert.match(record.bids[seat].reason, /cost/i);
      assert.equal(record.capacitiesAfter[seat], 24);
    }
  }
});

test('same seed and bots reproduce the exact JSON and canonical short hash', () => {
  const first = runDuel(81, taktik, zufall);
  const other = runDuel(82, taktik, zufall);
  const again = runDuel(81, taktik, zufall);
  assert.equal(JSON.stringify(first), JSON.stringify(again));
  assert.match(first.hash, /^[0-9a-f]{8,12}$/i);
  assert.equal(again.hash, first.hash);
  assert.notEqual(first.hash, other.hash);
  assert.equal(hashDuelLog(Object.fromEntries(Object.entries(first).reverse())), first.hash);
});

test('exported duel JSON round-trips with all records and a verifiable hash', () => {
  const log = runDuel(2025, zufall, marge);
  const restored = JSON.parse(JSON.stringify(log, null, 2));
  assert.deepEqual(restored, log);
  assert.equal(hashDuelLog(restored), log.hash);
  restored.legs[0].orders[0].explanation += ' edited';
  assert.notEqual(hashDuelLog(restored), log.hash);
});
