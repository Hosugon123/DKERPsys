import { beforeEach, expect, it, vi } from 'vitest';
import {
  buildDongshanDataBundle,
  DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT,
  DONGSHAN_EXPORT_STORAGE_KEYS,
  importDongshanDataBundle,
  mergeDongshanBundlesLocalWinsDirty,
  type DongshanDataBundleV1,
  type DongshanStorageKey,
} from './appDataBundle';
import { isMultiDeviceRecordMergeKey } from './bundleRecordMerge';

beforeEach(() => localStorage.clear());
const settings = DONGSHAN_EXPORT_STORAGE_KEYS.filter((key) =>
  !isMultiDeviceRecordMergeKey(key) && key !== 'dongshan_deleted_order_ids_v1');

it.each(settings)('honors explicit cloud null for non-record setting %s', (key) => {
  localStorage.setItem(key, 'stale-local');
  const local = buildDongshanDataBundle();
  const cloud = { ...local, keys: { [key]: null } };
  const merged = mergeDongshanBundlesLocalWinsDirty(local, cloud, []);
  expect(merged.keys[key]).toBeNull();
  const onImport = vi.fn();
  window.addEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, onImport);
  try {
    expect(importDongshanDataBundle(merged).ok).toBe(true);
    expect(localStorage.getItem(key)).toBeNull();
    expect(onImport).toHaveBeenCalledOnce();
  } finally { window.removeEventListener(DONGSHAN_DATA_BUNDLE_IMPORTED_EVENT, onImport); }
});

it('inherits only omitted cloud keys, not explicit empty strings', () => {
  const key: DongshanStorageKey = 'dongshan_user_catalog_v2';
  localStorage.setItem(key, 'local');
  const local = buildDongshanDataBundle();
  expect(mergeDongshanBundlesLocalWinsDirty(local, { ...local, keys: {} }, []).keys[key]).toBe('local');
  expect(mergeDongshanBundlesLocalWinsDirty(local, { ...local, keys: { [key]: '' } }, []).keys[key]).toBe('');
});

it('still preserves deliberately dirty local changes, including local null', () => {
  const key: DongshanStorageKey = 'dongshan_user_catalog_v2';
  const local = buildDongshanDataBundle();
  const cloud: DongshanDataBundleV1 = { ...local, keys: { [key]: 'cloud' } };
  expect(mergeDongshanBundlesLocalWinsDirty(local, cloud, [key]).keys[key]).toBeNull();
  local.keys[key] = 'local-edit';
  cloud.keys[key] = null;
  expect(mergeDongshanBundlesLocalWinsDirty(local, cloud, [key]).keys[key]).toBe('local-edit');
});
