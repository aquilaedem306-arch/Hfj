{
const ST={aguardando:['Aguardando','var(--wait)'],aprovado:['Aprovado','var(--ok)'],ajuste:['Ajuste pedido','var(--aj)']};
const MESN=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const API=window.API_URL||'';
const END=()=>API.replace(/\/+$/,'')+'/api/c/'+encodeURIComponent(CLI);
let CLI='hfj', V=[], COM=[], STA={}, LEG={}, mes='', cur=null, vid=null, editando=false;
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=s=>{s=Math.max(0,Math.floor(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const nice=d=>{const [y,m,dd]=d.split('-').map(Number);return new Date(y,m-1,dd).toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'})};
const isCar=v=>v&&v.tipo==='carrossel';
let sl=1;
const key=v=>v.id+'@'+v.versao;
const stOf=v=>(STA[key(v)]&&STA[key(v)].status)||'aguardando';
const legOf=v=>(LEG[v.id]&&LEG[v.id].texto!=null)?LEG[v.id].texto:(v.legenda||'');
const comOf=v=>COM.filter(c=>c.video===v.id&&Number(c.versao)===v.versao);
function note(t){$('#note').textContent=t||'';}
try{const n=localStorage.getItem('nome');if(n)$('#nm').value=n;}catch(e){}

async function carregar(){
  const r=await fetch('videos.json',{cache:'no-store'}); const d=await r.json();
  CLI=d.cliente; V=d.videos; if(!mes) mes=V[0].data.slice(0,7);
  await sync(); render();
}
async function sync(){
  if(!API){note('Os comentários ainda não estão ligados.');return;}
  try{const r=await fetch(END(),{cache:'no-store'}); const d=await r.json(); if(d.ok){COM=d.comentarios;STA=d.status;LEG=d.legendas||{};note('');}}
  catch(e){note('Não consegui carregar os comentários agora. Tente de novo em instantes.');}
}
async function enviar(o){
  if(!API){note('Os comentários ainda não estão ligados.');return false;}
  try{const r=await fetch(END(),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(Object.assign({cliente:CLI},o))});const d=await r.json();
    if(!d.ok){note('Não foi possível salvar: '+(d.erro||'erro'));return false;} return true;}
  catch(e){note('Sem conexão: não foi salvo. Tente de novo.');return false;}
}
function prog(){const k={aprovado:0,ajuste:0,aguardando:0};V.forEach(v=>k[stOf(v)]++);
 $('#bar').innerHTML=['aprovado','ajuste','aguardando'].map(s=>`<i style="width:${k[s]/V.length*100}%;background:${ST[s][1]}"></i>`).join('');
 $('#leg').innerHTML=['aprovado','ajuste','aguardando'].map(s=>`<span><b style="background:${ST[s][1]}"></b>${k[s]} ${ST[s][0].toLowerCase()}</span>`).join('');}
function tabs(){const ms=[...new Set(V.map(v=>v.data.slice(0,7)))];
 $('#tabs').innerHTML=ms.map(k=>`<button data-m="${k}" class="${k===mes?'on':''}">${MESN[+k.slice(5)-1]} · ${V.filter(v=>v.data.startsWith(k)).length} posts</button>`).join('');}
function cal(){const [y,m]=mes.split('-').map(Number);const first=new Date(y,m-1,1).getDay();const days=new Date(y,m,0).getDate();let h='';
 for(let i=0;i<first;i++)h+='<div class="d x"></div>';
 for(let d=1;d<=days;d++){const k=`${mes}-${String(d).padStart(2,'0')}`;const vs=V.filter(x=>x.data===k);
  h+=`<div class="d"><span class="n">${d}</span>${vs.map(v=>{const s=stOf(v);return `<button class="rl ${isCar(v)?'car':''} ${cur===v?'sel':''}" data-i="${V.indexOf(v)}" aria-label="${esc(v.titulo)}"><img src="${esc(v.capa)}" alt="" loading="lazy">${isCar(v)?'<span class="ct">Carrossel</span>':''}<span class="st" style="background:${ST[s][1]}">${ST[s][0]}</span></button>`}).join('')}</div>`;}
 $('#cal').innerHTML=h;}
function render(){prog();tabs();cal();if(cur)head();}
function head(){const v=cur,s=stOf(v);$('#vt').textContent=v.titulo;$('#vd').textContent='Postagem: '+nice(v.data);
 $('#vs').textContent=ST[s][0];$('#vs').style.background=ST[s][1];$('#vq').textContent=v.versao>1?'versão '+v.versao:'';
 if(!editando)mostraLeg();$('#dl').href=v.arquivo;$('#dl').setAttribute('download',v.id+(isCar(v)?'.zip':'.mp4'));$('#dl').textContent=isCar(v)?'Baixar imagens':'Baixar vídeo';
 $('#ap').textContent=isCar(v)?'Aprovar carrossel':'Aprovar vídeo';$('#tx').placeholder=isCar(v)?'O que mudar neste slide?':'O que mudar neste momento do vídeo?';}
function mostraLeg(){const v=cur;$('#lg').textContent=legOf(v)||'Sem legenda.';const e=LEG[v.id];$('#lgq').textContent=e&&e.nome?'· alterada por '+e.nome:'';
 $('#lgbox').style.display='none';$('#lg').style.display='';$('#cp').style.display='';$('#ed').style.display='';}
function open(i){editando=false;cur=V[i];const v=cur;
 if(isCar(v)){sl=1;vid=null;$('#tl').style.display='none';$('#ph').innerHTML=`<div class="cv"><img id="ci" alt=""><button class="ca l" id="cpv" aria-label="Anterior">‹</button><button class="ca r" id="cnx" aria-label="Próxima">›</button><span class="cc" id="cn"></span></div>`;
  $('#cpv').onclick=()=>slide(sl-1);$('#cnx').onclick=()=>slide(sl+1);slide(1);}
 else{$('#tl').style.display='';$('#ph').innerHTML=`<video id="vd2" src="${esc(v.arquivo)}" controls playsinline preload="metadata" poster="${esc(v.capa)}"></video>`;
 vid=$('#vd2');vid.addEventListener('timeupdate',tick);vid.addEventListener('loadedmetadata',marks);}
 head();comments();marks();tick();$('#pane').classList.add('open');cal();}
function slide(n){const v=cur;if(!isCar(v))return;const N=v.imagens.length;sl=Math.max(1,Math.min(N,n));$('#ci').src=v.imagens[sl-1];$('#cn').textContent=sl+' / '+N;$('#cpv').disabled=sl===1;$('#cnx').disabled=sl===N;$('#at').textContent='slide '+sl;}
const onde=(v,t)=>isCar(v)?'slide '+Math.max(1,Math.round(t)):fmt(t);
function comments(){const c=comOf(cur).slice().sort((a,b)=>a.t-b.t);
 $('#cm').innerHTML=c.length?c.map(x=>`<li style="${x.resolvido?'opacity:.55':''}"><button class="tm" data-t="${Number(x.t)}">${onde(cur,x.t)}</button>${esc(x.texto)}<small>${esc(x.nome)}${x.resolvido?' · resolvido':''}</small></li>`).join(''):`<li style="color:var(--mute)">${isCar(cur)?'Nenhum comentário ainda. Vá até o slide que quer mudar e escreva abaixo.':'Nenhum comentário ainda. Pause o vídeo onde quer mudar algo e escreva abaixo.'}</li>`;}
function marks(){if(isCar(cur))return;const d=vid&&vid.duration||40;$('#tl').querySelectorAll('.mk').forEach(e=>e.remove());comOf(cur).forEach(c=>{const b=document.createElement('button');b.className='mk';b.style.left=Math.min(100,c.t/d*100)+'%';b.title=fmt(c.t);b.dataset.t=c.t;$('#tl').appendChild(b);});}
function tick(){if(isCar(cur))return;const t=vid?vid.currentTime:0,d=vid&&vid.duration||40;$('#pl').style.width=(t/d*100)+'%';$('#at').textContent=fmt(t);}
function nome(){const n=$('#nm').value.trim();try{if(n)localStorage.setItem('nome',n);}catch(e){}return n||'Cliente';}
async function setSt(s){const v=cur;const prev=STA[key(v)];STA[key(v)]={status:s,nome:nome()};render();
 if(!await enviar({tipo:'status',video:v.id,versao:v.versao,status:s,nome:nome()})){STA[key(v)]=prev;render();}}
document.addEventListener('click',e=>{const r=e.target.closest('.rl');if(r)open(+r.dataset.i);
 const tb=e.target.closest('[data-m]');if(tb){mes=tb.dataset.m;render();}
 const j=e.target.closest('[data-t]');if(j&&isCar(cur)){slide(+j.dataset.t);}else if(j&&vid){vid.currentTime=+j.dataset.t;vid.pause();}});
$('#ed').onclick=()=>{editando=true;$('#lgt').value=legOf(cur);$('#lg').style.display='none';$('#cp').style.display='none';$('#ed').style.display='none';$('#lgbox').style.display='';$('#lgt').focus();};
$('#lgc').onclick=()=>{editando=false;mostraLeg();};
$('#lgs').onclick=async()=>{const v=cur,t=$('#lgt').value.trim();$('#lgs').disabled=true;
 if(await enviar({tipo:'legenda',video:v.id,versao:v.versao,texto:t,nome:nome()})){LEG[v.id]={texto:t,nome:nome()};editando=false;mostraLeg();note('Legenda salva.');setTimeout(()=>note(''),2000);}
 $('#lgs').disabled=false;};
$('#close').onclick=()=>{editando=false;$('#pane').classList.remove('open');vid&&vid.pause();cur=null;cal();};
$('#send').onclick=async()=>{const x=$('#tx').value.trim();if(!x)return $('#tx').focus();const v=cur,t=isCar(v)?sl:(vid?vid.currentTime:0);
 const c={video:v.id,versao:v.versao,t,nome:nome(),texto:x};$('#send').disabled=true;
 if(await enviar(Object.assign({tipo:'comentario'},c))){await sync();$('#tx').value='';comments();marks();if(stOf(v)==='aguardando')await setSt('ajuste');}
 $('#send').disabled=false;};
$('#ap').onclick=()=>setSt('aprovado');$('#aj').onclick=()=>{setSt('ajuste');$('#tx').focus();};
$('#nx').onclick=()=>{const i=V.indexOf(cur);const nx=V.slice(i+1).find(v=>stOf(v)!=='aprovado')||V.find(v=>stOf(v)!=='aprovado');if(nx){mes=nx.data.slice(0,7);open(V.indexOf(nx));}};
$('#cp').onclick=async()=>{try{await navigator.clipboard.writeText(legOf(cur));$('#cp').textContent='Legenda copiada!';setTimeout(()=>$('#cp').textContent='Copiar legenda',1600);}catch(e){note('Não deu para copiar automaticamente: selecione o texto da legenda.');}};
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#close').click();});
setInterval(async()=>{if(document.hidden)return;await sync();render();if(cur){comments();marks();}},30000);
carregar();
}
