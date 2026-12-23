/**
 * 品項以「兩」計量時，輔助換算台斤（1 斤 = 16 兩）。
 */

export const LIANG_PER_JIN = 16;

export function pieceUnitIsLiang(pieceUnit: string | undefined | null): boolean {
  return String(pieceUnit ?? '').trim() === '兩';
}

export function jinFromLiangQty(liangQty: number): number | null {
  if (!Number.isFinite(liangQty) || liangQty < 0) return null;
  return liangQty / LIANG_PER_JIN;
}

/** 叫貨精度為 0.001 兩，換算至多需要七位小數。 */
export function formatJinFromLiangQty(qty:number) {
  const jin=jinFromLiangQty(qty)
  return jin==null?'':String(+jin.toFixed(7))
}

export function jinHint(qty:number|string|undefined,unit?:string|null) {
  if(!pieceUnitIsLiang(unit)||qty==null||String(qty).trim()==='')return ''
  const jin=formatJinFromLiangQty(Number(qty))
  return jin?'（'+jin+' 斤）':''
}

/** 只簡化叫貨參考值，斤數與畫面上的整兩一致。 */
export function referenceQty(value:number|undefined,unit?:string|null){
  if(value==null)return '—'
  const qty=Math.round(value)
  return qty.toLocaleString('zh-TW')+jinHint(qty,unit)
}
