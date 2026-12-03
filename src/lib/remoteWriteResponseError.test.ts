import { expect, it } from 'vitest';
import { readSyncWriteBusinessMessage } from './remoteWriteResponseError';
it('shows a known carry business conflict without treating it as a generic revision conflict',async()=>{
  expect(await readSyncWriteBusinessMessage(new Response(JSON.stringify({error:'carry_allocation_conflict',message:'來源被重複帶入，請保留本機資料。'}),{status:422}))).toBe('來源被重複帶入，請保留本機資料。');
});
it('does not expose arbitrary internal server messages or fail on a non-JSON response',async()=>{
  expect(await readSyncWriteBusinessMessage(new Response(JSON.stringify({error:'internal',message:'private server details'}),{status:500}))).toBe('');
  expect(await readSyncWriteBusinessMessage(new Response('not JSON',{status:422}))).toBe('');
  expect(await readSyncWriteBusinessMessage(new Response(JSON.stringify({error:'unknown',message:'private'}),{status:422}))).toBe('');
});
