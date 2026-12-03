import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressToEncodedURIComponent } from 'lz-string';
import { buildSafariReceiptUrl, installPwaReceiptPrinting, isIosStandalonePrint, readSafariReceipt, safariLaunchUrl, type SafariReceipt } from './pwaReceiptPrint';
import { buildCombinedOpenStoreOrdersPrintHtml, buildOpenStoreOrderSummaryPrintHtml, buildOrderPrintSlipHtml } from '../views/Orders';

const lines = [{ productId: 'p1', name: '豆皮', unit: '兩', qty: 104 }];
const summary = { storeCount: 1, orderCount: 1, procurementAmount: 715.52, dateLabel: '2026/12/3（週四）', lines: [{ ...lines[0], amount: 715.52 }] };
const slips = [{ orderId: 'order1', storeLabel: '高雄三民', dateLabel: summary.dateLabel, lines }];
const receipts: SafariReceipt[] = [
  { kind: 'order', storeLabel: '高雄三民', dateLabel: summary.dateLabel, lines },
  { kind: 'summary', summary },
  { kind: 'combined', summary, slips },
];
function ios(standalone: boolean) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });
describe('Safari receipt handoff', () => {
  it.each(receipts)('round trips $kind with unchanged quantities and dates', (receipt) => {
    const url = new URL(buildSafariReceiptUrl(receipt, 'https://dksys.vercel.app'));
    expect(url.pathname).toBe('/print-receipt.html');
    expect(url.search).toBe('');
    expect(readSafariReceipt(url.hash)).toEqual(receipt);
    expect(safariLaunchUrl(url.href)).toBe(url.href.replace('https:', 'x-safari-https:'));
  });
  it('keeps the existing HTML templates and conversion, not a raster or PDF', () => {
    for (const html of [buildOrderPrintSlipHtml('高雄三民', lines, summary.dateLabel), buildOpenStoreOrderSummaryPrintHtml(summary), buildCombinedOpenStoreOrdersPrintHtml(summary, slips)]) {
      expect(html).toContain('104 兩（6.5 斤）');
      expect(html).toContain('@media print');
      expect(html).not.toContain('<canvas');
      expect(html).not.toContain('下載 PDF');
    }
  });
  it('rejects missing, oversized, malformed and unversioned payloads', () => {
    for (const fragment of ['', 'broken', 'a'.repeat(48001), compressToEncodedURIComponent('{}'), compressToEncodedURIComponent(JSON.stringify({version:2, receipt:receipts[0]}))]) {
      expect(() => readSafariReceipt(fragment)).toThrow();
    }
    expect(() => buildSafariReceiptUrl({ ...receipts[0], lines: [{ ...lines[0], qty: NaN }] } as SafariReceipt, 'https://dksys.vercel.app')).toThrow();
  });
  it('rejects invalid sequential selection and non-HTTPS launch links', () => {
    expect(() => buildSafariReceiptUrl({kind:'combined',summary,slips,selectedReceipt:2}, 'https://dksys.vercel.app')).toThrow();
    expect(() => safariLaunchUrl('javascript:alert(1)')).toThrow();
  });
  it('fits a realistic five-store batch in a fragment', () => {
    const batch = { kind:'combined' as const, summary, slips:Array.from({length:5},(_,i)=>({...slips[0],orderId:String(i),lines:Array.from({length:60},(_,j)=>({...lines[0],productId:String(j),name:`商品${j}`}))})) };
    const url = new URL(buildSafariReceiptUrl(batch,'https://dksys.vercel.app'));
    expect(url.hash.length).toBeLessThan(48000);
    expect(readSafariReceipt(url.hash)).toEqual(batch);
  });
  it('does not intercept Safari or desktop print buttons', () => {
    ios(false); document.body.innerHTML = '<div class="toolbar"></div>';
    expect(isIosStandalonePrint()).toBe(false);
    installPwaReceiptPrinting(window,receipts[0]);
    expect(document.querySelector('[role=status]')).toBeNull();
  });
  it('adds only Safari handoff and a copy fallback in PWA, with no file sharing', async () => {
    ios(true); document.body.innerHTML = '<div class="toolbar"></div>';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
    installPwaReceiptPrinting(window,receipts[0]);
    expect(document.body.textContent).not.toContain('下載 PDF');
    document.querySelector('button')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(readSafariReceipt(new URL(writeText.mock.calls[0][0]).hash)).toEqual(receipts[0]);
  });
  it('escapes script terminators in receipt content and share titles', () => {
    const malicious = '</script><script>window.injected=true</script>';
    const html = buildOrderPrintSlipHtml(malicious,[{...lines[0],name:malicious}],summary.dateLabel);
    expect(html).not.toContain(malicious);
    expect(html).toContain('\\u003c/script>');
  });
  it.each([false,true])('launches Safari synchronously and preserves sequential selection=%s', (sequential) => {
    const assign = vi.fn();
    document.body.innerHTML = '<div class="toolbar"></div><section class="receipt-page"></section><section class="receipt-page is-print-current"></section>';
    document.body.classList.toggle('sequential-printing', sequential);
    const fake = { document, navigator:{userAgent:'iPhone',standalone:true},location:{origin:'https://dksys.vercel.app',assign} } as unknown as Window & {pwaPrintReceipt:()=>void};
    vi.stubGlobal('window', fake);
    installPwaReceiptPrinting(fake,{kind:'combined',summary,slips});
    fake.pwaPrintReceipt();
    expect(assign).toHaveBeenCalledOnce();
    const link = assign.mock.calls[0][0].replace('x-safari-https:', 'https:');
    const receipt = readSafariReceipt(new URL(link).hash);
    expect(receipt).toEqual({kind:'combined',summary,slips,...(sequential?{selectedReceipt:1}:{})});
    document.body.classList.remove('sequential-printing');
  });
});
