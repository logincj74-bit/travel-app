const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (status, data) => Response.json(data, { status, headers });
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');

function jpeg(data) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match || match[1].length > 1398104) throw new Error('invalid photo');
  const bytes = Uint8Array.from(atob(match[1]), character => character.charCodeAt(0));
  if (bytes.length > 1048576 || bytes.length < 5 || bytes[0] !== 255 || bytes[1] !== 216 ||
      bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error('invalid photo');
  return bytes;
}

export function createHandler({ isOperator, issuePreview, verifyPreview, rpc, upload, download }) {
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return reply(405, { error: 'method' });
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
    if (!token) return reply(401, { error: 'login' });
    try {
      if (!await isOperator(token)) return reply(403, { error: 'access' });
      const input = await request.json().catch(() => null);
      if (input?.action === 'dry_run') return reply(200, { migration: await rpc({ action: 'summary' }), preview: await issuePreview(token) });
      if (input?.action !== 'execute' || input.approved !== true) return reply(400, { error: 'action' });
      if (!await verifyPreview(token, input.preview)) return reply(409, { error: 'preview_required' });
      const result = { moved: 0, failed: 0, skipped: 0 };
      for (const { photo, ...row } of await rpc({ action: 'batch', retry_failed: input.retry_failed === true })) {
        const folder = 'trip/' + row.trip + '/' + row.kind + (row.kind === 'diary' ? '/' + row.day : '');
        const path = folder + '/' + crypto.randomUUID() + '.jpg';
        try {
          const bytes = jpeg(photo);
          await upload(path, bytes);
          const copy = await download(path);
          if (copy.byteLength !== bytes.byteLength || await digest(copy) !== await digest(bytes)) throw new Error('verification');
          const { saved } = await rpc({ ...row, action: 'attach', path, size: bytes.byteLength });
          result[saved ? 'moved' : 'skipped']++;
        } catch {
          const { saved } = await rpc({ ...row, action: 'failure' });
          result[saved ? 'failed' : 'skipped']++;
        }
      }
      return reply(200, { ...result, migration: await rpc({ action: 'summary' }), preview: await issuePreview(token) });
    } catch {
      return reply(503, { error: 'unavailable' });
    }
  };
}
