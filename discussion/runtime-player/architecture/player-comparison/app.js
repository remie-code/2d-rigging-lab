'use strict';
const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)];
const views={
 system:['全体図','配信システムの全体図','本人と相方は別の Player。登録簿を共有し、姿・構図・出力は各 Stage で管理する。'],
 logic:['Player 内部','Player の責務と接続','一人分を拡大。本人用は顔入力、相方用は自律動作を使う。矢印は主な接続を示す。'],
 flows:['操作の流れ','操作ごとの処理の流れ','同じ操作を左右で追い、姿の登録から配信、終了までの違いを比べる。'],
 files:['ファイル配置','責務ごとの実装ファイル','先頭に apps/・packages/ がないパスは apps/runtime-player/src/ が起点。責務名で関連ファイルを表示。']
};
const headings={
 system:['各自が 2D モデルを開く','各 Stage で人物と姿を選ぶ','本人だけ 3D に切り替える'],
 logic:['main が各機能を直接つなぐ','Stage が接続と交換を統括','Runtime を形式ごとに選択'],
 flows:['変更前の処理','Stage での処理','3D と配信枠を統合'],
 files:['変更前の配置','Stage 導入時の配置','現行ソースへのリンク']
};
const hints={
 system:['二人の Player は独立したまま','Editor で書き出し、Control で登録する。登録簿は共有し、選択・構図・出力設定は Stage ごとに保存する。'],
 logic:['Stage と Stage Window の違い','Stage が各出力にモデルと値を配り、各出力が個別に描画する。Stage Window は再表示できるプレビューで、閉じても配信は続く。'],
 files:['ファイルの読み方','変更前と Phase 2 は各コミットでの配置。Phase 3 のリンクは作業ツリーを開く。検索には関連ファイルも含む。']
};
let view='system',pair=1,selected='',flow=0,selectedStep=null,focusPhase=null,diff=false,filter='',tree=false;
const selectPair=()=>pairs[pair],shown=()=>focusPhase===null?selectPair():[focusPhase];
const sym=(i,size=18)=>icon(i,size);
const rootDir=assetRoot+'apps/runtime-player/src/';
const nameOf=k=>domains[k].name;
function status(k,p){
 const {to2,to3}=domains[k], [l,r]=selectPair();
 // Across both phases, retain Phase 2 additions and removals.
 const changed=l===1?to3:(r===2&&to2==='keep'?to3:to2);
 if(p===l)return (changed==='remove'?'remove':'keep');
 if(changed==='remove')return 'keep';
 return changed;
}
function cls(k,p){return 'entity '+status(k,p)}
function entity(k,p,content,cl=''){
 return `<button class="${cls(k,p)} ${cl}" data-id="${k}" data-p="${p}" title="${nameOf(k)}" aria-pressed="false">${content}</button>`;
}
function node(k,p,title,sub,ic,cl=''){
 return entity(k,p,`<span class="nicon">${sym(ic||domains[k].icon,20)}</span><span class="copy"><b>${title}</b>${sub?'<small>'+sub+'</small>':''}</span>`, 'node '+cl);
}
function cardTop(p){
 return `<div class="cap"><span class="phase p${p}">${phases[p]}</span><h2>${headings[view][p]}</h2><small>${phaseNotes[p]}</small><button data-focus="${p}" class="icon" title="${focusPhase===null?'この段階を拡大':'左右比較に戻る'}" aria-label="${phases[p]} ${focusPhase===null?'を拡大':'から比較に戻る'}">${sym(focusPhase===null?'expand':'collapse',16)}</button></div>`;
}
function persona(p,left){
 const k=left?'self':'partner', is3=p===2&&left;
 return `<div class="person" data-anchor="${k}">
   ${entity(k,p,`<span class="face">${portrait(left)}</span><span class="copy"><small>${left?'本人用':'相方用'} PLAYER</small><b>${left?'Remie':'チャッピー'}</b></span><em>${is3?'3D':'2D'}</em>`,'personTop')}
   ${entity(p?'stage':'direct',p,sym(p?'stack':'files',17)+(p?'Stage · 姿と構図を保存':'前回のフォルダを復元'),'slotline')}
   ${p?entity('frame',p,sym('stage',16)+(p===2?'配信枠 · 幅と解像度':'Spout2 · 1080 × 1920'),'slotline'):''}
   ${entity(is3?'unity':'core',p,sym(is3?'box':'chip',16)+(is3?'Unity Runtime':'2D Runtime'),'slotline')}
 </div>`;
}
function overview(p){
 const output=(left)=>`<div class="outputs" data-anchor="out${left}">${entity('browser',p,sym('globe',16)+(p===2&&left?'ブラウザ透明':'ブラウザ'),'pill')}${p?entity('spout',p,sym('cast',16)+'Spout2','pill'):''}</div>`;
 return `<div class="surface overview">
 <div class="sources">
 ${node('input',p,'iFacialMocap','顔の動き','aim','external')}
 ${p?node('catalog',p,'共有の登録簿',p===1?'Control で登録':'2D・3D を登録'):node('editor',p,'2D Editor','Runtime Export')}
 ${node('auto',p,'Cockpit','演技の指示','chat','external')}
 </div>
 <div class="duo">${persona(p,true)}${persona(p,false)}</div>
 <div class="outs">${output(1)}${output(0)}</div>
 ${entity('obs',p,obs()+'<b>OBS Studio</b><span>二人の映像を合成</span>','obs external')}
 </div>`;
}
function logical(p){
 return `<div class="surface logic">
 <div class="row">${node('slot',p,'起動・設定','役割とスロット')}${node('ui',p,'Control',p===2?'選択・枠・出力':p?'登録・選択・出力':'操作画面')}${p?node('catalog',p,'登録簿','人物と姿を共有'):node('direct',p,'前回の選択','フォルダ 1 件')}</div>
 <div class="row">${node('pose',p,'構図の調整',p?'Stage × Model':'スロット単位')}${node('stage',p,p?'Stage':'Electron main',p===2?'Unity の子も管理':p?'起動・交換・終了':'各機能を直接接続','stack','hub')}${node('channel',p,'Channel','相方用の接続')}</div>
 <div class="row">${node('input',p,p?'Tracking':'顔の入力',p===2?'UDP・3D 校正':'本人の校正')}${node('model',p,'モデル読込',p===2?'形式を選ぶ':'2D Export')}${node('auto',p,p?'Autonomous':'自律動作','Channel ＋ 演技')}</div>
 <div class="row runtime">${node('map',p,p?'2D 用の割当':'値の対応付け','身体の動き')}${node('core',p,p?'2D Runtime':'2D 評価・描画','Core ＋ WebGL2')}${p===2?node('unity',p,'3D Runtime','Unity 子プロセス'):'<div class="node vacant">3D は未接続</div>'}</div>
 <div class="row">${node('preview',p,'プレビュー',p===2?'2D 窓 / Unity 窓':'Stage Window')}${node('browser',p,'ブラウザ',p===2?'3D 中は透明':'2D を再描画')}${p?node('spout',p,'Spout2',p===2?'同名で交代':'専用窓で描画'):'<div class="node vacant">Spout2 は未搭載</div>'}</div>
 </div>`;
}
function wires(s){
 const old=s.querySelector('.wires'); if(old)old.remove();
 const base=s.getBoundingClientRect(),color='#8e9ab1',mark='arr'+s.closest('.board').dataset.phase;
 let paths='';
 const box=a=>{const target=s.querySelector('[data-anchor="'+a+'"]')||s.querySelector('[data-id="'+a+'"]');if(!target)return;
 const r=target.getBoundingClientRect();return {x:r.left-base.left+r.width/2,t:r.top-base.top,b:r.bottom-base.top,l:r.left-base.left,r:r.right-base.left,y:r.top-base.top+r.height/2}};
 function wire(a,b,dx=0,ex=0,side=false,lane=.5){
 const f=box(a),t=box(b);if(!f||!t)return;
 let x=f.x+dx,y=f.b,u=t.x+ex,v=t.t-4,m=y+(v-y)*lane;
 if(side&&f.x>t.x){f.r=f.l;t.l=t.r+8}
 const path=side?`M${f.r} ${f.y}H${t.l-4}`:Math.abs(u-x)<1?`M${x} ${y}V${v}`:`M${x} ${y}V${m}H${u}V${v}`;
 paths+='<path d="'+path+'" stroke="'+color+'" marker-end="url(#'+mark+')" /><circle cx="'+(side?f.r:x)+'" cy="'+(side?f.y:y)+'" r="2" fill="'+color+'"/>';
 }
 if(view==='system'){
 wire('input','self',0,-37);wire('auto','partner',0,37);
 for(let j=0;j<2;j++){const k=j?'self':'partner';wire(s.querySelector('[data-id=catalog]')?'catalog':'editor',k,j?-9:9,j?34:-34);wire(k,'out'+j);wire('out'+j,'obs',0,(j?-1:1)*Math.min(78,base.width*.13))}
 }else{
 const dx=Math.min(base.width*.085,52);
 ['slot','ui',s.querySelector('[data-id=direct]')?'direct':'catalog'].forEach((a,i)=>wire(a,'stage',0,(i-1)*dx));
 wire('stage','pose',0,0,true);wire('stage','channel',0,0,true);
 wire('stage','input',-dx);wire('stage','model');wire('channel','auto');
 wire('input','map',-16,-16);wire('auto','map',0,16,false,.7);
 wire('model','core');wire('map','core',0,0,true);
 if(s.querySelector('[data-id=unity]')){
 wire('input','unity',16,-20,false,.25);wire('model','unity',24,20,false,.48);
 wire('unity','preview',-22,20,false,.2);wire('unity','spout',0,14);wire('core','spout',26,-15,false,.72);
 }else{
 wire('core','spout',28);
 }
 wire('core','preview',-28);wire('core','browser');
 }
 s.insertAdjacentHTML('afterbegin',`<svg class="wires" aria-hidden="true"><defs><marker id="${mark}" markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto"><path d="M0 0L5 3 0 6Z" fill="${color}"/></marker></defs><g fill="none" stroke-width="1.3" stroke-linejoin="round">${paths}</g></svg>`);
}
function timeline(p){
 return '<div class="timeline">'+flows[flow][3].map(([k,t,a,b,c,phase3Key],i)=>entity(p===2&&phase3Key||k,p,`<span class="num">0${i+1}</span><span class="copy"><b>${t}</b><small>${[a,b,c||b][p]}</small></span>`,'step')).join('')+'</div>';
}
function pretty(path){return path.startsWith('@')?path.slice(1):path}
function inFiles(k){
 const word=filter.trim().toLowerCase();
 const sources=selectPair().flatMap(p=>domains[k].sources[p]);
 return sources.length>0&&(!word||[nameOf(k),...sources].join(' ').toLowerCase().includes(word));
}
function fileMatches(k,p){
 const word=filter.trim().toLowerCase();
 return domains[k].sources[p].filter((file,i)=>i===0||(word&&file.toLowerCase().includes(word)));
}
function listing(p){
 const keys=files.filter(inFiles);
 if(!keys.length)return '<p class="empty">該当する責務やパスがありません。</p>';
 if(!tree)return '<div class="listing">'+keys.map(k=>{
 const matches=fileMatches(k,p),file=matches[0];
 const badge=!file?'未搭載':status(k,p)==='remove'?'旧依存':p===selectPair()[0]?'比較元':k==='direct'&&selectPair()[0]===0?'移行処理':kinds[status(k,p)];
 if(p===2&&file)return `<div class="${cls(k,p)} fileRow" data-id="${k}" data-p="${p}"><span class="copy"><button data-id="${k}" data-p="${p}"><b>${nameOf(k)}</b></button>${matches.map(f=>sourceLink(f)).join('')}</span><em>${badge}</em></div>`;
 return entity(k,p,`<span class="copy"><b>${nameOf(k)}</b>${file?matches.map(f=>'<code>'+pretty(f)+'</code>').join(''):'<code>—　該当する実装なし</code>'}</span><em>${badge}</em>`,'fileRow')}).join('')+'</div>';
 const rows={};for(const k of keys)for(const path of fileMatches(k,p)){
 const bits=pretty(path).replace(/\/$/,'').split('/');let entry=rows;
 if(path.startsWith('@'))bits.unshift('リポジトリ直下');
 let branch;
 for(const b of bits){branch=entry[b]??={children:{},ids:[]};entry=branch.children}
 branch.ids.push({k,path});
 }
 function nest(obj){return Object.entries(obj).sort(([a],[b])=>a.localeCompare(b)).map(([b,v])=>{
 const next=Object.keys(v.children).length;
 const leaves=v.ids.map(({k,path})=>p===2
   ?`<div class="${cls(k,p)} leaf" data-id="${k}" data-p="${p}">${sourceLink(path,b)}<button data-id="${k}" data-p="${p}"><small>${nameOf(k)}</small></button></div>`
   :entity(k,p,icon(b.includes('.')?'file':'files',15)+'<code>'+(next?'./':b)+'</code><small>'+nameOf(k)+'</small>','leaf')).join('');
 return next?`<details open><summary>${b}/</summary>${leaves}${nest(v.children)}</details>`:leaves
 }).join('')}
 return '<div class="tree">'+(nest(rows)||'この段階に該当する実装はありません。')+'</div>';
}
function draw(){
 $('#boards').className=focusPhase===null?'':'solo';
 $('#boards').innerHTML=shown().map(p=>`<section class="board" data-phase="${p}">${cardTop(p)}${({system:overview,logic:logical,flows:timeline,files:listing})[view](p)}</section>`).join('');
 const rows=all('.board:first-child :is(.step,.fileRow)').length;
 $('#boards').style.setProperty('--rows',rows);
 all('.surface').forEach(wires); highlight();read();
}
function render(){
 $('#tabs').innerHTML=Object.entries(views).map(([k,v])=>`<button data-view="${k}" aria-pressed="${view===k}">${icon(k)}${v[0]}</button>`).join('');
 $('#title').textContent=views[view][1];$('#lead').textContent=views[view][2];
 $('#pair').innerHTML=pairs.map(([a,b],i)=>`<button data-pair="${i}" aria-pressed="${i===pair}">${phases[a]}${icon('arrow',14)}${phases[b]}</button>`).join('');
 const ctx=$('#context');ctx.innerHTML='';
 if(view==='flows'){
 ctx.innerHTML='<div class="flows">'+flows.map(([t,ic],i)=>`<button data-flow="${i}" aria-pressed="${flow===i}">${icon(ic,15)}${t}</button>`).join('')+'</div>';
 }else if(view==='files'){
 ctx.innerHTML='<div class="fileControls"><label>'+icon('search')+'<input id="find" placeholder="責務・パスを検索" aria-label="責務・パスを検索"></label><button class="outline" data-tree="0" aria-pressed="'+!tree+'">配置を比較</button><button class="outline" data-tree="1" aria-pressed="'+tree+'">ツリー表示</button></div>';
 $('#find').value=filter;$('#find').oninput=e=>{filter=e.target.value;selected='';draw()};
 }
 $('#guide').textContent=view==='files'?'責務名で詳細を表示　 /　 Phase 3 のパスで実装を開く':'マウスを重ねて左右を照合　 /　 クリックで変更理由と配置を表示';
 draw();
}
function highlight(temp){
 const id=temp?.dataset.id||selected;
 const step=temp?.querySelector('.num')?.textContent??(selected?selectedStep:null);
 const changed=selectPair();
 const changedKey=k=>status(k,changed[1])!=='keep'||status(k,changed[0])==='remove';
 for(const e of all('.entity')){
 const k=e.dataset.id;
 const aligned=view==='system'?[['editor','catalog'],['direct','stage']]:view==='logic'?[['direct','catalog']]:[];
 const match=view==='flows'?e.querySelector('.num').textContent===step:
   k===id||aligned.some(group=>group.includes(k)&&group.includes(id));
 e.classList.toggle('picked',match);
 e.classList.toggle('dim',diff&&(!changedKey(k)||e.classList.contains('external'))&&!match);
 (e.querySelector('button')||e).setAttribute('aria-pressed',String(k===selected&&(view!=='flows'||e.querySelector('.num').textContent===selectedStep)));
 }
}
function read(){
 const k=selected, hint=view==='flows'?[flows[flow][0],flows[flow][2]]:
   view==='system'&&pair!==0?['本人の姿を替えても相方は 2D のまま','本人は同じ Spout2 送信名で 2D と 3D を交代。Browser が ON なら 3D 中は透明になり、2D に戻すと同じ URL で復帰する。']:
   view==='logic'&&pair!==0?['本人用では 2D と 3D のどちらかを起動','顔入力は Player が受け、3D には観測と校正値をローカル TCP で渡す。Unity が描画して Spout2 へ直接送信。相方の Channel は 2D 用。']:hints[view];
 const [t,d]=k?[nameOf(k),domains[k].why]:hint;
 const more=k?'変更理由と配置':view==='system'?'Player 内部を見る':view==='logic'?'操作の流れを見る':view==='flows'?'ファイル配置を見る':'全体図に戻る';
 $('#reading').innerHTML=`<span class="light">${icon(k?domains[k].icon:'bulb',22)}</span><div><b>${t}</b><p>${d}</p></div><button id="more">${more}${icon('arrow',16)}</button>`;
}
function sourceLink(file,label=pretty(file)){
 const href=file.startsWith('@')?assetRoot+pretty(file):rootDir+file;
 return `<a href="${href}" target="_blank" rel="noopener" title="${pretty(file)}">${icon('link',16)}<code>${label}</code></a>`;
}
function pathLine(k,p){
 return domains[k].sources[p].map(f=>p===2?sourceLink(f):'<code class="historical">'+pretty(f)+'</code>').join('');
}
function detail(k){
 $('#drawerTitle').textContent=nameOf(k);
 let html='<p>'+domains[k].why+'</p>';
 for(const p of [0,1,2])html+=`<article><span class="phase p${p}">${phases[p]}</span> <small>${phaseNotes[p]}</small><p>${desc(k,p)}</p>${pathLine(k,p)}</article>`;
 html+='<p class="note">apps/runtime-player/src/ が起点。apps/ と packages/ はリポジトリ直下。変更前と Phase 2 は各コミットのパス。Phase 3 のリンクで現行ソースを開く。</p>';
 if(files.includes(k)&&view!=='files')html+='<button class="outline" data-locate="'+k+'">ファイル配置でこの責務を比較する</button>';
 html+='<div class="related">'+files.filter(x=>k!==x).map(x=>`<button data-related="${x}">${nameOf(x)}</button>`).join('')+'</div>';
 openDialog(html);
}
function openDialog(html){
 $('#details').innerHTML=html; if(!$('#drawer').open)$('#drawer').showModal();$('#drawer').scrollTop=0;
}
function about(){
 $('#drawerTitle').textContent='資料と前提';
 openDialog(`<p>変更前は Phase 1.5 完了時の <code>b6f93390</code>、Phase 2 は <code>121fa4cd</code>、Phase 3 は作業ツリーの実装。初期表示は Phase 2 と Phase 3。</p>
 <article><b>図の読み方</b><p>青は配置や処理の変更、緑は新設、赤は前回フォルダーだけに依存していた処理。矢印は主な管理とデータの関係を示す。各出力は選択肢で、同時に使う必要はない。</p><p>責務名で 3 段階の説明と関連ファイルを表示。過去のファイルはリポジトリ直下で <code>git show 121fa4cd:apps/runtime-player/src/main/stage/runtime-player-stage.ts</code> のように確認する。</p></article>
 <article><b>Phase 2 で Stage を導入</b><p>1 Player に 1 Stage。Control で 2D を共有登録し、各 Stage で選択・構図を保存。Browser Source は初期 ON、Spout2 は初期 OFF。出力を個別に切り替えられる。</p></article>
 <article><b>Phase 3 で 3D と配信枠を統合</b><p>3D を表示できるのは本人用。Unity の子プロセスに観測と校正値を渡し、2D と同じ配信枠・送信名で Spout2 へ出す。Browser が ON なら 3D 中は透明になる。旧版からの移行時にブラウザソースを一度再読込する。</p><p>切替中は映像が一時的に途切れる。Wave 4 で同一受信機を使った隔離試験と、Phase 4 の実配信は別に扱う。動作条件と結果は検証記録を参照。</p></article>
 <article><b>関連する記録</b>${[
 ['Phase 3 の合意事項','stage-phase3-decisions.md'],['構造を実ファイルから追う','../implementation/reviews/player-stage-phase3/w5-structure.md'],['Phase 3 の計画','../implementation/orchestration/player-stage-phase3-plan.md'],['Phase 3 の検証と判定','../implementation/reviews/player-stage-phase3/_map.md'],['同じ受信機での切替試験','../implementation/reviews/player-stage-phase3/w4-f.md'],
 ['Phase 2 の合意事項','stage-phase2-decisions.md'],['Phase 2 の計画','../implementation/orchestration/player-stage-phase2-plan.md'],['Phase 2 の検証と判定','../implementation/reviews/player-stage-phase2/_map.md'],['変更前の Player の棚卸し','../research/runtime-player-responsibilities.md'],['Stage と各機能の境界','stage-and-runtime-boundaries.md'],['2D と 3D の共通体験','character-2d-3d-concept.md'],['全体計画','../implementation/orchestration/player-stage-roadmap.md'],['Spout2 と 3D の技術検証','../implementation/reviews/player-3d-feasibility/_map.md'],['2D 性能改善と実測','../implementation/reviews/runtime-core-performance/_map.md']
 ].map(([t,f])=>'<a target="_blank" rel="noopener" href="../'+f+'">'+icon('link',16)+t+'</a>').join('')}</article>`);
}
function navigate(v){
 view=v;selected='';focusPhase=null;filter='';if(location.hash!=='#'+view)history.replaceState(null,'','#'+view);render();
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(d.view)navigate(d.view);
 else if(d.pair!=null){pair=+d.pair;focusPhase=null;selected='';render()}
 else if(d.focus!=null){focusPhase=focusPhase===null?+d.focus:null;draw()}
 else if(d.flow!=null){flow=+d.flow;selected='';if(flow>=7&&pair===0){pair=1;focusPhase=null}render()}
 else if(d.tree!=null){tree=d.tree==='1';render()}
 else if(d.related){detail(d.related)}
 else if(d.locate){$('#drawer').close();tree=false;if(!selectPair().some(p=>filePath(d.locate,p)))pair=1;navigate('files');selected=d.locate;highlight();read();$('.fileRow.picked')?.scrollIntoView({block:'center'})}
 else if(d.id){selected=d.id;selectedStep=b.querySelector('.num')?.textContent??null;highlight();read();detail(selected)}
 else if(b.id==='more'){if(selected)detail(selected);else navigate(({system:'logic',logic:'flows',flows:'files',files:'system'})[view])}
 else if(b.id==='diff'){diff=!diff;b.setAttribute('aria-checked',String(diff));highlight()}
 else if(b.id==='close')$('#drawer').close();
 else if(b.id==='info')about();
 else if(b.id==='expand'){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen().catch(()=>document.body.classList.toggle('wide'))}
});
$('#boards').addEventListener('focusin',e=>{const el=e.target.closest('.entity');if(el)highlight(el)});
$('#boards').addEventListener('focusout',()=>highlight());
$('#boards').addEventListener('pointerover',e=>{const el=e.target.closest('.entity');if(el&&e.pointerType==='mouse')highlight(el)});
$('#boards').addEventListener('pointerout',e=>{if(!e.relatedTarget?.closest?.('.entity'))highlight()});
$('#drawer').onclick=e=>{if(e.target===$('#drawer')&&e.clientX<$('#drawer').getBoundingClientRect().left)$('#drawer').close()};
document.onkeydown=e=>{if(e.key==='Escape'&&!$('#drawer').open){selected='';focusPhase=null;draw()}};
$('#info').innerHTML=icon('book',17)+'資料と前提';$('#close').innerHTML=icon('close');
document.onfullscreenchange=()=>{$('#expand').innerHTML=icon(document.fullscreenElement?'collapse':'expand');$('#expand').ariaLabel=document.fullscreenElement?'全画面を終了':'全画面表示'};
document.onfullscreenchange();
function loadHash(){const v=location.hash.slice(1);navigate(Object.hasOwn(views,v)?v:'system')}
window.onhashchange=loadHash;loadHash();
new ResizeObserver(()=>all('.surface').forEach(wires)).observe($('#boards'));
document.fonts.ready.then(()=>all('.surface').forEach(wires));
