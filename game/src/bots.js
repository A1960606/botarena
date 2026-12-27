import { hashSeed, createRng } from './rng.js';

export const PASS = 0;
export const BOT_CAPACITY = 24;

function fields(state = {}) {
  const order = state.order ?? {};
  const size = Number(state.orderSize ?? order.size ?? state.size ?? 0);
  const ceiling = Number(state.ceiling ?? order.ceiling ?? 0);
  const capacity = Number(state.ownRemainingCapacity ?? state.remainingCapacity ?? state.capacity ?? 0);
  const cost = 3 * size;
  return { size, ceiling, capacity, cost };
}

function validOffer(state, bid) {
  const { size, ceiling, capacity, cost } = fields(state);
  if (!Number.isInteger(bid) || size <= 0 || capacity < size || bid <= cost || bid > ceiling) return null;
  return bid;
}

function sprintDecide(state) {
  const { ceiling, cost } = fields(state);
  return validOffer(state, cost + 1) ?? PASS;
}

function margeDecide(state) {
  const { ceiling, cost } = fields(state);
  const margin = ceiling - cost;
  // Orders with only a tiny possible margin are not worth taking.
  if (margin < 3) return PASS;
  const bid = cost + Math.max(1, Math.floor(margin * 0.6));
  return validOffer(state, Math.min(ceiling, bid)) ?? PASS;
}

function taktikalBid(state, variant) {
  const { ceiling, cost } = fields(state);
  const margin = ceiling - cost;
  if (margin < 1) return PASS;
  const ordersLeft = Math.max(1, Number(state.ordersRemaining ?? state.remainingOrders ?? 1));
  const capacity = Math.max(0, Number(state.ownRemainingCapacity ?? state.remainingCapacity ?? 0));
  const size = Math.max(1, fields(state).size);
  // A ratio above one means enough capacity to accept every remaining order.
  const ratio = capacity / (ordersLeft * size);
  let fraction;
  if (variant === 2) {
    // v2 is deliberately more selective than v1, producing a real comparison.
    fraction = ratio >= 1.5 ? 0.4 : ratio >= 1 ? 0.6 : ratio >= 0.6 ? 0.8 : 1;
  } else {
    fraction = ratio >= 1.5 ? 0.15 : ratio >= 1 ? 0.3 : ratio >= 0.6 ? 0.55 : 0.8;
  }
  const bid = cost + Math.max(1, Math.floor(margin * fraction));
  return validOffer(state, Math.min(ceiling, bid)) ?? PASS;
}

function taktikalV1(state) { return taktikalBid(state, 1); }
function taktikalV2(state) { return taktikalBid(state, 2); }

function zufallDecide(state) {
  const { ceiling, cost } = fields(state);
  const first = cost + 1;
  if (ceiling < first || fields(state).capacity < fields(state).size) return PASS;
  const seed = state.duelSeed ?? state.seed ?? 0;
  const index = state.orderIndex ?? state.index ?? 0;
  const botId = state.botId ?? 'zufall';
  const rng = createRng(hashSeed(seed, index, botId));
  return first + Math.floor(rng() * (ceiling - first + 1));
}

export const sprint = { id: 'sprint', name: 'Sprint', version: '1.0', decide: sprintDecide };
export const marge = { id: 'marge', name: 'Marge', version: '1.0', decide: margeDecide };
export const taktikV1 = { id: 'taktik-v1', name: 'Taktik', version: '1.0', decide: taktikalV1 };
export const taktikV2 = { id: 'taktik-v2', name: 'Taktik', version: '2.0', decide: taktikalV2 };
// Backwards-compatible name for the canonical v2 strategy; it is not a second registry entry.
export const taktik = taktikV2;
export const zufall = { id: 'zufall', name: 'Zufall-fix', version: '1.0', decide: zufallDecide };

const registry = [sprint, marge, taktikV1, taktikV2, zufall];
const uniqueById = (list) => [...new Map(list.map((bot) => [bot.id, bot])).values()];
export const builtInBots = uniqueById(registry);
export const builtinBots = builtInBots;
export const BUILTIN_BOTS = builtInBots;
export const bots = builtInBots;
export const botsById = Object.fromEntries(builtInBots.map((bot) => [bot.id, bot]));
export const getBot = (id) => botsById[id];

export { sprintDecide, margeDecide, taktikalBid, taktikalV1, taktikalV2, zufallDecide };
export default builtInBots;
