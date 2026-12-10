/* v0.6.67 단체 초대장: 다회용 링크 + 기존 참여 승인, 공유 시트/복사 */
(()=>{'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function info(title,period,items){
 const rows=(items||[]).filter(x=>x.kind==='plan').slice().sort((a,b)=>((a.day||'')+' '+(a.at_time||'')).localeCompare((b.day||'')+' '+(b.at_time||'')));
 const dates=rows.map(x=>x.day).filter(Boolean).sort();
 const start=period?.start||dates[0]||'',end=period?.end||dates.at(-1)||start;
 return {title:title||'',date:start?(start===end?start:start+' ~ '+end):'',plan:rows.map(x=>[x.day,(x.at_time||'').slice(0,5),x.name].filter(Boolean).join(' ')).join('\n')};
}
function message({mode,name,dest,date,plan},link){
 const fixed=mode==='fixed';
 return (fixed?'✈️ 이청(以聽) Trip 여행 초대장':'💌 우리, 함께 여행 떠날까요?')+'\n\n'+name+' 여러분, 안녕하세요!\n\n'+(fixed?'함께 떠나는 여행, 오래도록 간직할 소중한 추억을 위해 여러분을 초대합니다.':'바쁜 일상에서 잠시 벗어나 함께 웃고 이야기하며 소중한 추억을 만들어 보는 건 어떨까요?')+'\n\n📌 모임명 : '+name+'\n📍 여행지 : '+(dest||'함께 결정')+'\n📅 여행 날짜 : '+(date||'협의 후 결정')+'\n🗓️ 일정 : '+(plan||'함께 계획')+'\n\n이청 Trip에서 일정, 준비물, 경비와 추억을 함께 관리해 보세요.\n\n아래 링크를 눌러 참여를 신청해 주세요. 모임장 승인 후 함께 이용할 수 있어요.\n🔗 '+link+'\n\n함께 떠나고, 오래 남기는 여행 기록.\n이청(以聽) Trip';
}
function mount(host,opts){
 if(!host)return;
 host.innerHTML='<details class="bulk-invite" data-no-menu-swipe><summary>💬 카카오톡 단체방에 초대하기</summary><div class="bulk-body"><p class="muted">한 링크를 여러 명에게 보낼 수 있어요. 48시간 동안 유효하며 참여 승인 후 이용합니다.</p><p data-bulk-status role="status" aria-live="polite"></p><div data-bulk-editor></div></div></details>';
 const details=host.querySelector('details'),editor=host.querySelector('[data-bulk-editor]'),status=host.querySelector('[data-bulk-status]');
 let loaded=false,working=false,link='',mode='proposal',snapshot={title:'',date:'',plan:''};
 const say=x=>{status.textContent=x;const feedback=editor.querySelector('[data-bulk-feedback]');if(feedback)feedback.textContent=x;};
 function draw(){
  editor.innerHTML='<div class="bulk-mode"><label><input type="radio" name="bulk-mode" value="fixed" '+(mode==='fixed'?'checked':'')+'> 일정 확정</label><label><input type="radio" name="bulk-mode" value="proposal" '+(mode==='proposal'?'checked':'')+'> 여행 제안</label></div><label>모임명<input name="bulk-name" maxlength="80" value="'+esc(opts.title)+'"></label><label>여행지 또는 여행명<input name="bulk-dest" maxlength="100"></label><label>여행 날짜<input name="bulk-date" maxlength="100"></label><label>일정<textarea name="bulk-plan" rows="4"></textarea></label><label>초대 문구 미리보기<textarea name="bulk-preview" rows="11" readonly></textarea></label><button type="button" class="btn line" data-bulk-make>단체 초대 링크 만들기</button><button type="button" class="btn bulk-kakao" data-bulk-share disabled>카카오톡으로 단체 초대하기</button><p data-bulk-feedback role="status" aria-live="polite"></p><button type="button" class="btn line" data-bulk-copy disabled>초대 문구 복사</button><button type="button" class="btn line" data-bulk-revoke disabled>단체 초대 링크 취소</button>';
  const q=n=>editor.querySelector('[name="bulk-'+n+'"]'),b=n=>editor.querySelector('[data-bulk-'+n+']');
  let label='',token='';
  const model=()=>({mode,name:q('name').value.trim()||opts.title,dest:q('dest').value.trim(),date:q('date').value.trim(),plan:q('plan').value.trim()});
  const preview=()=>{q('preview').value=message(model(),link||'[초대 링크 생성 후 자동 입력]');};
  function fill(){const fixed=mode==='fixed';q('dest').value=fixed?snapshot.title:'';q('date').value=fixed?snapshot.date:'';q('plan').value=fixed?snapshot.plan:'';for(const n of ['dest','date','plan'])q(n).readOnly=fixed;preview();}
  function buttons(){b('make').disabled=working||!!link;b('share').disabled=working||!link;b('copy').disabled=working||!link;b('revoke').disabled=working||!link;}
  editor.querySelectorAll('[name="bulk-mode"]').forEach(r=>r.onchange=()=>{if(r.checked){mode=r.value;fill();}});
  for(const n of ['name','dest','date','plan'])q(n).oninput=preview;
  b('make').onclick=async()=>{if(working||link)return;if(mode==='fixed'&&!snapshot.date&&!snapshot.plan){say('등록된 일정이 없어요. 여행 제안을 선택해 주세요.');return;}working=true;buttons();try{label='단체 초대 '+crypto.randomUUID().slice(0,16);const result=await opts.create(label);link=result.url;token=result.token;if(!link||!token)throw Error('link');preview();say('단체 초대 링크를 만들었어요. 카카오톡 공유에서 단체방을 선택하세요.');}catch{say('초대 링크를 만들지 못했어요. 다시 시도해 주세요.');}finally{working=false;buttons();}};
  async function copy(){try{await navigator.clipboard.writeText(q('preview').value);say('초대 문구를 복사했어요. 카카오톡 단체방에 붙여넣어 주세요.');}catch{q('preview').focus();q('preview').select();try{if(document.execCommand('copy')){say('복사했어요. 카카오톡에 붙여넣어 주세요.');return;}}catch{}say('미리보기 문구를 길게 눌러 복사해 주세요.');}}
  b('copy').onclick=copy;
  b('share').onclick=async()=>{if(working||!link){say('먼저 단체 초대 링크를 만들어 주세요.');return;}const payload={title:'이청 Trip 여행 초대장',text:q('preview').value.replace('🔗 '+link,'').trim(),url:link};if(typeof navigator.share!=='function'){await copy();return;}try{if(typeof navigator.canShare==='function'&&!navigator.canShare(payload)){await copy();return;}await navigator.share(payload);say('공유 화면을 이용했어요. 카카오톡에서 실제 전송 여부를 확인해 주세요.');}catch(e){if(e?.name==='AbortError'){say('공유가 취소되었거나 앱을 열지 못했어요. 다시 누르거나 아래 초대 문구 복사를 이용해 주세요.');return;}say('공유를 열지 못했어요. 아래 초대 문구 복사를 눌러 카카오톡에 붙여넣어 주세요.');}};
  b('revoke').onclick=async()=>{if(working||!link||!confirm('단체 초대 링크를 취소할까요? 이미 참여 신청한 회원은 그대로 유지됩니다.'))return;working=true;buttons();try{await opts.revoke(label,token);link='';token='';label='';preview();say('단체 초대 링크를 취소했어요.');}catch{say('취소하지 못했어요. 다시 시도해 주세요.');}finally{working=false;buttons();}};
  fill();buttons();
 }
 details.ontoggle=async()=>{if(!details.open||loaded||working)return;working=true;say('등록된 여행 일정을 확인하는 중…');try{snapshot=await opts.load();mode=snapshot.date||snapshot.plan?'fixed':'proposal';loaded=true;draw();say('');}catch{say('여행 정보를 불러오지 못했어요. 닫았다 다시 열어 주세요.');}finally{working=false;if(loaded){const b=editor.querySelector('[data-bulk-make]');if(b)b.disabled=false;}}};
}
window.travelBulkInvite={mount,info,message};
})();