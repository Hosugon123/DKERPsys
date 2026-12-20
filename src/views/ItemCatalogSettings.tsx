import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Search, Tags, Plus, Trash2, Save } from 'lucide-react';
import { useUnsavedWorkBlock } from '../hooks/useUnsavedWorkBlock';
import { usePersistWorkDraftEffect, useRestoreWorkDraft } from '../hooks/useWorkDraft';
import { WORK_DRAFT_IDS, clearWorkDraft, getWorkDraftOwnerKey, saveWorkDraft } from '../lib/workDraftStorage';
import {
  CATEGORY_CHIPS,
  getBaseSupplyItem,
  getAllSupplyItems,
  defaultRetailPerPieceFromWholesale,
  type ItemCategory,
  type SupplyItem,
} from '../lib/supplyCatalog';
import { resolveFranchiseeRetailOwnerUserId } from '../lib/dataScope';
import { loadFranchiseeRetailByItemId, setFranchiseeRetailPieceForItem } from '../lib/franchiseeRetailState';
import { isCustomItemId, type ItemOverride } from '../lib/userCatalogState';
import { products } from '../services/apiService';
import { cn } from '../lib/utils';

function assertCatalogOwner(owner: string): void {
  if (getWorkDraftOwnerKey() !== owner) throw new Error('登入帳號或店鋪已變更，已停止後續品項寫入。');
}

async function commitBaseFromForm(
  id: string,
  p: {
    name: string;
    price: string;
    hqCost: string;
    unit: string;
    tag: string;
    category: ItemCategory;
    franchiseeSelfSuppliedForPayable: boolean;
    retail: string;
  },
  owner = getWorkDraftOwnerKey(),
) {
  const b = getBaseSupplyItem(id);
  if (!b) return;
  const st = await products.catalog.loadUserCatalogState();
  assertCatalogOwner(owner);
  const name = p.name.trim() || b.name;
  const priceN = Math.round((Number.parseFloat(p.price) || 0) * 100) / 100;
  if (priceN < 0) return;
  const unit = p.unit.trim() || b.pieceUnit;
  const tagTrim = p.tag.trim();
  const bTag = b.tag ?? '';
  const defaultR = Math.min(1_000_000, Math.round(priceN * 1.45 * 100) / 100);
  const retailParsed = Number.parseFloat(p.retail);
  const retailN = Number.isFinite(retailParsed)
    ? Math.min(1_000_000, Math.round(retailParsed * 100) / 100)
    : defaultR;
  const hadRetail = typeof st.overrides[id]?.retailPerPiece === 'number';
  const patch: ItemOverride = {};
  if (name !== b.name) patch.name = name;
  if (Math.abs(priceN - b.pricePerPiece) > 0.0001) patch.pricePerPiece = priceN;
  if (unit !== b.pieceUnit) patch.pieceUnit = unit;
  if (p.category !== b.category) patch.category = p.category;
  if (tagTrim !== bTag) {
    if (tagTrim === '') patch.tag = null;
    else patch.tag = tagTrim;
  }
  if (Boolean(st.overrides[id]?.franchiseeSelfSuppliedForPayable) !== p.franchiseeSelfSuppliedForPayable) {
    patch.franchiseeSelfSuppliedForPayable = p.franchiseeSelfSuppliedForPayable;
  }
  const prevHq = st.overrides[id]?.hqCostPerPiece;
  const hqTrim = p.hqCost.trim();
  const hqParsed =
    hqTrim === '' ? NaN : Number.parseFloat(hqTrim.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(hqParsed) || hqTrim === '') {
    if (prevHq != null) patch.hqCostPerPiece = null;
  } else {
    const hqN = Math.min(1_000_000, Math.round(Math.max(0, hqParsed) * 100) / 100);
    if (prevHq == null || Math.abs(hqN - prevHq) > 0.0001) {
      patch.hqCostPerPiece = hqN;
    }
  }
  if (Math.abs(retailN - defaultR) < 0.0001) {
    if (hadRetail) patch.retailPerPiece = null;
  } else {
    patch.retailPerPiece = retailN;
  }
  if (Object.keys(patch).length === 0) await products.catalog.clearSupplyItemOverride(id);
  else await products.catalog.setSupplyItemOverride(id, patch);
}

export type CatalogRowForm = {
  name: string;
  price: string;
  hqCost: string;
  unit: string;
  tag: string;
  category: ItemCategory;
  franchiseeSelfSuppliedForPayable: boolean;
  retail: string;
};

type ItemCatalogDeferredDraft = {
  dirtyIds: string[];
  pendingDeleteIds: string[];
  draftNewKeys: string[];
  snapshots: Record<string, CatalogRowForm>;
};

function isDraftCatalogRowId(id: string): boolean {
  return id.startsWith('__draft__');
}

/** 延遲儲存模式下：單位欄失焦即寫入，叫貨卡批價／零售「／單位」才能即時同步 */
async function persistPieceUnitOnly(item: SupplyItem, unitValue: string, isCustom: boolean) {
  const trimmed = unitValue.trim() || '份';
  if (trimmed === item.pieceUnit) return;
  if (isCustom) {
    await products.catalog.updateCustomItem(item.id, { pieceUnit: trimmed });
    return;
  }
  await products.catalog.setSupplyItemOverride(item.id, { pieceUnit: trimmed });
}

async function persistCatalogRowFromSnapshot(
  id: string,
  item: SupplyItem | null,
  f: CatalogRowForm,
  owner = getWorkDraftOwnerKey(),
): Promise<void> {
  assertCatalogOwner(owner);
  if (isDraftCatalogRowId(id)) {
    const priceN = Math.round((Number.parseFloat(f.price) || 0) * 100) / 100;
    if (priceN < 0) return;
    const newId = await products.catalog.addCustomItem({
      name: f.name.trim() || '新品項',
      pricePerPiece: priceN,
      pieceUnit: f.unit.trim() || '份',
      category: f.category,
      tag: f.tag.trim() || undefined,
    });
    assertCatalogOwner(owner);
    const defaultR = Math.min(1_000_000, Math.round(priceN * 1.45 * 100) / 100);
    const retailParsed = Number.parseFloat(f.retail);
    const retailN = Number.isFinite(retailParsed)
      ? Math.min(1_000_000, Math.round(retailParsed * 100) / 100)
      : defaultR;
    const patch: Parameters<typeof products.catalog.updateCustomItem>[1] = {
      franchiseeSelfSuppliedForPayable: f.franchiseeSelfSuppliedForPayable,
    };
    if (Math.abs(retailN - defaultR) < 0.0001) patch.retailPerPiece = null;
    else patch.retailPerPiece = retailN;
    const hqTrim = f.hqCost.trim();
    const hqParsed =
      hqTrim === '' ? NaN : Number.parseFloat(hqTrim.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(hqParsed) || hqTrim === '') {
      /* 新品預設無直營成本 */
    } else {
      patch.hqCostPerPiece = Math.min(1_000_000, Math.round(Math.max(0, hqParsed) * 100) / 100);
    }
    await products.catalog.updateCustomItem(newId, patch);
    return;
  }
  if (!item) return;
  if (isCustomItemId(item.id)) {
    const priceN = Math.round((Number.parseFloat(f.price) || 0) * 100) / 100;
    const defaultR = Math.min(1_000_000, Math.round(priceN * 1.45 * 100) / 100);
    const retailParsed = Number.parseFloat(f.retail);
    const retailN = Number.isFinite(retailParsed)
      ? Math.min(1_000_000, Math.round(retailParsed * 100) / 100)
      : defaultR;
    const patch: Partial<SupplyItem> & {
      retailPerPiece?: number | null;
      hqCostPerPiece?: number | null;
    } = {
      name: f.name.trim() || '未命名',
      pricePerPiece: priceN,
      pieceUnit: f.unit.trim() || '份',
      tag: f.tag.trim() || undefined,
      category: f.category,
      franchiseeSelfSuppliedForPayable: f.franchiseeSelfSuppliedForPayable,
    };
    if (Math.abs(retailN - defaultR) < 0.0001) {
      if (item.retailPerPiece != null) patch.retailPerPiece = null;
    } else {
      patch.retailPerPiece = retailN;
    }
    const hqTrim = f.hqCost.trim();
    const hqParsed =
      hqTrim === '' ? NaN : Number.parseFloat(hqTrim.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(hqParsed) || hqTrim === '') {
      if (item.hqCostPerPiece != null) patch.hqCostPerPiece = null;
    } else {
      const hqN = Math.min(1_000_000, Math.round(Math.max(0, hqParsed) * 100) / 100);
      if (item.hqCostPerPiece == null || Math.abs(hqN - item.hqCostPerPiece) > 0.0001) {
        patch.hqCostPerPiece = hqN;
      }
    }
    await products.catalog.updateCustomItem(item.id, patch);
  } else {
    await commitBaseFromForm(item.id, f, owner);
  }
}

function makeDraftSupplyItem(draftKey: string): SupplyItem {
  return {
    id: `__draft__${draftKey}`,
    name: '新品項',
    pricePerPiece: 0,
    pieceUnit: '份',
    orderUnit: '份',
    piecesPerPackage: 1,
    status: '庫存充足',
    category: 'tofu',
  };
}

/** 加盟主「本店零售價」專用寫入，與總部 `userCatalog` 的零售覆寫分庫。 */
function applyRetailForItemOnly(item: SupplyItem, retailStr: string) {
  const ownerId = resolveFranchiseeRetailOwnerUserId();
  if (!ownerId) return;
  const defaultR = defaultRetailPerPieceFromWholesale(item);
  const n = Math.min(1_000_000, Math.round((Number.parseFloat(retailStr) || 0) * 100) / 100);
  if (n < 0) return;
  const fr = loadFranchiseeRetailByItemId(ownerId) as Record<string, number | undefined>;
  const hadRetail = fr[item.id] != null;
  if (Math.abs(n - defaultR) < 0.0001) {
    if (hadRetail) setFranchiseeRetailPieceForItem(ownerId, item.id, null);
  } else {
    setFranchiseeRetailPieceForItem(ownerId, item.id, n);
  }
}

type Props = { embedded?: boolean; retailOnly?: boolean };

export default function ItemCatalogSettings({ embedded, retailOnly }: Props) {
  const restoredCatalog = useRestoreWorkDraft<ItemCatalogDeferredDraft>(
    WORK_DRAFT_IDS.itemCatalogDeferred,
  );
  const [v, setV] = useState(0);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState<'all' | ItemCategory>('all');
  const [deleteArmedId, setDeleteArmedId] = useState<string | null>(null);
  const deferSaveCatalog = Boolean(embedded && !retailOnly);
  const [draftNewKeys, setDraftNewKeys] = useState<string[]>(() => restoredCatalog?.draftNewKeys ?? []);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(
    () => new Set(restoredCatalog?.dirtyIds ?? []),
  );
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(
    () => new Set(restoredCatalog?.pendingDeleteIds ?? []),
  );
  const [restoredSnapshots, setRestoredSnapshots] = useState<Record<string, CatalogRowForm> | null>(
    () => restoredCatalog?.snapshots ?? null,
  );
  const [savingCatalog, setSavingCatalog] = useState(false);
  const savingCatalogRef = useRef(false);
  const [draftOwner] = useState(getWorkDraftOwnerKey);
  const [catalogSaveError, setCatalogSaveError] = useState<string | null>(null);
  const snapshotGettersRef = useRef<Map<string, () => CatalogRowForm>>(new Map());
  const [draftRevision, setDraftRevision] = useState(0);

  const markRowDirty = useCallback((id: string) => {
    setDraftRevision(value => value + 1);
    setDirtyIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    const h = () => setV((x) => x + 1);
    window.addEventListener('supplyCatalogUpdated', h);
    return () => window.removeEventListener('supplyCatalogUpdated', h);
  }, []);

  useEffect(() => {
    if (!deleteArmedId) return;
    const t = window.setTimeout(() => setDeleteArmedId(null), 8_000);
    return () => clearTimeout(t);
  }, [deleteArmedId]);

  const [st, setSt] = useState<Awaited<ReturnType<typeof products.catalog.loadUserCatalogState>> | null>(
    null,
  );
  useEffect(() => {
    void products.catalog.loadUserCatalogState().then(setSt);
  }, [v]);
  const catalogState = st ?? {
    version: 2 as const,
    overrides: {},
    hiddenBaseIds: [],
    customItems: [],
  };

  const items = useMemo(
    () => getAllSupplyItems(retailOnly ? 'franchisee' : 'headquarter'),
    [v, retailOnly]
  );
  const overrideOnly = catalogState.overrides;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (cat !== 'all' && it.category !== cat) return false;
      if (!q) return true;
      return it.name.toLowerCase().includes(q) || it.id.toLowerCase().includes(q);
    });
  }, [items, search, cat]);

  const visibleFiltered = useMemo(
    () => filtered.filter((it) => !pendingDeleteIds.has(it.id)),
    [filtered, pendingDeleteIds]
  );

  const canSaveCatalog =
    deferSaveCatalog &&
    (dirtyIds.size > 0 || pendingDeleteIds.size > 0 || draftNewKeys.length > 0);

  const dirtyIdsKey = useMemo(() => [...dirtyIds].sort().join('\0'), [dirtyIds]);
  const pendingDeleteIdsKey = useMemo(() => [...pendingDeleteIds].sort().join('\0'), [pendingDeleteIds]);

  useUnsavedWorkBlock(WORK_DRAFT_IDS.itemCatalogDeferred, canSaveCatalog, '品項目錄編輯');

  usePersistWorkDraftEffect(
    WORK_DRAFT_IDS.itemCatalogDeferred,
    canSaveCatalog,
    (owner) => {
      const snapshots: Record<string, CatalogRowForm> = {};
      for (const id of dirtyIds) {
        const fn = snapshotGettersRef.current.get(id);
        if (fn) snapshots[id] = fn();
      }
      saveWorkDraft(WORK_DRAFT_IDS.itemCatalogDeferred, {
        dirtyIds: [...dirtyIds],
        pendingDeleteIds: [...pendingDeleteIds],
        draftNewKeys,
        snapshots,
      }, owner);
    },
    [dirtyIdsKey, pendingDeleteIdsKey, draftNewKeys, draftRevision],
    400,
  );

  useEffect(() => {
    if (!restoredSnapshots) return;
    const t = window.setTimeout(() => setRestoredSnapshots(null), 0);
    return () => window.clearTimeout(t);
  }, [restoredSnapshots]);

  const handleSaveCatalog = useCallback(async () => {
    if (!deferSaveCatalog || savingCatalogRef.current) return;
    if (dirtyIds.size === 0 && pendingDeleteIds.size === 0 && draftNewKeys.length === 0) return;
    const assertOwner = () => {
      if (getWorkDraftOwnerKey() !== draftOwner) throw new Error('登入帳號或店鋪已變更，已停止後續品項寫入；原帳號草稿仍保留。');
    };
    savingCatalogRef.current = true;
    setSavingCatalog(true);
    setCatalogSaveError(null);
    try {
      assertOwner();
      const itemsBaseline = getAllSupplyItems('headquarter');
      const idsPersist = [...dirtyIds].filter((id) => !pendingDeleteIds.has(id));
      const updates = idsPersist.map(id => {
        const snapFn = snapshotGettersRef.current.get(id);
        if (!snapFn) throw new Error('部分品項的編輯草稿無法讀取，已停止儲存，請保留頁面並確認。');
        const f = snapFn();
        const rowItem = isDraftCatalogRowId(id)
          ? null
          : itemsBaseline.find((x) => x.id === id) ?? null;
        return { id, rowItem, f };
      });
      for (const { id, rowItem, f } of updates) {
        assertOwner();
        await persistCatalogRowFromSnapshot(id, rowItem, f, draftOwner);
      }
      for (const id of pendingDeleteIds) {
        assertOwner();
        if (isCustomItemId(id)) {
          await products.catalog.removeCustomItem(id);
        } else {
          await products.catalog.clearSupplyItemOverride(id);
          assertOwner();
          await products.catalog.hideBaseItem(id);
        }
      }
      setDraftNewKeys([]);
      setDirtyIds(new Set());
      setPendingDeleteIds(new Set());
      setDeleteArmedId(null);
      clearWorkDraft(WORK_DRAFT_IDS.itemCatalogDeferred, draftOwner);
      snapshotGettersRef.current.clear();
      setV((x) => x + 1);
      const nextSt = await products.catalog.loadUserCatalogState();
      setSt(nextSt);
    } catch (error) {
      setCatalogSaveError((error instanceof Error ? error.message : '儲存失敗。') + ' 部分品項可能已儲存，未完成草稿仍保留，請核對後重試。');
    } finally {
      savingCatalogRef.current = false;
      setSavingCatalog(false);
    }
  }, [deferSaveCatalog, dirtyIds, pendingDeleteIds, draftNewKeys.length, draftOwner]);

  const onDeleteForId = useCallback(
    (id: string) => {
      if (deleteArmedId !== id) {
        setDeleteArmedId(id);
        return;
      }
      setDeleteArmedId(null);
      if (deferSaveCatalog) {
        if (isDraftCatalogRowId(id)) {
          const key = id.slice('__draft__'.length);
          setDraftNewKeys((keys) => keys.filter((k) => k !== key));
          setDirtyIds((prev) => {
            const n = new Set(prev);
            n.delete(id);
            return n;
          });
          return;
        }
        setPendingDeleteIds((prev) => new Set(prev).add(id));
        setDirtyIds((prev) => {
          const n = new Set(prev);
          n.delete(id);
          return n;
        });
        return;
      }
      if (isCustomItemId(id)) {
        void products.catalog.removeCustomItem(id);
      } else {
        void products.catalog.clearSupplyItemOverride(id);
        void products.catalog.hideBaseItem(id);
      }
    },
    [deleteArmedId, deferSaveCatalog]
  );

  return (
    <fieldset disabled={savingCatalog} className={cn('min-w-0 space-y-4 max-w-5xl mx-auto', embedded ? 'pb-4' : 'pb-8')}>
      {catalogSaveError && <p role="alert" className="text-sm text-rose-300">{catalogSaveError}</p>}
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
              <Tags className="text-amber-500 shrink-0" size={28} />
              {retailOnly ? '本店零售參考價' : '品項與單價'}
            </h2>
            <p className="text-zinc-500 mt-1 text-sm sm:text-base max-w-xl">
              {retailOnly
                ? '各店售價可能不同，僅本機可調。未自訂時以批價 × 1.45 作為參考。'
                : '僅存本機瀏覽器。加盟批價為對外／加盟叫貨價；「直營成本」另計，供總部下單與毛利參考（未填則直營下單仍用加盟批價）。'}
            </p>
          </div>
        </div>
      )}

      {!retailOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-start gap-2 flex-wrap">
          <button data-action="add-item"
            type="button"
            onClick={() => {
              if (deferSaveCatalog) {
                const k =
                  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : `k${Date.now()}`;
                const id = `__draft__${k}`;
                setDraftNewKeys((rows) => [k, ...rows]);
                setDirtyIds((prev) => new Set(prev).add(id));
              } else {
                void products.catalog.addCustomItem({
                  name: '新品項',
                  pricePerPiece: 0,
                  pieceUnit: '份',
                  category: 'tofu',
                });
              }
            }}
            className="inline-flex items-center justify-center gap-2 min-h-10 px-4 rounded-xl bg-amber-600/25 border border-amber-500/50 text-amber-200 text-sm font-semibold hover:bg-amber-600/35"
          >
            <Plus size={18} />
            新增品項
          </button>
          {deferSaveCatalog && (
            <button
              type="button"
              disabled={!canSaveCatalog || savingCatalog}
              onClick={() => void handleSaveCatalog()}
              className={cn(
                'inline-flex items-center justify-center gap-2 min-h-10 px-4 rounded-xl border text-sm font-semibold',
                canSaveCatalog && !savingCatalog
                  ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200 hover:bg-emerald-600/35'
                  : 'bg-zinc-800/40 border-zinc-700 text-zinc-500 cursor-not-allowed'
              )}
            >
              <Save size={18} />
              {savingCatalog ? '儲存中…' : '儲存'}
            </button>
          )}
        </div>
      )}

      {!retailOnly && (
        <p className="text-[0.6875rem] text-rose-300/80">
          刪除：第一次點選後再點一次「刪除」才會生效。
          {deferSaveCatalog
            ? ' 標記刪除後須按「儲存」才會寫入並從叫貨清單移除。'
            : ' 內建品刪除後不會再出現於叫貨清單。'}
        </p>
      )}
      {deferSaveCatalog && (
        <p className="text-[0.6875rem] text-zinc-500">修改品項後請按「儲存」才會寫入本機資料。</p>
      )}
      <div className="space-y-2 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
        <div className="relative flex-1 min-w-0 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            type="search"
            placeholder="搜尋編號或品名"
            className="w-full h-11 pl-10 pr-3 rounded-xl border-2 border-zinc-700 bg-zinc-900/80 text-sm"
          />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {CATEGORY_CHIPS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id as 'all' | ItemCategory)}
              className={cn(
                'shrink-0 px-3 h-9 rounded-full text-xs font-medium border-2',
                cat === c.id
                  ? 'bg-amber-600/20 border-amber-500/50 text-amber-200'
                  : 'border-zinc-700 text-zinc-500'
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/30">
        {retailOnly ? (
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="text-zinc-500 text-xs border-b border-zinc-800">
                <th className="py-3 px-2 font-medium w-24">編號</th>
                <th className="py-3 px-2 font-medium min-w-[7rem]">品名</th>
                <th className="py-3 px-2 font-medium w-24 text-right">批貨／份</th>
                <th className="py-3 px-2 font-medium w-28 text-right">本店零售／份</th>
                <th className="py-3 px-2 font-medium w-20">單位</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => (
                <Fragment key={it.id}>
                  <ItemRetailRow item={it} onOtherAction={() => setDeleteArmedId(null)} />
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[1280px] text-left text-sm">
            <thead>
              <tr className="text-zinc-500 text-xs border-b border-zinc-800">
                <th className="py-3 px-2 font-medium w-24">編號</th>
                <th className="py-3 px-2 font-medium min-w-[7rem]">品名</th>
                <th className="py-3 px-2 font-medium w-[5.5rem] text-right">加盟批價</th>
                <th className="py-3 px-2 font-medium w-[6rem] text-right">直營成本</th>
                <th className="py-3 px-2 font-medium w-24 text-right">零售／份</th>
                <th className="py-3 px-2 font-medium w-20">單位</th>
                <th className="py-3 px-2 font-medium w-32">分類</th>
                <th className="py-3 px-2 font-medium w-24 text-center">加盟主自備</th>
                <th className="py-3 px-2 font-medium min-w-[5rem]">標籤</th>
                <th className="py-3 px-2 font-medium text-right w-28">操作</th>
              </tr>
            </thead>
            <tbody>
              {deferSaveCatalog &&
                draftNewKeys.map((k) => {
                  const draftItem = makeDraftSupplyItem(k);
                  return (
                    <Fragment key={draftItem.id}>
                      <ItemRow
                        item={draftItem}
                        isCustom
                        hasOverride={false}
                        deleteArmed={deleteArmedId === draftItem.id}
                        deferSave
                        restoredForm={snapshotGettersRef.current.get(draftItem.id)?.() ?? restoredSnapshots?.[draftItem.id]}
                        snapshotGettersRef={snapshotGettersRef}
                        markRowDirty={markRowDirty}
                        onPatchBase={() => {}}
                        onUpdateCustom={() => {}}
                        onDeleteClick={() => onDeleteForId(draftItem.id)}
                        onOtherAction={() => setDeleteArmedId(null)}
                      />
                    </Fragment>
                  );
                })}
              {visibleFiltered.map((it) => (
                <Fragment key={it.id}>
                  <ItemRow
                    item={it}
                    isCustom={isCustomItemId(it.id)}
                    hasOverride={isCustomItemId(it.id) || Boolean(overrideOnly[it.id])}
                    deleteArmed={deleteArmedId === it.id}
                    deferSave={deferSaveCatalog}
                    restoredForm={(dirtyIds.has(it.id) ? snapshotGettersRef.current.get(it.id)?.() : undefined) ?? restoredSnapshots?.[it.id]}
                    snapshotGettersRef={snapshotGettersRef}
                    markRowDirty={markRowDirty}
                    onPatchBase={(f) => void commitBaseFromForm(it.id, f)}
                    onUpdateCustom={(next) => void products.catalog.updateCustomItem(it.id, next)}
                    onDeleteClick={() => onDeleteForId(it.id)}
                    onOtherAction={() => setDeleteArmedId(null)}
                  />
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {filtered.length === 0 && (!deferSaveCatalog || draftNewKeys.length === 0) && (
          <p className="p-6 text-center text-zinc-500 text-sm">
            {retailOnly ? '沒有符合的品項。' : '沒有符合的品項。可點「新增品項」。'}
          </p>
        )}
      </div>
    </fieldset>
  );
}

function ItemRetailRow({
  item,
  onOtherAction,
}: {
  item: SupplyItem;
  onOtherAction: () => void;
}) {
  const refDefault = defaultRetailPerPieceFromWholesale(item);
  const [retail, setRetail] = useState('');

  useEffect(() => {
    const d = defaultRetailPerPieceFromWholesale(item);
    const v = item.retailPerPiece != null ? item.retailPerPiece : d;
    setRetail(String(v));
  }, [item.id, item.pricePerPiece, item.retailPerPiece, item.pieceUnit]);

  const onBlur = () => {
    onOtherAction();
    applyRetailForItemOnly(item, retail);
  };

  return (
    <tr className="border-b border-zinc-800/60 hover:bg-white/[0.02]">
      <td className="py-2.5 px-2 align-top">
        <div className="font-mono text-xs text-zinc-500">{item.id}</div>
        {item.retailPerPiece != null && (
          <span className="text-[0.5625rem] text-emerald-500/90 font-medium">自訂零售</span>
        )}
      </td>
      <td className="py-2.5 px-2 align-top text-zinc-200 text-sm font-medium">{item.name}</td>
      <td className="py-2.5 px-2 align-top text-right font-mono text-amber-200/90 text-sm">
        {item.pricePerPiece.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}
      </td>
      <td className="py-2.5 px-2 align-top text-right">
        <input
          value={retail}
          onChange={(e) => setRetail(e.target.value.replace(/[^\d.]/g, ''))}
          onBlur={onBlur}
          onFocus={onOtherAction}
          inputMode="decimal"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-right font-mono text-emerald-300/95 text-sm"
        />
        <p className="text-[0.625rem] text-zinc-600 mt-0.5 tabular-nums">推估 {refDefault.toLocaleString()}</p>
      </td>
      <td className="py-2.5 px-2 align-top text-zinc-500 text-sm">{item.pieceUnit}</td>
    </tr>
  );
}

function ItemRow({
  item,
  isCustom,
  hasOverride,
  deleteArmed,
  deferSave = false,
  snapshotGettersRef,
  markRowDirty,
  restoredForm,
  onPatchBase,
  onUpdateCustom,
  onDeleteClick,
  onOtherAction,
}: {
  item: SupplyItem;
  isCustom: boolean;
  hasOverride: boolean;
  deleteArmed: boolean;
  deferSave?: boolean;
  restoredForm?: CatalogRowForm;
  snapshotGettersRef?: MutableRefObject<Map<string, () => CatalogRowForm>>;
  markRowDirty?: (id: string) => void;
  onPatchBase: (f: CatalogRowForm) => void;
  onUpdateCustom: (next: Partial<SupplyItem> & { retailPerPiece?: number | null; hqCostPerPiece?: number | null }) => void;
  onDeleteClick: () => void;
  onOtherAction: () => void;
}) {
  const b = getBaseSupplyItem(item.id);
  const draftRow = isDraftCatalogRowId(item.id);
  const [name, setName] = useState(restoredForm?.name ?? item.name);
  const [price, setPrice] = useState(restoredForm?.price ?? String(item.pricePerPiece));
  const [hqCost, setHqCost] = useState(
    restoredForm?.hqCost ?? (item.hqCostPerPiece != null ? String(item.hqCostPerPiece) : ''),
  );
  const [retail, setRetail] = useState(() =>
    restoredForm?.retail ??
    String(
      (item.retailPerPiece != null
        ? item.retailPerPiece
        : defaultRetailPerPieceFromWholesale(item)
      ).toString(),
    ),
  );
  const [unit, setUnit] = useState(restoredForm?.unit ?? item.pieceUnit);
  const [tag, setTag] = useState(restoredForm?.tag ?? item.tag ?? '');
  const [category, setCategory] = useState<ItemCategory>(restoredForm?.category ?? item.category);
  const [franchiseeSelfSuppliedForPayable, setFranchiseeSelfSuppliedForPayable] = useState(
    restoredForm?.franchiseeSelfSuppliedForPayable ?? !!item.franchiseeSelfSuppliedForPayable,
  );

  const skipItemPropSyncRef = useRef(!!restoredForm);

  useEffect(() => {
    if (restoredForm) markRowDirty?.(item.id);
    // 僅在還原草稿時標記一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (skipItemPropSyncRef.current) {
      skipItemPropSyncRef.current = false;
      return;
    }
    setName(item.name);
    setPrice(String(item.pricePerPiece));
    setRetail(
      String(
        item.retailPerPiece != null
          ? item.retailPerPiece
          : defaultRetailPerPieceFromWholesale(item)
      )
    );
    setUnit(item.pieceUnit);
    setTag(item.tag ?? '');
    setCategory(item.category);
    setFranchiseeSelfSuppliedForPayable(!!item.franchiseeSelfSuppliedForPayable);
    setHqCost(item.hqCostPerPiece != null ? String(item.hqCostPerPiece) : '');
  }, [
    item.id,
    item.name,
    item.pricePerPiece,
    item.pieceUnit,
    item.tag,
    item.category,
    item.retailPerPiece,
    item.franchiseeSelfSuppliedForPayable,
    item.hqCostPerPiece,
  ]);

  useEffect(() => {
    if (!deferSave || !snapshotGettersRef) return;
    snapshotGettersRef.current.set(item.id, () => ({
      name,
      price,
      hqCost,
      unit,
      tag,
      category,
      franchiseeSelfSuppliedForPayable,
      retail,
    }));
    // Filtering unmounts rows, but their last snapshot must remain saveable.
    // A remounted row replaces this getter; successful save clears the map.
  }, [
    deferSave,
    snapshotGettersRef,
    item.id,
    name,
    price,
    hqCost,
    unit,
    tag,
    category,
    franchiseeSelfSuppliedForPayable,
    retail,
  ]);

  const touchDirty = () => markRowDirty?.(item.id);

  const doCommit = () => {
    onOtherAction();
    const priceN = Math.round((Number.parseFloat(price) || 0) * 100) / 100;
    const defaultR = Math.min(1_000_000, Math.round(priceN * 1.45 * 100) / 100);
    const retailParsed = Number.parseFloat(retail);
    const retailN = Number.isFinite(retailParsed)
      ? Math.min(1_000_000, Math.round(retailParsed * 100) / 100)
      : defaultR;
    if (isCustom) {
      const patch: Partial<SupplyItem> & {
        retailPerPiece?: number | null;
        hqCostPerPiece?: number | null;
      } = {
        name: name.trim() || '未命名',
        pricePerPiece: priceN,
        pieceUnit: unit.trim() || '份',
        tag: tag.trim() || undefined,
        category,
        franchiseeSelfSuppliedForPayable,
      };
      if (Math.abs(retailN - defaultR) < 0.0001) {
        if (item.retailPerPiece != null) patch.retailPerPiece = null;
      } else {
        patch.retailPerPiece = retailN;
      }
      const hqTrim = hqCost.trim();
      const hqParsed =
        hqTrim === '' ? NaN : Number.parseFloat(hqTrim.replace(/[^\d.]/g, ''));
      if (!Number.isFinite(hqParsed) || hqTrim === '') {
        if (item.hqCostPerPiece != null) patch.hqCostPerPiece = null;
      } else {
        const hqN = Math.min(1_000_000, Math.round(Math.max(0, hqParsed) * 100) / 100);
        if (item.hqCostPerPiece == null || Math.abs(hqN - item.hqCostPerPiece) > 0.0001) {
          patch.hqCostPerPiece = hqN;
        }
      }
      onUpdateCustom(patch);
    } else {
      onPatchBase({ name, price, hqCost, unit, tag, category, franchiseeSelfSuppliedForPayable, retail });
    }
  };

  const blurCommit = () => {
    if (deferSave) touchDirty();
    else doCommit();
  };

  return (
    <tr
      className={cn(
        'border-b border-zinc-800/60 hover:bg-white/[0.02]',
        deleteArmed && 'bg-rose-950/20 ring-1 ring-rose-500/20'
      )}
    >
      <td className="py-2.5 px-2 align-top">
        <div className="font-mono text-xs text-zinc-500">{draftRow ? '草稿' : item.id}</div>
        {hasOverride && !draftRow && (
          <span className="text-[0.5625rem] text-amber-500/90 font-medium">已調整</span>
        )}
      </td>
      <td className="py-2.5 px-2 align-top">
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (deferSave) touchDirty();
          }}
          onBlur={blurCommit}
          onFocus={onOtherAction}
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-zinc-100 text-sm"
        />
        {b && !isCustom && name.trim() !== b.name && (
          <p className="text-[0.625rem] text-zinc-600 mt-0.5">內建：{b.name}</p>
        )}
      </td>
      <td className="py-2.5 px-2 align-top text-right">
        <input
          value={price}
          onChange={(e) => {
            setPrice(e.target.value.replace(/[^\d.]/g, ''));
            if (deferSave) touchDirty();
          }}
          onBlur={blurCommit}
          onFocus={onOtherAction}
          inputMode="decimal"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-right font-mono text-amber-200 text-sm"
        />
      </td>
      <td className="py-2.5 px-2 align-top text-right">
        <input
          value={hqCost}
          onChange={(e) => {
            setHqCost(e.target.value.replace(/[^\d.]/g, ''));
            if (deferSave) touchDirty();
          }}
          onBlur={blurCommit}
          onFocus={onOtherAction}
          inputMode="decimal"
          placeholder="選填"
          title="直營店內部批貨成本；空白則直營下單仍用加盟批價"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-right font-mono text-sky-200/90 text-sm placeholder:text-zinc-600"
        />
      </td>
      <td className="py-2.5 px-2 align-top text-right">
        <input
          value={retail}
          onChange={(e) => {
            setRetail(e.target.value.replace(/[^\d.]/g, ''));
            if (deferSave) touchDirty();
          }}
          onBlur={blurCommit}
          onFocus={onOtherAction}
          inputMode="decimal"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-right font-mono text-emerald-300/95 text-sm"
        />
      </td>
      <td className="py-2.5 px-2 align-top">
        <input
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value);
            if (deferSave) touchDirty();
          }}
          onBlur={() => {
            if (deferSave && !draftRow) {
              touchDirty();
              void persistPieceUnitOnly(item, unit, isCustom);
              return;
            }
            blurCommit();
          }}
          onFocus={onOtherAction}
          placeholder="份、兩、條…"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-1.5 text-sm"
        />
      </td>
      <td className="py-2.5 px-2 align-top">
        <select
          value={category}
          onChange={(e) => {
            onOtherAction();
            const c = e.target.value as ItemCategory;
            setCategory(c);
            if (deferSave) touchDirty();
            else if (isCustom) onUpdateCustom({ category: c });
            else
              onPatchBase({
                name,
                price,
                hqCost,
                unit,
                tag,
                category: c,
                franchiseeSelfSuppliedForPayable,
                retail,
              });
          }}
          onFocus={onOtherAction}
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-1 text-sm"
        >
          {CATEGORY_CHIPS.filter((x) => x.id !== 'all').map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2.5 px-2 align-top text-center">
        <input
          type="checkbox"
          checked={franchiseeSelfSuppliedForPayable}
          onChange={(e) => {
            onOtherAction();
            const checked = e.target.checked;
            setFranchiseeSelfSuppliedForPayable(checked);
            if (deferSave) touchDirty();
            else if (isCustom) onUpdateCustom({ franchiseeSelfSuppliedForPayable: checked });
            else
              onPatchBase({
                name,
                price,
                hqCost,
                unit,
                tag,
                category,
                franchiseeSelfSuppliedForPayable: checked,
                retail,
              });
          }}
          onFocus={onOtherAction}
          className="h-4 w-4 accent-amber-500"
          title="勾選後：加盟主叫貨不計貨款，但盤點仍計營業額"
        />
      </td>
      <td className="py-2.5 px-2 align-top">
        <input
          value={tag}
          onChange={(e) => {
            setTag(e.target.value);
            if (deferSave) touchDirty();
          }}
          onBlur={blurCommit}
          onFocus={onOtherAction}
          placeholder="選填"
          className="w-full min-h-9 rounded-lg border border-zinc-700 bg-zinc-900/50 px-2 text-sm placeholder:text-zinc-600"
        />
      </td>
      <td className="py-2.5 px-2 align-top text-right">
        <button
          type="button"
          onClick={onDeleteClick}
          className={cn(
            'inline-flex items-center gap-1 min-h-9 px-2.5 rounded-lg border text-xs font-medium',
            deleteArmed
              ? 'border-rose-500/70 bg-rose-600/20 text-rose-200'
              : 'border-rose-900/50 text-rose-400/90 hover:bg-rose-950/30'
          )}
          title={deleteArmed ? '再按以確認刪除' : '刪除（需再按一次）'}
        >
          <Trash2 size={14} />
          刪除
        </button>
        {deleteArmed && (
          <p className="text-[0.625rem] text-rose-300/90 mt-1">再按一次刪除</p>
        )}
      </td>
    </tr>
  );
}
