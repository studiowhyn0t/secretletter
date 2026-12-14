// 비밀편지 링크 (Cloudflare Workers + D1)
// 브라우저에서 잠근(AES-GCM) 편지 상자만 짧은 아이디로 보관한다.
// 여는 열쇠는 링크의 '#' 뒤에만 있어서 서버로 오지 않는다. 운영자도 내용을 읽을 수 없다.
// 화면(public/index.html)은 Workers 정적 자산이 내보내고, /l/<id> 도 index.html로 열린다.

const ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => ABC[b % ABC.length]).join('');
const MAX = 12000;
const B64U = /^[A-Za-z0-9_-]+$/;

const json = (obj, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });

async function handleLetter(req, env) {
  const url = new URL(req.url);

  if (req.method === 'POST') {
    let body = {};
    try { body = await req.json(); } catch { body = {}; }
    const c = typeof body.c === 'string' ? body.c : '', iv = typeof body.iv === 'string' ? body.iv : '';
    // 잠기지 않은 글(평문)은 받지 않는다.
    if (!c || c.length > MAX || !B64U.test(c) || !B64U.test(iv) || iv.length !== 16) return json({ error: 'locked letters only' }, 400);
    const data = JSON.stringify({ v: 1, c, iv });
    // 아이디가 겹치면(거의 없음) 새로 뽑는다
    for (let i = 0; i < 3; i++) {
      const id = newId();
      const r = await env.DB.prepare('INSERT OR IGNORE INTO letters (id, data, created) VALUES (?1, ?2, ?3)')
        .bind(id, data, Date.now()).run();
      if (r.meta.changes === 1) return json({ id });
    }
    return json({ error: 'server' }, 500);
  }

  if (req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!/^[A-Za-z0-9]{6,20}$/.test(id)) return json({ error: 'bad id' }, 400);
    const row = await env.DB.prepare('SELECT data FROM letters WHERE id = ?1').bind(id).first();
    if (!row) return json({ error: 'not found' }, 404);
    const j = JSON.parse(row.data);
    // 편지는 한 번 쓰면 바뀌지 않으니 오래 캐시해도 된다
    const cache = 'public, max-age=31536000, immutable';
    if (j.c && j.iv) return json({ c: j.c, iv: j.iv }, 200, cache);
    return json({ t: j.t }, 200, cache); // 아주 예전 형식
  }

  return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
}


// ── 이사용 임시 코드 (데이터 옮기고 나면 지움) ──
// 옛 Vercel 서버의 /api/letter?export= 에서 암호문을 한 묶음씩 받아 D1에 넣는다.
const OLD = 'https://secretpen.vercel.app/api/letter';
async function handleImport(req, env) {
  const url = new URL(req.url);
  const src = url.searchParams.get('src') === 'blob' ? 'blob' : 'redis';
  const cursor = url.searchParams.get('cursor') || '0';
  const r = await fetch(`${OLD}?export=${src}&cursor=${encodeURIComponent(cursor)}`);
  if (!r.ok) return json({ error: 'export ' + r.status }, 502);
  const { next, items } = await r.json();
  const ok = (items || []).filter(([id, data]) => /^[A-Za-z0-9]{6,20}$/.test(id) && typeof data === 'string' && data.length < 20000);
  const stmt = env.DB.prepare('INSERT OR IGNORE INTO letters (id, data, created) VALUES (?1, ?2, ?3)');
  const now = Date.now();
  for (let i = 0; i < ok.length; i += 100) await env.DB.batch(ok.slice(i, i + 100).map(([id, data]) => stmt.bind(id, data, now)));
  return json({ next, got: ok.length });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/letter') {
      try {
        return await handleLetter(req, env);
      } catch (e) {
        if (/limit|quota|exceed/i.test(String(e && e.message))) return json({ error: 'storage_full' }, 503);
        return json({ error: 'server' }, 500);
      }
    }
    if (url.pathname === '/api/_import') return handleImport(req, env);
    return env.ASSETS.fetch(req);
  },
};
