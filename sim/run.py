"""Play many simulated phone games (tap controls) and save the results.

  python3 sim/run.py novice,average,skilled 70 4 sim/runs.json
  (player types, games per type, parallel pages, output file)
"""
import asyncio, json, pathlib, sys, time
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / 'build/test.html').as_uri(); P = (ROOT / 'sim/player.js').read_text(encoding='utf8')
skills = sys.argv[1].split(','); N = int(sys.argv[2]); W = int(sys.argv[3]); out = sys.argv[4]
jobs = [(s, 1000 + i * 7919 + k * 331) for k, s in enumerate(skills) for i in range(N)]; res = []
async def worker(b, q):
    pg = await b.new_page(viewport={'width': 390, 'height': 844}); await pg.goto(URL); await pg.wait_for_timeout(1200)
    await pg.evaluate('s => __ev(s)', P)
    while q:
        s, seed = q.pop(); r = await pg.evaluate("([s, seed]) => __ev(`__play('${s}', ${seed})`)", [s, seed]); r['skill'] = s; res.append(r); print(s, r, flush=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=swiftshader']); q = list(jobs); t = time.time()
        await asyncio.gather(*[worker(b, q) for _ in range(W)]); await b.close(); print('time', round(time.time() - t), 's')
    json.dump(res, open(out, 'w'))
asyncio.run(main())
