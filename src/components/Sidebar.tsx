import {
  LayoutDashboard,
  Package,
  Users,
  ShoppingCart,
  ShoppingBasket,
  Receipt,
  Wallet,
  LogOut,
  Boxes,
  ListOrdered,
  GripVertical,
  ChevronUp,
  ChevronDown,
  Database,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, startTransition, type DragEvent } from 'react';
import { getDefaultMainNavIdsForRole, type MainNavId } from '../lib/sidebarNavConfig';
import {
  applySavedNavOrder,
  flushNavOrderRemoteSync,
  loadNavOrderForRole,
  saveNavOrderForRole,
} from '../lib/sidebarNavOrderStorage';
import { cn } from '../lib/utils';
import type { MobileSidebarSwipeHandlers } from '../hooks/useMobileSidebarSwipe';
import ThemeToggleButton from './ThemeToggleButton';

interface SidebarProps {
  currentView: string;
  setCurrentView: (view: string) => void;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  userRole: string;
  isSuperAdmin: boolean;
  onLogout: () => void;
  /** 手機遮罩層滑動關閉側欄 */
  overlaySwipe?: Pick<
    MobileSidebarSwipeHandlers,
    'onTouchStart' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel'
  >;
}

const navItemById: Record<
  MainNavId,
  { id: MainNavId; label: string; icon: typeof LayoutDashboard }
> = {
  dashboard: { id: 'dashboard', label: '營運概況', icon: LayoutDashboard },
  orders: { id: 'orders', label: '訂單管理', icon: ShoppingCart },
  products: { id: 'products', label: '產品與成本庫存', icon: Package },
  procurement: { id: 'procurement', label: '批貨與下單', icon: ShoppingBasket },
  stallInventory: { id: 'stallInventory', label: '攤上盤點', icon: Boxes },
  salesRecord: { id: 'salesRecord', label: '銷售紀錄', icon: Receipt },
  accounting: { id: 'accounting', label: '收入與支出', icon: Wallet },
};

/** 加盟主與總部部分標籤／圖示不同 */
const franchiseeNavOverrides: Partial<
  Record<MainNavId, { label: string; icon: typeof LayoutDashboard }>
> = {
  dashboard: { label: '我的營運概況', icon: LayoutDashboard },
  procurement: { label: '批貨與下單', icon: ShoppingCart },
  orders: { label: '訂單管理', icon: ListOrdered },
};

const employeeNavOverrides: Partial<
  Record<MainNavId, { label: string; icon: typeof LayoutDashboard }>
> = {
  orders: { label: '訂單管理', icon: ListOrdered },
};

type NavItem = { id: MainNavId; label: string; icon: typeof LayoutDashboard };

function defaultItemsForRole(userRole: string): NavItem[] {
  const overrides = userRole === 'franchisee' ? franchiseeNavOverrides : userRole === 'employee' ? employeeNavOverrides : null;
  return getDefaultMainNavIdsForRole(userRole).map((id) => {
    const base = navItemById[id];
    const o = overrides?.[id];
    return o ? { ...base, label: o.label, icon: o.icon } : base;
  });
}

function arrayMove<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return list;
  }
  const next = list.slice();
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m!);
  return next;
}

export default function Sidebar({
  currentView,
  setCurrentView,
  isOpen,
  setIsOpen,
  userRole,
  isSuperAdmin,
  onLogout,
  overlaySwipe,
}: SidebarProps) {
  const [savedOrder, setSavedOrder] = useState<string[] | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [optimisticView, setOptimisticView] = useState(currentView);

  useEffect(() => {
    setOptimisticView(currentView);
  }, [currentView]);

  const navigateTo = useCallback(
    (view: string) => {
      setOptimisticView(view);
      startTransition(() => setCurrentView(view));
      setIsOpen(false);
    },
    [setCurrentView, setIsOpen],
  );

  const baseMenu = useMemo(() => defaultItemsForRole(userRole), [userRole]);

  useEffect(() => {
    setSavedOrder(loadNavOrderForRole(userRole));
  }, [userRole]);

  const menuItems = useMemo(() => {
    const merged = applySavedNavOrder(baseMenu, userRole, savedOrder);
    const seen = new Set(merged.map((item) => item.id));
    const trailing = baseMenu.filter((item) => !seen.has(item.id));
    return trailing.length > 0 ? [...merged, ...trailing] : merged;
  }, [baseMenu, userRole, savedOrder]);

  const persistNewOrder = useCallback(
    (next: NavItem[]) => {
      const ids = next.map((x) => x.id);
      saveNavOrderForRole(userRole, ids);
      setSavedOrder(ids);
    },
    [userRole]
  );

  const moveItem = useCallback(
    (from: number, to: number) => {
      if (!reorderMode) return;
      const next = arrayMove(menuItems, from, to);
      persistNewOrder(next);
    },
    [reorderMode, menuItems, persistNewOrder]
  );

  const onDragStart = (index: number) => (e: DragEvent) => {
    e.dataTransfer.setData('text/plain', String(index));
    e.dataTransfer.effectAllowed = 'move';
    setDragFrom(index);
  };

  const onDragEnd = () => {
    setDragFrom(null);
  };

  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const onDrop = (toIndex: number) => (e: DragEvent) => {
    e.preventDefault();
    const from = Number.parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (!Number.isFinite(from)) return;
    moveItem(from, toIndex);
    setDragFrom(null);
  };

  return (
    <>
      <div
        role="presentation"
        aria-hidden={!isOpen}
        className={cn(
          'fixed inset-0 z-40 overscroll-none bg-black/50 md:hidden',
          overlaySwipe ? 'touch-pan-x' : 'touch-none',
          isOpen ? 'block' : 'hidden',
        )}
        onClick={() => setIsOpen(false)}
        onTouchStart={overlaySwipe?.onTouchStart}
        onTouchMove={overlaySwipe?.onTouchMove}
        onTouchEnd={overlaySwipe?.onTouchEnd}
        onTouchCancel={overlaySwipe?.onTouchCancel}
      />
      <aside
        id="app-sidebar-drawer"
        className={cn(
          'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 flex w-64 max-md:max-w-[85vw] flex-col border-r border-ds bg-ds-sidebar py-6 transition-transform duration-200 ease-in-out max-md:overscroll-y-contain max-md:pl-[env(safe-area-inset-left)] md:static md:shrink-0',
          isOpen ? 'translate-x-0' : 'max-md:-translate-x-full',
        )}
      >
        <div className="flex items-center gap-3 px-4 mb-3">
          <div className="w-10 h-10 shrink-0 rounded-lg overflow-hidden border border-ds bg-ds-surface shadow-lg shadow-black/10">
            <img
              src="/brand-logo-v2.png"
              alt="達客東山鴨頭 Logo"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-wide text-ds-primary">達客東山鴨頭</h1>
            <p className="text-[0.625rem] text-ds-muted uppercase tracking-widest">職人數據管理</p>
          </div>
          <ThemeToggleButton />
        </div>

        <div className="px-4 mb-2 flex items-center justify-between gap-2 min-h-8">
          {reorderMode ? (
            <>
              <p className="text-[0.6875rem] text-zinc-500 leading-snug">拖曳 <GripVertical className="inline w-3 h-3 align-text-bottom" /> 或使用箭頭；完成後點右側</p>
              <button
                type="button"
                onClick={() => {
                  setReorderMode(false);
                  setDragFrom(null);
                  void flushNavOrderRemoteSync();
                }}
                className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-lg bg-amber-600/20 text-amber-200 border border-amber-600/50 hover:bg-amber-600/30"
              >
                完成
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setReorderMode(true)}
              className="text-[0.6875rem] text-zinc-500 hover:text-amber-400/90 transition-colors w-full text-left"
            >
              調整導覽列順序
            </button>
          )}
        </div>

        <nav
          className="flex-1 px-2 space-y-0.5 overflow-y-auto"
          role="list"
          aria-label="主要選單"
        >
          {menuItems.map((item, index) => {
            const Icon = item.icon;
            const isActive = !reorderMode && optimisticView === item.id;
            if (reorderMode) {
              return (
                <div
                  key={item.id}
                  role="listitem"
                  draggable
                  onDragStart={onDragStart(index)}
                  onDragEnd={onDragEnd}
                  onDragOver={onDragOver}
                  onDrop={onDrop(index)}
                  className={cn(
                    'flex items-center gap-1 rounded-lg border border-zinc-800/80 bg-zinc-900/40 p-1.5 pr-0',
                    dragFrom === index && 'opacity-60'
                  )}
                >
                  <div
                    className="flex items-center justify-center w-8 shrink-0 text-zinc-500 cursor-grab active:cursor-grabbing touch-none"
                    title="拖曳以排序"
                  >
                    <GripVertical size={18} />
                  </div>
                  <div className="min-w-0 flex-1 flex items-center gap-2 py-1.5">
                    <Icon size={18} className="text-zinc-400 shrink-0" />
                    <span className="font-medium text-sm text-zinc-300 truncate">{item.label}</span>
                  </div>
                  <div className="flex flex-col shrink-0 border-l border-zinc-800/80 self-stretch">
                    <button
                      type="button"
                      onClick={() => moveItem(index, index - 1)}
                      disabled={index === 0}
                      className="flex-1 px-1.5 text-zinc-500 hover:text-amber-400 disabled:opacity-25 disabled:pointer-events-none"
                      aria-label={`將「${item.label}」上移`}
                    >
                      <ChevronUp size={16} className="mx-auto" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItem(index, index + 1)}
                      disabled={index === menuItems.length - 1}
                      className="flex-1 px-1.5 text-zinc-500 hover:text-amber-400 disabled:opacity-25 disabled:pointer-events-none border-t border-zinc-800/50"
                      aria-label={`將「${item.label}」下移`}
                    >
                      <ChevronDown size={16} className="mx-auto" />
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <button data-action="nav"
                key={item.id}
                role="listitem"
                type="button"
                onClick={() => navigateTo(item.id)}
                className={cn(
                  'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors duration-200',
                  isActive
                    ? 'bg-amber-600/10 border-r-4 border-amber-600 text-amber-500'
                    : 'text-zinc-400 hover:bg-zinc-800/90'
                )}
              >
                <Icon size={20} className={isActive ? 'text-amber-500' : 'text-zinc-400'} />
                <span className="font-medium text-left">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex-shrink-0 space-y-1 border-t border-zinc-800 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {userRole === 'admin' && (
            <button
              type="button"
              onClick={() => {
                if (reorderMode) return;
                navigateTo('dataHub');
              }}
              disabled={reorderMode}
              className={cn(
                'w-full flex items-center gap-3 p-3 transition-colors duration-200 rounded-lg',
                reorderMode && 'opacity-40 pointer-events-none',
                !reorderMode && optimisticView === 'dataHub'
                  ? 'bg-amber-600/10 border-r-4 border-amber-600 text-amber-500'
                  : 'text-zinc-400 hover:bg-zinc-800'
              )}
            >
              <Database
                size={20}
                className={!reorderMode && optimisticView === 'dataHub' ? 'text-amber-500' : 'text-zinc-400'}
              />
              <span className="font-medium">數據中心</span>
            </button>
          )}
          {userRole === 'admin' && (
            <button
              type="button"
              onClick={() => {
                if (reorderMode) return;
                navigateTo('permissions');
              }}
              disabled={reorderMode}
              className={cn(
                'w-full flex items-center gap-3 p-3 transition-colors duration-200 rounded-lg',
                reorderMode && 'opacity-40 pointer-events-none',
                !reorderMode && optimisticView === 'permissions'
                  ? 'bg-amber-600/10 border-r-4 border-amber-600 text-amber-500'
                  : 'text-zinc-400 hover:bg-zinc-800'
              )}
            >
              <Users
                size={20}
                className={!reorderMode && optimisticView === 'permissions' ? 'text-amber-500' : 'text-zinc-400'}
              />
              <span className="font-medium">權限編輯</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (reorderMode) return;
              onLogout();
              setIsOpen(false);
            }}
            className="w-full flex items-center gap-3 p-3 text-zinc-400 hover:bg-zinc-800 transition-colors duration-200 rounded-lg disabled:opacity-40"
            disabled={reorderMode}
          >
            <LogOut size={20} className="text-zinc-400" />
            <span className="font-medium">登出系統</span>
          </button>
        </div>
      </aside>
    </>
  );
}
