// Adds amounts in pounds, worked in piastres so the sum is exact: a trip's price and its extras, say.
export const sumAmounts = (...amounts: string[]) =>
  (amounts.reduce((total, amount) => total + Math.round(Number(amount) * 100), 0) / 100).toFixed(2);
