// 비밀편지 링크: 브라우저에서 잠근(AES-GCM) 편지 상자만 짧은 아이디로 보관한다.
// 여는 열쇠는 링크의 '#' 뒤에만 있어서 서버로 오지 않는다. 운영자도 내용을 읽을 수 없다.
//
// 저장소: Upstash Redis가 연결돼 있으면 새 편지는 Redis에 둔다 (무료 한도가 넉넉함).
// Vercel Blob은 편지를 쓸 때마다 유료 '고급 요청'이 1번씩 들어서 무료 한도(월 2,000번)가 금방 찬다.
// 예전에 Blob에 저장된 편지는 그대로 읽을 수 있다.
import { put, list } from '@vercel/blob';
import { randomBytes } from 'node:crypto';

const ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from(randomBytes(10), b => ABC[b % ABC.length]).join('');
const MAX = 12000;
const B64U = /^[A-Za-z0-9_-]+$/;
const KEY = id => `sp:l:${id}`;

// Upstash Redis (Vercel Storage에서 연결하면 환경변수가 자동으로 생김, 접두사가 붙어도 찾음)
function findEnv(re, not) {
  for (const [k, v] of Object.entries(process.env)) if (v && re.test(k) && !(not && not.test(k))) return v;
  return undefined;
}
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || findEnv(/(KV_REST_API_URL|REDIS_REST_URL)$/);
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || findEnv(/(KV_REST_API_TOKEN|REDIS_REST_TOKEN)$/, /READ_ONLY/);
async function redis(...cmd) {
  const r = await fetch(R_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${R_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

// BLOB_READ_WRITE_TOKEN = vercel_blob_rw_<저장소아이디>_<비밀값> → 공개 주소 https://<저장소아이디>.public.blob.vercel-storage.com
function blobUrl(id) {
  const m = /^vercel_blob_rw_([A-Za-z0-9]+)_/.exec(process.env.BLOB_READ_WRITE_TOKEN || '');
  return m ? `https://${m[1].toLowerCase()}.public.blob.vercel-storage.com/letters/${id}.json` : '';
}

async function readBlob(id) {
  // list()도 고급 요청이라, 정해진 주소로 바로 읽는다. 주소 규칙이 바뀌었을 때만 list()로 한 번 찾는다.
  let r = null;
  try { r = blobUrl(id) ? await fetch(blobUrl(id)) : null; } catch { r = null; }
  if (r && r.status === 404) return null;
  // 404가 아닌 실패(403 등)는 저장소가 한도 초과로 멈춘 경우
  if (r && !r.ok) throw new Error('blob store suspended ' + r.status);
  if (!r) {
    const { blobs } = await list({ prefix: `letters/${id}.json`, limit: 1 });
    if (!blobs.length) return null;
    r = await fetch(blobs[0].url);
    if (!r.ok) throw new Error('blob read ' + r.status);
  }
  return r.json();
}


// ── 이사용 임시 코드 (Cloudflare로 옮기고 나면 지움) ──
// 잠긴 편지 상자(암호문)만 한 묶음씩 내보낸다. 열쇠는 링크 '#' 뒤에만 있어서 여기엔 없다.
async function exportBatch(src, cursor) {
  if (src === 'blob') {
    const page = await list({ prefix: 'letters/', limit: 200, cursor: cursor && cursor !== '0' ? cursor : undefined });
    const items = [];
    for (const b of page.blobs) {
      const id = b.pathname.replace(/^letters\//, '').replace(/\.json$/, '');
      const r = await fetch(b.url);
      if (r.ok) items.push([id, await r.text()]);
    }
    return { next: page.hasMore ? page.cursor : '0', items };
  }
  const [next, keys] = await redis('SCAN', cursor || '0', 'MATCH', 'sp:l:*', 'COUNT', '1000');
  const vals = keys.length ? await redis('MGET', ...keys) : [];
  return { next: String(next), items: keys.map((k, i) => [k.slice(5), vals[i]]).filter(x => x[1]) };
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const c = typeof body.c === 'string' ? body.c : '', iv = typeof body.iv === 'string' ? body.iv : '';
      // 잠기지 않은 글(평문)은 받지 않는다.
      if (!c || c.length > MAX || !B64U.test(c) || !B64U.test(iv) || iv.length !== 16) return res.status(400).json({ error: 'locked letters only' });
      const id = newId();
      const data = JSON.stringify({ v: 1, c, iv });
      if (R_URL && R_TOKEN) {
        await redis('SET', KEY(id), data);
      } else {
        await put(`letters/${id}.json`, data, { access: 'public', addRandomSuffix: false, contentType: 'application/json' });
      }
      return res.status(200).json({ id });
    }
    if (req.method === 'GET') {
      if (req.query.export) return res.status(200).json(await exportBatch(String(req.query.export), String(req.query.cursor || '0')));
      const id = String(req.query.id || '');
      if (!/^[A-Za-z0-9]{6,20}$/.test(id)) return res.status(400).json({ error: 'bad id' });
      let j = null;
      if (R_URL && R_TOKEN) { const raw = await redis('GET', KEY(id)); if (raw) j = JSON.parse(raw); }
      if (!j) j = await readBlob(id);
      if (!j) return res.status(404).json({ error: 'not found' });
      // 편지는 한 번 쓰면 바뀌지 않으니 Vercel CDN이 대신 응답하게 해서 저장소 호출을 줄인다.
      res.setHeader('cache-control', 'public, max-age=0, s-maxage=31536000, immutable');
      if (j.c && j.iv) return res.status(200).json({ c: j.c, iv: j.iv });
      return res.status(200).json({ t: j.t });
    }
    res.setHeader('allow', 'GET, POST');
    return res.status(405).end();
  } catch (e) {
    // 무료 저장 공간 한도 초과(Blob 정지·Upstash 한도) → 화면에 안내문을 띄우게 알려준다
    if (/suspend|quota|limit|exceed|blob read 40[23]|blob store/i.test(String(e && (e.message || e.name) || ''))) return res.status(503).json({ error: 'storage_full' });
    return res.status(500).json({ error: 'server' });
  }
}
