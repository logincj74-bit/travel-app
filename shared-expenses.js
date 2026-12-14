/* Shared travel expenses — existing RPC contract, no database changes. */
(() => {
'use strict';
const e = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const currencies=['KRW','JPY','USD','EUR','VND','THB','TWD','GBP','AUD','CAD','CNY','SGD','HKD'];
const scale=c=>['KRW','JPY','VND'].includes(c)?1:100;
const money=(n,c)=>Number(n).toLocaleString('ko-KR',{maximumFractionDigits:scale(c)===1?0:2})+' '+c;
function settlement(members,expenses){
 const people=[...members].sort((a,b)=>a.id.localeCompare(b.id)),ids=new Set(people.map(p=>p.id)),moves=[],totals=[],warnings=[];
 if(!people.length)return {moves,totals,warnings};
 for(const c of [...new Set(expenses.map(x=>x.currency))].sort()){
  const k=scale(c),rows=expenses.filter(x=>x.currency===c),total=rows.reduce((s,x)=>s+Math.round(Number(x.amount)*k),0);
  if(!Number.isSafeInteger(total)||rows.some(x=>!ids.has(x.payer))){warnings.push(c+' 결제자 또는 금액을 확인해 주세요. 탈퇴 회원의 지출은 먼저 수정해야 합니다.');continue;}
  const base=Math.floor(total/people.length),rem=total%people.length;
  const balances=people.map((p,i)=>({...p,b:rows.filter(x=>x.payer===p.id).reduce((s,x)=>s+Math.round(Number(x.amount)*k),0)-base-(i<rem?1:0)}));
  const creditors=balances.filter(p=>p.b>0),debtors=balances.filter(p=>p.b<0);
  let j=0;for(const d of debtors){while(d.b<0&&j<creditors.length){const cr=creditors[j],n=Math.min(-d.b,cr.b);moves.push({from:d.id,to:cr.id,fromLabel:d.label,toLabel:cr.label,amount:n/k,currency:c});d.b+=n;cr.b-=n;if(!cr.b)j++;}}
  totals.push({currency:c,total:total/k,minimum:base/k,maximum:(base+(rem?1:0))/k});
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
 '<label>결제자<select name="payer" required>'+options(x&&!members.some(p=>p.id===x.payer)?[...members,{id:x.payer,label:x.payer_label+' (이전 참여자)'}]:members,x?.payer||me)+'</select></label>'+submit(x?'수정 저장':'지출 추가'));
 const moves=result.moves.map(m=>'<article><b>'+e(m.fromLabel)+' → '+e(m.toLabel)+'</b><p>'+e(money(m.amount,m.currency))+'</p>'+
 (m.to===me?form('expense-claim',hidden('recipient',m.from)+hidden('body',m.fromLabel+' 님 → '+m.toLabel+' 님: '+money(m.amount,m.currency)+' 정산 요청')+submit('비용 청구')):'')+'</article>').join('');
 return '<section id="view-expenses" tabindex="-1"><h2>공동 경비와 정산</h2><p>참여자 '+members.length+'명 · 통화별 균등 분담 (나머지 최소 통화 단위까지 배분)</p>'+
 result.totals.map(t=>'<p><b>총 '+e(money(t.total,t.currency))+'</b> · 1인 '+e(money(t.minimum,t.currency))+(t.minimum!==t.maximum?' ~ '+e(money(t.maximum,t.currency)):'')+'</p>').join('')+
 '<details><summary>지출 추가</summary>'+editor(null)+'</details>'+
 expenses.map(x=>'<article><b>'+e(x.title)+'</b><p>'+e(x.payer_label)+' · '+e(money(x.amount,x.currency))+'</p><details><summary>수정 / 삭제</summary>'+editor(x)+form('expense-trash',hidden('id',x.id)+hidden('version',x.version)+submit('휴지통 이동'))+'</details></article>').join('')+
 '<h3>자동 정산</h3><p>청구 전 기존 청구 내역을 확인해 주세요. 입금 완료는 지출 원장이나 자동 정산 결과를 변경하지 않습니다.</p>'+result.warnings.map(w=>'<p>'+e(w)+'</p>').join('')+(moves||'<p>현재 표시할 정산 내역이 없습니다.</p>')+
 '<h3 id="view-claims" tabindex="-1">비용 청구 및 입금 내역</h3><p>입금 완료는 송금한 회원이 직접 표시합니다. 실제 은행 송금 확인은 아닙니다.</p>'+
 (claims.map(c=>'<article><b>'+e(c.sender_label)+' → '+e(c.recipient_label||'일행')+'</b><p style="white-space:pre-wrap">'+e(c.body)+'</p><small>'+e(new Date(c.created_at).toLocaleString('ko-KR'))+'</small>'+
 (c.payments||[]).map(p=>'<p>'+e(p.label)+' · '+(p.paid_at?'입금 완료':'입금 대기')+'</p>'+(p.mine?form('expense-paid',hidden('id',c.id)+hidden('paid',p.paid_at?'false':'true')+submit(p.paid_at?'입금 표시 취소':'입금 완료')):'')).join('')+((owner||c.sender===me)?form('claim-trash',hidden('id',c.id)+submit('청구 내역 삭제 · 휴지통 이동')):'')+'</article>').join('')||'<p>아직 청구 내역이 없습니다.</p>')+'</section>';
};
})();