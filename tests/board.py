"""The leaderboard on the phone, against a stand-in for Supabase (the database side was tried in a throwaway Postgres).   python3 tests/board.py [folder for screenshots]"""
import json, pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; URL = (ROOT / 'build/test.html').as_uri(); SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None; fails = []
def check(name, ok, info=''): print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
db = {f'p{i}': {'name': ['An', '<b>Bình</b>', 'Chi'][i % 3] + str(i), 'm': round(30 - i * .4, 1), 'eaten': 300 - i} for i in range(60)}; calls = []; down = [False]
def serve(route):
    q = route.request; h = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}
    if q.method == 'OPTIONS': return route.fulfill(status=204, headers=h)
    fn, a = q.url.split('/')[-1], json.loads(q.post_data); calls.append((fn, a)); who = a.get('p_player')
    if down[0]: return route.abort()
    if fn == 'remove_score': db.pop(who, None); return route.fulfill(status=204, headers=h)
    if fn == 'submit_score' and any(k != who and v['name'].lower() == a['p_name'].lower() for k, v in db.items()): return route.fulfill(status=400, headers=h, content_type='application/json', body='{"code":"P0001","message":"name taken"}')
    if fn == 'submit_score': o = db.get(who, {'m': 0, 'eaten': 0}); db[who] = {'name': a['p_name'][:16], 'm': max(o['m'], a['p_m']), 'eaten': a['p_eaten']}
    L = sorted(db.items(), key=lambda kv: -kv[1]['m']); R = [{'rank': i + 1, **v, 'me': k == who} for i, (k, v) in enumerate(L)]; me = next((r for r in R if r['me']), None)
    route.fulfill(status=200, headers=h, content_type='application/json', body=json.dumps({'total': len(R), 'top': R[:50], 'me': me, 'above': R[me['rank'] - 2] if me and me['rank'] > 1 else None}))
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); pg = b.new_context(viewport={'width': 360, 'height': 740}, is_mobile=True, has_touch=True).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)[:300])); pg.route('http://localhost:8786/**', serve); pg.route('http://localhost:8787/**', lambda r: r.abort())
    ev = lambda s: pg.evaluate('s => __ev(s)', s)
    def shot(n):
        if SHOTS: SHOTS.mkdir(exist_ok=True); pg.screenshot(path=str(SHOTS / f'{n}.png'))
    def over(m, dead=False): who = '{name: "Tím"}' if dead else 'null'; ev(f"startGame(); G.mode = 'end'; G.quizM = 0; MS.list = []; B.rT = {m} / M_PER_R; B.eaten = 77; G.dead = {who}; results()"); pg.wait_for_timeout(1200)
    pg.goto(URL + '#lite'); pg.wait_for_timeout(900); shot('b0-title'); check('nothing is sent before a name is given', not calls)
    over(9, True); check('swallowed, no record yet: no form', pg.is_hidden('#lbBox')); over(12.3); check('a record asks for a name, sends nothing', pg.is_visible('#lbForm') and not calls); pg.locator('#lbBox').scroll_into_view_if_needed(); shot('b1-ask')
    pg.fill('#lbName', 'Dũng'); down[0] = True; pg.click('#lbForm button'); pg.wait_for_function("document.querySelector('#lbForm button').textContent === 'Thử lại'"); check('no network: says so, name not kept', ev("store.get('lbName', '')") == ''); down[0] = False
    pg.fill('#lbName', 'an0'); pg.click('#lbForm button'); pg.wait_for_function("document.querySelector('#lbBox').textContent.includes('có người dùng rồi')"); check('a name somebody has: asks for another', ev("store.get('lbName', '')") == '' and pg.is_enabled('#lbForm button')); shot('b1-taken'); pg.fill('#lbName', 'Dũng')
    pg.click('#lbForm button'); pg.wait_for_selector('.lbHead'); t = pg.inner_text('.lbHead'); check('place and the next one to beat', 'Hạng 46 trong 61' in t and 'vượt' in t, t.replace('\n', ' ')); shot('b2-rank'); pg.click('#lbMore'); check('list: the first ten and you', pg.locator('#lbBox .mpRank > div').count() == 11); pg.locator('#lbBox').scroll_into_view_if_needed(); shot('b3-list')
    me = calls[-1][1]; check('sent: id, name, size, things', len(me['p_player']) == 36 and (me['p_name'], me['p_m'], me['p_eaten']) == ('Dũng', 12.3, 77), me)
    n = len(calls); over(8); pg.wait_for_selector('.lbHead'); check('no record: only reads', [c[0] for c in calls[n:]] == ['leaderboard'])
    down[0] = True; over(40); pg.wait_for_function("document.querySelector('#lbBox').textContent.includes('tự gửi lại')"); down[0] = False; n = len(calls); pg.reload(); pg.wait_for_timeout(1200); check('a record that could not be sent goes next time', [(c[0], c[1]['p_m']) for c in calls[n:]] == [('submit_score', 40)], calls[n:])
    pg.click('#toBoard'); pg.wait_for_selector('.lbList'); pg.wait_for_timeout(900); shot('b4-board'); check('whole list, you on top, names as text', pg.locator('.lbList > div').count() == 50 and 'Dũng' in pg.inner_text('.lbList .me') and pg.locator('.lbList span b').count() == 0)
    pg.click('#lbRen'); pg.fill('#lbName', 'An0'); pg.click('#lbForm button'); pg.wait_for_function("document.querySelector('.lbNote').textContent.includes('có người dùng rồi')"); check('renaming to a taken name: the old one stays', ev("store.get('lbName', '')") == 'Dũng')
    pg.fill('#lbName', 'wasd'); pg.click('#lbForm button'); pg.wait_for_selector('#lbDel'); check('rename', 'wasd' in pg.inner_text('.lbList .me')); pg.click('#lbDel'); pg.click('#lbDel'); pg.wait_for_selector('#lbForm'); check('removed on request', me['p_player'] not in db and len(db) == 60); shot('b5-removed')
    ev("store.set('lbName', 'An0'); store.set('lbSent', 0)"); over(5); pg.wait_for_selector('#lbForm'); check('removed, and the name went to somebody else: asks again', True)
    pg.evaluate('window.claude = {}'); ev('title()'); check('not in the copy on claude.ai', pg.locator('#toBoard').count() == 0); check('no page errors', not errs, errs); b.close()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
