/**
 * 非訂單類流水帳（本機 localStorage）
 */
import {
  getDataScopeContext,
  HQ_SCOPE_ID,
  resolveAccountingLedgerScopeId,
  resolveLedgerScopeIdForUser,
} from './dataScope';
import { resolveUserDisplayNameById } from './sessionActorDisplayName';
import { listSystemUsers } from './systemUsersStorage';
import { setLocalStorageItemWithQuotaRecovery } from './localStorageGuard';

const STORAGE_KEY = 'dongshan_accounting_ledger_v1';
export const ACCOUNTING_LEDGER_UPDATED_EVENT = 'accountingLedgerUpdated';

export const ACCOUNTING_CATEGORIES = [
  '房租',
  '水電',
  '薪資',
  '雜項',
  '滷料',
  '食材支出',
  '直營店營業支出',
  '直營店薪資',
  '加盟店營業支出',
  '店外收入',
] as const;

export type AccountingCategory = (typeof ACCOUNTING_CATEGORIES)[number];
export type AccountingFlowType = 'income' | 'expense';

/** 主食材進貨 → 加總為 Total_COGS（銷貨成本） */
export const MAIN_INGREDIENT_SUBS = ['鴨貨類', '加工食品', '雞肉類', '豬肉類', '蔬菜類'] as const;
export type MainIngredientSub = (typeof MAIN_INGREDIENT_SUBS)[number];

/** 滷料（頂層類別）之子類：加總為 Total_Seasoning（滷汁成本） */
export const SEASONING_SUBS = ['糖', '味精', '醬油', '中草藥(八角/桂皮等)', '其他調味'] as const;
export type SeasoningSub = (typeof SEASONING_SUBS)[number];

/** 僅「食材支出」可選之子類（主食材進貨／COGS） */
export const INGREDIENT_SUBCATEGORIES = [...MAIN_INGREDIENT_SUBS] as const;
export type IngredientSubCategory = (typeof INGREDIENT_SUBCATEGORIES)[number];

export const MARINADE_EXPENSE_CATEGORY = '滷料' as const satisfies AccountingCategory;

/** 舊版子類別（資料相容；建議編輯時改選新分類） */
export const LEGACY_SEASONING_SUBS = ['八角', '桂皮', '甘草'] as const;
export const LEGACY_OTHER_SUB = '其他' as const;

export const FOOD_EXPENSE_CATEGORY = '食材支出' as const satisfies AccountingCategory;

export const MARINADE_GROUP_LABEL = '滷料' as const;

/**
 * SQL 遷移用領域：對應未來 `ledger_entries.expense_domain` 或外鍵至 `expense_categories.domain`。
 * - general：一般收支（房租、薪資等）
 * - ingredient_cogs：食材支出（主食材進貨 → Total_COGS）
 * - marinade：滷料大項（滷汁配料 → Total_Seasoning）
 */
export type AccountingLedgerExpenseDomain = 'general' | 'ingredient_cogs' | 'marinade';

export type AccountingLedgerEntry = {
  id: string;
  dateYmd: string;
  flowType: AccountingFlowType;
  category: AccountingCategory;
  /** 「食材支出」＝主食材子類；「滷料」＝滷料配料子類 */
  subCategory?: string;
  /**
   * SQL：`sub_category_key`／關聯子類表；由 subCategory 正規化後寫入，便於 JOIN 主食材／滷料子類維度表。
   */
  normalizedSubKey?: string;
  /** SQL：與 category 冗餘之領域欄位，便於報表與 CHECK 約束 */
  expenseDomain?: AccountingLedgerExpenseDomain;
  note: string;
  amount: number;
  createdAt: string;
  /** ISO 最後更新（舊資料由 createdAt 補齊） */
  updatedAt: string;
  /** 登記者 userId（新資料必有；舊資料無則僅管理員／加盟主可見與維護） */
  createdByUserId?: string;
  /** 登記者顯示名（冗餘方便列表） */
  createdByName?: string;
  /** 資料範圍（直營 scope:hq；加盟 scope:franchisee:{userId}） */
  scopeId?: string;
};

type StoreV1 = {
  version: 1;
  entries: AccountingLedgerEntry[];
};
type StoreV2 = {
  version: 2;
  byScope: Record<string, AccountingLedgerEntry[]>;
  deletedById?: Record<string, string>;
};

let cachedStoreRaw: string | null | undefined;
let cachedStore: StoreV2 | null = null;

function cloneEntry(entry: AccountingLedgerEntry): AccountingLedgerEntry {
  return { ...entry };
}

function cloneStore(s: StoreV2): StoreV2 {
  const byScope: StoreV2['byScope'] = {};
  for (const [scopeId, rows] of Object.entries(s.byScope)) {
    byScope[scopeId] = rows.map(cloneEntry);
  }
  return { version: 2, byScope, ...(s.deletedById ? { deletedById: { ...s.deletedById } } : {}) };
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function normalizeSubCategoryOnSave(category: AccountingCategory, sub: string | undefined | null): string | undefined {
  if (category !== FOOD_EXPENSE_CATEGORY && category !== MARINADE_EXPENSE_CATEGORY) return undefined;
  const t = (sub ?? '').trim();
  return t || undefined;
}

/** 由大類＋子類文字派生 SQL 友善之領域與子類鍵（與 MAIN_INGREDIENT_SUBS／SEASONING_SUBS 或 legacy 對齊） */
export function deriveLedgerSqlFields(
  category: AccountingCategory,
  subCategory: string | undefined,
): { expenseDomain: AccountingLedgerExpenseDomain; normalizedSubKey?: string } {
  if (category === FOOD_EXPENSE_CATEGORY) {
    const main = normalizeSubToMainBucket(subCategory);
    return {
      expenseDomain: 'ingredient_cogs',
      normalizedSubKey: main ?? (subCategory?.trim() || undefined),
    };
  }
  if (category === MARINADE_EXPENSE_CATEGORY) {
    const sea = normalizeSubToSeasoningBucket(subCategory);
    return {
      expenseDomain: 'marinade',
      normalizedSubKey: sea ?? (subCategory?.trim() || undefined),
    };
  }
  return { expenseDomain: 'general', normalizedSubKey: undefined };
}

const LEGACY_DIRECT_STORE_EXPENSE_LABEL = '總店營業支出';

/** 收支紀錄中歸屬直營店營運之支出類別（與總部營運支出分帳） */
export const DIRECT_STORE_LEDGER_EXPENSE_CATEGORY = '直營店營業支出' as const satisfies AccountingCategory;

/** 直營店員工薪資；計入直營店營運支出，僅管理員可見／登記 */
export const DIRECT_STORE_PAYROLL_LEDGER_CATEGORY = '直營店薪資' as const satisfies AccountingCategory;

/** 收支紀錄中歸屬加盟店營運之支出類別 */
export const FRANCHISE_LEDGER_EXPENSE_CATEGORY = '加盟店營業支出' as const satisfies AccountingCategory;

export function normalizeLedgerCategory(category: string): AccountingCategory {
  if (category === LEGACY_DIRECT_STORE_EXPENSE_LABEL) return DIRECT_STORE_LEDGER_EXPENSE_CATEGORY;
  return category as AccountingCategory;
}

/** 總部營運總覽「總支出」：總部 scope 之一般營運支出（不含直營店／加盟專屬類別） */
export function isHeadquartersOperatingLedgerExpense(
  e: Pick<AccountingLedgerEntry, 'flowType' | 'category'>,
): boolean {
  if (e.flowType !== 'expense') return false;
  const c = normalizeLedgerCategory(e.category);
  return (
    c !== DIRECT_STORE_LEDGER_EXPENSE_CATEGORY &&
    c !== DIRECT_STORE_PAYROLL_LEDGER_CATEGORY &&
    c !== FRANCHISE_LEDGER_EXPENSE_CATEGORY
  );
}

/** 直營店一般營業支出（類別「直營店營業支出」；員工可登記／可見自己登記之項目） */
export function isDirectStoreOperatingLedgerExpense(
  e: Pick<AccountingLedgerEntry, 'flowType' | 'category'>,
): boolean {
  return e.flowType === 'expense' && normalizeLedgerCategory(e.category) === DIRECT_STORE_LEDGER_EXPENSE_CATEGORY;
}

/** 直營店薪資支出（僅管理員登記；員工列表與儀表板不顯示明細） */
export function isDirectStorePayrollLedgerExpense(
  e: Pick<AccountingLedgerEntry, 'flowType' | 'category'>,
): boolean {
  return e.flowType === 'expense' && normalizeLedgerCategory(e.category) === DIRECT_STORE_PAYROLL_LEDGER_CATEGORY;
}

/** 計入直營店營運支出之收支（營業支出＋薪資） */
export function countsTowardDirectStoreOperatingExpense(
  e: Pick<AccountingLedgerEntry, 'flowType' | 'category'>,
): boolean {
  return isDirectStoreOperatingLedgerExpense(e) || isDirectStorePayrollLedgerExpense(e);
}

/** 員工於「收入與支出」可見之直營店支出（不含薪資） */
export function isLedgerEntryVisibleToStoreEmployee(
  e: Pick<AccountingLedgerEntry, 'flowType' | 'category'>,
): boolean {
  return !isDirectStorePayrollLedgerExpense(e);
}

/** 登記支出時可選類別：直營店員工僅能選「直營店營業支出」；加盟僅「加盟店營業支出」；總部管理員全部。 */
export function expenseCategoriesForActorRole(
  role: 'admin' | 'franchisee' | 'employee',
  employeeOrgType: 'hq' | 'franchisee' | undefined,
): AccountingCategory[] {
  if (role === 'admin') return [...ACCOUNTING_CATEGORIES];
  if (role === 'franchisee' || employeeOrgType === 'franchisee') {
    return [FRANCHISE_LEDGER_EXPENSE_CATEGORY];
  }
  return [DIRECT_STORE_LEDGER_EXPENSE_CATEGORY];
}

function inferLedgerScopeIdFromCreator(createdByUserId: string | undefined): string | undefined {
  const id = createdByUserId?.trim();
  if (!id) return undefined;
  const u = listSystemUsers().find((x) => x.id === id);
  if (!u) return undefined;
  return resolveLedgerScopeIdForUser(u);
}

/** 登記者為「員工」帳號（非管理員、加盟主）；無 createdBy 之舊資料視為非員工登記。 */
export function isLedgerEntryCreatedByEmployeeUser(createdByUserId: string | undefined): boolean {
  const id = createdByUserId?.trim();
  if (!id) return false;
  const u = listSystemUsers().find((x) => x.id === id);
  return u?.role === 'employee';
}

/** 目前登入之店員是否可編輯／刪除此筆（員工僅能維護自己登記的項目）。 */
export function canSessionEmployeeMaintainLedgerEntry(
  e: Pick<AccountingLedgerEntry, 'createdByUserId' | 'flowType' | 'category'>,
): boolean {
  const ctx = getDataScopeContext();
  if (ctx.role !== 'employee') return true;
  const uid = ctx.userId.trim();
  return (
    Boolean(uid) &&
    e.createdByUserId === uid &&
    isLedgerEntryVisibleToStoreEmployee(e)
  );
}

function migrateMisplacedLedgerScopes(s: StoreV2): { store: StoreV2; changed: boolean } {
  const hq = [...(s.byScope[HQ_SCOPE_ID] ?? [])];
  if (hq.length === 0) return { store: s, changed: false };

  const byScope: Record<string, AccountingLedgerEntry[]> = { ...s.byScope };
  const stay: AccountingLedgerEntry[] = [];
  let changed = false;

  for (const e of hq) {
    const inferred =
      e.scopeId?.trim() || inferLedgerScopeIdFromCreator(e.createdByUserId) || HQ_SCOPE_ID;
    if (inferred === HQ_SCOPE_ID) {
      stay.push({ ...e, scopeId: HQ_SCOPE_ID });
      continue;
    }
    const bucket = [...(byScope[inferred] ?? [])];
    if (bucket.some((x) => x.id === e.id)) continue;
    bucket.push({ ...e, scopeId: inferred });
    byScope[inferred] = bucket;
    changed = true;
  }

  if (!changed) return { store: s, changed: false };
  byScope[HQ_SCOPE_ID] = stay;
  return { store: { ...s, version: 2, byScope }, changed: true };
}

function finalizeLoadedStore(store: StoreV2): StoreV2 {
  const { store: migrated, changed } = migrateMisplacedLedgerScopes(store);
  if (changed) {
    saveStore(migrated);
    return migrated;
  }
  return store;
}

function coerceEntry(e: AccountingLedgerEntry & { updatedAt?: string }): AccountingLedgerEntry {
  const category = normalizeLedgerCategory(String(e.category));
  const needsSub =
    (category === FOOD_EXPENSE_CATEGORY || category === MARINADE_EXPENSE_CATEGORY) &&
    e.subCategory &&
    String(e.subCategory).trim();
  const sub = needsSub ? String(e.subCategory).trim() : undefined;
  const createdAt = e.createdAt;
  const scopeId =
    e.scopeId?.trim() || inferLedgerScopeIdFromCreator(e.createdByUserId) || HQ_SCOPE_ID;
  const { expenseDomain, normalizedSubKey } = deriveLedgerSqlFields(category, sub);
  return {
    ...e,
    category,
    subCategory: sub,
    scopeId,
    expenseDomain,
    normalizedSubKey,
    updatedAt: e.updatedAt ?? createdAt,
  };
}

function loadStore(): StoreV2 {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (cachedStore && raw === cachedStoreRaw) return cloneStore(cachedStore);
    if (!raw) {
      cachedStoreRaw = raw;
      cachedStore = { version: 2, byScope: {} };
      return { version: 2, byScope: {} };
    }
    const p = JSON.parse(raw) as StoreV1 | StoreV2;
    if (!p || typeof p !== 'object') {
      cachedStoreRaw = raw;
      cachedStore = { version: 2, byScope: {} };
      return { version: 2, byScope: {} };
    }
    if ('version' in p && p.version === 2 && 'byScope' in p && p.byScope && typeof p.byScope === 'object') {
      const byScope: Record<string, AccountingLedgerEntry[]> = {};
      for (const [scopeId, rows] of Object.entries(p.byScope)) {
        byScope[scopeId] = Array.isArray(rows)
          ? (rows as AccountingLedgerEntry[]).map((row) => coerceEntry(row as AccountingLedgerEntry))
          : [];
      }
      const finalized = finalizeLoadedStore({ version: 2, byScope, ...(p.deletedById ? { deletedById: p.deletedById } : {}) });
      cachedStoreRaw = raw;
      cachedStore = cloneStore(finalized);
      return cloneStore(finalized);
    }
    // v1 migration: 舊資料統一歸屬總部，避免依當前登入者造成跨帳號外溢
    const scopeId = HQ_SCOPE_ID;
    const legacyRows = Array.isArray((p as StoreV1).entries)
      ? (p as StoreV1).entries.map((row) => coerceEntry(row as AccountingLedgerEntry))
      : [];
    const finalized = finalizeLoadedStore({ version: 2, byScope: { [scopeId]: legacyRows } });
    cachedStoreRaw = raw;
    cachedStore = cloneStore(finalized);
    return cloneStore(finalized);
  } catch {
    cachedStoreRaw = undefined;
    cachedStore = null;
    return { version: 2, byScope: {} };
  }
}

function saveStore(s: StoreV2) {
  const raw = JSON.stringify(s);
  setLocalStorageItemWithQuotaRecovery(STORAGE_KEY, raw);
  cachedStoreRaw = raw;
  cachedStore = cloneStore(s);
  window.dispatchEvent(new Event(ACCOUNTING_LEDGER_UPDATED_EVENT));
}

function sortEntries(entries: AccountingLedgerEntry[]): AccountingLedgerEntry[] {
  return [...entries].sort((a, b) => {
    const byDate = b.dateYmd.localeCompare(a.dateYmd);
    if (byDate !== 0) return byDate;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** 新選單：食材支出可選子類 */
export function isCurrentIngredientSubOption(s: string | undefined): s is IngredientSubCategory {
  return s !== undefined && (INGREDIENT_SUBCATEGORIES as readonly string[]).includes(s);
}

/** 新增「食材支出」：僅主食材子類 */
export function isValidIngredientSubForEntry(s: string | undefined): boolean {
  if (!s || !String(s).trim()) return false;
  const t = String(s).trim();
  return (MAIN_INGREDIENT_SUBS as readonly string[]).includes(t);
}

/** 編輯「食材支出」：可保留本筆原有非主食材字串（例如誤列之滷料子項），方便改列為「滷料」 */
export function canSaveIngredientSubWhenEditing(
  next: string | undefined,
  previous: string | undefined
): boolean {
  if (!next?.trim()) return false;
  if (isValidIngredientSubForEntry(next)) return true;
  return previous !== undefined && next.trim() === String(previous).trim();
}

/** 新選單：滷料可選子類 */
export function isCurrentMarinadeSubOption(s: string | undefined): boolean {
  return s !== undefined && (SEASONING_SUBS as readonly string[]).includes(s);
}

/** 新增「滷料」支出：子類別可不填；若有填則須為滷料配料或已知舊版字串 */
export function isValidMarinadeSubForEntry(s: string | undefined): boolean {
  if (!s || !String(s).trim()) return true;
  const t = String(s).trim();
  if ((SEASONING_SUBS as readonly string[]).includes(t)) return true;
  if ((LEGACY_SEASONING_SUBS as readonly string[]).includes(t)) return true;
  if (t === LEGACY_OTHER_SUB) return true;
  return false;
}

/** 編輯「滷料」：可保留無子類之歷史整筆，或未知字串 */
export function canSaveMarinadeSubWhenEditing(
  next: string | undefined,
  previous: string | undefined
): boolean {
  const nt = next?.trim() ?? '';
  if (!nt) return true;
  const pt = previous?.trim() ?? '';
  if (isValidMarinadeSubForEntry(next)) return true;
  return nt === pt;
}

/** 統計用：主食材子類正規化 */
export function normalizeSubToMainBucket(sub: string | undefined): MainIngredientSub | null {
  if (!sub) return null;
  const t = sub.trim();
  if ((MAIN_INGREDIENT_SUBS as readonly string[]).includes(t)) return t as MainIngredientSub;
  return null;
}

/** 統計用：滷料配料子類正規化（合併舊八角/桂皮/甘草/其他） */
export function normalizeSubToSeasoningBucket(sub: string | undefined): SeasoningSub | null {
  if (!sub) return null;
  const t = sub.trim();
  if ((SEASONING_SUBS as readonly string[]).includes(t)) return t as SeasoningSub;
  if ((LEGACY_SEASONING_SUBS as readonly string[]).includes(t)) return '中草藥(八角/桂皮等)';
  if (t === LEGACY_OTHER_SUB) return '其他調味';
  return null;
}

/** 單筆食材支出：是否計入 COGS */
export function ledgerEntryContributesToCOGS(e: AccountingLedgerEntry): boolean {
  return e.flowType === 'expense' && e.category === FOOD_EXPENSE_CATEGORY && normalizeSubToMainBucket(e.subCategory) !== null;
}

/** 單筆：是否計入滷汁成本（僅頂層「滷料」類別） */
export function ledgerEntryContributesToSeasoning(e: AccountingLedgerEntry): boolean {
  return e.flowType === 'expense' && e.category === MARINADE_EXPENSE_CATEGORY;
}

/** UI：滷料大項 */
export function ledgerEntryHasMarinadeTag(e: AccountingLedgerEntry): boolean {
  return e.flowType === 'expense' && e.category === MARINADE_EXPENSE_CATEGORY;
}

/** 舊資料：滷料子項誤列在「食材支出」 */
export function ledgerEntryHasMisplacedSeasoningUnderFood(e: AccountingLedgerEntry): boolean {
  return (
    e.flowType === 'expense' &&
    e.category === FOOD_EXPENSE_CATEGORY &&
    normalizeSubToSeasoningBucket(e.subCategory) !== null
  );
}

export function ledgerMarinadeGroupLabel(e: AccountingLedgerEntry): typeof MARINADE_GROUP_LABEL | null {
  return ledgerEntryHasMarinadeTag(e) ? MARINADE_GROUP_LABEL : null;
}

export type MarinadeExpenseAnalysis = {
  totalMarinadeExpense: number;
  bySeasoningSub: Record<SeasoningSub, number>;
  legacyCategoryLump: number;
  spanDays: number;
  avgDailyMarinade: number;
  pieRows: { name: string; value: number }[];
};

function daysInclusiveBetween(startYmd: string, endYmd: string): number {
  const [y0, m0, d0] = startYmd.split('-').map(Number);
  const [y1, m1, d1] = endYmd.split('-').map(Number);
  const a = new Date(y0, m0 - 1, d0);
  const b = new Date(y1, m1 - 1, d1);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 1;
  return Math.max(1, Math.floor((b.getTime() - a.getTime()) / 86400000) + 1);
}

/**
 * 滷料支出分析（區間內）：僅 category「滷料」；無法對應子類者併入 legacy 塊。
 */
export function computeMarinadeExpenseAnalysis(
  entries: AccountingLedgerEntry[],
  rangeLo: string,
  rangeHi: string
): MarinadeExpenseAnalysis {
  const lo = rangeLo <= rangeHi ? rangeLo : rangeHi;
  const hi = rangeLo <= rangeHi ? rangeHi : rangeLo;
  const inRange = entries.filter((e) => e.dateYmd >= lo && e.dateYmd <= hi && e.flowType === 'expense');

  const bySeasoningSub = Object.fromEntries(SEASONING_SUBS.map((s) => [s, 0])) as Record<SeasoningSub, number>;
  let legacyCategoryLump = 0;

  for (const e of inRange) {
    if (e.category !== MARINADE_EXPENSE_CATEGORY) continue;
    const bucket = normalizeSubToSeasoningBucket(e.subCategory);
    if (bucket) bySeasoningSub[bucket] += e.amount;
    else legacyCategoryLump += e.amount;
  }

  const seasoningCoreTotal = SEASONING_SUBS.reduce((sum, k) => sum + bySeasoningSub[k], 0);
  const totalMarinadeExpense = seasoningCoreTotal + legacyCategoryLump;
  const spanDays = daysInclusiveBetween(lo, hi);
  const avgDailyMarinade = totalMarinadeExpense / spanDays;

  const pieRows: { name: string; value: number }[] = [];
  for (const sub of SEASONING_SUBS) {
    if (bySeasoningSub[sub] > 0) pieRows.push({ name: sub, value: bySeasoningSub[sub] });
  }
  if (legacyCategoryLump > 0) {
    pieRows.push({ name: '未指定子類／其他', value: legacyCategoryLump });
  }

  return {
    totalMarinadeExpense,
    bySeasoningSub,
    legacyCategoryLump,
    spanDays,
    avgDailyMarinade,
    pieRows,
  };
}

/**
 * 本月：Total_COGS＝「食材支出」且為主食材子類；Total_Seasoning＝頂層「滷料」類別（整筆）。
 */
export function sumFoodExpenseCOGSAndSeasoningForMonth(ym: string): {
  totalCOGS: number;
  totalSeasoning: number;
} {
  const rows = listAccountingLedgerEntriesForMonth(ym).filter((e) => e.flowType === 'expense');
  let totalCOGS = 0;
  let totalSeasoning = 0;
  for (const e of rows) {
    if (e.category === MARINADE_EXPENSE_CATEGORY) {
      totalSeasoning += e.amount;
      continue;
    }
    if (e.category === FOOD_EXPENSE_CATEGORY && normalizeSubToMainBucket(e.subCategory)) {
      totalCOGS += e.amount;
    }
  }
  return { totalCOGS, totalSeasoning };
}

/** 「食材支出」進貨明細用標籤（不含滷料子項；滷料請見大項「滷料」） */
export function canonicalIngredientSpendLabel(sub: string | undefined): string | null {
  const m = normalizeSubToMainBucket(sub);
  if (m) return m;
  return null;
}

export type IngredientDetailRow = { name: string; value: number; pctOfIngredient: number };

/**
 * 本月「食材支出」各子項金額與占食材支出％（供進貨明細分析）。
 */
export function ingredientSubSpendBreakdownForMonth(ym: string): {
  rows: IngredientDetailRow[];
  totalIngredientExpense: number;
} {
  const prefix = ym.length === 7 ? ym : ym.slice(0, 7);
  const rowsIn = listAccountingLedgerEntries().filter(
    (e) => e.flowType === 'expense' && e.category === FOOD_EXPENSE_CATEGORY && e.dateYmd.startsWith(prefix)
  );
  const MISPLACED = '滷汁配料（請改列「滷料」大項）';
  const byLabel = new Map<string, number>();
  for (const e of rowsIn) {
    const main = canonicalIngredientSpendLabel(e.subCategory);
    if (main) {
      byLabel.set(main, (byLabel.get(main) ?? 0) + e.amount);
      continue;
    }
    if (normalizeSubToSeasoningBucket(e.subCategory)) {
      byLabel.set(MISPLACED, (byLabel.get(MISPLACED) ?? 0) + e.amount);
      continue;
    }
    const fallback = e.subCategory?.trim() ? e.subCategory.trim() : '未分類子項';
    byLabel.set(fallback, (byLabel.get(fallback) ?? 0) + e.amount);
  }
  const totalIngredientExpense = rowsIn.reduce((s, e) => s + e.amount, 0);
  const rows: IngredientDetailRow[] = Array.from(byLabel.entries())
    .map(([name, value]) => ({
      name,
      value,
      pctOfIngredient: totalIngredientExpense > 0 ? (value / totalIngredientExpense) * 100 : 0,
    }))
    .sort((a, b) => b.value - a.value);
  return { rows, totalIngredientExpense };
}

function filterLedgerEntriesForRole(rows: AccountingLedgerEntry[]): AccountingLedgerEntry[] {
  const ctx = getDataScopeContext();
  if (ctx.role !== 'employee') return rows;
  return rows.filter(
    (e) =>
      isLedgerEntryVisibleToStoreEmployee(e) &&
      isLedgerEntryCreatedByEmployeeUser(e.createdByUserId),
  );
}

/** 所有紀錄（新→舊）：僅目前身分對應之 scope；店員可看同店其他員工登記，不含管理員／加盟主 */
export function listAccountingLedgerEntries(): AccountingLedgerEntry[] {
  const scopeId = resolveAccountingLedgerScopeId();
  const s = loadStore();
  return sortEntries(filterLedgerEntriesForRole(s.byScope[scopeId] ?? []));
}

/**
 * 指定 scope 之紀錄（新→舊）。僅儀表板「檢視某加盟店」等需跨 scope 讀取時使用，不影響收入與支出列表。
 */
export function listAccountingLedgerEntriesForScopeId(scopeId: string): AccountingLedgerEntry[] {
  if (!scopeId) return [];
  const s = loadStore();
  return sortEntries(s.byScope[scopeId] ?? []);
}

/** 依 YYYY-MM 篩選 */
export function listAccountingLedgerEntriesForMonth(ym: string): AccountingLedgerEntry[] {
  const prefix = ym.length === 7 ? ym : ym.slice(0, 7);
  return listAccountingLedgerEntries().filter((e) => e.dateYmd.startsWith(prefix));
}

export type NewAccountingLedgerInput = {
  procurementOrderId?: string;
  dateYmd: string;
  flowType: AccountingFlowType;
  category: AccountingCategory;
  subCategory?: string | null;
  note: string;
  amount: number;
};

export function appendAccountingLedgerEntry(input: NewAccountingLedgerInput): AccountingLedgerEntry {
  const s = loadStore();
  const ctx = getDataScopeContext();
  if (
    ctx.role === 'employee' &&
    isDirectStorePayrollLedgerExpense({ flowType: input.flowType, category: input.category })
  ) {
    throw new Error('直營店員工無法登記薪資支出');
  }
  const scopeId = resolveAccountingLedgerScopeId();
  const rows = s.byScope[scopeId] ?? [];
  const procurementOrderId = input.procurementOrderId?.trim();
  const automaticId = procurementOrderId ? `procurement:${JSON.stringify([scopeId, procurementOrderId])}` : undefined;
  if (automaticId) {
    const existing = rows.find((row) => row.id === automaticId);
    if (existing) return existing;
    if (s.deletedById?.[automaticId]) throw new Error('此叫貨單的自動記帳已刪除，請至流水帳核對，系統不會重複建立。');
  }
  const now = new Date().toISOString();
  const uid = ctx.userId.trim();
  const createdByName = uid ? resolveUserDisplayNameById(uid)?.trim() || undefined : undefined;
  const entry: AccountingLedgerEntry = {
    id: automaticId ?? newId(),
    dateYmd: input.dateYmd,
    flowType: input.flowType,
    category: input.category,
    subCategory: normalizeSubCategoryOnSave(input.category, input.subCategory),
    note: input.note.trim(),
    amount: input.amount,
    createdAt: now,
    updatedAt: now,
    scopeId,
    ...(uid ? { createdByUserId: uid, createdByName } : {}),
  };
  const finalized = coerceEntry(entry);
  rows.push(finalized);
  s.byScope[scopeId] = rows;
  saveStore(s);
  return finalized;
}

export function removeAccountingLedgerEntry(id: string): boolean {
  const s = loadStore();
  const ctx = getDataScopeContext();
  const scopeId = resolveAccountingLedgerScopeId();
  const prev = s.byScope[scopeId] ?? [];
  const hit = prev.find((e) => e.id === id);
  if (!hit) return false;
  if (ctx.role === 'employee' && !canSessionEmployeeMaintainLedgerEntry(hit)) {
    return false;
  }
  const next = prev.filter((e) => e.id !== id);
  if (next.length === prev.length) return false;
  s.byScope[scopeId] = next;
  s.deletedById = { ...s.deletedById, [id]: new Date().toISOString() };
  saveStore(s);
  return true;
}

export type AccountingLedgerUpdate = {
  dateYmd: string;
  flowType: AccountingFlowType;
  category: AccountingCategory;
  subCategory?: string | null;
  note: string;
  amount: number;
};

export function updateAccountingLedgerEntry(id: string, patch: AccountingLedgerUpdate): boolean {
  const s = loadStore();
  const ctx = getDataScopeContext();
  const scopeId = resolveAccountingLedgerScopeId();
  const i = (s.byScope[scopeId] ?? []).findIndex((e) => e.id === id);
  if (i < 0) return false;
  const prev = s.byScope[scopeId]![i];
  if (ctx.role === 'employee') {
    if (
      !canSessionEmployeeMaintainLedgerEntry(prev) ||
      !isLedgerEntryVisibleToStoreEmployee({
        flowType: patch.flowType,
        category: patch.category,
      })
    ) {
      return false;
    }
  }
  const now = new Date().toISOString();
  s.byScope[scopeId]![i] = coerceEntry({
    ...prev,
    dateYmd: patch.dateYmd,
    flowType: patch.flowType,
    category: patch.category,
    subCategory: normalizeSubCategoryOnSave(patch.category, patch.subCategory),
    note: patch.note.trim(),
    amount: patch.amount,
    updatedAt: now,
  });
  saveStore(s);
  return true;
}

export function listAccountingLedgerEntriesInDateRange(startYmd: string, endYmd: string): AccountingLedgerEntry[] {
  const a = startYmd <= endYmd ? startYmd : endYmd;
  const b = startYmd <= endYmd ? endYmd : startYmd;
  return listAccountingLedgerEntries().filter((e) => e.dateYmd >= a && e.dateYmd <= b);
}

export function sumAccountingLedgerForMonth(ym: string, flow: AccountingFlowType): number {
  return listAccountingLedgerEntriesForMonth(ym)
    .filter((e) => e.flowType === flow)
    .reduce((acc, e) => acc + e.amount, 0);
}
