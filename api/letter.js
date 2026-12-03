// 비밀편지 링크: 브라우저에서 잠근(AES-GCM) 편지 상자만 짧은 아이디로 보관한다.
// 여는 열쇠는 링크의 '#' 뒤에만 있어서 서버로 오지 않는다. 운영자도 내용을 읽을 수 없다.
import { put, list } from '@vercel/blob';
import { randomBytes } from 'node:crypto';

const ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from(randomBytes(10), b => ABC[b % ABC.length]).join('');
const MAX = 12000;
const B64U = /^[A-Za-z0-9_-]+$/;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const c = typeof body.c === 'string' ? body.c : '', iv = typeof body.iv === 'string' ? body.iv : '';
      // 잠기지 않은 글(평문)은 받지 않는다.
      if (!c || c.length > MAX || !B64U.test(c) || !B64U.test(iv) || iv.length !== 16) return res.status(400).json({ error: 'locked letters only' });
      const id = newId();
      await put(`letters/${id}.json`, JSON.stringify({ v: 1, c, iv }), {
        access: 'public', addRandomSuffix: false, contentType: 'application/json',
      });
      return res.status(200).json({ id });
    }
    if (req.method === 'GET') {
      const id = String(req.query.id || '');
      if (!/^[A-Za-z0-9]{6,20}$/.test(id)) return res.status(400).json({ error: 'bad id' });
      const { blobs } = await list({ prefix: `letters/${id}.json`, limit: 1 });
      if (!blobs.length) return res.status(404).json({ error: 'not found' });
      const r = await fetch(blobs[0].url, { cache: 'no-store' });
      if (!r.ok) return res.status(404).json({ error: 'not found' });
      const j = await r.json();
      if (j.c && j.iv) return res.status(200).json({ c: j.c, iv: j.iv });
      return res.status(200).json({ t: j.t });
    }
    res.setHeader('allow', 'GET, POST');
    return res.status(405).end();
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}
