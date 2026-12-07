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
