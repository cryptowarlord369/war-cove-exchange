export type Side = 'long' | 'short';
export type MarginMode = 'isolated' | 'cross';
export type OrderType = 'market' | 'limit';

export interface Position {
  id: string;
  bookId: string;
  symbol: string;
  side: Side;
  mode: MarginMode;
  /** Base asset quantity, decimal string */
  qty: string;
  /** Weighted-average entry price in USDT, decimal string */
  entryPrice: string;
  /** Integer leverage capped by instrument.maxLeverage */
  leverage: number;
  /**
   * Isolated: exact assigned margin locked in this position (USDT, 8dp).
   * Cross: reserved initial margin from availableBalance (USDT, 8dp).
   */
  margin: string;
  openedAt: number;
  updatedAt: number;
}

export interface OpenOrder {
  id: string;
  bookId: string;
  symbol: string;
  side: Side;
  mode: MarginMode;
  qty: string;
  limitPrice: string;
  leverage: number;
  /** Exact initial margin reserved from availableBalance (USDT, 8dp) */
  reservedMargin: string;
  createdAt: number;
}

export type TradeAction =
  | 'open'
  | 'add'
  | 'close'
  | 'partial_close'
  | 'liquidate_isolated'
  | 'liquidate_cross';

export interface TradeRecord {
  id: string;
  bookId: string;
  symbol: string;
  side: Side;
  mode: MarginMode;
  action: TradeAction;
  qty: string;
  price: string;
  leverage: number;
  realizedPnL: string;
  marginDelta: string;
  timestamp: number;
}

export type LedgerEventType =
  | 'open'
  | 'add'
  | 'close'
  | 'partial_close'
  | 'leverage_adjust'
  | 'margin_adjust'
  | 'order_reserve'
  | 'order_cancel'
  | 'order_fill'
  | 'liquidate_isolated'
  | 'liquidate_cross';

export interface LedgerEvent {
  id: string;
  bookId: string;
  type: LedgerEventType;
  symbol?: string;
  positionId?: string;
  orderId?: string;
  /** Change to walletBalance (USDT, 8dp) */
  walletDelta: string;
  /** Change to availableBalance (USDT, 8dp) */
  availableDelta: string;
  /** Change to position/order locked margin (USDT, 8dp) */
  marginDelta: string;
  note: string;
  timestamp: number;
}

export interface BookState {
  id: string;
  displayName: string;
  kind: 'ai' | 'human';
  startingBalance: string;
  /** startingBalance + sum(realizedPnL) */
  walletBalance: string;
  realizedPnL: string;
  /** Unrecoverable cross loss beyond crossWallet absorbed by simulated insurance fund */
  liquidationDeficit: string;
  positions: Position[];
  openOrders: OpenOrder[];
  trades: TradeRecord[];
  ledger: LedgerEvent[];
}

export type MarkPriceMap = Record<string, string | number>;

export interface BookSummary {
  walletBalance: string;
  lockedIsolated: string;
  reservedCross: string;
  reservedOrders: string;
  availableBalance: string;
  crossWallet: string;
  crossUPnL: string;
  crossEquity: string;
  totalCrossMM: string;
  totalUPnL: string;
  totalEquity: string;
  openPositionCount: number;
  openOrderCount: number;
}

export interface PositionView extends Position {
  markPrice: string;
  notional: string;
  maintenanceMargin: string;
  uPnL: string;
  roePct: string;
  /** `null` when liquidation price <= 0 (cannot be liquidated above $0) */
  liqPrice: string | null;
}

export interface LeveragePreview {
  oldLeverage: number;
  newLeverage: number;
  oldMargin: string;
  newMargin: string;
  /** Positive = pulls from availableBalance; negative = releases to availableBalance */
  marginDelta: string;
  oldLiqPrice: string | null;
  newLiqPrice: string | null;
  allowed: boolean;
  rejectCode?: EngineErrorCode;
  rejectReason?: string;
}

export interface MarginAdjustPreview {
  oldMargin: string;
  newMargin: string;
  /** Positive = adds from availableBalance; negative = releases to availableBalance */
  marginDelta: string;
  maintenanceMargin: string;
  maxAddable: string;
  maxReducible: string;
  oldLiqPrice: string | null;
  newLiqPrice: string | null;
  allowed: boolean;
  rejectCode?: EngineErrorCode;
  rejectReason?: string;
}

export type EngineErrorCode =
  | 'INVALID_QTY'
  | 'INVALID_PRICE'
  | 'INVALID_AMOUNT'
  | 'INVALID_MODE'
  | 'INVALID_LEVERAGE'
  | 'INSUFFICIENT_BALANCE'
  | 'LIQUIDATION_RISK'
  | 'POSITION_NOT_FOUND'
  | 'ORDER_NOT_FOUND'
  | 'INSTRUMENT_DISABLED'
  | 'NO_CHANGE';

export type EngineResult<T = void> =
  | { ok: true; book: BookState; value: T }
  | { ok: false; code: EngineErrorCode; error: string; book: BookState };
