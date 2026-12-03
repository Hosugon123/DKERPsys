import type { StallRemainSource } from './stallMath';

export const MANUAL_COUNT_ESTIMATION_ERROR =
  '此盤點單已有手動填寫的剩餘數量（包含 0），不能使用營業額推估，以免真實盤點與估算混用。系統未變更您的實盤數字。請取消估算勾選，並依實際盤點補齊其餘品項後送出。';

export function hasManualStallCount(lines: Record<string, { remain?: string; remainSource?: StallRemainSource }>): boolean {
  // Imported order quantities are not physical counts; unmarked legacy remains are.
  return Object.values(lines).some(line =>
    line.remainSource !== 'estimated' && String(line.remain ?? '').trim() !== '',
  );
}
