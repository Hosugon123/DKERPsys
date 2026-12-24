import { jinFromLiangQty, pieceUnitIsLiang } from './liangJinQty';

type Slip = { storeLabel: string; dateLabel?: string; lines: { name: string; qty: number; unit: string }[] };
const jinFormat = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 1, useGrouping: false });

// V4: 8 dots/mm. Measure before drawing so one XPrinter paper preset works for the batch.
export function layoutSlip(slip: Slip, format: (qty: number) => string) {
  let y = 8;
  const rows = slip.lines.map(line => {
    const jin = pieceUnitIsLiang(line.unit) ? jinFromLiangQty(line.qty) : null;
    const start = y;
    y += 105.6 + (jin == null ? 0 : 72);
    return { start, end: y, name: line.name, qty: format(line.qty) + line.unit,
      jin: jin == null ? '' : '(' + jinFormat.format(jin) + '斤)' };
  });
  return { ...slip, rows, height: Math.ceil((160 + y + 92) / 8) };
}

function drawSlip(slip: ReturnType<typeof layoutSlip>) {
  const canvas = document.createElement('canvas');
  canvas.width = 608;
  canvas.height = slip.height * 8;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 608, canvas.height);
  ctx.fillStyle = 'black';
  function text(value: string, x: number, y: number, size: number, width: number, align: CanvasTextAlign = 'center') {
    ctx.font = 'bold ' + size + 'px "PingFang TC","Noto Sans CJK TC",sans-serif';
    ctx.textAlign = align;
    const metrics = ctx.measureText(value);
    ctx.fillText(value, x, Math.round(y + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2), width);
  }
  text(slip.storeLabel, 304, 64, 74, 544);
  text(slip.dateLabel || '', 304, 132, 34, 544);
  ctx.fillRect(32, 166, 544, 4);
  for (const row of slip.rows) {
    const center = 160 + row.start + 53;
    text(row.qty, 576, center, 64, 285, 'right');
    const available = 510 - Math.min(285, ctx.measureText(row.qty).width);
    text(row.name, 48, center, 64, available, 'left');
    if (row.jin) text(row.jin, 576, center + 72, 64, 528, 'right');
    for (let x = 32; x < 575; x += 12) ctx.fillRect(x, Math.round(160 + row.end), 6, 2);
  }
  text('共 ' + slip.rows.length + ' 項', 304, canvas.height - 56, 30, 544);
  const data = canvas.toDataURL('image/jpeg', 0.98);
  canvas.width = canvas.height = 0;
  if (!data.startsWith('data:image/jpeg;')) throw Error('Canvas limit');
  return atob(data.split(',')[1]);
}

// Embed one local raster per PDF page. No browser headers, pagination or remote order data.
export function receiptPdf(slips: Slip[], format: (qty: number) => string) {
  const sheets = slips.map(s => layoutSlip(s, format));
  const height = Math.max(...sheets.map(s => s.height));
  const pt = (mm: number) => (mm * 72 / 25.4).toFixed(3);
  const chunks: Uint8Array[] = [];
  const offsets = [0];
  let length = 0;
  function write(data: string) {
    chunks.push(Uint8Array.from(data, c => c.charCodeAt(0)));
    length += data.length;
  }
  function object(body: string) {
    offsets.push(length);
    write((offsets.length - 1) + ' 0 obj\n' + body + '\nendobj\n');
  }
  write('%PDF-1.4\n%\xff\xff\xff\xff\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Count ' + sheets.length + ' /Kids [' + sheets.map((_,i) => (3+i*3)+' 0 R').join(' ') + '] >>');
  for (const sheet of sheets) {
    const id = offsets.length;
    const jpeg = drawSlip(sheet);
    const draw = 'q '+pt(76)+' 0 0 '+pt(sheet.height)+' 0 '+pt(height-sheet.height)+' cm /Img Do Q';
    object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pt(76)+' '+pt(height)+'] /Resources << /XObject << /Img '+(id+2)+' 0 R >> >> /Contents '+(id+1)+' 0 R >>');
    object('<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream');
    object('<< /Type /XObject /Subtype /Image /Width 608 /Height '+sheet.height*8+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n'+jpeg+'\nendstream');
  }
  const xref = length;
  write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10,'0')+' 00000 n \n');
  write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return { height, file: new File(chunks, 'DK-76x'+height+'mm.pdf', { type:'application/pdf' }) };
}

export function printHQ(slips: Slip[], format: (qty: number) => string, original: () => void) {
  const dialog = document.createElement('dialog');
  dialog.style.cssText = 'width:min(90vw,360px);margin:auto;padding:20px;border:0;border-radius:18px;background:white;color:#192336;line-height:1.7';
  dialog.innerHTML = '<strong>總部大字列印 · XPrinter</strong><p></p><button>分享 PDF</button><a>下載 PDF</a><button>原版列印</button><button>關閉</button>';
  const [share, legacy, close] = dialog.querySelectorAll('button');
  const link = dialog.querySelector('a')!;
  const note = dialog.querySelector('p')!;
  for (const el of [share,link,legacy,close]) el.style.cssText = 'display:block;width:100%;text-align:center;padding:11px 0;margin-top:8px;border-radius:10px;background:#f1f3f6;color:#192336;font-weight:bold';
  share.style.background = '#ffc65b';
  legacy.onclick = () => { dialog.close(); original(); };
  close.onclick = () => dialog.close();
  dialog.onclose = () => { dialog.remove(); if (link.href) setTimeout(() => URL.revokeObjectURL(link.href),60000); };
  document.body.append(dialog);
  dialog.showModal();
  try {
    const {file,height} = receiptPdf(slips,format);
    note.textContent = '共 '+slips.length+' 張，每頁切一次。請設 76 × '+height+' mm、等比縮放。若超過紙高上限，請改用原版列印。';
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    if (!navigator.canShare?.({files:[file]})) share.remove();
    share.onclick = async () => {
      try { await navigator.share({files:[file]}); }
      catch (e) { if ((e as Error).name !== 'AbortError') alert('請改用下載 PDF。'); }
    };
  } catch {
    share.remove(); link.remove();
    note.textContent = '無法產生大字 PDF，請改用原版列印。';
  }
}
