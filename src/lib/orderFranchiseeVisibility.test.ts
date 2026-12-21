import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOrderHistory,loadFranchiseManagementOrders,orderMatchesSessionScope,listOrdersWithStallCountCompleted } from './orderHistoryStorage';

const FRANCHISEE_USER = 'franchisee-1';
const HQ_EMPLOYEE = 'hq-emp-1';

const session=vi.hoisted(()=>({userId:'hq-emp-1',role:'employee'}))
vi.mock('./authSession', () => ({
  readSession: () => session,
}));

vi.mock('./systemUsersStorage', () => ({
  listSystemUsers: () => [
    {id:'boss',role:'admin'},
    {id:'staff-a',role:'employee',employeeOrgType:'franchisee',parentFranchiseeUserId:FRANCHISEE_USER},
    {id:'staff-b',role:'employee',employeeOrgType:'franchisee',parentFranchiseeUserId:'franchisee-2'},
    {id:'franchisee-2',role:'franchisee'},
    {id:'missing',role:'employee',employeeOrgType:'franchisee'},
    {
      id: FRANCHISEE_USER,
      name: '加盟主甲',
      role: 'franchisee',
      storeLabel: '測試加盟店',
    },
    {
      id: HQ_EMPLOYEE,
      name: '總部員工',
      role: 'employee',
      employeeOrgType: 'hq',
    },
  ],
}));

vi.mock('./sessionActorDisplayName', () => ({
  getSessionActorDisplayName: () => '',
  resolveUserDisplayNameById: () => '',
}));

vi.mock('./storeCodeStorage', () => ({
  getStoreCode3: () => '001',
  normalizeStoreCode3Digits: (s: string) => s,
}));

describe('loadOrderHistory for HQ employee', () => {
  beforeEach(() => {
    session.userId=HQ_EMPLOYEE;session.role='employee';localStorage.clear();
    localStorage.setItem(
      'dongshan_order_history_v1',
      JSON.stringify([
        {
          id: '0012026060301',
          createdAt: '2026-06-02T22:00:00.000Z',
          orderDateYmd: '2026-06-03',
          updatedAt: '2026-06-02T22:00:00.000Z',
          source: 'procurement',
          status: '待出貨',
          totalAmount: 500,
          payableAmount: 500,
          itemCount: 5,
          lines: [
            {
              productId: 'p1',
              name: '測試',
              unitPrice: 100,
              qty: 5,
              unit: '隻',
            },
          ],
          actorRole: 'franchisee',
          storeLabel: '測試加盟店',
          scopeId: `scope:franchisee:${FRANCHISEE_USER}`,
          actorUserId: FRANCHISEE_USER,
        },
        {
          id: '0012026060302',
          createdAt: '2026-06-03T08:00:00.000Z',
          orderDateYmd: '2026-06-03',
          updatedAt: '2026-06-03T08:00:00.000Z',
          source: 'procurement',
          status: '待出貨',
          totalAmount: 300,
          payableAmount: 300,
          itemCount: 3,
          lines: [
            {
              productId: 'p1',
              name: '測試',
              unitPrice: 100,
              qty: 3,
              unit: '隻',
            },
          ],
          actorRole: 'employee',
          storeLabel: '直營店',
          scopeId: 'scope:hq',
          actorUserId: HQ_EMPLOYEE,
        },
      ]),
    );
    localStorage.setItem('dongshan_franchise_mgmt_orders_v1', JSON.stringify([]));
  });

  it('直營員工僅看直營訂單', () => {
    const list = loadOrderHistory();
    expect(list.some((o) => o.id === '0012026060301')).toBe(false);
    expect(list.some((o) => o.id === '0012026060302')).toBe(true);
  });

  it.each([['hq-emp-1','employee','hq'],['staff-a','employee','a'],['staff-b','employee','b'],['franchisee-1','franchisee','a'],['missing','employee',''],['unknown-user','employee',''],['boss','admin','a,b,hq']])('%s only sees its own orders in both stores and counts',(userId,role,expected)=>{
    Object.assign(session,{userId,role})
    const [a,h]=JSON.parse(localStorage.getItem('dongshan_order_history_v1')!)
    const all=[{...a,id:'a'},{...a,id:'b',scopeId:'scope:franchisee:franchisee-2',actorUserId:'franchisee-2'},{...h,id:'hq'}].map(o=>({...o,status:'已完成',stallCountCompletedAt:o.createdAt,stallCountBasisYmd:o.orderDateYmd}))
    localStorage.setItem('dongshan_order_history_v1',JSON.stringify(all))
    localStorage.setItem('dongshan_franchise_mgmt_orders_v1',JSON.stringify(all))
    for(const rows of [loadOrderHistory(),loadFranchiseManagementOrders(),listOrdersWithStallCountCompleted(),all.filter(o=>orderMatchesSessionScope(o))])
      expect(rows.map(o=>o.id).sort().join(',')).toBe(expected)
  })
  it('does not expose unassigned legacy or conflicting franchise orders to HQ staff',()=>{
    const [a]=JSON.parse(localStorage.getItem('dongshan_order_history_v1')!)
    localStorage.setItem('dongshan_order_history_v1',JSON.stringify([{...a,scopeId:undefined,actorUserId:undefined},{...a,id:'bad',scopeId:'scope:hq'}]))
    expect(loadOrderHistory()).toHaveLength(0)
  })
});