#!/usr/bin/env python3
"""Generate a local, immersive 3D hike with connected media and a voxel walker."""
import argparse
from base64 import b64encode
from collections import Counter
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from html import escape
import json
from pathlib import Path
from statistics import median
import struct
from subprocess import SubprocessError
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from near import select as select_scenes
from geography import Frame, landcover, terrain
from media import placement, prepare, scan
from route import read_route, route_data

ASSETS = Path(__file__).resolve().parents[1]/'assets'


def display_zone(config, shots, offsets, frame):
    if config.get('timezone'):
        name = config['timezone']
        return ZoneInfo(name), name, 0, name
    offsets += [shot['when'].utcoffset() for shot in shots if shot['when'] and shot['when'].tzinfo and shot['when'].utcoffset()]
    if offsets:
        offset, _ = Counter(offsets).most_common(1)[0]
        minutes = round(offset.total_seconds()/60)
        sign = '+' if minutes >= 0 else '−'
        hours, remainder = divmod(abs(minutes),60)
        return timezone(offset),'UTC',minutes,f'UTC{sign}{hours:02d}:{remainder:02d}'
    try:
        from timezonefinder import TimezoneFinder
        name = TimezoneFinder().timezone_at(lng=frame.lon,lat=frame.lat)
        if name:
            return ZoneInfo(name),name,0,name
    except ImportError:
        pass
    return timezone.utc,'UTC',0,'UTC'


def pack(values, fmt):
    return b64encode(struct.pack(f'<{len(values)}{fmt}',*values)).decode()


def bundle(path, data, photos, videos, pace, labels):
    parts = []
    for name in ('array','geo','three'):
        parts.append('<!--\n'+(ASSETS/f'{name}-license.txt').read_text(encoding='utf-8')+'\n-->')
    for name in ('d3-array.min.js','d3-geo.min.js','three.min.js'):
        parts.append('<script>\n'+(ASSETS/name).read_text(encoding='utf-8')+'\n</script>')
    for name, obj in {'data':data,'photos':[],'personal-photos':photos,'personal-videos':videos,'pace-data':pace}.items():
        payload = json.dumps(obj,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
        parts.append(f'<script id="{name}" type="application/json">\n{payload}\n</script>')
    parts.append('<script>\n'+(ASSETS/'map.js').read_text(encoding='utf-8').replace('/*DETAILS*/',(ASSETS/'near.js').read_text(encoding='utf-8'))+'\n</script>')
    page = (ASSETS/'shell.html').read_text(encoding='utf-8')
    for key, value in labels.items():
        page = page.replace('{{'+key+'}}',value)
    path.write_text(page.replace('<!--BUNDLE-->','\n'.join(parts)),encoding='utf-8')


def generate(args, cache, target):
    config = json.loads(args.config.read_text(encoding='utf-8')) if args.config else {}
    points, start, dropped, offsets = read_route(args.gpx)
    frame = Frame(points)
    shots, issues = scan(args.media, args.out.resolve())
    tz, zone, offset, zone_label = display_zone(config,shots,offsets,frame)
    start_date = datetime.fromtimestamp(start,tz)
    end_date = datetime.fromtimestamp(start+points[-1].t,tz)
    duration = points[-1].t
    heights, sample_height, zoom = terrain(frame,cache)
    # Terrarium also contains bathymetry. Walkers see the water surface.
    route_heights = [p.h for p in points if p.h is not None]
    vicinity_height = median(route_heights) if route_heights else median(heights)
    if vicinity_height >= -15:
        heights = [max(0,h) for h in heights]
        original_sample = sample_height
        def sample_height(lon,lat):
            return max(0,original_sample(lon,lat))
    candidates=[]
    features, landmarks, land_note = landcover(frame,cache,args.osm,args.no_osm,candidates)
    rendered, breaks, pace, estimated_speed, synthetic_heights = route_data(points,frame,sample_height)
    dist = round(rendered[-1].distance)
    base = min(heights)
    relief = max(heights)-base
    camera_height = (median(heights)-base)*1.65
    heights = [round((h-base)*10) for h in heights]
    route = [value for p in rendered for value in (round((p.lon-frame.lon)*1e6),round((p.lat-frame.lat)*1e6),round(p.h*10),p.t,round(p.distance))]
    photos, videos, unplaced = [], [], len(issues)
    for index, shot in enumerate(shots,1):
        located = placement(shot,points,frame,start,tz)
        name = shot['path'].name
        if located is None:
            issues.append([name,'定位在路线范围外，或缺少能匹配轨迹的 GPS 与拍摄时间'])
            unplaced += 1
            continue
        title = config.get('captions',{}).get(name) or ('沿途视频' if shot['video'] else '沿途照片')
        try:
            row = prepare(shot,target,f'memory-{index:04}',located,title)
        except (OSError, ValueError, KeyError, TypeError, SubprocessError) as err:
            description = (getattr(err,'stderr',b'') or b'').decode(errors='replace').strip()
            issues.append([name, f'无法生成影像（{type(err).__name__}）'+(f'，{description[:300]}' if description else '')])
            unplaced += 1
            for partial in (target/'media').rglob(f'memory-{index:04}*'):
                partial.unlink()
            continue
        (videos if shot['video'] else photos).append(row)
    groves = []
    for grove in config.get('groves',[]):
        lon,lat = grove['geo']
        species = grove['species']
        if species not in ('maple','ginkgo') or not frame.contains(lon,lat):
            continue
        groves.append([lon,lat,max(15,min(150,grove.get('radius',60))),species,45])
        if grove.get('label'):
            landmarks.insert(0,[grove['label'],[lon,lat],'autumn'])
    if not photos and not videos and args.media:
        print('本次没有成功定位并生成的沿途影像。详情见生成报告。',flush=True)
    suggested_forest = bool(config.get('suggestForest',False))
    sites,spots,warnings=select_scenes(frame,rendered,candidates,features,photos,config)
    data = dict(sites=sites,spots=spots,center=[frame.lon,frame.lat],size=[frame.w,frame.d,frame.nx,frame.nz],
                elevation=pack(heights,'i'),route=pack(route,'i'),features=features,labels=landmarks,
                count=len(points),start=start,duration=duration,distance=dist,breaks=breaks,
                relief=relief, cameraHeight=camera_height,
                profile=[min(p.h for p in points)-4,max(p.h for p in points)+4],
                trip=dict(timezone=zone,offset=offset,key=sha256(args.gpx.read_bytes()).hexdigest()[:24],
                          outfit=config.get('outfit',{}),groves=groves,suggestForest=suggested_forest))
    map_labels = [('blue','水系')] if any(f[0] in ('water','stream') for f in features) else []
    if any(g[3]=='maple' for g in groves):
        map_labels.append(('red','红枫示意'))
    if any(f[0]=='tea' for f in features):
        map_labels.append(('green','茶园'))
    legend = ''.join(f'<span><i class="dot {color}"></i>{caption}</span>' for color,caption in map_labels)
    seconds = max(1,round(duration/96))
    speed_options = ''.join(f'<option value="{rate}"'+(' selected' if i==1 else '')+f'>{rate}×</option>'
                            for i,rate in enumerate(sorted({max(1,seconds//2),seconds,max(2,seconds*2),max(4,seconds*4)})))
    guess_count = sum(row['placement']=='time' for row in photos+videos)
    human_duration = f'{duration//3600:02d}:{duration//60%60:02d}:{duration%60:02d}'
    note = ' '.join(value for value in [land_note, f'{guess_count} 个影像点按拍摄时间估算。' if guess_count else '',
                                        f'{unplaced} 个影像未入图，详见生成报告。' if unplaced else ''] if value)
    label_values = dict(TITLE=escape(config.get('title') or '徒步纪行'),PLACE=escape(config.get('place') or '徒步地图'),
                        ISO_DATE=start_date.strftime('%Y-%m-%d'),DATE=start_date.strftime('%Y.%m.%d'),DISTANCE=f'{dist/1000:.2f}',DURATION=human_duration,
                        START_TIME=start_date.strftime('%H:%M'),END_TIME=end_date.strftime('%H:%M'),TZ=escape(zone_label),
                        PACE_NOTE='步速取约 17 秒中位数，缺少设备步速时用 GPS 估算。' if estimated_speed else '步速取 GPX 约 17 秒中位数。',
                        PROFILE_NOTE='海拔剖面优先使用 GPX，缺值由高程图块补足。' if synthetic_heights else '轨迹及海拔剖面来自 GPX。',
                        LEGEND=legend,DATA_NOTE=f'<span>{escape(note)}</span>' if note else '',PLAY_SPEEDS=speed_options)
    bundle(target/'index.html',data,photos,videos,pace,label_values)
    report = dict(closeups=[{'name':s[2],'time':sites[s[0]]['time'],'source':s[3],'comparison':photos[s[4]]['filename'] if s[4] is not None else None} for s in spots],closeup_notes=warnings,date=start_date.isoformat(),timezone=zone_label,points=len(points),invalid_points=dropped,distance_m=dist,
                  duration_seconds=duration,missing_elevation_samples=synthetic_heights,estimated_pace=estimated_speed,
                  dem_zoom=zoom,osm_features=len(features),osm_note=land_note,photos=len(photos),videos=len(videos),
                  point_placements=dict(Counter(row['placement'] for row in photos+videos)),issues=issues,
                  longest_stops_seconds=[b-a for a,b in pace['stops'][:3]])
    (target/'生成报告.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gpx',type=Path,required=True)
    parser.add_argument('--media',type=Path,nargs='*',default=[],help='hike photos, videos or folders')
    parser.add_argument('--config',type=Path,help='outfit, labels, title and optional timezone')
    parser.add_argument('--out',type=Path,required=True,help='new output directory')
    parser.add_argument('--cache',type=Path,default=Path.home()/'.cache'/'hike-3d-map')
    parser.add_argument('--osm',type=Path,help='optional local OpenStreetMap XML')
    parser.add_argument('--no-osm',action='store_true',help='render without OpenStreetMap features')
    args = parser.parse_args()
    if args.out.exists():
        parser.error(f'输出目录已存在，请指定新目录：{args.out}')
    for source in [args.gpx,*args.media,*[p for p in (args.config,args.osm) if p]]:
        if not source.exists():
            parser.error(f'输入路径不存在：{source}')
    args.cache.mkdir(parents=True,exist_ok=True)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory(dir=args.out.parent,prefix='.hike-') as scratch:
        target = Path(scratch)/'map'
        target.mkdir()
        report = generate(args,args.cache,target)
        target.rename(args.out)
    print(json.dumps(report,ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main()
