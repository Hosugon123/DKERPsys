import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReceiptPdf, installPwaReceiptPrinting, isIosStandalonePrint, readReceiptPages } from './pwaReceiptPrint';
import { PDFDocument } from 'pdf-lib';

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });
function ios(standalone: boolean) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone });
}
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
function canvasMock() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), fillText: vi.fn(), measureText: () => ({ width: 20 }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(png);
}
function fixture() {
  document.body.innerHTML = '<div class="toolbar"></div><h1>高雄三民</h1><div class="date">2026/12/3</div><table><tbody><tr><td>黑輪</td><td>59 片</td></tr><tr><td>豆皮</td><td>104 (6.5) 兩(斤)</td></tr></tbody></table>';
}
describe('iOS PWA receipt printing', () => {
  it('does not change Safari or desktop printing', () => {
    ios(false); fixture();
    expect(isIosStandalonePrint()).toBe(false);
    installPwaReceiptPrinting(window);
    expect(document.querySelector('[role="status"]')).toBeNull();
  });
  it('recognizes standalone iPhone', () => { ios(true); expect(isIosStandalonePrint()).toBe(true); });
  it('preserves actual printed quantities, date and conversion without recalculation', () => {
    fixture();
    expect(readReceiptPages(document)).toEqual([{ title: '高雄三民', meta: ['2026/12/3'], rows: [['黑輪', '59 片'], ['豆皮', '104 (6.5) 兩(斤)']] }]);
  });
  it('builds a valid 80mm PDF with exactly one page per receipt', async () => {
    canvasMock(); fixture();
    const page = readReceiptPages(document)[0];
    const bytes = await createReceiptPdf([page, { ...page, title: '直營店' }], document);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(80 * 72 / 25.4);
  });
  it('prepares files before tap and invokes file share instead of unsupported print', async () => {
    ios(true); canvasMock(); fixture();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    const print = vi.spyOn(window, 'print');
    installPwaReceiptPrinting(window);
    const win = window as unknown as Window & { pwaPrintReceipt: () => void };
    win.pwaPrintReceipt();
    expect(share).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('PDF 已就緒'));
    win.pwaPrintReceipt();
    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0][0].files[0].type).toBe('application/pdf');
    expect(print).not.toHaveBeenCalled();
  });
});
