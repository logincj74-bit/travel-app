import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler } from '../supabase/functions/travel-photo-migration/handler.js';

const original = Uint8Array.of(255, 216, 255, 224, 0, 255, 217);
const row = { kind: 'cover', trip: '30000000-0000-4000-8000-000000000084', day: '', source_sha: 'source',
  changed_at: '2026-12-10T00:00:00Z', photo: 'data:image/jpeg;base64,' + Buffer.from(original).toString('base64') };
function fixture({ copy = original, attach = true, photo = row.photo } = {}) {
  const calls = [];
  const handle = createHandler({
    isOperator: async token => token === 'operator',
    issuePreview: async () => 'viewed',
    verifyPreview: async (token, preview) => token === 'operator' && preview === 'viewed',
    rpc: async input => {
      calls.push(input);
      if (input.action === 'summary') return { pending: 1 };
      if (input.action === 'batch') return [{ ...row, photo }];
      return { saved: input.action === 'failure' || attach };
    },
    upload: async (path, bytes) => {
      calls.push({ action: 'upload', path });
      assert.deepEqual(bytes, original);
    },
    download: async () => { calls.push({ action: 'download' }); return copy.buffer; },
  });
  return { calls, run: (input, token = 'operator') => handle(new Request('https://example.test', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(input),
  })) };
}
const execute = { action: 'execute', approved: true, preview: 'viewed' };

test('only an operator can preview, and viewing never requests an original', async () => {
  const { calls, run } = fixture();
  assert.equal((await run({ action: 'dry_run' }, 'member')).status, 403);
  assert.equal((await run({ action: 'dry_run' })).status, 200);
  assert.equal((await run({ ...execute, preview: 'missing' })).status, 409);
  assert.deepEqual(calls.map(call => call.action), ['summary']);
});

test('the object is downloaded and verified before attach, with no photo or path in the response', async () => {
  const { calls, run } = fixture();
  const result = await (await run(execute)).json();
  assert.deepEqual(calls.map(call => call.action), ['batch', 'upload', 'download', 'attach', 'summary']);
  assert.equal(calls[3].size, original.length);
  assert.equal(calls[3].source_sha, row.source_sha);
  assert.deepEqual(result, { moved: 1, failed: 0, skipped: 0, migration: { pending: 1 }, preview: 'viewed' });
});

test('a same-sized different file records failure and never attaches', async () => {
  const copy = Uint8Array.from(original);
  copy[4] = 1;
  const { calls, run } = fixture({ copy });
  assert.equal((await (await run(execute)).json()).failed, 1);
  assert.deepEqual(calls.map(call => call.action), ['batch', 'upload', 'download', 'failure', 'summary']);
});

test('an updated or deleted row is skipped after verified upload', async () => {
  const { calls, run } = fixture({ attach: false });
  assert.equal((await (await run(execute)).json()).skipped, 1);
  assert.equal(calls.some(call => call.action === 'failure'), false);
});

test('not a JPEG: no upload and a failure recorded', async () => {
  const { calls, run } = fixture({ photo: 'data:image/jpeg;base64,YWJj' });
  assert.equal((await (await run(execute)).json()).failed, 1);
  assert.deepEqual(calls.map(call => call.action), ['batch', 'failure', 'summary']);
});
