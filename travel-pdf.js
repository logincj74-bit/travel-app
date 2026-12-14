/* Client-side PDF: rasterized A4 pages preserve Korean glyphs without external fonts or uploads. */
(() => {
'use strict';
const enc=new TextEncoder();
function pdfFromJpegs(pages){
 if(!pages.length)throw Error('empty report');
 const parts=[],offsets=[0];let length=0;
 const add=x=>{const b=typeof x==='string'?enc.encode(x):x;parts.push(b);length+=b.length;};
 const obj=(n,head,bytes)=>{offsets[n]=length;add(n+' 0 obj\n'+head);if(bytes){add('\nstream\n');add(bytes);add('\nendstream');}add('\nendobj\n');};
 add('%PDF-1.4\n% generated locally\n');
 obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
 obj(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
 pages.forEach((p,i)=>{const n=3+i*3,stream=enc.encode('q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n');
 obj(n,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>');
 obj(n+1,'<< /Type /XObject /Subtype /Image /Width '+p.width+' /Height '+p.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+p.bytes.length+' >>',p.bytes);
 obj(n+2,'<< /Length '+stream.length+' >>',stream);
 });
 const xref=length;add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');for(let i=1;i<offsets.length;i++)add(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
 add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return new Blob(parts,{type:'application/pdf'});
}
window.travelPdfFromJpegs=pdfFromJpegs;
window.travelCreatePdf=async ({view,start,end,records,chosen,expenses})=>{
 if(document.fonts?.ready)await document.fonts.ready;
 const W=1240,H=1754,M=88,limit=H-110,pages=[];let canvas,ctx,y;
 function finish(){if(!canvas)return;ctx.fillStyle='#64736b';ctx.font='22px sans-serif';ctx.fillText('이청 TRIP · '+(pages.length+1),M,H-50);
 const raw=atob(canvas.toDataURL('image/jpeg',0.88).split(',')[1]);pages.push({width:W,height:H,bytes:Uint8Array.from(raw,c=>c.charCodeAt(0))});canvas.width=1;canvas.height=1;}
 function page(){finish();canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);y=M;}
 function text(value,size=30,bold=false,color='#18241e'){
 const font=(bold?'bold ':'')+size+'px sans-serif',step=Math.ceil(size*1.45);
 for(const para of String(value??'').split('\n')){
  let line='';const lines=[];ctx.font=font;
  for(const ch of para){if(line&&ctx.measureText(line+ch).width>W-M*2){lines.push(line);line=ch;}else line+=ch;}lines.push(line);
  for(const l of lines){if(y+step>limit)page();ctx.font=font;ctx.fillStyle=color;ctx.textBaseline='top';ctx.fillText(l,M,y);y+=step;}
 }y+=10;
 }
 function heading(s){if(y+95>limit)page();y+=18;text(s,37,true,'#17654a');ctx.fillStyle='#c2d8cb';ctx.fillRect(M,y,W-M*2,2);y+=20;}
 page();text(view.title,50,true);text(start+' ~ '+end,28,false,'#64736b');
 heading('여행 일정');
 const plans=view.items.filter(i=>i.kind==='plan'&&(!i.day||(i.day>=start&&i.day<=end)));
 if(!plans.length)text('등록된 일정 없음');
 for(const i of plans)text([i.day,i.at_time?.slice(0,5),i.name].filter(Boolean).join(' · '));
 heading('공동 경비 (전체 여행)');
 if(!expenses)text('경비 조회 불가');else if(!expenses.expenses.length)text('등록된 경비 없음');
 for(const x of expenses?.expenses||[])text(x.title+' · '+x.payer_label+' · '+x.amount+' '+x.currency+(x.participants?.length?' · 부담 '+x.participants.map(id=>(expenses.members||[]).find(p=>p.id===id)?.label||'이전 참여자').join(', '):''));
 if(expenses){const result=window.travelSettlement(expenses.members||[],expenses.expenses||[]);for(const t of result.totals){text('총 '+t.total+' '+t.currency,30,true);if(t.partial)text('1인 부담: '+t.shares.map(x=>x.label+' '+x.amount+' '+t.currency).join(', '));}heading('정산 내역');for(const m of result.moves)text(m.fromLabel+' → '+m.toLabel+' · '+m.amount+' '+m.currency);for(const w of result.warnings)text(w);text('입금 완료 상태는 정산 금액에 반영되지 않습니다.',24);}
 heading('여행 일기와 사진');
 for(let i=0;i<records.length;i++){const r=records[i];if(y+100>limit)page();text(r.day,33,true);for(const l of r.lines)text(l.name+' · '+l.line);
 if(chosen.has(i)&&r.photo){const im=new Image();im.src=r.photo;try{await im.decode();const k=Math.min((W-M*2)/im.width,650/im.height,1.5),w=im.width*k,h=im.height*k;if(y+h>limit)page();ctx.drawImage(im,M,y,w,h);y+=h+24;}catch{text('사진을 표시할 수 없습니다.',24);}}
 }
 finish();return pdfFromJpegs(pages);
};
})();