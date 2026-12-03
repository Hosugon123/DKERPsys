import { compressToUTF16, decompressFromUTF16 } from 'lz-string';

const COMPRESSED_PREFIX = '__DKERP_LZ16_V1__';
const MIN_COMPRESS_CHARS = 1024;

const COMPRESSIBLE_KEYS = new Set<string>([
  'dongshan_accounting_ledger_v1',
  'dongshan_order_history_v1',
  'dongshan_franchise_mgmt_orders_v1',
  'dongshan_stall_inventory_v1',
  'dongshan_sales_records_v1',
  'dongshan_franchisee_retail_v1',
  'dongshan_data_archives_v1',
]);

let installed = false;

function shouldCompressKey(key: string): boolean {
  return COMPRESSIBLE_KEYS.has(key);
}

export function encodeLocalStorageValue(key: string, value: string): string {
  if (!shouldCompressKey(key) || value.length < MIN_COMPRESS_CHARS) return value;
  const compressed = compressToUTF16(value);
  if (!compressed) return value;
  const encoded = `${COMPRESSED_PREFIX}${compressed}`;
  return encoded.length < value.length ? encoded : value;
}

export function decodeLocalStorageValue(value: string | null): string | null {
  if (value == null || !value.startsWith(COMPRESSED_PREFIX)) return value;
  const decoded = decompressFromUTF16(value.slice(COMPRESSED_PREFIX.length));
  return decoded ?? value;
}

export function installCompressedLocalStorage(): void {
  if (installed || typeof window === 'undefined' || !window.localStorage) return;
  const proto = Object.getPrototypeOf(window.localStorage) as Storage;
  const originalGetItem = proto.getItem;
  const originalSetItem = proto.setItem;
  const decodedByStorage = new WeakMap<Storage, Map<string, { encoded: string; decoded: string }>>();

  function cacheFor(storage: Storage) {
    let cache = decodedByStorage.get(storage);
    if (!cache) { cache = new Map(); decodedByStorage.set(storage, cache); }
    return cache;
  }

  Object.defineProperty(proto, 'getItem', {
    configurable: true,
    writable: true,
    value(this: Storage, key: string) {
      const value = originalGetItem.call(this, key);
      if (!shouldCompressKey(key)) return decodeLocalStorageValue(value);
      const cache = cacheFor(this);
      const hit = cache.get(key);
      // Always compare native storage first so another tab's write invalidates the cache.
      if (hit && hit.encoded === value) return hit.decoded;
      if (value == null || !value.startsWith(COMPRESSED_PREFIX)) {
        cache.delete(key);
        return value;
      }
      const decoded = decodeLocalStorageValue(value)!;
      cache.set(key, { encoded: value, decoded });
      return decoded;
    },
  });

  Object.defineProperty(proto, 'setItem', {
    configurable: true,
    writable: true,
    value(this: Storage, key: string, value: string) {
      const decoded = String(value);
      const encoded = encodeLocalStorageValue(key, decoded);
      const result = originalSetItem.call(this, key, encoded);
      if (shouldCompressKey(key)) {
        const cache = cacheFor(this);
        if (encoded.startsWith(COMPRESSED_PREFIX)) cache.set(key, { encoded, decoded });
        else cache.delete(key);
      }
      return result;
    },
  });

  installed = true;
}
