// Vercel(Upstash Redis + Vercel Blob)에 있는 편지를 모두 꺼내서 D1에 넣을 SQL 파일로 만든다.
// 편지는 이미 잠긴 상태(암호문)라 이 스크립트도 내용을 읽을 수 없다.
//
// 쓰는 법 (cloudflare 브랜치 폴더에서, npm install 한 뒤):
//   npx vercel link              # secretpen 프로젝트 선택
//   npx vercel env pull .env.migrate --environment=production
//   npm run export-vercel
//   → migrate-data.sql 이 생긴다. 끝나면 .env.migrate 는 지우기 (비밀값이 들어 있음)

import { list } from '@vercel/blob';
import { writeFileSync } from 'node:fs';

const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ID = /^[A-Za-z0-9]{6,20}$/;
const letters = new Map(); // id -> data(JSON 문자열)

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

// 1) 예전 편지: Vercel Blob letters/<id>.json
if (process.env.BLOB_READ_WRITE_TOKEN) {
  let cursor, n = 0;
  do {
    const page = await list({ prefix: 'letters/', limit: 1000, cursor });
    for (const b of page.blobs) {
      const id = b.pathname.replace(/^letters\//, '').replace(/\.json$/, '');
      if (!ID.test(id)) continue;
      const r = await fetch(b.url);
      if (!r.ok) { console.warn('blob 읽기 실패', id, r.status); continue; }
      letters.set(id, JSON.stringify(await r.json()));
      n++;
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  console.log(`Blob: ${n}통`);
} else console.log('BLOB_READ_WRITE_TOKEN 없음 → Blob 건너뜀');

// 2) 새 편지: Upstash Redis sp:l:<id> (Blob과 겹치면 Redis 쪽이 이김 — 실제 서버도 Redis를 먼저 읽었음)
if (R_URL && R_TOKEN) {
  let cursor = '0', n = 0;
  do {
    const [next, keys] = await redis('SCAN', cursor, 'MATCH', 'sp:l:*', 'COUNT', '1000');
    cursor = String(next);
    if (keys.length) {
      const vals = await redis('MGET', ...keys);
      keys.forEach((k, i) => {
        const id = k.slice(5);
        if (vals[i] && ID.test(id)) { letters.set(id, vals[i]); n++; }
      });
    }
  } while (cursor !== '0');
  console.log(`Redis: ${n}통`);
} else console.log('Upstash 환경변수 없음 → Redis 건너뜀');

const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const now = Date.now();
const sql = [...letters].map(([id, data]) =>
  `INSERT OR IGNORE INTO letters (id, data, created) VALUES (${q(id)}, ${q(data)}, ${now});`);
writeFileSync('migrate-data.sql', sql.join('\n') + '\n');
console.log(`합계 ${letters.size}통 → migrate-data.sql`);
