// 비밀편지 링크: 편지 한 장을 짧은 아이디로 저장하고 꺼내 준다.
import { put, list } from '@vercel/blob';
import { randomBytes } from 'node:crypto';

const ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from(randomBytes(10), b => ABC[b % ABC.length]).join('');
const MAX = 2000;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const t = typeof body.t === 'string' ? body.t : '';
      if (!t.trim() || t.length > MAX) return res.status(400).json({ error: 'bad letter' });
      const id = newId();
      await put(`letters/${id}.json`, JSON.stringify({ t, at: Date.now() }), {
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
      return res.status(200).json({ t: j.t });
    }
    res.setHeader('allow', 'GET, POST');
    return res.status(405).end();
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}
