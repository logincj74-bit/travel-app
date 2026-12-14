/* Shared travel expenses — existing RPC contract, no database changes. */
(() => {
'use strict';
const e = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const currencies=['KRW','JPY','USD','EUR','VND','THB','TWD','GBP','AUD','CAD','CNY','SGD','HKD'];
const scale=c=>['KRW','JPY','VND'].includes(c)?1:100;
const money=(n,c)=>Number(n).toLocaleString('ko-KR',{maximumFractionDigits:scale(c)===1?0:2})+' '+c;
// 경비별 부담자(participants: 회원 id 배열)가 있으면 그 사람들만 나누고, 없으면 참여자 전원이 나눈다.
// 금액은 통화 최소 단위 정수로 계산하고, 나머지는 경비마다 id 순서로 1단위씩 배분해 합계가 정확히 맞는다.
function settlement(members,expenses){
 const people=[...members].sort((a,b)=>a.id.localeCompare(b.id)),ids=new Set(people.map(p=>p.id)),moves=[],totals=[],warnings=[];
 if(!people.length)return {moves,totals,warnings};
 const sharers=x=>Array.isArray(x.participants)&&x.participants.length?[...new Set(x.participants.map(String))].sort((a,b)=>a.localeCompare(b)):people.map(p=>p.id);
 for(const c of [...new Set(expenses.map(x=>x.currency))].sort()){
  const k=scale(c),rows=expenses.filter(x=>x.currency===c),total=rows.reduce((s,x)=>s+Math.round(Number(x.amount)*k),0);
  if(!Number.isSafeInteger(total)||rows.some(x=>!ids.has(x.payer))){warnings.push(c+' 결제자 또는 금액을 확인해 주세요. 탈퇴 회원의 지출은 먼저 수정해야 합니다.');continue;}
  if(rows.some(x=>sharers(x).some(id=>!ids.has(id)))){warnings.push(c+' 부담자에 지금 참여하지 않는 회원이 있습니다. 해당 지출의 부담자를 다시 선택해 주세요.');continue;}
  // 부담액: 경비마다 몫의 정수 부분을 먼저 주고, 남은 단위는 통화 전체에서 정확한 몫과의 차이(소수 부분)가 큰 사람부터 1단위씩(같으면 id 순).
  // 그래서 누구도 정확한 몫과 1단위 이상 차이 나지 않고 합계는 총액과 같다. 전원 부담만 있으면 이전 계산과 결과가 같다.
  const owe=new Map(people.map(p=>[p.id,0])),frac=new Map(people.map(p=>[p.id,0]));let rest=total;
  for(const x of rows){const list=sharers(x),n=Math.round(Number(x.amount)*k),base=Math.floor(n/list.length),rem=n%list.length;
   for(const id of list){owe.set(id,owe.get(id)+base);frac.set(id,frac.get(id)+rem/list.length);rest-=base;}}
  for(const p of people){const whole=Math.floor(frac.get(p.id)+1e-9);owe.set(p.id,owe.get(p.id)+whole);frac.set(p.id,frac.get(p.id)-whole);rest-=whole;}
  for(const p of [...people].sort((a,b)=>frac.get(b.id)-frac.get(a.id)>1e-9?1:frac.get(a.id)-frac.get(b.id)>1e-9?-1:a.id.localeCompare(b.id)).slice(0,rest))owe.set(p.id,owe.get(p.id)+1);
  const balances=people.map(p=>({...p,b:rows.filter(x=>x.payer===p.id).reduce((s,x)=>s+Math.round(Number(x.amount)*k),0)-owe.get(p.id)}));
  const creditors=balances.filter(p=>p.b>0),debtors=balances.filter(p=>p.b<0);
  let j=0;for(const d of debtors){while(d.b<0&&j<creditors.length){const cr=creditors[j],n=Math.min(-d.b,cr.b);moves.push({from:d.id,to:cr.id,fromLabel:d.label,toLabel:cr.label,amount:n/k,currency:c});d.b+=n;cr.b-=n;if(!cr.b)j++;}}
  const shares=[...owe.values()],partial=rows.some(x=>Array.isArray(x.participants)&&x.participants.length);
  totals.push({currency:c,total:total/k,minimum:Math.min(...shares)/k,maximum:Math.max(...shares)/k,partial,
   shares:people.map(p=>({id:p.id,label:p.label,amount:owe.get(p.id)/k}))});
 }
 return {moves,totals,warnings};
}
window.travelSettlement=settlement;
window.travelCurrencyScale=scale;
window.travelExpenseMarkup=(data,me,owner=false)=>{
 const members=data.members||[],expenses=data.expenses||[],claims=data.claims||[],result=settlement(members,expenses);
 const hidden=(n,v)=>'<input type="hidden" name="'+n+'" value="'+e(v)+'">';
 const submit=t=>'<button class="btn primary" type="submit">'+t+'</button>';
 const form=(a,s)=>'<form data-action="'+a+'">'+s+'</form>';
 const options=(values,selected)=>values.map(p=>'<option value="'+e(p.id)+'"'+(p.id===selected?' selected':'')+'>'+e(p.label)+'</option>').join('');
 const editor=x=>form('expense-save',(x?hidden('id',x.id)+hidden('version',x.version):'')+
 '<label>지출 항목<input name="title" required maxlength="80" value="'+e(x?.title)+'"></label>'+
 '<label>금액<input name="amount" type="number" min="0.01" max="9999999999" step="0.01" required value="'+e(x?.amount)+'"></label>'+
 '<label>통화<select name="currency">'+options([...new Set([x?.currency,...currencies].filter(Boolean))].map(c=>({id:c,label:c})),x?.currency||'KRW')+'</select></label>'+
 '<label>결제자<select name="payer" required>'+options(x&&!members.some(p=>p.id===x.payer)?[...members,{id:x.payer,label:x.payer_label+' (이전 참여자)'}]:members,x?.payer||me)+'</select></label>'+
 '<fieldset><legend>함께 부담한 사람 (모두 선택하면 전원 균등)</legend>'+members.map(p=>'<label><input type="checkbox" name="participants" value="'+e(p.id)+'"'+(!x?.participants?.length||x.participants.includes(p.id)?' checked':'')+'> '+e(p.label)+'</label>').join('')+'</fieldset>'+submit(x?'수정 저장':'지출 추가'));
 const moves=result.moves.map(m=>'<article><b>'+e(m.fromLabel)+' → '+e(m.toLabel)+'</b><p>'+e(money(m.amount,m.currency))+'</p>'+
 (m.to===me?form('expense-claim',hidden('recipient',m.from)+hidden('body',m.fromLabel+' 님 → '+m.toLabel+' 님: '+money(m.amount,m.currency)+' 정산 요청')+submit('비용 청구')):'')+'</article>').join('');
 return '<section id="view-expenses" tabindex="-1"><h2>공동 경비와 정산</h2><p>참여자 '+members.length+'명 · 통화별 분담 (지출마다 부담한 사람끼리, 나머지 최소 통화 단위까지 배분)</p>'+
 result.totals.map(t=>'<p><b>총 '+e(money(t.total,t.currency))+'</b> · '+(t.partial?'1인 부담 '+t.shares.map(x=>e(x.label)+' '+e(money(x.amount,t.currency))).join(', '):'1인 '+e(money(t.minimum,t.currency))+(t.minimum!==t.maximum?' ~ '+e(money(t.maximum,t.currency)):''))+'</p>').join('')+
 '<details><summary>지출 추가</summary>'+editor(null)+'</details>'+
 expenses.map(x=>'<article><b>'+e(x.title)+'</b><p>'+e(x.payer_label)+' · '+e(money(x.amount,x.currency))+'</p><details><summary>수정 / 삭제</summary>'+editor(x)+form('expense-trash',hidden('id',x.id)+hidden('version',x.version)+submit('휴지통 이동'))+'</details></article>').join('')+
 '<h3>자동 정산</h3><p>청구 전 기존 청구 내역을 확인해 주세요. 입금 완료는 지출 원장이나 자동 정산 결과를 변경하지 않습니다.</p>'+result.warnings.map(w=>'<p>'+e(w)+'</p>').join('')+(moves||'<p>현재 표시할 정산 내역이 없습니다.</p>')+
 '<h3 id="view-claims" tabindex="-1">비용 청구 및 입금 내역</h3><p>입금 완료는 송금한 회원이 직접 표시합니다. 실제 은행 송금 확인은 아닙니다.</p>'+
 (claims.map(c=>'<article><b>'+e(c.sender_label)+' → '+e(c.recipient_label||'일행')+'</b><p style="white-space:pre-wrap">'+e(c.body)+'</p><small>'+e(new Date(c.created_at).toLocaleString('ko-KR'))+'</small>'+
 (c.payments||[]).map(p=>'<p>'+e(p.label)+' · '+(p.paid_at?'입금 완료':'입금 대기')+'</p>'+(p.mine?form('expense-paid',hidden('id',c.id)+hidden('paid',p.paid_at?'false':'true')+submit(p.paid_at?'입금 표시 취소':'입금 완료')):'')).join('')+((owner||c.sender===me)?form('claim-trash',hidden('id',c.id)+submit('청구 내역 삭제 · 휴지통 이동')):'')+'</article>').join('')||'<p>아직 청구 내역이 없습니다.</p>')+'</section>';
};
})();