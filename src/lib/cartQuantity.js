// Keep the cart in POS units (a set of chairs is one inventory unit).
// The checkout RPC also enforces the current stock under its own transaction.
export const MAX_CART_QUANTITY = 1000; // Existing checkout/draft contract.

export function cartQuantityLimit(product) {
  const stock = Number(product?.stock ?? 0);
  return Number.isSafeInteger(stock) && stock > 0
    ? Math.min(stock, MAX_CART_QUANTITY)
    : 0;
}

export function cartQuantity(cart, productId) {
  return cart.find(item => item.id === productId)?.qty ?? 0;
}

// A functional state update is necessary: rapid clicks and QR scans must all
// see the preceding change, not the cart captured by an old event handler.
export function adjustCartQuantity(cart, product, delta) {
  if (product?.id == null || (delta !== 1 && delta !== -1)) return cart;
  const existing = cart.find(item => item.id === product.id);
  const qty = (existing?.qty ?? 0) + delta;
  if (!Number.isSafeInteger(qty) || qty < 1) return cart;
  // If a refresh reduced stock, allow decreasing an existing quantity so the
  // cashier can correct it; never increase it beyond the latest known stock.
  if (delta > 0 && qty > cartQuantityLimit(product)) return cart;
  if (!existing) return delta > 0 ? [...cart, {...product, qty}] : cart;
  return cart.map(item => item.id === product.id ? {...item, qty} : item);
}

export function cartStockConflict(cart, products) {
  const byId = new Map(products.map(product => [product.id, product]));
  return cart.find(item => !Number.isSafeInteger(item.qty) || item.qty < 1 ||
    item.qty > cartQuantityLimit(byId.get(item.id))) ?? null;
}
