type ReceiptPage = { title: string; meta: string[]; rows: string[][] };
type PrintWindow = Window & { pwaPrintReceipt?: () => void };

export function isIosStandalonePrint(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  return ios && (nav.standalone === true || win.matchMedia?.('(display-mode: standalone)').matches === true);
}

export function readReceiptPages(doc: Document): ReceiptPage[] {
  const sections = Array.from(doc.querySelectorAll('.receipt-page'));
  const roots = sections.length ? sections : [doc.body];
  return roots.map((root) => ({
    title: root.querySelector('h1')?.textContent?.trim() || '出貨單',
    meta: Array.from(root.querySelectorAll('.date, .summary, .meta, .empty')).map((el) => el.textContent?.trim() || '').filter(Boolean),
    rows: Array.from(root.querySelectorAll('tbody tr')).map((row) => Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent?.trim() || '')),
  }));
}

// Rasterize only receipt fields (not the screen) so Chinese glyphs remain portable in printer apps.
export async function createReceiptPdf(pages: ReceiptPage[], doc: Document): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  for (const page of pages) {
    const canvas = doc.createElement('canvas');
    canvas.width = 640;
    canvas.height = 155 + page.meta.length * 40 + page.rows.length * 52;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法產生列印圖像');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    const write = (text: string, x: number, y: number, width: number, align: CanvasTextAlign, size = 34) => {
      ctx.textAlign = align;
      ctx.font = `bold ${size}px sans-serif`;
      while (ctx.measureText(text).width > width && size > 12) ctx.font = `bold ${--size}px sans-serif`;
      ctx.fillText(text, x, y);
    };
    write(page.title, 320, 55, 592, 'center', 44);
    let y = 96;
    for (const meta of page.meta) { write(meta, 24, y, 592, 'left', 24); y += 40; }
    write('品項', 24, y, 250, 'left', 26);
    write('數量', 616, y, 320, 'right', 26);
    y += 18;
    for (const row of page.rows) {
      ctx.beginPath(); ctx.moveTo(24, y); ctx.lineTo(616, y); ctx.stroke();
      write(row[0] || '', 24, y + 38, 245, 'left');
      write(row.slice(1).join(' '), 616, y + 38, 335, 'right');
      y += 52;
    }
    const image = await pdf.embedPng(canvas.toDataURL('image/png'));
    const width = 80 * 72 / 25.4;
    const height = canvas.height / canvas.width * width;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return pdf.save();
}

export function installPwaReceiptPrinting(win: Window): void {
  if (!isIosStandalonePrint()) return;
  const popup = win as PrintWindow;
  const doc = win.document;
  const status = doc.createElement('div');
  status.setAttribute('role', 'status');
  status.style.cssText = 'padding:8px;font:14px sans-serif;color:#111;background:#fff';
  status.textContent = '正在準備 PDF 列印單據…';
  doc.querySelector('.toolbar')?.after(status);
  const style = doc.createElement('style');
  style.textContent = '@media print { [role="status"] { display:none!important } }';
  doc.head.append(style);
  const pages = readReceiptPages(doc);
  let allFile: File | undefined;
  let singleFiles: File[] = [];
  let preparationFailed = false;
  const makeFile = (bytes: Uint8Array, title: string) => new File([new Uint8Array(bytes)], `${title.replace(/[\\/:*?"<>|]/g, '-')}.pdf`, { type: 'application/pdf' });
  const prepare = async () => {
    preparationFailed = false;
    status.textContent = '正在準備 PDF 列印單據…';
    try {
      allFile = makeFile(await createReceiptPdf(pages, doc), pages[0]?.title || '出貨單');
      singleFiles = pages.length === 1 ? [allFile] : await Promise.all(pages.map(async (page) => makeFile(await createReceiptPdf([page], doc), page.title)));
      status.textContent = 'PDF 已就緒。點「列印」後，請選擇列印 App 或「儲存到檔案」。';
    } catch {
      preparationFailed = true;
      status.textContent = 'PDF 準備失敗，請再按列印重試；緊急時可改用 Safari 網頁版列印。';
    }
  };
  popup.pwaPrintReceipt = () => {
    if (preparationFailed) { void prepare(); return; }
    const index = Array.from(doc.querySelectorAll('.receipt-page')).findIndex((el) => el.classList.contains('is-print-current'));
    const file = doc.body.classList.contains('sequential-printing') ? singleFiles[Math.max(0, index)] : allFile;
    if (!file) { status.textContent = 'PDF 尚在準備中，稍候再按一次列印。'; return; }
    const nav = win.navigator;
    // Invoke share directly in the tap handler: awaiting PDF generation here loses iOS user activation.
    if (nav.share && nav.canShare?.({ files: [file] })) {
      void nav.share({ files: [file], title: file.name }).catch((error: unknown) => {
        if (!(error instanceof Error) || error.name !== 'AbortError') status.textContent = '分享未成功，請再試一次，或使用下方「下載 PDF」交給列印 App。';
      });
    } else {
      download(file);
    }
  };
  const download = (file: File) => {
    const url = URL.createObjectURL(file);
    const link = doc.createElement('a');
    link.href = url; link.download = file.name; link.target = '_blank'; link.rel = 'noopener';
    doc.body.append(link); link.click(); link.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const button = doc.createElement('button');
  button.type = 'button'; button.textContent = '下載 PDF';
  button.onclick = () => { if (allFile) download(allFile); else popup.pwaPrintReceipt?.(); };
  doc.querySelector('.toolbar')?.append(button);
  void prepare();
}
