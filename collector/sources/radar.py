"""RainViewer yağış radarı: son 2 saatin kareleri, anahtarsız.

Tarayıcı canlı olarak aynı uç noktayı okuyabilir (CORS açık); bu dosya
arşiv ve sağlık paneli içindir. Kare yolları kısa ömürlüdür, 15 dakikada
bir tazelenir.
"""
from __future__ import annotations

from collector import http, schema

URL = "https://api.rainviewer.com/public/weather-maps.json"


def collect() -> dict:
    payload = http.get_json(URL, timeout=20)
    radar = (payload or {}).get("radar") or {}
    past = radar.get("past") or []
    if not isinstance(past, list) or not past:
        raise RuntimeError("RainViewer kare listesi boş")

    frames = []
    for item in past[-13:]:
        path = (item or {}).get("path")
        when = schema.as_int(item.get("time")) if isinstance(item, dict) else None
        if not path or when is None:
            continue
        frames.append({"time": when, "path": path})

    if not frames:
        raise RuntimeError("RainViewer geçerli kare döndürmedi")

    data = {
        "type": "radar",
        "source": "RainViewer",
        "source_url": "https://www.rainviewer.com/api.html",
        "host": (payload or {}).get("host") or "https://tilecache.rainviewer.com",
        "frames": frames,
        "count": len(frames),
        "updated_at": schema.iso(),
        "label": "Yağış radarı",
    }
    return {
        "data": data,
        "count": len(frames),
        "note": f"{len(frames)} kare · son 2 saat",
        "source_url": "https://www.rainviewer.com/api.html",
    }
