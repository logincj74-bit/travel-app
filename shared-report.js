/* Printable shared trip report; selected dates/photos only. */
(() => {
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const safePhoto=s=>/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(s||'')?s:'';
window.travelReport=async function({rpc,view,day,expenses,say,personal=false}){
 const dialog=document.createElement('dialog');
 dialog.style.cssText='max-width:92vw;width:520px;max-height:85vh;overflow:auto;border:0;border-radius:16px;padding:20px';
 dialog.innerHTML='<h2>여행 기록 PDF</h2><p>기간을 선택해 일기와 대표 사진을 불러오세요. 일정표와 공동 경비를 함께 출력합니다. 청구 메시지와 개인 식별 정보는 제외합니다.</p><label>시작일 <input type="date" id="report-start"></label><label>종료일 <input type="date" id="report-end"></label><p><button type="button" class="btn primary" data-load>기록 불러오기</button></p><div data-records></div><p><button type="button" class="btn line" data-close>닫기</button></p>';
 if(personal){const notice=document.createElement('p');notice.textContent='개인 일기는 날짜별로 이 기기에 저장됩니다. 다른 여행의 일기가 포함될 수 있으니 날짜와 사진을 확인하세요.';dialog.prepend(notice);} document.body.append(dialog);
 const dates=view.items.filter(i=>i.day).map(i=>i.day).sort();
 dialog.querySelector('#report-start').value=dates[0]||day;
 dialog.querySelector('#report-end').value=dates.at(-1)||day;
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 const area=dialog.querySelector('[data-records]');
 let records=[];
 dialog.querySelector('[data-load]').onclick=async ev=>{
  const b=ev.currentTarget,start=dialog.querySelector('#report-start').value,end=dialog.querySelector('#report-end').value;
  const a=new Date(start+'T00:00:00Z'),z=new Date(end+'T00:00:00Z');
  const count=Math.round((z-a)/86400000)+1;
  if(!Number.isInteger(count)||count<1||count>31){area.textContent='한 번에 1~31일을 선택해 주세요.';return;}
  b.disabled=true;area.textContent='기록을 불러오는 중…';records=[];
  try{
   for(let i=0;i<count;i++){const d=new Date(a.getTime()+i*86400000).toISOString().slice(0,10);const v=await rpc('get',{day:d});records.push({day:d,lines:v.lines||[],photo:safePhoto(v.photo)});}
   area.innerHTML=records.map((r,i)=>'<article><b>'+esc(r.day)+'</b><p>'+r.lines.length+'개 일기</p>'+(r.photo?'<label><input type="checkbox" data-photo="'+i+'" checked> 사진 포함 <img alt="선택할 여행 사진" style="display:block;max-width:160px;max-height:100px" src="'+r.photo+'"></label>':'<p>대표 사진 없음</p>')+'</article>').join('')+'<p><button type="button" class="btn primary" data-print>PDF 인쇄</button><button type="button" class="btn primary" data-generate>PDF 파일 만들기</button></p><div data-file></div><p></p><small>인쇄 화면에서 PDF로 저장하거나 iPhone 공유 메뉴에서 파일을 전송할 수 있습니다.</small>';
   let fileUrl;
   const release=()=>{if(fileUrl){URL.revokeObjectURL(fileUrl);fileUrl=null;}};
   dialog.addEventListener('close',release,{once:true});
   area.querySelector('[data-generate]').onclick=async ev=>{
    const button=ev.currentTarget,out=area.querySelector('[data-file]');
    button.disabled=true;release();out.textContent='PDF 파일을 만드는 중…';
    try{
     const chosen=new Set([...area.querySelectorAll('[data-photo]:checked')].map(x=>Number(x.dataset.photo)));
     const blob=await window.travelCreatePdf({view,start,end,records,chosen,expenses});
     if(!dialog.open)return;
     const name=String(view.title||'여행').replace(/[\\/:*?"<>|]/g,'_').slice(0,80)+'_'+start+'.pdf';
     const file=new File([blob],name,{type:'application/pdf'});
     fileUrl=URL.createObjectURL(file);out.textContent='';
     const link=document.createElement('a');link.className='btn line';link.href=fileUrl;link.download=name;link.textContent='PDF 저장';out.append(link);
     if(navigator.canShare?.({files:[file]})){
      const share=document.createElement('button');share.type='button';share.className='btn primary';share.textContent='PDF 공유 / 전송';
      share.onclick=async()=>{try{await navigator.share({files:[file],title:name});}catch(e){if(e.name!=='AbortError')say('PDF 저장 후 파일 앱에서 공유해 주세요.');}};out.append(share);
     }
     const note=document.createElement('p');note.textContent='사진 선택을 바꾸면 PDF를 다시 만들어 주세요. 공유 버튼이 없으면 저장한 파일을 전송하세요.';out.append(note);
    }catch{out.textContent='PDF 생성에 실패했어요. 사진 수를 줄여 다시 시도해 주세요.';}finally{button.disabled=false;}
   };
   area.querySelector('[data-print]').onclick=()=>{
    const chosen=new Set([...area.querySelectorAll('[data-photo]:checked')].map(x=>Number(x.dataset.photo)));
    const frame=document.createElement('iframe');frame.title='여행 보고서 인쇄';frame.style.cssText='position:fixed;right:0;bottom:0;width:1px;height:1px;border:0';document.body.append(frame);
    const d=frame.contentDocument;
    const plans=view.items.filter(i=>i.kind==='plan'&&(!i.day||(i.day>=start&&i.day<=end)));
    const rows=(expenses?.expenses||[]).map(x=>'<tr><td>'+esc(x.title)+'</td><td>'+esc(x.payer_label)+'</td><td>'+esc(x.amount)+' '+esc(x.currency)+'</td></tr>').join('');
    const report='<html lang="ko"><head><meta charset="utf-8"><title>'+esc(view.title)+' 여행 기록</title><style>@page{size:A4;margin:16mm}body{font:14px system-ui,sans-serif;color:#18241e}h1{font-size:28px}h2{border-bottom:1px solid #aac3b4;padding-bottom:8px;margin-top:25px}article{break-inside:avoid;margin:15px 0}img{max-width:100%;max-height:230px;object-fit:contain}table{width:100%;border-collapse:collapse}td,th{text-align:left;border-bottom:1px solid #ddd;padding:8px}p{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><h1>'+esc(view.title)+'</h1><p>이청 TRIP · '+esc(start)+' ~ '+esc(end)+'</p><h2>여행 일정</h2>'+plans.map(i=>'<p>'+esc([i.day,i.at_time?.slice(0,5),i.name].filter(Boolean).join(' · '))+'</p>').join('')+'<h2>공동 경비 (전체 여행)</h2>'+(rows?'<table><thead><tr><th>항목</th><th>결제자</th><th>금액</th></tr></thead><tbody>'+rows+'</tbody></table>':'<p>경비 없음 또는 조회 불가</p>')+'<h2>여행 일기와 사진</h2>'+records.map((r,i)=>'<article><h3>'+esc(r.day)+'</h3>'+r.lines.map(l=>'<p>'+esc(l.name)+' · '+esc(l.line)+'</p>').join('')+(chosen.has(i)&&r.photo?'<img alt="여행 사진" src="'+r.photo+'">':'')+'</article>').join('')+'</body></html>';
    d.open();d.write(report);d.close();
    const w=frame.contentWindow;const run=()=>{w.focus();w.print();};w.addEventListener('afterprint',()=>frame.remove(),{once:true});
    Promise.all([...d.images].map(im=>im.decode().catch(()=>{}))).then(run).catch(()=>say('인쇄 화면을 열 수 없어요.'));
   };
  }catch{area.textContent='기록을 불러오지 못했어요. 연결과 권한을 확인해 주세요.';}finally{b.disabled=false;}
 };
 dialog.showModal();
};
})();