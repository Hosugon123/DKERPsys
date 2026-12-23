import {jinHint} from '../lib/liangJinQty'
import QuickOrder from '../QuickOrder';
import { viewportBottom } from '../lib/standaloneFrame';
import {
  ShoppingBasket,
  Minus,
  Plus,
  ListOrdered,
  CheckCircle2,
  Bookmark,
  Trash2,
  CalendarDays,
  BarChart2,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import { useState, useMemo, useEffect, useCallback, useRef, memo } from 'react';
import type { UserRole } from './Orders';
import { AUTH_SESSION_CHANGED_EVENT } from '../lib/authSession';
import { useUnsavedWorkBlock } from '../hooks/useUnsavedWorkBlock';
import { usePersistWorkDraft, useRestoreWorkDraft } from '../hooks/useWorkDraft';
import { WORK_DRAFT_IDS, clearWorkDraftIfMatches, getWorkDraftOwnerKey, saveWorkDraft } from '../lib/workDraftStorage';
import { orders as ordersApi, ledger as ledgerApi, procurementFavorites as procurementFavoritesApi } from '../services/apiService';
import { buildProcurementLedgerDraftInput } from '../lib/procurementLedgerDraft';
import {
  displayOrderCreatedByLabel,
  effectiveOrderDateYmd,
  orderMatchesProcurementSoldReferenceScope,
  type OrderHistoryLine,
  type OrderHistoryEntry,
} from '../lib/orderHistoryStorage';
import {
  cartFromFavorite,
  type FavoriteOrder,
} from '../lib/procurementFavoritesStorage';
import {
  pricePerPackage,
  estimatedRetailPerPackage,
  hqCostPerPackage,
  procurementCheckoutUnitPrice,
  CATEGORY_CHIPS,
  getSupplyItem,
  isFranchiseeSelfSuppliedItem,
  isConsumableItem,
  userRoleToSupplyRetailView,
  supplyItemPriceUnitLabel,
  type ItemCategory,
} from '../lib/supplyCatalog';
import { useSupplyCatalogItems } from '../hooks/useSupplyCatalogItems';
import { useIsNarrowScreen } from '../hooks/useIsNarrowScreen';
import { cn } from '../lib/utils';
import {
  loadStallSalesDisplayFromBasisOrder,
  loadBasisOrderRemainForProcurementDeduction,
  cartAfterDeductingStallRemainFromOrder,
  getPreferredProcurementBasisOrderId,
  setPreferredProcurementBasisOrderId,
  formatYmdWithWeekday,
} from '../lib/stallInventoryStorage';
import { isQuotaExceededError } from '../lib/localStorageGuard';
import { RemoteWritePendingError } from '../lib/remoteWritePendingError';
import { computeLine, aggregateStallKpis, roundProcurementQty, PROCUREMENT_QTY_MAX } from '../lib/stallMath';
import {
  formatSlashYmdWithWeekdayFromYmd,
} from '../lib/dateDisplay';
import {
  computeProcurementWeekdaySoldReference,
  defaultProcurementOrderDateYmd,
  PROCUREMENT_REFERENCE_MODE_OPTIONS,
  procurementReferenceSoldRowLabel,
  PROCUREMENT_WEEKDAY_LABELS,
  shouldShowProcurementReferenceDate,
  type ProcurementReferenceMode,
  weekdayIdxMon0FromYmd,
  ymdOnOrAfterWeekday,
} from '../lib/procurementWeekdayReference';
import { resolveOrderStoreLabel } from '../lib/orderStoreLabel';
import ItemCatalogSettings from './ItemCatalogSettings';
import { LiangJinQtyHint } from '../components/LiangJinQtyHint';

function parseQtyInput(raw: string): number {
  const t = String(raw)
    .trim()
    .replace(/[^\d.]/g, '');
  if (t === '' || t === '.') return 0;
  const n = Number.parseFloat(t);
  if (!Number.isFinite(n)) return 0;
  return roundProcurementQty(n);
}

export function buildEffectiveProcurementCart(
  cart: Record<string, number>,
  qtyInputDraft: Record<string, string>,
): Record<string, number> {
  const merged: Record<string, number> = { ...cart };
  for (const [id, draft] of Object.entries(qtyInputDraft)) {
    const n = parseQtyInput(draft);
    if (n > 0) merged[id] = n;
    else delete merged[id];
  }
  return merged;
}

export function resolveProcurementCheckoutCart(
  effectiveCart: Record<string, number>,
  basisOrderId: string,
  cartDeductedBasisOrderId: string,
  deductCart: (cart: Record<string, number>, basisOrderId: string) => Record<string, number>,
): { cart: Record<string, number>; autoDeducted: boolean; basisOrderId: string } {
  const basisId = basisOrderId.trim();
  if (!basisId) return { cart: effectiveCart, autoDeducted: false, basisOrderId: '' };
  if (cartDeductedBasisOrderId.trim() === basisId) {
    return { cart: effectiveCart, autoDeducted: false, basisOrderId: basisId };
  }
  return {
    cart: cartFromFavorite(deductCart(effectiveCart, basisId)),
    autoDeducted: true,
    basisOrderId: basisId,
  };
}

export function buildAppliedDeductionQtyByBasisOrderId(
  baseCart: Record<string, number>,
  deductedCart: Record<string, number>,
  basisOrderId: string,
): Record<string, Record<string, number>> {
  const basisId = basisOrderId.trim();
  if (!basisId) return {};
  const productIds = new Set([...Object.keys(baseCart), ...Object.keys(deductedCart)]);
  const byProduct: Record<string, number> = {};
  for (const productId of productIds) {
    const baseQty = roundProcurementQty(Number(baseCart[productId] ?? 0));
    const deductedQty = roundProcurementQty(Number(deductedCart[productId] ?? 0));
    const appliedQty = roundProcurementQty(Math.max(0, baseQty - deductedQty));
    if (appliedQty > 0) byProduct[productId] = appliedQty;
  }
  return Object.keys(byProduct).length > 0 ? { [basisId]: byProduct } : {};
}

const PROC_DOCK_SELECT_CLASS =
  'procurement-dock-weekday-select box-border h-6 min-h-0 flex-1 min-w-[3.25rem] max-w-[5.5rem] rounded-md border border-zinc-700/80 bg-zinc-950/90 px-1.5 py-0 text-[10px] leading-none text-zinc-100 focus:outline-none focus:ring-1 focus:ring-amber-600/50 [color-scheme:dark] lg:h-7 lg:min-w-[3.5rem] lg:max-w-[6rem] lg:text-xs';

const PROC_WEEKDAY_SELECT_CLASS =
  `${PROC_DOCK_SELECT_CLASS} min-w-[5rem] max-w-[9.5rem] px-2 lg:max-w-[7rem]`;

function procurementSubmitErrorMessage(error: unknown, orderCreated: boolean): string {
  const fallback = orderCreated
    ? '訂單已建立，但後續同步資料失敗。請截圖此錯誤給管理員確認。'
    : '訂單未建立，請截圖此錯誤給管理員確認。';
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const message = rawMessage.trim();
  if (isQuotaExceededError(error) || message.includes('儲存空間') || message.toLowerCase().includes('quota')) {
    return orderCreated
      ? '訂單已建立，但同步後續資料時此裝置的瀏覽器儲存空間已滿。請先關閉其他分頁後重試，若仍出現請聯絡管理員清理本機暫存或進行資料歸檔。'
      : '訂單未建立：此裝置的瀏覽器儲存空間已滿。請先關閉其他分頁後重試，若仍出現請聯絡管理員清理本機暫存或進行資料歸檔。';
  }
  return message ? `${fallback}錯誤內容：${message}` : fallback;
}

import { getDataScopeContext } from '../lib/dataScope';
import { eligibleProcurementCarrySource } from '../lib/procurementCarryPolicy';
import { buildFullProcurementCarryFromOrder } from '../lib/stallInventoryStorage';

type ProcurementWorkDraft = {
  submissionId?: string;
  legacyQuantityReviewRequired?: boolean;
  cart: Record<string, number>;
  qtyInputDraft: Record<string, string>;
  stallBasisOrderId: string;
  stallBasisOrderIds?: string[];
  cartDeductedBasisOrderId?: string;
  cartDeductedAppliedQtyByBasisOrderId?: Record<string, Record<string, number>>;
  newOrderDateYmd: string;
  referenceWeekdayIdx: number;
  referenceMode: ProcurementReferenceMode;
};

function newSubmissionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `procurement-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default memo(function Procurement({ userRole }: { userRole: UserRole }) {
  const [viewOwner] = useState(getWorkDraftOwnerKey);
  const isNarrow = useIsNarrowScreen();
  const [quick,setQuick]=useState(()=>localStorage.getItem('dk.orderLayout')!=='grid');
  const rapid=isNarrow&&quick;
  const [dock,setDock]=useState<HTMLDivElement|null>(null)
  const [batchHost,setBatchHost]=useState<HTMLDivElement|null>(null)
  const [actions,setActions]=useState<HTMLDivElement|null>(null)
  const restoredProcurement = useRestoreWorkDraft<ProcurementWorkDraft>(WORK_DRAFT_IDS.procurement);
  /** 僅超級管理員可編輯品項、批價、零售；加盟主可編輯本店零售參考價。 */
  const isSuperAdmin = userRole === 'admin';
  const isFranchisee = userRole === 'franchisee';
  /** 管理員不顯示批貨成本；加盟主／門市員工維持原顯示邏輯 */
  const showProcurementCost = userRole !== 'admin';
  const [view, setView] = useState<'order' | 'catalog' | 'retail'>('order');
  const supplyRetailView = useMemo(() => userRoleToSupplyRetailView(userRole), [userRole]);
  const catalogItems = useSupplyCatalogItems(userRole);
  const [cart, setCart] = useState<Record<string, number>>(() => restoredProcurement?.cart ?? {});
  const [submissionId, setSubmissionId] = useState(() => restoredProcurement?.submissionId ?? newSubmissionId());
  const [legacyQuantityReviewRequired, setLegacyQuantityReviewRequired] = useState(() =>
    restoredProcurement?.legacyQuantityReviewRequired ?? Boolean(restoredProcurement?.stallBasisOrderId &&
      !restoredProcurement.stallBasisOrderIds && !restoredProcurement.cartDeductedBasisOrderId),
  );
  const [tray,setTray]=useState(false),[tools,setTools]=useState(''),[query,setQuery]=useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | ItemCategory>('all');
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const checkoutInFlightRef = useRef(false);
  const [stallTick, setStallTick] = useState(0);
  const [basisOrdersList, setBasisOrdersList] = useState<OrderHistoryEntry[]>([]);
  const [favorites, setFavorites] = useState<FavoriteOrder[]>([]);
  const [newFavoriteName, setNewFavoriteName] = useState('');
  const [favoriteError, setFavoriteError] = useState('');
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  /** 手動購物車「扣除盤點剩餘」流程之錯誤提示（不依賴常用訂單） */
  const [manualBasisDeduceError, setManualBasisDeduceError] = useState('');
  /** 第一次點刪除後記錄 id，需再點同列刪除才執行；幾秒後自動取消。 */
  const [deleteArmedId, setDeleteArmedId] = useState<string | null>(null);
  /** 手動輸入份數時的草稿（key 存在表示該欄以輸入字串為準） */
  const [qtyInputDraft, setQtyInputDraft] = useState<Record<string, string>>(
    () => ({ ...(restoredProcurement?.qtyInputDraft ?? {}) }),
  );
  /** 欲扣除之帳上剩餘所依據的「已盤點完成」叫貨單（非僅依曆法日） */
  const [stallBasisOrderIds, setStallBasisOrderIds] = useState<string[]>(
    () => restoredProcurement?.stallBasisOrderIds ?? [restoredProcurement?.stallBasisOrderId ?? getPreferredProcurementBasisOrderId()].filter(Boolean),
  );
  const stallBasisOrderId = stallBasisOrderIds[0] ?? '';
  const [cartDeductedBasisOrderId, setCartDeductedBasisOrderId] = useState(
    () => restoredProcurement?.cartDeductedBasisOrderId ?? '',
  );
  const [cartDeductedAppliedQtyByBasisOrderId, setCartDeductedAppliedQtyByBasisOrderId] = useState<
    Record<string, Record<string, number>>
  >(() => restoredProcurement?.cartDeductedAppliedQtyByBasisOrderId ?? {});
  /** 盤點日當天售出一覽：伸縮（同歷史訂單邏輯，預設收合） */
  const [stallDaySalesOpen, setStallDaySalesOpen] = useState(false);
  /** 常用訂單區塊：預設收合節省版面 */
  const [favoritesPanelOpen, setFavoritesPanelOpen] = useState(false);
  /** 送出訂單前須在彈層內再按一次「確定送出」 */
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  /** 直營／總部叫貨：可選同步帶入食材支出流水帳 */
  const [syncProcurementToLedger, setSyncProcurementToLedger] = useState(false);
  /** 訂單歸屬日（可預先下單）；下單時間為送出當下之 createdAt */
  const [newOrderDateYmd, setNewOrderDateYmd] = useState(
    () => restoredProcurement?.newOrderDateYmd ?? defaultProcurementOrderDateYmd(),
  );
  /** 預計叫貨落在星期幾；售出參考依 referenceMode 對照歷史同星期幾 */
  const [referenceWeekdayIdx, setReferenceWeekdayIdx] = useState(
    () => restoredProcurement?.referenceWeekdayIdx ?? weekdayIdxMon0FromYmd(newOrderDateYmd),
  );
  /** 售出參考模式：最高／平均／上週／最低（預設上週） */
  const [referenceMode, setReferenceMode] = useState<ProcurementReferenceMode>(
    () => restoredProcurement?.referenceMode ?? 'lastWeek',
  );
  const [checkoutSyncNotice, setCheckoutSyncNotice] = useState<string | null>(null);

  const procurementCartDirty = useMemo(
    () =>
      Object.values(cart as Record<string, number>).some((q) => Number(q) > 0) ||
      Object.values(qtyInputDraft as Record<string, string>).some((s) => String(s).trim() !== '') ||
      stallBasisOrderIds.length > 0,
    [cart, qtyInputDraft, stallBasisOrderIds],
  );
  useUnsavedWorkBlock(WORK_DRAFT_IDS.procurement, procurementCartDirty, '批貨下單');

  const procurementDraft: ProcurementWorkDraft = {
      submissionId,
      legacyQuantityReviewRequired,
      cart,
      qtyInputDraft,
      stallBasisOrderId,
      stallBasisOrderIds,
      cartDeductedBasisOrderId,
      cartDeductedAppliedQtyByBasisOrderId,
      newOrderDateYmd,
      referenceWeekdayIdx,
      referenceMode,
    };
  usePersistWorkDraft(
    WORK_DRAFT_IDS.procurement,
    procurementDraft,
    procurementCartDirty,
  );

  const syncFavorites = useCallback(() => {
    void procurementFavoritesApi.list().then(setFavorites);
  }, []);

  useEffect(() => {
    syncFavorites();
    const h = () => syncFavorites();
    window.addEventListener('procurementFavoritesUpdated', h);
    return () => window.removeEventListener('procurementFavoritesUpdated', h);
  }, [syncFavorites]);

  useEffect(() => {
    const h = () => setStallTick((t) => t + 1);
    window.addEventListener('stallInventoryUpdated', h);
    window.addEventListener('supplyCatalogUpdated', h);
    window.addEventListener('orderHistoryUpdated', h);
    window.addEventListener('franchiseManagementOrdersUpdated', h);
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, h);
    return () => {
      window.removeEventListener('stallInventoryUpdated', h);
      window.removeEventListener('supplyCatalogUpdated', h);
      window.removeEventListener('orderHistoryUpdated', h);
      window.removeEventListener('franchiseManagementOrdersUpdated', h);
      window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, h);
    };
  }, []);

  useEffect(() => {
    if (!deleteArmedId) return;
    const t = window.setTimeout(() => setDeleteArmedId(null), 8_000);
    return () => clearTimeout(t);
  }, [deleteArmedId]);

  useEffect(() => {
    if (view === 'catalog' && !isSuperAdmin) setView('order');
    if (view === 'retail' && !isFranchisee) setView('order');
  }, [isSuperAdmin, isFranchisee, view]);

  useEffect(() => {
    void (async () => {
      const all = await ordersApi.listOrdersWithStallCountCompleted();
      setBasisOrdersList(all.filter((o) => orderMatchesProcurementSoldReferenceScope(o)));
    })();
  }, [stallTick]);

  const basisOrders = useMemo(() => basisOrdersList.filter((order) =>
    eligibleProcurementCarrySource(order, getDataScopeContext().scopeId, newOrderDateYmd) &&
    Object.keys(buildFullProcurementCarryFromOrder(order.id)).length > 0,
  ), [basisOrdersList, newOrderDateYmd, stallTick]);
  const selectedBasisOrder = useMemo(
    () => basisOrders.find((o) => o.id === stallBasisOrderId) ?? null,
    [basisOrders, stallBasisOrderId]
  );

  const stallDayKpi = useMemo(() => {
    const snap = loadStallSalesDisplayFromBasisOrder(stallBasisOrderId);
    return aggregateStallKpis(
      catalogItems.map((i) => i.id),
      (id) => snap.lines[id] ?? { out: '', remain: '' },
      (id) => getSupplyItem(id, supplyRetailView)
    ).retail;
  }, [stallTick, catalogItems, stallBasisOrderId, supplyRetailView]);

  const stallDayRetailSold = useMemo(() => {
    const snap = loadStallSalesDisplayFromBasisOrder(stallBasisOrderId);
    let n = 0;
    for (const item of catalogItems) {
      const it = getSupplyItem(item.id, supplyRetailView);
      if (!it || isConsumableItem(it)) continue;
      const line = snap.lines[item.id] ?? { out: '', remain: '' };
      n += computeLine(line.out, line.remain, it).sold;
    }
    return n;
  }, [stallTick, catalogItems, stallBasisOrderId, supplyRetailView]);

  const stallDaySalesRows = useMemo(() => {
    const snap = loadStallSalesDisplayFromBasisOrder(stallBasisOrderId);
    const rows: { item: (typeof catalogItems)[number]; c: ReturnType<typeof computeLine> }[] = [];
    for (const item of catalogItems) {
      const it = getSupplyItem(item.id, supplyRetailView);
      if (!it || isConsumableItem(it)) continue;
      const line = snap.lines[item.id] ?? { out: '', remain: '' };
      const c = computeLine(line.out, line.remain, it);
      if (c.sold > 0 || c.out > 0 || c.remain > 0) {
        rows.push({ item: it, c });
      }
    }
    return rows.sort((a, b) => b.c.sold - a.c.sold);
  }, [stallTick, catalogItems, stallBasisOrderId, supplyRetailView]);

  const carryoverRemainByItem = useMemo(() => {
    const m: Record<string, number> = {};
    for (const basisId of stallBasisOrderIds) {
      const snap = loadBasisOrderRemainForProcurementDeduction(basisId);
      for (const item of catalogItems) {
        const line = snap.lines[item.id] ?? { out: '', remain: '' };
        m[item.id] = roundProcurementQty((m[item.id] ?? 0) + Math.max(0, Number(line.remain) || 0));
      }
    }
    return m;
  }, [stallBasisOrderIds, catalogItems, stallTick]);

  const hasCarryoverStock = catalogItems.some((item) => !isConsumableItem(item) && (carryoverRemainByItem[item.id] ?? 0) > 0);

  const weekdaySoldRef = useMemo(
    () =>
      computeProcurementWeekdaySoldReference(
        newOrderDateYmd,
        basisOrdersList,
        supplyRetailView,
        referenceMode,
        referenceWeekdayIdx,
      ),
    [newOrderDateYmd, basisOrdersList, supplyRetailView, referenceMode, referenceWeekdayIdx, stallTick],
  );

  /** 底部「參考」列：上週／最高／最低顯示資料曆日；平均不顯示 */
  const showReferenceDataDate = shouldShowProcurementReferenceDate(referenceMode);
  const referenceDataDisplayYmd = weekdaySoldRef.referenceYmd;

  const referenceSoldRowLabel = useMemo(
    () => procurementReferenceSoldRowLabel(referenceMode, referenceWeekdayIdx),
    [referenceMode, referenceWeekdayIdx],
  );

  const selectReferenceWeekday = useCallback((idx: number) => {
    setReferenceWeekdayIdx(idx);
    setNewOrderDateYmd(ymdOnOrAfterWeekday(defaultProcurementOrderDateYmd(), idx));
  }, []);

  const syncOrderDateFromPicker = useCallback((ymdDash: string) => {
    setNewOrderDateYmd(ymdDash);
    setReferenceWeekdayIdx(weekdayIdxMon0FromYmd(ymdDash));
  }, []);

  const visibleItems = useMemo(() => {
    return catalogItems.filter((item) => {
      if (activeCategory !== 'all' && item.category !== activeCategory) return false;
      return true;
    });
  }, [activeCategory, catalogItems]);

  const clearQtyDraft = (id: string) => {
    setQtyInputDraft((p) => {
      if (!(id in p)) return p;
      const next = { ...p };
      delete next[id];
      return next;
    });
  };

  const setItemQty = (id: string, nextRaw: number) => {
    const next = roundProcurementQty(nextRaw);
    setCart((prev) => {
      if (next === 0) {
        if (!(id in prev)) return prev;
        const c = { ...prev };
        delete c[id];
        return c;
      }
      return { ...prev, [id]: next };
    });
  };

  /**
   * ＋/－ 微調；若中間欄有正在輸入、尚未失焦的數字，以輸入值為基礎加減，不會丟失。
   */
  const bumpQty = (id: string, delta: number) => {
    const fromDraft = id in qtyInputDraft ? parseQtyInput(qtyInputDraft[id] ?? '') : null;
    const current = fromDraft !== null ? fromDraft : (cart[id] || 0);
    clearQtyDraft(id);
    setItemQty(id, current + delta);
  };

  /** 合併購物車與尚未 blur 的數量草稿，避免送單或扣餘時讀到舊 cart。 */
  const effectiveCart = useMemo(
    () => buildEffectiveProcurementCart(cart, qtyInputDraft),
    [cart, qtyInputDraft],
  );
  const buildEffectiveCart = useCallback((): Record<string, number> => effectiveCart, [effectiveCart]);
  const resolveCheckoutCart = useCallback(
    () => ({ cart: effectiveCart, basisOrderId: stallBasisOrderId }),
    [effectiveCart, stallBasisOrderId],
  );

  const deductSelectedSources = (base: Record<string, number>) => {
    let next = base;
    const applied: Record<string, Record<string, number>> = {};
    for (const basisId of stallBasisOrderIds) {
      const deducted = cartAfterDeductingStallRemainFromOrder(next, basisId);
      Object.assign(applied, buildAppliedDeductionQtyByBasisOrderId(next, deducted, basisId));
      next = deducted;
    }
    return { cart: cartFromFavorite(next), applied };
  };

  const effectiveCartCount = useMemo(() => {
    const values: number[] = Object.values(effectiveCart);
    return roundProcurementQty(
      values.reduce((a, b) => a + Number(b || 0), 0),
    );
  }, [effectiveCart]);

  const totalCount = effectiveCartCount;

  const cartsEqual = (a: Record<string, number>, b: Record<string, number>) => {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (roundProcurementQty(Number(a[k] ?? 0)) !== roundProcurementQty(Number(b[k] ?? 0))) {
        return false;
      }
    }
    return true;
  };

  /** 與常用訂單「扣盤點剩再帶入」相同：以目前購物車為基準量，扣除所選單據之剩餘後覆寫購物車 */
  const applyManualCartDeductStallBasisRemain = () => {
    setManualBasisDeduceError('');
    if (!stallBasisOrderId.trim()) {
      setManualBasisDeduceError('請先在下拉選單選擇「欲扣除餘貨的訂單」。');
      return;
    }
    if (totalCount <= 0) {
      setManualBasisDeduceError('請先在下方品項輸入叫貨量（當作尚未扣除剩餘前的基準）。');
      return;
    }
    const effectiveCart = buildEffectiveCart();
    const base = { ...effectiveCart };
    for (const quantities of Object.values(cartDeductedAppliedQtyByBasisOrderId)) {
      for (const [id, qty] of Object.entries(quantities)) base[id] = roundProcurementQty((base[id] ?? 0) + qty);
    }
    const result = deductSelectedSources(base);
    const next = result.cart;
    if (cartsEqual(next, effectiveCart)) {
      setManualBasisDeduceError('參考單無可扣餘額，或剩餘已大於等於目前叫貨量，數量未變。');
      return;
    }
    setCart(next);
    setQtyInputDraft({});
    setCartDeductedBasisOrderId(stallBasisOrderId.trim());
    setCartDeductedAppliedQtyByBasisOrderId(result.applied);
    setCheckoutSyncNotice('已依所選盤點單扣除剩餘，購物車目前顯示扣後實際叫貨量。');
  };

  const totalPrice = Object.entries(effectiveCart).reduce((total, [id, n]) => {
    const item = getSupplyItem(id, supplyRetailView);
    const q = Number(n);
    return (
      total +
      (item && q > 0 ? procurementCheckoutUnitPrice(item, userRole) * q : 0)
    );
  }, 0);
  const totalPayablePrice = totalPrice;
  const totalSelfSuppliedCost = Object.entries(effectiveCart).reduce((total, [id, n]) => {
    const item = getSupplyItem(id, supplyRetailView);
    const q = Number(n);
    if (!item || q <= 0) return total;
    if (userRole === 'franchisee' && isFranchiseeSelfSuppliedItem(item)) return total + pricePerPackage(item) * q;
    return total;
  }, 0);
  const payableTitle = userRole === 'franchisee' ? '貨款總額' : '批貨成本';
  const selfSuppliedDeduction = Math.round(totalSelfSuppliedCost * 100) / 100;
  const franchiseeNetPayable = Math.max(0, Math.round((totalPrice - selfSuppliedDeduction) * 100) / 100);
  const totalRetailEstimate = Object.entries(effectiveCart).reduce((total, [id, n]) => {
    const item = getSupplyItem(id, supplyRetailView);
    const q = Number(n);
    return total + (item && q > 0 ? estimatedRetailPerPackage(item) * q : 0);
  }, 0);

  /** 售完金額：昨日剩餘＋本次叫貨，以零售單價估算（與品項卡「明日預計帶出」一致） */
  const soldOutRetailEstimate = useMemo(() => {
    const productIds = new Set([...Object.keys(effectiveCart), ...Object.keys(carryoverRemainByItem)]);
    return Array.from(productIds).reduce((total, id) => {
      const orderQty = roundProcurementQty(Number(effectiveCart[id]) || 0);
      const remain = carryoverRemainByItem[id] ?? 0;
      const outQty = roundProcurementQty(remain + orderQty);
      if (outQty <= 0) return total;
      const item = getSupplyItem(id, supplyRetailView);
      if (!item) return total;
      return total + estimatedRetailPerPackage(item) * outQty;
    }, 0);
  }, [effectiveCart, carryoverRemainByItem, supplyRetailView]);

  /** 手機鍵盤／數量欄聚焦時：底部結帳列改單列精簡，並用 visualViewport 貼在鍵盤上方 */
  const checkoutDockRef = useRef<HTMLDivElement | null>(null);
  const [checkoutBarCompact, setCheckoutBarCompact] = useState(false);
  const syncCheckoutDock = useCallback(() => {
    const el = checkoutDockRef.current;
    const inset = Math.max(0, window.innerHeight - viewportBottom());
    if (el) el.style.bottom = `${inset}px`;

    const mobile = window.matchMedia('(max-width:639px)').matches;
    const ae = document.activeElement as HTMLElement | null;
    const qtyFieldFocused =
      ae?.tagName === 'INPUT' && (ae.getAttribute('name')?.startsWith('qty-') ?? false);
    const keyboardLikely = inset > 96;
    setCheckoutBarCompact(mobile && (qtyFieldFocused || keyboardLikely));
  }, []);

  /** 手機鍵盤彈出時外層更緊；桌機與手機皆用精簡結帳列，減少遮擋品項格 */
  const dockTight = isNarrow || checkoutBarCompact;

  useEffect(() => {
    syncCheckoutDock();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncCheckoutDock);
    vv?.addEventListener('scroll', syncCheckoutDock);
    window.addEventListener('resize', syncCheckoutDock);
    document.addEventListener('focusin', syncCheckoutDock);
    document.addEventListener('focusout', syncCheckoutDock);
    return () => {
      vv?.removeEventListener('resize', syncCheckoutDock);
      vv?.removeEventListener('scroll', syncCheckoutDock);
      window.removeEventListener('resize', syncCheckoutDock);
      document.removeEventListener('focusin', syncCheckoutDock);
      document.removeEventListener('focusout', syncCheckoutDock);
    };
  }, [syncCheckoutDock]);

  const compactPayableHint =
    userRole === 'franchisee' && (selfSuppliedDeduction > 0 || totalSelfSuppliedCost > 0)
      ? `貨款總額 $${totalPayablePrice.toLocaleString()}` +
        (selfSuppliedDeduction > 0
          ? `・實際應付 $${franchiseeNetPayable.toLocaleString()}（已扣自備 $${Math.round(selfSuppliedDeduction).toLocaleString()}）`
          : '') +
        (totalSelfSuppliedCost > 0
          ? `・自備成本 $${Math.round(totalSelfSuppliedCost).toLocaleString()}`
          : '')
      : undefined;

  const buildLinesFromCart = useCallback((cartForLines?: Record<string, number>): OrderHistoryLine[] => {
    return Object.entries(cartForLines ?? effectiveCart)
      .map(([id, qty]) => {
        const item = getSupplyItem(id, supplyRetailView);
        const q = roundProcurementQty(Number(qty) || 0);
        if (!item || q <= 0) return null;
        return {
          productId: id,
          name: item.name,
          unitPrice: procurementCheckoutUnitPrice(item, userRole),
          qty: q,
          unit: item.pieceUnit,
        };
      })
      .filter(Boolean) as OrderHistoryLine[];
  }, [effectiveCart, supplyRetailView, userRole]);

  const previewLines = useMemo(() => buildLinesFromCart(), [buildLinesFromCart]);

  const openSubmitConfirm = () => {
    if (getWorkDraftOwnerKey() !== viewOwner) {
      setSubmitError('登入帳號或店鋪已切換，請回到原帳號確認草稿後再送出。');
      return;
    }
    if (legacyQuantityReviewRequired) return;
    const checkoutCart = resolveCheckoutCart();
    if (buildLinesFromCart(checkoutCart.cart).length === 0 && !hasCarryoverStock) return;
    setSubmitError('');
    setSubmitModalOpen(true);
  };

  const executeCheckout = useCallback(() => {
    if (checkoutInFlightRef.current || checkoutBusy || legacyQuantityReviewRequired) return;
    if (getWorkDraftOwnerKey() !== viewOwner) {
      setSubmitError('登入帳號或店鋪已切換，請回到原帳號確認草稿後再送出。');
      return;
    }
    const checkoutCart = resolveCheckoutCart();
    const lines = buildLinesFromCart(checkoutCart.cart);
    if (lines.length === 0 && !hasCarryoverStock) {
      setSubmitModalOpen(false);
      return;
    }
    checkoutInFlightRef.current = true;
    const checkoutOwner = getWorkDraftOwnerKey();
    const checkoutDraft = procurementDraft;
    saveWorkDraft(WORK_DRAFT_IDS.procurement, checkoutDraft, checkoutOwner);
    const amount = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    const payableAmount = amount;
    const selfSuppliedCostAmount = lines.reduce((s, l) => {
      const item = getSupplyItem(l.productId, supplyRetailView);
      if (userRole === 'franchisee' && isFranchiseeSelfSuppliedItem(item)) return s + l.unitPrice * l.qty;
      return s;
    }, 0);
    setSubmitError('');
    setSubmitModalOpen(false);

    void (async () => {
      let createdOrderId = '';
      let pendingSyncError: RemoteWritePendingError | undefined;
      setCheckoutBusy(true);
      try {
        const orderId = await ordersApi.appendProcurementOrderEntry({
          lines,
          totalAmount: amount,
          payableAmount,
          selfSuppliedCostAmount,
          actorRole: userRole,
          orderDateYmd: newOrderDateYmd,
          procurementDeductionBasisOrderIds: stallBasisOrderIds,
          procurementSubmissionId: submissionId,
        }).catch((error: unknown) => {
          if (error instanceof RemoteWritePendingError && typeof error.localResult === 'string') {
            pendingSyncError = error;
            return error.localResult;
          }
          throw error;
        });
        createdOrderId = orderId;
        if (getWorkDraftOwnerKey() !== checkoutOwner) return;
        if (syncProcurementToLedger && (userRole === 'admin' || userRole === 'employee')) {
          const draft = buildProcurementLedgerDraftInput({
            lines,
            payableAmount,
            orderDateYmd: newOrderDateYmd,
            orderId,
          });
          if (draft) await ledgerApi.append(draft);
        }
        if (pendingSyncError) throw pendingSyncError;
        if (getWorkDraftOwnerKey() !== checkoutOwner) return;
        clearWorkDraftIfMatches(WORK_DRAFT_IDS.procurement, checkoutDraft, checkoutOwner);
        setOrderSuccess(true);
        setSubmitError('');
        setCart({});
        setSubmissionId(newSubmissionId());
        setQtyInputDraft({});
        setCartDeductedBasisOrderId('');
        setCartDeductedAppliedQtyByBasisOrderId({});
        setStallBasisOrderIds([]);
        setPreferredProcurementBasisOrderId('');
        syncOrderDateFromPicker(defaultProcurementOrderDateYmd());
        setSyncProcurementToLedger(false);
        setTimeout(() => setOrderSuccess(false), 3000);
      } catch (error) {
        if (error instanceof RemoteWritePendingError && typeof error.localResult === 'string') {
          createdOrderId = error.localResult;
        }
        if (getWorkDraftOwnerKey() !== checkoutOwner) return;
        if (createdOrderId) {
          // The order already exists locally; never submit the same cart/deduction twice.
          clearWorkDraftIfMatches(WORK_DRAFT_IDS.procurement, checkoutDraft, checkoutOwner);
          setCart({});
          setSubmissionId(newSubmissionId());
          setQtyInputDraft({});
          setCartDeductedBasisOrderId('');
          setCartDeductedAppliedQtyByBasisOrderId({});
          setStallBasisOrderIds([]);
          setPreferredProcurementBasisOrderId('');
          setSyncProcurementToLedger(false);
        }
        setSubmitError(procurementSubmitErrorMessage(error, createdOrderId !== ''));
      } finally {
        if (createdOrderId) clearWorkDraftIfMatches(WORK_DRAFT_IDS.procurement, checkoutDraft, checkoutOwner);
        checkoutInFlightRef.current = false;
        setCheckoutBusy(false);
      }
    })();
  }, [
    buildLinesFromCart,
    checkoutBusy,
    newOrderDateYmd,
    resolveCheckoutCart,
    stallBasisOrderId,
    stallBasisOrderIds,
    cartDeductedBasisOrderId,
    cartDeductedAppliedQtyByBasisOrderId,
    effectiveCart,
    hasCarryoverStock,
    supplyRetailView,
    userRole,
    syncProcurementToLedger,
    submissionId,
    procurementDraft,
    legacyQuantityReviewRequired,
    viewOwner,
  ]);

  const applyFavoriteReplace = (f: FavoriteOrder) => {
    setFavoriteError('');
    setCart(cartFromFavorite(f.quantities));
    setQtyInputDraft({});
    setCartDeductedBasisOrderId('');
    setCartDeductedAppliedQtyByBasisOrderId({});
    setCheckoutSyncNotice(null);
  };

  const applyFavoriteDeductStallBasisRemain = (f: FavoriteOrder) => {
    setDeleteArmedId(null);
    setFavoriteError('');
    if (!stallBasisOrderId.trim()) {
      setFavoriteError('請先選擇「欲扣除餘貨的訂單」，再扣盤點剩帶入。');
      return;
    }
    const base = cartFromFavorite(f.quantities);
    const result = deductSelectedSources(base);
    const next = result.cart;
    if (cartsEqual(next, base)) {
      setFavoriteError('參考單無可扣餘額，或剩餘已大於等於常用單數量，數量未變。');
      return;
    }
    setCart(next);
    setQtyInputDraft({});
    setCartDeductedBasisOrderId(stallBasisOrderId.trim());
    setCartDeductedAppliedQtyByBasisOrderId(result.applied);
    setCheckoutSyncNotice('已依所選盤點單扣除剩餘，購物車目前顯示扣後實際叫貨量。');
  };

  const onDeleteFavoriteClick = (f: FavoriteOrder) => {
    setFavoriteError('');
    if (deleteArmedId !== f.id) {
      setDeleteArmedId(f.id);
      return;
    }
    void (async () => {
      setFavoriteBusy(true);
      try {
        await procurementFavoritesApi.remove(f.id);
        setDeleteArmedId(null);
        syncFavorites();
      } catch {
        setFavoriteError('常用訂單刪除失敗，請稍後再試或回報管理員。');
      } finally {
        setFavoriteBusy(false);
      }
    })();
  };

  const saveAsFavorite = () => {
    if (totalCount === 0 || favoriteBusy) return;
    setFavoriteError('');
    void (async () => {
      setFavoriteBusy(true);
      try {
        const r = await procurementFavoritesApi.add(
          newFavoriteName || `常用 ${new Date().toLocaleDateString('zh-TW', { month: 'short', day: 'numeric' })}`,
          effectiveCart
        );
        if (r.ok) {
          setNewFavoriteName('');
          syncFavorites();
        } else if (r.reason === 'limit') {
          setFavoriteError('常用訂單已達上限，請刪除一筆再儲存。');
        } else {
          setFavoriteError('目前購物車沒有有效品項。');
        }
      } catch {
        setFavoriteError('常用訂單儲存失敗，請稍後再試或回報管理員。');
      } finally {
        setFavoriteBusy(false);
      }
    })();
  };

  if (isSuperAdmin && view === 'catalog') {
    return (
      <div className="space-y-3 pb-36 max-w-3xl mx-auto lg:max-w-none">
        <div className={Style.Toolbar}>
          <h2 className={Style.Title}>
            <ShoppingBasket className="text-amber-500 shrink-0" size={26} />
            批貨與下單
          </h2>
          <div className={Style.Tabs}>
            <button
              type="button"
              onClick={() => setView('order')}
              className={cn(
                'flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium',
                'text-zinc-400'
              )}
            >
              叫貨
            </button>
            <button
              type="button"
              className="flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium bg-amber-600/25 text-amber-200"
            >
              品項與單價
            </button>
          </div>
        </div>
        <ItemCatalogSettings embedded />
      </div>
    );
  }

  if (isFranchisee && view === 'retail') {
    return (
      <div className="space-y-3 pb-36 max-w-3xl mx-auto lg:max-w-none">
        <div className={Style.Toolbar}>
          <h2 className={Style.Title}>
            <ShoppingBasket className="text-amber-500 shrink-0" size={26} />
            批貨與下單
          </h2>
          <div className={Style.Tabs}>
            <button
              type="button"
              onClick={() => setView('order')}
              className="flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium text-zinc-400 hover:text-zinc-200"
            >
              叫貨
            </button>
            <button
              type="button"
              className="flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium bg-amber-600/25 text-amber-200"
            >
              本店零售價
            </button>
          </div>
        </div>
        <ItemCatalogSettings embedded retailOnly />
      </div>
    );
  }

  return (
    <div
      data-tools={tools} aria-busy={checkoutBusy}
      inert={checkoutBusy}
      className={cn(
        'min-w-0 border-0 p-0 space-y-3 max-w-3xl mx-auto lg:max-w-none',
        'pb-[6.75rem] lg:pb-[4.5rem]'
      )}
    >
      <div className={Style.Toolbar}>
        <div className={rapid ? "flex items-center justify-between gap-2" : undefined}>
          <h2 className={Style.Title}>
            <ShoppingBasket className="text-amber-500 shrink-0" size={26} />
            批貨與下單
          </h2>
          {rapid&&<div ref={setBatchHost}/>}
        </div>
        {isSuperAdmin ? (
          <div className={Style.Tabs}>
            <button
              type="button"
              onClick={() => setView('order')}
              className={cn(
                'flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium',
                view === 'order' ? 'bg-amber-600/25 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              叫貨
            </button>
            <button
              type="button"
              onClick={() => setView('catalog')}
              className={cn(
                'flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium',
                view === 'catalog' ? 'bg-amber-600/25 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              品項與單價
            </button>
          </div>
        ) : isFranchisee ? (
          <div className={Style.Tabs}>
            <button
              type="button"
              onClick={() => setView('order')}
              className={cn(
                'flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium',
                view === 'order' ? 'bg-amber-600/25 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              叫貨
            </button>
            <button
              type="button"
              onClick={() => setView('retail')}
              className={cn(
                'flex-1 sm:flex-none min-h-10 px-4 rounded-lg text-sm font-medium',
                view === 'retail' ? 'bg-amber-600/25 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              本店零售價
            </button>
          </div>
        ) : null}
      </div>
      {legacyQuantityReviewRequired && (
        <div role="alert" className="border-y border-amber-600 py-3 text-sm text-amber-200">
          <p>這是舊版叫貨草稿，數量可能是扣餘前的預計帶出量。請先核對目前輸入的工廠實際補貨量；前次剩餘會另外加上，資料尚未送出。</p>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={false} aria-label="已核對工廠補貨量"
              onChange={() => setLegacyQuantityReviewRequired(false)} />
            已核對工廠補貨量
          </label>
        </div>
      )}

      <div className="studio toolbox">
{[['carry','扣餘貨'],['sales','查售出'],['saved','常用單']].map(([id,title])=><button key={id} type="button" aria-expanded={tools===id} onClick={()=>{setTools(tools===id?'':id);if(id==='sales')setStallDaySalesOpen(true);if(id==='saved')setFavoritesPanelOpen(true)}}>{title}<span>{tools===id?'－':'＋'}</span></button>)}</div>
      <div className="carry rounded-2xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarDays className="shrink-0 text-amber-400" size={20} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-200">帶入剩餘訂單（可多選）</p>
            </div>
          </div>
          <div className="w-full sm:max-w-md shrink-0 flex flex-col sm:flex-row sm:items-stretch gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="stall-basis-order" className="sr-only">
                欲扣除餘貨的訂單
              </label>
              <select
                id="stall-basis-order"
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  setStallBasisOrderIds((ids) => Array.from(new Set([...ids, v])));
                  setPreferredProcurementBasisOrderId(v);
                  setCheckoutSyncNotice(null);
                }}
                disabled={basisOrders.length === 0}
                className="w-full min-h-11 rounded-xl border-2 border-zinc-700 bg-zinc-900/90 px-3 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {basisOrders.length === 0 ? (
                  <option value="">尚無可選單</option>
                ) : (
                  <>
                    <option value="">選擇要加入的剩餘訂單</option>
                    {basisOrders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(o))} ·
                        建單 {displayOrderCreatedByLabel(o)} ·
                        {resolveOrderStoreLabel(o)} ·
                        單號 {o.id} ·
                        {o.status === '已完成' ? '已出貨' : o.status}／{o.stallCountCompletedAt ? '已盤點' : '未盤點'}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                setStallBasisOrderIds([]);
                setPreferredProcurementBasisOrderId('');
                setCheckoutSyncNotice(null);
              }}
              disabled={basisOrders.length === 0 || !stallBasisOrderId}
              className="shrink-0 min-h-11 px-3 rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-300 text-sm font-medium hover:border-amber-600/50 hover:text-amber-200 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              清空
            </button>
          </div>
        </div>
        {stallBasisOrderIds.length > 0 && (
          <div className="space-y-2 border-t border-zinc-800 pt-2">
            <p className="text-sm text-amber-300">已選 {stallBasisOrderIds.length} 張剩餘訂單</p>
            {stallBasisOrderIds.map((id) => (
              <label key={id} className="flex items-start gap-2 py-1 text-sm text-zinc-300">
                <input type="checkbox" checked aria-label={`帶入剩餘 ${id}`}
                  onChange={() => setStallBasisOrderIds((ids) => ids.filter((value) => value !== id))} />
                <span className="min-w-0 break-all">{basisOrdersList.find((order) => order.id === id)
                  ? `${formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(basisOrdersList.find((order) => order.id === id)!))} · ${id}` : id}</span>
              </label>
            ))}
          </div>
        )}
        {basisOrders.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button data-action="deduct"
              type="button"
              onClick={applyManualCartDeductStallBasisRemain}
              disabled={!stallBasisOrderId.trim() || totalCount <= 0}
              className="w-full sm:w-auto min-h-10 px-4 rounded-xl border border-amber-600/60 bg-amber-600/10 text-amber-200 text-sm font-semibold hover:bg-amber-600/20 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              以目前購物車扣除盤點剩餘
            </button>
            {manualBasisDeduceError ? (
              <p className="text-xs text-rose-400/90" role="status">
                {manualBasisDeduceError}
              </p>
            ) : null}
          </div>
        )}
        {basisOrders.length === 0 && (
          <p className="procurement-empty-basis-note text-xs text-amber-200/80 border border-amber-800/50 rounded-lg px-2.5 py-2 bg-amber-950/30">
            尚無「已完成盤點」的叫貨單。請在「攤上盤點」完成一筆後，此處才會出現可扣餘貨的訂單。
          </p>
        )}
      </div>

      {checkoutSyncNotice && (
        <div className="bg-amber-600/15 border border-amber-500/50 text-amber-100 px-4 py-3 rounded-xl text-sm sm:text-base leading-relaxed">
          {checkoutSyncNotice}
        </div>
      )}

      {submitError && (
        <div
          className="bg-rose-600/15 border border-rose-500/60 text-rose-100 px-4 py-3 rounded-xl text-sm sm:text-base leading-relaxed"
          role="alert"
        >
          <p className="font-semibold text-rose-200">訂單送出失敗</p>
          <p className="mt-1">{submitError}</p>
        </div>
      )}

      {orderSuccess && (
        <div className="bg-emerald-600/20 border border-emerald-500/50 text-emerald-400 px-4 py-3 rounded-xl flex items-center gap-3 text-sm sm:text-base">
          <CheckCircle2 size={20} className="shrink-0" />
          <p className="font-medium">訂單已送出。</p>
        </div>
      )}

      <div className="bg-zinc-900/40 border border-zinc-800 rounded-2xl overflow-hidden">
        <button data-action="history"
          type="button"
          onClick={() => setStallDaySalesOpen((o) => !o)}
          className="w-full p-4 sm:p-5 flex items-start sm:items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
          aria-expanded={stallDaySalesOpen}
        >
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center border border-zinc-700 flex-shrink-0">
              <BarChart2 size={22} className="text-amber-500/80" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#f5f2ed]">
                {selectedBasisOrder
                  ? `所選盤點單帳上售出${
                      selectedBasisOrder.stallCountBasisYmd
                        ? `（${formatYmdWithWeekday(selectedBasisOrder.stallCountBasisYmd)}）`
                        : '（盤點日未押）'
                    }`
                  : '所選盤點單帳上售出（—）'}
              </p>
              {selectedBasisOrder && (
                <p className="text-[0.6875rem] text-zinc-500 mt-0.5 font-mono truncate" title={selectedBasisOrder.id}>
                  單號 {selectedBasisOrder.id} ·{' '}
                  {selectedBasisOrder.status === '已完成' ? '已出貨' : selectedBasisOrder.status}
                </p>
              )}
              <p className="text-xs text-zinc-600 mt-1.5">
                販售品 售出 {stallDayRetailSold.toLocaleString()} 單位 · 應有營收 ${' '}
                {Math.round(stallDayKpi.shouldRevenue).toLocaleString()} · 帶出 ${' '}
                {Math.round(stallDayKpi.estTotal).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className="sr-only">{stallDaySalesOpen ? '收合' : '展開'}</span>
            {stallDaySalesOpen ? <ChevronUp className="text-zinc-500" size={20} /> : <ChevronDown className="text-zinc-500" size={20} />}
          </div>
        </button>
        {stallDaySalesOpen && (
          <div className="border-t border-zinc-800 bg-zinc-900/50 px-4 sm:px-5 py-4">
            <p className="text-xs text-zinc-500 uppercase tracking-widest mb-2">品項彙整</p>
            {stallDaySalesRows.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {stallDaySalesRows.map(({ item, c }) => (
                  <li
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3 text-zinc-300 border-b border-zinc-800/60 pb-2 last:border-0 last:pb-0"
                  >
                    <span className="min-w-0 font-medium text-rose-200/90">{item.name}</span>
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs sm:text-sm text-zinc-500 tabular-nums">
                      <span>
                        帶出 <span className="text-zinc-300">{c.out.toLocaleString()}</span>
                        {' '}{item.pieceUnit}<LiangJinQtyHint liangQty={c.out} pieceUnit={item.pieceUnit} className="text-[10px] sm:text-xs" />
                      </span>
                      <span>
                        剩餘 <span className="text-zinc-300">{c.remain.toLocaleString()}</span>
                        {' '}{item.pieceUnit}<LiangJinQtyHint liangQty={c.remain} pieceUnit={item.pieceUnit} className="text-[10px] sm:text-xs" />
                      </span>
                      <span>
                        售出 <span className="text-amber-300/90 font-medium">{c.sold.toLocaleString()}</span>
                        {' '}{item.pieceUnit}<LiangJinQtyHint liangQty={c.sold} pieceUnit={item.pieceUnit} className="text-[10px] sm:text-xs" />
                      </span>
                      <span className="text-zinc-400">
                        {`售出面額 $ ${Math.round(c.soldRevenue).toLocaleString()}`}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-zinc-500">此日尚無資料。</p>
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/35 overflow-hidden">
        <button data-action="favorites"
          type="button"
          onClick={() => setFavoritesPanelOpen((o) => !o)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
          aria-expanded={favoritesPanelOpen}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Bookmark size={18} className="shrink-0 text-amber-500" />
            <h3 className="text-sm font-semibold text-amber-200/90 min-w-0">常用訂單</h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="sr-only">{favoritesPanelOpen ? '收合' : '展開'}</span>
            {favoritesPanelOpen ? (
              <ChevronUp className="text-zinc-500" size={20} />
            ) : (
              <ChevronDown className="text-zinc-500" size={20} />
            )}
          </div>
        </button>
        {favoritesPanelOpen && (
          <div className="border-t border-zinc-800 px-4 py-3 space-y-3 bg-zinc-900/50">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="flex-1 min-w-0">
                <label className="sr-only" htmlFor="favorite-name">
                  新常用訂單名稱
                </label>
                <input
                  id="favorite-name"
                  type="text"
                  value={newFavoriteName}
                  onChange={(e) => setNewFavoriteName(e.target.value)}
                  placeholder="名稱（例：週一固定、週五加量、明日預訂）"
                  className="w-full h-11 rounded-xl border-2 border-zinc-700 bg-zinc-900/80 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                />
              </div>
              <button
                type="button"
                onClick={saveAsFavorite}
                disabled={totalCount === 0 || favoriteBusy}
                className="shrink-0 h-11 px-4 rounded-xl border-2 border-amber-600/50 bg-amber-600/20 text-amber-200 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed active:bg-amber-600/30"
              >
                {favoriteBusy ? '儲存中…' : '儲存目前訂單'}
              </button>
            </div>
            {favoriteError && (
              <p className="text-xs text-rose-400/90" role="status">
                {favoriteError}
              </p>
            )}
            {favorites.length > 0 ? (
              <ul className="space-y-2">
                {favorites.map((f) => {
                  const favoriteLineTotal = Object.entries(f.quantities).reduce(
                    (sum, [id, qty]) => {
                      const item = getSupplyItem(id, supplyRetailView);
                      const q = Number(qty) || 0;
                      if (!item || q <= 0) return sum;
                      if (userRole === 'franchisee' && isFranchiseeSelfSuppliedItem(item)) return sum;
                      return sum + procurementCheckoutUnitPrice(item, userRole) * q;
                    },
                    0
                  );
                  const favoriteRetailTotal = Object.entries(f.quantities).reduce(
                    (sum, [id, qty]) => {
                      const item = getSupplyItem(id, supplyRetailView);
                      const q = Number(qty) || 0;
                      if (!item || q <= 0) return sum;
                      return sum + estimatedRetailPerPackage(item) * q;
                    },
                    0
                  );
                  return (
                    <li
                      key={f.id}
                      className={cn(
                        'flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border px-3 py-2.5 transition-colors',
                        deleteArmedId === f.id
                          ? 'border-rose-500/50 bg-rose-950/25 ring-1 ring-rose-500/20'
                          : 'border-zinc-800 bg-zinc-900/50'
                      )}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-zinc-200 truncate">{f.name}</p>
                        <div className="mt-1 space-y-0.5 text-xs tabular-nums">
                          {showProcurementCost && (
                            <p className="text-amber-400/90 font-medium">
                              {payableTitle} ${' '}
                              {(Math.round(favoriteLineTotal * 100) / 100).toLocaleString('zh-TW', {
                                maximumFractionDigits: FavoriteAmount.MaxDigits,
                                minimumFractionDigits: FavoriteAmount.MinDigits,
                              })}
                            </p>
                          )}
                          <p
                            className={cn(
                              'font-medium',
                              showProcurementCost ? 'text-emerald-400/90' : 'text-emerald-400'
                            )}
                          >
                            零售 ${' '}
                            {(Math.round(favoriteRetailTotal * 100) / 100).toLocaleString('zh-TW', {
                              maximumFractionDigits: FavoriteAmount.MaxDigits,
                              minimumFractionDigits: FavoriteAmount.MinDigits,
                            })}
                          </p>
                        </div>
                        {deleteArmedId === f.id && (
                          <p className="text-[0.6875rem] text-rose-300/90 mt-1">
                            再按一次垃圾桶，才會刪除此常用訂單。
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteArmedId(null);
                            applyFavoriteReplace(f);
                          }}
                          className="min-h-9 px-3 rounded-lg bg-amber-600 text-zinc-950 text-xs font-bold"
                        >
                          套用
                        </button>
                        <button
                          type="button"
                          onClick={() => applyFavoriteDeductStallBasisRemain(f)}
                          className="min-h-9 px-3 rounded-lg border border-amber-600/60 bg-amber-600/10 text-amber-200 text-xs font-semibold hover:bg-amber-600/20"
                          title="扣盤點剩再帶入"
                        >
                          扣盤點剩再帶入
                        </button>
                        {deleteArmedId === f.id && (
                          <button
                            type="button"
                            onClick={() => setDeleteArmedId(null)}
                            className="min-h-9 px-2 text-xs text-zinc-500 hover:text-zinc-300"
                          >
                            取消
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteFavoriteClick(f)}
                          disabled={favoriteBusy}
                          className={cn(
                            'min-h-9 min-w-9 p-0 rounded-lg border flex items-center justify-center',
                            deleteArmedId === f.id
                              ? 'border-rose-500/70 bg-rose-600/20 text-rose-300 hover:bg-rose-600/30'
                              : 'border-zinc-700 text-zinc-500 hover:text-rose-400 hover:border-rose-800',
                            favoriteBusy && 'opacity-50 cursor-not-allowed'
                          )}
                          title={deleteArmedId === f.id ? '再按以確認刪除' : '刪除（需再按一次確認）'}
                          aria-label={
                            deleteArmedId === f.id
                              ? `確認刪除 ${f.name}`
                              : `刪除 ${f.name}，需再按一次`
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-zinc-500">
                尚無儲存。把購物車湊好後按「儲存目前訂單」即可在這裡重複使用。
              </p>
            )}
          </div>
        )}
      </div>

      <div className="static -mx-1 px-1 pt-1 pb-2 bg-ds-sticky-bar backdrop-blur-sm border-b border-ds-soft sm:static sm:border-0 sm:bg-transparent sm:backdrop-blur-none sm:pb-0 sm:pt-0">
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-none touch-pan-x">
          {CATEGORY_CHIPS.map((c) => (
            <button data-action="category"
              key={c.id}
              type="button"
              onClick={() => {setQuery('');setActiveCategory(c.id as 'all' | ItemCategory)}}
              className={cn(
                'flex-shrink-0 min-h-9 px-3 rounded-full text-xs sm:min-h-10 sm:px-4 sm:text-sm font-medium border transition-colors',
                activeCategory === c.id
                  ? 'bg-amber-600/20 text-amber-400 border-amber-600/50'
                  : 'bg-zinc-900/80 border-zinc-700 text-zinc-400 active:bg-zinc-800'
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {isNarrow&&<div className="qo qoBar">{['快速叫貨','原雙欄模式'].map((title,k)=>
        <button type="button" key={title} aria-pressed={quick===(k===0)} onClick={()=>{setQuick(!k);localStorage.setItem('dk.orderLayout',k?'grid':'quick')}}>{title}</button>)}</div>}
      <div className="studio quick"><input type="search" aria-label="快速找品項" placeholder="搜尋這個分類" value={query} onChange={e=>setQuery(e.target.value)}/><button type="button" onClick={()=>setTray(true)}>已選 {previewLines.length} 項 ↑</button></div>
      {query&&!visibleItems.some(i=>i.name.includes(query.trim()))&&<p className="studio">這個分類沒有符合的品項。<button onClick={()=>{setQuery('');setActiveCategory('all')}}>顯示全部</button></p>}
      {visibleItems.length === 0 && (
        <p className="text-center text-zinc-500 py-10 text-sm">此分類沒有品項。</p>
      )}

      {rapid?<div key={submissionId+stallBasisOrderIds.join(',')+cartDeductedBasisOrderId}>
        <QuickOrder batchHost={batchHost} dock={dock} actions={actions} weekday={referenceWeekdayIdx} onDay={selectReferenceWeekday} onMode={setReferenceMode}
        scope={activeCategory+":"+query} items={visibleItems.filter(i=>i.name.includes(query.trim()))} cart={effectiveCart}
        change={next=>{if(!checkoutInFlightRef.current){setCart(next);setQtyInputDraft({})}}}
        role={userRole} date={newOrderDateYmd} carry={carryoverRemainByItem} orders={basisOrdersList}
        reference={weekdaySoldRef} tick={stallTick}/></div>:
      <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2 sm:gap-2.5">
        {visibleItems.map((item) => {
          const catalogItem = getSupplyItem(item.id, supplyRetailView) ?? item;
          const priceUnit = supplyItemPriceUnitLabel(catalogItem);
          const q = cart[item.id] || 0;
          const effectiveOrderQty =
            item.id in qtyInputDraft ? parseQtyInput(qtyInputDraft[item.id]) : roundProcurementQty(q);
          const hqPkg = hqCostPerPackage(catalogItem);
          const directStoreBatchPrice = procurementCheckoutUnitPrice(catalogItem, userRole);
          return (
            <li
              key={catalogItem.id} data-filtered={!catalogItem.name.includes(query.trim())} data-picked={effectiveOrderQty>0}
              className={cn(
                'flex flex-col rounded-xl border p-2.5 sm:p-3',
                q > 0
                  ? 'border-amber-500/50 bg-amber-600/10 ring-1 ring-amber-600/20'
                  : isConsumableItem(catalogItem)
                    ? 'border-amber-900/50 bg-amber-950/20'
                    : 'border-zinc-800/90 bg-zinc-900/40'
              )}
            >
              <div className="flex items-start justify-between gap-1.5 gap-y-0">
                <h3 className="text-[0.95rem] sm:text-base font-semibold text-zinc-100 leading-snug line-clamp-2 min-w-0 flex-1 pr-0.5">
                  {catalogItem.name}
                </h3>
                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  {isConsumableItem(catalogItem) && (
                    <span className="text-[0.5rem] sm:text-[0.5625rem] font-bold bg-amber-800/50 text-amber-200 border border-amber-600/50 px-1 py-0.5 rounded leading-none">
                      消耗品
                    </span>
                  )}
                  {catalogItem.tag && (
                    <span className="text-[0.5625rem] sm:text-[0.625rem] font-bold bg-amber-600 text-zinc-950 px-1.5 py-0.5 rounded leading-none">
                      {catalogItem.tag}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex flex-col items-end gap-0.5 text-xs leading-snug">
                {isFranchisee ? (
                  <>
                    <span className="text-amber-400 font-semibold tabular-nums text-[0.8125rem] sm:text-sm">
                      批貨 ${pricePerPackage(catalogItem).toLocaleString()}
                      <span className="text-zinc-500 font-normal">／{priceUnit}</span>
                    </span>
                    <span className="text-emerald-400/95 font-semibold tabular-nums text-[0.75rem] sm:text-[0.8125rem]">
                      零售 ${estimatedRetailPerPackage(catalogItem).toLocaleString()}
                      <span className="text-zinc-500 font-normal">／{priceUnit}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className={cn(
                        'font-semibold tabular-nums text-[0.8125rem] sm:text-sm text-right max-w-full',
                        hqPkg != null ? 'text-sky-300/95' : 'text-amber-400/95',
                      )}
                    >
                      批價 ${directStoreBatchPrice.toLocaleString()}
                      <span className="text-zinc-500 font-normal">／{priceUnit}</span>
                    </span>
                    <span className="text-emerald-400 font-semibold tabular-nums text-[0.8125rem] sm:text-sm text-right max-w-full">
                      零售 ${estimatedRetailPerPackage(catalogItem).toLocaleString()}
                      <span className="text-zinc-500 font-normal">／{priceUnit}</span>
                    </span>
                  </>
                )}
              </div>
              <div className="procurement-product-ref-panel mt-1.5 rounded-lg border border-zinc-800/80 bg-zinc-950/50 px-2 py-1.5 text-[0.6875rem] sm:text-[0.72rem] text-zinc-400 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span>昨日剩貨</span>
                  <span className="tabular-nums text-zinc-300">
                    {(carryoverRemainByItem[catalogItem.id] ?? 0).toLocaleString()}
                    {' '}{priceUnit}<LiangJinQtyHint
                      liangQty={carryoverRemainByItem[catalogItem.id] ?? 0}
                      pieceUnit={priceUnit}
                      className="text-[0.625rem]"
                    />
                  </span>
                </div>
                {!isConsumableItem(catalogItem) && (
                  <div className="flex items-center justify-between gap-2">
                    <span>{referenceSoldRowLabel}</span>
                    <span className="tabular-nums text-sky-300/90 shrink-0">
                      {weekdaySoldRef.hasCompletedStallDay &&
                      (weekdaySoldRef.soldByProductId.has(catalogItem.id) ||
                        weekdaySoldRef.outByProductId.has(catalogItem.id)) ? (
                        <>
                          {weekdaySoldRef.estimatedProductIds.has(catalogItem.id) && <span className="text-xs">估 </span>}
                          {(weekdaySoldRef.soldByProductId.get(catalogItem.id) ?? 0).toLocaleString()}{jinHint(weekdaySoldRef.soldByProductId.get(catalogItem.id)??0,priceUnit)}
                          <span className="text-zinc-500">/</span>
                          <span className="text-emerald-300/90">
                            {(weekdaySoldRef.outByProductId.get(catalogItem.id) ?? 0).toLocaleString()}{jinHint(weekdaySoldRef.outByProductId.get(catalogItem.id)??0,priceUnit)}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span>下單數量</span>
                  <span className="tabular-nums text-amber-300">
                    {effectiveOrderQty.toLocaleString()}
                    {' '}{priceUnit}<LiangJinQtyHint liangQty={effectiveOrderQty} pieceUnit={priceUnit} className="text-[0.625rem]" />
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>預計帶出</span>
                  <span className="tabular-nums text-emerald-300">
                    {roundProcurementQty((carryoverRemainByItem[catalogItem.id] ?? 0) + effectiveOrderQty).toLocaleString()}
                    {' '}{priceUnit}<LiangJinQtyHint
                      liangQty={roundProcurementQty((carryoverRemainByItem[catalogItem.id] ?? 0) + effectiveOrderQty)}
                      pieceUnit={priceUnit}
                      className="text-[0.625rem]"
                    />
                  </span>
                </div>
              </div>

              <div className="studio meter" title="預計帶出相對於參考售出量">{(weekdaySoldRef.soldByProductId.get(item.id)??0)>0&&<i style={{width:Math.min(100,100*((carryoverRemainByItem[item.id]??0)+effectiveOrderQty)/weekdaySoldRef.soldByProductId.get(item.id)!)+'%'}}/>}</div>
              <div className="mt-2.5 flex items-stretch rounded-lg border border-zinc-700/80 bg-zinc-950/60 overflow-hidden min-h-[2.75rem] sm:min-h-12">
                <button data-action="decrease"
                  type="button"
                  tabIndex={-1}
                  aria-label={`${catalogItem.name} 減一`}
                  onClick={() => bumpQty(catalogItem.id, -1)}
                  className="w-9 min-w-9 sm:w-10 min-h-[2.75rem] sm:min-h-12 flex items-center justify-center text-zinc-400 active:bg-zinc-800/90 sm:active:bg-zinc-800/80"
                >
                  <Minus size={20} strokeWidth={2.5} />
                </button>
                <div className="flex-1 min-w-[2.5rem] flex flex-col items-stretch justify-center border-x border-zinc-800/80 px-0.5 py-0.5">
                  <input
                    type="text"
                    name={`qty-${catalogItem.id}`}
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    id={`proc-qty-${catalogItem.id}`}
                    value={
                      catalogItem.id in qtyInputDraft
                        ? qtyInputDraft[catalogItem.id]
                        : q > 0
                          ? String(roundProcurementQty(q))
                          : ''
                    }
                    onChange={(e) => {
                      let t = e.target.value.replace(/[^\d.]/g, '');
                      const firstDot = t.indexOf('.');
                      if (firstDot !== -1) {
                        t =
                          t.slice(0, firstDot + 1) +
                          t.slice(firstDot + 1).replace(/\./g, '');
                      }
                      const segs = t.split('.');
                      if (segs[1] && segs[1].length > 3) {
                        t = `${segs[0]}.${segs[1].slice(0, 3)}`;
                      }
                      if (t.length > 20) t = t.slice(0, 20);
                      setQtyInputDraft((p) => ({ ...p, [catalogItem.id]: t }));
                    }}
                    onFocus={(e) => {
                      setQtyInputDraft((p) => {
                        if (p[catalogItem.id] !== undefined) return p;
                        return {
                          ...p,
                          [catalogItem.id]: q > 0 ? String(roundProcurementQty(q)) : '',
                        };
                      });
                      e.currentTarget.select();
                    }}
                    onBlur={() => {
                      const cur = qtyInputDraft[catalogItem.id];
                      if (cur === undefined) return;
                      const n = parseQtyInput(cur);
                      setItemQty(catalogItem.id, n);
                      clearQtyDraft(catalogItem.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="0"
                    className="w-full min-h-0 flex-1 bg-zinc-900/30 text-center text-base sm:text-lg font-bold tabular-nums text-amber-400 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:ring-inset rounded-sm"
                    aria-label={`${catalogItem.name} 數量（單位：${priceUnit}），可小數、最多三位小數，0–${PROCUREMENT_QTY_MAX.toLocaleString()}`}
                  />
                  <span className="text-[0.5625rem] sm:text-[0.625rem] text-zinc-500 text-center leading-none pb-0.5 pointer-events-none truncate max-w-full px-0.5">
                    {priceUnit}
                    <LiangJinQtyHint
                      liangQty={effectiveOrderQty}
                      pieceUnit={priceUnit}
                      className="text-[0.5rem] sm:text-[0.5625rem] block mt-0.5"
                    />
                  </span>
                </div>
                <button data-action="increase"
                  type="button"
                  tabIndex={-1}
                  aria-label={`${catalogItem.name} 加一`}
                  onClick={() => bumpQty(catalogItem.id, 1)}
                  className="w-9 min-w-9 sm:w-10 min-h-[2.75rem] sm:min-h-12 flex items-center justify-center text-amber-500 active:bg-amber-600/20"
                >
                  <Plus size={20} strokeWidth={2.5} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>}

      <div
        ref={checkoutDockRef}
        className={cn(
          'procurement-checkout-dock fixed left-0 right-0 lg:left-64 z-40 pointer-events-none bg-gradient-to-t from-[#0a0a0a] to-transparent',
          dockTight
            ? 'px-2 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-0.5'
            : 'px-3 lg:px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-2 pt-0.5 lg:pt-1'
        )}
      >
        <div
          className={cn(
            'max-w-3xl mx-auto pointer-events-auto border border-zinc-700/90 bg-zinc-950/95 backdrop-blur-md shadow-2xl',
            'rounded-xl p-2 flex flex-col gap-1.5 lg:flex-row lg:items-center lg:gap-2.5 lg:p-1.5 lg:rounded-lg'
          )}
        >
          {rapid?<div ref={setDock}/>:<div className="flex items-center gap-x-1.5 gap-y-1 min-w-0 lg:flex-1 lg:min-w-0">
            <span className="text-[10px] lg:text-xs leading-none text-zinc-500 shrink-0">參考</span>
            {showReferenceDataDate ? (
              <span className="text-[10px] lg:text-xs leading-none text-amber-200/90 tabular-nums truncate min-w-0 flex-1 basis-0">
                {formatSlashYmdWithWeekdayFromYmd(referenceDataDisplayYmd)}
              </span>
            ) : (
              <span className="min-w-0 flex-1 basis-0" aria-hidden />
            )}
            <div
              className="grid grid-cols-4 overflow-hidden rounded-md border border-zinc-700/80 bg-zinc-950/90"
              role="radiogroup"
              aria-label="售出參考模式（最高／平均／上週／最低）"
            >
              {PROCUREMENT_REFERENCE_MODE_OPTIONS.map((opt) => {
                const active = referenceMode === opt.value;
                return (
                  <button data-action="reference"
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setReferenceMode(opt.value)}
                    className={cn(
                      'h-6 min-w-[2.55rem] px-1 text-[10px] leading-none transition-colors lg:h-7 lg:min-w-[3rem] lg:px-1.5 lg:text-xs',
                      'border-r border-zinc-800/80 last:border-r-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-500/70',
                      active
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-zinc-100',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <select
              aria-label="參考星期（同名星期售出參考）"
              value={String(referenceWeekdayIdx)}
              onChange={(e) => selectReferenceWeekday(Number(e.target.value))}
              className={PROC_WEEKDAY_SELECT_CLASS}
            >
              {PROCUREMENT_WEEKDAY_LABELS.map((label, idx) => (
                <option key={label} value={idx}>
                  {label}
                </option>
              ))}
            </select>
          </div>}

          <div className={rapid?'qoCheckout':'flex flex-row flex-nowrap items-center gap-1.5 lg:shrink-0 lg:border-l lg:border-zinc-800/80 lg:pl-2.5'}>
            {rapid?<button type="button" className="qoCart" aria-label="展開購物車" onClick={()=>setTray(true)}>
              <span><b>{previewLines.length} 項</b>　批貨 ${totalPayablePrice.toLocaleString()}</span>
              <span>售完 ${soldOutRetailEstimate.toLocaleString()} ︿</span>
            </button>:<>
            <button className="studio basket" type="button" onClick={()=>setTray(true)} aria-label="展開購物車">{previewLines.length} 項 ↑</button>
            <ShoppingBasket className="text-amber-500 shrink-0 self-center lg:w-5 lg:h-5" size={18} aria-hidden />
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <div
                className="flex flex-wrap items-baseline gap-x-1 gap-y-0 text-[10px] lg:text-xs leading-tight tabular-nums"
                aria-label="訂單金額摘要"
              >
                <span className="text-zinc-500 shrink-0">批貨</span>
                <span
                  className="font-semibold text-amber-400 shrink-0"
                  title={showProcurementCost ? compactPayableHint : undefined}
                >
                  $ {totalPayablePrice.toLocaleString()}
                </span>
                <span className="text-zinc-600 shrink-0" aria-hidden>
                  ·
                </span>
                <span className="text-zinc-500 shrink-0">售完</span>
                <span className="font-semibold text-emerald-400 shrink-0">
                  $ {soldOutRetailEstimate.toLocaleString()}
                </span>
              </div>
            </div>
            </>}
            <div className={rapid?'contents':'flex shrink-0 gap-1 items-stretch'}>
              {rapid?<div className="contents" ref={setActions}/>:<button data-action="clear"
                type="button"
                onClick={() => {
                  setCart({});
                  setQtyInputDraft({});
                  setSubmitModalOpen(false);
                }}
                className="min-w-0 h-9 lg:h-8 px-2.5 rounded-lg border border-zinc-600 bg-zinc-900/80 text-zinc-200 text-xs font-semibold hover:bg-zinc-800 active:scale-[0.98]"
              >
                清空
              </button>}
              <button data-action="submit"
                type="button"
                onClick={openSubmitConfirm}
                disabled={(totalCount <= 0 && !hasCarryoverStock) || checkoutBusy || legacyQuantityReviewRequired}
                className="min-w-0 h-9 lg:h-8 px-3 rounded-lg bg-amber-500 text-zinc-950 text-xs font-bold active:scale-[0.98] inline-flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="送出訂單"
              >
                <ListOrdered size={15} className="shrink-0" aria-hidden />
                <span className="lg:hidden">{checkoutBusy ? '送出中' : '送出'}</span>
                <span className="hidden lg:inline">{checkoutBusy ? '送出中' : '送出訂單'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {tray&&<div className="studio veil" onClick={()=>setTray(false)}><section role="dialog" aria-label="購物車" onClick={e=>e.stopPropagation()}><header><b>本次叫貨 · {previewLines.length} 項</b><button onClick={()=>setTray(false)}>關閉 ×</button></header>{previewLines.length===0&&<p>還沒選商品，先用 ＋ 加入。</p>}{previewLines.map(l=><div key={l.productId}><b>{l.name}</b><span>{l.qty} {l.unit}{jinHint(l.qty,l.unit)}</span><strong>$ {(l.qty*l.unitPrice).toLocaleString()}</strong></div>)}<header>批貨合計 <b>$ {totalPayablePrice.toLocaleString()}</b></header><button className="proGold" onClick={()=>setTray(false)}>返回批貨頁</button></section></div>}
      {submitModalOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4 bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-order-confirm-title"
        >
          <div className="w-full max-w-md min-w-0 max-h-[min(90dvh,100%)] overflow-y-auto overscroll-y-contain rounded-t-2xl sm:rounded-2xl border border-zinc-700 border-b-0 sm:border-b bg-zinc-900 shadow-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 sm:pb-6 animate-in fade-in duration-200">
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <h3 id="submit-order-confirm-title" className="text-lg font-bold text-[#f5f2ed]">
                  確認送出訂單？
                </h3>
                <p className="text-xs sm:text-sm text-zinc-500 mt-2 leading-relaxed break-words">
                  {showProcurementCost ? (
                    <>
                      {payableTitle}{' '}
                      <span className="text-amber-400 font-semibold tabular-nums">
                        $ {totalPayablePrice.toLocaleString()}
                      </span>
                      {userRole === 'franchisee' && selfSuppliedDeduction > 0 && (
                        <>
                          {' '}・ 扣除自備{' '}
                          <span className="text-zinc-300 font-semibold tabular-nums">
                            $ {Math.round(selfSuppliedDeduction).toLocaleString()}
                          </span>
                          {' '}・ 實際應付{' '}
                          <span className="text-amber-300 font-semibold tabular-nums">
                            $ {Math.round(franchiseeNetPayable).toLocaleString()}
                          </span>
                        </>
                      )}
                      {userRole === 'franchisee' && totalSelfSuppliedCost > 0 && (
                        <>
                          {' '}・ 自備成本{' '}
                          <span className="text-zinc-300 font-semibold tabular-nums">
                            $ {Math.round(totalSelfSuppliedCost).toLocaleString()}
                          </span>
                        </>
                      )}
                      ・ 零售{' '}
                      <span className="text-emerald-400 font-semibold tabular-nums">
                        $ {totalRetailEstimate.toLocaleString()}
                      </span>
                    </>
                  ) : (
                    <>
                      零售合計（參考）{' '}
                      <span className="text-emerald-400 font-semibold tabular-nums">
                        $ {totalRetailEstimate.toLocaleString()}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                disabled={checkoutBusy}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300 shrink-0"
                aria-label="關閉"
              >
                <X size={22} />
              </button>
            </div>
            <div className="mt-4 min-w-0 max-w-full">
              <label
                htmlFor="new-order-date-ymd"
                className="block min-w-0 max-w-full cursor-pointer rounded-xl border-2 border-zinc-700/90 bg-zinc-950/80 p-2.5 sm:p-3 transition-colors hover:border-zinc-600 focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/25"
              >
                <span className="block text-xs font-medium text-zinc-400 mb-2">訂單日期（點此區選擇）</span>
                <div className="relative min-w-0 max-w-full overflow-hidden">
                  <input
                    id="new-order-date-ymd"
                    type="date"
                    value={newOrderDateYmd}
                    onChange={(e) => syncOrderDateFromPicker(e.target.value)}
                    className="box-border w-full max-w-full min-w-0 min-h-11 sm:min-h-12 cursor-pointer rounded-lg border border-zinc-600/80 bg-zinc-900/90 pl-3 pr-10 py-2 text-sm text-zinc-100 [color-scheme:dark] focus:outline-none"
                  />
                  <CalendarDays
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-amber-500/80"
                    size={20}
                    aria-hidden
                  />
                </div>
              </label>
            </div>
            {(userRole === 'admin' || userRole === 'employee') && (
              <label className="mt-4 flex items-start gap-2.5 rounded-xl border border-zinc-700/80 bg-zinc-950/60 px-3 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-zinc-600 accent-amber-500"
                  checked={syncProcurementToLedger}
                  onChange={(e) => setSyncProcurementToLedger(e.target.checked)}
                />
                <span className="text-xs text-zinc-400 leading-relaxed">
                  同步帶入「食材支出」流水帳（依叫貨金額與品項自動分類，便於對帳 COGS）
                </span>
              </label>
            )}
            <div className="mt-5 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                disabled={checkoutBusy}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-zinc-600 text-zinc-300 text-sm font-medium hover:bg-zinc-800/80 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                返回修改
              </button>
              <button data-action="confirm"
                type="button"
                onClick={executeCheckout}
                disabled={checkoutBusy}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-amber-500 text-zinc-950 text-sm font-bold hover:bg-amber-400 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {checkoutBusy ? '送出中…' : '確定送出'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const enum Style {
  Tabs = 'flex rounded-xl border border-zinc-700 bg-zinc-900/80 p-1 w-full sm:w-auto',
  Toolbar = 'flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3',
  Title = 'text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2',
}

const enum FavoriteAmount {
  MinDigits = 0,
  MaxDigits = 2,
}
