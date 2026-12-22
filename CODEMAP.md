# 達客 ERP 功能索引

先按功能找入口，再追查寫入點和相關測試。執行 `node tools/locate.cjs 儲存盤點` 可找畫面文字，執行 `node tools/locate.cjs updateStallCountSnapshotByOrderId` 可找定義範圍與呼叫點。加上目錄或檔名可縮小範圍，例如 `node tools/locate.cjs saveStallEdit src/views/SalesRecord.tsx`。省略所有參數會列出目前原始碼和測試檔清單。工具使用專案原有的 TypeScript，只讀取檔案。

下表路徑從 src 開始。沒有本機專案時，先用 GitHub 搜尋符號，再按行讀取相關段落。

| 功能 | 畫面或入口 | 相關資料與關鍵字 |
|---|---|---|
| 登入、導覽與角色 | App.tsx、components/Sidebar.tsx、views/LoginScreen.tsx | lib/authSession.ts、lib/sidebarNavConfig.ts、lib/dataScope.ts |
| 權限與員工隸屬 | views/Permissions.tsx | lib/systemUsersStorage.ts、canAccessOrderInManagementList |
| 訂單、核對、收款 | views/Orders.tsx、CheckGoods.tsx、Receive.tsx、AdjustPick.tsx、Dues.tsx | lib/orderHistoryStorage.ts、updateEditableOrderLinesById、markBatchReceived |
| 營運概況與排名 | views/Dashboard.tsx、Sales.tsx | salesDays.ts、lib/directStallDayEconomics.ts、lib/financeLib.ts |
| 批貨與下單 | views/Procurement.tsx | lib/supplyCatalog.ts、appendProcurementOrderEntry |
| 攤上盤點與估算 | views/StallInventory.tsx、Thumb.tsx | lib/stallMath.ts、lib/stallInventoryStorage.ts、commitStallInventoryComplete |
| 銷售紀錄與更正 | views/SalesRecord.tsx、views/sr.css | saveStallEdit、updateStallCountSnapshotByOrderId、lib/orderStallDisplayRevenue.ts |
| 收支與落差 | views/Accounting.tsx | lib/accountingLedgerStorage.ts、lib/financeLib.ts |
| 商品、成本、庫存 | views/Products.tsx、views/ItemCatalogSettings.tsx、components/CostStructureTable.tsx | lib/supplyCatalog.ts |
| 記名與數據中心 | QtyLog.tsx、views/DataHub.tsx | lib/qtyAudit.ts、專案根目錄 server/quantityAudit.mjs |
| 列印與介面 | receiptEntry.ts、interface.css、lightTheme.css、orderManagement.css、Thumb.css | 搜尋「列印」、print、safe-area |
| 儲存、離線與同步 | services/apiService.ts、services/remoteSyncHub.ts | lib/appDataBundle.ts、lib/workDraftStorage.ts、根目錄 api/sync-bundle.js |

搜尋結果是定位線索。修改金額、權限或同步時，仍需檢查使用端、伺服器端與相關測試。檢查未使用宣告可執行 `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`，保留有副作用的初始化、Hook、相容性處理和仍會參與樣式建置的字串。
