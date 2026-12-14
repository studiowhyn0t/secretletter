# 비밀편지: Vercel → Cloudflare 이사

구성: Cloudflare Workers(화면 + /api/letter) + D1(편지 보관). 편지는 계속 암호문으로만 저장돼요.

## 1. 준비 (cloudflare 브랜치에서)
```bash
git fetch && git checkout cloudflare
npm install
npx wrangler login
npx wrangler d1 create secretpen      # 나온 database_id를 wrangler.jsonc에 붙여넣기
npx wrangler d1 execute secretpen --remote --file=schema.sql
npx wrangler deploy                    # → https://secretpen.<계정>.workers.dev
```
새 주소에서 편지 하나 써서 링크로 열리는지 확인.

## 2. 데이터 옮기기 (Upstash Redis + Vercel Blob → D1)
```bash
npx vercel link                                        # secretpen 프로젝트 선택
npx vercel env pull .env.migrate --environment=production
npm run export-vercel                                  # → migrate-data.sql
npx wrangler d1 execute secretpen --remote --file=migrate-data.sql
npx wrangler d1 execute secretpen --remote --command="SELECT COUNT(*) FROM letters"
rm .env.migrate
```
스크립트가 찍은 합계와 COUNT가 같으면 끝. 같은 걸 여러 번 돌려도 중복되지 않아요(INSERT OR IGNORE).
→ 1번 배포 후 ~ Vercel 끄기 전 사이에 Vercel 쪽에 새로 써진 편지가 있을 수 있으니, 3번 직전에 2번을 한 번 더 돌려요.

## 3. 옛 링크 살리기 (secretpen.vercel.app/l/... → 새 주소)
이미 보낸 링크는 secretpen.vercel.app 이에요. Vercel 프로젝트를 지우면 다 깨지니까,
main 브랜치의 vercel.json을 아래로 바꾸고 api/ 를 지워 '넘겨주기 전용'으로 남겨요 (무료 Hobby에서도 됨).
'#' 뒤 열쇠는 브라우저가 넘겨줄 때 그대로 따라가요.
```json
{ "redirects": [ { "source": "/(.*)", "destination": "https://새주소/$1", "permanent": true } ] }
```
그다음 Vercel의 Upstash·Blob 저장소는 지워도 돼요.
