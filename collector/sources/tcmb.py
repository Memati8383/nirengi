"""TCMB gösterge kurlari. today.xml, hafta ici her is gunu guncellenir."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import datetime

from collector import http, schema

URL = "https://www.tcmb.gov.tr/kurlar/today.xml"


def _date(value: str | None) -> str | None:
    """TCMB 'gg.aa.yyyy' biçimini ISO tarihe çevirir."""
    if not value:
        return None
    try:
        return datetime.strptime(value.strip(), "%d.%m.%Y").strftime("%Y-%m-%d")
    except ValueError:
        return None


def collect() -> dict:
    raw = http.get_bytes(URL, timeout=20, max_bytes=4 * 1024 * 1024)
    upper = raw.upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        raise RuntimeError("TCMB XML beklenmeyen DTD/entity içeriyor")
    root = ET.fromstring(raw)

    rates = {}
    for cur in root.findall("Currency"):
        code = (cur.get("Kod") or "").strip().upper()
        if not code:
            continue
        buying = schema.as_float(cur.findtext("ForexBuying"))
        selling = schema.as_float(cur.findtext("ForexSelling"))
        if buying is None and selling is None:
            continue
        rates[code] = {
            "name": (cur.findtext("Isim") or code).strip(),
            "unit": schema.as_int(cur.findtext("Unit"), 1) or 1,
            "buying": buying,
            "selling": selling,
        }

    if not rates:
        raise RuntimeError("TCMB kur listesi boş")

    data = {
        "updated_at": schema.iso(),
        "fetched_at": schema.iso(),
        "source": "TCMB",
        "source_url": "https://www.tcmb.gov.tr/kurlar/today.xml",
        "date": _date(root.get("Tarih")),
        "bulletin": root.get("Bulten_No"),
        "note": "Gösterge kurları bilgi amaçlıdır; işlem dayanağı değildir.",
        "rates": rates,
    }
    return {
        "data": data,
        "count": len(rates),
        "note": f"{len(rates)} para birimi · bülten {data['bulletin'] or '—'}",
        "source_url": "https://www.tcmb.gov.tr/kurlar/today.xml",
    }
