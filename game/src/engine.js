import { generateOrders, ORDER_COUNT } from './orders.js';
import { hashSeed } from './rng.js';

export const STARTING_CAPACITY = 24;
export const PASS = 0;

function botId(bot, fallback) {
  return String(bot?.id ?? bot?.name ?? fallback);
}

function botInfo(bot, fallback) {
  return {
    id: botId(bot, fallback),
    name: String(bot?.name ?? bot?.id ?? fallback),
    version: String(bot?.version ?? '1.0'),
  };
}

/** Validate one hidden bid against the order and the bidder's capacity. */
export function validateBid(first, second, third) {
  // The documented form is validateBid(bid, order, remainingCapacity).
  // Accept validateBid(order, bid, remainingCapacity) too for small integrations.
  let bid = first;
  let order = second;
  let remainingCapacity = third;
  if (first && typeof first === 'object' && (typeof second === 'number' || second == null)) {
    order = first;
    bid = second;
  }
  const size = Number(order?.size ?? 0);
  const ceiling = Number(order?.ceiling ?? 0);
  const capacity = Number(remainingCapacity ?? 0);
  const cost = 3 * size;
  const common = { bid: bid == null ? null : bid, size, ceiling, cost, remainingCapacity: capacity };

  if (bid == null || bid === 0 || bid === 'pass' || bid === 'PASS') {
    return { ...common, valid: false, pass: true, reason: 'pass', code: 'pass' };
  }
  if (!Number.isInteger(bid)) {
    return { ...common, valid: false, pass: true, reason: 'non-integer bid', code: 'non-integer' };
  }
  if (size <= 0) {
    return { ...common, valid: false, pass: true, reason: 'invalid order size', code: 'invalid-order' };
  }
  if (size > capacity) {
    return { ...common, valid: false, pass: true, reason: 'insufficient capacity', code: 'insufficient-capacity' };
  }
  if (bid <= cost) {
    return { ...common, valid: false, pass: true, reason: 'bid below cost', code: 'below-cost' };
  }
  if (bid > ceiling) {
    return { ...common, valid: false, pass: true, reason: 'bid above ceiling', code: 'above-ceiling' };
  }
  return { ...common, valid: true, pass: false, reason: 'valid bid', code: 'valid' };
}

function reasonForDecision(validation, decisionError = null) {
  if (decisionError) return { ...validation, valid: false, pass: true, reason: `decision error: ${decisionError}`, code: 'decision-error' };
  return validation;
}

/** Resolve one order after both hidden bids have been validated. */
export function resolveOrder(order, firstBid, secondBid, firstCapacity = STARTING_CAPACITY, secondCapacity = STARTING_CAPACITY) {
  let capacity1 = firstCapacity;
  let capacity2 = secondCapacity;
  if (firstCapacity && typeof firstCapacity === 'object') {
    capacity1 = firstCapacity.seat1 ?? firstCapacity[0] ?? STARTING_CAPACITY;
    capacity2 = firstCapacity.seat2 ?? firstCapacity[1] ?? secondCapacity ?? STARTING_CAPACITY;
  }
  const one = validateBid(firstBid, order, capacity1);
  const two = validateBid(secondBid, order, capacity2);
  let winner = null;
  let explanation;
  if (one.valid && two.valid) {
    if (one.bid <= two.bid) {
      winner = 'seat1';
      explanation = one.bid === two.bid
        ? 'seat 1 won: tie — seat priority'
        : 'seat 1 won: lower bid';
    } else {
      winner = 'seat2';
      explanation = 'seat 2 won: lower bid';
    }
  } else if (one.valid) {
    winner = 'seat1';
    explanation = `seat 1 won: opponent passed (${two.reason})`;
  } else if (two.valid) {
    winner = 'seat2';
    explanation = `seat 2 won: opponent passed (${one.reason})`;
  } else if (one.reason === 'pass' && two.reason === 'pass') {
    explanation = 'no winner: both passed';
  } else {
    explanation = `no winner: seat 1 ${one.reason}; seat 2 ${two.reason}`;
  }
  const size = Number(order?.size ?? 0);
  const cost = 3 * size;
  const scoreDeltas = { seat1: 0, seat2: 0 };
  const capacitiesAfter = { seat1: Number(capacity1), seat2: Number(capacity2) };
  if (winner === 'seat1') {
    capacitiesAfter.seat1 -= size;
    scoreDeltas.seat1 = one.bid - cost;
  } else if (winner === 'seat2') {
    capacitiesAfter.seat2 -= size;
    scoreDeltas.seat2 = two.bid - cost;
  }
  return {
    order: { size: order?.size, ceiling: order?.ceiling },
    bids: { seat1: one, seat2: two },
    winner,
    winnerSeat: winner,
    scoreDeltas,
    capacitiesAfter,
    explanation,
  };
}

function parseDuelArguments(seedOrConfig, maybeA, maybeB, maybeOptions) {
  let seed = seedOrConfig;
  let botA = maybeA;
  let botB = maybeB;
  let options = maybeOptions ?? {};
  if (seedOrConfig && typeof seedOrConfig === 'object' && !Array.isArray(seedOrConfig)) {
    const config = seedOrConfig;
    seed = config.seed ?? 0;
    const pair = config.bots ?? config.players ?? [];
    botA = config.botA ?? pair[0];
    botB = config.botB ?? pair[1];
    options = { ...config, ...(maybeOptions ?? {}) };
  } else if (Array.isArray(maybeA)) {
    botA = maybeA[0];
    botB = maybeA[1];
  }
  return { seed: seed ?? 0, botA, botB, options };
}

function decisionFor(bot, state, order, capacity) {
  let raw;
  let error = null;
  try {
    raw = typeof bot?.decide === 'function' ? bot.decide(state) : null;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
    raw = null;
  }
  const validation = validateBid(raw, order, capacity);
  return { raw: raw == null ? null : raw, validation: reasonForDecision(validation, error), error };
}

function publicBid(decision) {
  const validation = decision.validation;
  return {
    raw: decision.raw,
    bid: validation.valid ? validation.bid : null,
    valid: validation.valid,
    pass: !validation.valid,
    reason: validation.reason,
    code: validation.code,
    cost: validation.cost,
  };
}

function clonePublicHistory(history) {
  return history.map((entry) => ({
    orderIndex: entry.orderIndex,
    size: entry.size,
    ceiling: entry.ceiling,
    bids: {
      seat1: entry.bids.seat1.bid,
      seat2: entry.bids.seat2.bid,
    },
    winner: entry.winner,
    winnerBotId: entry.winnerBotId,
    capacitiesAfter: { ...entry.capacitiesAfter },
    scoresAfter: { ...entry.scoresAfter },
    explanation: entry.explanation,
  }));
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (key === 'hash' || key === 'logHash' || key === 'shortHash') continue;
      if (value[key] !== undefined) result[key] = canonicalValue(value[key]);
    }
    return result;
  }
  return value;
}

export function canonicalDuelLog(log) {
  return JSON.stringify(canonicalValue(log));
}

/** FNV-1a short hash of a canonical duel log. */
export function hashDuelLog(log) {
  const text = canonicalDuelLog(log);
  // BigInt keeps the 64-bit FNV state exact in every modern browser and Node.
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0').slice(0, 10);
}
export const computeLogHash = hashDuelLog;
export const hashLog = hashDuelLog;

function compareById(a, b) {
  return String(a?.id ?? '') === String(b?.id ?? '');
}

/** Run both legs of one deterministic duel. */
export function runDuel(seedOrConfig, maybeA, maybeB, maybeOptions) {
  const { seed, botA, botB, options } = parseDuelArguments(seedOrConfig, maybeA, maybeB, maybeOptions);
  if (!botA || !botB) throw new TypeError('runDuel requires two bots');
  const infoA = botInfo(botA, 'bot-a');
  const infoB = botInfo(botB, 'bot-b');
  const count = options.orderCount ?? options.orders?.length ?? ORDER_COUNT;
  const orders = (options.orders ? options.orders.map((order) => ({ size: order.size, ceiling: order.ceiling })) : generateOrders(seed, count));
  const log = {
    version: 1,
    seed,
    botIds: [infoA.id, infoB.id],
    bots: [infoA, infoB],
    orders,
    legs: [],
    records: [],
    totals: { [infoA.id]: 0, [infoB.id]: 0 },
  };
  const seatOrders = [[botA, botB], [botB, botA]];
  for (let legIndex = 0; legIndex < 2; legIndex += 1) {
    const [seatOneBot, seatTwoBot] = seatOrders[legIndex];
    const seatOneInfo = botInfo(seatOneBot, 'seat-1');
    const seatTwoInfo = botInfo(seatTwoBot, 'seat-2');
    let capacities = { seat1: STARTING_CAPACITY, seat2: STARTING_CAPACITY };
    let scores = { seat1: 0, seat2: 0 };
    const history = [];
    const leg = {
      number: legIndex + 1,
      index: legIndex,
      botIds: [seatOneInfo.id, seatTwoInfo.id],
      seat1BotId: seatOneInfo.id,
      seat2BotId: seatTwoInfo.id,
      seats: { seat1: seatOneInfo.id, seat2: seatTwoInfo.id },
      startingCapacity: STARTING_CAPACITY,
      orders: [],
      records: [],
      scores,
      score: scores,
      finalCapacity: null,
    };
    for (let orderIndex = 0; orderIndex < orders.length; orderIndex += 1) {
      const order = orders[orderIndex];
      const ordersRemaining = orders.length - orderIndex;
      const baseState = {
        duelSeed: seed,
        seed,
        orderIndex,
        index: orderIndex,
        orderNumber: orderIndex + 1,
        order: { ...order },
        orderSize: order.size,
        size: order.size,
        ceiling: order.ceiling,
        ordersRemaining,
        remainingOrders: ordersRemaining,
        history: clonePublicHistory(history),
        publicHistory: clonePublicHistory(history),
      };
      const firstState = {
        ...baseState,
        order: { ...baseState.order },
        history: clonePublicHistory(history),
        publicHistory: clonePublicHistory(history),
        botId: seatOneInfo.id,
        seat: 1,
        ownRemainingCapacity: capacities.seat1,
        remainingCapacity: capacities.seat1,
        ownScore: scores.seat1,
        currentScore: scores.seat1,
        opponentRemainingCapacity: capacities.seat2,
      };
      const secondState = {
        ...baseState,
        order: { ...baseState.order },
        history: clonePublicHistory(history),
        publicHistory: clonePublicHistory(history),
        botId: seatTwoInfo.id,
        seat: 2,
        ownRemainingCapacity: capacities.seat2,
        remainingCapacity: capacities.seat2,
        ownScore: scores.seat2,
        currentScore: scores.seat2,
        opponentRemainingCapacity: capacities.seat1,
      };
      const firstDecision = decisionFor(seatOneBot, firstState, order, capacities.seat1);
      const secondDecision = decisionFor(seatTwoBot, secondState, order, capacities.seat2);
      const resolved = resolveOrder(order, firstDecision.raw, secondDecision.raw, capacities.seat1, capacities.seat2);
      // Preserve decision exceptions in the order-level explanation and bid records.
      const firstBid = publicBid(firstDecision);
      const secondBid = publicBid(secondDecision);
      if (firstDecision.error) firstBid.reason = `decision error: ${firstDecision.error}`;
      if (secondDecision.error) secondBid.reason = `decision error: ${secondDecision.error}`;
      capacities = resolved.capacitiesAfter;
      scores.seat1 += resolved.scoreDeltas.seat1;
      scores.seat2 += resolved.scoreDeltas.seat2;
      const winnerBotId = resolved.winner === 'seat1' ? seatOneInfo.id : resolved.winner === 'seat2' ? seatTwoInfo.id : null;
      if (winnerBotId) log.totals[winnerBotId] += resolved.winner === 'seat1' ? resolved.scoreDeltas.seat1 : resolved.scoreDeltas.seat2;
      const record = {
        leg: legIndex + 1,
        legIndex,
        orderIndex,
        order: { ...order },
        size: order.size,
        ceiling: order.ceiling,
        bids: { seat1: firstBid, seat2: secondBid },
        bid1: firstBid.bid,
        bid2: secondBid.bid,
        seat1Bid: firstBid.bid,
        seat2Bid: secondBid.bid,
        winner: resolved.winner,
        winnerSeat: resolved.winner,
        winnerBotId,
        capacitiesAfter: { ...capacities },
        capacityAfter: { ...capacities },
        scoresAfter: { ...scores },
        scoreAfter: { ...scores },
        botCapacitiesAfter: { [seatOneInfo.id]: capacities.seat1, [seatTwoInfo.id]: capacities.seat2 },
        botScoresAfter: { [seatOneInfo.id]: scores.seat1, [seatTwoInfo.id]: scores.seat2 },
        explanation: resolved.explanation,
      };
      if (firstDecision.error || secondDecision.error) {
        record.explanation += `; ${[firstDecision.error && `seat 1 decision error: ${firstDecision.error}`, secondDecision.error && `seat 2 decision error: ${secondDecision.error}`].filter(Boolean).join('; ')}`;
      }
      leg.orders.push(record);
      leg.records.push(record);
      log.records.push({ ...record, leg: legIndex + 1 });
      history.push(record);
    }
    leg.scores = { ...scores };
    leg.score = { ...scores };
    leg.finalCapacity = { ...capacities };
    leg.totalsByBot = {
      [seatOneInfo.id]: scores.seat1,
      [seatTwoInfo.id]: scores.seat2,
    };
    log.legs.push(leg);
  }
  log.legScores = log.legs.map((leg) => ({ ...leg.scores }));
  log.totalScores = { ...log.totals };
  if (log.totals[infoA.id] > log.totals[infoB.id]) log.winnerBotId = infoA.id;
  else if (log.totals[infoB.id] > log.totals[infoA.id]) log.winnerBotId = infoB.id;
  else log.winnerBotId = null;
  log.winner = log.winnerBotId;
  log.result = log.winnerBotId == null ? 'draw' : log.winnerBotId;
  const shortHash = hashDuelLog(log);
  log.hash = shortHash;
  log.logHash = shortHash;
  log.shortHash = shortHash;
  return log;
}

function parseLeaderboardArguments(input, maybeSeeds) {
  if (Array.isArray(input)) return { bots: input, seeds: maybeSeeds ?? [1] };
  const config = input ?? {};
  return { bots: config.bots ?? config.players ?? [], seeds: config.seeds ?? maybeSeeds ?? [1] };
}

/** Round-robin standings. Each duel itself contains both seat orders. */
export function leaderboard(input, maybeSeeds) {
  const { bots, seeds: suppliedSeeds } = parseLeaderboardArguments(input, maybeSeeds);
  const seeds = Array.isArray(suppliedSeeds) ? suppliedSeeds : [suppliedSeeds];
  const rowsById = new Map();
  for (const bot of bots) {
    const info = botInfo(bot, `bot-${rowsById.size}`);
    rowsById.set(info.id, {
      id: info.id, name: info.name, version: info.version,
      wins: 0, draws: 0, losses: 0, points: 0, duels: 0,
      scoreTotal: 0, averageDuelScore: 0, averageScore: 0,
    });
  }
  const matches = [];
  for (let i = 0; i < bots.length; i += 1) {
    for (let j = i + 1; j < bots.length; j += 1) {
      for (const seed of seeds) {
        const duel = runDuel(seed, bots[i], bots[j]);
        const idA = botId(bots[i], `bot-${i}`);
        const idB = botId(bots[j], `bot-${j}`);
        const rowA = rowsById.get(idA);
        const rowB = rowsById.get(idB);
        const scoreA = duel.totals[idA] ?? 0;
        const scoreB = duel.totals[idB] ?? 0;
        rowA.duels += 1; rowB.duels += 1;
        rowA.scoreTotal += scoreA; rowB.scoreTotal += scoreB;
        if (duel.winnerBotId === idA) {
          rowA.wins += 1; rowA.points += 3; rowB.losses += 1;
        } else if (duel.winnerBotId === idB) {
          rowB.wins += 1; rowB.points += 3; rowA.losses += 1;
        } else {
          rowA.draws += 1; rowB.draws += 1; rowA.points += 1; rowB.points += 1;
        }
        matches.push({ seed, botA: idA, botB: idB, winner: duel.winnerBotId, hash: duel.hash, duel });
      }
    }
  }
  const rows = [...rowsById.values()].map((row) => {
    row.averageDuelScore = row.duels ? row.scoreTotal / row.duels : 0;
    row.averageScore = row.averageDuelScore;
    return row;
  }).sort((a, b) => b.points - a.points || b.wins - a.wins || b.averageDuelScore - a.averageDuelScore || a.id.localeCompare(b.id));
  rows.forEach((row, rank) => { row.rank = rank + 1; });
  return { rows, standings: rows, matches, games: matches };
}
export const runLeaderboard = leaderboard;
export const buildLeaderboard = leaderboard;

function parseComparisonArguments(first, second, third, fourth) {
  if (first && typeof first === 'object' && !first.decide && !Array.isArray(first)) {
    return {
      botX: first.botX ?? first.x ?? first.versionX,
      botY: first.botY ?? first.y ?? first.versionY,
      opponents: first.opponents ?? [],
      seeds: first.seeds ?? [1, 2, 3],
    };
  }
  return { botX: first, botY: second, opponents: third ?? [], seeds: fourth ?? [1, 2, 3] };
}

/** Compare two bot versions on identical opponents, seeds, and order sequences. */
export function compareVersions(first, second, third, fourth) {
  const { botX, botY, opponents: suppliedOpponents, seeds: suppliedSeeds } = parseComparisonArguments(first, second, third, fourth);
  if (!botX || !botY) throw new TypeError('compareVersions requires two versions');
  const opponents = (Array.isArray(suppliedOpponents) ? suppliedOpponents : [suppliedOpponents]).filter(Boolean);
  const seeds = Array.isArray(suppliedSeeds) ? suppliedSeeds : [suppliedSeeds];
  const aggregate = {
    x: { id: botId(botX, 'x'), wins: 0, draws: 0, losses: 0, points: 0, score: 0, duels: 0 },
    y: { id: botId(botY, 'y'), wins: 0, draws: 0, losses: 0, points: 0, score: 0, duels: 0 },
    winsX: 0, winsY: 0, draws: 0, pointsX: 0, pointsY: 0, scoreDelta: 0,
  };
  const matches = [];
  const changedOrders = [];
  const runAgainst = opponents.length ? opponents : [null];
  for (const opponent of runAgainst) {
    if (!opponent) continue;
    for (const seed of seeds) {
      const duelX = runDuel(seed, botX, opponent);
      const duelY = runDuel(seed, botY, opponent);
      const xId = botId(botX, 'x');
      const yId = botId(botY, 'y');
      const winnerX = duelX.winnerBotId === xId ? 'x' : duelX.winnerBotId == null ? 'draw' : 'opponent';
      const winnerY = duelY.winnerBotId === yId ? 'y' : duelY.winnerBotId == null ? 'draw' : 'opponent';
      const scoreX = duelX.totals[xId] ?? 0;
      const scoreY = duelY.totals[yId] ?? 0;
      aggregate.x.duels += 1; aggregate.y.duels += 1;
      aggregate.x.score += scoreX; aggregate.y.score += scoreY;
      if (winnerX === 'x') { aggregate.x.wins += 1; aggregate.x.points += 3; aggregate.winsX += 1; }
      else if (winnerX === 'draw') { aggregate.x.draws += 1; aggregate.x.points += 1; aggregate.draws += 1; }
      else { aggregate.x.losses += 1; }
      if (winnerY === 'y') { aggregate.y.wins += 1; aggregate.y.points += 3; aggregate.winsY += 1; }
      else if (winnerY === 'draw') { aggregate.y.draws += 1; aggregate.y.points += 1; }
      else { aggregate.y.losses += 1; }
      aggregate.pointsX = aggregate.x.points;
      aggregate.pointsY = aggregate.y.points;
      aggregate.scoreDelta += scoreX - scoreY;
      const match = { seed, opponent: botId(opponent, 'opponent'), winnerX, winnerY, scoreX, scoreY, duelX, duelY };
      matches.push(match);
      for (let leg = 0; leg < Math.min(duelX.records.length, duelY.records.length); leg += 1) {
        const a = duelX.records[leg];
        const b = duelY.records[leg];
        if (a.winner !== b.winner) {
          changedOrders.push({
            seed,
            opponent: botId(opponent, 'opponent'),
            leg: a.leg,
            orderIndex: a.orderIndex,
            order: { ...a.order },
            winnerX: a.winnerBotId,
            winnerY: b.winnerBotId,
            xWinner: a.winnerBotId,
            yWinner: b.winnerBotId,
            xRecord: a,
            yRecord: b,
          });
        }
      }
    }
  }
  aggregate.scoreDelta = aggregate.x.score - aggregate.y.score;
  return { x: botInfo(botX, 'x'), y: botInfo(botY, 'y'), aggregate, matches, changedOrders, changed: changedOrders };
}
export const compareBotVersions = compareVersions;
export const versionComparison = compareVersions;

export { generateOrders, ORDER_COUNT } from './orders.js';

export default runDuel;
