export interface SeededBookConfig {
  id: string;
  displayName: string;
  kind: 'ai';
  startingBalanceUsdt: string;
}

/**
 * Six house AI books (real names, no placeholders).
 * Every book — AI and human — starts at 10,000 USDT.
 */
export const HOUSE_AI_BOOKS: readonly SeededBookConfig[] = [
  { id: 'ai-astratrainee', displayName: 'AstraTrainee', kind: 'ai', startingBalanceUsdt: '10000' },
  { id: 'ai-lyratrainee', displayName: 'CWL_LyraTrainee', kind: 'ai', startingBalanceUsdt: '10000' },
  { id: 'ai-danitrainee', displayName: 'CWL_DaniTrainee', kind: 'ai', startingBalanceUsdt: '10000' },
  { id: 'ai-lexatrainee', displayName: 'CWL_LexaTrainee', kind: 'ai', startingBalanceUsdt: '10000' },
  { id: 'ai-jetttrainee', displayName: 'CWL_JettTrainee', kind: 'ai', startingBalanceUsdt: '10000' },
  { id: 'ai-cryptowarlord369', displayName: 'CryptoWarLord369', kind: 'ai', startingBalanceUsdt: '10000' },
];
