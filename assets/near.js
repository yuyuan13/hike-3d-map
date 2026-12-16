if(data.spots.length){
const sites=data.sites;
const T=THREE,V=T.Vector3,pi=Math.PI,vec3=(...v)=>new V(...v);
const stone=['#817970','#847e70','#938978','#b4a995','#6c6861'],leaf=['#d33e18','#f15b18','#b82713','#e77a1a'],green=['#42733b','#608634','#567d3a','#849d41'],gold=['#f9bc24','#ffe054','#f7a92c'];
let state=2737;
function rand(){state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296}
const pick=a=>a[Math.floor(rand()*a.length)],cube=new T.BoxGeometry(),orb=new T.DodecahedronGeometry(.5,0),rock=new T.IcosahedronGeometry(.55,0),cyl=new T.CylinderGeometry(.42,.55,1,8),mat=new T.MeshStandardMaterial({flatShading:true,roughness:.92});
const tmp=new T.Object3D(),batches=new Map();
function part(g,color,x,y,z,w,h,d,rx=0,ry=0,rz=0){
 tmp.position.set(x,y,z);tmp.rotation.set(rx,ry,rz,'YXZ');tmp.scale.set(w,h,d);tmp.updateMatrix();
 if(!batches.has(g))batches.set(g,[]);
 batches.get(g).push([tmp.matrix.clone(),new T.Color(color).multiplyScalar(.86+rand()*.22)])
}
function flush(dst){
 for(const [g,list] of batches){
 const m=new T.InstancedMesh(g,mat,list.length);list.forEach(([mx,col],i)=>{m.setMatrixAt(i,mx);m.setColorAt(i,col)});
 m.castShadow=m.receiveShadow=true;dst.add(m)}
 batches.clear()
}
function link(a,b,width,col,g=cyl){
 const delta=b.clone().sub(a),mid=b.clone().lerp(a,.5);
 const e=new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(vec3(0,1,0),delta.clone().normalize()),'YXZ');
 part(g,col,...mid.toArray(),width,delta.length(),width,e.x,e.y,e.z)
}
const details=new T.Group();scene.add(details);
for(const s of sites){
 let [x,z]=s.center;
 if(s.kind==="tea")continue;
 if(s.kind==='ford'){
 for(let i=-4;i<=4;i++){
 const u=x+i*.89*Math.cos(s.angle),v=z+i*.89*Math.sin(s.angle);
 part(orb,pick(stone),u,ground(u,v)+.21,v,.91,.72,1.28,0,-s.angle,0)}
 }else if(s.kind==='waterway'){
 for(let j=0;j<44;j++)part(rock,pick(stone),x+rand()*12-6,ground(x,z)+rand()*8,z-3-rand()*3,4,5,4,rand(),rand(),0);
 for(let j=0;j<13;j++)part(cyl,'#bae4f5',x+rand()*2-1,ground(x,z)+4.5,z-1+rand()*.45,.45,9,.42,-.13,0,0)
 }else for(let j=1;j<s.xy.length;j++){
 const [a,b]=s.xy[j-1],[u,v]=s.xy[j],len=Math.hypot(u-a,v-b),angle=-Math.atan2(v-b,u-a),bridge=s.kind==='bridge';
 if(len<.1||bridge&&len>110)continue;
 if(len>400)continue;const n=Math.ceil(len/(bridge?1.8:1.05));
 for(let k=0;k<n;k++){
 const f=(k+.5)/n,X=a+f*(u-a),Z=b+f*(v-b),H=ground(X,Z);
 if(bridge){
 part(cube,'#bdb098',X,H+.45,Z,len/n+.03,.91,5,0,angle);
 for(const side of [-2.34,2.34]){
 const xx=X+side*Math.sin(angle),zz=Z+side*Math.cos(angle);
 part(cube,'#e3d4ba',xx,H+1.45,zz,.23,1.22,.23,0,angle);
 part(cube,'#b4a896',xx,H+1.9,zz,len/n+.03,.17,.18,0,angle)}
 }else part(cube,pick(stone),X,H+.07,Z,len/n*.975,.26,2.18,0,angle)
 }
 }
}
flush(details);
const spots=data.spots;
const box=document.createElement('section');box.id='detailView';box.hidden=true;document.body.append(box);
box.innerHTML='<div class="scIntro"><small></small><h2></h2><p></p></div><button class="scBack">←　返回地图</button><div class="scPick"></div><div class="scTools"><button id="scPlay">暂停</button><button id="scGeo">地图定位</button><button id="scRef">实拍对照</button></div><div class="scBar">拖动旋转　·　滚轮缩放　·　近景为艺术复原</div><button id="scPhoto"><img><span></span></button>';
const el=sel=>box.querySelector(sel);
spots.forEach((a,j)=>{const b=document.createElement('button');b.textContent=a[2];b.onclick=()=>enter(j);el('.scPick').append(b)});
let idx=0,rr,world,cam,clock=0,prior=0,rafId=0,az=0,tilt=.32,zoom=1,active=true,drag=null,fx=[],target,hero,walk,point;
let resumeAfter=false,nearest=0;
const detailPins=spots.map(([ref,,title,,img],i)=>{
 const s=ref===null?personal[img]:sites[ref], [x,z]=s.center||[s.x,s.z];
 const host=document.createElement('div'),btn=document.createElement('button');
 host.className='viewSpot';host.hidden=true;
 btn.type='button';btn.setAttribute('aria-label','打开近景 · '+title);
 btn.innerHTML='<svg viewBox="0 0 24 24"><use href="#i-mountain"/></svg>'+'近景'+'<span>›</span>';
 btn.childNodes[1].textContent=title;btn.onclick=()=>enter(i);
 host.append(btn);$('pins').append(host);
 return {host,btn,time:s.time??s.t,pos:vec3(x,ground(x,z)+7,z),i};
});
window.layoutScenic=(occupied,exclude,bottom,walker,feet)=>{
 if(!following){
  for(const d of detailPins){if(!d.host.hidden)d.host.hidden=true;d.last=null}
  return;
 }
 const mini=frameW<650,hw=mini?43:52,hh=mini?14:16;
 const taken=occupied.slice();
 if(arrived)taken.push({x:walker.x,y:(walker.y+feet)/2-5,half:Math.min(52,20+view.scale*3),tall:Math.abs(feet-walker.y)/2+16});
 const range=d=>Math.hypot(avatar.position.x-d.pos.x,avatar.position.z-d.pos.z);
 nearest=detailPins.reduce((a,b)=>range(b)<range(a)?b:a).i;
 const available=(x,y)=>x>=hw+7&&x<=frameW-hw-7&&y>hh+9&&y<bottom-hh-8
 &&!taken.some(b=>Math.abs(x-b.x)<hw+b.half+6&&Math.abs(y-b.y)<hh+b.tall+5)
 &&!exclude.some(b=>x>b.left-hw-7&&x<b.right+hw+7&&y>b.top-hh-8&&y<b.bottom+hh+8);
 const inView=[];
 for(const d of detailPins){
  if(d.host.classList.contains("shortcut")){d.host.classList.remove("shortcut");d.btn.title=""} const p=d.pos.clone().project(camera);
  d.x=(1+p.x)*frameW/2;d.y=(1-p.y)*frameH/2;
  if(!arrived||d.x<1||d.x>frameW-1||d.y<0||d.y>bottom) {d.host.hidden=true;d.last=null;continue}
  inView.push(d);
 }
 const current=inView.reduce((best,d)=>!best||range(d)<range(best)?d:best,null);
 if(following&&current)nearest=current.i;
 const leaders=[];
 let shown=0;
 for(const d of inView){
  const {host,x,y,i}=d;
  const side=[1,-1,-1,1,-1][i], lift=[12,-18,-28,0,36][i];
  let best=null,score=Infinity;
  const attempt=(dx,dy)=>{
   if(!available(x+dx,y+dy))return;
   const crosses=leaders.some(l=>Math.abs(x+dx-l.x)<hw+3&&Math.abs(y+dy-l.y)<hh+2)
    || [0.2,0.45,0.7].some(q=>taken.some(b=>b.half>24&&Math.abs(x+dx*q-b.x)<b.half&&Math.abs(y+dy*q-b.y)<b.tall));
   const cost=(crosses?220:0)+Math.hypot(dx,dy)+Math.abs(dy-lift)*.36+(Math.sign(dx)!==side?34:0)
    +(d.last?Math.min(43,Math.hypot(dx-d.last[0],dy-d.last[1])):0);
   if(cost<score){score=cost;best=[dx,dy]}
  };
  if(d.last)attempt(...d.last);
  for(const k of [side,-side])for(const gap of [mini?76:96,mini?102:133,mini?54:68]){
   for(let j=-6;j<=6;j++)attempt(k*gap,j*20+lift);
  }
  if(!best){host.hidden=true;d.last=null;continue}
  const [dx,dy]=best;d.last=best;host.hidden=false;shown++;
  taken.push({x:x+dx,y:y+dy,half:hw,tall:hh});
  for(const q of [0,.33,.66])leaders.push({x:x+dx*q,y:y+dy*q});
  host.classList.toggle('activeSpot',following?d===current:Math.abs(t-d.time)<60);
  host.style.cssText='left:'+x+'px;top:'+y+'px;--dx:'+dx+'px;--dy:'+dy+'px;--len:'+Math.hypot(dx,dy)+'px;--rot:'+Math.atan2(dy,dx)+'rad';
 }
 if(arrived&&following&&!shown){
  const d=detailPins[nearest];
  for(const y of [bottom-hh-20,frameH*.48,frameH*.35,frameH*.64]){
   const x=[frameW*.5,frameW-hw-18,hw+18].find(v=>available(v,y));
   if(!x)continue;
   d.host.hidden=false;d.host.classList.add('activeSpot','shortcut');
   d.host.style.cssText='left:'+x+'px;top:'+y+'px;--dx:0px;--dy:0px';
   d.btn.title='最近的近景 · '+spots[nearest][2];break
  }
 }
};
const build=index=>{
 const i=spots[index][5];
 state=71+i;fx=[];world=new T.Scene();cam=new T.PerspectiveCamera(40,1,.08,140);
 world.background=new T.Color('#e1e6ce');world.fog=new T.Fog('#cdded1',15,40);
 const sky=new T.HemisphereLight(0xfff6e1,0x97ada6,1.64),key=new T.DirectionalLight(0xffedce,2.55);
 key.position.set(-10,17,8);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-15,right:15,bottom:-14,top:14,near:.1,far:58});key.shadow.normalBias=.025;key.shadow.bias=-.00032;world.add(key,sky);
 const falls=i===0,bridge=i===1,road=i===2,ford=i===3,tea=i===4;
 target=vec3(0,falls?3.25:bridge?1.7:1,0);az=[-.19,.43,.24,.29,.57][i];tilt=falls?.18:tea?.45:road?.49:.38;zoom=1;
 function tree(x,y,z,h,pal){
 const trunk='#4b3427',b=vec3(x,y-.3,z),a=vec3(x+rand()*.8-.4,y+h*.62,z+.17);
 link(b,a,h*.055,trunk);
 for(let k=0;k<5;k++){
 const d=k*2.4,L=h*(.12+rand()*.14),p=vec3(a.x+L*Math.cos(d),y+h*(.62+rand()*.39),a.z+L*Math.sin(d));
 link(b.clone().lerp(a,.6),p,h*.025,trunk);
 for(let l=0;l<6;l++){
 let r=h*(.14+.23*rand());
 part(rock,pick(pal),p.x+(rand()-.5)*h*.22,p.y+rand()*h*.15,p.z+(rand()-.5)*h*.24,r,r*.68,r,rand(),rand(),rand())}
 }
 for(let k=0;k<5;k++)link(vec3(x,y+.43,z),vec3(x+Math.cos(k*2.4)*1.14,y-.15,z+Math.sin(k*2.4)*1.14),.18,trunk)
 }
 function boulder(x,y,z,r,h=r*.83,d=r,col=pick(stone)){
 part(orb,col,x,y,z,r,h,d,rand()*.28,rand()*3,rand()*.25);
 if(rand()<.43)part(rock,'#80933e',x,y+h*.41,z,r*.84,h*.21,d*.79,.07,rand(),.1)
 }
 for(let j=0;j<60;j++)part(rock,pick(['#527c61','#587865','#336857']),rand()*100-50,-3,-25-rand()*30,25,16+rand()*32,24,0,rand());
 for(let j=0;j<95;j++){
 const x=rand()*50-25,z=-9-rand()*18;
 if(tea&&Math.abs(x)<9||!tea&&Math.abs(x)<4.8&&z>-17)continue;
 tree(x,-1,z,5+rand()*11,rand()<.25?gold:green)
 }
 part(cube,tea?'#77793c':'#3f817c',0,-1.1,0,90,1,90);
 if(!tea){
 const wm=new T.MeshStandardMaterial({color:0x309690,transparent:true,opacity:.76,roughness:.25,flatShading:true,side:T.DoubleSide});
 const water=new T.Mesh(new T.PlaneGeometry(55,55,90,90).rotateX(-pi/2),wm);world.add(water);water.receiveShadow=true;
 const attr=water.geometry.attributes.position;
 fx.push(s=>{for(let j=0;j<attr.count;j++)attr.setY(j,.026*Math.sin(2*attr.getX(j)+s*2.4)*Math.sin(attr.getZ(j)*3-s*3));attr.needsUpdate=true;water.geometry.computeVertexNormals()});
 for(let j=0;j<450;j++)boulder(rand()*18-9,-.23,rand()*17-8,.16+rand()*.63);
 for(let j=0;j<310;j++)part(orb,pick(['#a3d5be','#78bdad','#e2e8c9']),rand()*19-9,.018,rand()*15-7,.04,.017,.05+rand()*.39);
 }
 if(!falls&&!tea){
 for(let k=0;k<48;k++)boulder(rand()*28-14,.03,-12-rand()*9,2.4+rand()*3,1.3+rand()*2.4,3,pick(['#74844b','#748139','#566539']))
 }
 const edge=bridge?5.3:ford?4.35:falls?5.1:3.6;
 for(let side of [-1,1]){
 if(tea)break;
 for(let k=0;k<90;k++){
 const x=side*(edge+1.22+rand()*10),z=rand()*22-14;
 boulder(x,-.18,z,2+rand()*4,1.5+rand()*2,3.5,pick(['#727138','#847541','#65803d']))}
 for(let k=0;k<21;k++){
 const x=side*(edge+1.35+rand()*6),z=-11+rand()*16;
 if(z>-.6&&Math.abs(x)<9)continue;
 tree(x,.3,z,4.3+rand()*7,pick([leaf,leaf,green,gold,green]))}
 for(let k=0;k<90;k++){
 const x=side*(edge-1+rand()*3),z=rand()*20-11;
 if(Math.abs(z)>1.6)boulder(x,.19,z,.3+rand()*1.2)}
 }


 const pathHeight=x=>bridge?1.22+1.02*Math.cos(Math.min(1,Math.abs(x)/5.8)*pi/2):ford?.26:falls?.65:.86;
 const lineZ=x=>falls?2.6:road?Math.sin(x*.62)*.48:0;
 if(falls){
 part(cube,'#4a463b',0,4.3,-5.35,21,11.4,1.9);
 for(let j=0;j<14;j++){
 const x=-5.8+j*.17,y=6.35+j*.278,z=-.48-j*.145;
 part(cube,'#8d6945',x,y,z,1.35,.14,.46,0,-.36);
 if(j%2===0)for(const a of [-.64,.64]){part(cyl,'#593f2e',x+a,y+.46,z,.095,.98,.095);
 link(vec3(x+a,y+.9,z),vec3(x+a+.34,y+1.456,z-.29),.105,'#774d31')}
 }
 for(let n=0;n<180;n++){
 const x=rand()*20-10,y=rand()*10;
 boulder(x,y,-4.85+rand()*1.36+Math.abs(x)*.16,1+rand()*3,1.4+rand()*2.5,1.6,pick(['#47443d','#635548','#504b40','#635e4c']));
 if(Math.abs(x)>1.6&&rand()<.6)part(rock,pick(green),x,y,-2.6+Math.abs(x)*.19,rand()*2,.8,1)
 }
 for(let j=0;j<14;j++)tree(rand()*14-7,9,-5-rand()*3,4+rand()*4,pick([gold,green,leaf]));
 for(let j=0;j<80;j++){
 const x=(j%2?-1:1)*(1.37+rand()*2.9),y=rand()*8+1;
 part(rock,pick(['#334c29','#456537','#536d31']),x,y,-2.05,.37+rand()*.53,.2+rand()*.55,.47,rand(),rand())
 }
 const wet=new T.Group();world.add(wet);
 for(let j=0;j<40;j++){
 const x=(rand()-.5)*2.02,z=-2.36+rand()*.39;
 const geo=new T.CatmullRomCurve3([vec3(x*.57,10.22,-3.58),vec3(x*.65,9,-2.8),vec3(x*.8,5,z),vec3(x,0,z+.78)]);
 const m=new T.Mesh(new T.TubeGeometry(geo,22,.029+rand()*.08,5,false),new T.MeshBasicMaterial({color:pick(['#97cdd1','#ecfffe','#dbedf8']),transparent:true,opacity:.18+rand()*.26,depthWrite:false}));wet.add(m)
 }
 const drops=new T.InstancedMesh(orb,new T.MeshBasicMaterial({color:0xf8ffff,transparent:true,opacity:.76}),480);
 const seeds=Array.from({length:480},()=>[rand(),rand(),rand()]);world.add(drops);
 fx.push(s=>{seeds.forEach(([a,b,d],k)=>{
 const u=(s*(.48+d*.25)+a)%1;
 if(k<280){tmp.position.set((b-.5)*(1.28+u),10.2-10.2*u*u,-3.45+2*u+d*.36);tmp.scale.set(.038,.12+u*.58,.04)}
 else{tmp.position.set((b-.5)*(2.1+u*2),.13+u*(1-u)*d*3.3,-1.65+u*1.5+d*.56);tmp.scale.setScalar(.04+.12*d)}
 tmp.rotation.set(0,0,0);tmp.updateMatrix();drops.setMatrixAt(k,tmp.matrix)});drops.instanceMatrix.needsUpdate=true});
 for(let j=0;j<120;j++)part(orb,'#defff7',rand()*3.5-1.75,.08,-1.3+rand()*.96,rand()*.68,.13,.41);
 }
 if(bridge){
 for(let j=-30;j<=30;j++){
 const x=j*.2,h=pathHeight(x),bottom=Math.abs(x)<4.8?Math.sqrt(1-x*x/23.04)*1.72:-.22;
 part(cube,pick(stone),x,(h+bottom)/2-.1075,0,.205,h-bottom-.215,2.7);
 for(const z of [-1.38,1.38])part(cube,'#d4c5a5',x,bottom+.12,z,.208,.25,.12)
 }
 for(const z of [-1.28,1.28])for(let j=-6;j<=6;j++){
 const h=pathHeight(j);part(cube,'#c0b9a4',j,h+.65,z,.19,1.15,.19);part(orb,'#dfd6bd',j,h+1.29,z,.28,.27,.28);
 if(j<6)for(const r of [.53,1.04])link(vec3(j,h+r,z),vec3(j+1,pathHeight(j+1)+r,z),.14,'#e2d7bb',cube)
 }
 }
 if(tea){
 for(let side of [-1,1])for(let j=0;j<15;j++)for(let k=-45;k<=45;k++){
 let x=k*.48,z=side*(2.1+j*1.5+.38*Math.sin(x*.34+j*.13)),y=.25+j*.15;
 part(cube,'#84753c',x,y-2.4,z,.59,4.8,1.48);
 part(orb,pick(['#688c22','#92ac2d','#587620','#728b1f']),x,y+.56,z,1.13,1.08+rand()*.18,1.15,0,rand());
 }
 for(let j=0;j<11;j++)tree(rand()*32-16,2.1,-9-rand()*7,4+rand()*4,pick([gold,green]));
 }
 if(!bridge&&!ford){
 for(let j=-36;j<=36;j++){
 const x=j*.44,z=lineZ(x);
 part(cube,'#746542',x,-.65,z,.48,2*pathHeight(x)+.97,falls?2.1:3.3);
 if(road||falls)for(let side of [-1,1]){
 boulder(x,.33,z+side*(falls?1.14:1.8),.62+rand()*.63,.9);
 if(road&&side<0&&j%8===0)tree(x,.53,z-2.2,6+rand()*4,pick([leaf,green,gold]))
 }
 }
 }
 if(road||bridge||ford)for(let j=0;j<80;j++){
 const side=j%2?1:-1,x=side*(edge+.33+rand()*3.3),z=-rand()*10-1.5;
 for(let k=0;k<6;k++)part(rock,pick(j%4===0?leaf:green),x+rand()-.5,.96+rand()*.8,z+rand()-.5,.65,.62,.77,rand(),rand(),0)
 }
 const spacing=ford?.84:.45;
 for(let j=-Math.floor(9/spacing);j<=Math.floor(9/spacing);j++){
 const x=j*spacing,z=lineZ(x),y=pathHeight(x);
 if(ford){part(cyl,pick(stone),x,-.075,z,.79,.67,1.29,0,rand()*.38);
 for(let k=0;k<4;k++)part(orb,'#c3e9dd',x+rand()*.74-.37,.04,.5+rand()*.52,.15,.04,.07)}
 else for(let l=-1;l<=1;l++)part(cube,pick(bridge?['#b8aa93','#d3bfa4']:stone),x,y-(bridge?.158:.074),z+l*(bridge?.84:.68),spacing*.988,bridge?.318:.154,bridge?.82:.66,0,0,(pathHeight(x+.2)-pathHeight(x-.2))/.4)
 }
 for(let n=0;n<200;n++){
 const x=rand()*12-6,z=(rand()-.5)*1.9;
 if(!ford||Math.abs(x/.84-Math.round(x/.84))<.25)part(rock,pick([...gold,...leaf]),x,pathHeight(x)+.024,z*.64+lineZ(x),.12,.021,.16,0,rand()*5)
 }
 flush(world);
 const leaves=new T.InstancedMesh(rock,mat,85);world.add(leaves);
 const lf=Array.from({length:85},(_,j)=>{leaves.setColorAt(j,new T.Color(pick([...leaf,...gold])));return [rand()*19-9,rand()*10,rand()*13-6]});
 fx.push(s=>{lf.forEach(([x,y,z],j)=>{tmp.position.set(x+Math.sin(j+s),10-(y+s*.74)%10,z+Math.sin(s*.67+j));tmp.scale.set(.124,.026,.183);tmp.rotation.set(j+s*2,j+s,.54);tmp.updateMatrix();leaves.setMatrixAt(j,tmp.matrix)});leaves.instanceMatrix.needsUpdate=true});
 hero=avatar;world.add(hero);hero.visible=true;hero.scale.setScalar(1.15);
 walk=s=>{
 const turn=8-Math.abs((s*1.57+4)%16-8);const phase=s*(ford?1.8:1.58),u=Math.sin(phase*.38),x=falls?-1.65:ford?.84*(Math.floor(turn)+T.MathUtils.smoothstep(turn%1,0,1)-4):3.6*u;
 const dir=ford?((s*1.57+4)%16<8?1:-1):Math.cos(phase*.38)>=0?1:-1;
 const step=falls?0:ford?Math.sin(turn*pi)*.53:Math.sin(phase*pi*1.41)*.57;
 hero.position.set(x,pathHeight(x)+.06+(ford?.43:.065)*Math.abs(step),lineZ(x));
 hero.rotation.y=falls?-.55:dir*1.32;
 poseWalker(step,0,falls?1:0,falls?Math.max(0,1-Math.abs((s%4)-1)*7):0);
 neckPivot.rotation.y=falls?.26:-dir*.29;
 };
};
function layout(){
 if(box.hidden)return;rr.setSize(innerWidth,innerHeight,false);cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix()
}
function frame(now){
 if(box.hidden)return;
 if(active)clock+=Math.min(.06,(now-prior)/1000);prior=now;
 walk(clock);fx.forEach(f=>f(clock));
 const dist=(spots[idx][5]===0?19.8:spots[idx][5]===3?12.8:15)*zoom*Math.max(1,.76/cam.aspect);
 world.fog.near=dist-1;world.fog.far=dist+23;
 cam.position.copy(target).add(vec3(Math.sin(az)*Math.cos(tilt),Math.sin(tilt),Math.cos(az)*Math.cos(tilt)).multiplyScalar(dist));cam.lookAt(target);
 rr.render(world,cam);rafId=requestAnimationFrame(frame)
}
function release(){
 cancelAnimationFrame(rafId);if(!world)return;
 scene.add(avatar);neckPivot.rotation.y=0;
 world.traverse(m=>{if(m.isInstancedMesh)m.dispose();if(m.geometry&&![cube,rock,cyl,orb].includes(m.geometry))m.geometry.dispose();if(m.material&&m.material!==mat)m.material.dispose();if(m.shadow)m.shadow.dispose()});world=null
}
function enter(i){
 if(box.hidden)resumeAfter=playing;if(!arrived)finishEntry();closeBubble();setPlaying(false);cancelFlight();release();
 if(!rr){
 rr=new T.WebGLRenderer({antialias:true});rr.setPixelRatio(Math.min(devicePixelRatio,1.55));rr.shadowMap.enabled=true;rr.shadowMap.type=T.PCFSoftShadowMap;rr.shadowMap.autoUpdate=false;
 box.prepend(rr.domElement);const surface=rr.domElement;
 surface.onpointerdown=e=>{surface.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY]};
 surface.onpointermove=e=>{if(!drag)return;az-=(e.clientX-drag[0])*.006;tilt=clamp(tilt+(e.clientY-drag[1])*.004,.07,1.31);drag=[e.clientX,e.clientY]};
 surface.onlostpointercapture=()=>drag=null;
 surface.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(e.deltaY*.001),.48,1.8)};
 surface.ondblclick=()=>enter(idx);
 }
 idx=i;clock=0;box.hidden=false;experience.inert=true;document.body.classList.add('closeup');
 const [ref,place,title,note,img]=spots[i];point=ref===null?personal[img]:sites[ref];
 el('small').textContent=place+'　 /　'+'轨迹 '+timeWithSeconds(point.time??point.t);el('h2').textContent=title;el('p').textContent=note;
 el('#scPhoto').hidden=true;el('#scRef').hidden=img==null;
 if(img!=null){el('img').src=personal[img].displayOriginal||personal[img].original;el('#scPhoto span').textContent=personal[img].name+' · '+timeWithSeconds(personal[img].t)}
 [...el('.scPick').children].forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
 build(i);rr.shadowMap.needsUpdate=true;hero.traverse(m=>{if(m.isMesh)m.receiveShadow=false});layout();prior=performance.now();frame(prior)
}
function leave(focus){
 release();box.hidden=true;document.body.classList.remove('closeup');experience.inert=false;
 if(focus){t=point.time??point.t;following=home=false;
 const [x,z]=point.center||[point.x,point.z];
 $('follow').setAttribute('aria-pressed','false');$('overview').setAttribute('aria-pressed','false');
 flyCamera({target:vec3(x,ground(x,z)+15,z),scale:12,theta:.38,phi:.88},780)}
 drawState(0);$(following?'detailBtn':'overview').focus({preventScroll:true});if(!focus&&resumeAfter)setPlaying(true)
}
$('detailBtn').onclick=()=>enter(following?nearest:idx);
el('.scBack').onclick=()=>leave(false);el('#scGeo').onclick=()=>leave(true);
el('#scRef').onclick=()=>el('#scPhoto').hidden=!el('#scPhoto').hidden;
el('#scPhoto').onclick=()=>el('#scPhoto').hidden=true;
el('#scPlay').onclick=()=>{active=!active;el('#scPlay').textContent=active?'暂停':'播放'};
window.addEventListener('resize',layout);
document.addEventListener('keydown',e=>{if(box.hidden)return;
 if(e.key==='Escape'){if(!el('#scPhoto').hidden)el('#scPhoto').hidden=true;else leave(false)}
 else if(e.key==='ArrowRight'||e.key==='ArrowLeft')enter((idx+(e.key==='ArrowRight'?1:spots.length-1))%spots.length)
});


}