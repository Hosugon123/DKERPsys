import {createPortal} from 'react-dom'
import {Log as QtyLog} from '../QtyLog'
import {dueRow} from '../lib/dues'
import Dues from '../Dues'
import {prepareAdjustment,type AdjustConfig} from '../AdjustPick'
import {orderMatchesSessionScope} from '../lib/orderHistoryStorage'
import {getDataScopeContext} from '../lib/dataScope'
import Receive from '../Receive'
import {useLayoutEffect} from 'react'
import CheckGoods from '../CheckGoods'
import '../orderManagement.css'
import {SlidersHorizontal as OptionsIcon,ChevronRight as NextIcon,Search as FindIcon} from 'lucide-react'
import {shift,range} from '../salesDays'
import {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  startTransition,
  memo,
  type MouseEvent,
} from 'react';
import { Package, Minus, Plus, Store, ChevronDown, Printer } from 'lucide-react';
import {
  DashboardMonthCustomRangePicker,
  resolveDashboardPeriodYmd,
  type DashboardPeriodMode,
} from '../components/DashboardPeriodPicker';
import { cn } from '../lib/utils';
import { installPwaReceiptPrinting } from '../lib/pwaReceiptPrint';
import { eligibleProcurementCarrySource } from '../lib/procurementCarryPolicy';
import { resolveOrderStallStorageScopeId } from '../lib/scopedStallDateKey';
import { buildFullProcurementCarryFromOrder } from '../lib/stallInventoryStorage';
import {
  formatSlashYmdWithWeekdayFromYmd,
  formatSlashDateTimeWithWeekdayFromIso,
  orderMatchesActiveWeekdaysFromYmd,
} from '../lib/dateDisplay';
import { StallCountOrderBadge } from '../components/StallCountOrderBadge';
import { LiangJinQtyHint } from '../components/LiangJinQtyHint';
import { OrderWeekdayFilter } from '../components/OrderWeekdayFilter';
import { useLocalCalendarDay } from '../hooks/useLocalCalendarDay';
import { useUnsavedWorkBlock } from '../hooks/useUnsavedWorkBlock';
import { usePersistWorkDraft, useRestoreWorkDraft } from '../hooks/useWorkDraft';
import { WORK_DRAFT_IDS, clearWorkDraft, getWorkDraftOwnerKey } from '../lib/workDraftStorage';
import { mergeOrderLikeRecord } from '../lib/bundleRecordMerge';
import { getOrderStorageRevisionMs } from '../lib/orderHistoryStorage';
import { DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } from '../lib/appDataBundle';
import { orders as ordersApi, refreshRemoteBundleNow } from '../services/apiService';
import { resolveOrderStoreLabel } from '../lib/orderStoreLabel';
import {
  displayOrderCreatedByLabel,
  displayOrderLastUpdatedByLabel,
  displayOrderStallCountCompletedByLabel,
  effectiveOrderDateYmd,
  orderHasStallCountCompleted,
  resolveOrderDataScopeId,
  type FranchiseManagementOrder,
  type FranchiseOrderStatus,
  type OrderHistoryEntry,
  type OrderHistoryLine,
  orderLineQtyMapsEqual,
  readOrderLinesByIdFromStores,
  normalizeProcurementDeductionBasisOrderIds,
  type UpdateEditableOrderLinesResult,
} from '../lib/orderHistoryStorage';
import {
  getOrderStallDisplayEconomics,
  type OrderStallDisplayEconomics,
} from '../lib/orderStallDisplayRevenue';
import {
  estimatedRetailPerPackage,
  getSupplyItem,
  isConsumableItem,
  pricePerPackage,
  userRoleToSupplyRetailView,
  type SupplyItem,
  type SupplyRetailView,
} from '../lib/supplyCatalog';
import { printHQ } from '../lib/hqReceipt';
import { formatJinFromLiangQty, pieceUnitIsLiang } from '../lib/liangJinQty';
import { computeLine, num, roundProcurementQty } from '../lib/stallMath';
import { getSalesRecord, mergeSalesRecordWithCatalog } from '../lib/salesRecordStorage';
import { loadRemainSnapshotForOrderManagementDisplay } from '../lib/stallInventoryStorage';
import { useSupplyCatalogItems } from '../hooks/useSupplyCatalogItems';

export type UserRole = 'admin' | 'franchisee' | 'employee';

/** 列表分頁：預設「未完成訂單」＝待出貨＋已出貨（未盤點）；不含單獨的待出貨／已出貨分頁 */
const STATUS_TABS = ['所有訂單', '已取消'] as const;
const STALL_REVIEW_TAB = '已盤點' as const;
type StatusFilter = (typeof STATUS_TABS)[number] | typeof STALL_REVIEW_TAB;

const ORDERS_PAGE_SIZE = 5;

const ORDER_STATUS_TAB_LABELS: Record<(typeof STATUS_TABS)[number] | typeof STALL_REVIEW_TAB, string> = {
  所有訂單: '未完成訂單',
  已取消: '已取消',
  已盤點: '已盤點',
};

/** 分頁列顯示順序（已盤點在已取消之前） */
const ORDER_FILTER_TAB_ORDER: readonly StatusFilter[] = ['所有訂單', STALL_REVIEW_TAB, '已取消'];

const HQ_STORE_LABEL = '直營店';
type StoreTypeFilter = 'all' | 'hq' | 'franchise';
const STORE_TYPE_TABS: { id: StoreTypeFilter; label: string }[] = [
  { id: 'all', label: '全部店家' },
  { id: 'hq', label: '直營店' },
  { id: 'franchise', label: '加盟店' },
];

/** 加盟店數量增加後再顯示「直營／加盟」類型篩選 */
const SHOW_ORDERS_STORE_TYPE_FILTER = false;

const ORDER_FILTER_SELECT_CLASS =
  'box-border h-9 w-full min-w-0 appearance-none rounded-lg border border-zinc-700/80 bg-zinc-950/80 pl-8 pr-3 text-xs text-zinc-300 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

type OrderFinancialSummary = {
  procurementAmount: number;
  selfSuppliedDeduction: number;
  netPayableAmount: number;
  estimatedAmount: number | null;
  remainAmount: number | null;
  countedRevenueAmount: number | null;
  actualIncomeAmount: number | null;
};

type OrderStallAmounts = Pick<OrderFinancialSummary, 'estimatedAmount' | 'remainAmount' | 'countedRevenueAmount' | 'actualIncomeAmount'>;

type OrderRow = OrderFinancialSummary & {
  id: string;
  franchisee: string;
  contact: string;
  phone: string;
  address: string;
  itemLines: { name: string; unit: string; qty: number; price: number }[];
  /** 下單／叫貨合計（明細、揀貨合計用） */
  amount: number;
  status: FranchiseOrderStatus;
};

type OpenStoreOrderSummaryLine = {
  productId: string;
  name: string;
  unit: string;
  qty: number;
  amount: number;
};

type OpenStoreOrderSummary = {
  storeCount: number;
  orderCount: number;
  procurementAmount: number;
  dateLabel: string;
  lines: OpenStoreOrderSummaryLine[];
};

type OpenStoreOrderPrintSlip = {
  orderId: string;
  storeLabel: string;
  dateLabel: string;
  lines: OrderPrintSlipLine[];
};

export function orderDetailQtyColumnLabels(hasDeductionBasis: boolean, stallLocked: boolean, additiveCarry = false) {
  if (additiveCarry) return {
    procurementQty: '工廠補貨量', carryRemain: '帶入剩餘', bringOut: stallLocked ? '盤點帶出量' : '總帶出數量',
  };
  return {
    procurementQty: hasDeductionBasis ? '扣後叫貨' : '叫貨數量',
    carryRemain: hasDeductionBasis ? '已扣剩餘' : '昨剩餘帶出',
    bringOut: stallLocked ? '盤點帶出量' : hasDeductionBasis ? '原訂帶出量' : '帶出數量',
  };
}

export function buildPickingDisplayLines(
  _raw: Pick<
    OrderHistoryEntry,
    'procurementDeductionBasisOrderId' | 'procurementDeductionBasisOrderIds' | 'procurementDeductionAppliedQtyByBasisOrderId'
  >,
  lines: OrderHistoryLine[],
): OrderHistoryLine[] {
  return lines.map((line) => ({ ...line }));
}

export function buildPickingPersistLines(
  _raw: Pick<
    OrderHistoryEntry,
    'procurementDeductionBasisOrderId' | 'procurementDeductionBasisOrderIds' | 'procurementDeductionAppliedQtyByBasisOrderId'
  >,
  displayLines: OrderHistoryLine[],
): OrderHistoryLine[] {
  return displayLines.map((line) => ({ ...line }));
}

function toOrderRowFromMgmt(
  o: FranchiseManagementOrder,
  financials: OrderFinancialSummary
): OrderRow {
  return {
    id: o.id,
    franchisee: resolveOrderStoreLabel({
      storeLabel: o.storeLabel,
      actorRole: 'admin',
      actorUserId: o.actorUserId,
      scopeId: o.scopeId,
    }),
    contact: '—',
    phone: '—',
    address: '—',
    itemLines: o.lines.map((l) => ({
      name: l.name,
      unit: l.unit,
      qty: l.qty,
      price: l.unitPrice * l.qty,
    })),
    amount: o.totalAmount,
    procurementAmount: financials.procurementAmount,
    selfSuppliedDeduction: financials.selfSuppliedDeduction,
    netPayableAmount: financials.netPayableAmount,
    estimatedAmount: financials.estimatedAmount,
    remainAmount: financials.remainAmount,
    countedRevenueAmount: financials.countedRevenueAmount,
    actualIncomeAmount: financials.actualIncomeAmount,
    status: o.status,
  };
}

function toOrderRowFromHistory(
  o: OrderHistoryEntry,
  financials: OrderFinancialSummary
): OrderRow {
  return {
    id: o.id,
    franchisee: resolveOrderStoreLabel(o),
    contact: '—',
    phone: '—',
    address: '—',
    itemLines: o.lines.map((l) => ({
      name: l.name,
      unit: l.unit,
      qty: l.qty,
      price: l.unitPrice * l.qty,
    })),
    amount: o.totalAmount,
    procurementAmount: financials.procurementAmount,
    selfSuppliedDeduction: financials.selfSuppliedDeduction,
    netPayableAmount: financials.netPayableAmount,
    estimatedAmount: financials.estimatedAmount,
    remainAmount: financials.remainAmount,
    countedRevenueAmount: financials.countedRevenueAmount,
    actualIncomeAmount: financials.actualIncomeAmount,
    status: o.status,
  };
}

type RawOrder = FranchiseManagementOrder | OrderHistoryEntry;

function isOrderHistoryEntry(r: RawOrder): r is OrderHistoryEntry {
  return 'actorRole' in r;
}

function isFranchiseManagementOrder(r: RawOrder): r is FranchiseManagementOrder {
  return !isOrderHistoryEntry(r);
}

function canEditOrderInList(raw: RawOrder | undefined, role: UserRole): boolean {
  if (!raw) return false;
  if (role === 'admin') return true;
  if (role === 'franchisee') {
    return isOrderHistoryEntry(raw) && raw.actorRole === 'franchisee';
  }
  if (role === 'employee') {
    return isOrderHistoryEntry(raw) && raw.actorRole === 'employee';
  }
  return false;
}

function mergeOrderStallSnapshot(raw: RawOrder) {
  if (!orderHasStallCountCompleted(raw)) return null;
  if (raw.stallCountSnapshot) {
    return mergeSalesRecordWithCatalog(raw.stallCountSnapshot);
  }
  if (raw.stallCountBasisYmd) {
    const scopeId =
      'scopeId' in raw && raw.scopeId
        ? raw.scopeId
        : resolveOrderDataScopeId(
            raw as Pick<OrderHistoryEntry, 'scopeId' | 'actorUserId' | 'actorRole'>,
          );
    const day = getSalesRecord(raw.stallCountBasisYmd, scopeId);
    return day ? mergeSalesRecordWithCatalog(day) : null;
  }
  return null;
}

function fmtLineQty(n: number) {
  if (!Number.isFinite(n)) return '—';
  if (Number.isInteger(n)) return String(n);
  return n.toLocaleString(Format.Locale, { maximumFractionDigits: 4 });
}

/** 訂單品項明細表頭：垂直捲動時固定（品項欄另 sticky left） */
const ORDER_DETAIL_TH_TOP = 'bg-zinc-900';
const ORDER_DETAIL_TH_TOP_LEFT =
  'sticky left-0 z-[6] bg-zinc-900 shadow-[8px_0_10px_-10px_rgba(0,0,0,0.85)]';
const ORDER_DETAIL_THEAD =
  'sticky top-0 z-[5] bg-zinc-900 shadow-[0_1px_0_0_rgb(39,39,42),0_4px_8px_-4px_rgba(0,0,0,0.65)]';

type MergedStallSnapForOrderDetail = ReturnType<typeof mergeSalesRecordWithCatalog>;
type CarrySnapForOrderDetail = ReturnType<typeof loadRemainSnapshotForOrderManagementDisplay> | null;

/** 訂單明細表列：批價、叫貨小計、帶出量若全以零售售完之預估金額。 */
export function computeOrderDetailLineMetrics(
  line: OrderHistoryLine,
  stallSnap: MergedStallSnapForOrderDetail | null,
  carrySnapForDisplay: CarrySnapForOrderDetail,
  supplyRetailView: SupplyRetailView,
  hasDeductionBasis = false,
) {
  const rowSnap = stallSnap?.lines[line.productId];
  const hasRowSnap = Boolean(stallSnap && rowSnap);
  const frozenR = Number(stallSnap?.frozenRetailUnitPriceByItem?.[line.productId]);
  const item = getSupplyItem(line.productId, supplyRetailView);
  const legacyPid = String(line.productId).startsWith('legacy-');
  const orderQtyRounded = roundProcurementQty(Number(line.qty) || 0);
  let c = item
    ? computeLine(rowSnap?.out ?? '', rowSnap?.remain ?? '', item, {
        unitBasis: 'retail',
      })
    : null;
  if (c && Number.isFinite(frozenR)) {
    c = {
      ...c,
      estPrice: c.out * frozenR,
      remValue: c.remain * frozenR,
      soldRevenue: c.sold * frozenR,
    };
  }
  const deductionCarryQty =
    carrySnapForDisplay && !legacyPid
      ? Math.max(
          0,
          roundProcurementQty(num(carrySnapForDisplay.lines[line.productId]?.remain)),
        )
      : null;
  const carryRemainQty = hasDeductionBasis
    ? (deductionCarryQty ?? 0)
    : hasRowSnap && c
      ? c.remain
      : deductionCarryQty;
  const plannedBringOutQty =
    carryRemainQty !== null
      ? roundProcurementQty(carryRemainQty + orderQtyRounded)
      : roundProcurementQty(orderQtyRounded);
  const displayedBringOut = hasRowSnap && c ? c.out : plannedBringOutQty;
  const unitRetail = Number.isFinite(frozenR)
    ? frozenR
    : item
      ? estimatedRetailPerPackage(item)
      : line.unitPrice;
  const batchUnitPrice = Number(line.unitPrice) || 0;
  const orderSub = Math.round(batchUnitPrice * line.qty * 100) / 100;
  /** 叫貨數量欄：一律顯示已寫入訂單之實出（line.qty），避免與「帶出」試算混淆。 */
  const procurementQtyCellText = fmtLineQty(orderQtyRounded);
  const procurementQtyForHint = orderQtyRounded;
  const retailEstSub = Math.round(displayedBringOut * unitRetail * 100) / 100;
  return {
    carryRemainQty,
    orderQtyRounded,
    displayedBringOut,
    procurementQtyCellText,
    procurementQtyForHint,
    orderSub,
    retailEstSub,
    batchUnitPrice,
    unitRetail,
  };
}

type OrderPrintSlipLine = {
  productId: string;
  name: string;
  unit: string;
  qty: number;
};

export function formatOrderPrintSlipQty(line: Pick<OrderPrintSlipLine, 'qty' | 'unit'>): string {
  const base = `${fmtLineQty(line.qty)} ${line.unit}`;
  if (!pieceUnitIsLiang(line.unit)) return base;
  const jin = formatJinFromLiangQty(line.qty);
  return jin ? `${base}（${jin} 斤）` : base;
}

export function formatOrderPrintSlipTableQty(line: Pick<OrderPrintSlipLine, 'qty' | 'unit'>): string {
  const qty = `${fmtLineQty(line.qty)} ${line.unit}`;
  if (!pieceUnitIsLiang(line.unit)) return qty;
  const jin = formatJinFromLiangQty(line.qty);
  return jin ? `${qty}（${jin} 斤）` : qty;
}

export function buildOrderPrintSlipText(
  storeLabel: string,
  lines: OrderPrintSlipLine[],
  dateLabel?: string,
): string {
  const header = dateLabel ? [storeLabel, dateLabel] : [storeLabel];
  const body = lines.length
    ? lines.map((line) => `${line.name} ${formatOrderPrintSlipQty(line)}`).join('\n')
    : '此訂單沒有可列印的出貨數量';
  return [...header, body].join('\n');
}

export function buildOrderPrintSlipLines(lines: OrderHistoryLine[]): OrderPrintSlipLine[] {
  return lines
    .map((line) => ({
      productId: line.productId,
      name: line.name,
      unit: line.unit,
      qty: roundProcurementQty(Number(line.qty) || 0),
    }))
    .filter((line) => line.qty > 0);
}

function escapeReceiptHtml(v: string | number): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const THERMAL_RECEIPT_WIDTH_MM = 80;
function receiptScriptJson(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
const THERMAL_APP_PAGE_HEIGHT_MM = 100;
const THERMAL_APP_CUT_PAGE_COUNT = 4;
const THERMAL_APP_CUT_BLOCK_HEIGHT_MM = THERMAL_APP_PAGE_HEIGHT_MM * THERMAL_APP_CUT_PAGE_COUNT;
const IOS_PRINT_PDF_WIDTH_MM = 210;
const IOS_PRINT_SCALE = IOS_PRINT_PDF_WIDTH_MM / THERMAL_RECEIPT_WIDTH_MM;

function estimateReceiptPageHeightMm(rowCount: number, sectionCount = 1): number {
  return Math.max(55, Math.ceil(18 + sectionCount * 8 + rowCount * 8.5));
}

function estimateCombinedReceiptPageHeightMm(summaryRows: number, slips: OpenStoreOrderPrintSlip[]): number {
  const summaryHeight = estimateReceiptPageHeightMm(summaryRows, 2);
  const slipHeights = slips.map((slip) => estimateReceiptPageHeightMm(slip.lines.length, 2));
  const maxReceiptHeight = Math.max(summaryHeight, ...slipHeights);
  return Math.ceil(maxReceiptHeight / THERMAL_APP_CUT_BLOCK_HEIGHT_MM) * THERMAL_APP_CUT_BLOCK_HEIGHT_MM;
}

function buildIosPrintAppFitScript(pageHeightMm: number): string {
  return `
    var defaultPrintPageHeightMm = ${pageHeightMm};
    var currentPrintPageHeightMm = ${pageHeightMm};
    function setCurrentPrintPageHeightMm(heightMm) {
      var parsed = Number(heightMm);
      currentPrintPageHeightMm = Number.isFinite(parsed) && parsed > 0 ? parsed : defaultPrintPageHeightMm;
    }
    function installIosPrintAppFit() {
      var isiOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (!isiOS) return false;
      document.documentElement.classList.add('ios-print-app');
      var iosPageHeightMm = Math.ceil(currentPrintPageHeightMm * ${IOS_PRINT_SCALE});
      var style = document.getElementById('ios-print-app-fit-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'ios-print-app-fit-style';
        document.head.appendChild(style);
      }
      style.textContent = '@page { size: ${IOS_PRINT_PDF_WIDTH_MM}mm ' + iosPageHeightMm + 'mm; margin: 0; }' +
        '@media print {' +
        '* { overflow: visible !important; }' +
        'html, body, .receipt-page { width: ${IOS_PRINT_PDF_WIDTH_MM}mm !important; min-width: ${IOS_PRINT_PDF_WIDTH_MM}mm !important; max-width: ${IOS_PRINT_PDF_WIDTH_MM}mm !important; height: auto !important; min-height: 0 !important; }' +
        'body { padding: 3mm 5mm 2mm !important; font-size: 48px !important; line-height: 1.18 !important; }' +
        '.receipt-page { padding: 3mm 5mm 2mm !important; }' +
        'h1 { margin-bottom: 10px !important; padding-bottom: 12px !important; border-bottom: 3px solid #111 !important; font-size: 84px !important; line-height: 1.08 !important; }' +
        '.date, .summary, .meta { margin-bottom: 12px !important; padding-bottom: 12px !important; border-bottom: 3px solid #111 !important; font-size: 54px !important; line-height: 1.25 !important; }' +
        'th { padding: 12px 0 !important; border-bottom: 3px solid #111 !important; font-size: 42px !important; }' +
        'td { padding: 16px 0 !important; border-bottom: 3px dashed #777 !important; font-size: 64px !important; line-height: 1.16 !important; }' +
        'th.item, td.item { padding-left: 2mm !important; }' +
        'th.qty, td.qty { width: 118mm !important; padding-right: 2mm !important; }' +
        '.batch-print .receipt-page { break-after: page !important; page-break-after: always !important; }' +
        '.batch-print .receipt-page:last-of-type { break-after: auto !important; page-break-after: auto !important; }' +
        '.cut-line { margin: 2mm 0 0 !important; border-top: 3px dashed #111 !important; font-size: 24px !important; line-height: 1.2 !important; }' +
        '}';
      return true;
    }`;
}

function buildReceiptWindowScript(opts: {
  plainText: string;
  pageHeightMm: number;
  shareTitle: string;
  copySuccessMessage: string;
  copyPromptMessage: string;
  sequentialPrint?: boolean;
  autoPrint?: boolean;
}): string {
  const sequentialPrintScript = opts.sequentialPrint
    ? `
    var receiptPages = [];
    var currentReceiptIndex = 0;
    function refreshReceiptPages() {
      receiptPages = Array.prototype.slice.call(document.querySelectorAll('.receipt-page'));
      if (currentReceiptIndex >= receiptPages.length) currentReceiptIndex = Math.max(0, receiptPages.length - 1);
      receiptPages.forEach(function (page, index) {
        page.classList.toggle('is-print-current', index === currentReceiptIndex);
      });
      var label = document.getElementById('sequentialPrintLabel');
      if (label) label.textContent = receiptPages.length ? String(currentReceiptIndex + 1) + ' / ' + String(receiptPages.length) : '0 / 0';
    }
    function printCurrentReceipt() {
      refreshReceiptPages();
      if (!receiptPages.length) return;
      if (typeof setCurrentPrintPageHeightMm === 'function') {
        setCurrentPrintPageHeightMm(receiptPages[currentReceiptIndex].getAttribute('data-page-height-mm'));
      }
      document.body.classList.add('sequential-printing');
      printSlip();
    }
    function printNextReceipt() {
      refreshReceiptPages();
      if (receiptPages.length && currentReceiptIndex < receiptPages.length - 1) currentReceiptIndex += 1;
      refreshReceiptPages();
      printCurrentReceipt();
    }
    function resetSequentialPrint() {
      document.body.classList.remove('sequential-printing');
      currentReceiptIndex = 0;
      if (typeof setCurrentPrintPageHeightMm === 'function') setCurrentPrintPageHeightMm(null);
      refreshReceiptPages();
    }
    window.addEventListener('afterprint', function () {
      if (!document.body.classList.contains('sequential-printing')) return;
      if (currentReceiptIndex < receiptPages.length - 1) currentReceiptIndex += 1;
      refreshReceiptPages();
    });`
    : '';
  return `<script>
    var slipText = ${receiptScriptJson(opts.plainText)};
    ${buildIosPrintAppFitScript(opts.pageHeightMm)}
    function printSlip() {
      if (typeof window.pwaPrintReceipt === 'function') { window.pwaPrintReceipt(); return; }
      if (typeof installIosPrintAppFit === 'function') installIosPrintAppFit();
      window.focus();
      window.print();
    }
    function copySlip() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(slipText).then(function () {
          window.alert(${JSON.stringify(opts.copySuccessMessage)});
        }).catch(function () {
          window.prompt(${JSON.stringify(opts.copyPromptMessage)}, slipText);
        });
      } else {
        window.prompt(${JSON.stringify(opts.copyPromptMessage)}, slipText);
      }
    }
    function shareSlip() {
      if (navigator.share) {
        navigator.share({ title: ${receiptScriptJson(opts.shareTitle)}, text: slipText }).catch(function () {});
      } else {
        copySlip();
      }
    }
    ${sequentialPrintScript}
    function closeSlip() {
      window.close();
      window.setTimeout(function () {
        if (!window.closed) {
          document.body.innerHTML = '<div class="toolbar"><button class="close" type="button" onclick="history.back()">返回</button></div><div class="empty">請使用瀏覽器返回或關閉此頁。</div>';
        }
      }, 120);
    }
    window.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeSlip();
    });
    window.addEventListener('load', function () {
      window.focus();
      if (typeof refreshReceiptPages === 'function') refreshReceiptPages();
      if (${opts.autoPrint === false ? 'false' : 'true'}) {
        var isiOS = installIosPrintAppFit();
        if (!isiOS) window.print();
      }
    });
  </script>`;
}

export function buildOrderPrintSlipHtml(
  storeLabel: string,
  lines: OrderPrintSlipLine[],
  dateLabel?: string,
): string {
  const plainText = buildOrderPrintSlipText(storeLabel, lines, dateLabel);
  const pageHeightMm = estimateReceiptPageHeightMm(lines.length, dateLabel ? 2 : 1);
  const rows = lines
    .map(
      (line) => `
        <tr>
          <td class="item">${escapeReceiptHtml(line.name)}</td>
          <td class="qty">${escapeReceiptHtml(formatOrderPrintSlipTableQty(line))}</td>
        </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>${escapeReceiptHtml(storeLabel)} 出貨單</title>
  <style>
    @page { size: ${THERMAL_RECEIPT_WIDTH_MM}mm ${pageHeightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html { width: 100%; min-width: 80mm; margin: 0; padding: 0; }
    body {
      width: 100%;
      min-width: 80mm;
      max-width: 100vw;
      margin: 0;
      padding: 1.5mm 1.5mm 1mm;
      color: #111;
      background: #fff;
      font-family: "Noto Sans TC", "Microsoft JhengHei", Arial, sans-serif;
      font-size: 19px;
      line-height: 1.25;
      overflow: visible;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    h1 {
      margin: 0 0 4px;
      font-size: 34px;
      line-height: 1.15;
      text-align: center;
      word-break: break-word;
    }
    .date {
      margin: 0 0 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid #111;
      text-align: center;
      font-size: 25px;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      border-bottom: 1px solid #111;
      padding: 5px 0;
      font-size: 18px;
      text-align: left;
    }
    td {
      border-bottom: 1px dashed #999;
      padding: 8px 0;
      vertical-align: top;
      font-size: 26px;
      font-weight: 700;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th.item, td.item { width: auto; padding-left: 0.5mm; text-align: left; }
    th.qty, td.qty { width: 48mm; padding-right: 0.5mm; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .empty {
      padding: 16px 0;
      text-align: center;
      font-size: 14px;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      gap: 6px;
      margin-bottom: 8px;
      padding-bottom: 4px;
      background: #fff;
    }
    .toolbar button {
      flex: 1;
      border: 1px solid #111;
      border-radius: 6px;
      background: #fff;
      color: #111;
      padding: 8px 4px;
      font-size: 19px;
      font-weight: 700;
    }
    .toolbar .close {
      background: #111;
      color: #fff;
    }
    @media print {
      * { overflow: visible !important; }
      .toolbar { display: none; }
      html, body {
        width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        min-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        max-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
      }
      table, thead, tbody, tr, td, th {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="printSlip()">列印</button>
    <button type="button" onclick="shareSlip()">分享</button>
    <button type="button" onclick="copySlip()">複製</button>
    <button class="close" type="button" onclick="closeSlip()">關閉</button>
  </div>
  <h1>${escapeReceiptHtml(storeLabel)}</h1>
  ${dateLabel ? `<div class="date">${escapeReceiptHtml(dateLabel)}</div>` : ''}
  ${
    lines.length
      ? `<table>
          <thead>
            <tr><th class="item">品項</th><th class="qty">數量</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>`
      : '<div class="empty">此訂單沒有可列印的出貨數量</div>'
  }
  ${buildReceiptWindowScript({
    plainText,
    pageHeightMm,
    shareTitle: `${storeLabel} 出貨單`,
    copySuccessMessage: '已複製出貨單文字',
    copyPromptMessage: '請手動複製出貨單文字',
  })}
</body>
</html>`;
}

function openOrderPrintSlip(storeLabel: string, lines: OrderPrintSlipLine[], dateLabel?: string) {
  const w = window.open('', '_blank', 'width=420,height=720');
  if (!w) {
    window.alert('瀏覽器阻擋了列印視窗，請允許彈出視窗後再試一次。');
    return;
  }
  w.document.open();
  w.document.write(buildOrderPrintSlipHtml(storeLabel, lines, dateLabel));
  w.document.close();
  installPwaReceiptPrinting(w, { kind: 'order', storeLabel, lines, dateLabel });
}

export function buildOpenStoreOrderSummaryPrintText(summary: OpenStoreOrderSummary): string {
  const header = [
    '未完成訂單總和',
    summary.dateLabel,
    `共 ${summary.storeCount} 家店、${summary.orderCount} 筆訂單`,
  ];
  const body = summary.lines.length
    ? summary.lines.map((line) => `${line.name} ${formatOrderPrintSlipQty(line)}`)
    : ['目前沒有待出貨訂單'];
  return [...header, ...body].join('\n');
}

export function buildOpenStoreOrderSummaryPrintHtml(summary: OpenStoreOrderSummary): string {
  const plainText = buildOpenStoreOrderSummaryPrintText(summary);
  const pageHeightMm = estimateReceiptPageHeightMm(summary.lines.length, 3);
  const rows = summary.lines
    .map(
      (line) => `
        <tr>
          <td class="item">${escapeReceiptHtml(line.name)}</td>
          <td class="qty">${escapeReceiptHtml(formatOrderPrintSlipTableQty(line))}</td>
        </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>未完成訂單總和</title>
  <style>
    @page { size: ${THERMAL_RECEIPT_WIDTH_MM}mm ${pageHeightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html { width: 100%; min-width: 80mm; margin: 0; padding: 0; }
    body {
      width: 100%;
      min-width: 80mm;
      max-width: 100vw;
      margin: 0;
      padding: 1.5mm 1.5mm 1mm;
      color: #111;
      background: #fff;
      font-family: "Noto Sans TC", "Microsoft JhengHei", Arial, sans-serif;
      font-size: 19px;
      line-height: 1.25;
      overflow: visible;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    h1 {
      margin: 0 0 6px;
      padding-bottom: 8px;
      border-bottom: 1px solid #111;
      font-size: 34px;
      line-height: 1.15;
      text-align: center;
    }
    .summary {
      margin: 0 0 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid #111;
      font-size: 19px;
      line-height: 1.25;
      text-align: center;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      border-bottom: 1px solid #111;
      padding: 5px 0;
      font-size: 18px;
      text-align: left;
    }
    td {
      border-bottom: 1px dashed #999;
      padding: 8px 0;
      vertical-align: top;
      font-size: 26px;
      font-weight: 700;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th.item, td.item { width: auto; padding-left: 0.5mm; text-align: left; }
    th.qty, td.qty { width: 48mm; padding-right: 0.5mm; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .empty {
      padding: 16px 0;
      text-align: center;
      font-size: 14px;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      gap: 6px;
      margin-bottom: 8px;
      padding-bottom: 4px;
      background: #fff;
    }
    .toolbar button {
      flex: 1;
      border: 1px solid #111;
      border-radius: 6px;
      background: #fff;
      color: #111;
      padding: 8px 4px;
      font-size: 13px;
      font-weight: 700;
    }
    .toolbar .close {
      background: #111;
      color: #fff;
    }
    @media print {
      * { overflow: visible !important; }
      .toolbar { display: none; }
      html, body {
        width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        min-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        max-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
      }
      table, thead, tbody, tr, td, th {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="printSlip()">列印</button>
    <button type="button" onclick="shareSlip()">分享</button>
    <button type="button" onclick="copySlip()">複製</button>
    <button class="close" type="button" onclick="closeSlip()">關閉</button>
  </div>
  <h1>未完成訂單總和</h1>
  <div class="summary">
    <span>${escapeReceiptHtml(summary.dateLabel)}</span>
    <span> ・ ${escapeReceiptHtml(summary.storeCount)} 家店 / ${escapeReceiptHtml(summary.orderCount)} 筆</span>
  </div>
  ${
    summary.lines.length
      ? `<table>
          <thead>
            <tr><th class="item">品項</th><th class="qty">數量</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>`
      : '<div class="empty">目前沒有待出貨訂單</div>'
  }
  ${buildReceiptWindowScript({
    plainText,
    pageHeightMm,
    shareTitle: '未完成訂單總和',
    copySuccessMessage: '已複製總和單文字',
    copyPromptMessage: '請手動複製總和單文字',
  })}
</body>
</html>`;
}

function openOpenStoreOrderSummaryPrint(summary: OpenStoreOrderSummary) {
  const w = window.open('', '_blank', 'width=420,height=720');
  if (!w) {
    window.alert('瀏覽器阻擋了列印視窗，請允許彈出視窗後再試一次。');
    return;
  }
  w.document.open();
  w.document.write(buildOpenStoreOrderSummaryPrintHtml(summary));
  w.document.close();
  installPwaReceiptPrinting(w, { kind: 'summary', summary });
}

export function buildCombinedOpenStoreOrdersPrintText(
  summary: OpenStoreOrderSummary,
  slips: OpenStoreOrderPrintSlip[],
): string {
  const slipText = slips.map((slip) =>
    buildOrderPrintSlipText(slip.storeLabel, slip.lines, slip.dateLabel),
  );
  return [buildOpenStoreOrderSummaryPrintText(summary), ...slipText].join('\n\n---\n\n');
}

export function buildCombinedOpenStoreOrdersPrintHtml(
  summary: OpenStoreOrderSummary,
  slips: OpenStoreOrderPrintSlip[],
): string {
  const plainText = buildCombinedOpenStoreOrdersPrintText(summary, slips);
  const pageHeightMm = estimateCombinedReceiptPageHeightMm(summary.lines.length, slips);
  const summaryRows = summary.lines
    .map(
      (line) => `
        <tr>
          <td class="item">${escapeReceiptHtml(line.name)}</td>
          <td class="qty">${escapeReceiptHtml(formatOrderPrintSlipTableQty(line))}</td>
        </tr>`,
    )
    .join('');
  const slipSections = slips
    .map((slip) => {
      const slipPageHeightMm = estimateReceiptPageHeightMm(slip.lines.length, 2);
      const rows = slip.lines
        .map(
          (line) => `
        <tr>
          <td class="item">${escapeReceiptHtml(line.name)}</td>
          <td class="qty">${escapeReceiptHtml(formatOrderPrintSlipTableQty(line))}</td>
        </tr>`,
        )
        .join('');
      return `
  <section class="receipt-page slip-page" data-page-height-mm="${slipPageHeightMm}">
    <h1>${escapeReceiptHtml(slip.storeLabel)}</h1>
    <div class="meta">${escapeReceiptHtml(slip.dateLabel)}</div>
    ${
      slip.lines.length
        ? `<table>
            <thead>
              <tr><th class="item">品項</th><th class="qty">數量</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>`
        : '<div class="empty">沒有需要列印的出貨數量</div>'
    }
    <div class="cut-line">剪裁線</div>
  </section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>未完成訂單總成列印</title>
  <style>
    @page { size: ${THERMAL_RECEIPT_WIDTH_MM}mm ${pageHeightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html { width: 100%; min-width: 80mm; margin: 0; padding: 0; }
    body {
      width: 100%;
      min-width: 80mm;
      max-width: 100vw;
      margin: 0;
      padding: 0;
      color: #111;
      background: #fff;
      font-family: "Noto Sans TC", "Microsoft JhengHei", Arial, sans-serif;
      font-size: 19px;
      line-height: 1.25;
      overflow: visible;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt-page {
      width: 100%;
      min-width: 80mm;
      max-width: 100vw;
      margin: 0;
      padding: 1.5mm 1.5mm 1mm;
      background: #fff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .batch-print .receipt-page {
      break-after: page;
      page-break-after: always;
    }
    .batch-print .receipt-page:last-of-type {
      break-after: auto;
      page-break-after: auto;
    }
    .batch-print.continuous-cut .receipt-page {
      min-height: ${pageHeightMm}mm;
      display: flex;
      flex-direction: column;
    }
    .batch-print.continuous-cut .cut-line {
      margin-top: auto;
    }
    h1 {
      margin: 0 0 6px;
      padding-bottom: 8px;
      border-bottom: 1px solid #111;
      font-size: 34px;
      line-height: 1.15;
      text-align: center;
      word-break: break-word;
    }
    .summary, .meta {
      margin: 0 0 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid #111;
      font-size: 22px;
      line-height: 1.25;
      text-align: center;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      border-bottom: 1px solid #111;
      padding: 5px 0;
      font-size: 18px;
      text-align: left;
    }
    td {
      border-bottom: 1px dashed #999;
      padding: 8px 0;
      vertical-align: top;
      font-size: 26px;
      font-weight: 700;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th.item, td.item { width: auto; padding-left: 0.5mm; text-align: left; }
    th.qty, td.qty { width: 48mm; padding-right: 0.5mm; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .empty {
      padding: 16px 0;
      text-align: center;
      font-size: 14px;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      width: 100%;
      min-width: 80mm;
      margin-bottom: 8px;
      padding-bottom: 4px;
      background: #fff;
    }
    .toolbar button {
      flex: 1;
      border: 1px solid #111;
      border-radius: 6px;
      background: #fff;
      color: #111;
      padding: 8px 4px;
      font-size: 13px;
      font-weight: 700;
    }
    .toolbar .primary {
      border-width: 2px;
      border-color: #111;
    }
    .toolbar .secondary {
      color: #555;
      border-color: #aaa;
    }
    .toolbar .close {
      background: #111;
      color: #fff;
    }
    .print-note {
      width: 100%;
      margin: 0 0 8px;
      padding: 5px 6px;
      border: 1px solid #111;
      font-size: 11px;
      line-height: 1.35;
      font-weight: 700;
    }
    .slip-page { margin-top: 4mm; }
    .cut-line {
      margin: 2mm 0 0;
      border-top: 1px dashed #111;
      color: #111;
      font-size: 11px;
      line-height: 1.4;
      text-align: center;
      letter-spacing: 0;
    }
    @media print {
      * { overflow: visible !important; }
      .toolbar, .print-note { display: none; }
      html, body, .receipt-page {
        width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        min-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        max-width: ${THERMAL_RECEIPT_WIDTH_MM}mm;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
      }
      .receipt-page, table, thead, tbody, tr, td, th {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .batch-print .receipt-page {
        break-after: page;
        page-break-after: always;
      }
      .batch-print .receipt-page:last-of-type {
        break-after: auto;
        page-break-after: auto;
      }
      .batch-print.continuous-cut .receipt-page {
        min-height: ${pageHeightMm}mm !important;
        display: flex !important;
        flex-direction: column !important;
      }
      .batch-print.continuous-cut .cut-line {
        margin-top: auto !important;
      }
      .batch-print.sequential-printing .receipt-page {
        display: none !important;
        break-after: auto !important;
        page-break-after: auto !important;
        min-height: 0 !important;
      }
      .batch-print.sequential-printing .receipt-page.is-print-current {
        display: block !important;
      }
    }
  </style>
</head>
<body class="batch-print continuous-cut">
  <div class="toolbar">
    <button class="primary" type="button" onclick="resetSequentialPrint(); printSlip()">連續列印</button>
    <button class="secondary" type="button" onclick="printCurrentReceipt()">單張測試 <span id="sequentialPrintLabel">1 / 1</span></button>
    <button class="secondary" type="button" onclick="printNextReceipt()">下一張測試</button>
    <button type="button" onclick="shareSlip()">分享</button>
    <button type="button" onclick="copySlip()">複製</button>
    <button class="close" type="button" onclick="closeSlip()">關閉</button>
  </div>
  <div class="print-note">連續列印已依 100mm × 4 頁切割補位：每張總和／店單會對齊固定切割點，短單尾端留白屬於補位，避免切到下一家。</div>
  <section class="receipt-page" data-page-height-mm="${estimateReceiptPageHeightMm(summary.lines.length, 2)}">
    <h1>未完成訂單總和</h1>
    <div class="summary">
      <span>${escapeReceiptHtml(summary.dateLabel)}</span>
      <span> ・ ${escapeReceiptHtml(summary.storeCount)} 家店 / ${escapeReceiptHtml(summary.orderCount)} 筆</span>
    </div>
    ${
      summary.lines.length
        ? `<table>
            <thead>
            <tr><th class="item">品項</th><th class="qty">數量</th></tr>
            </thead>
            <tbody>${summaryRows}</tbody>
          </table>`
        : '<div class="empty">目前沒有待出貨訂單</div>'
    }
    <div class="cut-line">剪裁線</div>
  </section>
${slipSections}
  ${buildReceiptWindowScript({
    plainText,
    pageHeightMm,
    shareTitle: '未完成訂單總成列印',
    copySuccessMessage: '已複製總成列印文字',
    copyPromptMessage: '請手動複製總成列印文字',
    sequentialPrint: true,
    autoPrint: false,
  })}
</body>
</html>`;
}

function openCombinedOpenStoreOrdersPrint(
  summary: OpenStoreOrderSummary,
  slips: OpenStoreOrderPrintSlip[],
) {
  const w = window.open('', '_blank', 'width=420,height=720');
  if (!w) {
    window.alert('瀏覽器阻擋了列印視窗，請允許彈出視窗後再試一次。');
    return;
  }
  w.document.open();
  w.document.write(buildCombinedOpenStoreOrdersPrintHtml(summary, slips));
  w.document.close();
  installPwaReceiptPrinting(w, { kind: 'combined', summary, slips });
}

/**
 * 訂單列表「預估金額」：已完成盤點用快照 estTotal；否則依叫貨列＋扣庫參考剩餘推算帶出零售預估（與明細表一致）。
 * @param stall 已算好的盤點經濟欄位，避免重複 aggregate
 * @param getCarrySnap 同扣庫參考單共用快照（6/17 起每單 loadDayForProcurementFromOrder 造成列表卡頓）
 */
function plannedEstimatedRetailFromOrder(
  raw: RawOrder,
  retailView: SupplyRetailView,
  stall: OrderStallDisplayEconomics,
  getCarrySnap: (order: RawOrder) => CarrySnapForOrderDetail,
): number | null {
  if (stall.retailEstAndRemain != null) return stall.retailEstAndRemain.estTotal;
  const lines = [...raw.lines];
  const stallSnap = mergeOrderStallSnapshot(raw);
  const carrySnap = getCarrySnap(raw);
  const orderedIds = new Set(lines.map((line) => line.productId));
  for (const [productId, carry] of Object.entries(carrySnap?.lines ?? {})) {
    if (num(carry.remain) <= 0 || orderedIds.has(productId)) continue;
    const item = getSupplyItem(productId, retailView);
    if (item && !isConsumableItem(item)) {
      lines.push({ productId, name: item.name, unit: item.pieceUnit, unitPrice: 0, qty: 0 });
    }
  }
  let total = 0;
  let any = false;
  for (const line of lines) {
    const item = getSupplyItem(line.productId, retailView);
    if (!item || isConsumableItem(item)) continue;
    any = true;
    total += computeOrderDetailLineMetrics(
      line,
      stallSnap,
      carrySnap,
      retailView,
      normalizeProcurementDeductionBasisOrderIds(raw).length > 0,
    ).retailEstSub;
  }
  return any ? Math.round(total * 100) / 100 : null;
}

function buildCheapOrderFinancials(r: RawOrder): OrderFinancialSummary {
  const payable = r.totalAmount;
  const selfSuppliedDeduction =
    isOrderHistoryEntry(r) && r.actorRole === 'franchisee'
      ? (r.selfSuppliedCostAmount ?? Math.max(0, r.totalAmount - (r.payableAmount ?? r.totalAmount)))
      : 0;
  return {
    procurementAmount: payable,
    selfSuppliedDeduction,
    netPayableAmount: Math.max(0, payable - selfSuppliedDeduction),
    estimatedAmount: null,
    remainAmount: null,
    countedRevenueAmount: null,
    actualIncomeAmount: null,
  };
}

function createCarrySnapGetter() {
  const carrySnapByBasisId = new Map<string, CarrySnapForOrderDetail>();
  return (raw: RawOrder): CarrySnapForOrderDetail => {
    const bid =
      isOrderHistoryEntry(raw) && raw.procurementDeductionBasisOrderId
        ? raw.procurementDeductionBasisOrderId.trim()
        : '';
    if (!bid) return loadRemainSnapshotForOrderManagementDisplay(raw);
    const cacheKey = bid ? `${bid}\u001f${raw.id}` : raw.id;
    const hit = carrySnapByBasisId.get(cacheKey);
    if (hit !== undefined) return hit;
    const snap = loadRemainSnapshotForOrderManagementDisplay(raw);
    carrySnapByBasisId.set(cacheKey, snap);
    return snap;
  };
}

function buildStallFinancialFields(
  r: RawOrder,
  view: SupplyRetailView,
  getCarrySnap: (raw: RawOrder) => CarrySnapForOrderDetail,
): OrderStallAmounts {
  const stall = getOrderStallDisplayEconomics(r, view);
  return {
    estimatedAmount: plannedEstimatedRetailFromOrder(r, view, stall, getCarrySnap),
    remainAmount: stall.retailEstAndRemain?.remGoodsValue ?? null,
    countedRevenueAmount: stall.soldAtRetail ?? stall.shouldRevenue ?? null,
    actualIncomeAmount: stall.actualRevenue,
  };
}

function orderStoreLabelForSummary(order: RawOrder): string {
  if (isOrderHistoryEntry(order)) return resolveOrderStoreLabel(order);
  return resolveOrderStoreLabel({
    storeLabel: order.storeLabel,
    actorRole: 'admin',
    actorUserId: order.actorUserId,
    scopeId: order.scopeId,
  });
}

function isOpenStoreOrderForSummary(order: RawOrder): boolean {
  return order.status === '待出貨' && !orderHasStallCountCompleted(order);
}

function formatOpenStoreOrderSummaryDateLabel(ymds: Iterable<string>): string {
  const dates = Array.from(new Set(Array.from(ymds).filter(Boolean))).sort();
  if (dates.length === 0) return '未指定日期';
  if (dates.length === 1) return formatSlashYmdWithWeekdayFromYmd(dates[0]);
  return `${formatSlashYmdWithWeekdayFromYmd(dates[0])} - ${formatSlashYmdWithWeekdayFromYmd(dates[dates.length - 1])}`;
}

export function buildOpenStoreOrderSummaries(
  rawOrders: RawOrder[],
  catalogItems: readonly Pick<SupplyItem, 'id'>[] = [],
): OpenStoreOrderSummary {
  const storeLabels = new Set<string>();
  const orderDates = new Set<string>();
  const lineMap = new Map<string, OpenStoreOrderSummaryLine>();
  const lineFirstSeen = new Map<string, number>();
  const catalogOrder = new Map(catalogItems.map((item, index) => [item.id, index]));
  let orderCount = 0;
  let procurementAmount = 0;
  let firstSeenSeq = 0;

  for (const order of rawOrders) {
    if (!isOpenStoreOrderForSummary(order)) continue;
    const storeLabel = orderStoreLabelForSummary(order);
    storeLabels.add(storeLabel);
    orderDates.add(effectiveOrderDateYmd(order));
    orderCount += 1;
    procurementAmount = Math.round((procurementAmount + (Number(order.totalAmount) || 0)) * 100) / 100;

    for (const line of order.lines) {
      const qty = roundProcurementQty(Number(line.qty) || 0);
      if (qty <= 0) continue;
      const key = line.productId || `${line.name}\u001f${line.unit}`;
      const prev = lineMap.get(key);
      const amount = Math.round((Number(line.unitPrice) || 0) * qty * 100) / 100;
      if (prev) {
        prev.qty = roundProcurementQty(prev.qty + qty);
        prev.amount = Math.round((prev.amount + amount) * 100) / 100;
      } else {
        lineMap.set(key, {
          productId: line.productId,
          name: line.name,
          unit: line.unit,
          qty,
          amount,
        });
        lineFirstSeen.set(key, firstSeenSeq);
        firstSeenSeq += 1;
      }
    }
  }

  const lines = Array.from(lineMap.entries())
    .sort(([keyA, a], [keyB, b]) => {
      const orderA = catalogOrder.get(a.productId);
      const orderB = catalogOrder.get(b.productId);
      if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
      if (orderA !== undefined) return -1;
      if (orderB !== undefined) return 1;
      return (lineFirstSeen.get(keyA) ?? 0) - (lineFirstSeen.get(keyB) ?? 0);
    })
    .map(([, line]) => line);

  return {
    storeCount: storeLabels.size,
    orderCount,
    procurementAmount,
    dateLabel: formatOpenStoreOrderSummaryDateLabel(orderDates),
    lines,
  };
}

function OpenStoreOrderSummaryPanel({
  headquarters,
  summary,
  printSlips,
}: {
  summary: OpenStoreOrderSummary;
  headquarters: boolean;
  printSlips: OpenStoreOrderPrintSlip[];
}) {
  const totalSlip = { storeLabel: '未完成訂單總和', lines: summary.lines,
    dateLabel: summary.dateLabel + ' · ' + summary.storeCount + ' 家店 / ' + summary.orderCount + ' 筆' };
  const handlePrint = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (headquarters) return printHQ([totalSlip], fmtLineQty, () => openOpenStoreOrderSummaryPrint(summary));
    openOpenStoreOrderSummaryPrint(summary);
  };
  const handleBatchPrint = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (headquarters) return printHQ([totalSlip, ...printSlips], fmtLineQty, () => openCombinedOpenStoreOrdersPrint(summary, printSlips));
    openCombinedOpenStoreOrdersPrint(summary, printSlips);
  };

  return (
    <details className="group rounded-2xl border border-zinc-800/90 bg-zinc-900/35">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-left [&::-webkit-details-marker]:hidden sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Package className="shrink-0 text-amber-500" size={18} />
            <h3 className="font-semibold">待出貨總和</h3>
            <span className="shipStats">{summary.storeCount} 店 · {summary.orderCount} 筆</span>
          </div>
          <p className="shipAmount">叫貨金額 <b>$ {summary.procurementAmount.toLocaleString(Format.Locale)}</b></p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button data-action="print-sum"
            type="button"
            onClick={handlePrint}
            disabled={summary.orderCount === 0}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-600/50 bg-amber-600/10 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-600/20 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="列印未完成訂單總和"
          >
            <Printer size={15} aria-hidden />
            列印
          </button>
          <button
            type="button"
            onClick={handleBatchPrint}
            disabled={summary.orderCount === 0 || printSlips.length === 0}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-600/50 bg-emerald-600/10 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/20 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="總成列印未完成訂單"
          >
            <Printer size={15} aria-hidden />
            總成列印
          </button>
          <ChevronDown
            className="text-zinc-500 transition-transform group-open:rotate-180"
            size={20}
            aria-hidden
          />
        </div>
      </summary>

      <div className="border-t border-zinc-800/80 p-3 sm:p-4">
        {summary.orderCount === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/30 px-4 py-8 text-center text-sm text-zinc-500">
            沒有符合條件的待出貨訂單；若要查看已盤點訂單，請點「已盤點」。
          </div>
        ) : (
          <section className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-950/35">
            <div className="max-h-[28rem] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-zinc-900 text-xs text-zinc-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">品項</th>
                    <th className="px-3 py-2 text-right font-medium">總數量</th>
                    <th className="px-3 py-2 text-right font-medium">叫貨金額</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {summary.lines.map((line) => (
                    <tr key={line.productId || `${line.name}-${line.unit}`}>
                      <td className="px-3 py-2 text-zinc-200">{line.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-200">
                        {formatOrderPrintSlipTableQty(line)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-300">
                        $ {line.amount.toLocaleString(Format.Locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </details>
  );
}

/** 調整貨量時列小計用：員工顯示預估零售單價，其餘身分用訂單批價。 */
function pickingLineUnitForDisplay(
  line: OrderHistoryLine,
  userRole: UserRole,
  supplyRetailView: SupplyRetailView,
): number {
  if (userRole !== 'employee') return Number(line.unitPrice) || 0;
  const it = getSupplyItem(line.productId, supplyRetailView);
  return it ? estimatedRetailPerPackage(it) : 0;
}

/** 編輯品項表時固定於 Topbar 下方（用 fixed，避免訂單卡 overflow-hidden 使 sticky 失效） */
function OrderEditActionBar({
  error,
  summary,
  statusHint,
  saveLabel,
  onSave,
  onCancel,
  disabled = false,
}: {
  error: string | null;
  summary?: string;
  statusHint?: string;
  saveLabel: string;
  onSave: () => void;
  onCancel: () => void;
  disabled?: boolean;
}) {
  const displayStatusHint =
    statusHint?.includes('正在自動儲存')
      ? '正在儲存貨量...'
      : statusHint?.includes('自動儲存') || statusHint?.includes('1 秒')
        ? '貨量尚未儲存，請按「儲存貨量」完成更新'
        : statusHint;

  return (
    <div
      className="fixed left-0 right-0 z-[25] top-[calc(env(safe-area-inset-top)+4rem)] border-b border-zinc-700/80 bg-zinc-950/95 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.35)] px-3 sm:px-4 md:px-6 lg:px-8 py-3"
      role="toolbar"
      aria-label={`${saveLabel}操作列`}
    >
      {error && (
        <p className="mb-2 text-sm text-rose-400 bg-rose-950/40 border border-rose-500/30 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between max-w-[100rem] mx-auto w-full">
        <div className="min-w-0 flex flex-col gap-0.5">
          {summary ? (
            <p className="text-sm text-zinc-400 tabular-nums">{summary}</p>
          ) : (
            <span className="hidden sm:block" aria-hidden />
          )}
          {displayStatusHint ? (
            <p className="text-xs text-zinc-500 leading-snug">{displayStatusHint}</p>
          ) : null}
        </div>
        <div className="flex gap-2 w-full sm:w-auto sm:shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={disabled}
            className="flex-1 sm:flex-none py-2.5 px-4 rounded-lg border border-zinc-600 text-zinc-300 text-sm font-medium hover:bg-zinc-800"
          >
            放棄
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={disabled}
            className="flex-1 sm:flex-none py-2.5 px-4 rounded-lg bg-amber-600 text-zinc-950 text-sm font-semibold hover:bg-amber-500"
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function buildOrderDetailLinesFromRaw(
  raw: RawOrder,
  catalogItems: SupplyItem[],
  supplyRetailView: SupplyRetailView,
): OrderHistoryLine[] {
  const qtyByProductId: Record<string, number> = {};
  for (const l of raw.lines) {
    const q = roundProcurementQty(Number(l.qty) || 0);
    qtyByProductId[l.productId] = roundProcurementQty((qtyByProductId[l.productId] ?? 0) + q);
  }
  const detailLines: OrderHistoryLine[] = [];
  const seen = new Set<string>();
  for (const catalogEntry of catalogItems) {
    const pid = catalogEntry.id;
    const item = getSupplyItem(pid, supplyRetailView);
    if (!item) continue;
    const orderQtyRounded = qtyByProductId[pid] ?? 0;
    const existingLine = raw.lines.find((l) => l.productId === pid);
    const line: OrderHistoryLine = existingLine
      ? { ...existingLine, qty: orderQtyRounded }
      : {
          productId: pid,
          name: item.name,
          unitPrice: pricePerPackage(item),
          qty: orderQtyRounded,
          unit: item.pieceUnit,
        };
    detailLines.push(line);
    seen.add(pid);
  }
  for (const l of raw.lines) {
    if (seen.has(l.productId)) continue;
    const q = roundProcurementQty(Number(l.qty) || 0);
    if (q <= 0) continue;
    detailLines.push(l);
    seen.add(l.productId);
  }
  return detailLines;
}

/** 展開明細／調整貨量：供應目錄全品項皆列出，未下單者 qty 為 0。 */
function buildOrderExpandedDetailLines(
  order: OrderRow,
  raw: RawOrder | undefined,
  catalogItems: SupplyItem[],
  supplyRetailView: SupplyRetailView,
): OrderHistoryLine[] {
  if (raw) {
    const detailLines = buildOrderDetailLinesFromRaw(raw, catalogItems, supplyRetailView);
    if (detailLines.length > 0) return detailLines;
  }
  return order.itemLines.map((it, i) => ({
    productId: `legacy-${i}`,
    name: it.name,
    unitPrice: it.qty > 0 ? it.price / it.qty : 0,
    qty: it.qty,
    unit: it.unit,
  }));
}

function mergeRawOrdersForDisplay(
  mgmt: FranchiseManagementOrder[],
  history: OrderHistoryEntry[]
): RawOrder[] {
  const byId = new Map<string, RawOrder>();
  for (const o of mgmt) {
    const prev = byId.get(o.id);
    byId.set(o.id, prev ? mergeOrderLikeRecord(prev, o) : o);
  }
  for (const o of history) {
    const prev = byId.get(o.id);
    byId.set(o.id, prev ? mergeOrderLikeRecord(prev, o) : o);
  }
  return Array.from(byId.values()).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
  );
}

async function loadMgmtSliceForRole(role: UserRole): Promise<FranchiseManagementOrder[]> {
  if (role === 'admin' || role === 'employee') return ordersApi.loadFranchiseManagementOrders();
  return [];
}

async function loadHistorySliceForRole(_role: UserRole): Promise<OrderHistoryEntry[]> {
  return ordersApi.loadOrderHistory();
}

/** 內部儲存仍為「已完成」；列表／分頁等畫面顯示用「已出貨」 */
function orderStatusDisplayLabel(
  s: FranchiseOrderStatus
): string {
  return s === '已完成' ? '已出貨' : s;
}

const PICK_MAX_Q = 99_999;
  /** 調整叫貨量後自動寫入訂單（免按「儲存貨量」） */
function pickingErrorMessage(
  res: Extract<UpdateEditableOrderLinesResult, { ok: false }>,
): string {
  switch (res.reason) {
    case 'empty':
      return '叫貨數量全為 0 時，請改為【取消訂單】或至少保留 1 項。';
    case 'canceled':
      return '此單已取消，無法調整貨量。';
    case 'stall_count_locked':
      return '此單已完成盤點押記，無法調整貨量。';
    case 'stale_revision':
      return '訂單已被更新，已停止覆寫。請保留輸入內容，重新核對最新訂單後再調整。';
    default:
      return '找不到此訂單。';
  }
}

export function parsePickQty(s: string) {
  const value = Number(s.replace(/,/g, '').trim());
  return Number.isFinite(value) ? roundProcurementQty(Math.max(0, Math.min(PICK_MAX_Q, value))) : 0;
}

type OrdersLineEditDraft = {
  mode: 'picking' | 'priceAdjust';
  orderId: string;
  lines: OrderHistoryLine[];
  original?: OrderHistoryLine[];
  pickingQtyMode?: 'bringOut';
  sourceRevisionMs?: number;
};

function orderEditDraftRevisionMatches(draft: OrdersLineEditDraft): boolean {
  return Number.isFinite(draft.sourceRevisionMs) && draft.sourceRevisionMs! > 0 &&
    getOrderStorageRevisionMs(draft.orderId) === draft.sourceRevisionMs;
}

const OrderStatusFilterTabs = memo(function OrderStatusFilterTabs({
  value,
  onChange,
}: {
  value: StatusFilter;
  onChange: (tab: StatusFilter) => void;
}) {
  const [pressedTab, setPressedTab] = useState(value);
  useEffect(() => {
    setPressedTab(value);
  }, [value]);

  const handleSelect = useCallback(
    (tab: StatusFilter) => {
      setPressedTab(tab);
      startTransition(() => onChange(tab));
    },
    [onChange],
  );

  return (
    <div
      className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none -mx-0.5 px-0.5"
      role="tablist"
      aria-label="訂單狀態"
    >
      {ORDER_FILTER_TAB_ORDER.map((tab) => {
        const isActive = pressedTab === tab;
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => handleSelect(tab)}
            className={cn(
              'box-border inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-xs font-medium transition-colors sm:px-4 sm:text-sm',
              isActive
                ? 'bg-amber-600/20 text-amber-500 border-amber-600/30'
                : 'bg-zinc-950/50 border-zinc-800 text-zinc-400 hover:bg-zinc-800',
            )}
          >
            {ORDER_STATUS_TAB_LABELS[tab]}
          </button>
        );
      })}
    </div>
  );
});

const PickingOrderLineRow = memo(function PickingOrderLineRow({
  line, origQ, unitForRow, sub, idx, hideOrderBatchPriceFromEmployee, bumpPickingQty, setPickingQtyInput, disabled,
}: {
  line: OrderHistoryLine; origQ: number; unitForRow: number; sub: number; idx: number;
  hideOrderBatchPriceFromEmployee: boolean;
  bumpPickingQty: (index: number, delta: number) => void;
  setPickingQtyInput: (index: number, raw: string) => void;
  disabled: boolean;
}) {
  const [draftQty, setDraftQty] = useState(String(line.qty));
  useEffect(() => {
    setDraftQty(previous => parsePickQty(previous) === line.qty ? previous : String(line.qty));
  }, [line.qty]);
  const [pad, showPad] = useState(false);
  const field = useRef<HTMLButtonElement>(null), keys = useRef<HTMLDivElement>(null);
  const fresh = useRef(true);
  function changeQty(value:string) {
    if (!/^\d*\.?\d{0,3}$/.test(value) || disabled) return;
    setDraftQty(value);
    setPickingQtyInput(idx,value);
  }
  useLayoutEffect(()=>{
    if(!pad)return;
    const button=field.current!, keyboard=keys.current!;
    const host=button.closest<HTMLElement>('.uio-touch-host');
    function fit(){
      if(!button.offsetWidth){showPad(false);return}
      if(!host)return;
      const top=Math.max(host.getBoundingClientRect().top,host.querySelector('[role=toolbar]')?.getBoundingClientRect().bottom??0)+6;
      const bottom=keyboard.getBoundingClientRect().top-6;
      const box=button.getBoundingClientRect();
      if(box.bottom>bottom)host.scrollTop+=box.bottom-bottom;
      else if(box.top<top)host.scrollTop+=box.top-top;
    }
    function outside(e:Event){
      if(!button.contains(e.target as Node)&&!keyboard.contains(e.target as Node))showPad(false);
    }
    const observer=new ResizeObserver(fit);
    observer.observe(keyboard);
    observer.observe(button);
    fit();
    document.addEventListener('click',outside,true);
    return ()=>{observer.disconnect();document.removeEventListener('click',outside,true)};
  },[pad]);
  useEffect(()=>{if(!pad)setDraftQty(String(line.qty))},[pad]);
  function press(key:string){
    if(key==='完成'){showPad(false);return}
    if(key==='上項'||key==='下項'){
      field.current?.closest('tbody')?.querySelectorAll<HTMLButtonElement>('.pickField')[idx+(key==='下項'?1:-1)]?.click();
      return;
    }
    const raw=fresh.current?'':draftQty;
    fresh.current=false;
    changeQty(key==='退格'?draftQty.slice(0,-1):key==='清零'?'':key==='.'&&!raw?'0.':raw+key);
  }
  return (
    <tr className="hover:bg-zinc-800/20">
      <td className="py-2.5 sm:py-3 px-3 sm:px-4 align-top">
        <div className="font-medium text-[#f5f2ed]">{line.name}</div>
        <div className="text-[1.14075rem] text-zinc-500">
          原叫貨 {origQ} {line.unit}
          <LiangJinQtyHint liangQty={origQ} pieceUnit={line.unit} className="text-[15.21px]" />
          {hideOrderBatchPriceFromEmployee ? (
            <>
              ・預估零售單價 ${unitForRow.toLocaleString(Format.Locale)}／{line.unit}
            </>
          ) : (
            <>
              ・單價 $ {line.unitPrice}
            </>
          )}
        </div>
      </td>
      <td className="py-2 px-2 sm:px-4 align-top whitespace-nowrap">
        <div className="flex flex-col items-center gap-0.5 min-w-[10.5rem] w-full max-w-[14rem] mx-auto">
          <div className="flex items-center justify-center gap-1 w-full">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                bumpPickingQty(idx, -1);
              }}
              disabled={disabled || line.qty <= 0}
              className="shrink-0 p-1.5 rounded border border-zinc-600 text-amber-500 hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed"
              aria-label="減一"
            >
              <Minus size={24} />
            </button>
            <button type="button" className="pickField" ref={field} disabled={disabled}
              aria-label={line.name+' 叫貨數量 '+draftQty} aria-expanded={pad}
              onClick={e=>{e.stopPropagation();fresh.current=true;showPad(true)}}>
              {draftQty||'0'}
            </button>
            {pad&&createPortal(<div className="pickKeys" ref={keys} onClick={e=>e.stopPropagation()}>
              <strong>{line.name}　{draftQty||'0'} {line.unit} <LiangJinQtyHint liangQty={line.qty} pieceUnit={line.unit}/></strong>
              {['1','2','3','退格','4','5','6','清零','7','8','9','上項','.','0','完成','下項'].map(k=>
                <button type="button" key={k} disabled={disabled||k==='上項'&&!idx||k==='下項'&&!field.current?.closest('tr')?.nextElementSibling}
                  onClick={()=>press(k)}>{k}</button>)}
            </div>,document.body)}
            <input
              type="text"
              inputMode="decimal"
              value={draftQty}
              disabled={disabled}
              onChange={(e) => {
                e.stopPropagation();
                changeQty(e.target.value);
              }}
              onBlur={() => setDraftQty(String(line.qty))}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.target.select()}
              className="min-w-[4.25rem] w-16 max-w-[7rem] shrink-0 text-center text-[1.521rem] font-bold tabular-nums text-amber-200 bg-zinc-900/80 border border-zinc-600 rounded py-1.5 px-1 box-border"
              aria-label={`${line.name} 叫貨數量，0～${PICK_MAX_Q.toLocaleString()}`}
            />
            <button data-action="increase"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                bumpPickingQty(idx, 1);
              }}
              disabled={disabled || line.qty >= PICK_MAX_Q}
              className="shrink-0 p-1.5 rounded border border-zinc-600 text-amber-500 hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed"
              aria-label="加一"
            >
              <Plus size={24} />
            </button>
          </div>
          <LiangJinQtyHint
            liangQty={line.qty}
            pieceUnit={line.unit}
            className="text-[15.21px] text-zinc-500"
          />
        </div>
      </td>
      <td
        className={cn(
          'py-2.5 sm:py-3 px-3 sm:px-4 text-right tabular-nums align-top',
          hideOrderBatchPriceFromEmployee
            ? 'text-emerald-400/95'
            : 'text-zinc-200',
        )}
      >
        $ {Math.round(sub * 100) / 100}
      </td>
    </tr>
  );
});


export default memo(function Orders({ userRole }: { userRole: UserRole }) {
  const localCalendarDay = useLocalCalendarDay();
  const restoredLineEdit = useRestoreWorkDraft<OrdersLineEditDraft>(WORK_DRAFT_IDS.ordersLineEdit);
  const isHeadquarters = userRole === 'admin';
  /** 訂單明細表「叫貨金額小計」僅加盟主與管理員可見，員工不顯示 */
  const showOrderProcurementSubtotalCol = userRole === 'admin' || userRole === 'franchisee';
  /** 直營員工不顯示批價／成本，單價欄改為預估售價 */
  const hideOrderBatchPriceFromEmployee = userRole === 'employee';

  const [mgmtOrders, setMgmtOrders] = useState<FranchiseManagementOrder[]>([]);
  const [historyOrders, setHistoryOrders] = useState<OrderHistoryEntry[]>([]);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('所有訂單');
  const [page, setPage] = useState(1);
  /** 店家類型篩選：全部 / 直營 / 加盟 */
  const [storeTypeFilter, setStoreTypeFilter] = useState<StoreTypeFilter>('all');
  /** 指定店家篩選；'all' 表示不指定，其他為已解析後的店名（與列表顯示一致） */
  const [storeLabelFilter, setStoreLabelFilter] = useState<string>('all');
  /** 建單星期篩選（空＝不篩選） */
  const [activeWeekdays, setActiveWeekdays] = useState<number[]>([]);
  const [compact,layout]=useState(()=>localStorage.getItem('orderDensity')==='compact')
  const [filterOpen,showFilters]=useState(false)
  const [query,search]=useState('')
  const [period,choose]=useState('不限日期')
  const [summaryOpen,fold]=useState(()=>localStorage.getItem('orderSummary')!=='off')
  const anchor=useRef<{button:HTMLButtonElement,top:number}|null>(null)
  useLayoutEffect(()=>{
    const mark=anchor.current
    anchor.current=null
    if(!mark?.button.isConnected)return
    const host=mark.button.closest('.uio-touch-host')
    if(!host)return
    const box=host.getBoundingClientRect()
    const rect=mark.button.getBoundingClientRect()
    const target=Math.max(box.top+8,Math.min(mark.top,box.bottom-rect.height-(expandedOrderId?125:8)))
    host.scrollTop+=rect.top-target
    mark.button.focus({preventScroll:true})
  },[expandedOrderId])
  function flip(id:string,button:HTMLButtonElement,fromBottom=false){
    const top=fromBottom?(button.closest('.uio-touch-host')?.getBoundingClientRect().top??0)+12:button.getBoundingClientRect().top
    anchor.current={button,top}
    toggleOrder(id)
  }
  const [orderListPeriod, setOrderListPeriod] = useState<DashboardPeriodMode>({ kind: 'month' });
  const handleOrderListPeriodChange = useCallback((next: DashboardPeriodMode) => {
    startTransition(() => setOrderListPeriod(next));
  }, []);
  /** 出貨：兩階段確認 */
  const [shipModal, setShipModal] = useState<null | { id: string }>(null);
  /** 已出貨改回待出貨 */
  const [revertModal, setRevertModal] = useState<null | { id: string }>(null);
  const [cancelModal, setCancelModal] = useState<null | { id: string }>(null);
  const [deleteModal, setDeleteModal] = useState<null | { id: string }>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [postDeductModal, setPostDeductModal] = useState<null | { id: string }>(null);
  const [postDeductBasisId, setPostDeductBasisId] = useState('');
  const [postDeductBasisIds, setPostDeductBasisIds] = useState<string[]>([]);
  const [postDeductError, setPostDeductError] = useState<string | null>(null);
  const [postDeductSaving, setPostDeductSaving] = useState(false);
  const postDeductInFlightRef = useRef(false);
  const [carryActionError, setCarryActionError] = useState<string | null>(null);
  const [basisOrdersList, setBasisOrdersList] = useState<OrderHistoryEntry[]>([]);
  /** 調整貨量：一次僅編輯一單的叫貨數量（可增可減） */
  const [pickingOrderId, setPickingOrderId] = useState<string | null>(null);
  const [pickingLines, setPickingLines] = useState<OrderHistoryLine[]>([]);
  const [pickingOriginal, setPickingOriginal] = useState<OrderHistoryLine[]>([]);
  const [pickingError, setPickingError] = useState<string | null>(null);
  const [pickingPersistStatus, setPickingPersistStatus] = useState<
    'idle' | 'dirty' | 'saving' | 'saved' | 'error'
  >('idle');
  const [statusSyncingOrderId, setStatusSyncingOrderId] = useState<string | null>(null);
  const pickingAutosaveGenRef = useRef(0);
  const pickingSaveInFlightRef = useRef(false);
  /** 開始調整貨量時訂單的 updatedAt；雲端拉回較新資料時勿用舊 UI 覆寫 */
  const pickingStorageUpdatedAtRef = useRef(0);
  const enrichmentPausedRef = useRef(false);
  const lastOrdersCloudRefreshAtRef = useRef(0);
  const ordersCloudRefreshInFlightRef = useRef(false);

  useEffect(() => {
    const pause = () => {
      enrichmentPausedRef.current = true;
    };
    const resume = () => {
      enrichmentPausedRef.current = false;
    };
    window.addEventListener('pointerdown', pause, true);
    window.addEventListener('keydown', pause, true);
    window.addEventListener('pointerup', resume, true);
    window.addEventListener('keyup', resume, true);
    return () => {
      window.removeEventListener('pointerdown', pause, true);
      window.removeEventListener('keydown', pause, true);
      window.removeEventListener('pointerup', resume, true);
      window.removeEventListener('keyup', resume, true);
    };
  }, []);

  /** 總部：僅修正各列批價（不改數量），已出貨或已盤點押記亦可 */
  const [priceAdjustOrderId, setPriceAdjustOrderId] = useState<string | null>(null);
  const [priceAdjustLines, setPriceAdjustLines] = useState<OrderHistoryLine[]>([]);
  const [priceAdjustError, setPriceAdjustError] = useState<string | null>(null);
  const [priceAdjustSaving, setPriceAdjustSaving] = useState(false);
  const [priceDraftOwner] = useState(getWorkDraftOwnerKey);
  const priceAdjustSaveInFlightRef = useRef(false);
  const priceAdjustStorageUpdatedAtRef = useRef(0);
  const [draftConflict, setDraftConflict] = useState<OrdersLineEditDraft | null>(() =>
    restoredLineEdit && !orderEditDraftRevisionMatches(restoredLineEdit) ? restoredLineEdit : null);
  useUnsavedWorkBlock(
    WORK_DRAFT_IDS.ordersLineEdit,
    pickingOrderId !== null || priceAdjustOrderId !== null || draftConflict !== null,
    '訂單・調整貨量',
  );

  useEffect(() => {
    if (!restoredLineEdit) return;
    if (!orderEditDraftRevisionMatches(restoredLineEdit)) {
      setDraftConflict(restoredLineEdit);
      return;
    }
    if (restoredLineEdit.mode === 'picking') {
      if (restoredLineEdit.pickingQtyMode !== 'bringOut') {
        clearWorkDraft(WORK_DRAFT_IDS.ordersLineEdit);
        return;
      }
      setPickingOrderId(restoredLineEdit.orderId);
      pickingStorageUpdatedAtRef.current = restoredLineEdit.sourceRevisionMs!;
      setPickingLines(restoredLineEdit.lines);
      setPickingOriginal(restoredLineEdit.original ?? restoredLineEdit.lines.map((l) => ({ ...l })));
    } else {
      setPriceAdjustOrderId(restoredLineEdit.orderId);
      priceAdjustStorageUpdatedAtRef.current = restoredLineEdit.sourceRevisionMs!;
      setPriceAdjustLines(restoredLineEdit.lines);
    }
  }, [restoredLineEdit]);

  usePersistWorkDraft(
    WORK_DRAFT_IDS.ordersLineEdit,
    draftConflict ?? {
      mode: pickingOrderId ? ('picking' as const) : ('priceAdjust' as const),
      orderId: (pickingOrderId ?? priceAdjustOrderId)!,
      lines: pickingOrderId ? pickingLines : priceAdjustLines,
      original: pickingOrderId ? pickingOriginal : undefined,
      pickingQtyMode: pickingOrderId ? 'bringOut' : undefined,
      sourceRevisionMs: pickingOrderId ? pickingStorageUpdatedAtRef.current : priceAdjustStorageUpdatedAtRef.current,
    },
    pickingOrderId !== null || priceAdjustOrderId !== null || draftConflict !== null,
  );

  const reloadOrdersFromLocal = useCallback(async () => {
    const [mgmt, hist, basisOrders] = await Promise.all([
      loadMgmtSliceForRole(userRole),
      loadHistorySliceForRole(userRole),
      ordersApi.listOrdersWithStallCountCompleted(),
    ]);
    startTransition(() => {
      setMgmtOrders(mgmt);
      setHistoryOrders(hist);
      setBasisOrdersList(basisOrders);
    });
  }, [userRole]);

  const syncOrders = useCallback(async () => {
    await reloadOrdersFromLocal();
    const now = Date.now();
    if (now - lastOrdersCloudRefreshAtRef.current <= 10_000) return;
    if (ordersCloudRefreshInFlightRef.current) return;
    lastOrdersCloudRefreshAtRef.current = now;
    ordersCloudRefreshInFlightRef.current = true;
    void (async () => {
      try {
        const refreshed = await refreshRemoteBundleNow('訂單管理讀取最新訂單');
        if (refreshed) await reloadOrdersFromLocal();
      } finally {
        ordersCloudRefreshInFlightRef.current = false;
      }
    })();
  }, [reloadOrdersFromLocal]);

  useEffect(() => {
    syncOrders();
  }, [userRole, syncOrders]);

  useEffect(() => {
    let timer: number | undefined;
    const relevantKeys = new Set([
      'dongshan_order_history_v1', 'dongshan_franchise_mgmt_orders_v1',
      'dongshan_sales_records_v1', 'dongshan_stall_inventory_v1',
      'dongshan_user_catalog_v2', 'dongshan_system_users_v1',
    ]);
    const h = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== null && !relevantKeys.has(event.key)) return;
      // A bundle import emits several events; reload once after the batch settles.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void reloadOrdersFromLocal(), 80);
    };
    window.addEventListener('franchiseManagementOrdersUpdated', h);
    window.addEventListener('orderHistoryUpdated', h);
    window.addEventListener('salesRecordUpdated', h);
    window.addEventListener('stallInventoryUpdated', h);
    window.addEventListener('supplyCatalogUpdated', h);
    window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, h);
    window.addEventListener('storage', h);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('franchiseManagementOrdersUpdated', h);
      window.removeEventListener('orderHistoryUpdated', h);
      window.removeEventListener('salesRecordUpdated', h);
      window.removeEventListener('stallInventoryUpdated', h);
      window.removeEventListener('supplyCatalogUpdated', h);
      window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, h);
      window.removeEventListener('storage', h);
    };
  }, [reloadOrdersFromLocal]);

  const rawList: RawOrder[] = useMemo(
    () => mergeRawOrdersForDisplay(mgmtOrders, historyOrders),
    [mgmtOrders, historyOrders]
  );

  const rawById = useMemo(() => new Map(rawList.map((r) => [r.id, r])), [rawList]);
  const supplyRetailView = useMemo(() => userRoleToSupplyRetailView(userRole), [userRole]);
  const catalogItemsForOrderDetail = useSupplyCatalogItems(userRole);
  const openStoreOrderSummary = useMemo(
    () => buildOpenStoreOrderSummaries(rawList, catalogItemsForOrderDetail),
    [rawList, catalogItemsForOrderDetail],
  );
  const openStoreOrderPrintSlips = useMemo<OpenStoreOrderPrintSlip[]>(() => {
    return rawList
      .filter(isOpenStoreOrderForSummary)
      .map((raw) => {
        const detailLines = buildOrderDetailLinesFromRaw(raw, catalogItemsForOrderDetail, supplyRetailView);
        return {
          orderId: raw.id,
          storeLabel: orderStoreLabelForSummary(raw),
          dateLabel: formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(raw)),
          lines: buildOrderPrintSlipLines(detailLines),
        };
      });
  }, [catalogItemsForOrderDetail, rawList, supplyRetailView]);

  const effectiveDateRange = useMemo(() => {
    if(period==='不限日期')return {from:'0001-01-01',to:'9999-12-31'}
    if(period==='明日')return {from:shift(localCalendarDay,1),to:shift(localCalendarDay,1)}
    const k=['','今日','昨日','本週','上週','本月','上月'].indexOf(period)
    if(k>0){const [from,end]=range(k,localCalendarDay);return {from,to:k===3?shift(from,6):k===5?new Date(Date.UTC(+from.slice(0,4),+from.slice(5,7),0)).toISOString().slice(0,10):end}}
    const { startYmd, endYmd } = resolveDashboardPeriodYmd(orderListPeriod, true);
    return { from: startYmd, to: endYmd };
  }, [period,orderListPeriod, localCalendarDay]);

  const dateScopedRawList = useMemo(
    () => rawList.filter((order) => period==='不限日期'||(effectiveOrderDateYmd(order)>=effectiveDateRange.from&&effectiveOrderDateYmd(order)<=effectiveDateRange.to)),
    [period,rawList, effectiveDateRange],
  );

  const dateScopedRawById = useMemo(
    () => new Map(dateScopedRawList.map((r) => [r.id, r])),
    [dateScopedRawList],
  );

  /** 列表篩選用輕量列：盤點 KPI 僅對目前分頁延遲計算，避免切換分頁卡頓。 */
  const ordersData = useMemo(
    () =>
      dateScopedRawList.map((r) => {
        const financials = buildCheapOrderFinancials(r);
        return isFranchiseManagementOrder(r)
          ? toOrderRowFromMgmt(r, financials)
          : toOrderRowFromHistory(r, financials);
      }),
    [dateScopedRawList],
  );

  /**
   * 從目前可見資料抓出所有「曾經出現過」的店家，作為下拉選項。
   * 同時記錄類型（直營／加盟）以便依「店家類型」過濾。
   */
  const storeOptions = useMemo(() => {
    const map = new Map<string, { label: string; type: 'hq' | 'franchise'; count: number }>();
    for (const o of ordersData) {
      const label = o.franchisee;
      if (!label) continue;
      const type: 'hq' | 'franchise' = label === HQ_STORE_LABEL ? 'hq' : 'franchise';
      const cur = map.get(label);
      if (cur) cur.count += 1;
      else map.set(label, { label, type, count: 1 });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'hq' ? -1 : 1;
      return a.label.localeCompare(b.label, 'zh-Hant');
    });
  }, [ordersData]);

  /** 經店家類型過濾後的下拉選項（避免「直營」分頁下還能選到加盟店名） */
  const visibleStoreOptions = useMemo(() => {
    if (storeTypeFilter === 'all') return storeOptions;
    return storeOptions.filter((s) => s.type === storeTypeFilter);
  }, [storeOptions, storeTypeFilter]);

  /** 切換店家類型時，若已選定的店家不在類型內，重置為「全部」 */
  useEffect(() => {
    if (storeLabelFilter === 'all') return;
    const stillVisible = visibleStoreOptions.some((s) => s.label === storeLabelFilter);
    if (!stillVisible) setStoreLabelFilter('all');
  }, [storeLabelFilter, visibleStoreOptions]);

  /** 若店名已不存在於資料（例如資料異動），自動重置避免空白結果 */
  useEffect(() => {
    if (storeLabelFilter === 'all') return;
    const exists = storeOptions.some((s) => s.label === storeLabelFilter);
    if (!exists) setStoreLabelFilter('all');
  }, [storeLabelFilter, storeOptions]);

  /** 是否顯示店家篩選 UI：加盟主僅看自己一家，無意義；其他角色至少出現過 1 家以上才顯示 */
  const showStoreFilter = userRole !== 'franchisee' && storeOptions.length >= 2;

  const matching = useMemo(() => {
    const byWeekday = ordersData.filter((order) => {
      const o = dateScopedRawById.get(order.id);
      if (!o) return false;
      if(query.trim()&&![order.id,order.franchisee,displayOrderCreatedByLabel(o),...o.lines.map(l=>l.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))return false
      return orderMatchesActiveWeekdaysFromYmd(effectiveOrderDateYmd(o), activeWeekdays);
    });
    const byStoreType = byWeekday.filter((order) => {
      if (storeTypeFilter === 'all') return true;
      const isHq = order.franchisee === HQ_STORE_LABEL;
      return storeTypeFilter === 'hq' ? isHq : !isHq;
    });
    const byStoreLabel = byStoreType.filter((order) => {
      if (storeLabelFilter === 'all') return true;
      return order.franchisee === storeLabelFilter;
    });
    return byStoreLabel
  },[activeWeekdays,query,storeTypeFilter,storeLabelFilter,ordersData,dateScopedRawById])
  const stages=useMemo(()=>matching.map(o=>o.status==='已取消'?'已取消':orderHasStallCountCompleted(rawById.get(o.id)!)?'已盤點':'所有訂單'),[matching,rawById])
  const filteredOrders=useMemo(()=>matching.filter((_,i)=>stages[i]===statusFilter),[matching,stages,statusFilter])
  const todayOrders=rawList.filter(o=>effectiveOrderDateYmd(o)===localCalendarDay&&o.status!=='已取消')
  const todayTotal=todayOrders.reduce((n,o)=>n+Number(o.totalAmount||0),0)
  const price=(v?:number|null)=>v==null?'—':'$'+v.toLocaleString(Format.Locale,{maximumFractionDigits:2})
  const reset=()=>{choose('不限日期');search('');setActiveWeekdays([]);setStoreLabelFilter('all');setStoreTypeFilter('all')}
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [query,statusFilter, activeWeekdays, storeTypeFilter, storeLabelFilter, effectiveDateRange]);

  useEffect(() => {
    setPage((p) => Math.min(Math.max(1, p), totalPages));
  }, [totalPages]);

  const paginatedOrders = useMemo(() => {
    const start = (page - 1) * ORDERS_PAGE_SIZE;
    return filteredOrders.slice(start, start + ORDERS_PAGE_SIZE);
  }, [filteredOrders, page]);

  const [pageFinancialsById, setPageFinancialsById] = useState<
    Record<string, OrderStallAmounts>
  >({});

  useEffect(() => {
    let cancelled = false;
    const rows = paginatedOrders;
    if (rows.length === 0) {
      setPageFinancialsById({});
      return () => {
        cancelled = true;
      };
    }
    const getCarrySnap = createCarrySnapGetter();
    const acc: Record<
      string,
      OrderStallAmounts
    > = {};
    let index = 0;

    const step = () => {
      if (cancelled) return;
      if (enrichmentPausedRef.current) {
        requestAnimationFrame(step);
        return;
      }
      if (index >= rows.length) {
        setPageFinancialsById(acc);
        return;
      }
      const o = rows[index];
      const r = rawById.get(o.id);
      if (r) {
        acc[o.id] = buildStallFinancialFields(r, supplyRetailView, getCarrySnap);
      }
      index += 1;
      requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
    return () => {
      cancelled = true;
    };
  }, [paginatedOrders, rawById, supplyRetailView]);

  const displayOrders = useMemo(
    () =>
      paginatedOrders.map((o) => {
        const fin = pageFinancialsById[o.id];
        return fin ? { ...o, ...fin } : o;
      }),
    [paginatedOrders, pageFinancialsById],
  );

  // Keep expensive snapshot/legacy-carry work out of input and modal renders.
  const expandedOrderDetail = useMemo(() => {
    if (!expandedOrderId) return null;
    const raw = rawById.get(expandedOrderId);
    const order = ordersData.find(row => row.id === expandedOrderId);
    if (!order) return null;
    const stallSnap = raw ? mergeOrderStallSnapshot(raw) : null;
    const carrySnap = raw ? loadRemainSnapshotForOrderManagementDisplay(raw) : null;
    const lines = buildOrderExpandedDetailLines(order, raw, catalogItemsForOrderDetail, supplyRetailView);
    const hasDeduction = raw ? normalizeProcurementDeductionBasisOrderIds(raw).length > 0 : false;
    const metrics = lines.map(line => computeOrderDetailLineMetrics(
      line, stallSnap, carrySnap, supplyRetailView, hasDeduction,
    ));
    return {
      lines,
      metrics,
      retailTotal: Math.round(metrics.reduce((sum, row) => sum + row.retailEstSub, 0) * 100) / 100,
      printLines: buildOrderPrintSlipLines(lines),
    };
  }, [expandedOrderId, rawById, ordersData, catalogItemsForOrderDetail, supplyRetailView]);

  useEffect(() => {
    if (expandedOrderId && !filteredOrders.some((o) => o.id === expandedOrderId)) {
      setExpandedOrderId(null);
    }
  }, [expandedOrderId, filteredOrders]);

  const toggleOrder = (id: string) => {
    if (expandedOrderId === id) {
      setExpandedOrderId(null);
    } else {
      setExpandedOrderId(id);
    }
  };

  const openShipDialog = (e: MouseEvent<HTMLButtonElement>, orderId: string) => {
    e.stopPropagation();
    const r = rawList.find((o) => o.id === orderId);
    if (!r || !canEditOrderInList(r, userRole)) return;
    setShipModal({ id: orderId });
  };

  const postDeductBasisOptionsForOrder = useCallback(
    (raw: RawOrder | null | undefined) => {
      if (!raw) return [];
      const existingIds = normalizeProcurementDeductionBasisOrderIds(raw);
      return basisOrdersList.filter((o) => {
        return !existingIds.includes(o.id) &&
          eligibleProcurementCarrySource(o, resolveOrderStallStorageScopeId(raw), effectiveOrderDateYmd(raw), raw.id) &&
          Object.keys(buildFullProcurementCarryFromOrder(o.id)).length > 0;
      });
    },
    [basisOrdersList],
  );

  const openPostDeductDialog = (e: MouseEvent<HTMLButtonElement>, orderId: string) => {
    e.stopPropagation();
    const raw = rawList.find((o) => o.id === orderId);
    if (
      !raw ||
      !canEditOrderInList(raw, userRole) ||
      raw.status === '已取消' ||
      orderHasStallCountCompleted(raw)
    ) {
      return;
    }
    const options = postDeductBasisOptionsForOrder(raw);
    setPostDeductModal({ id: orderId });
    setPostDeductBasisId(options[0]?.id ?? '');
    setPostDeductBasisIds(options[0]?.id ? [options[0].id] : []);
    setPostDeductError(null);
  };

  const setStatus = (id: string, status: FranchiseOrderStatus) => {
    return (async () => {
      setStatusSyncingOrderId(id);
      setPickingError(null);
      try {
        await ordersApi.updateOrderStatusInEitherStore(id, status);
        syncOrders();
      } catch (error) {
        setPickingError(error instanceof Error && error.message.trim()
          ? error.message
          : '訂單狀態同步失敗，請確認網路後重試。');
        throw error;
      } finally {
        setStatusSyncingOrderId(null);
      }
    })();
  };

  const applyShipped = () => {
    if (!shipModal) return;
    const orderId = shipModal.id;
    void (async () => {
      const raw = rawList.find((o) => o.id === orderId);
      if (
        raw &&
        pickingOrderId === orderId &&
        !orderLineQtyMapsEqual(buildPickingPersistLines(raw, pickingLines), raw.lines)
      ) {
        setPickingPersistStatus('saving');
        const res = await persistPickingLines(orderId, pickingLines);
        if (!res.ok) return;
      }
      await setStatus(orderId, '已完成');
      setShipModal(null);
    })();
  };

  const applyRevertPending = () => {
    if (!revertModal) return;
    const r = rawList.find((o) => o.id === revertModal.id);
    if (r && orderHasStallCountCompleted(r)) {
      setRevertModal(null);
      return;
    }
    void (async () => {
      await setStatus(revertModal.id, '待出貨');
      setRevertModal(null);
    })();
  };

  const applyCancelOrder = () => {
    if (!cancelModal) return;
    void (async () => {
      await setStatus(cancelModal.id, '已取消');
      setCancelModal(null);
    })();
  };

  const applyPostDeductBasis = () => {
    if (!postDeductModal || postDeductSaving || postDeductInFlightRef.current) return;
    const orderId = postDeductModal.id;
    const basisOrderIds = postDeductBasisIds.map((id) => id.trim()).filter(Boolean);
    if (basisOrderIds.length === 0) {
      setPostDeductError('請先選擇要扣除剩餘的前次盤點訂單。');
      return;
    }
    setPostDeductSaving(true);
    postDeductInFlightRef.current = true;
    setPostDeductError(null);
    void (async () => {
      const res = await ordersApi.applyProcurementDeductionBasisAfterSubmit({
        orderId,
        basisOrderId: basisOrderIds[0] ?? '',
        basisOrderIds,
      });
      setPostDeductSaving(false);
      if (res.ok === true) {
        setPostDeductModal(null);
        setPostDeductBasisId('');
        setPostDeductBasisIds([]);
        await syncOrders();
        return;
      }
      switch (res.reason) {
        case 'basis_not_found':
          setPostDeductError('找不到可扣除的盤點訂單，請重新整理後再試。');
          break;
        case 'already_has_basis':
          setPostDeductError('此訂單已經指定過扣餘基準，避免重複扣除，系統不再套用第二次。');
          break;
        case 'stall_count_locked':
          setPostDeductError('此訂單已完成攤上盤點，不能再事後改扣餘基準。');
          break;
        case 'canceled':
          setPostDeductError('此訂單已取消，不能套用扣餘。');
          break;
        case 'empty_after_deduction':
          setPostDeductError('扣除昨剩餘後此訂單已無需叫貨，請改用取消訂單或保留至少一項數量。');
          break;
        default:
          setPostDeductError('找不到此訂單，請重新整理後再試。');
      }
    })().catch((error: unknown) => {
      setPostDeductError(error instanceof Error ? error.message : '帶入未完成，請確認資料後重試。');
    }).finally(() => {
      postDeductInFlightRef.current = false;
      setPostDeductSaving(false);
    });
  };

  const clearPickingUi = useCallback(() => {
    clearWorkDraft(WORK_DRAFT_IDS.ordersLineEdit);
    setPickingOrderId(null);
    setPickingLines([]);
    setPickingOriginal([]);
    setPickingError(null);
    setPickingPersistStatus('idle');
    pickingAutosaveGenRef.current += 1;
  }, []);

  const exitPickingEdit = useCallback(
    (opts?: { revertToOriginal?: boolean }) => {
      if (pickingSaveInFlightRef.current) return;
      clearPickingUi();
    },
    [pickingOrderId, pickingOriginal, pickingLines, rawList, clearPickingUi, syncOrders],
  );

  const persistPickingLines = useCallback(
    async (orderId: string, lines: OrderHistoryLine[]): Promise<UpdateEditableOrderLinesResult> => {
      const raw = rawList.find((o) => o.id === orderId);
      const linesForSave = raw ? buildPickingPersistLines(raw, lines) : lines;
      const res = await ordersApi.updateEditableOrderLinesById(orderId, linesForSave, pickingStorageUpdatedAtRef.current,true);
      if (res.ok === false) {
        setPickingError(pickingErrorMessage(res));
        setPickingPersistStatus('error');
        return res;
      }
      await syncOrders();
      const stored = readOrderLinesByIdFromStores(orderId);
      if (!stored || !orderLineQtyMapsEqual(linesForSave, stored)) {
        setPickingError(
          '儲存後讀取到的數量與剛才輸入不一致。若使用雲端同步，請確認已上傳成功並重新整理；否則請再試一次。',
        );
        setPickingPersistStatus('error');
        return { ok: false, reason: 'not_found' };
      }
      pickingStorageUpdatedAtRef.current = getOrderStorageRevisionMs(orderId);
      setPickingError(null);
      setPickingPersistStatus('saved');
      return res;
    },
    [rawList, syncOrders],
  );

  const exitPriceAdjust = useCallback(() => {
    if (priceAdjustSaveInFlightRef.current) return;
    clearWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, priceDraftOwner);
    setPriceAdjustOrderId(null);
    setPriceAdjustLines([]);
    setPriceAdjustError(null);
  }, [priceDraftOwner]);

  const startPickingEdit = (e: MouseEvent<HTMLButtonElement>, orderId: string) => {
    if (pickingSaveInFlightRef.current || draftConflict) return;
    e.stopPropagation();
    setPickingError(null);
    exitPriceAdjust();
    const raw = rawList.find((r) => r.id === orderId);
    const orderRow = ordersData.find((o) => o.id === orderId);
    if (!raw || !orderRow || raw.status === '已取消' || !canEditOrderInList(raw, userRole)) return;
    if (orderHasStallCountCompleted(raw)) return;
    setPickingOrderId(orderId);
    const lines = buildOrderExpandedDetailLines(
      orderRow,
      raw,
      catalogItemsForOrderDetail,
      supplyRetailView,
    );
    const displayLines = buildPickingDisplayLines(raw, lines);
    setPickingLines(displayLines.map((l) => ({ ...l })));
    setPickingOriginal(displayLines.map((l) => ({ ...l })));
    pickingStorageUpdatedAtRef.current = getOrderStorageRevisionMs(orderId);
    setPickingPersistStatus('saved');
  };

  const savePickingEdit = (orderId: string) => {
    if (pickingSaveInFlightRef.current) return;
    pickingSaveInFlightRef.current = true;
    pickingAutosaveGenRef.current += 1;
    void (async () => {
      setPickingPersistStatus('saving');
      try {
        const res = await persistPickingLines(orderId, pickingLines);
        if (res.ok) {
          clearPickingUi();
          setExpandedOrderId(null);
          await syncOrders();
        }
      } catch (error) {
        setPickingPersistStatus('error');
        setPickingError(error instanceof Error ? error.message : '儲存失敗，已保留輸入內容，請稍後重試。');
      } finally {
        pickingSaveInFlightRef.current = false;
      }
    })();
  };

  /** 雲端同步拉回較新訂單時，更新調整中 UI，避免舊 state 自動寫回覆蓋 */
  useEffect(() => {
    if (!pickingOrderId) return;
    const raw = rawList.find((o) => o.id === pickingOrderId);
    if (!raw) return;
    const rawMs = getOrderStorageRevisionMs(pickingOrderId);
    if (rawMs <= pickingStorageUpdatedAtRef.current) return;
    pickingStorageUpdatedAtRef.current = rawMs;
    const orderRow = ordersData.find((o) => o.id === pickingOrderId);
    if (!orderRow) return;
    const lines = buildOrderExpandedDetailLines(
      orderRow,
      raw,
      catalogItemsForOrderDetail,
      supplyRetailView,
    );
    const displayLines = buildPickingDisplayLines(raw, lines);
    setPickingLines(displayLines.map((l) => ({ ...l })));
    setPickingOriginal(displayLines.map((l) => ({ ...l })));
    setPickingPersistStatus('saved');
    setPickingError(null);
  }, [
    pickingOrderId,
    rawList,
    ordersData,
    catalogItemsForOrderDetail,
    supplyRetailView,
  ]);

  /** 調整叫貨量後自動寫入訂單，避免未按「儲存貨量」就離開導致回溯 */
  useEffect(() => {
    if (!pickingOrderId) return;
    const raw = rawList.find((o) => o.id === pickingOrderId);
    if (!raw) return;

    const rawMs = getOrderStorageRevisionMs(pickingOrderId);
    if (rawMs > pickingStorageUpdatedAtRef.current) {
      return;
    }

    const linesForSave = buildPickingPersistLines(raw, pickingLines);
    if (orderLineQtyMapsEqual(linesForSave, raw.lines)) {
      setPickingPersistStatus((s) => (s === 'saving' ? s : 'saved'));
      return;
    }

    setPickingPersistStatus('dirty');
  }, [pickingOrderId, pickingLines, rawList]);

  const startPriceAdjust = (e: MouseEvent<HTMLButtonElement>, orderId: string) => {
    if (pickingSaveInFlightRef.current || draftConflict) return;
    e.stopPropagation();
    if (!isHeadquarters) return;
    setPriceAdjustError(null);
    exitPickingEdit();
    const raw = rawList.find((r) => r.id === orderId);
    if (!raw || raw.status === '已取消') return;
    setPriceAdjustOrderId(orderId);
    priceAdjustStorageUpdatedAtRef.current = getOrderStorageRevisionMs(orderId);
    setPriceAdjustLines(raw.lines.map((l) => ({ ...l })));
  };

  const savePriceAdjust = (orderId: string) => {
    if (priceAdjustSaveInFlightRef.current || draftConflict || getWorkDraftOwnerKey() !== priceDraftOwner) return;
    const sourceRevisionMs = priceAdjustStorageUpdatedAtRef.current;
    const preserveConflict = () => setDraftConflict({
      mode: 'priceAdjust', orderId, lines: priceAdjustLines, sourceRevisionMs,
    });
    if (getOrderStorageRevisionMs(orderId) !== sourceRevisionMs) {
      preserveConflict();
      return;
    }
    priceAdjustSaveInFlightRef.current = true;
    setPriceAdjustSaving(true);
    setPriceAdjustError(null);
    void (async () => {
      try {
        const res = await ordersApi.adminPatchOrderLineUnitPricesById(orderId, priceAdjustLines, sourceRevisionMs);
        if (getWorkDraftOwnerKey() !== priceDraftOwner) {
          if (res.ok) clearWorkDraft(WORK_DRAFT_IDS.ordersLineEdit, priceDraftOwner);
          return;
        }
        if (res.ok === true) {
          await syncOrders();
          priceAdjustSaveInFlightRef.current = false;
          exitPriceAdjust();
          return;
        }
        switch (res.reason) {
          case 'stale_revision':
            preserveConflict();
            break;
          case 'forbidden':
            setPriceAdjustError('僅超級管理員可更正批價。');
            break;
          case 'empty':
            setPriceAdjustError('品項不可全數為 0，請取消訂單或保留至少一項。');
            break;
          case 'canceled':
            setPriceAdjustError('此單已取消，無法更正。');
            break;
          case 'qty_mismatch':
            setPriceAdjustError('數量與原訂單不一致；此功能僅能改單價，請重新整理後再試。');
            break;
          default:
            setPriceAdjustError('找不到此訂單。');
        }
      } catch (error) {
        setPriceAdjustError(error instanceof Error ? error.message : '批價儲存失敗，已保留輸入內容，請稍後重試。');
      } finally {
        priceAdjustSaveInFlightRef.current = false;
        setPriceAdjustSaving(false);
      }
    })();
  };

  const bumpPickingQty = useCallback((index: number, delta: number) => {
    if (pickingSaveInFlightRef.current) return;
    setPickingLines((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l;
        const next = Math.max(0, Math.min(PICK_MAX_Q, l.qty + delta));
        return { ...l, qty: next };
      })
    );
  }, []);

  const setPickingQtyInput = useCallback((index: number, rawStr: string) => {
    if (pickingSaveInFlightRef.current) return;
    const n = parsePickQty(rawStr);
    setPickingLines((prev) => prev.map((l, i) => (i === index ? { ...l, qty: n } : l)));
  }, []);

  const applyDeleteOrder = () => {
    if (!deleteModal) return;
    const id = deleteModal.id;
    setDeleteError(null);
    void (async () => {
      if (await ordersApi.deleteOrderByIdFromAnyStore(id)) {
        if (expandedOrderId === id) setExpandedOrderId(null);
        if (pickingOrderId === id) exitPickingEdit();
        if (priceAdjustOrderId === id) exitPriceAdjust();
        setDeleteModal(null);
        setDeleteError(null);
        syncOrders();
      } else {
        setDeleteError('無法刪除此訂單，可能無權限或訂單已不存在。');
      }
    })();
  };

  useEffect(() => {
    if (pickingOrderId && expandedOrderId && expandedOrderId !== pickingOrderId) {
      exitPickingEdit();
    }
  }, [expandedOrderId, pickingOrderId, exitPickingEdit]);

  useEffect(() => {
    if (priceAdjustOrderId && expandedOrderId && expandedOrderId !== priceAdjustOrderId) {
      exitPriceAdjust();
    }
  }, [expandedOrderId, priceAdjustOrderId, exitPriceAdjust]);

  useEffect(() => {
    if (!priceAdjustOrderId) return;
    const r = rawList.find((o) => o.id === priceAdjustOrderId);
    if (!r || r.status === '已取消' || !isHeadquarters) exitPriceAdjust();
  }, [priceAdjustOrderId, rawList, isHeadquarters, exitPriceAdjust]);

  useEffect(() => {
    if (!pickingOrderId) return;
    const r = rawList.find((o) => o.id === pickingOrderId);
    if (!r || !canEditOrderInList(r, userRole) || orderHasStallCountCompleted(r)) exitPickingEdit();
  }, [pickingOrderId, rawList, userRole, exitPickingEdit]);

  useEffect(() => {
    if (!pickingOrderId && !priceAdjustOrderId) return;
    const onKey = (e: KeyboardEvent) => {
      if (priceAdjustSaveInFlightRef.current) return;
      if (e.key === 'Escape') {
        exitPickingEdit();
        exitPriceAdjust();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pickingOrderId, priceAdjustOrderId, exitPickingEdit, exitPriceAdjust]);

  useEffect(() => {
    if (!shipModal && !revertModal && !cancelModal && !deleteModal && !postDeductModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShipModal(null);
        setRevertModal(null);
        setCancelModal(null);
        setDeleteModal(null);
        setPostDeductModal(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shipModal, revertModal, cancelModal, deleteModal, postDeductModal]);

  const shipModalOrder = shipModal ? rawList.find((o) => o.id === shipModal.id) ?? null : null;
  const revertModalOrder = revertModal ? rawList.find((o) => o.id === revertModal.id) ?? null : null;
  const cancelModalOrder = cancelModal ? rawList.find((o) => o.id === cancelModal.id) ?? null : null;
  const deleteModalOrder = deleteModal ? rawList.find((o) => o.id === deleteModal.id) ?? null : null;
  const postDeductModalOrder = postDeductModal
    ? rawList.find((o) => o.id === postDeductModal.id) ?? null
    : null;
  const postDeductBasisOptions = useMemo(() => postDeductBasisOptionsForOrder(postDeductModalOrder),
    [postDeductBasisOptionsForOrder, postDeductModalOrder]);

  const pickingDockSummary = useMemo(() => {
    if (!pickingOrderId) return null;
    const pickKept = pickingLines.filter((l) => l.qty > 0);
    const raw = rawList.find((o) => o.id === pickingOrderId);
    const procurementLines = raw ? buildPickingPersistLines(raw, pickingLines) : pickingLines;
    const procurementKept = procurementLines.filter((l) => l.qty > 0);
    const procurementTotal =
      Math.round(
        procurementKept.reduce((s, l) => s + (Number(l.unitPrice) || 0) * l.qty, 0) * 100,
      ) / 100;
    const retailEstimateTotal =
      Math.round(
        pickKept.reduce((s, l) => {
          const item = getSupplyItem(l.productId, supplyRetailView);
          const unit = item ? estimatedRetailPerPackage(item) : Number(l.unitPrice) || 0;
          return s + unit * l.qty;
        }, 0) * 100,
      ) / 100;
    return {
      procurementTotal,
      retailEstimateTotal,
    };
  }, [pickingOrderId, pickingLines, rawList, supplyRetailView]);

  const priceAdjustDockSummary = useMemo(() => {
    if (!priceAdjustOrderId) return null;
    const kept = priceAdjustLines.filter((l) => l.qty > 0);
    const total = Math.round(kept.reduce((s, l) => s + l.unitPrice * l.qty, 0) * 100) / 100;
    return { total };
  }, [priceAdjustOrderId, priceAdjustLines]);

  const [adjusting,setAdjusting]=useState(false)
  const adjustLock=useRef(false)
  const canAdjust=(o:RawOrder)=>canEditOrderInList(o,userRole)&&!orderHasStallCountCompleted(o)&&
    (isHeadquarters?o.status==='待出貨':userRole==='franchisee'&&o.status!=='已取消'&&orderMatchesSessionScope(o))
  const adjust:AdjustConfig={
    orders:isHeadquarters?rawList.filter(canAdjust):[],label:orderStoreLabelForSummary,
    blocked:adjusting||!!pickingOrderId||!!priceAdjustOrderId||!!draftConflict,
    save:async(c,qty)=>{
      if(adjustLock.current||adjust.blocked||!canAdjust(c.order)||getDataScopeContext().role!==userRole||
        !rawList.some(o=>o.id===c.order.id&&canAdjust(o)))throw Error('請確認編輯權限與訂單狀態，或先完成其他編輯。')
      const change=prepareAdjustment(c,qty)
      adjustLock.current=true;setAdjusting(true)
      try{
        const result=await ordersApi.updateEditableOrderLinesById(c.order.id,change.lines,change.version)
        if(result.ok===false)throw Error(pickingErrorMessage(result))
        await syncOrders()
        const stored=readOrderLinesByIdFromStores(c.order.id)
        if(!stored||!orderLineQtyMapsEqual(change.lines,stored))throw Error('儲存後數量不一致，請重新整理再核對。')
      }finally{adjustLock.current=false;setAdjusting(false)}
    }
  }
  const orderEditDockActive = pickingOrderId != null || priceAdjustOrderId != null;

  return (
    <fieldset
      disabled={priceAdjustSaving||adjusting}
      className={cn('min-w-0 border-0 p-0 orderWorkspace space-y-3 pb-1', orderEditDockActive && 'pb-32')}
      onClickCapture={(e) => {
        if (priceAdjustSaveInFlightRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div className="orderHeading">
        <h2>訂單管理</h2>
          <button type="button" aria-expanded={summaryOpen} onClick={()=>{fold(!summaryOpen);localStorage.setItem('orderSummary',summaryOpen?'off':'on')}}>今日 {localCalendarDay.slice(5).replace('-','/')} · <span>{todayOrders.length} 筆　{summaryOpen?'收合':'展開'}</span><NextIcon size={15}/></button>
      </div>
      {(isHeadquarters||userRole==='franchisee')&&rawList.length>0&&<Dues reload={reloadOrdersFromLocal} boss={isHeadquarters} rows={rawList.filter(o=>isHeadquarters||orderMatchesSessionScope(o)).map(o=>dueRow(o,resolveOrderStallStorageScopeId(o),orderStoreLabelForSummary(o))).filter(r=>r.store.startsWith('scope:franchisee:'))}/>}
      {summaryOpen&&<div className="todayBox"><div>{[['待出貨',todayOrders.filter(isOpenStoreOrderForSummary).length],['待盤點',todayOrders.filter(o=>o.status==='已完成'&&!orderHasStallCountCompleted(o)).length],...(hideOrderBatchPriceFromEmployee?[]:[['叫貨總額',price(todayTotal)]])].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div></div>}
      {carryActionError && <p role="alert" className="border-y border-rose-700 py-3 text-sm text-rose-300">{carryActionError}</p>}

      {draftConflict && (
        <div role="alert" className="border-y border-amber-700/60 py-3 text-sm text-amber-200">
          <p>訂單已更新或舊草稿缺少來源版本，未自動套用，以免覆蓋最新貨量。原草稿已保留。</p>
          <details className="mt-2">
            <summary className="cursor-pointer">查看原草稿</summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(draftConflict, null, 2)}</pre>
          </details>
          <button type="button" className="mt-2 border border-amber-700 px-3 py-2"
            onClick={() => {
              if (draftConflict.mode === 'priceAdjust') exitPriceAdjust();
              clearWorkDraft(WORK_DRAFT_IDS.ordersLineEdit);
              setDraftConflict(null);
            }}>
            捨棄舊草稿
          </button>
        </div>
      )}

      <section
        className="rounded-2xl border border-zinc-800/90 bg-zinc-900/40 p-3 sm:p-4 space-y-3"
        aria-label="訂單篩選"
      >
        <div className="orderTabs">{ORDER_FILTER_TAB_ORDER.map(t=><button type="button" key={t} aria-pressed={statusFilter===t} onClick={()=>setStatusFilter(t)}>{t==='所有訂單'?'未完成':t} <b>{stages.filter(v=>v===t).length}</b></button>)}</div>
        <div className="lookup"><label><FindIcon size={16}/><input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="搜尋店家、單號、商品、下單者" placeholder="搜尋店家、單號、商品、下單者"/></label><button type="button" aria-expanded={filterOpen} onClick={()=>showFilters(!filterOpen)}><OptionsIcon size={16}/>{filterOpen?'完成':'篩選'}</button></div>
        {(filterOpen||query.trim()||period!=="不限日期"||activeWeekdays.length>0||storeLabelFilter!=="all"||storeTypeFilter!=="all")&&<div className="scopeLine"><span>{period==='自訂'&&orderListPeriod.kind==='custom'?effectiveDateRange.from+' 至 '+effectiveDateRange.to:period} · {storeLabelFilter==='all'?'所有店家':storeLabelFilter}{activeWeekdays.length?' · 已選星期 '+activeWeekdays.length+' 天':''}</span><button type="button" onClick={reset}>重設</button></div>}
        {filterOpen&&<><div className="quickDates">{['不限日期','今日','昨日','明日','本週','上週','本月','上月','自訂'].map(k=><button type="button" key={k} aria-pressed={period===k} onClick={()=>choose(k)}>{k}</button>)}</div>

        <div
          className={cn(
            'grid grid-cols-1 gap-2',
            showStoreFilter ? 'sm:grid-cols-2' : 'sm:max-w-md',
          )}
        >
          <div className="min-w-0 rounded-xl border border-amber-900/30 bg-zinc-950/60 p-3 space-y-3">
            {period==='自訂'&&<DashboardMonthCustomRangePicker
              includeFutureDates
              value={orderListPeriod}
              onChange={handleOrderListPeriodChange}
              ariaLabel="訂單日期區間"
            />}
            <OrderWeekdayFilter
              value={activeWeekdays}
              onChange={setActiveWeekdays}
              className="border-zinc-800/80 bg-zinc-950/40 px-2 py-1"
            />
            {activeWeekdays.length > 0 ? (
              <button
                type="button"
                onClick={() => setActiveWeekdays([])}
                className="box-border min-h-9 w-full rounded-lg border border-zinc-600/70 bg-zinc-950/40 px-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500/60 hover:bg-zinc-800/90 hover:text-zinc-100"
              >
                清除星期篩選
              </button>
            ) : null}
          </div>

          {showStoreFilter && (
            <>
              {SHOW_ORDERS_STORE_TYPE_FILTER && (
                <div className="relative min-w-0">
                  <label htmlFor="orders-store-type-filter" className="sr-only">
                    店家類型
                  </label>
                  <Store
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                    aria-hidden
                  />
                  <select
                    id="orders-store-type-filter"
                    value={storeTypeFilter}
                    onChange={(e) => setStoreTypeFilter(e.target.value as StoreTypeFilter)}
                    className={cn(
                      ORDER_FILTER_SELECT_CLASS,
                      storeTypeFilter !== 'all' && 'border-amber-600/50 text-amber-300',
                    )}
                  >
                    {STORE_TYPE_TABS.map((tab) => (
                      <option key={tab.id} value={tab.id}>
                        {tab.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="relative min-w-0">
                <label htmlFor="orders-store-filter" className="sr-only">
                  指定店家
                </label>
                <Store
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                  aria-hidden
                />
                <select
                  id="orders-store-filter"
                  value={storeLabelFilter}
                  onChange={(e) => setStoreLabelFilter(e.target.value)}
                  disabled={visibleStoreOptions.length === 0}
                  className={cn(
                    ORDER_FILTER_SELECT_CLASS,
                    storeLabelFilter !== 'all' && 'border-amber-600/50 text-amber-300',
                  )}
                >
                  <option value="all">
                    {storeTypeFilter === 'all'
                      ? '所有店家'
                      : storeTypeFilter === 'hq'
                        ? '所有直營店'
                        : '所有加盟店'}
                  </option>
                  {visibleStoreOptions.map((s) => (
                    <option key={s.label} value={s.label}>
                      {s.label}（{s.count}）
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
        </>}
      </section>

      {(query.trim()||period!=="不限日期"||activeWeekdays.length>0||storeLabelFilter!=="all"||statusFilter!=="所有訂單")&&<p className="text-xs text-zinc-400">篩選只套用至列表，待出貨總和與總成列印仍包含所有待出貨訂單。</p>}
      <OpenStoreOrderSummaryPanel
        headquarters={isHeadquarters}
        summary={openStoreOrderSummary}
        printSlips={openStoreOrderPrintSlips}
      />

      {userRole!=='franchisee'&&openStoreOrderPrintSlips.length>0&&<CheckGoods slips={openStoreOrderPrintSlips} adjust={isHeadquarters?adjust:undefined}/>}
      <div className="listMode"><b>訂單列表 <small>{filteredOrders.length} 筆</small></b><div>{['精簡','詳細'].map((label,i)=><button type="button" key={label} aria-pressed={compact===(i===0)} onClick={()=>{layout(!i);localStorage.setItem('orderDensity',i?'detail':'compact')}}>{label}</button>)}</div></div>
      <div className="space-y-4">
        {filteredOrders.length === 0 && (
          <div className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/30 px-6 py-12 text-center text-sm text-zinc-500">
            {statusFilter === '已盤點'
              ? '沒有符合條件的已盤點訂單，請調整日期、訂單星期或店家條件。'
              : statusFilter === '已取消'
                ? '沒有符合條件的已取消訂單。'
                : '沒有符合條件的待出貨或已出貨（未盤點）訂單；若要查看已盤點訂單，請點「已盤點」。'}
          </div>
        )}
        {displayOrders.map((order) => {
          const raw = rawById.get(order.id);
          const isExpanded = expandedOrderId === order.id;
          const canEdit = canEditOrderInList(raw, userRole);
          const isPickingThis =
            canEdit && pickingOrderId === order.id && order.status !== '已取消';
          const isPriceAdjustThis =
            isHeadquarters &&
            priceAdjustOrderId === order.id &&
            (order.status === '待出貨' || order.status === '已完成');
          const expandedDetailLinesForTable =
            isExpanded && !isPickingThis && !isPriceAdjustThis
              ? expandedOrderDetail?.lines ?? null
              : null;
          const deductionBasisIds = raw ? normalizeProcurementDeductionBasisOrderIds(raw) : [];
          const orderRetailEstFooterTotal =
            showOrderProcurementSubtotalCol && expandedDetailLinesForTable
              ? expandedOrderDetail!.retailTotal
              : null;
          const orderDetailRetailEstFooterEmployee =
            hideOrderBatchPriceFromEmployee && expandedDetailLinesForTable
              ? expandedOrderDetail!.retailTotal
              : null;
          const printSlipLines =
            expandedDetailLinesForTable && !isPickingThis && !isPriceAdjustThis
              ? expandedOrderDetail!.printLines
              : [];
          const pickPersistLines =
            isPickingThis && raw ? buildPickingPersistLines(raw, pickingLines) : pickingLines;
          const pickKept = isPickingThis ? pickingLines.filter((l) => l.qty > 0) : [];
          const pickTotal = isPickingThis
            ? Math.round(
                pickingLines.reduce((s, l, idx) => {
                  if (l.qty <= 0) return s;
                  const qtyForAmount =
                    userRole === 'employee' ? l.qty : (pickPersistLines[idx]?.qty ?? l.qty);
                  return s + pickingLineUnitForDisplay(l, userRole, supplyRetailView) * qtyForAmount;
                }, 0) * 100,
              ) / 100
            : 0;
          const priceAdjKept = isPriceAdjustThis ? priceAdjustLines.filter((l) => l.qty > 0) : [];
          const priceAdjustTotal =
            isPriceAdjustThis
              ? Math.round(priceAdjKept.reduce((s, l) => s + l.unitPrice * l.qty, 0) * 100) / 100
              : 0;
          const pickCount = isPickingThis ? pickKept.reduce((s, l) => s + l.qty, 0) : 0;
          const orderLineCount = order.itemLines.reduce((s, l) => s + l.qty, 0);
          const orderEditLocked = isPickingThis || isPriceAdjustThis;
          const stallLocked = raw ? orderHasStallCountCompleted(raw) : false;
          const qtyColumnLabels = orderDetailQtyColumnLabels(deductionBasisIds.length > 0, stallLocked,
            Boolean(raw?.procurementAdditiveCarryBasisOrderIds?.length));
          const canApplyPostDeduct =
            Boolean(raw) &&
            canEdit &&
            !stallLocked &&
            order.status !== '已取消';

          return (
            <div
              key={order.id} data-stage={order.status}
              className={cn(
                'bg-zinc-900 border border-zinc-800 rounded-2xl transition-colors',
                isExpanded ? 'overflow-visible' : 'overflow-hidden',
              )}
            >
              {raw&&<button type="button" className={'orderTile '+(compact?'slim':'')} aria-expanded={isExpanded} aria-controls={isExpanded?"detail-"+order.id:undefined} onClick={e=>flip(order.id,e.currentTarget)}>
                <span className="identity"><strong>{order.franchisee}</strong><em>{order.status==='已取消'?'已取消':stallLocked?'已盤點':order.status==='已完成'?'已出貨 · 待盤點':'待出貨'}</em><NextIcon size={18}/></span>
                <span className="when">{formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(raw))} · {raw.lines.filter(l=>l.qty>0).length} 項</span>
                <span className="amounts">{!hideOrderBatchPriceFromEmployee&&<span>叫貨金額<b>{price(order.franchisee===HQ_STORE_LABEL?0:order.netPayableAmount)}</b></span>}{(!compact||hideOrderBatchPriceFromEmployee)&&<span>預估營業額<b>{price(order.estimatedAmount)}</b></span>}</span>
                {!compact&&<span className="who"><span>下單　{displayOrderCreatedByLabel(raw)} · {formatSlashDateTimeWithWeekdayFromIso(raw.createdAt)}</span><span>盤點　{raw.stallCountCompletedAt?displayOrderStallCountCompletedByLabel(raw):'尚未盤點'}</span><span>異動　{formatSlashDateTimeWithWeekdayFromIso(raw.updatedAt||raw.createdAt)}</span></span>}
              </button>}
              {isExpanded&&<div className="inlineOrder" id={'detail-'+order.id}>
              {userRole==='franchisee'&&order.status!=='已取消'&&!stallLocked&&expandedOrderDetail&&!isPickingThis&&<Receive id={order.id} lines={expandedOrderDetail.printLines} adjust={raw&&canAdjust(raw)?{...adjust,orders:[raw]}:undefined}/>}
              <QtyLog order={order.id}/><details className="orderMeta"><summary>訂單資料與金額明細</summary>
              {/* Order Header / Summary：左側＋金額可點展開；刪除鈕僅超級管理員，浮在右上角 */}
              <div
                className={cn(
                  'relative min-w-0 w-full p-4 sm:p-6 flex flex-col lg:flex-row lg:items-stretch gap-3 sm:gap-4'
                )}
                
              >
                <div className="flex min-w-0 w-full items-center gap-4 sm:gap-5 lg:min-w-0 lg:flex-1 lg:basis-0 lg:self-center">
                  <div className="hidden sm:flex w-12 h-12 rounded-full bg-zinc-800 items-center justify-center border border-zinc-700 flex-shrink-0">
                    <Package
                      size={24}
                      className={cn(
                        order.status === '待出貨' && 'text-amber-500',
                        order.status === '已完成' && 'text-emerald-500/90',
                        order.status === '已取消' && 'text-rose-500/80'
                      )}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3 mb-1 flex-wrap">
                      <h3 className="text-lg font-bold text-[#f5f2ed]">{order.franchisee}</h3>
                      <span className={cn(
                        "px-2.5 py-0.5 rounded text-xs font-medium border",
                        order.status === '待出貨' ? "bg-amber-600/10 text-amber-500 border-amber-600/20" :
                        order.status === '已取消' ? "bg-rose-600/10 text-rose-400 border-rose-600/20" :
                        "bg-emerald-600/10 text-emerald-400 border-emerald-600/20"
                      )}>
                        {orderStatusDisplayLabel(order.status)}
                      </span>
                      {raw && (
                        <StallCountOrderBadge
                          createdAtIso={raw.createdAt}
                          stallCountCompletedAt={raw.stallCountCompletedAt}
                        />
                      )}
                      {raw && !canEdit && userRole === 'employee' && (
                        <span className="px-2 py-0.5 rounded text-[0.625rem] font-medium border border-zinc-600 bg-zinc-800/50 text-zinc-400">
                          僅檢視
                        </span>
                      )}
                    </div>
                    <p
                      className="text-base sm:text-lg font-mono text-zinc-200 mb-1.5 mt-1 break-all leading-snug"
                      title={order.id}
                    >
                      訂單編號 {order.id}
                    </p>
                    <div className="text-sm text-zinc-500 min-w-0 max-w-full space-y-1 leading-relaxed">
                      {raw ? (
                        <>
                          <p className="break-words [overflow-wrap:anywhere] text-base sm:text-lg text-zinc-100 leading-tight">
                            訂單日期 {formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(raw))}
                          </p>
                          <p className="break-words [overflow-wrap:anywhere] text-xs sm:text-sm">
                            下單時間 {formatSlashDateTimeWithWeekdayFromIso(raw.createdAt)}
                          </p>
                          <div className="grid grid-cols-1 min-[430px]:grid-cols-2 gap-y-1 gap-x-3">
                            <p className="break-words [overflow-wrap:anywhere] text-sm">
                              下單者：{displayOrderCreatedByLabel(raw)}
                            </p>
                            <p className="break-words [overflow-wrap:anywhere] text-sm">
                              盤點者：{raw.stallCountCompletedAt
                                ? displayOrderStallCountCompletedByLabel(raw)
                                : '—'}
                            </p>
                            <p className="break-words [overflow-wrap:anywhere] text-sm min-[430px]:col-span-2">
                              最後異動：{displayOrderLastUpdatedByLabel(raw)}
                              <span className="text-zinc-600 tabular-nums text-[0.8em]">
                                {' '}
                                {formatSlashDateTimeWithWeekdayFromIso(raw.updatedAt || raw.createdAt)}
                              </span>
                            </p>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-zinc-600">—</p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex w-full min-w-0 shrink-0 flex-col lg:w-auto lg:flex-none lg:flex-row items-stretch lg:items-end justify-end gap-2 border-t lg:border-t-0 border-zinc-800 pt-3 lg:pt-0">
                  <div className="rounded-xl border border-zinc-800/80 bg-zinc-950 px-3 py-2.5 w-full min-w-0 lg:min-w-[21rem] lg:max-w-[26rem] lg:shrink-0">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[0.825rem] sm:text-[0.9rem] min-w-0">
                      <span className="text-zinc-500 leading-snug">叫貨金額</span>
                      <span className="text-zinc-200 text-right tabular-nums break-all self-center">
                        $ {Math.round(order.franchisee === HQ_STORE_LABEL ? 0 : order.netPayableAmount).toLocaleString()}
                      </span>
                      <span className="text-zinc-500 leading-snug">自備貨物金額</span>
                      <span className="text-zinc-300 text-right tabular-nums break-all self-center">
                        {order.selfSuppliedDeduction > 0
                          ? `$ ${Math.round(order.selfSuppliedDeduction).toLocaleString()}`
                          : '—'}
                      </span>
                      <span className="text-zinc-500">預估金額</span>
                      <span className="text-zinc-300 text-right tabular-nums break-all self-center">
                        {order.estimatedAmount == null ? '—' : `$ ${Math.round(order.estimatedAmount).toLocaleString()}`}
                      </span>
                      <span className="text-zinc-500">盤點後金額</span>
                      <span className="text-zinc-100 text-right tabular-nums break-all self-center">
                        {order.countedRevenueAmount == null ? '—' : `$ ${Math.round(order.countedRevenueAmount).toLocaleString()}`}
                      </span>
                    </div>
                    <div className="mt-2 pt-2 border-t border-zinc-800/80 flex items-end justify-between gap-3">
                      <span className="text-[0.825rem] sm:text-[0.9rem] text-zinc-400 leading-snug">實際金額</span>
                      <span className="text-[1.5rem] sm:text-[1.8rem] font-light text-amber-500 tabular-nums break-all text-right">
                        {order.actualIncomeAmount == null ? '—' : `$ ${Math.round(order.actualIncomeAmount).toLocaleString()}`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              </details>
              {isExpanded && (
                <div className="border-t border-zinc-800 bg-zinc-950 p-4 sm:p-6">
                  <div className="min-w-0 w-full max-w-full">
                    <div className="mb-3 w-full min-w-0 space-y-2.5">
                      <h4 className="text-sm font-medium text-zinc-500 uppercase tracking-widest">
                        訂單品項明細
                      </h4>
                      {(order.status === '待出貨' || order.status === '已完成') && canEdit && (
                        <div className="w-full min-w-0 flex flex-col gap-2">
                          {!isPickingThis && !isPriceAdjustThis && stallLocked && (
                            <p className="text-xs text-zinc-500 leading-snug">
                              已完成盤點押記，無法調整貨量（總部可用「更正批價」修正單價）
                            </p>
                          )}
                          <div className="w-full min-w-0 rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-2.5 sm:p-3">
                            <div className="grid w-full grid-cols-2 gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(7.25rem,1fr))]">
                              {!isPickingThis && !isPriceAdjustThis && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const dateLabel = raw ? formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(raw)) : undefined;
                                    const original = () => openOrderPrintSlip(order.franchisee, printSlipLines, dateLabel);
                                    if (isHeadquarters) printHQ([{storeLabel: order.franchisee, lines: printSlipLines, dateLabel}], fmtLineQty, original);
                                    else original();
                                  }}
                                  className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-600/80 bg-zinc-950/70 px-2 text-sm font-semibold text-zinc-100 transition-colors hover:border-amber-500/60 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <Printer size={16} aria-hidden />
                                  列印單據
                                </button>
                              )}
                              {!isPickingThis && !isPriceAdjustThis && !stallLocked && (
                                <button
                                  type="button"
                                  onClick={(e) => startPickingEdit(e, order.id)}
                                  className={Style.Action}
                                >
                                  調整貨量
                                </button>
                              )}
                              {!isPickingThis && !isPriceAdjustThis && canApplyPostDeduct && (
                                <button
                                  type="button"
                                  onClick={(e) => openPostDeductDialog(e, order.id)}
                                  className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-emerald-600/50 bg-emerald-600/15 px-2 text-sm font-semibold text-emerald-100 transition-colors hover:bg-emerald-600/25 hover:border-emerald-500/60 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  帶入／追加剩餘
                                </button>
                              )}
                              {!isPickingThis &&
                                !isPriceAdjustThis &&
                                deductionBasisIds.length > 0 && (
                                  <div className="col-span-2 sm:col-span-full rounded-lg border border-emerald-700/40 bg-emerald-950/30 p-2">
                                    <p className="mb-1 text-xs font-medium text-emerald-300/90">
                                      已帶入前次剩餘：{deductionBasisIds.length} 張
                                    </p>
                                    <p className="mb-2 text-[0.6875rem] leading-snug text-emerald-200/75">
                                      扣後叫貨＝實際需補貨量；原訂帶出量＝扣後叫貨＋已扣剩餘。
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {deductionBasisIds.map((basisId) => (
                                        <button
                                          key={basisId}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setCarryActionError(null);
                                            void (async () => {
                                              const res = await ordersApi.removeProcurementDeductionBasisFromOrder({
                                                orderId: order.id,
                                                basisOrderId: basisId,
                                              });
                                              if (res.ok) await syncOrders();
                                              else setCarryActionError('未能抽離：來源或訂單狀態已變更，請重新確認。');
                                            })().catch((error: unknown) => {
                                              setCarryActionError(error instanceof Error ? error.message : '抽離未完成，請確認資料後重試。');
                                            });
                                          }}
                                          disabled={stallLocked || orderEditLocked}
                                          className="inline-flex min-h-7 items-center rounded-md border border-emerald-700/50 bg-emerald-950/40 px-2 text-[0.6875rem] text-emerald-200 hover:bg-emerald-900/40 disabled:cursor-not-allowed disabled:opacity-40"
                                          title="抽離此張剩餘盤點單，並把扣掉的叫貨量與剩餘補回"
                                        >
                                          抽離 {basisId}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              {!isPickingThis &&
                                !isPriceAdjustThis &&
                                isHeadquarters &&
                                raw &&
                                (order.status === '待出貨' || order.status === '已完成') && (
                                  <button
                                    type="button"
                                    onClick={(e) => startPriceAdjust(e, order.id)}
                                    className={Style.Action}
                                  >
                                    更正批價
                                  </button>
                                )}
                              {order.status === '待出貨' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => openShipDialog(e, order.id)}
                                    disabled={orderEditLocked}
                                    title={orderEditLocked ? '請先儲存或放棄「調整貨量／更正批價」' : undefined}
                                    className={Style.Action}
                                  >
                                    標記出貨
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isHeadquarters) {
                                        setDeleteError(null);
                                        setDeleteModal({ id: order.id });
                                      }
                                      else setCancelModal({ id: order.id });
                                    }}
                                    disabled={orderEditLocked}
                                    title={orderEditLocked ? '請先儲存或放棄「調整貨量／更正批價」' : undefined}
                                    className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-rose-700/70 bg-rose-800/85 px-2 text-sm font-medium text-rose-50 transition-colors hover:bg-rose-700 hover:border-rose-600/80 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {isHeadquarters ? '刪除訂單' : '取消訂單'}
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRevertModal({ id: order.id });
                                    }}
                                    disabled={stallLocked || orderEditLocked}
                                    title={
                                      orderEditLocked
                                        ? '請先儲存或放棄「調整貨量／更正批價」'
                                        : stallLocked
                                          ? '此單已完成盤點押記，無法改回待出貨'
                                          : undefined
                                    }
                                    className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-zinc-700/90 bg-zinc-950/70 px-2 text-sm font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    改回待出貨
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isHeadquarters) {
                                        setDeleteError(null);
                                        setDeleteModal({ id: order.id });
                                      }
                                      else setCancelModal({ id: order.id });
                                    }}
                                    disabled={orderEditLocked}
                                    title={orderEditLocked ? '請先儲存或放棄「調整貨量／更正批價」' : undefined}
                                    className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-rose-700/70 bg-rose-800/85 px-2 text-sm font-medium text-rose-50 transition-colors hover:bg-rose-700 hover:border-rose-600/80 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {isHeadquarters ? '刪除訂單' : '取消訂單'}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {(isPickingThis || isPriceAdjustThis) && (
                      <div className="h-[5.75rem] shrink-0" aria-hidden />
                    )}

                    <div
                      className="bg-zinc-800/30 rounded-xl border border-zinc-800/50 sticky-detail-table-scroll-y w-full min-w-0"
                      data-nested-scroll="y"
                    >
                      <div className="sticky-detail-table-scroll-x min-w-0" data-nested-scroll="xy">
                      <table
                        className={cn(
                          'w-full border-separate border-spacing-0 text-left',
                          isPickingThis
                            ? 'orderQtyEdit table-auto min-w-[22rem] sm:min-w-[24rem]'
                            : isPriceAdjustThis
                              ? 'table-auto min-w-[24rem] sm:min-w-[30rem]'
                              : cn(
                                  'table-fixed',
                                  showOrderProcurementSubtotalCol
                                    ? 'min-w-[38rem] sm:min-w-[46rem] md:min-w-[54rem]'
                                    : 'min-w-[26rem] sm:min-w-[34rem] md:min-w-[38rem]',
                                ),
                        )}
                      >
                        <thead
                          className={cn(
                            ORDER_DETAIL_THEAD,
                            'text-zinc-400 text-[15.21px] sm:text-[1.14075rem] uppercase border-b border-zinc-700/50',
                          )}
                        >
                          <tr>
                            {isPickingThis ? (
                              <>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-3 sm:px-4 font-medium',
                                    ORDER_DETAIL_TH_TOP_LEFT,
                                  )}
                                >
                                  品項
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-2 sm:px-4 font-medium text-center whitespace-nowrap min-w-[11rem] w-[1%]',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                  title={
                                    deductionBasisIds.length > 0
                                      ? '請輸入工廠實際需要補貨的叫貨量；盤點帶出量會由叫貨量加上已扣剩餘重新計算'
                                      : undefined
                                  }
                                >
                                  叫貨數量
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-3 sm:px-4 font-medium text-right',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                >
                                  小計
                                </th>
                              </>
                            ) : isPriceAdjustThis ? (
                              <>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-3 sm:px-4 font-medium',
                                    ORDER_DETAIL_TH_TOP_LEFT,
                                  )}
                                >
                                  品項
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-2 sm:px-4 font-medium text-center whitespace-nowrap',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                >
                                  數量
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-2 sm:px-4 font-medium text-center whitespace-nowrap min-w-[7.5rem]',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                >
                                  批價（每份）
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-3 px-3 sm:px-4 font-medium text-right',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                >
                                  小計
                                </th>
                              </>
                            ) : (
                              <>
                                <th
                                  className={cn(
                                    'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium w-[14%] sm:w-[15.4%] md:w-[16.8%] md:min-w-[4.725rem]',
                                    ORDER_DETAIL_TH_TOP_LEFT,
                                  )}
                                >
                                  品項
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-center whitespace-nowrap',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                  title={
                                    deductionBasisIds.length > 0
                                      ? '扣後叫貨＝原訂帶出量扣除前次剩餘後，工廠實際需要補貨的數量'
                                      : undefined
                                  }
                                >
                                  {qtyColumnLabels.procurementQty}
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-center whitespace-nowrap',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                  title={
                                    deductionBasisIds.length > 0
                                      ? '已扣剩餘＝本訂單已從前次盤點剩餘扣掉並帶出的數量'
                                      : undefined
                                  }
                                >
                                  {qtyColumnLabels.carryRemain}
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-center whitespace-nowrap',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                  title={
                                    deductionBasisIds.length > 0 && !stallLocked
                                      ? '原訂帶出量＝加盟主原本輸入要帶出的總量'
                                      : undefined
                                  }
                                >
                                  {qtyColumnLabels.bringOut}
                                </th>
                                <th
                                  className={cn(
                                    'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-center whitespace-nowrap',
                                    ORDER_DETAIL_TH_TOP,
                                  )}
                                  title={
                                    hideOrderBatchPriceFromEmployee
                                      ? '帶出量（昨剩餘＋叫貨）若全以零售售完之預估金額'
                                      : undefined
                                  }
                                >
                                  {hideOrderBatchPriceFromEmployee ? '零售預估' : '批價'}
                                </th>
                                {showOrderProcurementSubtotalCol && (
                                  <>
                                    <th
                                      className={cn(
                                        'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-right whitespace-nowrap',
                                        ORDER_DETAIL_TH_TOP,
                                      )}
                                    >
                                      零售預估
                                    </th>
                                    <th
                                      className={cn(
                                        'py-2 sm:py-2.5 px-1.5 sm:px-2 font-medium text-right whitespace-nowrap',
                                        ORDER_DETAIL_TH_TOP,
                                      )}
                                    >
                                      叫貨金額小計
                                    </th>
                                  </>
                                )}
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/50 text-[16.731px] sm:text-[1.330875rem]">
                          {isPickingThis
                            ? pickingLines.map((line, idx) => {
                                const origQ = pickingOriginal[idx]?.qty ?? line.qty;
                                const persistLine = pickPersistLines[idx] ?? line;
                                const unitForRow = pickingLineUnitForDisplay(line, userRole, supplyRetailView);
                                const qtyForSubtotal =
                                  hideOrderBatchPriceFromEmployee ? line.qty : persistLine.qty;
                                const sub = Math.round(unitForRow * qtyForSubtotal * 100) / 100;
                                return (
                                  <PickingOrderLineRow key={line.productId + String(idx)}
                                    line={line} origQ={origQ} unitForRow={unitForRow} sub={sub} idx={idx}
                                    hideOrderBatchPriceFromEmployee={hideOrderBatchPriceFromEmployee}
                                    disabled={pickingPersistStatus === 'saving'}
                                    bumpPickingQty={bumpPickingQty} setPickingQtyInput={setPickingQtyInput}
                                  />
                                );
                              })
                            : isPriceAdjustThis
                              ? priceAdjustLines.map((line, idx) => {
                                  const q = roundProcurementQty(Number(line.qty) || 0);
                                  const sub = Math.round(line.unitPrice * q * 100) / 100;
                                  return (
                                    <tr key={line.productId + String(idx)} className="hover:bg-zinc-800/20">
                                      <td className="py-2.5 sm:py-3 px-3 sm:px-4 align-top">
                                        <div className="font-medium text-[#f5f2ed]">{line.name}</div>
                                        <div className="text-[1.14075rem] text-zinc-500">{line.unit}</div>
                                      </td>
                                      <td className="py-2.5 sm:py-3 px-2 sm:px-4 text-center tabular-nums text-zinc-300">
                                        <span className={Style.Wrap}>
                                          {fmtLineQty(q)}
                                          <LiangJinQtyHint
                                            liangQty={q}
                                            pieceUnit={line.unit}
                                            className="text-[15.21px] sm:text-[1.14075rem]"
                                          />
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3 px-2 sm:px-4 align-top">
                                        <input
                                          type="number"
                                          step="0.01"
                                          min={0}
                                          inputMode="decimal"
                                          value={line.unitPrice}
                                          disabled={priceAdjustSaving || draftConflict !== null}
                                          onClick={(e) => e.stopPropagation()}
                                          onFocus={(e) => e.target.select()}
                                          onChange={(e) => {
                                            if (priceAdjustSaveInFlightRef.current || draftConflict) return;
                                            const n = parseFloat(e.target.value);
                                            setPriceAdjustLines((prev) =>
                                              prev.map((l, i) =>
                                                i === idx
                                                  ? {
                                                      ...l,
                                                      unitPrice: Number.isFinite(n)
                                                        ? Math.round(
                                                            Math.max(0, Math.min(9_999_999, n)) * 100
                                                          ) / 100
                                                        : 0,
                                                    }
                                                  : l
                                              )
                                            );
                                          }}
                                          className="w-full min-w-[5rem] max-w-[9rem] text-center text-[1.330875rem] font-medium tabular-nums text-amber-200 bg-zinc-900/80 border border-zinc-600 rounded py-1.5 px-1 box-border"
                                          aria-label={`${line.name} 批價（每份）`}
                                        />
                                      </td>
                                      <td className="py-2.5 sm:py-3 px-3 sm:px-4 text-right tabular-nums text-zinc-200">
                                        $ {sub.toLocaleString(Format.Locale)}
                                      </td>
                                    </tr>
                                  );
                                })
                            : expandedDetailLinesForTable
                              ? expandedDetailLinesForTable.map((line, idx) => {
                                  const d = expandedOrderDetail!.metrics[idx];
                                  return (
                                    <tr key={line.productId + String(idx)} className="hover:bg-zinc-800/30">
                                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 align-top max-md:relative max-md:left-auto max-md:z-0 max-md:shadow-none md:sticky md:left-0 md:z-[2] bg-zinc-900 md:shadow-[8px_0_10px_-10px_rgba(0,0,0,0.85)] w-[14%] sm:w-[15.4%] md:w-[16.8%] md:min-w-[4.725rem]">
                                        <div className="font-medium text-[#f5f2ed] text-[16.731px] sm:text-[1.330875rem] leading-tight max-md:break-words sm:break-keep">
                                          {line.name}
                                        </div>
                                      </td>
                                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center tabular-nums text-amber-200/90">
                                        <span className={Style.Wrap}>
                                          {d.procurementQtyCellText}
                                          <LiangJinQtyHint
                                            liangQty={d.procurementQtyForHint}
                                            pieceUnit={line.unit}
                                            className="text-[15.21px] sm:text-[1.14075rem]"
                                          />
                                        </span>
                                      </td>
                                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center tabular-nums text-zinc-400">
                                        {d.carryRemainQty !== null ? (
                                          <span className={Style.Wrap}>
                                            {fmtLineQty(d.carryRemainQty)}
                                            <LiangJinQtyHint
                                              liangQty={d.carryRemainQty}
                                              pieceUnit={line.unit}
                                              className="text-[15.21px] sm:text-[1.14075rem]"
                                            />
                                          </span>
                                        ) : (
                                          '—'
                                        )}
                                      </td>
                                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center tabular-nums text-zinc-200">
                                        <span className={Style.Wrap}>
                                          {fmtLineQty(d.displayedBringOut)}
                                          <LiangJinQtyHint
                                            liangQty={d.displayedBringOut}
                                            pieceUnit={line.unit}
                                            className="text-[15.21px] sm:text-[1.14075rem]"
                                          />
                                        </span>
                                      </td>
                                      <td
                                        className={cn(
                                          'py-2 sm:py-2.5 px-1.5 sm:px-2 tabular-nums whitespace-nowrap',
                                          hideOrderBatchPriceFromEmployee
                                            ? 'text-right text-emerald-400/95'
                                            : 'text-center text-[#9a4f00] font-medium',
                                        )}
                                      >
                                        {hideOrderBatchPriceFromEmployee ? (
                                          <>$ {d.retailEstSub.toLocaleString(Format.Locale)}</>
                                        ) : (
                                          d.batchUnitPrice.toLocaleString(Format.Locale)
                                        )}
                                      </td>
                                      {showOrderProcurementSubtotalCol && (
                                        <>
                                          <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-right tabular-nums text-emerald-400/95 whitespace-nowrap">
                                            $ {d.retailEstSub.toLocaleString(Format.Locale)}
                                          </td>
                                          <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-right tabular-nums text-[#9a4f00] font-medium whitespace-nowrap">
                                            $ {d.orderSub.toLocaleString(Format.Locale)}
                                          </td>
                                        </>
                                      )}
                                    </tr>
                                  );
                                })
                              : null}
                        </tbody>
                        <tfoot className="bg-zinc-800/20 border-t border-zinc-700/50">
                          <tr>
                            {isPickingThis ? (
                              <>
                                <td
                                  colSpan={2}
                                  className="py-2.5 sm:py-4 px-3 sm:px-4 text-right text-[1.14075rem] sm:text-[1.330875rem] font-medium text-zinc-400"
                                >
                                  {hideOrderBatchPriceFromEmployee ? '零售預估合計' : '實出合計'}
                                </td>
                                <td
                                  className={cn(
                                    'py-2.5 sm:py-4 px-3 sm:px-4 text-right text-[1.521rem] sm:text-[1.711125rem] font-bold tabular-nums whitespace-nowrap',
                                    hideOrderBatchPriceFromEmployee
                                      ? 'text-emerald-400/95'
                                      : 'text-amber-500',
                                  )}
                                >
                                  $ {pickTotal.toLocaleString()}
                                </td>
                              </>
                            ) : isPriceAdjustThis ? (
                              <>
                                <td
                                  colSpan={3}
                                  className="py-2.5 sm:py-4 px-3 sm:px-4 text-right text-[1.14075rem] sm:text-[1.330875rem] font-medium text-zinc-400"
                                >
                                  批價更正後合計
                                </td>
                                <td className="py-2.5 sm:py-4 px-3 sm:px-4 text-right text-[1.521rem] sm:text-[1.711125rem] font-bold text-amber-500 tabular-nums whitespace-nowrap">
                                  $ {priceAdjustTotal.toLocaleString()}
                                </td>
                              </>
                            ) : (
                              <td
                                colSpan={showOrderProcurementSubtotalCol ? 7 : 5}
                                className="py-2.5 sm:py-4 px-3 sm:px-4"
                              >
                                <div className="flex flex-wrap items-baseline justify-start gap-x-4 gap-y-2 text-left">
                                  {showOrderProcurementSubtotalCol ? (
                                    <>
                                      <span className={Style.Label}>
                                        預估金額
                                      </span>
                                      <span className="text-[1.521rem] sm:text-[1.711125rem] font-bold tabular-nums text-emerald-400/95 whitespace-nowrap">
                                        $ {(orderRetailEstFooterTotal ?? 0).toLocaleString(Format.Locale)}
                                      </span>
                                      <span className={Style.Label}>
                                        叫貨金額
                                      </span>
                                      <span className="text-[1.521rem] sm:text-[1.711125rem] font-bold tabular-nums text-amber-500 whitespace-nowrap">
                                        $ {Math.round(order.amount).toLocaleString(Format.Locale)}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <span className={Style.Label}>
                                        {hideOrderBatchPriceFromEmployee ? '零售預估合計' : '預估金額'}
                                      </span>
                                      <span
                                        className={cn(
                                          'text-[1.521rem] sm:text-[1.711125rem] font-bold tabular-nums whitespace-nowrap',
                                          hideOrderBatchPriceFromEmployee
                                            ? 'text-emerald-400/95'
                                            : 'text-amber-500',
                                        )}
                                      >
                                        ${' '}
                                        {(hideOrderBatchPriceFromEmployee
                                          ? orderDetailRetailEstFooterEmployee ?? 0
                                          : order.amount
                                        ).toLocaleString(Format.Locale)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        </tfoot>
                      </table>
                      </div>
                    </div>
                  </div>

                </div>
              )}
              <button className="closeOrder" type="button" onClick={e=>{
                const tile=(e.currentTarget as HTMLButtonElement).closest('[data-stage]')?.querySelector<HTMLButtonElement>('.orderTile')
                if(tile)flip(order.id,tile,true)
              }}>收合 {order.franchisee} 明細 <NextIcon size={18}/></button>
              </div>}
            </div>
          );
        })}
      </div>

      {filteredOrders.length > 0 && totalPages > 1 ? (
        <nav
          className="flex flex-wrap items-center justify-center gap-2 sm:gap-3"
          aria-label="訂單列表分頁"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-10 px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-900/80 text-sm text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-zinc-600 hover:bg-zinc-800/90"
          >
            上一頁
          </button>
          <span className="text-sm text-zinc-400 tabular-nums px-1">
            第 {page} / {totalPages} 頁
            <span className="text-zinc-600 mx-1">·</span>
            共 {filteredOrders.length} 筆
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-10 px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-900/80 text-sm text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-zinc-600 hover:bg-zinc-800/90"
          >
            下一頁
          </button>
        </nav>
      ) : null}

      {pickingOrderId && pickingDockSummary && (
        <OrderEditActionBar
          error={pickingError}
          summary={`叫貨金額 $ ${pickingDockSummary.procurementTotal.toLocaleString()} · 零售預估 $ ${pickingDockSummary.retailEstimateTotal.toLocaleString()}`}
          saveLabel="儲存貨量"
          disabled={pickingPersistStatus === 'saving'}
          onSave={() => savePickingEdit(pickingOrderId)}
          onCancel={() => exitPickingEdit({ revertToOriginal: true })}
          statusHint={
            pickingPersistStatus === 'saving'
              ? '正在儲存貨量…'
              : pickingPersistStatus === 'dirty'
                ? '貨量尚未儲存，請按「儲存貨量」完成更新'
                : pickingPersistStatus === 'saved'
                  ? '貨量已儲存'
                  : '調整後請按「儲存貨量」'
          }
        />
      )}
      {priceAdjustOrderId && priceAdjustDockSummary && (
        <OrderEditActionBar
          error={priceAdjustError}
          summary={`批價更正後合計 $ ${priceAdjustDockSummary.total.toLocaleString()}`}
          saveLabel="儲存批價"
          disabled={priceAdjustSaving || draftConflict !== null}
          statusHint={priceAdjustSaving ? '正在儲存批價...' : undefined}
          onSave={() => savePriceAdjust(priceAdjustOrderId)}
          onCancel={() => exitPriceAdjust()}
        />
      )}

      {postDeductModal && postDeductModalOrder && (
        <div
          className={Style.Overlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-deduct-dialog-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !postDeductSaving) setPostDeductModal(null);
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-zinc-700 bg-zinc-900 p-5 sm:p-6 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id="post-deduct-dialog-title" className="text-lg font-semibold text-[#f5f2ed]">
              帶入／追加前次剩餘
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              訂單 <span className="font-mono text-zinc-300">{postDeductModalOrder.id}</span>{' '}
              工廠補貨量維持不變。已完成攤上盤點的訂單不能再修改。
            </p>

            <p className="mt-5 block text-sm font-medium text-zinc-300">
              可帶入的前次盤點訂單
            </p>
            <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-950">
              {postDeductBasisOptions.length === 0 ? (
                <p className="px-3 py-3 text-sm text-zinc-500">沒有可套用的前次盤點訂單</p>
              ) : (
                postDeductBasisOptions.map((o) => {
                  const checked = postDeductBasisIds.includes(o.id);
                  return (
                    <label
                      key={o.id}
                      className="flex cursor-pointer items-start gap-2 border-b border-zinc-800 px-3 py-2.5 text-sm text-zinc-100 last:border-b-0 hover:bg-zinc-900/70"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={postDeductSaving}
                        onChange={(e) => {
                          setPostDeductBasisIds((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, o.id]))
                              : prev.filter((id) => id !== o.id),
                          );
                          setPostDeductBasisId(e.target.checked ? o.id : '');
                        }}
                        className="mt-0.5 h-4 w-4 accent-amber-500"
                      />
                      <span className="min-w-0">
                        <span className="block">
                          {formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(o))} ・ {o.id}
                        </span>
                        <span className="block text-xs text-zinc-500">
                          {resolveOrderStoreLabel(o)} ・ {displayOrderCreatedByLabel(o)}
                        </span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <p className="mt-3 text-xs text-zinc-500 leading-relaxed">
              系統只列出在本訂單建立前已完成盤點的訂單，避免誤扣到未來或不同歸屬的剩餘量。
            </p>
            {postDeductError && (
              <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-sm text-rose-300" role="alert">
                {postDeductError}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPostDeductModal(null)}
                disabled={postDeductSaving}
                className="px-4 py-2.5 rounded-lg border border-zinc-600 text-zinc-300 hover:bg-zinc-800 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={applyPostDeductBasis}
                disabled={postDeductSaving || postDeductBasisOptions.length === 0 || postDeductBasisIds.length === 0}
                className="px-4 py-2.5 rounded-lg bg-amber-600 text-zinc-950 text-sm font-semibold hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {postDeductSaving ? '套用中…' : '確認帶入剩餘'}
              </button>
            </div>
          </div>
        </div>
      )}

      {shipModal && shipModalOrder && (
        <div
          className={Style.Overlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-dialog-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShipModal(null);
          }}
        >
          <div
            className={Style.Dialog}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id="ship-dialog-title" className="text-lg font-semibold text-[#f5f2ed]">
              標記為已出貨
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              即將把訂單 <span className="font-mono text-zinc-300">{shipModalOrder.id}</span> 自「待出貨」改為
              <span className="text-emerald-400/90">「已出貨」</span>。請先核對金額與品項。
            </p>
            <p className="mt-2 text-sm text-zinc-500">
              合計 <span className="text-amber-500/90 font-medium tabular-nums">$ {shipModalOrder.totalAmount.toLocaleString()}</span>
            </p>
            <p className="mt-2 text-xs text-zinc-500">確認後仍可在本頁以「改回待出貨」復原狀態。</p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShipModal(null)}
                className={Style.Cancel}
              >
                取消
              </button>
              <button
                type="button"
                onClick={applyShipped}
                disabled={statusSyncingOrderId === shipModal.id}
                className="px-4 py-2.5 rounded-lg bg-amber-600 text-zinc-950 text-sm font-semibold hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {statusSyncingOrderId === shipModal.id ? '同步中...' : '確認出貨'}
              </button>
            </div>
          </div>
        </div>
      )}

      {revertModal && revertModalOrder && (
        <div
          className={Style.Overlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="revert-dialog-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRevertModal(null);
          }}
        >
          <div
            className={Style.Dialog}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id="revert-dialog-title" className="text-lg font-semibold text-[#f5f2ed]">
              改回待出貨
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              訂單 <span className="font-mono text-zinc-300">{revertModalOrder.id}</span> 目前為「已出貨」。要改回
              <span className="text-amber-500/90">「待出貨」</span> 嗎？（可再次操作出貨流程）
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevertModal(null)}
                className={Style.Cancel}
              >
                取消
              </button>
              <button
                type="button"
                onClick={applyRevertPending}
                disabled={statusSyncingOrderId === revertModal.id}
                className="px-4 py-2.5 rounded-lg bg-amber-600 text-zinc-950 text-sm font-medium hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {statusSyncingOrderId === revertModal.id ? '同步中...' : '確認改回待出貨'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelModal && cancelModalOrder && (
        <div
          className={Style.Overlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-dialog-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCancelModal(null);
          }}
        >
          <div
            className={Style.Dialog}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id="cancel-dialog-title" className="text-lg font-semibold text-[#f5f2ed]">
              取消訂單
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              訂單 <span className="font-mono text-zinc-300">{cancelModalOrder.id}</span> 仍會保留在清單中，狀態將改為
              <span className="text-rose-400/90">「已取消」</span>。是否確認？
            </p>
            <p className="mt-2 text-sm text-zinc-500">
              合計 <span className="text-amber-500/90 font-medium tabular-nums">$ {cancelModalOrder.totalAmount.toLocaleString()}</span>
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelModal(null)}
                className={Style.Cancel}
              >
                關閉
              </button>
              <button
                type="button"
                onClick={applyCancelOrder}
                disabled={statusSyncingOrderId === cancelModal.id}
                className="px-4 py-2.5 rounded-lg bg-rose-600/90 text-white text-sm font-medium hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {statusSyncingOrderId === cancelModal.id ? '同步中...' : '確認取消'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div
          className={Style.Overlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-order-dialog-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setDeleteModal(null);
              setDeleteError(null);
            }
          }}
        >
          <div
            className={Style.Dialog}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id="delete-order-dialog-title" className="text-lg font-semibold text-[#f5f2ed]">
              永久刪除訂單
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              訂單 <span className="font-mono text-zinc-300">{deleteModal.id}</span> 將從本機完全移除；歷史訂單、銷售紀錄若出現同單也會一併刪除。此操作無法還原。是否確定？
            </p>
            {deleteModalOrder && (
              <p className="mt-2 text-sm text-zinc-500">
                合計{' '}
                <span className="text-amber-500/90 font-medium tabular-nums">
                  $ {deleteModalOrder.totalAmount.toLocaleString()}
                </span>
              </p>
            )}
            {deleteError && (
              <p className="mt-3 text-sm text-rose-400" role="alert">
                {deleteError}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteModal(null);
                  setDeleteError(null);
                }}
                className={Style.Cancel}
              >
                關閉
              </button>
              <button
                type="button"
                onClick={applyDeleteOrder}
                className="px-4 py-2.5 rounded-lg bg-rose-600/90 text-white text-sm font-medium hover:bg-rose-500"
              >
                永久刪除
              </button>
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
});

const enum Format {
  Locale = 'zh-TW',
}

const enum Style {
  Overlay = 'fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70',
  Wrap = 'inline-flex flex-wrap items-center justify-center gap-x-0.5',
  Dialog = 'w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-5 sm:p-6 shadow-2xl',
  Cancel = 'px-4 py-2.5 rounded-lg border border-zinc-600 text-zinc-300 hover:bg-zinc-800 text-sm font-medium',
  Action = 'inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-amber-600/50 bg-amber-600/20 px-2 text-sm font-semibold text-amber-100 transition-colors hover:bg-amber-600/30 hover:border-amber-500/55 disabled:cursor-not-allowed disabled:opacity-40',
  Label = 'text-[1.14075rem] sm:text-[1.330875rem] font-medium text-zinc-400 shrink-0',
}
