import test from 'node:test';
import assert from 'node:assert/strict';
import { leaderboard, compareVersions } from '../game/src/engine.js';
import { generateOrders } from '../game/src/orders.js';
import {
  builtInBots, sprint, marge, taktik, taktikV1, taktikV2, zufall,
} from '../game/src/bots.js';

test('Sprint, Marge and Taktik pursue distinct bidding strategies', () => {
  const state = { size: 3, ceiling: 24, remainingCapacity: 24, ordersRemaining: 4 };
  assert.equal(sprint.decide(state), 10);
  assert.equal(sprint.decide({ ...state, ceiling: 9 }), 0);
  assert.equal(sprint.decide({ ...state, remainingCapacity: 2 }), 0);
  assert.equal(marge.decide({ ...state, ceiling: 10 }), 0);
  assert.ok(marge.decide(state) > 10 && marge.decide(state) <= state.ceiling);
  const scarce = { ...state, remainingCapacity: 3 };
  assert.ok(taktik.decide(state) < taktik.decide(scarce));
  assert.notEqual(taktikV1.decide(state), taktikV2.decide(state));
});

test('Zufall-fix bids are valid and reproducible independent of call order', () => {
  const state = { size: 3, ceiling: 24, remainingCapacity: 3, duelSeed: 77, botId: zufall.id };
  const bid = orderIndex => zufall.decide({ ...state, orderIndex });
  const bids = Array.from({ length: 30 }, (_, index) => bid(index));
  assert.ok(bids.every(value => Number.isInteger(value) && value > 9 && value <= 24));
  assert.ok(new Set(bids).size > 1);
  for (let index = 29; index >= 0; index--) assert.equal(bid(index), bids[index]);
  const otherSeed = bids.map((_, orderIndex) => zufall.decide({ ...state, duelSeed: 78, orderIndex }));
  assert.notDeepEqual(otherSeed, bids);
});

// Derive standings from recorded outcomes rather than from another leaderboard call.
function checkResults(row, duels) {
  const wins = duels.filter(log => log.winnerBotId === row.id).length;
  const draws = duels.filter(log => log.winnerBotId === null).length;
  assert.equal(row.duels, duels.length);
  assert.equal(row.wins, wins);
  assert.equal(row.draws, draws);
  assert.equal(row.losses, duels.length - wins - draws);
  assert.equal(row.points, 3 * wins + draws);
  return duels.reduce((total, log) => total + log.totals[row.id], 0);
}

test('leaderboard plays each unique built-in pair exactly once and sorts by league points', () => {
  const ids = new Set(builtInBots.map(bot => bot.id));
  assert.equal(ids.size, builtInBots.length, 'duplicate built-in bot id');
  assert.deepEqual(ids, new Set(['sprint', 'marge', 'taktik-v1', 'taktik-v2', 'zufall']));
  const { rows, matches } = leaderboard(builtInBots, [42]);
  const count = ids.size;
  assert.equal(rows.length, count);
  assert.equal(matches.length, count * (count - 1) / 2);
  assert.equal(new Set(matches.map(({ duel }) => [...duel.botIds].sort().join('/'))).size, matches.length);
  for (const [index, row] of rows.entries()) {
    const duels = matches.map(match => match.duel).filter(log => log.botIds.includes(row.id));
    assert.equal(duels.length, count - 1);
    const score = checkResults(row, duels);
    assert.equal(row.averageDuelScore, score / duels.length);
    if (index > 0) assert.ok(rows[index - 1].points >= row.points);
  }
  const sum = field => rows.reduce((total, row) => total + row[field], 0);
  assert.equal(sum('wins'), sum('losses'));
  assert.equal(sum('wins') + sum('draws') / 2, matches.length);
});

test('two wins award six points; two pass-only bots each take one point for their draw', () => {
  const passive = id => ({ id, name: id, version: '1', decide: () => null });
  const { rows } = leaderboard([passive('one'), sprint, passive('two')], [1]);
  assert.deepEqual(rows.map(({ wins, draws, losses, points }) => [wins, draws, losses, points]), [
    [2, 0, 0, 6], [0, 1, 1, 1], [0, 1, 1, 1],
  ]);
});

test('version comparison pairs identical fixtures and reports every changed order exactly once', () => {
  const opponents = [sprint, marge, zufall];
  const seeds = [12, 27, 53];
  const { aggregate, matches, changedOrders } = compareVersions(taktikV1, taktikV2, opponents, seeds);
  const fixtures = new Set(opponents.flatMap(bot => seeds.map(seed => `${bot.id}/${seed}`)));
  const changes = new Map();
  for (const { opponent, seed, duelX, duelY } of matches) {
    assert.ok(fixtures.delete(`${opponent}/${seed}`));
    assert.deepEqual(duelX.botIds, [taktikV1.id, opponent]);
    assert.deepEqual(duelY.botIds, [taktikV2.id, opponent]);
    assert.deepEqual(duelX.orders, generateOrders(seed));
    assert.deepEqual(duelY.orders, duelX.orders);
    for (const [leg, first] of duelX.legs.entries()) {
      for (const [index, x] of first.orders.entries()) {
        const y = duelY.legs[leg].orders[index];
        // Compare seats: both versions winning is not a change of outcome.
        if (x.winner !== y.winner) {
          changes.set(`${opponent}/${seed}/${leg + 1}/${index}`, [x.order, x.winnerBotId, y.winnerBotId]);
        }
      }
    }
  }
  assert.equal(fixtures.size, 0);
  const xScore = checkResults(aggregate.x, matches.map(match => match.duelX));
  const yScore = checkResults(aggregate.y, matches.map(match => match.duelY));
  assert.equal(aggregate.x.score, xScore);
  assert.equal(aggregate.y.score, yScore);
  assert.equal(aggregate.scoreDelta, xScore - yScore);
  assert.ok(changes.size > 0);
  for (const { opponent, seed, leg, orderIndex, order, winnerX, winnerY } of changedOrders) {
    const key = `${opponent}/${seed}/${leg}/${orderIndex}`;
    assert.deepEqual([order, winnerX, winnerY], changes.get(key), key);
    changes.delete(key);
  }
  assert.equal(changes.size, 0);
});

test('renaming the same strategy does not create spurious winner changes', () => {
  const twin = { ...sprint, id: 'twin' };
  const comparison = compareVersions(sprint, twin, [marge], [73]);
  assert.equal(comparison.aggregate.scoreDelta, 0);
  assert.deepEqual(comparison.changedOrders, []);
});
