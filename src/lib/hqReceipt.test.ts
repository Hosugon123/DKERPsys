import { expect, it } from 'vitest';
import { layoutSlip } from './hqReceipt';

it('keeps exact liang and rounds only the secondary jin value', () => {
  const lines = [171.5, 52, 32].map(qty => ({name:'雞皮', unit:'兩', qty}));
  const {rows} = layoutSlip({storeLabel:'直營', lines}, String);
  expect(rows.map(r => [r.qty,r.jin])).toEqual([['171.5兩','(10.7斤)'],['52兩','(3.3斤)'],['32兩','(2斤)']]);
});
it('uses actual row heights and adds a second line only for liang', () => {
  const lines = Array.from({length:30},(_,i)=>({name:'測試',unit:i<7?'兩':'串',qty:10}));
  const page = layoutSlip({storeLabel:'總和',lines},String);
  expect(page.rows[7].jin).toBe('');
  expect(page.height).toBe(492);
  expect(layoutSlip({storeLabel:'店',lines:lines.slice(0,2)},String).height).toBeLessThan(100);
});
