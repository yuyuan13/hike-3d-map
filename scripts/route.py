"""Read timed GPX lanes and aggregate elapsed time, speed, and stops."""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime
from math import hypot, isfinite
from statistics import median
import xml.etree.ElementTree as ET


@dataclass
class Point:
    lon: float
    lat: float
    h: float | None
    dt: datetime
    speed: float | None
    segment: int
    t: int = 0
    distance: float = 0


def number(value):
    try:
        value = float(value)
        return value if isfinite(value) else None
    except (TypeError, ValueError):
        return None


def read_route(path):
    root = ET.parse(path).getroot()
    points, dropped, offsets = [], 0, []
    for segment, lane in enumerate(root.findall('.//{*}trkseg')):
        for raw in lane.findall('{*}trkpt'):
            stamp = raw.findtext('{*}time')
            lon, lat = number(raw.get('lon')), number(raw.get('lat'))
            if stamp is None or lon is None or lat is None or abs(lon)>180 or abs(lat)>90:
                dropped += 1
                continue
            dt = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
            if dt.tzinfo is None:
                raise ValueError('GPX 时间缺少时区偏移，请先补齐为 ISO 8601 时间')
            if dt.utcoffset():
                offsets.append(dt.utcoffset())
            speed = number(raw.findtext('.//{*}speed'))
            points.append(Point(lon, lat, number(raw.findtext('{*}ele')), dt, speed if speed is not None and speed >= 0 else None, segment))
    points.sort(key=lambda p: p.dt)
    if len(points) < 2:
        raise ValueError('需要含两个或以上有效时间点的 GPX 徒步记录')
    start = int(points[0].dt.timestamp())
    per_second = {}
    for p in points:
        p.t = int(p.dt.timestamp()) - start
        per_second.setdefault(p.t, p)
    if len(per_second) < 2:
        raise ValueError('GPX 的有效记录必须跨越至少一秒')
    return list(per_second.values()), start, dropped, offsets


def route_data(points, frame, sample_height):
    speeds = [p.speed for p in points]
    gps_speed_used = False
    rendered = []
    breaks = []
    distance = 0
    missing_elevation = 0
    last = None
    for i, point in enumerate(points):
        if last and point.segment == last.segment and point.t-last.t <= 60:
            change = hypot((point.lon-last.lon)*frame.sx, (point.lat-last.lat)*111195)
            distance += change
            if speeds[i] is None and point.t-last.t <= 15:
                speeds[i] = change / (point.t-last.t)
                gps_speed_used = True
        elif last:
            if rendered[-1] is not last:
                rendered.append(last)
            breaks.append(point.t)
        point.distance = distance
        if point.h is None:
            point.h = sample_height(point.lon, point.lat)
            missing_elevation += 1
        if not rendered or point.t in breaks or point.t-rendered[-1].t >= 3 or i == len(points)-1:
            rendered.append(point)
        last = point

    intervals = []
    for i, (point, following) in enumerate(zip(points, points[1:])):
        tier = 4
        if point.segment == following.segment and following.t - point.t <= 15:
            good = [speed for j, speed in enumerate(speeds[max(0,i-8):i+9],start=max(0,i-8))
                    if speed is not None and points[j].segment == point.segment and abs(points[j].t-point.t)<=8]
            if good:
                tier = bisect_right([.9, 3, 4.8], median(good)*3.6)
        if intervals and intervals[-1][2] == tier:
            intervals[-1][1] = following.t
        else:
            intervals.append([point.t, following.t, tier])
    merged = []
    for i, (a,b,tier) in enumerate(intervals):
        if tier in (1,2) and b-a <= 8 and 0<i<len(intervals)-1 and intervals[i-1][2]==intervals[i+1][2]==0:
            tier = 0
        if merged and merged[-1][2] == tier:
            merged[-1][1] = b
        else:
            merged.append([a,b,tier])
    stops = sorted(([a,b] for a,b,tier in merged if tier==0 and b-a>=60), key=lambda stop: (stop[0]-stop[1],stop[0]))
    return rendered, breaks, {'intervals':merged,'stops':stops}, gps_speed_used, missing_elevation
