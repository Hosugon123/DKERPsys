import {Log as QtyLog} from '../QtyLog'
import {record as recordQty} from '../lib/qtyAudit'
import Thumb,{Manual} from '../Thumb'
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import {
  Boxes,
  CheckCircle2,
  PackagePlus,
  ClipboardList,
  ChevronDown,
  X,
  Minus,
  Plus,
  Wallet,
  Calculator,
} from 'lucide-react';
import type { UserRole } from './Orders';
import { DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT } from '../lib/appDataBundle';
import { AUTH_SESSION_CHANGED_EVENT } from '../lib/authSession';
import {
  estimatedRetailPerPackage,
  getSupplyItem,
  isConsumableItem,
  pricePerPackage,
  userRoleToSupplyRetailView,
} from '../lib/supplyCatalog';
import { useSupplyCatalogItems } from '../hooks/useSupplyCatalogItems';
import { useUnsavedWorkBlock } from '../hooks/useUnsavedWorkBlock';
import { usePersistWorkDraft, useRestoreWorkDraft } from '../hooks/useWorkDraft';
import { WORK_DRAFT_IDS, clearWorkDraft, getWorkDraftOwnerKey } from '../lib/workDraftStorage';
import {
  num,
  computeLine,
  formatStallLeftoverRate,
  aggregateStallKpis,
  isStallRemainEntryValid,
  parseMoneyInputForLedgerGap,
} from '../lib/stallMath';
import { clearEstimatedStallRemains, prepareStallCountSnapshot } from '../lib/stallCountPreparation';
import { hasManualStallCount, MANUAL_COUNT_ESTIMATION_ERROR } from '../lib/stallEstimationPolicy';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import {
  ymd,
  loadDay,
  stallDaySnapshotFingerprint,
  recomputeStallOutForStallYmdAndOrder,
  computeStallOutImportBreakdown,
  listUncountedCompletedProcurementOrdersForSession,
  type DaySnapshot,
} from '../lib/stallInventoryStorage';
import { orders as ordersApi, ledger as ledgerApi } from '../services/apiService';
import type { SalesRecordDaySnapshot } from '../lib/salesRecordStorage';
import { buildStallGapLedgerDraftInput } from '../lib/procurementLedgerDraft';
import { resolveOrderStallStorageScopeId } from '../lib/scopedStallDateKey';
import { cn } from '../lib/utils';
import { RemoteWritePendingError } from '../lib/remoteWritePendingError';
import { StallCountOrderBadge } from '../components/StallCountOrderBadge';
import { LiangJinQtyHint } from '../components/LiangJinQtyHint';
import {
  formatSlashDateTimeFromIso,
  formatSlashYmdWithWeekdayFromYmd,
  formatTimeHmFromIso,
  ymdDashToSlash,
} from '../lib/dateDisplay';
import {
  displayOrderCreatedByLabel,
  displayOrderStallCountCompletedByLabel,
  effectiveOrderDateYmd,
} from '../lib/orderHistoryStorage';
import { resolveOrderStoreLabel } from '../lib/orderStoreLabel';

function money(n: number) {
  return n.toLocaleString('zh-TW', { maximumFractionDigits: 1 });
}

/** 數量欄旁按鈕不搶焦點；避免虛擬鍵盤收起（touch + pointer／mouse）。 */
function preventAdjacentInputBlurActivate(e: SyntheticEvent<Element>) {
  e.preventDefault();
}

/** 叫貨單內部狀態「已完成」在攤上盤點語境顯示為「已出貨」 */
function procurementStatusDisplay(s: '待出貨' | '已完成' | '已取消') {
  return s === '已完成' ? '已出貨' : s;
}

/** ±1 步進後寫入字串，不低於 0；供盤點帶出／剩餘微調。 */
function formatStallBumpedValue(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (Number.isInteger(n)) return String(n);
  const t = n.toFixed(4).replace(/\.?0+$/, '');
  return t === '' ? '0' : t;
}

/** 盤點表數量步進：固定高度，避免 table 列等高把輸入框垂直拉長變形 */
const STALL_QTY_STEP_BTN =
  'inline-flex shrink-0 items-center justify-center h-9 w-9 rounded border border-zinc-600 text-amber-500 leading-normal hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed';
const STALL_QTY_STEP_INPUT =
  'shrink-0 h-9 w-10 sm:w-12 box-border rounded border border-zinc-700 bg-zinc-900/80 px-1 text-center text-sm font-mono tabular-nums leading-normal';
const STALL_QTY_ROW = 'inline-flex items-center justify-center gap-0.5 flex-nowrap';

type StallInventoryWorkDraft = {
  /** 盤點營業日（與所選訂單 orderDateYmd 一致） */
  basisYmd?: string;
  /** @deprecated 舊草稿欄位，相容還原 */
  dateStr?: string;
  viewOrderId: string;
  snap: DaySnapshot;
};

export default function StallInventory({ userRole }: { userRole: UserRole }) {
  const supplyItems = useSupplyCatalogItems(userRole);
  const supplyRetailView = userRoleToSupplyRetailView(userRole);
  const restoredStall = useRestoreWorkDraft<StallInventoryWorkDraft>(WORK_DRAFT_IDS.stallInventory);
  const [draftOwner] = useState(getWorkDraftOwnerKey);
  const stallSubmitInFlightRef = useRef(false);
  const [dateStr, setDateStr] = useState(() => ymd(new Date()));
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());
  const [snap, setSnap] = useState<DaySnapshot>(() => {
    if (restoredStall?.snap) {
      return restoredStall.snap;
    }
    return loadDay(ymd(new Date()));
  });
  const [saveFlash, setSaveFlash] = useState(false);
  const [stallListTick, setStallListTick] = useState(0);
  const [recomputeMsg, setRecomputeMsg] = useState<string | null>(null);
  const [stallCountConfirmOpen, setStallCountConfirmOpen] = useState(false);
  const [stallCountSubmitting, setStallCountSubmitting] = useState(false);
  /** 盤點落差可選同步至流水帳 */
  const [syncGapToLedger, setSyncGapToLedger] = useState(false);
  const [approved,setApproved]=useState('')
  const [preview,setPreview]=useState<{snapshot:DaySnapshot,key:string}|null>(null)
  const estimateModal=useRef<HTMLDialogElement>(null)
  useEffect(()=>{if(preview)estimateModal.current?.showModal()},[preview])
  /** 本場盤點鎖定之單一叫貨單：植入帶出、盤點完成押記皆針對此單。 */
  const [viewOrderId, setViewOrderId] = useState(() => restoredStall?.viewOrderId ?? '');
  const skipNextDayLoadRef = useRef(Boolean(restoredStall?.snap));
  /** 訂單摘要＋帶出試算表預設收合，避免清單過長 */
  const [stallOrderDetailOpen, setStallOrderDetailOpen] = useState(false);
  const stallBaselineRef = useRef('');
  useEffect(() => {
    const refreshClock = () => {
      const now = new Date();
      setNowIso(now.toISOString());
      setDateStr(ymd(now));
    };
    refreshClock();
    const t = window.setInterval(refreshClock, 60_000);
    return () => window.clearInterval(t);
  }, []);

  /** 供選單：盤點日起往前提煉內多店多單，依單一筆一盤 */
  const ordersInWindow = useMemo(
    () => listUncountedCompletedProcurementOrdersForSession(),
    [stallListTick],
  );

  useEffect(() => {
    if (ordersInWindow.length === 0) {
      setViewOrderId('');
      return;
    }
    setViewOrderId((prev) => {
      if (prev && ordersInWindow.some((o) => o.id === prev)) return prev;
      return ordersInWindow[0]!.id;
    });
  }, [ordersInWindow]);

  const viewOrder = useMemo(
    () => ordersInWindow.find((o) => o.id === viewOrderId) ?? null,
    [ordersInWindow, viewOrderId],
  );

  /** 盤點營業日：有選訂單時以訂單歸屬日為準，避免畫面（今日）與儲存日分裂。 */
  const stallBasisYmd = useMemo(
    () => (viewOrder ? effectiveOrderDateYmd(viewOrder) : dateStr),
    [viewOrder, dateStr],
  );
  const stallScopeId = useMemo(
    () => (viewOrder ? resolveOrderStallStorageScopeId(viewOrder) : undefined),
    [viewOrder],
  );

  useEffect(() => {
    if (skipNextDayLoadRef.current) {
      skipNextDayLoadRef.current = false;
      stallBaselineRef.current = stallDaySnapshotFingerprint(loadDay(stallBasisYmd, stallScopeId));
      return;
    }
    const day = loadDay(stallBasisYmd, stallScopeId);
    stallBaselineRef.current = stallDaySnapshotFingerprint(day);
    setSnap(day);
  }, [stallBasisYmd, stallScopeId, viewOrderId]);

  useEffect(() => {
    setApproved('');setPreview(null);
  }, [viewOrderId, stallBasisYmd, stallScopeId]);

  const stallDirty = useMemo(
    () => stallDaySnapshotFingerprint(snap) !== stallBaselineRef.current,
    [snap],
  );
  useUnsavedWorkBlock(WORK_DRAFT_IDS.stallInventory, stallDirty, '攤上盤點');

  usePersistWorkDraft(
    WORK_DRAFT_IDS.stallInventory,
    { basisYmd: stallBasisYmd, viewOrderId, snap },
    stallDirty, 0,
  );

  useEffect(() => {
    if (!stallCountConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (stallSubmitInFlightRef.current) return;
      if (e.key === 'Escape') setStallCountConfirmOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stallCountConfirmOpen]);

  useEffect(() => {
    const on = () => {
      setStallListTick((n) => n + 1);
      setSnap((prev) => {
        if (stallDaySnapshotFingerprint(prev) !== stallBaselineRef.current) return prev;
        const day = loadDay(stallBasisYmd, stallScopeId);
        stallBaselineRef.current = stallDaySnapshotFingerprint(day);
        return day;
      });
    };
    window.addEventListener('stallInventoryUpdated', on);
    window.addEventListener('salesRecordUpdated', on);
    window.addEventListener('orderHistoryUpdated', on);
    window.addEventListener('franchiseManagementOrdersUpdated', on);
    window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, on);
    window.addEventListener('supplyCatalogUpdated', on);
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, on);
    return () => {
      window.removeEventListener('stallInventoryUpdated', on);
      window.removeEventListener('salesRecordUpdated', on);
      window.removeEventListener('orderHistoryUpdated', on);
      window.removeEventListener('franchiseManagementOrdersUpdated', on);
      window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, on);
      window.removeEventListener('supplyCatalogUpdated', on);
      window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, on);
    };
  }, [stallBasisYmd, stallScopeId]);

  const setLine = useCallback(
    (id: string, key: 'out' | 'remain', value: string) => {
      setSnap((prev) => ({
        ...prev,
        lines: {
          ...prev.lines,
          [id]: { ...prev.lines[id], [key]: value, ...(key === 'remain' ? { soldAt:undefined, remainSource: 'counted' as const } : {}) },
        },
      }));
    },
    []
  );

  const bumpLine = useCallback((id: string, key: 'out' | 'remain', delta: number) => {
    setSnap((prev) => {
      const cur = prev.lines[id]?.[key] ?? '';
      const n = num(String(cur));
      const next = Math.max(0, n + delta);
      return {
        ...prev,
        lines: {
          ...prev.lines,
          [id]: { ...prev.lines[id], [key]: formatStallBumpedValue(next), ...(key === 'remain' ? { remainSource: 'counted' as const } : {}) },
        },
      };
    });
  }, []);

  /** 盤點畫面不顯示分類「消耗品」，採買用耗材請在批貨與下單；資料仍併入同一庫，叫貨扣庫不變 */
  const stallDisplayItems = useMemo(
    () => supplyItems.filter((i) => !isConsumableItem(i)),
    [supplyItems]
  );

  const { retail: dayKpi } = useMemo(
    () =>
      aggregateStallKpis(
        stallDisplayItems.map((i) => i.id),
        (id) => snap.lines[id] ?? { out: '', remain: '' },
        (id) => getSupplyItem(id, supplyRetailView),
        { unitBasis: 'retail' }
      ),
    [snap.lines, stallDisplayItems, supplyRetailView]
  );

  const debouncedActualRevenue = useDebouncedValue(snap.actualRevenue, 600, true);
  const actualForGap = parseMoneyInputForLedgerGap(debouncedActualRevenue);
  const ledgerGap = actualForGap === null ? null : actualForGap - dayKpi.shouldRevenue;

  useEffect(() => {
    setStallOrderDetailOpen(false);
  }, [viewOrderId]);

  /** 所選訂單 × 盤點日：參考剩餘（扣庫單據或前一日）＋本單叫貨＝實際帶出（與「植入訂單」一致） */
  const importBreakdown = useMemo(() => {
    if (!viewOrderId) return null;
    return computeStallOutImportBreakdown(stallBasisYmd, viewOrderId);
  }, [stallBasisYmd, viewOrderId, stallListTick]);

  const formatStallCountStamp = (iso: string) => formatSlashDateTimeFromIso(iso) || iso;

  const formatQtyCell = (n: number) =>
    Number.isInteger(n) ? String(n) : n.toLocaleString('zh-TW', { maximumFractionDigits: 3 });

  const rows = useMemo(
    () =>
      stallDisplayItems.map((item) => {
        const line = snap.lines[item.id] ?? { out: '', remain: '' };
        const c = computeLine(line.out, line.remain, item, { unitBasis: 'retail' });
        return { item, c, line };
      }),
    [snap.lines, stallDisplayItems, supplyRetailView]
  );

  const [manual,setManual]=useState(false)
  const estimatedRows = rows.filter(row => row.line.remainSource === 'estimated');
  const signature=(day:DaySnapshot)=>JSON.stringify([viewOrderId,stallBasisYmd,stallScopeId,day.actualRevenue,day.lines])
  const allowRevenueEstimation=estimatedRows.length>0&&approved===signature(snap)
  const prepareCurrentSnapshot = (estimate=allowRevenueEstimation) => {
    if(!estimate&&estimatedRows.length)return {ok:false as const,error:'估算尚未確認或資料有變動，請重新預覽或撤銷估算。'}
    return prepareStallCountSnapshot(snap,stallDisplayItems.map(item=>item.id),id=>getSupplyItem(id,supplyRetailView),estimate)
  }
  /** 通過欄位檢查後才開啟「確認盤點完成」彈窗 */
  const requestInventoryComplete = () => {
    if (!viewOrderId) {
      setRecomputeMsg('請先從清單選一筆要盤點的訂單，盤點完成時會一併在該單壓上盤點日與時間。');
      setTimeout(() => setRecomputeMsg(null), 6000);
      return;
    }
    const prepared = prepareCurrentSnapshot();
    if (prepared.ok === false) {
      setRecomputeMsg(prepared.error);
      window.alert(prepared.error);
      return;
    }
    const missingRemainNames: string[] = [];
    for (const item of stallDisplayItems) {
      const line = prepared.snapshot.lines[item.id];
      const raw = line?.remain;
      if (!isStallRemainEntryValid(raw) || num(raw) > num(line?.out)) missingRemainNames.push(item.name);
    }
    if (missingRemainNames.length > 0) {
      const n = missingRemainNames.length;
      const list =
        n <= 6
          ? missingRemainNames.join('、')
          : `${missingRemainNames.slice(0, 6).join('、')} 等共 ${n} 項`;
      window.alert(
        `「剩餘貨量」尚有未正確填寫：${list}\n\n` +
          '請補齊每一列；剩餘須介於 0 與帶出量之間，已售完請填 0。'
      );
      return;
    }
    setSnap(prepared.snapshot);

    setStallCountConfirmOpen(true);
  };

  /** 彈窗按「確定」後寫入：訂單押記、攤上日、銷售紀錄（歷史訂單才會顯示已盤點） */
  const commitInventoryComplete = () => {
    if (!viewOrderId || stallSubmitInFlightRef.current || getWorkDraftOwnerKey() !== draftOwner) return;
    const submitOwner = draftOwner;
    const prepared = prepareCurrentSnapshot();
    if (prepared.ok === false) {
      setRecomputeMsg(prepared.error);
      window.alert(prepared.error);
      setStallCountConfirmOpen(false);
      return;
    }
    const hasEstimates = stallDisplayItems.some(item => prepared.snapshot.lines[item.id]?.remainSource === 'estimated');
    if (hasEstimates && !allowRevenueEstimation) {
      setRecomputeMsg('請先核對估算品項，並確認以估算數量送出。');
      return;
    }
    const lines: DaySnapshot['lines'] = { ...prepared.snapshot.lines };
    for (const it of supplyItems) {
      if (!lines[it.id]) lines[it.id] = { out: '', remain: '' };
    }
    const next: DaySnapshot = { ...prepared.snapshot, lines };
    const completedAt = new Date().toISOString();
    const stampBasisYmd = stallBasisYmd;
    const recordLinesFromStamp: DaySnapshot['lines'] = { ...next.lines };
    for (const it of supplyItems) {
      if (isConsumableItem(it)) delete recordLinesFromStamp[it.id];
    }
    const recordSnapAligned: SalesRecordDaySnapshot = {
      lines: recordLinesFromStamp,
      actualRevenue: next.actualRevenue,
      updatedAt: completedAt,
      revenueGapAmount: (next.revenueGapAmount ?? '').trim(),
      revenueGapReason: (next.revenueGapReason ?? '').trim(),
      frozenRetailUnitPriceByItem: Object.fromEntries(
        stallDisplayItems.map((it) => [it.id, estimatedRetailPerPackage(it)]),
      ),
      frozenWholesaleUnitPriceByItem: Object.fromEntries(
        stallDisplayItems.map((it) => [it.id, pricePerPackage(it)]),
      ),
    };
    const dayToSave: DaySnapshot = {
      ...next,
      updatedAt: completedAt,
    };
    const stallScopeId = viewOrder ? resolveOrderStallStorageScopeId(viewOrder) : undefined;
    const gapDraft = syncGapToLedger
      ? buildStallGapLedgerDraftInput({
          gapAmount: num(next.revenueGapAmount ?? ''),
          gapReason: (next.revenueGapReason ?? '').trim(),
          basisYmd: stampBasisYmd,
          orderId: viewOrderId,
        })
      : null;

    stallSubmitInFlightRef.current = true;
    setStallCountSubmitting(true);
    void (async () => {
      try {
        let pendingSync = false;
        const res = await ordersApi.commitStallInventoryComplete({
          orderId: viewOrderId,
          basisYmd: stampBasisYmd,
          completedAt,
          recordSnap: recordSnapAligned,
          stallDaySnap: dayToSave,
          allowRevenueEstimation: allowRevenueEstimation && hasEstimates,
          scopeId: stallScopeId,
        }).catch((error: unknown) => {
          if (error instanceof RemoteWritePendingError && error.localResult &&
              typeof error.localResult === 'object' && 'ok' in error.localResult && error.localResult.ok === true) {
            pendingSync = true;
            return error.localResult as { ok: true };
          }
          throw error;
        });
        if (res.ok === false) {
          if (getWorkDraftOwnerKey() !== submitOwner) return;
          const msg =
            res.reason === 'manual_count_estimation_conflict'
              ? MANUAL_COUNT_ESTIMATION_ERROR
              : res.reason === 'estimate_not_authorized'
              ? '估算尚未確認，不可送出估算數量。請改填實盤數量後重試。'
              : res.reason === 'order_not_found'
              ? '找不到訂單，可能已被刪除或同步覆蓋。請重新選擇訂單後再試。'
              : res.reason === 'persist_mismatch'
                ? '盤點資料驗證不一致，已還原此次寫入。請保留輸入內容並聯絡管理員確認。'
                : '寫入訂單押記失敗（無權限或訂單不存在）。請確認訂單仍在本機。';
          setRecomputeMsg(msg);
          if (res.reason === 'manual_count_estimation_conflict') window.alert(msg);
          setTimeout(() => setRecomputeMsg(null), 8000);
          return;
        }
        clearWorkDraft(WORK_DRAFT_IDS.stallInventory, submitOwner);
        // The commit may outlive logout; never start a new-account ledger write.
        if (getWorkDraftOwnerKey() !== submitOwner) return;
        let ledgerSyncFailed = false;
        if (gapDraft) {
          try {
            await ledgerApi.append(gapDraft);
          } catch {
            ledgerSyncFailed = true;
          }
        }
        if (getWorkDraftOwnerKey() !== submitOwner) return;
        setSyncGapToLedger(false);
        setApproved('');setPreview(null);
        setStallListTick((n) => n + 1);
        stallBaselineRef.current = stallDaySnapshotFingerprint(dayToSave);
        if (!pendingSync) {
          setSaveFlash(true);
          setTimeout(() => setSaveFlash(false), 2500);
        }
        setStallCountConfirmOpen(false);
        if (pendingSync) {
          setRecomputeMsg(`盤點已儲存在此裝置，但尚未完成雲端同步，系統會重試。請勿重複盤點或清除網站資料。${ledgerSyncFailed ? '落差流水帳未寫入，請確認後補登。' : ''}`);
        } else if (ledgerSyncFailed) {
          setRecomputeMsg('盤點已完成，但落差同步至流水帳失敗；請稍後手動補登流水帳。');
          setTimeout(() => setRecomputeMsg(null), 8000);
        }
      } catch {
        if (getWorkDraftOwnerKey() !== submitOwner) return;
        setRecomputeMsg('盤點送出失敗（網路或同步錯誤）。請稍後再試；輸入資料已保留在本機。');
        setTimeout(() => setRecomputeMsg(null), 8000);
      } finally {
        stallSubmitInFlightRef.current = false;
        setStallCountSubmitting(false);
      }
    })();
  };

  const onImportFromOrders = () => {
    if (!viewOrderId) {
      setRecomputeMsg('請先從清單選一筆叫貨訂單，再按「植入訂單」帶入帶出。');
      return;
    }
    const next = recomputeStallOutForStallYmdAndOrder(stallBasisYmd, viewOrderId, snap, {
      clearRemain: true,
      persist: false,
    });
    setSnap(next);
      setRecomputeMsg('已帶入。剩餘貨量請逐格填寫。');
      setTimeout(() => setRecomputeMsg(null), 5000);
  };

  const manualCount=hasManualStallCount(snap.lines)
  const revenue=parseMoneyInputForLedgerGap(snap.actualRevenue)
  const blockEstimate=manualCount?'已手動盤點，包含售完項目，不能混用估算。':
    !viewOrder||dayKpi.estTotal<=0?'請先帶入訂單貨量。':
    !snap.actualRevenue?.trim()||revenue===null||!Number.isFinite(revenue)||revenue<0?'請先輸入有效的實收現金。':
    revenue>dayKpi.estTotal?'實收超過預估帶出金額，請先核對。':''
  function previewEstimate(){
    if(blockEstimate)return
    const p=prepareCurrentSnapshot(true)
    if(p.ok===false){window.alert(p.error);return}
    setPreview({snapshot:p.snapshot,key:signature(snap)})
  }
  function applyEstimate(){
    if(!preview||blockEstimate||preview.key!==signature(snap)){setPreview(null);return}
    setApproved(signature(preview.snapshot))
    setSnap(preview.snapshot)
    setPreview(null)
  }
  const [thumb,openThumb]=useState(false)
  const carried=rows.filter(r=>r.c.out>0)
  const done=carried.filter(r=>!r.c.remainUnfilled).length
  const left=carried.length-done
  const filled=carried.length>0&&left===0
  function beginCount(){
    if(!viewOrder)return
    if(!carried.length)onImportFromOrders()
    openThumb(true)
  }
  function countSave(ids:string[],remain:string,soldAt?:string){
    setSnap(p=>{
      const lines={...p.lines}
      for(const id of ids)lines[id]={...lines[id],remain,remainSource:'counted',...{soldAt:soldAt||undefined}}
      return {...p,lines}
    })
  }
  function review(){
    countSave(rows.filter(x=>x.c.out===0&&x.c.remainUnfilled).map(x=>x.item.id),'0')
    openThumb(false)
    requestAnimationFrame(()=>document.getElementById('stallRevenue')?.scrollIntoView({block:'center'}))
  }
  return (
    <fieldset disabled={stallCountSubmitting} className="countHome min-w-0 border-0 p-0"
      onClickCapture={(e) => {
        if (stallSubmitInFlightRef.current) { e.preventDefault(); e.stopPropagation(); }
      }}
      onChangeCapture={(e) => {
        if (stallSubmitInFlightRef.current) e.stopPropagation();
      }}>
      {thumb&&viewOrder&&rows.some(x=>x.c.out>0)&&<Thumb key={viewOrder.id} rows={rows} label={resolveOrderStoreLabel(viewOrder)+' · '+stallBasisYmd.slice(5)} close={()=>openThumb(false)} review={review} save={countSave}/>}
      <div className="homeTitle"><h2><Boxes size={23}/> 攤上盤點</h2><small>{formatSlashDateTimeFromIso(nowIso).split(' ').pop()}</small></div>
      {(saveFlash||snap.lastSavedByName)&&<p>{saveFlash?'已寫入。':'最近存檔：'+snap.lastSavedByName}</p>}
      <div className="homeCard sourceCard" role="region" aria-label="帶出依據之叫貨訂單">
        <div className="homeRow"><h3><i>1</i>選擇訂單</h3>
        <button type="button" className="reloadOut" disabled={!viewOrder} data-action="import-order" onClick={()=>{
          if(!done||confirm('重新帶入會清除已盤數量。確定繼續？'))onImportFromOrders()
        }}>{carried.length?'重新帶入':'帶入貨量'}</button></div>
        {recomputeMsg && <p className="text-sm text-amber-200/90 mt-3">{recomputeMsg}</p>}
        {ordersInWindow.length === 0 ? (
          <p className="text-sm text-zinc-500 mt-3">
            此期間內沒有「已出貨」之叫貨單。請在訂單管理完成出貨後再於此盤點，或把盤點日改到有已出貨單的區間。
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            <label className="block w-full text-xs text-zinc-500">
              <span className="sr-only">選擇盤點訂單</span>
              <div className="relative mt-1.5 w-full">
                <ChevronDown
                  size={18}
                  className="pointer-events-none absolute right-3 top-1/2 z-[1] -translate-y-1/2 text-zinc-500"
                  aria-hidden
                />
                <select
                  value={viewOrderId}
                  onChange={(e) => {if(!stallDirty||confirm('切換訂單會放棄本頁未送出的變更，確定切換？'))setViewOrderId(e.target.value)}}
                  className="w-full max-w-none cursor-pointer appearance-none rounded-lg border border-zinc-700 bg-zinc-950/80 py-2 pl-3 pr-10 text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-amber-800/50 box-border"
                >
                  {ordersInWindow.map((o) => (
                    <option key={o.id} value={o.id}>
                      {resolveOrderStoreLabel(o)} · {effectiveOrderDateYmd(o).slice(5)} · #{o.id.slice(-6)} ·
                      建單 {displayOrderCreatedByLabel(o)} ·
                      單號 {o.id} ·
                      {procurementStatusDisplay(o.status)}／{o.stallCountCompletedAt ? '已盤點' : '未盤點'}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            {viewOrder && (
              <div className="w-full rounded-lg border border-zinc-800/80 bg-zinc-950/40 overflow-hidden box-border">
                <button
                  type="button"
                  onClick={() => setStallOrderDetailOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-zinc-900/50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-800/50"
                  aria-expanded={stallOrderDetailOpen}
                  aria-controls="stall-order-detail-panel"
                  aria-label={stallOrderDetailOpen ? '收合訂單明細' : '展開訂單明細'}
                >
                  <p className="text-sm text-zinc-200">訂單明細</p>
                  <ChevronDown
                    size={18}
                    className={cn(
                      'shrink-0 text-zinc-500 transition-transform self-center',
                      stallOrderDetailOpen && 'rotate-180'
                    )}
                    aria-hidden
                  />
                </button>
                <div
                  id="stall-order-detail-panel"
                  className={cn(!stallOrderDetailOpen && 'hidden')}
                >
                  <div className="px-3 pb-2.5 pt-0 text-sm text-zinc-300 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 border-t border-zinc-800/60">
                    <div className="min-w-0 pt-2">
                      <p className="font-mono text-xs text-zinc-400 truncate" title={viewOrder.id}>
                        {viewOrder.id}
                        {ordersInWindow.length === 1 && (
                          <span className="ml-1.5 text-zinc-500 font-sans">（期間內一筆）</span>
                        )}
                      </p>
                      <p className="text-zinc-500 text-xs mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <span>
                          訂單日 {formatSlashYmdWithWeekdayFromYmd(effectiveOrderDateYmd(viewOrder))} ・ 下單{' '}
                          {formatTimeHmFromIso(viewOrder.createdAt)}
                        </span>
                        <span aria-hidden>·</span>
                        <span
                          className={cn(
                            'font-medium',
                            viewOrder.status === '待出貨' ? 'text-amber-400' : 'text-emerald-500/90'
                          )}
                        >
                          {procurementStatusDisplay(viewOrder.status)}
                        </span>
                        <StallCountOrderBadge
                          createdAtIso={viewOrder.createdAt}
                          stallCountCompletedAt={viewOrder.stallCountCompletedAt}
                        />
                        <span>· {resolveOrderStoreLabel(viewOrder)}</span>
                      </p>
                      <p className="text-[0.6875rem] text-zinc-500 mt-1">
                        建單者：{displayOrderCreatedByLabel(viewOrder)}
                      </p>
                      {viewOrder.stallCountCompletedAt && viewOrder.stallCountBasisYmd && (
                        <p className="text-[0.6875rem] text-amber-200/80 mt-1.5 pl-0.5">
                          {`日期:${ymdDashToSlash(viewOrder.stallCountBasisYmd)}.時間:${
                            formatTimeHmFromIso(viewOrder.stallCountCompletedAt) ||
                            formatStallCountStamp(viewOrder.stallCountCompletedAt)
                          }.盤點者:${displayOrderStallCountCompletedByLabel(viewOrder)} .`}
                        </p>
                      )}
                    </div>
                    {userRole !== 'admin' && (
                      <div className="shrink-0 text-zinc-500 text-sm tabular-nums sm:pt-2 sm:text-right">
                        批貨 $ {money(viewOrder.totalAmount)}
                      </div>
                    )}
                  </div>
                  {importBreakdown && (
                    <div className="mt-0 mx-3 mb-3 rounded-lg border border-zinc-800/80 bg-zinc-950/50 overflow-hidden">
                      <p className="px-3 py-2 text-[0.6875rem] sm:text-xs text-zinc-500 border-b border-zinc-800/80 leading-relaxed">
                        帶出試算明細（盤點日 {formatSlashYmdWithWeekdayFromYmd(stallBasisYmd)}）：
                        {importBreakdown.carrySource?.kind === 'calendar_prev_day' ? (
                          <>
                            前一日 {formatSlashYmdWithWeekdayFromYmd(importBreakdown.carrySource.prevYmd)}{' '}
                            收攤剩餘 ＋ 本單叫貨 ＝ 實際帶出
                          </>
                        ) : importBreakdown.carrySource?.kind === 'basis_order' ? (
                          <>
                            扣庫參考單{' '}
                            <span className="font-mono text-zinc-400">{importBreakdown.carrySource.orderId}</span>{' '}
                            帳上剩餘 ＋ 本單叫貨 ＝ 實際帶出
                          </>
                        ) : (
                          <>本單叫貨（未併入參考剩餘）＝ 實際帶出</>
                        )}
                        {!importBreakdown.chainsPriorStallRemain ? (
                          <span className="text-amber-200/85">
                            {' '}
                            （本單建立時未指定扣庫參考單：參考剩餘依系統以 0 計。）
                          </span>
                        ) : (
                          <span className="text-zinc-600">
                            （與「植入訂單」寫入公式一致；按該鈕即帶入下列加總）
                          </span>
                        )}
                      </p>
                      {importBreakdown.rows.length === 0 ? (
                        <p className="px-3 py-3 text-xs text-zinc-500">
                          無販售品可列示（本單無叫貨且參考剩餘為 0），或僅含消耗品。
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[0.6875rem] sm:text-xs min-w-[520px]">
                            <thead>
                              <tr className="border-b border-zinc-800/80 text-zinc-500">
                                <th className="px-2 sm:px-3 py-2 font-medium">品項</th>
                                <th className="px-2 sm:px-3 py-2 font-medium text-right whitespace-nowrap">
                                  參考剩餘
                                </th>
                                <th className="px-2 sm:px-3 py-2 font-medium text-right whitespace-nowrap">
                                  本單叫貨
                                </th>
                                <th className="px-2 sm:px-3 py-2 font-medium text-right whitespace-nowrap text-amber-200/90">
                                  實際帶出
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {importBreakdown.rows.map((r) => (
                                <tr
                                  key={r.productId}
                                  className="border-b border-zinc-800/40 last:border-b-0 text-zinc-300"
                                >
                                  <td className="px-2 sm:px-3 py-1.5 min-w-0 max-w-[12rem] sm:max-w-none truncate sm:whitespace-normal">
                                    {r.name}
                                  </td>
                                  <td className="px-2 sm:px-3 py-1.5 text-right tabular-nums text-zinc-400">
                                    {formatQtyCell(r.prevRemain)}
                                  </td>
                                  <td className="px-2 sm:px-3 py-1.5 text-right tabular-nums">
                                    {formatQtyCell(r.orderQty)}
                                  </td>
                                  <td className="px-2 sm:px-3 py-1.5 text-right tabular-nums font-medium text-amber-200/85">
                                    {formatQtyCell(r.suggestedOut)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="homeCard tally">
        <div className="homeRow"><h3><i>2</i>盤點剩餘</h3>
        <strong>{carried.length?done+' / '+carried.length+' 項':viewOrder?'待帶入':'尚無訂單'}</strong></div>
        <progress max={carried.length||1} value={done}/>
        <button type="button" className="thumbLaunch" onClick={beginCount} disabled={!viewOrder}><ClipboardList size={19}/>{!carried.length?'帶入訂單並開始盤點':filled?'查看或修改盤點':'繼續盤點 · 還有 '+left+' 項'}</button>
        <button className="manualEntry" type="button" disabled={!viewOrder} onClick={()=>{if(!carried.length)onImportFromOrders();setManual(true)}}>逐項明細與手動調整 <span>›</span></button>
        {manual&&viewOrder&&<Manual rows={rows} label={resolveOrderStoreLabel(viewOrder)+' · '+stallBasisYmd.slice(5)} save={countSave} out={(id,n)=>{
          const r=rows.find(x=>x.item.id===id)
          if(!r||draftOwner!==getWorkDraftOwnerKey())throw Error('登入已切換')
          if(r.c.out===Number(n))return
          recordQty(viewOrder.id,'帶出草稿',[{product:id,name:r.item.name,unit:r.item.pieceUnit,before:r.c.out,after:Number(n),price:estimatedRetailPerPackage(r.item)}])
          setLine(id,'out',n)
        }} close={()=>{if(filled)countSave(rows.filter(x=>x.c.out===0&&x.c.remainUnfilled).map(x=>x.item.id),'0');setManual(false)}} review={review}/>}
        <QtyLog order={viewOrderId}/>{estimatedRows.length>0&&<small>其中 {estimatedRows.length} 項為估算</small>}
      </div>
      <div className="homeCard balance" role="region" aria-label="盤點彙總">
        <section>
        <div className="homeRow"><h3><i>3</i>實收對帳</h3><small>{filled?'已盤完':carried.length?'盤點中 · 金額暫估':'等待帶入'}</small></div>
        <div className="expected"><div className="homeRow"><span>預估帶出金額</span><b>{carried.length?'$'+money(dayKpi.estTotal):'—'}</b></div>
        <div className="homeRow"><span>扣除剩餘貨值</span><b>{done?'−$'+money(dayKpi.remGoodsValue):'—'}</b></div>
        <div className="homeRow"><b>應有營業額</b><strong>{done?'$'+money(dayKpi.shouldRevenue):'—'}</strong></div></div>
        </section>
        <section>
          <div className="cashBlock">
            <label className="block min-w-0 flex-1 space-y-1.5 lg:max-w-[16rem]">
              <span className="text-xs font-medium text-zinc-400">實收現金</span>
              <input
                type="text"
                inputMode="decimal"
                id="stallRevenue" value={snap.actualRevenue}
                onChange={(e) => setSnap((p) => ({ ...p, actualRevenue: e.target.value }))}
                className="w-full min-h-11 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2.5 text-base text-amber-100 font-mono tabular-nums shadow-inner"
                placeholder="0"
                aria-describedby="stall-diff-explainer"
              />
            </label>
            <div
              id="stall-diff-explainer"
              className="flex min-h-11 h-11 w-full flex-1 items-center justify-between gap-3 rounded-lg border border-amber-900/45 bg-black/35 px-3 sm:px-3.5"
            >
              <span className="text-xs font-medium text-zinc-500 shrink-0">帳面落差</span>
              <span
                className={cn(
                  'text-base font-semibold tabular-nums tracking-tight leading-none',
                  ledgerGap === null
                    ? 'text-zinc-500 text-sm font-normal'
                    : ledgerGap < 0
                      ? 'text-rose-400'
                      : ledgerGap > 0
                        ? 'text-emerald-400'
                        : 'text-zinc-200',
                )}
              >
                {ledgerGap === null
                  ? '輸入完成後顯示'
                  : ledgerGap === 0
                    ? '$0'
                    : `${ledgerGap < 0 ? '−' : '+'}$${money(Math.abs(ledgerGap))}`}
              </span>
            </div>
            <div className="estTools">
              {estimatedRows.length>0&&<div className="estMsg"><strong>{allowRevenueEstimation?'已套用估算 · 尚未送出':'估算需重新確認'}</strong>
               <button type="button" onClick={()=>{setApproved('');setSnap(clearEstimatedStallRemains)}}>撤銷估算</button></div>}
              {!allowRevenueEstimation&&<button type="button" className="estStart" disabled={!!blockEstimate} onClick={previewEstimate}><Calculator size={18}/>用實收估算剩餘</button>}
              {blockEstimate&&<small>{blockEstimate}</small>}
            </div>
            {preview&&<dialog ref={estimateModal} className="estSheet" aria-label="估算預覽" onCancel={()=>setPreview(null)}>
             <h3>預覽估算剩餘</h3>
             <p>實收 <strong>${money(revenue??0)}</strong> · 帶出 {carried.length} 項</p>
             <small>以下是推算數量，會影響下次帶貨。取消不會更動盤點。</small>
             <div className="estItems">{carried.map(({item})=><div key={item.id}><span>{item.name}</span><b>約 {preview.snapshot.lines[item.id]?.remain} {item.pieceUnit}</b></div>)}</div>
             <div className="estActions"><button type="button" autoFocus onClick={()=>setPreview(null)}>取消</button>
             <button type="button" disabled={!!blockEstimate||preview.key!==signature(snap)} onClick={applyEstimate}>確認套用估算</button></div>
            </dialog>}
          </div>

          <details className="homeExtra" open={!!ledgerGap||undefined}><summary>認列金額與落差原因</summary>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,13rem)_1fr] sm:gap-4 sm:items-end pt-1 border-t border-amber-900/35">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-medium text-zinc-400">認列金額</span>
              <input
                type="text"
                inputMode="decimal"
                value={snap.revenueGapAmount ?? ''}
                onChange={(e) => setSnap((p) => ({ ...p, revenueGapAmount: e.target.value }))}
                onBlur={(e) => {
                  if (e.target.value.trim() === '') {
                    setSnap((p) => ({ ...p, revenueGapAmount: '0' }));
                  }
                }}
                className="w-full min-h-11 h-11 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2.5 text-base text-amber-100 font-mono tabular-nums shadow-inner"
                placeholder="0"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-medium text-zinc-400">落差原因</span>
              <textarea
                value={snap.revenueGapReason ?? ''}
                onChange={(e) => setSnap((p) => ({ ...p, revenueGapReason: e.target.value }))}
                rows={1}
                className="w-full resize-none min-h-11 h-11 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2.5 text-[calc(0.875rem*0.7)] leading-snug text-zinc-200 placeholder:text-zinc-600 placeholder:text-[calc(0.875rem*0.7)]"
                placeholder="例：請客、食材耗損、收銀短溢、零錢誤差…"
              />
            </label>
          </div></details>
        </section>
        <button type="button" aria-label="盤點完成" data-action="finish" disabled={!viewOrder} onClick={requestInventoryComplete}><CheckCircle2 size={18}/>盤點完成</button>
      </div>
      {stallCountConfirmOpen && viewOrder && (
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stall-count-confirm-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !stallCountSubmitting) setStallCountConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl p-5 sm:p-6 animate-in fade-in duration-200">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="stall-count-confirm-title" className="text-lg font-bold text-zinc-100">
                  確認送出盤點完成？
                </h3>
                <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                  按下「確定送出」後，會將本筆盤點寫入
                  <span className="text-zinc-200"> 銷售紀錄</span>，並在
                  <span className="text-zinc-200"> 歷史訂單</span> 的此筆單上顯示
                  <span className="text-amber-300/90"> 已盤點</span>。此步驟無法在此處還原。
                </p>
                <p className="text-xs text-zinc-500 mt-3 font-mono break-all" title={viewOrder.id}>
                  單號 {viewOrder.id}
                </p>
                <p className="text-sm text-amber-200/80 mt-1">
                  盤點日 {ymdDashToSlash(stallBasisYmd)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStallCountConfirmOpen(false)}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300 shrink-0"
                aria-label="關閉"
              >
                <X size={22} />
              </button>
            </div>
            {estimatedRows.length > 0 && (
              <div className="mt-4 border-t border-amber-500/40 pt-3 text-sm text-amber-200">
                <p className="font-semibold">估算品項：{estimatedRows.length} 項</p>
                <p className="mt-1 max-h-28 overflow-y-auto break-words">{estimatedRows.map(row => row.item.name).join('、')}</p>
                <p>送出後將以估算數量寫入銷售紀錄。</p>
              </div>
            )}
            <div className="mt-5 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
              <button
                type="button"
                onClick={() => setStallCountConfirmOpen(false)}
                disabled={stallCountSubmitting}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-zinc-600 text-zinc-300 text-sm font-medium hover:bg-zinc-800/80 disabled:opacity-50"
              >
                取消
              </button>
              <button data-action="confirm-count"
                type="button"
                onClick={commitInventoryComplete}
                disabled={stallCountSubmitting || (estimatedRows.length > 0 && !allowRevenueEstimation)}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-amber-500 text-zinc-950 text-sm font-bold hover:bg-amber-400 disabled:opacity-60"
              >
                {stallCountSubmitting ? '送出中…' : estimatedRows.length > 0 ? '確定以估算送出' : '確定送出'}
              </button>
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}

