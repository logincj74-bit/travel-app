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
assert.deepEqual([r.totals[0].total, r.totals[0].minimum, r.totals[0].maximum, r.totals[0].partial], [100, 33, 34, false]);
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

// 4. 일부 참여자만 부담하는 경비
const m4 = [{id: 'a', label: 'A'}, {id: 'b', label: 'B'}, {id: 'c', label: 'C'}, {id: 'd', label: 'D'}];
r = settle(m4, [{payer: 'a', amount: 40000, currency: 'KRW'}, {payer: 'b', amount: 10000, currency: 'KRW', participants: ['b', 'c']}]);
// A 4만(4명 각 1만), B 1만(B·C 각 5천) → 부담 A1만 B1.5만 C1.5만 D1만
assert.deepEqual(r.totals[0].shares.map(x => x.amount), [10000, 15000, 15000, 10000]); assert.equal(r.totals[0].partial, true);
assert.deepEqual(r.moves.map(x => [x.from, x.to, x.amount]), [['b', 'a', 5000], ['c', 'a', 15000], ['d', 'a', 10000]]);
r = settle(m4, [{payer: 'a', amount: 100, currency: 'KRW', participants: ['c', 'b', 'b']}]);   // 중복·순서 무관, 나머지는 id 순
assert.deepEqual(r.totals[0].shares.map(x => x.amount), [0, 50, 50, 0]);
r = settle(m4, [{payer: 'a', amount: 1, currency: 'USD', participants: ['gone']}]);
assert.equal(r.warnings.length, 1); assert.equal(r.moves.length, 0);
assert.equal(settle(m4, [{payer: 'a', amount: 5, currency: 'KRW', participants: []}]).totals[0].partial, false); // 빈 목록 = 전원
for (let t = 0; t < 3000; t++) {
  const people = Array.from({length: 1 + rnd(7)}, (_, i) => ({id: 'p' + i, label: 'P' + i}));
  const ex = Array.from({length: rnd(10)}, () => {
    const c = curs[rnd(4)], k = scale(c), part = people.filter(() => rnd(2)).map(p => p.id);
    return {payer: people[rnd(people.length)].id, currency: c, amount: (1 + rnd(3000000)) / k, participants: part.length ? part : undefined};
  });
  const res = settle(people, ex);
  for (const c of new Set(ex.map(x => x.currency))) {
    const k = scale(c), rows = ex.filter(x => x.currency === c), want = Object.fromEntries(people.map(p => [p.id, 0]));
    for (const x of rows) {   // 정확한 몫(소수)
      const list = x.participants ?? people.map(p => p.id), n = Math.round(x.amount * k);
      for (const id of list) want[id] += n / list.length;
    }
    const total = rows.reduce((s, x) => s + Math.round(x.amount * k), 0), got = res.totals.find(x => x.currency === c).shares;
    assert.equal(got.reduce((s, x) => s + Math.round(x.amount * k), 0), total, '부담액 합계 = 총액');
    for (const g of got) assert.ok(Math.abs(Math.round(g.amount * k) - want[g.id]) < 1 + 1e-6, `${c} ${g.id} 정확한 몫과 1단위 미만 차이`);
    const net = Object.fromEntries(people.map(p => [p.id, rows.filter(x => x.payer === p.id).reduce((s, x) => s + Math.round(x.amount * k), 0)]));
    for (const x of res.moves.filter(x => x.currency === c)) { const n = Math.round(x.amount * k); assert.ok(n > 0); net[x.from] += n; net[x.to] -= n; }
    for (const g of got) assert.equal(net[g.id], Math.round(g.amount * k), `${c} ${g.id} 송금 후 실제 부담 = 부담액`);
  }
}
const pdf = readFileSync(new URL('../travel-pdf.js', import.meta.url), 'utf8'), shared = readFileSync(new URL('../shared.js', import.meta.url), 'utf8');
assert.match(app, /participants: x\.share\?\.map\(String\)/g); assert.match(pdf, /1인 부담/); assert.match(shared, /fields\.participants =/);
console.log('settlement test: PASS (고정 사례 + 무작위 3000건 + 일부 부담 고정·무작위 3000건)');
