"""Resmî Gazete günlük fihristi.

Ana sayfadaki HTML fihristi ayrıştırılır: bölüm başlıkları (html-title),
alt başlıklar (html-subtitle) ve bağlantılı maddeler (fihrist-item).
Tam metin ve ekler kaynak sitede kalır; burada yalnızca başlık ve bağlantı
tutulur.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser

from collector import http, schema

URL = "https://www.resmigazete.gov.tr/"
BASE = "https://www.resmigazete.gov.tr"
TR = timezone(timedelta(hours=3))


class _FihristParser(HTMLParser):
    """Fihrist maddelerini bölüm ve alt başlık sırasıyla toplar."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sections: list[dict] = []
        self.chapter: str | None = None
        self.subtitle: str | None = None
        self._div_depth = 0
        self._capture: str | None = None
        self._capture_depth = 0
        self._buf: list[str] = []
        self._item: dict | None = None
        self._item_depth = 0
        self._in_link = False
        self.issue_no: str | None = None
        self._issue_buf: list[str] | None = None

    def _section(self) -> dict:
        title = self.subtitle or self.chapter or "Fihrist"
        for section in self.sections:
            if section["title"] == title and section["chapter"] == self.chapter:
                return section
        section = {"title": title, "chapter": self.chapter, "items": []}
        self.sections.append(section)
        return section

    def handle_starttag(self, tag: str, attrs) -> None:
        # Sayı numarası başlıktaki ayrı bir span'da durur:
        # "12 Aralık 2026 Tarihli ve 33458 Sayılı Resmî Gazete".
        if tag == "span" and dict(attrs).get("id") == "spanGazeteTarih":
            self._issue_buf = []
            return
        if tag == "div":
            self._div_depth += 1
            cls = dict(attrs).get("class") or ""
            if "html-title" in cls and self._capture is None:
                self._capture, self._capture_depth, self._buf = "title", self._div_depth, []
            elif "html-subtitle" in cls and self._capture is None:
                self._capture, self._capture_depth, self._buf = "subtitle", self._div_depth, []
            elif "fihrist-item" in cls and self._item is None:
                self._item = {"href": None, "text": []}
                self._item_depth = self._div_depth
        elif tag == "a" and self._item is not None:
            self._in_link = True
            self._item["href"] = dict(attrs).get("href")

    def handle_data(self, data: str) -> None:
        if self._issue_buf is not None:
            self._issue_buf.append(data)
        elif self._capture is not None:
            self._buf.append(data)
        elif self._item is not None and self._in_link:
            self._item["text"].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "span":
            if self._issue_buf is not None:
                text = " ".join("".join(self._issue_buf).split())
                match = re.search(r"(\d{3,})\s*Say", text)
                if match:
                    self.issue_no = match.group(1)
                self._issue_buf = None
            return
        if tag == "a":
            self._in_link = False
        elif tag == "div":
            if self._capture is not None and self._div_depth == self._capture_depth:
                text = " ".join("".join(self._buf).split())
                if self._capture == "title":
                    self.chapter = text or self.chapter
                    self.subtitle = None
                else:
                    self.subtitle = text or None
                self._capture, self._buf = None, []
            if self._item is not None and self._div_depth == self._item_depth:
                title = " ".join("".join(self._item["text"]).split()).lstrip("--- ").strip()
                href = schema.safe_url(self._item["href"], base=BASE + "/")
                if title and href:
                    section = self._section()
                    if not any(item["url"] == href for item in section["items"]):
                        section["items"].append({"title": title, "url": href})
                self._item = None
            self._div_depth -= 1


def _date_from_links(sections: list[dict]) -> str | None:
    for section in sections:
        for item in section["items"]:
            match = re.search(r"/(\d{8})-\d+\.pdf", item["url"])
            if match:
                raw = match.group(1)
                return f"{raw[0:4]}-{raw[4:6]}-{raw[6:8]}"
    return None


def collect() -> dict:
    text = http.get_text(URL, timeout=30)
    parser = _FihristParser()
    parser.feed(text)
    parser.close()

    sections = [s for s in parser.sections if s["items"]]
    if not sections:
        # Sayfa geldi ama beklenen sınıflar yoksa HTML yapısı değişmiş
        # olabilir; bunu "bugün fihrist yok"tan ayır.
        if "fihrist" not in text.lower():
            raise RuntimeError("Resmî Gazete fihristi tanınmadı (sayfa yapısı değişmiş olabilir)")
        raise RuntimeError("Resmî Gazete fihristi boş")

    total = sum(len(s["items"]) for s in sections)
    today = datetime.now(TR).strftime("%Y-%m-%d")
    data = {
        "updated_at": schema.iso(),
        "fetched_at": schema.iso(),
        "source": "Resmî Gazete",
        "source_url": URL,
        "date": _date_from_links(sections) or today,
        "issue_no": parser.issue_no,
        "note": "Günlük fihrist; tam metin ve ekler resmigazete.gov.tr adresindedir.",
        "sections": sections,
        "count": total,
    }
    return {
        "data": data,
        "count": total,
        "note": f"{len(sections)} bölüm · {total} başlık",
        "source_url": URL,
    }
