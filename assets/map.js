'use strict';
(() => {
  const data = JSON.parse(document.getElementById('data').textContent);
  const historic = JSON.parse(document.getElementById('photos').textContent);
  const pace = JSON.parse(document.getElementById('pace-data').textContent);
  const paceTiers = [
    ['停留／缓动','#ff8b74','＜0.9'], ['慢走','#ffe087','0.9–＜3'], ['步行','#84e7c8','3–＜4.8'],
    ['快走','#a8b9ff','≥4.8'], ['无记录','#b1b6ac','']
  ];
  const $ = id => document.getElementById(id);
  const map = $('map');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const [W, D, nx, nz] = data.size;
  const extent = Math.max(W,D);
  const mapScale = extent / 4840;
  const visualScale = clamp(mapScale,.22,4);
  const [lon0, lat0] = data.center;
  const cosLat = Math.cos(lat0 * Math.PI / 180);
  const projection = d3.geoEquirectangular().center(data.center).translate([0, 0]).scale(111195 * 180 / Math.PI);
  function coordinate(lon, lat) {
    const [x, z] = projection([lon, lat]);
    return [x * cosLat, z];
  }
  function unpack(base64, Type) {
    return new Type(Uint8Array.from(atob(base64), character => character.charCodeAt(0)).buffer);
  }
  const dem = unpack(data.elevation, Int32Array);
  const raw = unpack(data.route, Int32Array);
  const exaggeration = 1.65;
  const elevation = (i, j) => dem[j * nx + i] * .1;
  function ground(x, z) {
    const u = clamp((x / W + .5) * (nx - 1), 0, nx - 1.00001);
    const v = clamp((z / D + .5) * (nz - 1), 0, nz - 1.00001);
    const a = Math.floor(u), b = Math.floor(v), p = u - a, q = v - b;
    return exaggeration * ((1-q) * ((1-p)*elevation(a,b) + p*elevation(a+1,b)) + q * ((1-p)*elevation(a,b+1) + p*elevation(a+1,b+1)));
  }
  const route = [];
  for (let k = 0; k < raw.length; k += 5) {
    const [x,z] = coordinate(lon0 + raw[k] * .000001, lat0 + raw[k+1] * .000001);
    route.push({x,z,h:raw[k+2]*.1,t:raw[k+3],distance:raw[k+4]});
  }
  const features = {};
  for (const [kind, coordinates, name] of data.features) {
    (features[kind] ||= []).push({points: coordinates.map(point => coordinate(...point)),name});
  }
  const breaks = new Set(data.breaks);
  const view = {theta:.67, phi:.85, scale:1.09, target:new THREE.Vector3(0,Math.max(data.cameraHeight,45*mapScale),0)};
  const camera = new THREE.OrthographicCamera();
  const scene = new THREE.Scene();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});
  } catch (error) {
    $('warning').textContent = '当前浏览器无法启动 3D 地图。请在支持 WebGL 的浏览器中打开。';
    throw error;
  }
  scene.background = new THREE.Color('#25372d');
  scene.fog = new THREE.Fog('#405448', 9600*mapScale, 17000*mapScale);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label','拖动旋转、滚轮缩放 3D 地图。键盘可用方向键旋转，加减键缩放。');
  map.prepend(canvas);
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    $('warning').textContent='3D 地图渲染已中断，请重新打开页面。';
    $('warning').hidden=false;
  });
  const hemisphere = new THREE.HemisphereLight(0xfff0d3, 0x6b8077, 1.55);
  const sun = new THREE.DirectionalLight(0xffe2b5, 2.1);
  sun.position.set(-4300,6100,-2700);
  scene.add(hemisphere, sun);
  let seed = 46727;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const sw=2040,sh=2868;
  const groundCanvas=document.createElement('canvas'), classification=document.createElement('canvas');
  groundCanvas.width=classification.width=sw;groundCanvas.height=classification.height=sh;
  const paint=groundCanvas.getContext('2d'), mask=classification.getContext('2d',{willReadFrequently:true});
  const px=x=>(x/W+.5)*sw, py=z=>(z/D+.5)*sh;
  const land={open:20,wood:67,grass:105,farm:143,tea:151,building:187,path:224,water:253};
  function drawPath(context,points,closed) {
    context.beginPath();
    for(const [i,[x,z]] of points.entries()){
      if(i)context.lineTo(px(x),py(z));
      else context.moveTo(px(x),py(z));
    }
    if(closed)context.closePath();
  }
  function gray(category){return 'rgb('+category+','+category+','+category+')';}
  mask.fillStyle=gray(land.open);mask.fillRect(0,0,sw,sh);
  for(const kind of ['wood','grass','farm','building','path','road','water','stream']){
    for(const {points,name} of features[kind]||[]){
      const width=kind==='stream'?((name)?5.4:2.1):kind==='road'?5:kind==='path'?2.7:0;
      drawPath(mask,points,!width);
      if(width){
        mask.lineWidth=width;
        mask.lineCap=mask.lineJoin='round';
        mask.strokeStyle=gray(kind==='stream'?land.water:land.path);
        mask.stroke();
      }else{
        mask.fillStyle=gray(land[kind]);mask.fill();
      }
    }
  }
  const pixels=mask.getImageData(0,0,sw,sh).data;
  function maskAt(x,z){
    if(Math.abs(x)>=W/2||Math.abs(z)>=D/2)return -1;
    return pixels[(Math.floor(py(z))*sw+Math.floor(px(x)))*4];
  }
  function hashNoise(x,z,seed){
    let n=Math.imul(x,374761393)+Math.imul(z,668265263)+seed;
    n=Math.imul(n^(n>>>13),1274126177);
    return ((n^(n>>>16))>>>0)/4294967295;
  }
  function field(x,z,scale,seed){
    const u=x/scale,v=z/scale;
    const a=Math.floor(u),b=Math.floor(v);
    let p=u-a,q=v-b;
    p=p*p*(3-2*p);q=q*q*(3-2*q);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(hashNoise(a,b,seed),hashNoise(a+1,b,seed),p),
      THREE.MathUtils.lerp(hashNoise(a,b+1,seed),hashNoise(a+1,b+1,seed),p),q);
  }
  const raster=paint.createImageData(sw,sh),rgb=raster.data;
  for(let v=0;v<sh;v++)for(let u=0;u<sw;u++){
    const x=(u/sw-.5)*W,z=(v/sh-.5)*D,i=(v*sw+u)*4,kind=pixels[i];
    const high=ground(x,z);
    const dx=(ground(x+17,z)-ground(x-17,z))/34,dz=(ground(x,z+17)-ground(x,z-17))/34;
    const slope=Math.hypot(dx,dz);
    const macro=field(x,z,183,77), patches=field(x,z,51,45), detail=field(x,z,12,36);
    const speck=hashNoise(u,v,31)-.5,grain=detail*13+speck*12;
    const shade=clamp(dx*17+dz*12,-26,26);
    let r=100,g=125,b=69;
    if(kind>=238){
      r=36+patches*10;g=108+patches*18;b=105+patches*18;
    }else if(kind>=206){
      r=151;g=131;b=98;
    }else if(kind>=167){
      r=152;g=142;b=112;
    }else if(kind>=127){
      r=80+macro*20;g=114+macro*29;b=56+macro*5;
    }else if(kind>=90){
      r=110+macro*21;g=135+macro*23;b=68+macro*11;
    }else if(kind>=47){
      const deep=patches*.60+macro*.40;
      r=53+deep*24;g=78+deep*34;b=46+deep*11;
      const ridge=clamp((slope-.64+patches*.18)*1.55,0,.78);
      r+=(104-r)*ridge;g+=(109-g)*ridge;b+=(97-b)*ridge;
    }else{
      const soil=clamp((macro+.4*patches-.56)*1.5,0,.66);
      r+=soil*43;g+=soil*11;b+=soil*23;
      const rock=clamp((slope-.63+patches*.16)*1.65,0,.88);
      r+=(114-r)*rock;g+=(116-g)*rock;b+=(103-b)*rock;
    }
    const contour=kind<90&&high>50&&high%44<1.0?-2.5:0;
    const micro=grain-6+shade+contour;
    rgb[i]=r+micro;rgb[i+1]=g+micro;rgb[i+2]=b+micro;rgb[i+3]=255;
  }
  paint.putImageData(raster,0,0);

  const teaSpots=[];
  for(const {points} of features.tea||[]){
    if(points.length<4)continue;
    const xs=points.map(p=>px(p[0])),zs=points.map(p=>py(p[1]));
    const left=Math.max(-60,Math.min(...xs)), right=Math.min(sw+60,Math.max(...xs));
    const top=Math.max(-60,Math.min(...zs)),bottom=Math.min(sh+60,Math.max(...zs));
    if(right<=left||bottom<=top)continue;
    const ySign=random()<.5?-1:1;
    const rowTilt=(random()*.27+.10)*ySign;
    const width=right-left, amplitude=Math.min(18,width*.11);
    const bend=random()*6.28;
    const xz=(x,y)=>[(x/sw-.5)*W,(y/sh-.5)*D];
    drawPath(paint,points,true);paint.save();paint.clip();
    for(let y=top-width*.38-amplitude;y<bottom+width*.39+amplitude;y+=5.0){
      const rowHeight=x=>y+(x-left)*rowTilt+amplitude*Math.sin((x-left)/Math.max(25,width)*2.2+bend);
      paint.beginPath();
      for(let x=left;x<=right+5;x+=4){
        const lineY=rowHeight(x);
        if(x===left)paint.moveTo(x,lineY);
        else paint.lineTo(x,lineY);
        if(x%12<4){
          const [gx,gz]=xz(x,lineY);
          if(maskAt(gx,gz)===land.tea&&random()>.41)teaSpots.push([gx,gz,rowTilt]);
        }
      }
      paint.strokeStyle='#283d237f';paint.lineWidth=3.5;paint.stroke();
      paint.strokeStyle='#a1b36883';paint.lineWidth=1.4;paint.stroke();
    }
    paint.restore();
  }
  for(const kind of ['path','road']){
    for(const {points} of features[kind]||[]){
      drawPath(paint,points,false);paint.lineJoin=paint.lineCap='round';
      paint.strokeStyle=kind==='road'?'#554e3ab0':'#57482f99';paint.lineWidth=kind==='road'?3.7:2.1;paint.stroke();
      paint.strokeStyle=kind==='road'?'#b6a58bdc':'#c3a978aa';paint.lineWidth=kind==='road'?2.25:1.1;paint.stroke();
    }
  }
  for(const {points} of features.water||[]){
    drawPath(paint,points,true);
    paint.strokeStyle='#517b627c';paint.lineWidth=3.6;paint.stroke();
    paint.strokeStyle='#a5c1a798';paint.lineWidth=1;paint.stroke();
    paint.save();paint.clip();
    const us=points.map(p=>px(p[0])), vs=points.map(p=>py(p[1]));
    const u0=Math.max(0,Math.min(...us)),v0=Math.max(0,Math.min(...vs)),u1=Math.min(sw,Math.max(...us)),v1=Math.min(sh,Math.max(...vs));
    if(u1>u0&&v1>v0){
      const shimmer=paint.createLinearGradient(u0,v0,u1,v1);
      shimmer.addColorStop(0,'#42686074');shimmer.addColorStop(.48,'#90c6af72');shimmer.addColorStop(1,'#163f3e99');
      paint.fillStyle=shimmer;paint.fillRect(u0,v0,u1-u0,v1-v0);
      for(let k=0;k<140;k++){
        const x=u0+random()*(u1-u0),y=v0+random()*(v1-v0);
        paint.beginPath();paint.moveTo(x,y);paint.quadraticCurveTo(x+2,y-1,x+3+random()*9,y);
        paint.strokeStyle=k%5===0?'#c9e5c46b':'#163d3d55';paint.lineWidth=.6;paint.stroke();
      }
    }
    paint.restore();
  }
  for(const {points,name} of features.stream||[]){
    drawPath(paint,points,false);
    const main=Boolean(name);paint.lineCap=paint.lineJoin='round';
    paint.strokeStyle='#5a644a';paint.lineWidth=main?7:2.5;paint.stroke();
    paint.strokeStyle=main?'#3d8b83':'#538b7b';paint.lineWidth=main?5.0:1.5;paint.stroke();
    paint.strokeStyle=main?'#8fc6b8':'#8db5a2';paint.lineWidth=main?1.55:.55;paint.stroke();
    if(!main)continue;
    for(let k=2;k<points.length;k+=4){
      const [x,z]=points[k],u=px(x),v=py(z);
      paint.fillStyle=k%3===0?'#d4e2bd':'#277571';
      paint.fillRect(u-.7,v-.7,1.4,1.4);
    }
  }
  const terrainTexture=new THREE.CanvasTexture(groundCanvas);
  terrainTexture.colorSpace=THREE.SRGBColorSpace;
  terrainTexture.anisotropy=Math.min(12,renderer.capabilities.getMaxAnisotropy());
  const terrainGeometry=new THREE.PlaneGeometry(W,D,nx-1,nz-1).rotateX(-Math.PI/2);
  const terrainPositions=terrainGeometry.attributes.position;
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++)terrainPositions.setY(j*nx+i,elevation(i,j)*exaggeration);
  terrainGeometry.computeVertexNormals();
  scene.add(new THREE.Mesh(terrainGeometry,new THREE.MeshStandardMaterial({map:terrainTexture,roughness:.93})));

  const border=[];
  for(let i=0;i<nx;i++)border.push([i,0]);
  for(let j=1;j<nz;j++)border.push([nx-1,j]);
  for(let i=nx-2;i>=0;i--)border.push([i,nz-1]);
  for(let j=nz-2;j>=0;j--)border.push([0,j]);
  const wallPositions=[],wallColors=[];
  const strata=['#66734c','#50583f','#424a38','#535244','#393d32','#292f28','#47483a'].map(x=>new THREE.Color(x));
  function wallPoint([i,j],layer){
    const x=(i/(nx-1)-.5)*W,z=(j/(nz-1)-.5)*D;
    const y=elevation(i,j)*exaggeration;
    const stagger=field(x,z,106,261)*13;
    const heights=[y, y*.85-12,y*.46-17,y*.17-33,-60-stagger,-91,-107];
    const bevel=layer===6?8:0;
    return [x*(1-bevel/(W/2)),heights[layer],z*(1-bevel/(D/2))];
  }
  function wallVertex(point,layer){
    const [x,y,z]=wallPoint(point,layer), color=strata[layer];
    const grain=.78+field(x+y*1.5,z,34,550)*.40;
    wallPositions.push(x,y,z);wallColors.push(color.r*grain,color.g*grain,color.b*grain);
  }
  for(let i=0;i<border.length-1;i++)for(let row=0;row<strata.length-1;row++){
    const a=border[i],b=border[i+1];
    wallVertex(a,row);wallVertex(b,row);wallVertex(b,row+1);
    wallVertex(a,row);wallVertex(b,row+1);wallVertex(a,row+1);
  }
  const sides=new THREE.BufferGeometry();
  sides.setAttribute('position',new THREE.Float32BufferAttribute(wallPositions,3));
  sides.setAttribute('color',new THREE.Float32BufferAttribute(wallColors,3));
  sides.computeVertexNormals();
  scene.add(new THREE.Mesh(sides,new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide})));

  const shadowCanvas=document.createElement('canvas');
  shadowCanvas.width=shadowCanvas.height=256;
  const shade=shadowCanvas.getContext('2d');
  const shadow=shade.createRadialGradient(128,128,20,128,128,128);
  shadow.addColorStop(0,'rgba(6,11,8,.90)');shadow.addColorStop(.54,'rgba(12,21,15,.60)');shadow.addColorStop(.86,'rgba(8,13,10,.16)');shadow.addColorStop(1,'rgba(4,12,7,0)');
  shade.fillStyle=shadow;shade.fillRect(0,0,256,256);
  const backdrop=new THREE.Mesh(new THREE.PlaneGeometry(W*2.55,D*2.25).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false}));
  backdrop.position.y=-114;scene.add(backdrop);

  const roundCanopy=new THREE.IcosahedronGeometry(1,0);
  const fineCanopy=new THREE.IcosahedronGeometry(1,1);
  const tier=new THREE.ConeGeometry(1,1,7);
  const limb=new THREE.CylinderGeometry(.68,1,1,6);
  const temp=new THREE.Object3D();
  function component(primitive,color,x,y,z,w,h,d,rx=0,ry=0,rz=0){return [primitive,color,x,y,z,w,h,d,rx,ry,rz];}
  function prefab(parts){
    const coordinates=[],normals=[],colors=[];
    const position=new THREE.Vector3(), normal=new THREE.Vector3(), tilt=new THREE.Matrix3();
    for(const [primitive,hex,x,y,z,w,h,d,rx,ry,rz] of parts){
      temp.position.set(x,y,z);temp.rotation.set(rx,ry,rz);temp.scale.set(w,h,d);temp.updateMatrix();
      tilt.getNormalMatrix(temp.matrix);
      const pos=primitive.attributes.position,norm=primitive.attributes.normal,index=primitive.index;
      const color=new THREE.Color(hex);
      for(let j=0;j<(index?index.count:pos.count);j++){
        const id=index?index.getX(j):j;
        position.fromBufferAttribute(pos,id).applyMatrix4(temp.matrix);
        normal.fromBufferAttribute(norm,id).applyMatrix3(tilt).normalize();
        coordinates.push(position.x,position.y,position.z);normals.push(normal.x,normal.y,normal.z);colors.push(color.r,color.g,color.b);
      }
    }
    const mesh=new THREE.BufferGeometry();
    mesh.setAttribute('position',new THREE.Float32BufferAttribute(coordinates,3));
    mesh.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    mesh.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    return mesh;
  }
  const palettes={
    maple:['#c84b34','#e17a3c','#ac3b2d','#e6934e'],
    ginkgo:['#d8a23d','#eec45e','#f4cf75','#c99035'],
    broadleaf:['#52764e','#648651','#446347','#759354'],
    conifer:['#3e654b','#52775a','#335040','#63906b'],
    shrub:['#6d884e','#8a9b4f','#587447','#8c9656'],
    tea:['#668b41','#83a64e','#476936','#93a957']
  };
  function treeModel(species,variant){
    const c=palettes[species], parts=[], shift=variant===1?.13:-.10;
    const leaf=(g,n,x,y,z,w,h,d,rx,ry,rz)=>parts.push(component(g,c[(n+variant)%c.length],x,y,z,w,h,d,rx,ry,rz));
    const trunk=(x,y,z,w,h,rz)=>parts.push(component(limb,'#695541',x,y,z,w,h,w,0,0,rz));
    if(species==='maple'){
      trunk(0,.33,0,.044,.68,0);trunk(.16,.56,0,.028,.43,-.56);trunk(-.17,.56,.01,.026,.40,.65);
      leaf(fineCanopy,0,0,.84,-.07,.32,.22,.31,0,.16,0);
      leaf(roundCanopy,1,-.28,.76,.04,.28,.17,.26,0,.21,.12);
      leaf(roundCanopy,2,.28,.77,.04,.31,.16,.27,0,.54,-.18);
      leaf(roundCanopy,3,shift,.92,.14,.28,.13,.22,0,.37,0);
    }else if(species==='ginkgo'){
      trunk(0,.38,0,.045,.76,-.04);
      leaf(roundCanopy,0,0,.65,0,.31,.20,.27);
      leaf(fineCanopy,1,.07,.87,0,.27,.37,.24,0,.3,-.16);
      leaf(roundCanopy,2,-.16,.89,.06,.19,.26,.18,0,.5,.23);
      leaf(roundCanopy,3,.14,1.12,-.02,.19,.24,.16,0,0,-.17);
    }else if(species==='broadleaf'){
      trunk(0,.37,0,.043,.76,.05);
      leaf(fineCanopy,0,shift,.83,0,.32,.32,.30);
      leaf(roundCanopy,1,-.20,.77,.07,.25,.26,.22,0,.7,0);
      leaf(roundCanopy,3,.24,.77,-.03,.21,.26,.23,0,.6,0);
    }else if(species==='conifer'){
      trunk(0,.31,0,.037,.63,0);
      leaf(tier,2,0,.62,0,.28,.46,.28,0,.24,0);
      leaf(tier,0,0,.80,0,.23,.46,.23,0,.04,0);
      leaf(tier,1,.01,.99,0,.17,.38,.17,0,.27,0);
    }else if(species==='shrub'){
      leaf(roundCanopy,0,-.21,.27,.02,.24,.22,.23);
      leaf(roundCanopy,1,.13,.30,-.09,.28,.29,.25);
      leaf(roundCanopy,2,.29,.21,.11,.23,.17,.21);
    }else{
      leaf(roundCanopy,0,-.23,.28,0,.29,.25,.34,0,.3,0);
      leaf(roundCanopy,1,.04,.32,0,.31,.27,.34,0,.2,0);
      leaf(roundCanopy,2,.26,.24,0,.28,.23,.34,0,.44,0);
    }
    return prefab(parts);
  }
  const plants={};
  for(const species of Object.keys(palettes))plants[species]=[[],[]];
  function plant(species,x,z,height,angle=random()*6.283){
    plants[species][random()>.5?1:0].push({x,z,height,angle,tone:.76+random()*.31});
  }
  const groveSpacing=Math.max(126,extent/45);
  for(let j=0;j<Math.ceil(D/groveSpacing);j++)for(let i=0;i<Math.ceil(W/groveSpacing);i++){
    const x=-W/2+(i+.13+random()*.73)*groveSpacing,z=-D/2+(j+.13+random()*.73)*groveSpacing;
    const kind=maskAt(x,z);
    const patch=field(x,z,220,743), detail=field(x,z,77,393);
    if((kind!==land.wood&&!(data.trip.suggestForest&&kind===land.open)) || patch*.64+detail*.36 < (kind===land.wood?.35:.69))continue;
    const radius=27+random()*61;
    const conifer=field(x,z,310,965)>.54;
    const count=8+Math.floor(patch*30);
    for(let k=0;k<count;k++){
      const a=random()*6.283,r=radius*Math.sqrt(random());
      const gx=x+Math.cos(a)*r,gz=z+Math.sin(a)*r*.82;
      const type=maskAt(gx,gz);
      if(type!==land.wood&&(type!==land.open||ground(gx,gz)<47))continue;
      const detailed=field(gx,gz,38,15);
      if(detailed<.23||random()<.11)continue;
      const species=k%6===0?'shrub':conifer?'conifer':'broadleaf';
      plant(species,gx,gz,species==='shrub'?8+random()*8:11+random()*16+(conifer?4:0));
    }
  }
  // Planting highlights indicate the autumn character of the area.
  const autumnGroves=data.trip.groves;
  for(const [lon,lat,radius,species,count] of autumnGroves){
    const [x,z]=coordinate(lon,lat);
    for(let k=0;k<count;k++){
      const a=random()*6.283,r=radius*Math.sqrt(random());
      const gx=x+Math.cos(a)*r,gz=z+Math.sin(a)*r;
      const type=maskAt(gx,gz);
      if(type<0||type>=land.building||(type===land.farm||type===land.tea)||ground(gx,gz)>210||field(gx,gz,31,108)<.25)continue;
      plant(k%7===0?'shrub':species,gx,gz,14+random()*18);
    }
  }
  for(const [x,z,angle] of teaSpots)plant('tea',x,z,5.3+random()*3.0,-angle+(random()-.5)*.18);
  const white=new THREE.Color(), plantMaterial=new THREE.MeshLambertMaterial({vertexColors:true,flatShading:true});
  function instancedPrefab(geometry,material,instances,apply){
    if(!instances.length)return;
    const mesh=new THREE.InstancedMesh(geometry,material,instances.length);
    instances.forEach((record,index)=>{
      apply(record,temp);
      temp.updateMatrix();mesh.setMatrixAt(index,temp.matrix);
      if('tone' in record)mesh.setColorAt(index,white.setRGB(record.tone,record.tone,record.tone));
    });
    mesh.computeBoundingSphere();scene.add(mesh);
  }
  for(const [species,versions] of Object.entries(plants))versions.forEach((group,i)=>{
    instancedPrefab(treeModel(species,i),plantMaterial,group,({x,z,height,angle},o)=>{
      o.position.set(x,ground(x,z)-.6,z);o.rotation.set(0,angle,0);
      height*=species==='tea'?1.08:species==='maple'||species==='ginkgo'?1.75:1.34;o.scale.set(height,height,height);
    });
  });
  roundCanopy.dispose();fineCanopy.dispose();tier.dispose();limb.dispose();

  const buildingData=[];
  for(const {points} of features.building||[]){
    const [ux,uz]=points[0];
    let angle=0,longest=0;
    for(let i=1;i<points.length;i++){
      const dx=points[i][0]-points[i-1][0],dz=points[i][1]-points[i-1][1];
      const span=dx*dx+dz*dz;
      if(span>longest){longest=span;angle=Math.atan2(dz,dx);}
    }
    const c=Math.cos(angle),s=Math.sin(angle);
    const axes=points.map(([x,z])=>[(x-ux)*c+(z-uz)*s,-(x-ux)*s+(z-uz)*c]);
    const a=axes.map(p=>p[0]),b=axes.map(p=>p[1]);
    const x0=Math.min(...a),x1=Math.max(...a),z0=Math.min(...b),z1=Math.max(...b);
    const w=x1-x0,d=z1-z0,x=ux+(x0+x1)*c/2-(z0+z1)*s/2,z=uz+(x0+x1)*s/2+(z0+z1)*c/2;
    if(Math.abs(x)>W/2-10||Math.abs(z)>D/2-10||w<4||d<4||w>88||d>62)continue;
    buildingData.push({x,z,w,d,angle,h:4.5+random()*4.8,tone:.75+random()*.25});
  }
  const box=new THREE.BoxGeometry(1,1,1);
  const roofShape=new THREE.Shape();
  roofShape.moveTo(-.56,0);roofShape.lineTo(.56,0);roofShape.lineTo(0,.56);roofShape.closePath();
  const roofGeometry=new THREE.ExtrudeGeometry(roofShape,{depth:1.13,bevelEnabled:false}).translate(0,0,-.565).rotateY(Math.PI/2);
  instancedPrefab(box,new THREE.MeshLambertMaterial({color:'#cfc3a5'}),buildingData,({x,z,w,d,angle,h},o)=>{
    o.position.set(x,ground(x,z)+h*.38,z);o.rotation.set(0,-angle,0);o.scale.set(w*.95,h,d*.94);
  });
  instancedPrefab(roofGeometry,new THREE.MeshLambertMaterial({color:'#4a514c'}),buildingData,({x,z,w,d,angle,h},o)=>{
    o.position.set(x,ground(x,z)+h*.88,z);o.rotation.set(0,-angle,0);o.scale.set(w,h*.98,d);
  });
  function paceTierAt(t) {
    let low=0,high=pace.intervals.length;
    while(low+1<high){
      const mid=(low+high)>>1;
      if(pace.intervals[mid][0]<=t) low=mid;
      else high=mid;
    }
    return pace.intervals[low][2];
  }
  const routeNormals=route.map((point,i)=>{
    let before=i,after=i;
    while(before>0&&i-before<16&&Math.hypot(route[before].x-point.x,route[before].z-point.z)<8)before--;
    while(after<route.length-1&&after-i<16&&Math.hypot(route[after].x-point.x,route[after].z-point.z)<8)after++;
    const dx=route[after].x-route[before].x,dz=route[after].z-route[before].z;
    const norm=Math.hypot(dx,dz)||1;
    return [dz/norm,-dx/norm];
  });
  function ribbon(width, offset, color, colorByPace=false) {
    width*=visualScale;offset*=visualScale;const values=[], colors=[],centerline=[];
    const palette=paceTiers.map(([,hex])=>new THREE.Color(hex));
    const edges=route.map((point,i)=>{
      const [nx,nz]=routeNormals[i],y=ground(point.x,point.z)+offset;
      const v=sign=>[point.x+sign*width*nx,y,point.z+sign*width*nz];
      return [v(1),v(-1)];
    });
    for(let i=0;i<route.length-1;i++){
      const a=route[i],b=route[i+1];
      const [a1,a2]=edges[i],[b1,b2]=edges[i+1];
      if(breaks.has(b.t)){for(let j=0;j<6;j++){values.push(...a1);centerline.push(...a1);if(colorByPace)colors.push(0,0,0)}continue}
      values.push(...a1,...a2,...b1,...b1,...a2,...b2);
      const a0=[a.x,a1[1],a.z],b0=[b.x,b1[1],b.z];
      centerline.push(...a0,...a0,...b0,...b0,...a0,...b0);
      if(colorByPace){
        const shade=palette[paceTierAt((a.t+b.t)*.5)];
        for(let j=0;j<6;j++)colors.push(shade.r,shade.g,shade.b);
      }
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(values,3));
    // Preserve the actual path; only the stroke width changes as the camera zooms.
    g.morphAttributes.position=[new THREE.Float32BufferAttribute(centerline,3)];
    if(colorByPace)g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color,vertexColors:colorByPace,side:THREE.DoubleSide}));
    scene.add(m);
    return m;
  }
  const routeEdge=ribbon(15.5,15,'#533824');
  const routeTrim=ribbon(12.3,15.38,'#fff2ca');
  const baseRibbon=ribbon(8.4,15.76,'#ffb94b');
  const walked=ribbon(8.4,16.15,'#fb7128');
  walked.geometry.setDrawRange(0,0);
  const paceEdge=ribbon(16,15,'#293128');
  const paceRibbon=ribbon(12.1,15.5,'#ffffff',true);
  const strokes=[routeEdge,routeTrim,baseRibbon,walked,paceEdge,paceRibbon];
  paceEdge.visible=paceRibbon.visible=false;
  const avatar = new THREE.Group();
  const voxelBody=new THREE.Group();
  const torso = new THREE.Group();
  avatar.add(voxelBody);voxelBody.add(torso);
  const block = new THREE.BoxGeometry(1,1,1).toNonIndexed();
  const voxelSurface = new THREE.MeshStandardMaterial({vertexColors:true,roughness:.86});
  const stacks = new Map();
  const pixel = .055;
  function voxel(group,color,x,y,z,w,h,d) {
    if(!stacks.has(group)) stacks.set(group,[]);
    const family=Object.entries(outfitColors).find(([,palette])=>palette.includes(color));
    if(family){
      const [key,palette]=family;
      if(outfit[key]===false)return;
      if(outfit[key]&&remap[key]){
        const base=new THREE.Color(palette[0]), tint=new THREE.Color(color);
        tint.setRGB(clamp(tint.r-base.r+remap[key].r,0,1),clamp(tint.g-base.g+remap[key].g,0,1),clamp(tint.b-base.b+remap[key].b,0,1));
        color='#'+tint.getHexString();
      }
    }
    if(outfit.hairLength==='short'&&y<21&&family?.[0]==='hair')return;
    if(outfit.pantsFit==='slim'&&family?.[0]==='pants'){x*=.86;w*=.86;}
    stacks.get(group).push({color,x,y,z,w,h,d});
  }
  function buildVoxelModel() {
    const p=block.attributes.position,n=block.attributes.normal,shade=new THREE.Color();
    for (const [group, voxels] of stacks) {
      const positions=[],normals=[],colors=[];
      for(const v of voxels){
        shade.set(v.color);
        for(let i=0;i<p.count;i++){
          positions.push((v.x+(p.getX(i)+.5)*v.w)*pixel,(v.y+(p.getY(i)+.5)*v.h)*pixel,(v.z+(p.getZ(i)+.5)*v.d)*pixel);
          normals.push(n.getX(i),n.getY(i),n.getZ(i));
          colors.push(shade.r,shade.g,shade.b);
        }
      }
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
      geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      group.add(new THREE.Mesh(geometry,voxelSurface));
    }
    block.dispose();
  }
  const hair='#493027',hairLight='#684939',skin='#edb18d',face='#f6c6a2',cap='#686b72',capTop='#85858a',brim='#4d5059';
  const jacket='#a93443',fold='#772936',seams='#c85058',oat='#c8ae88',oatShade='#ab926c',sole='#a69b90',shoe='#fff5e9';
  const outfit=data.trip.outfit;
  const outfitColors={
    jacket:[jacket,fold,seams,'#722b35','#b7474e','#8d333f','#c47572','#77323a','#8a3340'],
    pants:[oat,oatShade,'#d4bd95','#bda37e'],
    shoes:[shoe,sole,'#ded3c4','#f3e7d9','#d6cdc0','#e6dbce'],
    cap:[cap,capTop,brim,'#74737a','#77777f','#959099','#555760','#797880','#595b63','#717179','#b6ad9d','#d9cdb9'],
    bag:['#282b2d','#424548','#363a3e','#535658','#35383b','#4a4d50','#424043','#282c30'],
    hair:[hair,hairLight,'#402920','#513326','#5e3c2d','#704b38','#4f3429','#694735','#563728','#463026']
  };
  const remap=Object.fromEntries(Object.keys(outfitColors).filter(key=>typeof outfit[key]==='string').map(key=>[key,new THREE.Color(outfit[key])]));
  const neckPivot=new THREE.Group(), head=new THREE.Group();
  neckPivot.name='voxel-neck';neckPivot.position.y=20*pixel;
  head.position.y=-20*pixel;
  torso.add(neckPivot);neckPivot.add(head);
  const faceGroup=new THREE.Group();faceGroup.name='voxel-face';head.add(faceGroup);
  const facialLayers={};
  for(const label of ['eyes','blink','smile','laugh','surprise']){
    const layer=new THREE.Group();layer.name=label;
    layer.visible=label==='eyes'||label==='smile';
    faceGroup.add(layer);facialLayers[label]=layer;
  }

  // Layered shell and zipper, with the pack straps crossing over the shoulders.
  voxel(torso,'#722b35',-5.05,11.95,-3.15,10.1,1.10,7.2);
  voxel(torso,fold,-5.15,13.03,-3.25,10.3,1.15,7.4);
  voxel(torso,jacket,-4.85,14.06,-3.15,9.7,4.86,7.19);
  voxel(torso,'#b7474e',-4.18,18.89,-2.96,8.36,.91,6.71);
  voxel(torso,fold,-4.17,18.15,-4.02,8.34,2.22,2.60);
  voxel(torso,seams,-3.19,19.0,2.45,6.38,1.05,2.03);
  voxel(torso,'#8d333f',-.43,12.12,4.07,.86,7.06,.28);
  voxel(torso,'#c47572',-.12,12.24,4.37,.24,6.69,.13);
  voxel(torso,'#c6a588',-.34,17.58,4.52,.68,.77,.23);
  voxel(torso,skin,-1.59,19.81,-.55,3.18,1.94,3.19);
  for(const side of [-1,1]){
    const x=side*3.05;
    voxel(torso,seams,x-.64,13.80,4.08,1.28,2.56,.17);
    voxel(torso,'#77323a',x-.34,14.09,4.24,.61,1.95,.20);
    voxel(torso,'#c6a78e',x-.12,15.54,4.43,.38,.43,.19);
    for(let j=0;j<5;j++){
      const strapX=x-side*j*.12;
      voxel(torso,j%3===0?'#424043':'#282c30',strapX-.51,16.14+j*.67,4.07+j*.015,1.02,.69,.41);
    }
    voxel(torso,'#d8c4a4',side*1.42-.15,17.66,4.37,.30,1.73,.24);
    voxel(torso,'#cfaa83',side*1.42-.26,17.60,4.54,.52,.43,.24);
  }

  // Stepped facial silhouette, framed by layered fringe and shoulder-length hair.
  voxel(head,hair,-5.18,21.08,-4.28,10.36,5.69,5.57);
  voxel(head,'#402920',-4.71,18.65,-5.44,9.42,3.82,3.81);
  voxel(head,'#513326',-3.95,16.82,-5.31,7.90,2.18,2.48);
  voxel(head,skin,-4.16,21.54,.12,8.32,4.44,4.99);
  voxel(head,face,-3.69,21.49,3.24,7.38,4.28,1.94);
  voxel(head,face,-2.88,20.61,2.61,5.76,.94,2.58);
  voxel(head,'#ffd1ac',-2.81,21.52,5.18,5.62,3.74,.14);
  voxel(head,'#e8a583',-.39,22.84,5.35,.86,.55,.32);
  voxel(head,'#f7b294',-.28,23.15,5.57,.63,.25,.17);
  for(const side of [-1,1]){
    const x=side*3.95;
    voxel(head,'#e9a584',x-.46,22.34,2.68,.92,1.26,1.60);
    voxel(head,'#f2bc99',x-.31,22.61,4.27,.62,.72,.23);
    for(let j=0;j<6;j++){
      const offset=j*.12;
      const leadingX=side*(4.30+offset);
      voxel(head,j%3===0?hairLight:hair,leadingX-.79,17.0+j*1.23,-1.87+offset,1.58,1.45,4.02);
      voxel(head,j%2===0?'#5e3c2d':'#704b38',leadingX-.41,17.28+j*1.21,2.02+offset,.83,1.23,.38);
      const rearX=side*(3.06+offset);
      voxel(head,j%2===0?'#4f3429':'#694735',rearX-.46,16.72+j*1.18,-5.33,.94,1.3,.55);
    }
    voxel(head,'#ee947c',side*2.48-.64,22.08,5.33,1.28,.57,.17);
    voxel(head,'#f6a286',side*2.50-.38,21.98,5.51,.76,.34,.081);
  }
  for(let j=0;j<5;j++){
    voxel(head,j%2===0?hairLight:'#563728',-4.59+j*.51,23.8+j*.47,4.63+j*.10,1.32,1.34,.78);
    voxel(head,'#463026',3.08+j*.18,24.06+j*.40,4.30,.66,.76,.71);
  }
  const eyeColor='#301f1e';
  for(const x of [-2.04,1.13]){
    voxel(head,'#51332b',x-.13,24.76,5.37,1.25,.36,.22);
    voxel(facialLayers.eyes,eyeColor,x,22.99,5.44,.96,1.58,.20);
    voxel(facialLayers.eyes,'#fcdeb5',x+.17,24.07,5.65,.25,.24,.075);
    voxel(facialLayers.blink,eyeColor,x-.07,23.55,5.47,1.15,.25,.18);
    voxel(facialLayers.blink,eyeColor,x+.05,23.76,5.47,.90,.17,.18);
  }
  voxel(facialLayers.smile,'#a14a45',-.69,21.75,5.36,1.38,.28,.16);
  for(const x of [-.79,.59])voxel(facialLayers.smile,'#a14a45',x,21.96,5.36,.25,.22,.16);
  voxel(facialLayers.laugh,'#793538',-.92,21.63,5.35,1.84,.73,.20);
  voxel(facialLayers.laugh,'#fff0ce',-.68,22.09,5.56,1.36,.23,.08);
  voxel(facialLayers.laugh,'#e8857c',-.52,21.64,5.56,1.04,.27,.08);
  voxel(facialLayers.surprise,'#8d423f',-.43,21.68,5.35,.86,.66,.19);
  voxel(facialLayers.surprise,'#e18373',-.24,21.73,5.55,.48,.19,.09);

  // Staggered cap panels and the curved, pixel-stepped visor.
  for(const [y,w,d,z,color] of [
    [25.62,10.8,9.62,-4.46,brim],[26.14,10.54,9.32,-4.31,cap],
    [27.08,10.03,8.75,-4.11,cap],[28.08,9.21,8.22,-3.89,'#74737a'],
    [29.03,7.92,7.20,-3.43,capTop],[29.71,5.86,6.37,-3.04,'#77777f']
  ])voxel(head,color,-w*.5,y,z,w,y===26.14?.99:.94,d);
  voxel(head,'#959099',-.43,30.45,-.07,.86,.26,.85);
  for(const side of [-1,1]){
    for(let j=0;j<5;j++)voxel(head,j%2===0?'#555760':'#797880',side*(3.22+j*.31)-.24,29.45-j*.68,-1.54+j*.36,.48,.58,1.25);
  }
  for(const [y,w,d,z,color] of [[25.49,10.38,2.05,4.46,brim],[25.52,9.65,1.38,6.36,'#595b63'],[25.69,7.93,1.05,7.53,'#717179']]){
    voxel(head,color,-w*.5,y,z,w,.47,d);
  }
  voxel(head,'#b6ad9d',-1.59,27.01,4.92,3.18,1.18,.38);
  voxel(head,'#d9cdb9',-1.41,27.20,5.31,2.82,.75,.09);

  voxel(torso,'#282b2d',-4.17,12.94,-7.54,8.34,6.14,4.45);
  voxel(torso,'#424548',-3.68,18.69,-7.14,7.36,1.04,3.88);
  voxel(torso,'#363a3e',-3.22,13.35,-8.31,6.44,3.41,1.41);
  voxel(torso,'#535658',-2.77,15.89,-8.34,5.54,.39,.23);
  for(const x of [-4.59,3.19]){
    voxel(torso,'#35383b',x,13.18,-7.18,1.42,2.64,2.80);
    voxel(torso,'#4a4d50',x,15.66,-7.20,1.42,.42,2.66);
  }
  const arms=[],forearms=[],legs=[];
  for(const side of [-1,1]){
    const arm=new THREE.Group();
    arm.position.set(side*5.27*pixel,18.62*pixel,0);
    voxelBody.add(arm);
    voxel(arm,jacket,-1.51,-4.50,-1.98,3.02,4.95,4.15);
    voxel(arm,seams,-1.33,-3.95,2.17,2.66,3.83,.25);
    const forearm=new THREE.Group();
    forearm.position.y=-4.24*pixel;arm.add(forearm);
    voxel(forearm,fold,-1.59,-2.54,-.89,3.18,2.57,3.75);
    voxel(forearm,jacket,-1.41,-1.96,2.86,2.82,1.79,.29);
    voxel(forearm,'#8a3340',-1.39,-2.75,-.68,2.78,.44,3.59);
    voxel(forearm,skin,-1.08,-3.70,.22,2.16,1.17,2.56);
    voxel(forearm,'#f5c29e',-.87,-3.42,2.66,1.74,.70,.26);
    voxel(forearm,'#df9a78',side*.83-.34,-3.49,2.60,.68,.73,.44);
    arms.push(arm);forearms.push(forearm);
    const leg=new THREE.Group();
    leg.position.set(side*2.21*pixel,13*pixel,0);
    voxelBody.add(leg);
    voxel(leg,oatShade,-2.00,-5.93,-2.79,4,6.13,5.51);
    voxel(leg,oat,-1.83,-5.87,-2.52,3.66,5.96,5.28);
    const shin=new THREE.Group();
    shin.position.y=-5.80*pixel;leg.add(shin);
    voxel(shin,oat,-2.04,-4.74,-2.72,4.08,4.86,5.44);
    for(const part of [leg,shin])for(let k=0;k<5;k++){
      const y=part===leg?-5.84:-4.48;
      voxel(part,k%2===0?'#d4bd95':'#bda37e',-1.70+k*.73,y,2.75,.26,part===leg?5.87:4.45,.16);
    }
    voxel(shin,'#b39c77',-2.10,-5.12,-2.72,4.20,.64,5.47);
    voxel(shin,'#ceb792',-2.13,-4.88,2.71,4.26,.37,.28);
    voxel(shin,sole,-2.12,-7.20,-2.83,4.24,.57,7.11);
    voxel(shin,shoe,-2.02,-6.69,-2.80,4.04,.79,7.04);
    voxel(shin,'#eee6db',-1.91,-5.97,-2.66,3.82,.72,5.90);
    voxel(shin,'#fffdf3',-1.53,-5.40,-1.99,3.06,.50,4.31);
    for(let j=0;j<3;j++)voxel(shin,'#e0dbcb',-1.29,-5.43,.86+j*.39,2.58,.25,.18);
    legs.push({leg,shin});
  }
  buildVoxelModel();
  function attachFace(group){
    return Object.fromEntries(group.children.map(layer=>[layer.name,layer]));
  }
  function setFace(parts,expression,blink=false){
    parts.eyes.visible=!blink;parts.blink.visible=blink;
    for(const name of ['smile','laugh','surprise'])parts[name].visible=name===expression;
  }
  const cameraProp=new THREE.Group();
  cameraProp.position.set(0,1.31,.435);
  const accessoryBox=new THREE.BoxGeometry(1,1,1);
  function accessory(parent,geometry,color,x,y,z,sx,sy,sz){
    const part=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color,roughness:.86}));
    part.position.set(x,y,z);part.scale.set(sx,sy,sz);parent.add(part);
    return part;
  }
  accessory(cameraProp,accessoryBox,'#34393c',0,0,0,.230,.148,.072);
  accessory(cameraProp,accessoryBox,'#575b62',-.052,.058,-.010,.09,.059,.065);
  const lens=new THREE.CylinderGeometry(1,1,1,12).rotateX(Math.PI/2);
  accessory(cameraProp,lens,'#1e2630',.011,-.009,.049,.066,.066,.064);
  accessory(cameraProp,lens,'#6e9eab',.011,-.009,.084,.048,.048,.018);
  accessory(cameraProp,accessoryBox,'#fbf0db',.074,.038,.04,.032,.025,.008);
  const photoGlint=new THREE.Mesh(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:'#fff4d0',transparent:true,depthWrite:false}));
  photoGlint.position.set(.026,.08,.17);photoGlint.visible=false;
  cameraProp.add(photoGlint);cameraProp.visible=false;avatar.add(cameraProp);
  const restStone=new THREE.Mesh(new THREE.IcosahedronGeometry(1,1), new THREE.MeshStandardMaterial({color:'#838376',roughness:1,flatShading:true}));
  restStone.position.set(0,.145,-.07);restStone.scale.set(.36,.20,.28);restStone.visible=false;avatar.add(restStone);
  function poseWalker(step,sit,photo,flash){
    const body=voxelBody;
    body.position.y=-.33*sit;
    torso.rotation.x=.15*sit-.075*photo;
    neckPivot.rotation.z=.046*sit;
    setFace(facialLayers,photo>.65?'surprise':'smile',playing&&t%397<.09);
    legs.forEach(({leg,shin},i)=>{
      const side=i===0?-1:1;
      const stride=step*-side;
      leg.rotation.x=THREE.MathUtils.lerp(stride,-1.53,sit);
      leg.rotation.z=side*.055*sit;
      shin.rotation.x=THREE.MathUtils.lerp(Math.max(0,-stride)*.75,1.57,sit);
      arms[i].rotation.x=THREE.MathUtils.lerp(-stride*.75-.32*sit,-1.66,photo);
      arms[i].rotation.z=side*(.04+.10*sit-.21*photo);
      forearms[i].rotation.x=-.35*sit-.88*photo;
    });
    restStone.visible=sit>.62;
    cameraProp.visible=photo>.47;
    cameraProp.position.y=1.31-.33*sit;
    cameraProp.position.z=.28+photo*.155;
    cameraProp.rotation.x=.20*(1-photo);
    photoGlint.visible=flash>.04&&photo>.80;
    photoGlint.material.opacity=flash;
    photoGlint.scale.setScalar(.12+.10*(1-flash));
  }
  scene.add(avatar);
  const halo=new THREE.Mesh(new THREE.RingGeometry(1,1.085,38).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#fff0c5',transparent:true,opacity:.77,side:THREE.DoubleSide,depthWrite:false}));
  scene.add(halo);
  function lowerBound(t) {
    let a=0,b=route.length-1;
    while(b-a>1){const m=(a+b)>>1;if(route[m].t>t)b=m;else a=m;}
    return a;
  }
  function atTime(t) {
    const i=lowerBound(t), a=route[i], b=route[i+1];
    const f=breaks.has(b.t)&&t<b.t?0:clamp((t-a.t)/(b.t-a.t),0,1);
    return {i,x:a.x+(b.x-a.x)*f,z:a.z+(b.z-a.z)*f,h:a.h+(b.h-a.h)*f,dist:a.distance+(b.distance-a.distance)*f};
  }
  function nearRoute(x,z) {
    let best={distance:Infinity,t:0};
    for(let i=0;i<route.length-1;i++){
      const a=route[i],b=route[i+1],dx=b.x-a.x,dz=b.z-a.z;
      if(breaks.has(b.t))continue;
      const f=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
      const distance=Math.hypot(x-a.x-f*dx,z-a.z-f*dz);
      if(distance<best.distance) best={distance,t:a.t+f*(b.t-a.t)};
    }
    return best;
  }
  const personal=JSON.parse(document.getElementById('personal-photos').textContent);
  const videos=JSON.parse(document.getElementById('personal-videos').textContent);
  for(const photo of [...personal,...videos])photo.personal=true;
  const personalMedia=[...personal,...videos].sort((a,b)=>a.time-b.time);
  const photos=[...personalMedia,...historic];
  const markers=[];
  const bubble=$('bubble');
  const stops=$('stops');
  const moving=$('play'), seek=$('seek'), speed=$('speed');
  seek.max=data.duration;
  
  const formatTime=new Intl.DateTimeFormat('zh-CN',{timeZone:data.trip.timezone,hour12:false,hour:'2-digit',minute:'2-digit'});
  const exactTime = new Intl.DateTimeFormat('zh-CN',{timeZone:data.trip.timezone,hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const mapDate=timestamp=>new Date((timestamp+data.trip.offset*60)*1000);
  const timeText=t=>formatTime.format(mapDate(data.start+t));
  const timeWithSeconds=t=>exactTime.format(mapDate(data.start+t));
  const highest=route.reduce((peak,p)=>p.h>peak.h?p:peak);
  $('totalDistance').firstChild.data=(data.distance/1000).toFixed(2);

  $('highest').firstChild.data=String(Math.round(highest.h));
  let t=0, playing=false, following=false, paceMode=false, activePause=-1, hoverStop, selectedPhoto, hoverTimer;
  let personalLayer=true;
  const visiblePhotos=()=>personalLayer ? personalMedia : historic;
  const pauseMarkers=[];
  const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
  let photoMotion, originalRequest=0;
  const bubbleImage=bubble.querySelector('img');
  const bubbleTitle=bubble.querySelector('strong');
  const previewVideo=$('previewVideo'), originalVideo=$('originalVideo');
  const stopVideo=video=>{
    video.pause();
    if(video.hasAttribute('src')){video.removeAttribute('src');video.load();}
  };
  const playPreview=()=>previewVideo.play().catch(()=>{});
  const viewer=$('photoViewer'), originalImage=$('originalImage'), imageState=$('originalState'), originalDownload=$('originalDownload');
  const memoryLink=$('memoryLink'), storageKey='hike-viewed-memories-'+data.trip.key;
  const memoryKey=photo=>photo.id||photo.source||photo.name;
  let saved=[];
  try {
    const value=JSON.parse(localStorage.getItem(storageKey)||'[]');
    if(Array.isArray(value))saved=value.filter(key=>typeof key==='string');
  }catch{}
  const reviewed=new Set(saved);
  let reviewTimer=0, showingOriginal;
  function refreshMemoryState(photo){
    if(!photo)return;
    const active=showingOriginal===photo||(hoverStop===photo&&!bubble.hidden);
    const state=active?'showing':photo.near||hoverStop===photo?'near':reviewed.has(memoryKey(photo))?'viewed':'unvisited';
    if(photo.pin.dataset.state!==state)photo.pin.dataset.state=state;
  }
  function markReviewed(photo){
    const key=memoryKey(photo);
    if(reviewed.has(key))return;
    reviewed.add(key);
    try{localStorage.setItem(storageKey,JSON.stringify([...reviewed]));}catch{}
    refreshMemoryState(photo);
  }
  function selectStop(photo) {
    if(selectedPhoto===photo)return;
    selectedPhoto=photo;
    for(const stop of photos){
      stop.pin.setAttribute('aria-pressed',String(stop===photo));
      stop.row.setAttribute('aria-pressed',String(stop===photo));
    }
    if(photo&&!$('gallery').hidden){
      const left=photo.item.offsetLeft-stops.offsetLeft;
      const right=left+photo.item.offsetWidth;
      if(left<stops.scrollLeft||right>stops.scrollLeft+stops.clientWidth)
        stops.scrollTo({left:left+(photo.item.offsetWidth-stops.clientWidth)/2,behavior:motionPreference.matches?'instant':'smooth'});
    }
  }
  function openPhoto(photo) {
    if(!arrived)finishEntry();
    closeBubble();
    const previous=showingOriginal;
    showingOriginal=photo;
    refreshMemoryState(previous);
    markReviewed(photo);
    refreshMemoryState(photo);
    selectStop(photo);
    t=photo.t;
    setPlaying(false);
    drawState(0);
    const list=visiblePhotos(),i=list.indexOf(photo);
    $('originalTitle').textContent=photo.name;
    $('originalMeta').textContent=photo.personal ? (photo.capture == null?'拍摄时间未知':exactTime.format(mapDate(photo.capture)))+' · '+photo.filename+' · '+photo.width+' × '+photo.height+(photo.video?' · '+photo.duration.toFixed(1)+' 秒':'') : photo.author+' · '+photo.year+' 实拍';
    $('photoCounter').textContent=(i+1)+' / '+list.length;
    $('previousPhoto').disabled=i===0;
    $('nextPhoto').disabled=i===list.length-1;
    originalDownload.hidden=!photo.original;
    $('historicSource').hidden=Boolean(photo.personal);
    if(photo.source)$('historicSource').href=photo.source;
    if(photo.original){
      originalDownload.textContent=photo.video?'保存原视频':'保存原图';
      originalDownload.href=photo.original;
      originalDownload.download=photo.filename;
    }
    originalVideo.onerror=null;
    originalVideo.onloadeddata=null;
    stopVideo(originalVideo);
    originalVideo.hidden=!photo.video;
    originalImage.hidden=Boolean(photo.video);
    if(photo.video){
      const request=++originalRequest;
      originalVideo.poster=photo.image;
      originalVideo.setAttribute('aria-label',photo.name+'原视频');
      imageState.hidden=false;
      imageState.textContent='正在读取视频…';
      originalVideo.onloadeddata=()=>{if(request===originalRequest)imageState.hidden=true;};
      originalVideo.onerror=()=>{
        if(request===originalRequest)imageState.textContent='此浏览器无法播放。可以使用「保存原视频」打开原始 MOV。';
      };
      originalVideo.src=photo.playback;
      if(!viewer.open)viewer.showModal();
      originalVideo.play().catch(()=>{});
      return;
    }
    originalImage.alt=photo.name;
    originalImage.src=photo.image;
    imageState.hidden=!photo.original;
    imageState.textContent='正在读取原图…';
    const request=++originalRequest;
    if(photo.original){
      const full=new Image();
      full.src=photo.original;
      full.decode().then(()=>{
        if(request!==originalRequest)return;
        originalImage.src=photo.original;
        imageState.hidden=true;
      }).catch(()=>{
        if(request!==originalRequest)return;
        imageState.textContent='原图无法读取。请确认「沿途原图」文件夹与地图在同一目录。';
      });
    }
    if(!viewer.open)viewer.showModal();
  }
  function navigatePhoto(step) {
    const list=visiblePhotos();
    const next=list[list.indexOf(selectedPhoto)+step];
    if(next)openPhoto(next);
  }
  $('previousPhoto').addEventListener('click',()=>navigatePhoto(-1));
  $('nextPhoto').addEventListener('click',()=>navigatePhoto(1));
  viewer.addEventListener('close',()=>{
    const previous=showingOriginal;
    showingOriginal=undefined;
    refreshMemoryState(previous);
    originalRequest++;
    originalVideo.onerror=originalVideo.onloadeddata=null;
    stopVideo(originalVideo);
  });
  viewer.addEventListener('keydown',event=>{
    if(event.target===originalVideo)return;
    if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
    event.preventDefault();
    navigatePhoto(event.key==='ArrowLeft'?-1:1);
  });
  viewer.addEventListener('click',event=>{
    if(event.target!==viewer)return;
    const box=viewer.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)viewer.close();
  });
  function armMemoryReview(photo){
    if(!photo||reviewed.has(memoryKey(photo))||reviewTimer)return;
    const ready=photo.video?previewVideo.readyState>=2:bubbleImage.complete&&bubbleImage.naturalWidth;
    if(!ready||bubble.hidden)return;
    reviewTimer=setTimeout(()=>{
      reviewTimer=0;
      if(hoverStop===photo&&!bubble.hidden)markReviewed(photo);
    },850);
  }
  function showBubble(photo) {
    if(viewer.open||pure)return;
    clearTimeout(hoverTimer);
    if(hoverStop===photo&&!bubble.hidden){
      if(photo.video)playPreview();
      return;
    }
    const old=hoverStop;
    clearTimeout(reviewTimer);reviewTimer=0;
    hoverStop=photo;
    refreshMemoryState(old);
    stopVideo(previewVideo);
    previewVideo.hidden=!photo.video;
    bubbleImage.hidden=Boolean(photo.video);
    if(photo.video){
      previewVideo.muted=true;
      previewVideo.poster=photo.image;
      previewVideo.src=photo.preview;
    }else{
      bubbleImage.src=photo.image;
    }
    bubbleTitle.textContent=photo.name;
    $('bubbleTime').textContent=photo.personal?(photo.capture == null?'拍摄时间未知':exactTime.format(mapDate(photo.capture))):photo.year;
    bubble.setAttribute('aria-label',photo.name+(photo.video?'，查看原视频':photo.personal?'，查看原图':'，查看照片'));
    bubble.removeAttribute('data-closing');
    photoMotion?.cancel();
    bubble.hidden=false;
    positionBubble();
    drawChart();
    if(!bubble.hidden){
      refreshMemoryState(photo);
      if(photo.video)playPreview();
      else armMemoryReview(photo);
      if(!motionPreference.matches){
        const dx=Math.sign(photo.screenX-(parseFloat(bubble.style.left)+bubble.offsetWidth/2))*9;
        const dy=Math.sign(photo.screenY-(parseFloat(bubble.style.top)+bubble.offsetHeight/2))*7;
        photoMotion=bubble.animate([
          {opacity:0,transform:'translate('+dx+'px,'+dy+'px) scale(.94)'},
          {opacity:1,transform:'translate(0,0) scale(1)'}
        ],{duration:285,easing:'cubic-bezier(.19,1,.33,1)'});
        memoryLink.animate([{opacity:0},{opacity:1}],{duration:230,easing:'ease-out'});
      }
    }
  }
  function closeBubble() {
    clearTimeout(hoverTimer);
    clearTimeout(reviewTimer);reviewTimer=0;
    const old=hoverStop;
    hoverStop=undefined;
    if(old)drawChart();
    refreshMemoryState(old);
    stopVideo(previewVideo);
    memoryLink.hidden=true;
    photoMotion?.cancel();
    if(bubble.hidden||motionPreference.matches){bubble.hidden=true;return;}
    bubble.setAttribute('data-closing','');
    photoMotion=bubble.animate(
      [{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.98)'}],
      {duration:130,easing:'ease-out',fill:'forwards'});
    photoMotion.onfinish=()=>{if(!hoverStop)bubble.hidden=true;};
  }
  function queueBubbleClose() {
    clearTimeout(hoverTimer);
    clearTimeout(reviewTimer);reviewTimer=0;
    previewVideo.pause();
    hoverTimer=setTimeout(closeBubble,hoverStop?.video?300:400);
  }
  function retainBubble() {
    clearTimeout(hoverTimer);
    if(hoverStop?.video&&!bubble.hidden)playPreview();
    else armMemoryReview(hoverStop);
  }
  const obstructions=[document.querySelector('.place'),document.querySelector('.actions'),$('pacePanel'),$('showPace'),document.querySelector('.map-nav')];
  function positionBubble(){
    if(!hoverStop)return;
    const photo=hoverStop;
    const isGalleryPhoto=!$('gallery').hidden&&(photo.row.matches(':hover')||photo.row===document.activeElement);
    if((photo.pin.hidden&&!isGalleryPhoto)||!Number.isFinite(photo.screenX)){
      bubble.hidden=memoryLink.hidden=true;
      clearTimeout(reviewTimer);reviewTimer=0;
      refreshMemoryState(photo);
      previewVideo.pause();
      return;
    }
    const reappeared=bubble.hidden;
    bubble.hidden=false;
    const mapRect=map.getBoundingClientRect(), dockTop=$('dock').getBoundingClientRect().top-mapRect.top;
    const width=mapRect.width, height=Math.max(40,Math.min(mapRect.height,dockTop-7));
    const ratio=photo.video?16/9:clamp(photo.width/photo.height||4/3,.67,1.8);
    const w=Math.min(ratio<1?223:316,width*.57,Math.max(32,height-23)*ratio);
    const h=w/ratio;
    bubble.style.setProperty('--memory-width',w+'px');
    bubble.style.setProperty('--memory-ratio',String(ratio));
    const x=photo.pin.hidden?clamp(photo.row.getBoundingClientRect().left+photo.row.offsetWidth/2,16,width-16):photo.screenX;
    const y=photo.pin.hidden?height:photo.screenY,margin=10;
    const clearance=width<600?29:photo.video?50:66;
    const avoid=obstructions.filter(node=>!node.hidden).map(node=>{
      const bounds=node.getBoundingClientRect();
      return {left:bounds.left-mapRect.left,right:bounds.right-mapRect.left,top:bounds.top-mapRect.top,bottom:bounds.bottom-mapRect.top};
    });
    const people=visiblePhotos().filter(item=>item!==photo&&!item.pin.hidden).map(item=>[item.screenX,item.screenY]);
    const raw=[
      [x-w-clearance,y-h*.46], [x+clearance,y-h*.46],
      [x-w*.50,y-h-clearance], [x-w*.50,y+clearance],
      [x-w-clearance,y-h*.86], [x+clearance,y-h*.86],
      [x-w-clearance,y-h*.15], [x+clearance,y-h*.15]
    ];
    const ranked=raw.map(([left,top],index)=>{
      const l=clamp(left,margin,Math.max(margin,width-w-margin));
      const t=clamp(top,margin,Math.max(margin,height-h-margin));
      const overlap=avoid.reduce((total,box)=>total+Math.max(0,Math.min(l+w,box.right)-Math.max(l,box.left))*Math.max(0,Math.min(t+h,box.bottom)-Math.max(t,box.top)),0);
      const occlusion=people.filter(([px,py])=>px>=l-8&&px<=l+w+8&&py>=t-8&&py<=t+h+8).length;
      const fillsAnchor=x>=l-8&&x<=l+w+8&&y>=t-8&&y<=t+h+8;
      const sidePreference=(index===0&&x<width*.52)||(index===1&&x>=width*.52)?-7:0;
      return {l,t,score:overlap*.035+occlusion*48+(fillsAnchor?800:0)+Math.hypot(l-left,t-top)*1.65+index*2+sidePreference};
    }).sort((a,b)=>a.score-b.score);
    const {l,t}=ranked[0];
    const edgeX=clamp(x,l,l+w),edgeY=clamp(y,t,t+h);
    const dx=edgeX-x,dy=edgeY-y,dist=Math.hypot(dx,dy);
    const skip=6;
    bubble.style.left=l+'px';bubble.style.top=t+'px';
    bubble.style.setProperty('--memory-origin',((edgeX-l)/w*100)+'% '+((edgeY-t)/h*100)+'%');
    memoryLink.hidden=dist<7;
    if(!memoryLink.hidden){
      memoryLink.style.left=(x+dx/dist*skip)+'px';
      memoryLink.style.top=(y+dy/dist*skip)+'px';
      memoryLink.style.width=Math.max(0,dist-skip)+'px';
      memoryLink.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
    }
    if(reappeared){
      refreshMemoryState(photo);
      if(photo.video)playPreview();
      else armMemoryReview(photo);
    }
  }
  bubbleImage.addEventListener('load',()=>{if(!hoverStop?.video)armMemoryReview(hoverStop);});
  previewVideo.addEventListener('playing',()=>{if(hoverStop?.video)armMemoryReview(hoverStop);});
  bubble.addEventListener('pointerenter',retainBubble);
  bubble.addEventListener('pointerleave',queueBubbleClose);
  bubble.addEventListener('focus',retainBubble);
  bubble.addEventListener('blur',queueBubbleClose);
  bubble.addEventListener('keydown',event=>{if(event.key==='Escape')closeBubble();});
  bubble.addEventListener('click',()=>{if(hoverStop)openPhoto(hoverStop);});
  for(const photo of photos){
    [photo.x,photo.z]=coordinate(...photo.geo);
    Object.assign(photo,nearRoute(photo.x,photo.z));
    // Geotags place the pin. Capture time identifies the right pass along overlapping paths.
    if(photo.personal)photo.t=clamp(photo.time,0,data.duration);
  }
  historic.sort((a,b)=>a.t-b.t);
  for(const list of [personalMedia,historic]){
    list.forEach(photo=>{
      const pin=document.createElement('button');
      pin.type='button';pin.className='pin memory-pin';
      pin.setAttribute('aria-label',photo.name+(photo.video?'，查看原视频':photo.personal?'，查看原图':'，查看照片'));
      $('pins').append(pin);photo.pin=pin;
      markers.push({node:pin,x:photo.x,z:photo.z,offset:27,photo});
      refreshMemoryState(photo);
      const li=document.createElement('li');photo.item=li;
      const row=document.createElement('button');row.type='button';photo.row=row;
      const title=document.createElement('span');title.className='photo-name';title.textContent=photo.name;
      const time=document.createElement('time');time.textContent=photo.capture==null?'轨迹 '+timeText(photo.t):formatTime.format(mapDate(photo.capture));time.title=photo.placement==='time'?'按拍摄时间估算地图位置':'影像时间';
      const thumb=document.createElement('img');thumb.src=photo.image;thumb.alt='';thumb.loading='lazy';
      if(photo.video){row.className='video-thumb';row.dataset.duration='▶ '+photo.duration.toFixed(1)+'秒';}
      row.append(thumb,title,time);li.append(row);stops.append(li);
      for(const trigger of [pin,row]){
        trigger.addEventListener('pointerenter',()=>showBubble(photo));
        trigger.addEventListener('pointerleave',queueBubbleClose);
        trigger.addEventListener('focus',()=>showBubble(photo));
        trigger.addEventListener('blur',queueBubbleClose);
        trigger.addEventListener('keydown',event=>{if(event.key==='Escape') closeBubble();});
        trigger.addEventListener('click',()=>openPhoto(photo));
      }
    });
  }
  function setPhotoLayer(mine) {
    personalLayer=mine;
    closeBubble();
    $('personalLayer').setAttribute('aria-pressed',String(mine));
    $('historicLayer').setAttribute('aria-pressed',String(!mine));
    for(const photo of photos)photo.item.hidden=Boolean(photo.personal)!==mine;
    $('galleryCount').textContent=mine?personal.length+' 张照片 · '+videos.length+' 段视频':historic.length+' 张旧照';
    $('photoStack').replaceChildren(...(mine?personalMedia.slice(0,3):historic.slice(0,3)).filter(Boolean).map(photo=>{
      const image=new Image();image.alt='';image.src=photo.image;return image;
    }));
    stops.scrollLeft=0;
    selectStop(currentPhoto());
  }
  function currentPhoto(){
    const list=visiblePhotos();
    return list.reduce((latest,photo)=>photo.t<=t?photo:latest,list[0]);
  }
  $('personalLayer').addEventListener('click',()=>{setPhotoLayer(true);drawState(0);});
  $('historicLayer').addEventListener('click',()=>{setPhotoLayer(false);drawState(0);});
  $('historicLayer').hidden=!historic.length;
  setPhotoLayer(true);
  const formatDuration = sec => sec<60 ? sec+' 秒' : Math.floor(sec/60)+' 分 '+sec%60+' 秒';
  const totalSeconds=paceTiers.map(()=>0);
  for(const [a,b,tier] of pace.intervals){
    totalSeconds[tier]+=b-a;
  }
  for(let i=0;i<paceTiers.length;i++){
    if(!totalSeconds[i])continue;
    const [label,hex,limits]=paceTiers[i];
    const segment=document.createElement('i');
    segment.style.flex=String(totalSeconds[i]);segment.style.setProperty('--pace',hex);
    $('paceBar').append(segment);
    const marker=document.createElement('i');marker.className='dot';marker.style.setProperty('--pace',hex);
    const item=document.createElement('span');item.append(marker,label);
    $('paceLegend').append(item);
    const row=document.createElement('li');
    const text=document.createElement('span');text.textContent=label+' ';
    if(limits){const range=document.createElement('small');range.textContent=limits+' km/h';text.append(range);}
    const value=document.createElement('strong');value.textContent=formatDuration(totalSeconds[i]);
    row.append(marker.cloneNode(true),text,value);$('paceTotals').append(row);
  }
  for(const [i,[start,end]] of pace.stops.slice(0,3).entries()){
    const {x,z}=atTime((start+end)/2);
    const nearby = personalMedia.filter(photo=>photo.placement==="gps").map(photo=>[Math.hypot(photo.x-x,photo.z-z),photo.name]).sort((a,b)=>a[0]-b[0])[0];
    const landmark=nearby&&nearby[0]<115 ? nearby[1]+'附近' : '沿线停留';
    const label=i===0?'最长停留':('停留 '+(i+1));
    const duration=formatDuration(end-start);
    const pin=document.createElement('button');pin.type='button';pin.className='pin pace-pin';
    pin.textContent=String(i+1);
    pin.classList.toggle('longest',i===0);
    pin.setAttribute('aria-label',label+' · '+landmark+' · '+duration);
    const floatingText=document.createElement('b');floatingText.textContent=i===0?'最长 '+duration:duration;
    pin.append(floatingText);$('pins').append(pin);
    const row=document.createElement('button');row.type='button';
    const title=document.createElement('b');title.textContent=landmark;
    const rank=document.createElement('em');rank.textContent=String(i+1);
    const length=document.createElement('strong');length.textContent=duration;
    const range=document.createElement('small');range.textContent=timeWithSeconds(start)+'–'+timeWithSeconds(end);
    row.append(rank,title,length,range);const li=document.createElement('li');li.append(row);$('paceRanking').append(li);
    const marker={node:pin,x,z,offset:67,pause:true,rank:i,row};
    markers.push(marker);pauseMarkers.push(marker);
    for(const source of [pin,row]){
      source.setAttribute('aria-pressed','false');
      source.addEventListener('click',()=>{
        activePause=i;t=start;setPlaying(false);closeBubble();
        for(const item of pauseMarkers){
          item.node.setAttribute('aria-pressed',String(item.rank===activePause));
          item.row.setAttribute('aria-pressed',String(item.rank===activePause));
        }
        if(narrowLayout())setPacePanel(false);
        setFollowing(true);
      });
    }
  }
  const narrowLayout=()=>innerWidth<=960||innerHeight<570;
  function setPacePanel(open){
    $('pacePanel').hidden=!open;
    $('showPace').hidden=!paceMode||open;
  }
  $('paceClose').addEventListener('click',()=>{
    setPacePanel(false);reframe();$('showPace').focus({preventScroll:true});
  });
  $('showPace').addEventListener('click',()=>{
    if((narrowLayout()||frameH<850)&&!gallery.hidden)setGallery(false);
    setPacePanel(true);reframe();
  });
  $('paceToggle').addEventListener('click',()=>{
    if(!paceMode&&(narrowLayout()||frameH<850)&&!gallery.hidden)setGallery(false);
    paceMode=!paceMode;
    $('paceToggle').setAttribute('aria-pressed',String(paceMode));
    $('mapLegend').hidden=paceMode;
    $('paceLegend').hidden=!paceMode;
    setPacePanel(paceMode);
    map.classList.toggle('pace-active',paceMode);
    routeEdge.visible=routeTrim.visible=baseRibbon.visible=walked.visible=!paceMode;
    paceEdge.visible=paceRibbon.visible=paceMode;
    if(paceMode && following)setFollowing(false);
    else reframe();
  });
  let pure=false;
  const gallery=$('gallery'), galleryToggle=$('galleryToggle');
  galleryToggle.hidden=!personalMedia.length;
  if(!pace.stops.length)document.querySelector('.pace-ranking').hidden=true;
  function setGallery(open) {
    if(!personalMedia.length)return;
    if(!arrived)finishEntry();
    closeBubble();
    if(open&&(narrowLayout()||frameH<850))setPacePanel(false);
    gallery.hidden=!open;
    galleryToggle.setAttribute('aria-expanded',String(open));
    if(open){
      const row=selectedPhoto.item;
      stops.scrollLeft=row.offsetLeft-stops.offsetLeft+(row.offsetWidth-stops.clientWidth)/2;
      refreshArrows();
    }
    reframe();
  }
  galleryToggle.addEventListener('click',()=>setGallery(gallery.hidden));
  $('galleryClose').addEventListener('click',()=>{setGallery(false);galleryToggle.focus({preventScroll:true});});
  function refreshArrows(){
    $('galleryLeft').disabled=stops.scrollLeft<1;
    $('galleryRight').disabled=stops.scrollWidth-stops.scrollLeft<=stops.clientWidth+1;
  }
  for(const [id,dir] of [['galleryLeft',-1],['galleryRight',1]])$(id).addEventListener('click',()=>{
    stops.scrollBy({left:dir*stops.clientWidth*.8,behavior:motionPreference.matches?'instant':'smooth'});
  });
  stops.addEventListener('scroll',refreshArrows,{passive:true});
  new ResizeObserver(refreshArrows).observe(stops);
  const credits=document.querySelector('.credits');
  document.addEventListener('pointerdown',event=>{
    if(!credits.contains(event.target))credits.open=false;
  });
  function setPure(value){
    pure=value;
    closeBubble();
    bubble.hidden=true;
    $('chrome').hidden=pure;
    $('pins').hidden=pure;
    if(pure)canvas.focus({preventScroll:true});
    else {
      $('pureToggle').focus({preventScroll:true});
    }
    reframe();
  }
  $('pureToggle').addEventListener('click',()=>{
    setPure(true);
  });
  document.addEventListener('keydown',event=>{
    if(document.body.classList.contains("closeup"))return; if(!arrived&&event.key==='Escape'){finishEntry();return;}
    if(!arrived&&['Space','KeyH'].includes(event.code))finishEntry();
    if(!arrived||viewer.open||event.altKey||event.metaKey||event.ctrlKey)return;
    if(event.key==='Escape'&&!pure){
      if(hoverStop)closeBubble();
      else if(credits.open)credits.open=false;
      else if(!gallery.hidden)setGallery(false);
      else if(paceMode)$('paceToggle').click();
      return;
    }
    if(event.target.matches('select,textarea'))return;
    if(event.code==='Space'&&!event.target.closest('button,summary,a')){
      event.preventDefault();
      if(!event.repeat)moving.click();
      return;
    }
    if(event.key.toLowerCase()==='h'||(pure&&event.key==='Escape')){
      event.preventDefault();
      setPure(!pure);
    }
  });
  canvas.addEventListener('dblclick',()=>{if(pure)setPure(false);});
  let firstTap=0;
  canvas.addEventListener('pointerup',event=>{
    if(!pure||event.pointerType!=='touch')return;
    const point=pointers.get(event.pointerId);
    if(pointers.size!==1||!point||Math.hypot(event.clientX-point.startX,event.clientY-point.startY)>8)return;
    if(firstTap&&event.timeStamp-firstTap<310){firstTap=0;setPure(false);}
    else firstTap=event.timeStamp;
  });
  function annotate(name,x,z,cls,offset) {
    const node=document.createElement('span');node.className=cls;node.textContent=name;
    const icon=cls.includes('water')?'water':cls.includes('autumn')?'maple':/[山峰]$/.test(name)?'mountain':null;
    if(icon)node.insertAdjacentHTML('afterbegin','<svg aria-hidden="true"><use href="#i-'+icon+'"/></svg>');
    $('pins').prepend(node);markers.push({node,x,z,offset});
  }
  for(const [name,geo,category] of data.labels){
    annotate(name,...coordinate(...geo),category==='water'?'geo water':category==='autumn'?'geo autumn':'geo',44*visualScale);
  }
  annotate('',route[0].x,route[0].z,'endpoint',25);
  annotate('',route.at(-1).x,route.at(-1).z,'endpoint end',25);
  const vec=new THREE.Vector3();
  const walkerPosition=new THREE.Vector3();
  let frameW=1, frameH=1, frameAspect=1;
  // Use the same elevation grid as the model for the faint linework on the margins.
  const contourPaths=[new Path2D(),new Path2D()];
  function buildContours(){
    const heights=Array.from(dem,n=>n*.1);
    for(let j=0;j<nz-1;j++)for(let i=0;i<nx-1;i++){
      const k=j*nx+i, vals=[heights[k],heights[k+1],heights[k+1+nx],heights[k+nx]];
      const lo=Math.min(...vals),hi=Math.max(...vals);
      for(let level=(Math.floor(lo/14)+1)*14;level<=hi;level+=14){
        const points=[];
        const intersect=(a,b,x,y,dx,dy)=>{
          if((a<level)===(b<level))return;
          const f=(level-a)/(b-a);points.push([x+dx*f,y+dy*f]);
        };
        intersect(vals[0],vals[1],i,j,1,0);
        intersect(vals[1],vals[2],i+1,j,0,1);
        intersect(vals[2],vals[3],i+1,j+1,-1,0);
        intersect(vals[3],vals[0],i,j+1,0,-1);
        const path=contourPaths[+(level%70===0)];
        for(let n=0;n+1<points.length;n+=2){
          path.moveTo(...points[n]);path.lineTo(...points[n+1]);
        }
      }
    }
  }
  buildContours();
  function drawContours(){
    const layer=$('contours'),ctx=layer.getContext('2d'),dpr=renderer.getPixelRatio();
    layer.width=Math.ceil(frameW*dpr);layer.height=Math.ceil(frameH*dpr);
    const unit=Math.max(frameW/(nz-1),frameH/(nx-1))*1.95;
    ctx.setTransform(0,unit*dpr,-unit*dpr,0,layer.width*.48+unit*dpr*nz*.55,layer.height*.51-unit*dpr*nx*.48);
    ctx.lineCap='round';
    contourPaths.forEach((path,i)=>{
      ctx.lineWidth=(i?1:.75)/unit;ctx.strokeStyle=i?'#a8d2ae32':'#acd6b41d';ctx.stroke(path);
    });
  }
  const homeAngles=()=>frameAspect<.85?{theta:.26,phi:.62}:{theta:.67,phi:.965};
  let home=true, cameraFrame=0, layoutFrame=0, layoutStart=0, initialFrustum;
  function reframe(){
    if(layoutFrame)cancelAnimationFrame(layoutFrame);
    layoutFrame=0;
    if(motionPreference.matches||cameraFrame){initialFrustum=null;drawState(0);return;}
    layoutStart=performance.now();
    initialFrustum=[camera.top-camera.bottom,(camera.left+camera.right)*.5,-(camera.top+camera.bottom)*.5];
    function step(now){
      if(now-layoutStart<330)layoutFrame=requestAnimationFrame(step);
      else{layoutFrame=0;initialFrustum=null;}
      drawState(0);
    }
    step(layoutStart);
  }
  function resize() {
    if(layoutFrame){cancelAnimationFrame(layoutFrame);initialFrustum=null;layoutFrame=0;}
    frameW=map.clientWidth;frameH=map.clientHeight;frameAspect=frameW/frameH;
    renderer.setSize(frameW,frameH,false);
    if(home)Object.assign(view,homeAngles());
    drawContours();
  }
  new ResizeObserver(()=>{resize();drawState(0);}).observe(map);
  function updateCamera() {
    const {theta,phi,target,scale}=view;
    const length=8500*mapScale;
    camera.position.set(target.x+length*Math.sin(phi)*Math.sin(theta),target.y+length*Math.cos(phi),target.z+length*Math.sin(phi)*Math.cos(theta));
    camera.lookAt(target);
    const portrait=frameAspect<.85;
    // Frame the complete block between the real UI edges, including expanded media.
    const compact=frameW<=640&&frameH>500;
    const galleryOpen=!pure&&!gallery.hidden;
    const panelOpen=!pure&&paceMode&&!$('pacePanel').hidden;
    const playerTop=pure?frameH:$('dock').getBoundingClientRect().top+(galleryOpen?gallery:player).offsetTop;
    const head=pure?0:compact?actions.getBoundingClientRect().bottom+14:portrait?document.querySelector('.place').getBoundingClientRect().bottom+14:clamp(frameH*.043,14,55);
    const foot=playerTop-(pure?0:compact?(galleryOpen?10:42):clamp(frameH*.03,11,34));
    const reserve=panelOpen&&frameW>960?Math.min(257,frameW*.162):0;
    const bodyH=(portrait?4650:3620)*mapScale+Math.max(0,data.relief*1.65-580*mapScale);
    const bodyW=(portrait?Math.max(4580*mapScale,W+D*.24):Math.hypot(W,D)*.975);
    const usableHeight=Math.max(frameH*.25,foot-head);
    const fit=Math.min(usableHeight/bodyH,(frameW-reserve)*(portrait?.934:.925)/bodyW);
    const normalFit=Math.min(frameH*.805/bodyH,frameW*.96/bodyW);
    const closeMix=THREE.MathUtils.smoothstep(scale,1.16,2.5);
    const size=THREE.MathUtils.lerp(fit,normalFit,closeMix);
    let span=frameH*1.12/(size*scale);
    const center=THREE.MathUtils.lerp((head+foot)*.5-usableHeight*.018,(head+playerTop)*.5+8,closeMix);
    let dockClearance=span*(.5-center/frameH),slide=reserve*.5*span/frameH;
    if(initialFrustum){
      const u=1-Math.pow(1-clamp((performance.now()-layoutStart)/330,0,1),3);
      span=THREE.MathUtils.lerp(initialFrustum[0],span,u);
      slide=THREE.MathUtils.lerp(initialFrustum[1],slide,u);
      dockClearance=THREE.MathUtils.lerp(initialFrustum[2],dockClearance,u);
    }
    const halfY=span/2,halfX=halfY*frameAspect;
    const thickness=clamp(Math.pow(.20*span/frameH/visualScale,.52),.235,1.85);
    for(const mesh of strokes)mesh.morphTargetInfluences[0]=1-thickness;
    camera.left=-halfX+slide;camera.right=halfX+slide;camera.top=halfY-dockClearance;camera.bottom=-halfY-dockClearance;
    camera.near=20*mapScale;camera.far=21000*mapScale;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    $('north').style.transform='rotate('+(-theta*180/Math.PI)+'deg)';
  }
  function updateMarkers() {
    vec.copy(walkerPosition).project(camera);
    const walker={x:(vec.x*.5+.5)*frameW,y:(.5-vec.y*.5)*frameH};
    const feet=avatar.position.clone().project(camera);
    const footY=(.5-feet.y*.5)*frameH;
    const occupied=arrived?[{x:walker.x,y:(walker.y+footY)/2,half:14,tall:(footY-walker.y)/2}]:[], pushpins=[];
    const markerBottom=pure?frameH-16:$('dock').getBoundingClientRect().top-map.getBoundingClientRect().top-11;
    const exclude=obstructions.filter(n=>!n.hidden).map(n=>n.getBoundingClientRect()).filter(b=>b.width>0);
    const obstructed=(x,y,pad)=>exclude.some(b=>x>b.left-pad&&x<b.right+pad&&y>b.top-10&&y<b.bottom+10);
    for(const m of markers){
      if((m.pause && !paceMode) || (m.photo && Boolean(m.photo.personal)!==personalLayer)){
        m.node.hidden=true;
        continue;
      }
      if(m.photo){
        m.photo.near=arrived&&Math.hypot(m.x-avatar.position.x,m.z-avatar.position.z)<54;
        refreshMemoryState(m.photo);
      }
      vec.set(m.x,ground(m.x,m.z)+m.offset,m.z).project(camera);
      let x=(vec.x*.5+.5)*frameW, y=(.5-vec.y*.5)*frameH;
      if((m.photo||m.pause) && x>12 && x<frameW-12 && y>12 && y<markerBottom){
        const options=m.photo
          ? [[0,0],[17,-14],[-17,-14],[17,14],[-17,14],[0,-23],[0,23],[24,0],[-24,0],[29,-19],[-29,-19],[29,19],[-29,19],[0,38],[0,-38],[40,0],[-40,0]]
          : [[0,0],[31,-22],[-29,-26],[34,22],[-32,20],[3,-42],[-2,42]];
        const spot=options.find(([dx,dy])=>x+dx>12&&x+dx<frameW-12&&y+dy>12&&y+dy<markerBottom
          &&(!arrived||y+dy<walker.y-6||y+dy>footY+7||Math.abs(x+dx-walker.x)>Math.min(36,14+view.scale*2))
          &&pushpins.every(p=>Math.hypot(x+dx-p.x,y+dy-p.y)>(m.photo&&p.memory?(frameW<640?17:21):30)));
        if(spot){x+=spot[0];y+=spot[1];}
      }
      if(m.photo){m.photo.screenX=x;m.photo.screenY=y;}
      const isLabel=m.node.classList.contains('geo');
      const autumn=m.node.classList.contains('autumn');
      const featured=autumn||m.node.classList.contains('water');
      const half=isLabel?(autumn?52:featured?39:31)*(frameW<640?.83:1):8;
      const free=(xx,yy)=>xx>half+6&&xx<frameW-half-6&&yy>14&&yy<markerBottom&&!obstructed(xx,yy,half);
      let visible=free(x,y);
      if(isLabel){
        const side=autumn?1:-1;
        const smaller=frameW<640;
        const gap=side*(smaller?41:48);
        const choices=featured?[[gap,0],[gap,-19],[gap,19],[gap*1.55,0],[gap*1.55,-25],[gap*1.55,25],[0,-19],[-gap,0]]:[[0,-16],[0,3],[0,19]];
        const spot=choices.find(([dx,dy])=>free(x+dx,y+dy)&&!occupied.some(p=>Math.abs(x+dx-p.x)<p.half+half+3 && Math.abs(y+dy-p.y)<p.tall+14));
        visible=!!spot;
        if(spot){x+=spot[0];y+=spot[1];}
      }else if(m.node.classList.contains('endpoint')){
        if(arrived&&Math.abs(x-walker.x)<15&&y>walker.y-7&&y<footY-1)visible=false;
        if(pushpins.some(p=>Math.hypot(x-p.x,y-p.y)<12))visible=false;
      }
      m.node.hidden=!visible;
      if(m.node.hidden)continue;
      m.node.style.left=x+'px';m.node.style.top=y+'px';
      if (m.photo||m.pause) {
        const flip=x>frameW-152||obstructed(x+75,y,63);
        m.node.classList.toggle('flip',flip);
        if(m.rank===0)occupied.push({x:x+(flip?-76:76),y,half:63,tall:15});
        occupied.push({x,y,half:m.photo?9:14,tall:m.photo?9:14});pushpins.push({x,y,memory:Boolean(m.photo)});
      } else if(isLabel)occupied.push({x,y,half,tall:12});
    }
    window.layoutScenic?.(occupied,exclude,markerBottom,walker,footY);
    positionBubble();
  }
  function cancelFlight(){
    if(cameraFrame)cancelAnimationFrame(cameraFrame);
    cameraFrame=0;
  }
  function flyCamera(to,ms){
    cancelFlight();
    const start=performance.now(),from={...view,target:view.target.clone()};
    const angle=to.theta-from.theta;
    const turn=Math.atan2(Math.sin(angle),Math.cos(angle));
    function step(now){
      const u=motionPreference.matches||!arrived?1:clamp((now-start)/ms,0,1);
      const f=u*u*(3-2*u);
      view.theta=from.theta+turn*f;
      view.phi=THREE.MathUtils.lerp(from.phi,to.phi,f);
      view.scale=from.scale*Math.pow(to.scale/from.scale,f);
      if(following){
        const m=atTime(t);
        to.target.set(m.x,ground(m.x,m.z)+50*visualScale,m.z);
      }
      view.target.lerpVectors(from.target,to.target,f);
      cameraFrame=u<1?requestAnimationFrame(step):0;
      drawState(0);
    }
    step(start);
  }
  function setFollowing(value) {
    following=value;
    home=!value;
    $('overview').setAttribute('aria-pressed',String(!value));
    $('follow').setAttribute('aria-pressed',String(value));
    const to=value?{theta:view.theta,phi:.91,scale:Math.max(frameAspect<.85?7.5:5.45,view.scale)}:{...homeAngles(),scale:1.12};
    flyCamera({...to,target:new THREE.Vector3(0,Math.max(data.cameraHeight,45*mapScale),0)},640);
  }
  $('resetCamera').addEventListener('click',()=>setFollowing(false));
  $('orient').addEventListener('click',()=>{home=false;flyCamera({...view,target:view.target.clone(),theta:0},420);});
  for(const [id,by] of [['zoomIn',1.35],['zoomOut',1/1.35]])$(id).addEventListener('click',()=>{
    home=false;
    flyCamera({...view,scale:clamp(view.scale*by,.57,14),target:view.target.clone()},260);
  });
  $('overview').addEventListener('click',()=>setFollowing(false));
  $('follow').addEventListener('click',()=>setFollowing(true));
  const pointers=new Map();
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',event=>{
    closeBubble();cancelFlight();canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,pan:event.button===2||event.shiftKey});
  });
  function pan(dx,dy) {
    if (following) {
      following=false;
      $('overview').setAttribute('aria-pressed','true');
      $('follow').setAttribute('aria-pressed','false');
    }
    const step=(camera.top-camera.bottom)/frameH,cos=Math.cos(view.theta),sin=Math.sin(view.theta);
    view.target.x=clamp(view.target.x-step*(dx*cos+dy*sin),-W,W);
    view.target.z=clamp(view.target.z+step*(dx*sin-dy*cos),-D,D);
  }
  function zoom(by) {home=false;cancelFlight();view.scale=clamp(view.scale*by,.57,14);}
  canvas.addEventListener('pointermove',event=>{
    const old=pointers.get(event.pointerId);
    if(!old)return;
    home=false;
    const dx=event.clientX-old.x,dy=event.clientY-old.y;
    if(pointers.size>1){
      const other=[...pointers.entries()].find(([id])=>id!==event.pointerId)[1];
      const before=Math.hypot(old.x-other.x,old.y-other.y),after=Math.hypot(event.clientX-other.x,event.clientY-other.y);
      if(before>6)zoom(after/before);
    } else if(old.pan) pan(dx,dy);
    else {view.theta-=dx*.007;view.phi=clamp(view.phi-dy*.006,.16,1.30);}
    old.x=event.clientX;old.y=event.clientY;drawState(0);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,event=>pointers.delete(event.pointerId));
  canvas.addEventListener('wheel',event=>{event.preventDefault();zoom(Math.exp(-event.deltaY*.0011));drawState(0);},{passive:false});
  canvas.addEventListener('keydown',event=>{
    if(event.key.startsWith('Arrow')){home=false;cancelFlight();}
    switch(event.key){
      case 'ArrowLeft':view.theta+=.11;break;
      case 'ArrowRight':view.theta-=.11;break;
      case 'ArrowUp':view.phi=clamp(view.phi-.08,.16,1.30);break;
      case 'ArrowDown':view.phi=clamp(view.phi+.08,.16,1.30);break;
      case '+':case '=':zoom(1.16);break;
      case '-':zoom(.86);break;
      default:return;
    }
    event.preventDefault();drawState(0);
  });
  const chart=$('chart'),graph=chart.getContext('2d');
  const ticks=$('ticks'),hint=$('seekHint');
  const axis=[0];
  const firstHalfHour=(1800-(data.start%3600)+3600)%3600;
  for(let sec=firstHalfHour;sec<data.duration-1200;sec+=3600)if(sec>1200&&sec-(axis.at(-1)||0)>data.duration/7)axis.push(sec);
  axis.push(data.duration);
  for(const time of axis){
    const tick=document.createElement('span');tick.style.left=100*time/data.duration+'%';
    tick.textContent=timeText(time);ticks.append(tick);
  }
  let inspect=null, profile, profileKey='';
  function drawChart() {
    if(pure)return;
    const w=chart.clientWidth,h=chart.clientHeight,dpr=Math.max(2,renderer.getPixelRatio());
    if(!w||!h)return;
    if(chart.width!==Math.round(w*dpr)||chart.height!==Math.round(h*dpr)){
      chart.width=Math.round(w*dpr);chart.height=Math.round(h*dpr);
    }
    graph.setTransform(dpr,0,0,dpr,0,0);graph.clearRect(0,0,w,h);
    const left=6,right=w-6,width=right-left,base=h-6;
    const xOf=sec=>left+width*sec/data.duration;
    const yOf=meters=>base-4-clamp((meters-data.profile[0])/(data.profile[1]-data.profile[0]),0,1)*(base-11);
    if(profileKey!==w+'x'+h){
      profileKey=w+'x'+h;
      const line=new Path2D();
      line.moveTo(left,yOf(route[0].h));
      for(let i=1;i<=width;i++)line.lineTo(left+i,yOf(atTime(i/width*data.duration).h));
      const area=new Path2D(line);
      area.lineTo(right,base);area.lineTo(left,base);area.closePath();
      profile={line,area};
    }
    const {line,area}=profile;
    const x=xOf(t);
    const stroke=(x,y,b,shade,size=1)=>{
      graph.beginPath();graph.moveTo(x,y);graph.lineTo(x,b);
      graph.lineWidth=size;graph.strokeStyle=shade;graph.stroke();
    };
    const dot=(x,y,r,c,ring)=>{
      graph.beginPath();graph.arc(x,y,r,0,Math.PI*2);
      graph.fillStyle=c;graph.fill();
      if(ring){graph.strokeStyle=ring;graph.lineWidth=1;graph.stroke();}
    };
    graph.setLineDash([2,4]);
    for(const p of axis.slice(1,-1))stroke(xOf(p),5,base,'#c3d9cf42');
    graph.setLineDash([]);
    for(const passed of [false,true]){
      graph.save();
      if(passed){graph.beginPath();graph.rect(0,0,x,h);graph.clip();}
      const fill=graph.createLinearGradient(0,0,0,base);
      fill.addColorStop(0,passed?'#f8c96caa':'#95d6af9c');
      fill.addColorStop(1,passed?'#e5a4412c':'#82bd9e14');
      graph.fillStyle=fill;graph.fill(area);
      graph.strokeStyle=passed?'#ffcd7d':'#b1dabf';graph.lineWidth=1.5;graph.stroke(line);
      graph.restore();
    }
    graph.fillStyle='#abc7b04d';graph.fillRect(left,base,width,1.7);
    graph.fillStyle='#ffca76';graph.fillRect(left,base,x-left,2);
    if(paceMode)for(const [a,b,tier] of pace.intervals){
      graph.fillStyle=paceTiers[tier][1];graph.fillRect(xOf(a),base-1,Math.max(.7,xOf(b)-xOf(a)),3.5);
    }
    for(const photo of visiblePhotos()){
      const xx=xOf(photo.t),yy=yOf(atTime(photo.t).h);
      dot(xx,yy,photo===hoverStop?4:2.7,'#ffda92','#283d30');
    }
    if(w>=400){
      graph.font='500 10.5px "Helvetica Neue",sans-serif';graph.fillStyle='#d4eada';
      graph.fillText(Math.round(highest.h)+' m',xOf(highest.t)+12,11);
    }
    if(inspect!==null)stroke(xOf(inspect),0,base,'#f9fff483');
    stroke(x,1,base,'#ffce7a',1.5);
    dot(x,base,5,'#ffd18b','#fff3d2');
  }
  function inspectChart(event){
    const rect=chart.getBoundingClientRect();
    const p=clamp((event.clientX-rect.left-6)/(rect.width-12),0,1);
    inspect=Math.round(p*data.duration);
    const moment=atTime(inspect);
    hint.textContent=timeWithSeconds(inspect)+'  ·  '+(moment.dist/1000).toFixed(2)+' km  ·  '+Math.round(moment.h)+' m'+(paceMode?'  ·  '+paceTiers[paceTierAt(inspect)][0]:'');
    hint.hidden=false;
    const edge=hint.clientWidth/2+12;
    hint.style.left=clamp(event.clientX,edge,innerWidth-edge)-rect.left+'px';
    drawChart();
  }
  function endInspect(){
    inspect=null;hint.hidden=true;drawChart();
  }
  seek.addEventListener('pointermove',inspectChart);
  seek.addEventListener('pointerdown',inspectChart);
  seek.addEventListener('pointerleave',endInspect);
  seek.addEventListener('pointercancel',endInspect);
  seek.addEventListener('pointerup',e=>{if(e.pointerType!=='mouse')endInspect();});
  seek.addEventListener('blur',endInspect);
  function navigateMoment(dir){
    const list=visiblePhotos(),delta=dir>0?list.find(p=>p.t>t+.5):list.slice().reverse().find(p=>p.t<t-.5);
    t=delta?delta.t:dir>0?data.duration:0;
    closeBubble();setPlaying(false);drawState(0);
    if(delta){
      if(delta.pin.hidden&&!following)setFollowing(false);
      showBubble(delta);
    }
  }
  for(const [id,dir] of [['previousMoment',-1],['nextMoment',1]])$(id).addEventListener('click',()=>navigateMoment(dir));
  const stateOutput=$('walkerState');
  const smooth=(start,end,value)=>THREE.MathUtils.smoothstep(value,start,end);
  const poseMoments=[
    ...personal.map(p=>({time:p.t,hold:.88,kind:'photo'})),
    ...pace.stops.slice(0,3).map(([a,b])=>{
      // Keep rest beats clear of the photo gestures when the same stop contains a picture.
      const candidates=[.55,.32,.77].map(p=>a+(b-a)*p);
      const time=candidates.find(c=>personal.every(p=>Math.abs(p.t-c)>27))||candidates[0];
      return {time,hold:1.04,kind:'sit'};
    })
  ].sort((a,b)=>a.time-b.time);
  let hold=null;
  const experience=$('experience'), arrival=$('arrival'), arrivalFigure=$('arrivalFigure');
  const actions=document.querySelector('.actions'), player=document.querySelector('.player');
  let arrived=false, entering=false, welcomeRenderer, welcomeFrame=0, greetingStart=0, flightStart=0, lastFrame=0;
  let cast;
  avatar.visible=halo.visible=false;
  // The greeting is optional. An immediate click should carry out its intended action.
  experience.addEventListener('pointerdown',()=>{if(!arrived)finishEntry();},{capture:true,once:true});
  experience.addEventListener('focusin',()=>{if(!arrived)finishEntry();},{once:true});

  function drawWelcome(now) {
    const {root,neck,face,arms,forearms,legs,scene:room,camera:portrait}=cast;
    const seconds=Math.max(0,(now-greetingStart)/1000);
    const peek=entering?0:1-smooth(.75,1.43,seconds);
    const reveal=(.67*smooth(.035,.63,seconds)+.33*smooth(.72,1.43,seconds));
    const wave=entering?0:smooth(.96,1.39,seconds)*(1-smooth(2.63,3.14,seconds));
    const bounce=(a,b)=>{
      const phase=clamp((seconds-a)/(b-a),0,1);
      return 4*phase*(1-phase);
    };
    const hop=entering?0:.17*bounce(1.20,1.71)+.10*bounce(1.84,2.24);
    const crouch=entering?0:bounce(1.09,1.22)+.7*bounce(1.69,1.84);
    const swing=entering?Math.sin((now-flightStart)/52)*.47:0;
    const sway=wave*Math.sin(seconds*4.2);
    root.position.y=entering?Math.abs(swing)*.075:hop-.036*crouch;
    root.rotation.y=entering?.78:-.13*peek+.046*sway;
    root.rotation.z=entering?0:-.245*peek-.043*sway;
    root.scale.set(1+.033*crouch,1-.059*crouch+.12*hop,1);
    neck.rotation.z=entering?0:.089*peek-.075*sway;
    neck.rotation.y=entering?0:.12*peek;
    neck.rotation.x=entering?0:-.075*peek-.068*hop;
    const [left,right]=arms,[leftElbow,rightElbow]=forearms;
    right.rotation.z=1.82*wave-.12*sway;
    right.rotation.x=-.23*wave+swing;
    rightElbow.rotation.z=(.69+.46*Math.sin(seconds*14.9))*wave;
    left.rotation.z=-.42*wave-1.32*hop;
    left.rotation.x=-.41*wave-swing;
    leftElbow.rotation.z=-.23*wave;
    leftElbow.rotation.x=-.53*wave;
    legs[0].rotation.x=-swing-.85*hop;
    legs[1].rotation.x=swing+.49*hop;
    const blink=seconds>.58&&seconds<.71 || seconds>1.51&&seconds<1.65 || seconds>2.65&&seconds<2.76;
    setFace(face,entering?'smile':seconds<.73?'surprise':wave>.7?'laugh':'smile',!entering&&blink);
    if(!entering){
      portrait.zoom=1+.32*peek;
      portrait.lookAt(.06,.91+.43*peek,0);
      portrait.updateProjectionMatrix();
      arrivalFigure.style.transform='translateX('+(-79*(1-reveal))+'%)';
    }
    welcomeRenderer.render(room,portrait);
  }
  function welcomeLoop(now) {
    welcomeFrame=0;
    if(arrived||!welcomeRenderer)return;
    if(now-lastFrame>=24){lastFrame=now;drawWelcome(now);}
    if(!entering&&now-greetingStart>=3190)enterMap();
    if(!arrived)welcomeFrame=requestAnimationFrame(welcomeLoop);
  }
  function prepareWelcome(){
    if(motionPreference.matches){finishEntry();return;}
    const room=new THREE.Scene();
    room.add(new THREE.HemisphereLight('#fff2db','#817662',2.16));
    const key=new THREE.DirectionalLight('#ffe4c0',2.24);
    key.position.set(-2.8,4.0,3.8);room.add(key);
    const rim=new THREE.DirectionalLight('#dec495',1.03);
    rim.position.set(2.5,2.0,-2.7);room.add(rim);
    const portrait=new THREE.OrthographicCamera(-1.08,1.08,1.12,-1.12,.1,18);
    portrait.position.set(.035,1.16,5);
    const root=voxelBody.clone();
    const cloneRootPart=original=>root.children[voxelBody.children.indexOf(original)];
    const greetingArms=arms.map(cloneRootPart);
    room.add(root);
    cast={scene:room,camera:portrait,root,
      neck:root.getObjectByName('voxel-neck'),
      face:attachFace(root.getObjectByName('voxel-face')),
      arms:greetingArms,forearms:forearms.map((elbow,i)=>greetingArms[i].children[arms[i].children.indexOf(elbow)]),
      legs:legs.map(({leg})=>cloneRootPart(leg))
    };
    try{
      welcomeRenderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
      welcomeRenderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
      welcomeRenderer.setSize(328,342,false);
      arrivalFigure.append(welcomeRenderer.domElement);
    }catch{
      finishEntry();return;
    }
    greetingStart=performance.now();
    arrival.hidden=false;
    drawWelcome(greetingStart);
    welcomeFrame=requestAnimationFrame(welcomeLoop);
  }
  function finishEntry(){
    if(arrived)return;
    arrived=true;entering=false;
    avatar.visible=halo.visible=true;
    arrival.hidden=true;
    experience.removeAttribute('data-arriving');
    actions.inert=player.inert=map.inert=false;
    cancelAnimationFrame(welcomeFrame);
    welcomeFrame=0;
    if(welcomeRenderer){welcomeRenderer.dispose();welcomeRenderer.domElement.remove();welcomeRenderer=null;}
    cast=null;
    drawState(0);
  }
  async function enterMap(){
    if(entering||arrived)return;
    entering=true;
    t=0;setPlaying(false);
    setFollowing(false);
    closeBubble();
    map.inert=true;
    arrival.classList.add('is-entering');
    const figure=welcomeRenderer?.domElement;
    if(!figure||motionPreference.matches){finishEntry();return;}
    const rect=figure.getBoundingClientRect(), stage=map.getBoundingClientRect();
    const personHeight=avatar.scale.x*1.64;
    const base=avatar.position.clone(), top=base.clone();
    top.y+=personHeight;
    base.project(camera);top.project(camera);
    const tx=stage.left+(base.x+top.x+2)*stage.width/4;
    const ty=stage.top+(2-base.y-top.y)*stage.height/4;
    const dx=tx-(rect.left+rect.width*.5),dy=ty-(rect.top+rect.height*.53);
    const ending=clamp((top.y-base.y)*stage.height*.5/(rect.height*.73),.06,.44);
    flightStart=performance.now();
    const transfer=figure.animate([
      {transform:'translate(0,0) scale(1)',opacity:1,offset:0},
      {transform:'translate('+(.54*dx)+'px,'+(.48*dy-16)+'px) scale('+((1+ending)*.46)+')',opacity:1,offset:.58},
      {transform:'translate('+dx+'px,'+dy+'px) scale('+ending+')',opacity:0,offset:1}
    ],{duration:685,easing:'cubic-bezier(.35,.06,.26,1)',fill:'forwards'});
    try{await transfer.finished;}catch{}
    finishEntry();
  }
  function gesturesAt(time){
    const closest=personal.reduce((nearest,shot)=>Math.min(nearest,Math.abs(shot.t-time)),Infinity);
    const photo=1-smooth(5,19,closest);
    const stop=pace.stops.find(([start,end])=>time>=start&&time<=end);
    const sit=stop?smooth(5,14,time-stop[0])*smooth(4,11,stop[1]-time)*(1-photo):0;
    return {photo,sit};
  }
  let last=0, raf=0, heading=.67;
  function setPlaying(value) {
    playing=value&&arrived;
    if(!playing)hold=null;
    const [icon,title]=playing?['pause','暂停']:t>=data.duration?['replay','重播']:['play','播放'];
    $('playIcon').setAttribute('href','#i-'+icon);
    moving.setAttribute('aria-label',title);moving.title=title+' · 空格';
    if(playing&&!raf){last=0;raf=requestAnimationFrame(advance);}
  }
  function advance(now) {
    raf=0;
    if(!playing)return;
    const dt=last?clamp((now-last)/1000,0,.1):0;last=now;
    if(hold){
      hold.elapsed+=dt;
      if(hold.elapsed>=hold.hold)hold=null;
    }else{
      const next=Math.min(t+dt*Number(speed.value),data.duration);
      const cue=motionPreference.matches?null:poseMoments.find(item=>item.time>t&&item.time<=next);
      if(cue)hold={...cue,elapsed:0,from:gesturesAt(t)};
      t=cue?cue.time:next;
      if(t>=data.duration)setPlaying(false);
    }
    drawState(dt);
    if(playing)raf=requestAnimationFrame(advance);
  }
  moving.addEventListener('click',()=>{
    if(!playing&&t>=data.duration){t=0;drawState(0);}
    closeBubble();
    setPlaying(!playing);
  });
  seek.addEventListener('input',()=>{t=Number(seek.value);closeBubble();setPlaying(false);drawState(0);});
  function drawState(dt) {
    $('detailBtn').hidden=!following||!data.spots.length;
    const moment=atTime(t), earlier=atTime(Math.max(0,t-10)), ahead=atTime(Math.min(data.duration,t+10));
    const dx=ahead.x-earlier.x,dz=ahead.z-earlier.z;
    const walkSpeed=Math.hypot(dx,dz)/(t<10||t>data.duration-10?10:20);
    if(walkSpeed>.18){
      const angle=Math.atan2(dx,dz);
      const delta=Math.atan2(Math.sin(angle-heading),Math.cos(angle-heading));
      heading+=delta*(dt?Math.min(1,dt*6):1);
    }
    const u=clamp(1/view.scale,.09,1.3);
    const screenFactor=clamp(825/Math.min(frameH,frameW*1.06),1,2.35);
    const scale=visualScale*(50+96*u)*(1+(screenFactor-1)*Math.min(u*1.1,1));
    const gesture=gesturesAt(t);
    const blend=hold?smooth(0,.32,hold.elapsed):1;
    const photoPose=hold?THREE.MathUtils.lerp(hold.from.photo,gesture.photo,blend):gesture.photo;
    const sitPose=hold?THREE.MathUtils.lerp(hold.from.sit,gesture.sit,blend):gesture.sit;
    const gait=playing&&walkSpeed>.30 ? Math.sin(t*.078)*Math.min(.63,walkSpeed*.55)*(1-Math.max(sitPose,photoPose)):0;
    const flash=hold?.kind==='photo'&&!motionPreference.matches ? Math.max(0,1-Math.abs(hold.elapsed-.31)/.115):0;
    poseWalker(gait,sitPose,photoPose,flash);
    const y=ground(moment.x,moment.z);
    walkerPosition.set(moment.x,y+scale*(1.62-.33*sitPose),moment.z);
    avatar.position.set(moment.x,y+12*visualScale+Math.abs(gait)*scale*.075,moment.z);
    avatar.rotation.y=heading;avatar.scale.setScalar(scale);
    halo.position.set(moment.x,y+12*visualScale,moment.z);halo.scale.setScalar(scale*.66);
    walked.geometry.setDrawRange(0,(t>=data.duration?route.length-1:moment.i)*6);
    if(following&&!cameraFrame){
      const target=new THREE.Vector3(moment.x,y+50*visualScale,moment.z);
      view.target.lerp(target,dt?Math.min(1,dt*5):1);
    }
    experience.toggleAttribute('data-close',view.scale>1.38||following);
    updateCamera();if(!pure)updateMarkers();renderer.render(scene,camera);
    seek.value=Math.round(t);
    const clock=timeWithSeconds(t);
    seek.setAttribute('aria-valuetext',clock+'，海拔 '+Math.round(moment.h)+' 米');
    if($('status').textContent!==clock)$('status').textContent=clock;
    const heightText=Math.round(moment.h)+' m';
    if($('currentHeight').textContent!==heightText)$('currentHeight').textContent=heightText;
    $('previousMoment').disabled=t<.5;
    $('nextMoment').disabled=t>=data.duration-.5;
    selectStop(currentPhoto());
    const positionText=paceMode ? paceTiers[paceTierAt(t)][0] : (moment.dist/1000).toFixed(2)+' km';
    if($('km').textContent!==positionText)$('km').textContent=positionText;
    const action=!arrived?'':photoPose>.52?'正在拍照':sitPose>.58?'坐下休息':'';
    if(stateOutput.textContent!==action)stateOutput.textContent=action;
    stateOutput.hidden=!action;
    drawChart();
  }
  // Reserve space for stop markers before positioning the surrounding photos.
  markers.sort((a,b)=>(a.pause?0:a.photo?1:2)-(b.pause?0:b.photo?1:2));
  /*DETAILS*/
  resize();drawState(0);
  $('warning').hidden=true;
  prepareWelcome();
})();

