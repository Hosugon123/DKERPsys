const ORDER_KEYS = ['dongshan_order_history_v1', 'dongshan_franchise_mgmt_orders_v1'];
const at = (row) => Date.parse(row?.updatedAt ?? row?.createdAt ?? '') || 0;

function ordersById(bundle) {
  const byId = new Map();
  for (const key of ORDER_KEYS) {
    const text = bundle?.keys?.[key];
    if (text == null || text === '') continue;
    const rows = JSON.parse(text);
    if (!Array.isArray(rows)) throw new Error('Invalid order store');
    for (const row of rows) {
      if (!row || typeof row.id !== 'string') continue;
      const previous = byId.get(row.id);
      if (!previous) { byId.set(row.id, row); continue; }
      const newer = at(row) >= at(previous) ? row : previous;
      const older = newer === row ? previous : row;
      const snapshot = at(row.stallCountSnapshot) >= at(previous.stallCountSnapshot)
        ? row.stallCountSnapshot : previous.stallCountSnapshot;
      byId.set(row.id, { ...older, ...newer, ...(snapshot ? { stallCountSnapshot: snapshot } : {}) });
    }
  }
  return byId;
}

function allocations(orders) {
  const byBasis = new Map();
  for (const order of orders.values()) {
    if (order.status === '已取消') continue;
    const basisIds = new Set([order.procurementDeductionBasisOrderId, ...(order.procurementDeductionBasisOrderIds ?? [])].filter((id) => typeof id === 'string' && id));
    for (const id of basisIds) {
      const totals = byBasis.get(id) ?? new Map();
      for (const [productId, value] of Object.entries(order.procurementDeductionAppliedQtyByBasisOrderId?.[id] ?? {})) {
        const qty = Number(value);
        if (Number.isFinite(qty) && qty > 0) totals.set(productId, (totals.get(productId) ?? 0) + qty);
      }
      byBasis.set(id, totals);
    }
  }
  return byBasis;
}

/** Reject only increases beyond a source's frozen stock; historical repairs may still reduce an old excess. */
export function findCarryOverallocation(candidate, cloud) {
  if (ORDER_KEYS.every((key) => candidate?.keys?.[key] === cloud?.keys?.[key])) return null;
  const nextOrders = ordersById(candidate);
  const cloudOrders = ordersById(cloud);
  const previousSubmissions = new Map();
  for (const order of cloudOrders.values()) {
    if (order.status === '已取消' || !order.procurementSubmissionId) continue;
    const key = JSON.stringify([order.scopeId ?? '', order.actorUserId ?? '', order.procurementSubmissionId]);
    const ids = previousSubmissions.get(key) ?? new Set();
    ids.add(order.id); previousSubmissions.set(key, ids);
  }
  const submissions = new Map();
  for (const order of nextOrders.values()) {
    if (order.status === '已取消' || typeof order.procurementSubmissionId !== 'string' || !order.procurementSubmissionId) continue;
    const key = JSON.stringify([order.scopeId ?? '', order.actorUserId ?? '', order.procurementSubmissionId]);
    const first = submissions.get(key);
    if (first && (!previousSubmissions.get(key)?.has(order.id) || !previousSubmissions.get(key)?.has(first.id))) {
      return { kind: 'duplicate_submission', submissionId: order.procurementSubmissionId, orderIds: [first.id, order.id] };
    }
    submissions.set(key, order);
  }
  const next = allocations(nextOrders);
  const previous = allocations(cloudOrders);
  for (const [basisId, totals] of next) {
    const source = nextOrders.get(basisId) ?? cloudOrders.get(basisId);
    const snapshot = source?.stallCountSnapshot ?? cloudOrders.get(basisId)?.stallCountSnapshot;
    if (!snapshot) continue;
    for (const [productId, qty] of totals) {
      const before = previous.get(basisId)?.get(productId) ?? 0;
      if (qty <= before + 0.000001) continue;
      const name = source.lines?.find((line) => line.productId === productId)?.name;
      const lines = snapshot.countedLines ?? snapshot.lines;
      const raw = lines?.[productId]?.remain ?? (name ? lines?.[name]?.remain : undefined);
      if (raw == null || raw === '') continue;
      const available = Number(raw);
      if (Number.isFinite(available) && available >= 0 && qty > available + 0.000001) {
        return { kind: 'carry_overallocation', basisId, productId, allocated: qty, available };
      }
    }
  }
  return null;
}
