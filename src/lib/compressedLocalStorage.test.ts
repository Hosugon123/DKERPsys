import { describe, expect, it, vi } from 'vitest';
import { decompressFromUTF16 } from 'lz-string';
vi.mock('lz-string', async (original) => {
  const actual = await original<typeof import('lz-string')>();
  const codec = (actual as { default?: typeof actual }).default ?? actual;
  return { ...actual, ...codec, decompressFromUTF16: vi.fn(codec.decompressFromUTF16) };
});
const nativeSetItem = Object.getPrototypeOf(localStorage).setItem;
import {
  decodeLocalStorageValue,
  encodeLocalStorageValue,
  installCompressedLocalStorage,
} from './compressedLocalStorage';

describe('compressed localStorage', () => {
  it('decodes unchanged native data only once across repeated reads', () => {
    installCompressedLocalStorage();
    const key = 'dongshan_order_history_v1';
    const raw = JSON.stringify({ note: 'repeat'.repeat(2000) });
    nativeSetItem.call(localStorage, key, encodeLocalStorageValue(key, raw));
    vi.mocked(decompressFromUTF16).mockClear();
    for (let i = 0; i < 100; i++) expect(localStorage.getItem(key)).toBe(raw);
    expect(decompressFromUTF16).toHaveBeenCalledTimes(1);
  });

  it('sees writes from another tab immediately instead of returning cached quantities', () => {
    installCompressedLocalStorage();
    const key = 'dongshan_order_history_v1';
    const first = JSON.stringify({ qty: 5, note: 'repeat'.repeat(2000) });
    const next = JSON.stringify({ qty: 18, note: 'repeat'.repeat(2000) });
    localStorage.setItem(key, first);
    expect(localStorage.getItem(key)).toBe(first);
    nativeSetItem.call(localStorage, key, encodeLocalStorageValue(key, next));
    expect(localStorage.getItem(key)).toBe(next);
    localStorage.removeItem(key);
    expect(localStorage.getItem(key)).toBeNull();
    nativeSetItem.call(localStorage, key, encodeLocalStorageValue(key, first));
    expect(localStorage.getItem(key)).toBe(first);
    localStorage.clear();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('keeps local and session storage separate and invalidates cached compressed values on plain writes', () => {
    installCompressedLocalStorage();
    const key = 'dongshan_order_history_v1';
    const first = JSON.stringify({ qty: 5, note: 'repeat'.repeat(2000) });
    const next = JSON.stringify({ qty: 18, note: 'repeat'.repeat(2000) });
    localStorage.setItem(key, first);
    sessionStorage.setItem(key, next);
    expect(localStorage.getItem(key)).toBe(first);
    expect(sessionStorage.getItem(key)).toBe(next);
    nativeSetItem.call(localStorage, key, '[]');
    expect(localStorage.getItem(key)).toBe('[]');
  });
  it('大型核心資料底層壓縮，但讀回仍是原始 JSON', () => {
    const rows = Array.from({ length: 300 }, (_, index) => ({
      id: `order-${index}`,
      createdAt: '2026-08-20T00:00:00.000Z',
      updatedAt: '2026-08-20T00:00:00.000Z',
      lines: Array.from({ length: 30 }, (__, lineIndex) => ({
        productId: `p${lineIndex}`,
        name: `品項${lineIndex}`,
        unitPrice: 12.5,
        qty: 100,
        unit: '份',
      })),
    }));
    const raw = JSON.stringify(rows);
    const encoded = encodeLocalStorageValue('dongshan_franchise_mgmt_orders_v1', raw);

    expect(encoded.length).toBeLessThan(raw.length * 0.5);
    expect(decodeLocalStorageValue(encoded)).toBe(raw);
  });

  it('安裝後透明攔截 setItem/getItem，既有程式不用改讀寫方式', () => {
    installCompressedLocalStorage();
    const raw = JSON.stringify(Array.from({ length: 200 }, (_, index) => ({
      id: `order-${index}`,
      storeLabel: '直營店',
      note: 'repeat-repeat-repeat-repeat-repeat',
    })));

    localStorage.setItem('dongshan_franchise_mgmt_orders_v1', raw);

    expect(localStorage.getItem('dongshan_franchise_mgmt_orders_v1')).toBe(raw);
  });
});
