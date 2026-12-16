"""Locate and prepare personal photos and clips for a local map."""
from datetime import datetime
from io import BytesIO
from math import hypot
from pathlib import Path
import json
import re
import shutil
import subprocess

from PIL import Image, ImageOps

try:
    from pillow_heif import register_heif_opener
except ImportError:
    pass
else:
    register_heif_opener()

PHOTOS = {'.jpg','.jpeg','.png','.webp','.heic','.heif','.tif','.tiff'}
VIDEOS = {'.mov','.mp4','.m4v','.webm','.mkv'}


def camera_time(value):
    normalized = re.sub(r'([+-]\d{2})(\d{2})$', r'\1:\2',value.strip().replace('Z','+00:00'))
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def image_tags(path):
    with Image.open(path) as image:
        exif = image.getexif()
        gps = exif.get_ifd(34853)
        capture = exif.get_ifd(34665)
        if all(key in gps for key in (1,2,3,4)):
            def coord(key, ref):
                negative = gps[ref] in ('S','W',b'S',b'W')
                return (-1 if negative else 1)*sum(float(value)/60**i for i,value in enumerate(gps[key]))
            geo = [coord(4,3),coord(2,1)]
        else:
            geo = None
        when = None
        if capture.get(36867) or exif.get(306):
            raw = capture.get(36867) or exif[306]
            offset = capture.get(36881) or capture.get(36880) or ''
            when = camera_time(raw[:10].replace(':','-')+raw[10:]+offset.strip())
        if when is None and gps.get(29) and gps.get(7):
            h, m, s = (int(x) for x in gps[7])
            when = camera_time(gps[29].replace(':','-')+f'T{h:02}:{m:02}:{s:02}+00:00')
    return geo, when


def video_metadata(path):
    raw = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(path)]))
    stream = next(stream for stream in raw['streams'] if stream['codec_type']=='video' and not stream.get('disposition',{}).get('attached_pic'))
    tags = {key.lower():value for key,value in {**stream.get('tags',{}),**raw['format'].get('tags',{})}.items()}
    coord = tags.get('com.apple.quicktime.location.iso6709') or tags.get('location') or tags.get('location-eng') or ''
    values = re.findall(r'[+-]\d+(?:\.\d+)?', coord)
    geo = [float(values[1]),float(values[0])] if len(values) >= 2 else None
    when = camera_time(tags.get('com.apple.quicktime.creationdate','')) or camera_time(tags.get('creation_time',''))
    return geo, when, raw, stream


def scan(paths, exclude=None):
    paths = sorted({p.resolve() for item in paths for p in (item.rglob('*') if item.is_dir() else [item])
                    if p.is_file() and p.suffix.lower() in PHOTOS|VIDEOS
                    and (exclude is None or not p.resolve().is_relative_to(exclude))})
    shots, issues = [], []
    for path in paths:
        try:
            video = path.suffix.lower() in VIDEOS
            geo, when, *details = video_metadata(path) if video else image_tags(path)
            shots.append(dict(path=path, video=video, geo=geo, when=when, details=details))
        except (OSError, ValueError, StopIteration, subprocess.SubprocessError) as err:
            issues.append([path.name, f'无法读取影像（{type(err).__name__}）'])
    return shots, issues


def placement(shot, points, frame, start, tz):
    coord, when = shot['geo'], shot['when']
    if when is not None:
        if when.tzinfo is None:
            when = when.replace(tzinfo=tz)
        capture = round(when.timestamp())
        relative = capture-start
    else:
        capture = relative = None
    if coord is not None:
        if not frame.contains(*coord):
            return None
        x,z = frame.xy(*coord)
        best = (float('inf'),None)
        for a,b in zip(points,points[1:]):
            ax,az = frame.xy(a.lon,a.lat)
            bx,bz = frame.xy(b.lon,b.lat)
            dx,dz = bx-ax,bz-az
            fraction = max(0,min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz or 1)))
            if a.segment != b.segment or b.t-a.t>60:
                fraction = 0 if hypot(x-ax,z-az)<hypot(x-bx,z-bz) else 1
            distance = hypot(x-ax-fraction*dx,z-az-fraction*dz)
            t = a.t+fraction*(b.t-a.t)
            if distance<best[0]:
                best = distance,t
        if best[0]>max(300,min(650,.15*max(frame.w,frame.d))):
            return None
        # Only prefer camera time when it agrees with position, including return passes.
        nearby = min(points,key=lambda point: abs(point.t-relative)) if relative is not None else None
        if nearby is not None and 0<=relative<=points[-1].t and abs(nearby.t-relative)<=35:
            nx,nz = frame.xy(nearby.lon,nearby.lat)
            if hypot(nx-x,nz-z) <= max(100,best[0]+45):
                return coord,relative,capture,'gps'
        return coord,round(best[1]),capture,'gps'
    if relative is None or relative<0 or relative>points[-1].t:
        return None
    nearest = min(points,key=lambda point:abs(point.t-relative))
    if abs(nearest.t-relative)>20:
        return None
    return [nearest.lon,nearest.lat],relative,capture,'time'


def ffmpeg(source, *args):
    return subprocess.run(['ffmpeg','-loglevel','error','-nostdin','-y','-i',str(source),*map(str,args)],
                   check=True, capture_output=True).stdout


def prepare(shot, target, identifier, located, caption):
    source = shot['path']
    geo, time, capture, method = located
    original = target/'media'/'originals'/(identifier + source.suffix.lower())
    original.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(source,original)
    relative = lambda path: path.relative_to(target).as_posix()
    thumbnail = target/'media'/(identifier+'.webp')
    data = dict(id=identifier,filename=source.name,name=caption,geo=geo,time=time,capture=capture,
                placement=method,original=relative(original),image=relative(thumbnail),video=shot['video'])
    if shot['video']:
        raw, stream = shot['details']
        preview = target/'media'/(identifier+'-preview.mp4')
        playback = target/'media'/(identifier+'-full.mp4')
        audio = next((s['codec_name'] for s in raw['streams'] if s['codec_type']=='audio'), None)
        ffmpeg(source,'-map','0:V:0','-an','-t','12','-vf',"fps=20,scale='min(640,iw)':-2",
               '-pix_fmt','yuv420p','-c:v','libx264','-preset','fast','-crf','26','-map_metadata','-1','-movflags','+faststart',preview)
        params = ['-map','0:V:0','-map','0:a:0?','-sn','-dn']
        copy_video = stream['codec_name']=='h264' and stream.get('pix_fmt')=='yuv420p' and stream['width']%2==0 and stream['height']%2==0
        ffmpeg(source,*params,'-c:v','copy' if copy_video else 'libx264',
               *([] if copy_video else ['-preset','fast','-crf','18','-pix_fmt','yuv420p','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2']),
               '-c:a','copy' if audio in (None,'aac') else 'aac','-map_metadata','-1','-movflags','+faststart',playback)
        poster = ffmpeg(preview,'-frames:v','1','-c:v','png','-f','image2pipe','pipe:1')
        with Image.open(BytesIO(poster)) as still:
            still.save(thumbnail,'WEBP',quality=83)
        width,height = stream['width'],stream['height']
        if any(abs(side.get('rotation',0))%180==90 for side in stream.get('side_data_list',[])):
            width,height = height,width
        data.update(width=width,height=height,duration=float(raw['format']['duration']),preview=relative(preview),playback=relative(playback))
    else:
        with Image.open(source) as raw:
            photo = ImageOps.exif_transpose(raw).convert('RGB')
        data.update(width=photo.width,height=photo.height)
        if source.suffix.lower() not in {'.jpg','.jpeg','.png','.webp'}:
            view = target/'media'/(identifier+'-full.jpg')
            photo.save(view,quality=95)
            data['displayOriginal'] = relative(view)
        photo.thumbnail((960,960),Image.Resampling.LANCZOS)
        photo.save(thumbnail,'WEBP',quality=83)
    return data
