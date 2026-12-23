import { cn } from '../lib/utils';
import { jinHint } from '../lib/liangJinQty';

type Props = { liangQty:number; pieceUnit:string|undefined|null; className?:string };

export function LiangJinQtyHint({liangQty,pieceUnit,className}:Props) {
  const text=jinHint(liangQty,pieceUnit)
  return text?<span className={cn('text-zinc-500 tabular-nums',className)}>{text}</span>:null
}
