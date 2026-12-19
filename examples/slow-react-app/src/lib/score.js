export function scoreProduct(product) {
  let score = product.price;
  for (let i = 0; i < 400_000; i++) {
    score = (score * 31 + i) % 9973;
  }
  return score;
}
