import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';

type ReceiptLine = { productId: string; name: string; unit: string; qty: number };
type Summary = { storeCount: number; orderCount: number; procurementAmount: number; dateLabel: string; lines: (ReceiptLine & { amount: number })[] };
type Slip = { orderId: string; storeLabel: string; dateLabel: string; lines: ReceiptLine[] };
export type SafariReceipt =
  | { kind: 'order'; storeLabel: string; dateLabel?: string; lines: ReceiptLine[] }
  | { kind: 'summary'; summary: Summary }
  | { kind: 'combined'; summary: Summary; slips: Slip[]; selectedReceipt?: number };

const MAX_FRAGMENT_LENGTH = 48_000;
const MAX_JSON_LENGTH = 300_000;
const MAX_LINES = 500;
type PrintWindow = Window & { pwaPrintReceipt?: () => void };

export function isIosStandalonePrint(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  return ios && (nav.standalone === true || win.matchMedia?.('(display-mode: standalone)').matches === true);
}

function validText(value: unknown, limit = 200): value is string {
  return typeof value === 'string' && value.length <= limit;
}
function validNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12;
}
function validLines(value: unknown): value is ReceiptLine[] {
  return Array.isArray(value) && value.length <= MAX_LINES && value.every((line) =>
    line && validText(line.productId) && validText(line.name) && validText(line.unit, 40) && validNumber(line.qty));
}
function validSummary(value: unknown): value is Summary {
  const s = value as Summary | null;
  return Boolean(s && validNumber(s.storeCount) && validNumber(s.orderCount) && validNumber(s.procurementAmount) &&
    validText(s.dateLabel, 500) && validLines(s.lines) && s.lines.every((line) => validNumber(line.amount)));
}
export function validateSafariReceipt(value: unknown): value is SafariReceipt {
  const p = value as SafariReceipt | null;
  if (!p) return false;
  if (p.kind === 'order') return validText(p.storeLabel) && (p.dateLabel === undefined || validText(p.dateLabel, 500)) && validLines(p.lines);
  if (p.kind === 'summary') return validSummary(p.summary);
  if (p.kind !== 'combined' || !validSummary(p.summary) || !Array.isArray(p.slips) || p.slips.length > 100) return false;
  if (p.selectedReceipt !== undefined && (!Number.isInteger(p.selectedReceipt) || p.selectedReceipt < 0 || p.selectedReceipt > p.slips.length)) return false;
  return p.slips.every((s) => s && validText(s.orderId) && validText(s.storeLabel) && validText(s.dateLabel, 500) && validLines(s.lines));
}

export function buildSafariReceiptUrl(receipt: SafariReceipt, origin: string): string {
  if (!validateSafariReceipt(receipt)) throw new Error('單據資料格式不正確');
  const json = JSON.stringify({ version: 1, receipt });
  if (json.length > MAX_JSON_LENGTH) throw new Error('單據資料過大，請改用 Safari 網站列印或分批列印');
  const fragment = compressToEncodedURIComponent(json);
  if (fragment.length > MAX_FRAGMENT_LENGTH) throw new Error('單據資料過大，請改用 Safari 網站列印或分批列印');
  const url = new URL('/print-receipt.html', origin);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('列印連結必須使用 HTTPS');
  url.hash = fragment;
  return url.href;
}

export function readSafariReceipt(fragment: string): SafariReceipt {
  const encoded = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (!encoded || encoded.length > MAX_FRAGMENT_LENGTH) throw new Error('列印連結無效，請回訂單管理重新開啟單據');
  const json = decompressFromEncodedURIComponent(encoded);
  if (!json || json.length > MAX_JSON_LENGTH) throw new Error('列印連結無效，請回訂單管理重新開啟單據');
  const data: unknown = JSON.parse(json);
  const envelope = data as { version?: unknown; receipt?: unknown } | null;
  if (!envelope || envelope.version !== 1 || !validateSafariReceipt(envelope.receipt)) throw new Error('列印單據格式不正確');
  return envelope.receipt;
}

export function safariLaunchUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('請使用正式 HTTPS 網站開啟 Safari 列印');
  return `x-safari-https://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function installPwaReceiptPrinting(win: Window, receipt: SafariReceipt): void {
  if (!isIosStandalonePrint()) return;
  const doc = win.document;
  const status = doc.createElement('div');
  status.setAttribute('role', 'status');
  status.style.cssText = 'padding:8px;font:14px sans-serif;color:#111;background:#fff';
  status.textContent = '列印將切換至 Safari，保留原本版面與分頁。';
  doc.querySelector('.toolbar')?.after(status);
  const style = doc.createElement('style');
  style.textContent = '@media print { [role="status"] { display:none!important } }';
  doc.head.append(style);
  const currentUrl = () => {
    let payload = receipt;
    if (receipt.kind === 'combined' && doc.body.classList.contains('sequential-printing')) {
      const index = Array.from(doc.querySelectorAll('.receipt-page')).findIndex((el) => el.classList.contains('is-print-current'));
      payload = { ...receipt, selectedReceipt: Math.max(0, index) };
    }
    return buildSafariReceiptUrl(payload, window.location.origin);
  };
  (win as PrintWindow).pwaPrintReceipt = () => {
    try {
      const url = safariLaunchUrl(currentUrl());
      status.textContent = '正在開啟 Safari。若未切換，請按「複製 Safari 連結」後貼到 Safari 開啟。';
      // Keep navigation synchronous with the user's tap; never replace the ERP page or its drafts.
      win.location.assign(url);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '無法開啟 Safari 列印，請改用 Safari 網站列印。';
    }
  };
  const copy = doc.createElement('button');
  copy.type = 'button'; copy.textContent = '複製 Safari 連結';
  copy.onclick = () => {
    try {
      const url = currentUrl();
      if (win.navigator.clipboard?.writeText) {
        void win.navigator.clipboard.writeText(url).then(() => {
          status.textContent = '已複製，請貼到 Safari 開啟；此連結包含單據內容，請勿轉傳。';
        }).catch(() => win.prompt('請複製連結並貼到 Safari 開啟；請勿轉傳單據連結。', url));
      } else win.prompt('請複製連結並貼到 Safari 開啟；請勿轉傳單據連結。', url);
    } catch (error) { status.textContent = error instanceof Error ? error.message : '無法建立列印連結'; }
  };
  doc.querySelector('.toolbar')?.append(copy);
}
