import { effectiveOrderDateYmd, orderHasStallCountCompleted, type OrderHistoryEntry } from './orderHistoryStorage';
import { resolveOrderStallStorageScopeId } from './scopedStallDateKey';

/** A source must be counted, active, and from the same store on an earlier business date. */
export function eligibleProcurementCarrySource(
  source: OrderHistoryEntry,
  targetScopeId: string,
  targetYmd: string,
  targetOrderId?: string,
): boolean {
  return source.id !== targetOrderId && source.status !== '已取消' && orderHasStallCountCompleted(source) &&
    resolveOrderStallStorageScopeId(source) === targetScopeId && effectiveOrderDateYmd(source) < targetYmd;
}
