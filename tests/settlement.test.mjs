// 경비 정산 정확성 (공동 여행·개인 여행·PDF 공통 계산 travelSettlement). 합성 자료만 사용.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const win = {};
vm.runInNewContext(readFileSync(new URL('../shared-expenses.js', import.meta.url), 'utf8'), {window: win});
const settle = (...a) => JSON.parse(JSON.stringify(win.travelSettlement(...a))), scale = win.travelCurrencyScale;
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

// 1. 개인 여행 화면도 같은 계산을 쓴다(0.5 미만 버림·소수 계산 제거)
assert.match(app, /function settle\(t\) \{\s*const r = window\.travelSettlement\(/);
assert.ok(!/b\.v > 0\.5|owe > 0\.5/.test(app), '이전 0.5 버림 계산이 남아 있음');

// 2. 고정 사례
const m3 = [{id: '0', label: '나'}, {id: '1', label: 'A'}, {id: '2', label: 'B'}];
let r = settle(m3, [{payer: '0', amount: 0.29, currency: 'EUR'}]);
assert.deepEqual(r.moves.map(x => [x.from, x.to, x.amount]), [['1', '0', 0.1], ['2', '0', 0.09]]); // 이전 계산은 0.5 미만이라 정산 없음
r = settle(m3, [{payer: '0', amount: 10.5, currency: 'USD'}]);
assert.deepEqual(r.moves.map(x => x.amount), [3.5, 3.5]);
r = settle(m3, [{payer: '1', amount: 100, currency: 'KRW'}]);
assert.deepEqual(r.totals[0], {currency: 'KRW', total: 100, minimum: 33, maximum: 34});
r = settle(m3, [{payer: 'gone', amount: 5000, currency: 'KRW'}, {payer: '0', amount: 3, currency: 'USD'}]);
assert.equal(r.warnings.length, 1); assert.ok(r.moves.every(x => x.currency === 'USD')); // 탈퇴 결제자 통화만 보류
assert.deepEqual(settle([], [{payer: '0', amount: 1, currency: 'KRW'}]).moves, []);
assert.equal(scale('KRW'), 1); assert.equal(scale('USD'), 100);

// 3. 무작위 검사: 통화별로 (낸 돈 - 부담액) 이 송금 후 모두 0, 부담액 차이는 최소 단위 1 이하, 송금액은 양수
let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const curs = ['KRW', 'USD', 'JPY', 'EUR'];
for (let t = 0; t < 3000; t++) {
  const people = Array.from({length: 1 + rnd(8)}, (_, i) => ({id: 'p' + i, label: 'P' + i}));
  const ex = Array.from({length: rnd(12)}, () => {
    const c = curs[rnd(4)], k = scale(c);
    return {payer: people[rnd(people.length)].id, currency: c, amount: (1 + rnd(5000000)) / k};
  });
  const res = settle(people, ex);
  assert.equal(res.warnings.length, 0);
  for (const c of new Set(ex.map(x => x.currency))) {
    const k = scale(c), rows = ex.filter(x => x.currency === c);
    const total = rows.reduce((s, x) => s + Math.round(x.amount * k), 0), tot = res.totals.find(x => x.currency === c);
    assert.equal(Math.round(tot.total * k), total);
    assert.ok(Math.round(tot.maximum * k) - Math.round(tot.minimum * k) <= 1);
    const net = Object.fromEntries(people.map(p => [p.id, rows.filter(x => x.payer === p.id).reduce((s, x) => s + Math.round(x.amount * k), 0)]));
    const mv = res.moves.filter(x => x.currency === c);
    for (const x of mv) { const n = Math.round(x.amount * k); assert.ok(n > 0); net[x.from] += n; net[x.to] -= n; }
    const shares = Object.values(net).sort((a, b) => a - b);  // 송금 후 각자 실제 부담액 = 1인 몫(나머지 1단위 차이)
    assert.ok(shares.at(-1) - shares[0] <= 1, `${c} 송금 후 부담 차이 ${shares[0]}~${shares.at(-1)}`);
    assert.equal(shares.reduce((a, b) => a + b, 0), total);
    assert.ok(mv.length <= people.length - 1, '송금 횟수 최대 인원-1');
  }
}
console.log('settlement test: PASS (고정 사례 + 무작위 3000건)');
