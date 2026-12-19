export const products = Array.from({ length: 400 }, (_, i) => ({
  id: i,
  name: `Trail item ${i + 1}`,
  price: 20 + ((i * 37) % 180),
  addedAt: new Date(2026, i % 12, (i % 27) + 1).toISOString(),
}));
