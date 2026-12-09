"""Estimate how many people get a gift, from simulated games (Monte Carlo).

  python3 sim/report.py sim/runs.json 35
Assumptions: each person plays 1-3 times (35/40/25%) and their best game counts; the bonus question is answered
right by 55% / 70% / 85% of novice / average / skilled players (+1 m, not when swallowed).
"""
import json, random, statistics as st, sys
RANK_A, RANK_S = 25, 35
runs = json.load(open(sys.argv[1])); N = int(sys.argv[2]) if len(sys.argv) > 2 else 30
pool = {s: [r for r in runs if r['skill'] == s] for s in ('novice', 'average', 'skilled')}
QP = {'novice': .55, 'average': .7, 'skilled': .85}
MIX = {'Đông người mới': (.5, .35, .15), 'Cân bằng': (.35, .45, .2), 'Nhiều người quen game': (.2, .45, .35)}
print('Mỗi ván (chưa tính câu hỏi):')
for s, v in pool.items():
    alive = [r['m'] for r in v if not r['dead']]
    print(f"  {s:8} {len(v):3} ván · trung vị {st.median(r['m'] for r in v):.1f} m · bị nuốt {100 * sum(r['dead'] for r in v) / len(v):.0f}% · "
          f"≥{RANK_A} m {100 * sum(m >= RANK_A for m in alive) / len(v):.0f}% · ≥{RANK_S} m {100 * sum(m >= RANK_S for m in alive) / len(v):.0f}%")
print(f'\n{N} người tham gia (trung bình, khoảng 90%):')
for name, mix in MIX.items():
    gifts, S = [], []
    for _ in range(5000):
        g = s_ = 0
        for _ in range(N):
            sk = random.choices(list(pool), mix)[0]; best = None
            for _ in range(random.choices([1, 2, 3], [.35, .4, .25])[0]):
                r = random.choice(pool[sk])
                if r['dead']: continue
                m = r['m'] + (1 if random.random() < QP[sk] else 0); best = m if best is None else max(best, m)
            g += best is not None and best >= RANK_A; s_ += best is not None and best >= RANK_S
        gifts.append(g); S.append(s_)
    q = lambda v: f'{st.mean(v):.1f} ({sorted(v)[250]}-{sorted(v)[4750]})'
    print(f'  {name:22} nhận quà {q(gifts)} · hạng S {q(S)}')
