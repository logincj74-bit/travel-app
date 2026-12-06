/* Owner-only settlement SMS composer; actual send requires user confirmation in messaging app. */
(() => {
'use strict';
window.travelSettlementSms = function({api,tripId,title,data,me,say}){
 const moves=window.travelSettlement(data.members||[],data.expenses||[]).moves.filter(m=>m.to===me);
 if(!moves.length){say('모임장에게 입금할 정산 금액이 없어요. 다른 회원이 받을 금액은 해당 회원에게 보내야 합니다.');return;}
 const recipients=[...new Map(moves.map(m=>[m.from,m.fromLabel])).entries()];
 const dialog=document.createElement('dialog');
 dialog.className='settlement-sms-dialog';
 dialog.setAttribute('aria-labelledby','sms-heading');
 dialog.innerHTML='<header class="sms-header"><h2 id="sms-heading">정산 문자 보내기</h2><button type="button" class="sms-close" data-close aria-label="닫기">×</button></header><p class="sms-hint">모임장에게 입금할 금액만 안내해요. 이미 입금한 회원에게 중복 청구하지 않도록 확인해 주세요.</p><div class="sms-fields"><label><span>회원 선택</span><select name="recipient"></select></label><label><span>은행명</span><input name="bank" maxlength="30" placeholder="예: 국민은행" required></label><label><span>계좌번호</span><input name="account" inputmode="numeric" maxlength="40" placeholder="계좌번호 입력" required></label><label><span>예금주</span><input name="holder" maxlength="40" placeholder="예금주 이름" required></label></div><section class="sms-preview"><h3>문자 미리보기</h3><div data-preview></div></section><p data-status role="status"></p><div class="sms-actions"><a class="btn primary" data-send aria-disabled="true">문자 보내기</a><button type="button" class="sms-copy" data-copy>문구 복사</button></div>';
 document.body.append(dialog);
 const field=n=>dialog.querySelector('[name="'+n+'"]');
 const select=field('recipient');
 for(const [id,label] of recipients){const opt=document.createElement('option');opt.value=id;opt.textContent=label;select.append(opt);}
 const status=dialog.querySelector('[data-status]'),area=dialog.querySelector('[data-send]');
 const message=()=>{
  const id=select.value,rows=moves.filter(m=>m.from===id),name=recipients.find(x=>x[0]===id)?.[1]||'회원';
  return '[이청 TRIP 여행 경비 정산]\n'+name+'님, 함께한 여행의 정산 내역을 안내드립니다.\n모임: '+title+'\n입금하실 금액: '+rows.map(m=>m.amount.toLocaleString('ko-KR',{maximumFractionDigits:2})+(m.currency==='KRW'?'원':' '+m.currency)).join(' / ')+'\n은행: '+field('bank').value.trim()+'\n계좌번호: '+field('account').value.trim()+'\n예금주: '+field('holder').value.trim()+'\n입금 후 앱에서 입금 완료를 표시해 주세요. 함께한 여행 감사합니다.';
 };
 const valid=()=>field('bank').value.trim()&&/^[0-9 -]{4,40}$/.test(field('account').value.trim())&&field('holder').value.trim();
 let revision=0,phone=null;
 const send=area;
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
 const update=()=>{dialog.querySelector('[data-preview]').textContent=message();send.removeAttribute('href');send.setAttribute('aria-disabled','true');if(phone&&valid()){send.href='sms:'+phone+(ios?'&':'?')+'body='+encodeURIComponent(message());send.setAttribute('aria-disabled','false');}};
 async function loadPhone(){
  const rev=++revision;phone=null;update();status.textContent='회원 연락처 확인 중…';
  try{const {data:number,error}=await api.rpc('travel_settlement_sms_phone',{trip_id:tripId,recipient_id:select.value});if(rev!==revision||!dialog.isConnected)return;if(error||!/^010[0-9]{8}$/.test(number))throw Error('phone unavailable');phone=number;status.textContent='';update();}
  catch{if(rev===revision)status.textContent='등록된 휴대전화 번호를 확인할 수 없어요.';}
 }
 dialog.addEventListener('input',update);
 select.addEventListener('change',()=>void loadPhone());
 async function copy(){if(navigator.clipboard?.writeText)return navigator.clipboard.writeText(message());throw Error('clipboard unavailable');}
 dialog.querySelector('[data-copy]').onclick=async()=>{if(!valid()){status.textContent='계좌 정보를 입력해 주세요.';return;}try{await copy();status.textContent='문구를 복사했어요.';}catch{status.textContent='미리보기 문구를 직접 복사해 주세요.';}};
 send.addEventListener('click',ev=>{if(!phone||!valid()){ev.preventDefault();status.textContent='회원 연락처와 계좌 정보를 확인해 주세요.';return;}if(ios){void copy().catch(()=>{});status.textContent='문자 앱에서 본문이 비어 있으면 붙여넣어 주세요.';}});
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove(),{once:true});update();dialog.showModal();void loadPhone();
};
})();
