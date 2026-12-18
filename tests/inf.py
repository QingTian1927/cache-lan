"""Cache Invalidation, the endless mode: rules, bots, results, play again, its leaderboard (against a stand-in for Supabase),
and the 60-second game left as it was.   python3 tests/inf.py [folder for screenshots]"""
import json, pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; URL = (ROOT / 'build/test.html').as_uri(); SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None; fails = []
BOT = (ROOT / 'tests/bot.js').read_text(encoding='utf8')
def check(name, ok, info=''): print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
db = {f'p{i}': {'name': f'Bot{i}', 's': 200 - i * 3, 'wave': 10 - i // 7} for i in range(30)}; calls = []
def serve(route):
    q = route.request; h = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}
    if q.method == 'OPTIONS': return route.fulfill(status=204, headers=h)
    fn, a = q.url.split('/')[-1], json.loads(q.post_data); calls.append((fn, a)); who = a.get('p_player')
    if fn == 'submit_endless': o = db.get(who, {'s': 0}); db[who] = {'name': a['p_name'], 's': max(o['s'], a['p_s']), 'wave': a['p_wave']}
    if fn not in ('submit_endless', 'endless_board'): return route.fulfill(status=200, headers=h, content_type='application/json', body='{"total": 0, "top": [], "me": null, "above": null}')
    L = sorted(db.items(), key=lambda kv: -kv[1]['s']); R = [{'rank': i + 1, **v, 'me': k == who} for i, (k, v) in enumerate(L)]; me = next((r for r in R if r['me']), None)
    route.fulfill(status=200, headers=h, content_type='application/json', body=json.dumps({'total': len(R), 'top': R[:50], 'me': me, 'above': R[me['rank'] - 2] if me and me['rank'] > 1 else None}))
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); pg = b.new_context(viewport={'width': 360, 'height': 740}, is_mobile=True, has_touch=True).new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:300])); pg.route('http://localhost:8786/**', serve); pg.route('http://localhost:8787/**', lambda r: r.abort())
    ev = lambda s: pg.evaluate('s => __ev(s)', s)
    def shot(n):
        if SHOTS: SHOTS.mkdir(exist_ok=True); pg.screenshot(path=str(SHOTS / f'{n}.png'))
    def run(secs):   # the game at 30 frames a second, without drawing
        return ev(f"(() => {{ for (let k = 0; k < {secs} * 30; k++) {{ if (window.__wantDash) {{ window.__wantDash = false; dash(); }} update(1 / 30); if (G.mode !== 'play') break; }} return G.mode; }})()")
    pg.goto(URL + '#lite'); pg.wait_for_timeout(1200)
    check('locked until one game is played', pg.is_disabled('#toInf'))
    ev("store.set('seen', true); title()"); check('then open', pg.is_enabled('#toInf')); shot('i0-title')

    # a run starts straight away: no missions, a bit bigger than a new Cache, the four usual rivals
    pg.click('#toInf'); pg.wait_for_function("G.mode === 'play'", timeout=30000)
    r = ev("[INF, MS.list.length, !!document.querySelector('.deal'), +(B.rT * M_PER_R).toFixed(1), rivals.length, document.querySelector('#tmW').textContent]")
    check('starts: no missions, 2.5 m, 4 rivals, wave 1', r == [True, 0, False, 2.5, 4, 'Đợt 1'], r)
    ev("readInput = () => [0, 0]; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; rv.think = 999; rv.goal = {x: rv.x, z: rv.z}; })")   # (nobody around, nothing eaten)
    ev("window.__eat = eatObj; eatObj = () => {}")   # (nothing walks into the ball and gets eaten while we measure)
    m0 = ev('B.rT'); run(3); m1 = ev('B.rT'); run(5); m2 = ev('B.rT'); ev("eatObj = window.__eat")
    check('no shrinking in the first seconds, then the TTL runs', m1 == m0 and m2 < m1 * .99, (m0, m1, m2))
    ev("G.t = DUR - 19.9"); run(.3); r = ev("[G.infW, rivals.map(rv => rv.name).includes('Cache Cam'), $('#toastBox').textContent]")
    check('wave 2: a hunter joins, and you are told', r[0] == 2 and r[1] and 'ĐỢT 2' in r[2] and 'Cache Cam' in r[2], r)
    ev("G.t = DUR - 39.9"); run(.3); check('wave 3: the thief joins', ev("rivals.some(rv => rv.pers === 'thief')"))
    check('shrinks faster every wave', ev("(() => { const a = (G.infW = 1, infDecay()), b = (G.infW = 6, infDecay()); G.infW = 3; return b > a * 1.6; })()"))
    shot('i1-play')

    # the hunters: they chase you, and a biter never grows big enough to swallow you, even after biting
    ev("(() => { const h = rivals.find(rv => rv.k === 4); h.x = B.x + 9; h.z = B.z; h.tired = 0; h.think = 0; h.rT = h.r = B.rT * 1.45; readInput = () => [0, 0]; B.inv = 0; })()")
    d0 = ev("Math.hypot(rivals.find(rv => rv.k === 4).x - B.x, rivals.find(rv => rv.k === 4).z - B.z)"); run(.6)
    check('a hunter comes for you', ev("(() => { const h = rivals.find(rv => rv.k === 4); return h.goal.hunt && Math.hypot(h.x - B.x, h.z - B.z) < " + str(d0) + "; })()"))
    ev(BOT); ev("B.inv = 0; B.rT = 8 / M_PER_R; G.infW = 4; G.t = DUR - 70; window.__mx = 0; const _u = update; window.__u = _u")
    q = ev("(() => { let mx = 0; for (let k = 0; k < 30 * 25; k++) { if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); for (const rv of rivals) if (rv.pers === 'hunter' && rv.k === 4 || rv.pers === 'tease') mx = Math.max(mx, rv.r / B.r); if (G.mode !== 'play') break; } return +mx.toFixed(2); })()")
    check('biters (Cam, Tím) stay biters', q < SWALLOW if (SWALLOW := 1.6) else False, q)

    # shrinking: what was rolled up when the ball was big falls off, so it always looks its size
    ev("(() => { B.inv = 99; B.rT = B.r = 3; for (let k = 0; k < 14; k++) { const kd = KIND_LIST.filter(x => x.s > 1 && x.s < 2.2)[k % 3], m = new THREE.Mesh(kd.geo, MAT); m.position.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(2.6); B.rollG.add(m); B.items.push({m, s: kd.s, label: kd.label, cat: kd.cat, h: kd.h}); } G.mode = 'play'; B.rT = .8; readInput = () => [0, 0]; window.__eat = eatObj; window.__deb = eatDebris; eatObj = eatDebris = () => {}; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; rv.think = 99; }); })()"); run(6); ev("eatObj = window.__eat; eatDebris = window.__deb")
    r = ev("[B.items.filter(it => it.s > B.r * .8).length, +(B.r).toFixed(2), G.mode]")
    check('shrunk: the big things it carried came off', r[0] == 0 and r[1] < 1, r)
    # run out of TTL: the run ends, the results come quickly, the best time is kept
    ev("closePanel(); startGame()"); pg.wait_for_function("G.mode === 'play'", timeout=30000)
    ev("readInput = () => [0, 0]; window.__eat = eatObj; window.__deb = eatDebris; eatObj = eatDebris = () => {}; G.t = DUR - 83; B.rT = R0 * 1.01; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; })"); run(2)
    pg.wait_for_selector('.infHead', timeout=6000); r = ev("[document.querySelector('.infHead strong').textContent, document.querySelector('.infHead b').textContent, store.get('infBest', 0), !document.querySelector('.quiz')]")
    check('evicted: results with the time and the wave, record kept', r[0] in ('1:23', '1:24', '1:25') and r[1] in ('Đợt 5',) and r[2] >= 83 and r[3], r); shot('i2-results'); ev("eatObj = window.__eat; eatDebris = window.__deb")
    check('results: asks for a name for the endless list', pg.is_visible('#lbForm'))
    pg.fill('#lbName', 'Dũng'); pg.click('#lbForm button'); pg.wait_for_selector('.lbHead'); t = pg.inner_text('.lbHead')
    sent = [c for c in calls if c[0] == 'submit_endless']; check('sent to the endless list: id, name, seconds, wave', sent and sent[-1][1]['p_name'] == 'Dũng' and sent[-1][1]['p_s'] >= 83 and sent[-1][1]['p_wave'] == 5, sent[-1][1] if sent else calls)
    check('place shown, in seconds', 'Hạng' in t and 'giây' in t, t.replace('\n', ' ')); shot('i3-rank')

    # play again: one tap, the same mode
    pg.click('#again'); pg.wait_for_function("G.mode === 'play'", timeout=30000)
    check('play again: endless again, from the start', ev("[INF, G.infW, +(B.rT * M_PER_R).toFixed(1), rivals.length]") == [True, 1, 2.5, 4])
    ev("pause()"); check('pause shows the time lasted', 'đã trụ' in pg.inner_text('#panel') if pg.locator('#panel').count() else 'đã trụ' in ev("panelEl.textContent")); ev("$('#resume').click()")

    # swallowed by a big one (after the first seconds)
    ev("G.t = DUR - 30; const big = rivals.find(rv => rv.pers === 'glutton'); big.rT = big.r = B.rT * 2.2; big.x = B.x + (B.r + big.r) * .8; big.z = B.z; big.vx = big.vz = 0"); run(.2)
    pg.wait_for_selector('.infHead', timeout=6000); check('swallowed: says by whom', 'Cache Lá' in pg.inner_text('.infHead'), pg.inner_text('.infHead'))

    # the list page: both lists, the endless one in minutes and seconds
    ev("title()"); pg.click('#toBoard'); pg.wait_for_timeout(600); pg.click('#lbT2'); pg.wait_for_selector('.lbList'); t = pg.inner_text('.lbList')
    check('list page: the endless tab, times and waves', '3:20' in t and 'Đợt 10' in t and 'Dũng' in pg.inner_text('.lbList .me'), t[:60].replace('\n', ' ')); shot('i4-board')
    pg.click('#lbT1'); pg.wait_for_timeout(600); check('and back to the 60-second list', ev("document.querySelector('#lbT1').classList.contains('on')"))

    # the 60-second game is as it was
    ev("title()"); pg.click('#start'); pg.wait_for_function("G.mode === 'play'", timeout=30000)
    r = ev("[INF, DUR, MS.list.length >= 0, +(B.rT * M_PER_R).toFixed(1), rivals.some(rv => rv.k >= 4), document.querySelector('#tmW').hidden]")
    check('60-second game unchanged: 1.5 m, no extra bots, no wave', r == [False, 60, True, 1.5, False, True], r)
    ev("readInput = () => [0, 0]; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; })"); m0 = ev('B.rT'); run(8); check('and no TTL there', ev('B.rT') >= m0)
    check('no page errors', not errs, errs); b.close()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
