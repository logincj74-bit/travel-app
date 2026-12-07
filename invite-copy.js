'use strict';
window.bindTravelInviteCopy = function(button,input,status){
  let busy=false;
  button.addEventListener('click',async()=>{
    if(busy)return;
    busy=true;button.disabled=true;button.textContent='복사 중…';status.textContent='';delete status.dataset.state;
    let copied=false;
    try{
      if(navigator.clipboard && typeof navigator.clipboard.writeText==='function'){
        await navigator.clipboard.writeText(input.value);
        copied=true;
      }
    }catch{}
    if(!copied){
      try{
        input.focus();input.select();input.setSelectionRange(0,input.value.length);
        copied=document.execCommand('copy')===true;
      }catch{}
    }
    busy=false;button.disabled=false;
    button.textContent=copied?'✓ 복사 완료':'다시 복사';
    status.dataset.state=copied?'success':'failure';
    status.textContent=copied?'초대 링크를 복사했어요. 카카오톡이나 문자에 붙여넣어 보내세요.':'자동 복사가 되지 않았어요. 위 주소를 길게 눌러 복사해 주세요.';
    if(!copied){try{input.focus();input.select();input.setSelectionRange(0,input.value.length);}catch{}}
  });
};

window.bindTravelInviteShare=function(area,url,name,kind){
  const message=(name?name+'님, ':'')+'이청 Trip '+kind+'에 초대합니다.\n함께라서 더 좋은 길, 이청 Trip\n아래 링크에서 참여 신청해 주세요.\n'+url;
  const status=area.querySelector('.invite-copy-status');
  const actions=document.createElement('div');actions.className='invite-share-actions';
  const sms=document.createElement('button');sms.type='button';sms.className='btn line';sms.textContent='문자 보내기';
  sms.onclick=()=>{const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(/Mac/.test(navigator.platform||'')&&navigator.maxTouchPoints>1);location.href='sms:'+(ios?'&':'?')+'body='+encodeURIComponent(message);};
  const share=document.createElement('button');share.type='button';share.className='btn line';share.textContent='카카오톡 · 공유';
  share.onclick=async()=>{if(typeof navigator.share!=='function'){status.textContent='이 기기는 공유 기능을 지원하지 않아요. 문자 또는 링크 복사를 이용해 주세요.';return;}try{await navigator.share({title:'이청 Trip 초대',text:message});status.textContent='공유 화면을 이용했어요. 실제 전송 여부는 선택한 앱에서 확인해 주세요.';}catch(e){if(e.name!=='AbortError')status.textContent='공유를 열지 못했어요. 문자 또는 링크 복사를 이용해 주세요.';}};
  actions.append(sms,share);area.append(actions);
};
