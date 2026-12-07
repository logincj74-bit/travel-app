(() => {
'use strict';
const names={spring:'봄',summer:'여름',autumn:'가을',winter:'겨울',all:'공통'};
const api=window.travelWelcomePhotos;
const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
window.mountWelcomeManager=async function(panel,client){
  const check=async()=>{const auth=await client.auth.getUser();if(auth.error||!auth.data?.user||auth.data.user.is_anonymous)throw Error('로그인이 필요합니다.');const status=await client.rpc('travel_operator',{action:'status'});if(status.error||status.data?.operator!==true)throw Error('운영자 권한이 필요합니다.');};
  await check();
  let config=await api.load();
  const root=el('section');root.style.cssText='display:grid;gap:12px';root.append(el('h2','시작 화면 관리'),el('p','등록 사진을 관리하고 변경 파일을 내보낼 수 있어요. 전체 회원 적용은 정식 배포가 필요합니다.'));
  const notice=el('p');notice.setAttribute('role','status');root.append(notice);
  const label=(name,node)=>{const l=el('label',name);l.append(node);return l;};
  const select=(values,current)=>{const s=el('select');for(const [value,text] of values){const o=el('option',text);o.value=value;s.append(o);}s.value=current;return s;};
  const modes=select([['seasonal','계절별 자동 · 실행마다 변경'],['daily','계절별 자동 · 하루 한 번'],['all','계절 구분 없이 변경'],['fixed','지정 사진 고정']],config.mode);
  const repeat=el('input');repeat.type='checkbox';repeat.checked=config.noRepeat;
  const credit=el('input');credit.type='checkbox';credit.checked=config.credit;
  const fixed=el('select');
  root.append(label('사진 변경 방식',modes),label('사진 중복 방지',repeat),label('저작자 표기',credit),label('고정 사진',fixed));
  const filter=select(Object.entries(names),'winter');root.append(label('계절별 사진',filter));
  const grid=el('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px';root.append(grid);
  const preview=el('div');preview.style.cssText='position:relative;height:280px;border-radius:16px;overflow:hidden;background:#234b37;color:white';
  const image=el('img');image.style.cssText='width:100%;height:100%;object-fit:cover';const brand=el('strong','이청 Trip');brand.style.cssText='position:absolute;left:16px;top:16px;text-shadow:0 2px 4px #000';const foot=el('small','Photography by 이청(以聽)');foot.style.cssText='position:absolute;bottom:12px;right:12px;text-shadow:0 2px 4px #000';preview.append(image,brand,foot);root.append(el('h3','미리보기'),preview);
  let chosen=null;
  function sync(){config.mode=modes.value;config.noRepeat=repeat.checked;config.credit=credit.checked;config.fixed=fixed.value||config.fixed;}
  function draw(){
    const list=config.photos.filter(p=>p.season===filter.value);grid.replaceChildren();
    const previous=config.fixed;fixed.replaceChildren();
    for(const p of config.photos.filter(p=>p.enabled)){const o=el('option',p.id.replace('photos/',''));o.value=p.id;fixed.append(o);}
    if(config.photos.some(p=>p.enabled&&p.id===previous))fixed.value=previous;
    for(const p of list){
      const card=el('div');card.style.cssText='border:1px solid #b8c5b9;border-radius:12px;padding:8px;display:grid;gap:5px;opacity:'+(p.enabled?'1':'.55');
      const im=el('img');im.src=api.src(p);im.alt=p.id;im.style.cssText='width:100%;height:112px;object-fit:cover;border-radius:7px';im.onclick=()=>{chosen=p.id;showPreview();};
      const title=el('small',p.id.replace('photos/',''));title.style.overflowWrap='anywhere';
      const toggle=el('button',p.enabled?'숨기기':'복원');toggle.type='button';toggle.onclick=()=>{p.enabled=!p.enabled;draw();};
      card.append(im,title,toggle);grid.append(card);
    }
    showPreview();
  }
  function showPreview(){sync();const p=config.photos.find(p=>p.id===chosen)||api.choose(api.normalize(config),{wide:false});image.src=api.src(p);foot.hidden=!config.credit;}
  for(const n of [modes,repeat,credit,fixed])n.onchange=()=>{chosen=null;showPreview();};
  filter.onchange=()=>{chosen=null;draw();};
  const upload=el('input');upload.type='file';upload.accept='image/*';root.append(label('사진 추가 (현재 선택한 계절)',upload));
  upload.onchange=async()=>{
    const f=upload.files?.[0];if(!f)return;
    try{await check();const bitmap=await createImageBitmap(f);const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));const canvas=el('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();const src=canvas.toDataURL('image/jpeg',.78);if(src.length>700000||config.photos.reduce((n,p)=>n+(p.src?.length||0),0)+src.length>2500000)throw Error('사진 용량이 너무 큽니다. 더 작은 사진을 선택해 주세요.');if(config.photos.length>=60)throw Error('최대 60장까지 등록할 수 있어요.');const id='upload-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);config.photos.push({id,season:filter.value,orientation:canvas.width>canvas.height?'landscape':'portrait',enabled:true,src});chosen=id;draw();notice.textContent='사진을 추가했습니다. 정식 반영하려면 설정을 내보내 주세요.';}catch(e){notice.textContent=e.message||'사진을 불러올 수 없어요.';}finally{upload.value='';}
  };
  const out=el('button','설정 파일 내보내기');out.type='button';
  out.onclick=async()=>{try{await check();sync();if(!config.photos.some(p=>p.enabled))throw Error('최소 한 장을 활성화해 주세요.');if(config.mode==='fixed'&&!config.photos.some(p=>p.enabled&&p.id===config.fixed))throw Error('활성화된 고정 사진을 선택해 주세요.');const blob=new Blob([JSON.stringify(api.normalize(config),null,2)+'\n'],{type:'application/json'});const url=URL.createObjectURL(blob);const a=el('a');a.href=url;a.download='welcome-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='설정 파일을 저장했습니다. 제작자에게 전달하여 GitHub에 배포하면 모든 회원에게 반영됩니다.';}catch(e){notice.textContent=e.message||'권한을 확인해 주세요.';}};
  root.append(out,el('small','사진 원본은 삭제하지 않고 숨김·복원합니다. 추가한 사진은 내보낸 파일에 포함되며 정식 배포 이후 공개됩니다. 촬영 장소와 날짜는 표시하지 않습니다.'));
  panel.append(root);draw();
};
})();
