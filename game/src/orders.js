import { createRng, randomInt, normalizeSeed } from './rng.js';

export const ORDER_COUNT = 30;
export const MIN_ORDER_SIZE = 1;
export const MAX_ORDER_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;

/** Generate the one deterministic sequence shared by both legs of a duel. */
export function generateOrders(seed = 0, count = ORDER_COUNT) {
  const total = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : ORDER_COUNT;
  const rng = createRng(seed);
  const orders = [];
  for (let index = 0; index < total; index += 1) {
    orders.push({
      size: randomInt(rng, MIN_ORDER_SIZE, MAX_ORDER_SIZE),
      ceiling: randomInt(rng, MIN_CEILING, MAX_CEILING),
    });
  }
  return orders;
}

export const generateOrderSequence = generateOrders;
export const makeOrders = generateOrders;
export { normalizeSeed };

export default generateOrders;
