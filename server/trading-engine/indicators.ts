export function calculateRSI(prices: number[], period = 14): number {
  if (prices.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let index = prices.length - period; index < prices.length; index += 1) {
    const diff = prices[index]! - prices[index - 1]!;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - (100 / (1 + avgGain / avgLoss));
}

export function calculateSMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const slice = prices.slice(-period);
  return slice.reduce((sum, value) => sum + value, 0) / period;
}

export function calculateMACD(prices: number[]): { macd: number; signal: number } {
  const ema12 = calculateEMA(prices, 12);
  const ema26 = calculateEMA(prices, 26);
  const macd = ema12 - ema26;
  return { macd, signal: macd * 0.8 };
}

function calculateEMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const multiplier = 2 / (period + 1);
  let ema = prices[0]!;
  for (let index = 1; index < prices.length; index += 1) {
    ema = prices[index]! * multiplier + ema * (1 - multiplier);
  }
  return ema;
}

export function calculateBollinger(prices: number[], period: number): { upper: number; lower: number } {
  const sma = calculateSMA(prices, period);
  const slice = prices.slice(-Math.min(period, prices.length));
  const variance = slice.reduce((sum, price) => sum + (price - sma) ** 2, 0) / slice.length;
  const standardDeviation = Math.sqrt(variance);
  return { upper: sma + 2 * standardDeviation, lower: sma - 2 * standardDeviation };
}

export function calculateATR(prices: number[], period = 14): number {
  if (prices.length < 2) return 0;
  let sum = 0;
  const start = Math.max(1, prices.length - period);
  for (let index = start; index < prices.length; index += 1) {
    sum += Math.abs(prices[index]! - prices[index - 1]!);
  }
  return sum / Math.min(period, prices.length - 1);
}
