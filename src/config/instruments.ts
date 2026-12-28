export type AssetClass = 'crypto' | 'stock';

export interface InstrumentConfig {
  /** Bitunix futures symbol, e.g. 'LTCUSDT' */
  symbol: string;
  /** Display base asset, e.g. 'LTC' */
  baseAsset: string;
  /** Settlement quote asset — USDT everywhere */
  quoteAsset: 'USDT';
  /** Instrument class; stocks arrive later on this same list at 10x-class cap */
  assetClass: AssetClass;
  minLeverage: number;
  maxLeverage: number;
  /** Quote (price) decimal places from Bitunix metadata */
  pricePrecision: number;
  /** Base (order quantity) decimal places from Bitunix metadata */
  qtyPrecision: number;
  /** Minimum order base quantity from Bitunix metadata */
  minOrderQty: number;
  /** Primary default pair shown on load */
  isPrimary?: boolean;
  enabled: boolean;
}

/**
 * Configurable instrument registry.
 * Never hard-code symbols or leverage caps anywhere in the engine or UI — read from this list.
 * V1: exactly five Bitunix USDT perpetual pairs (1x–100x).
 */
export const INSTRUMENTS: readonly InstrumentConfig[] = [
  {
    symbol: 'LTCUSDT',
    baseAsset: 'LTC',
    quoteAsset: 'USDT',
    assetClass: 'crypto',
    minLeverage: 1,
    maxLeverage: 100,
    pricePrecision: 2,
    qtyPrecision: 3,
    minOrderQty: 0.053,
    isPrimary: true,
    enabled: true,
  },
  {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    assetClass: 'crypto',
    minLeverage: 1,
    maxLeverage: 100,
    pricePrecision: 1,
    qtyPrecision: 4,
    minOrderQty: 0.0001,
    enabled: true,
  },
  {
    symbol: 'ETHUSDT',
    baseAsset: 'ETH',
    quoteAsset: 'USDT',
    assetClass: 'crypto',
    minLeverage: 1,
    maxLeverage: 100,
    pricePrecision: 2,
    qtyPrecision: 3,
    minOrderQty: 0.003,
    enabled: true,
  },
  {
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    assetClass: 'crypto',
    minLeverage: 1,
    maxLeverage: 100,
    pricePrecision: 2,
    qtyPrecision: 2,
    minOrderQty: 0.1,
    enabled: true,
  },
  {
    symbol: 'BNBUSDT',
    baseAsset: 'BNB',
    quoteAsset: 'USDT',
    assetClass: 'crypto',
    minLeverage: 1,
    maxLeverage: 100,
    pricePrecision: 2,
    qtyPrecision: 2,
    minOrderQty: 0.01,
    enabled: true,
  },
];

export const ENABLED_INSTRUMENTS: readonly InstrumentConfig[] = INSTRUMENTS.filter((i) => i.enabled);

export const PRIMARY_INSTRUMENT: InstrumentConfig =
  ENABLED_INSTRUMENTS.find((i) => i.isPrimary) ?? ENABLED_INSTRUMENTS[0];

export function getInstrument(symbol: string): InstrumentConfig | undefined {
  return INSTRUMENTS.find((i) => i.symbol === symbol);
}

/** Locked v1 engine parameters */
export const ENGINE_PARAMS = {
  startingBalanceUsdt: '10000',
  maintenanceMarginRate: '0.005', // flat 0.5% of notional, no tiers
  tradingFeeRate: '0', // 0% fees in v1
} as const;
