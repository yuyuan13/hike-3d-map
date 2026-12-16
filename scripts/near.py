"""Select one grounded example per scene type, keeping local map geometry separate."""
from math import hypot, atan2
from collections import defaultdict

TYPES = {
    'waterfall': ('林间飞瀑','瀑布落差、岩壁与水帘为示意。'),
    'bridge': ('溪上石桥','桥型、栏杆和溪岸为示意。'),
    'stone': ('青石小径','石板、路宽和沿途植被为示意。'),
    'ford': ('踏石过溪','涉水点的石块数量与间距为示意。'),
    'tea': ('山间茶垄','茶垄、坡度与远山为示意。')
}

def extract(frame,root,nodes,ways,tags):
    for node in root.findall('node'):
        info=tags(node)
        kind='waterfall' if info.get('waterway')=='waterfall' else 'ford' if info.get('ford') in ('yes','stepping_stones') or info.get('highway')=='ford' else None
        if kind:
            yield kind,info.get('name',''),[nodes[node.get('id')]]
    for info,ids in ways.values():
        if info.get('bridge') in ('yes','arch','boardwalk','viaduct','cantilever') and info.get('highway'):
            kind='bridge'
        elif info.get('ford') in ('yes','stepping_stones'):
            kind='ford'
        elif info.get('highway') in ('footway','steps','path','pedestrian','track') and info.get('surface') in ('paving_stones','sett','cobblestone','stone'):
            kind='stone'
        else:
            continue
        if len(ids)>1 and all(k in nodes for k in ids):
            yield kind,info.get('name',''),[nodes[k] for k in ids]

def select(frame,route,candidates,features,photos,config):
    if config.get('nearby',True) is False:
        return [],[],[]
    cells=defaultdict(list)
    walk=[frame.xy(p.lon,p.lat) for p in route]
    for j,(x,z) in enumerate(walk):
        cells[x//100,z//100].append(j)
    def nearest(x,z):
        possible=(j for a in (-1,0,1) for b in (-1,0,1) for j in cells.get((x//100+a,z//100+b),()))
        return min(((hypot(x-walk[j][0],z-walk[j][1]),j) for j in possible),default=(1e9,0))
    sites,chosen,notes=[],{},[]
    ims={p['filename']:j for j,p in enumerate(photos)}
    def add(kind,name,coords,manual=None):
        xy=[[round(v,2) for v in frame.xy(*p)] for p in coords]
        if not xy:return
        samples=[p for p,q in zip(xy,coords) if frame.contains(*q)]
        if not samples:return
        if kind=='bridge' and sum(hypot(x-u,z-v) for (x,z),(u,v) in zip(xy,xy[1:]))>125:return
        if kind=='bridge':samples=[[(xy[0][k]+xy[-1][k])/2 for k in range(2)]]
        (gap,j),center=min((nearest(*p),p) for p in samples)
        limit=150 if manual else 95 if kind in ('waterfall','tea') else 25
        if gap>limit:return
        before,after=walk[max(0,j-2)],walk[min(j+2,len(walk)-1)]
        angle=atan2(after[1]-before[1],after[0]-before[0])
        near=route[j].t
        if manual and manual.get('photo') in ims:
            pic=photos[ims[manual['photo']]]
            if hypot(*(a-b for a,b in zip(frame.xy(*pic['geo']),center)))<=150:near=pic['time']
        sites.append(dict(kind={'waterfall':'waterway','stone':'surface'}.get(kind,kind),xy=xy,center=center,time=near,angle=angle))
        if kind not in chosen or manual or (not chosen[kind][-1] and gap<chosen[kind][0]):
            chosen[kind]=(gap,len(sites)-1,name,manual)
        return True
    for kind,name,coords in candidates:
        if len(sites)<180:add(kind,name,coords)
    for kind,coords,name in features:
        if kind=='tea':add(kind,name,coords)
    for m in config.get('closeups',[]):
        ref=m.get('photo')
        coord=m.get('geo') or (photos[ims[ref]]['geo'] if ref in ims else None)
        if m.get('type') not in TYPES or not coord or not add(m['type'],m.get('place',''),[coord],m):
            notes.append('近景未采用，类型、坐标或路线距离不符合条件：'+str(m.get('type')))
    result=[]
    for i,(kind,(title,note)) in enumerate(TYPES.items()):
        if kind not in chosen:continue
        gap,k,name,m=chosen[kind]
        m=m or {}
        ref=m.get('photo')
        img=ims.get(ref)
        if img is not None and hypot(*(a-b for a,b in zip(frame.xy(*photos[img]['geo']),sites[k]['center'])))>150:img=None
        if ref and img is None:notes.append('未匹配对应实拍：'+ref)
        origin='素材标注' if m else '地图标记'
        result.append([k,str(name or config.get('place') or '沿线近景')[:30],str(m.get('title') or title)[:5],f'{origin}距轨迹约 {round(gap)} 米。'+note,img,i])
    result.sort(key=lambda s:sites[s[0]]['time'])
    return sites,result,notes
