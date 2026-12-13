"""Zamanlanmış koşunun GitHub tarafındaki gecikmesini ölçer.

GitHub'ın `schedule` tetikleyicisi "en iyi çaba" ile çalışır: iş, cron slotunda
değil, kuyruk boşaldığında başlar. Bu modül cron ifadesinden en son planlanan
slotu hesaplar; manifest böylece "planlanan an" ile "gerçek başlangıç" farkını
`dispatch.lag_seconds` olarak taşır. Ölçüm tahmin değil, aritmetiktir: slot cron
ifadesinden türetilir, başlangıç anı iş akışının kendi saatinden gelir.

Neden gerekli: iş akışı dosyasındaki cron `9,29,49 * * * *` olsa da teslimat
gecikebilir. Gecikme ölçülmeden `stale_after` eşikleri ya gereksiz gevşetilir
(veri taze görünür) ya da gereksiz sıkı kalır (taze veri "eski" görünür).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from collector import schema

# (ad, alt sınır, üst sınır) - dakika, saat, gün, ay, haftanın günü
_FIELDS = (
    ("minute", 0, 59),
    ("hour", 0, 23),
    ("day", 1, 31),
    ("month", 1, 12),
    ("weekday", 0, 7),
)

# Sekiz gün geriye bakmak, "1'inde" gibi aylık cron'ları da kapsar; bundan
# uzun tarama pratikte anlamsız (GitHub 60 günden eski slot teslim etmez).
_MAX_SCAN_MINUTES = 8 * 24 * 60


class CronError(ValueError):
    """Geçersiz cron ifadesi."""


def _expand(field: str, low: int, high: int) -> set[int]:
    """Tek bir cron alanını sayı kümesine açar: `*`, `a`, `a-b`, `a-b/n`, `*/n`."""
    values: set[int] = set()
    for part in field.split(","):
        part = part.strip()
        if not part:
            raise CronError(f"boş alan parçası: {field!r}")
        step = 1
        has_step = "/" in part
        if has_step:
            part, _, step_text = part.partition("/")
            try:
                step = int(step_text)
            except ValueError as exc:
                raise CronError(f"geçersiz adım: {field!r}") from exc
            if step <= 0:
                raise CronError(f"adım pozitif olmalı: {field!r}")
        if part == "*":
            start, end = low, high
        elif "-" in part:
            start_text, _, end_text = part.partition("-")
            try:
                start, end = int(start_text), int(end_text)
            except ValueError as exc:
                raise CronError(f"geçersiz aralık: {field!r}") from exc
        else:
            try:
                start = end = int(part)
            except ValueError as exc:
                raise CronError(f"geçersiz değer: {field!r}") from exc
            # `5/10` yaygın cron yorumunda `5-<üst>/10` demektir.
            if has_step:
                end = high
        if start < low or end > high or start > end:
            raise CronError(f"aralık dışı: {field!r} ({low}-{high})")
        values.update(range(start, end + 1, step))
    return values


def parse(expr: str) -> dict:
    """Cron ifadesini alan kümelerine çevirir. Beş alan zorunludur (UTC)."""
    parts = (expr or "").split()
    if len(parts) != 5:
        raise CronError(f"beş alan bekleniyordu: {expr!r}")
    parsed: dict[str, dict] = {}
    for (name, low, high), part in zip(_FIELDS, parts):
        values = _expand(part, low, high)
        if name == "weekday":
            # Standart cron 7'yi de pazar sayar; tekilleştir.
            values = {0 if value == 7 else value for value in values}
        parsed[name] = {"values": values, "any": part.strip() == "*"}
    return parsed


def _matches(parsed: dict, moment: datetime) -> bool:
    if moment.minute not in parsed["minute"]["values"]:
        return False
    if moment.hour not in parsed["hour"]["values"]:
        return False
    if moment.month not in parsed["month"]["values"]:
        return False
    day_ok = moment.day in parsed["day"]["values"]
    # Python pazartesi=1; cron pazar=0.
    weekday_ok = (moment.isoweekday() % 7) in parsed["weekday"]["values"]
    day_any = parsed["day"]["any"]
    weekday_any = parsed["weekday"]["any"]
    if day_any and weekday_any:
        return True
    if day_any:
        return weekday_ok
    if weekday_any:
        return day_ok
    # İkisi de kısıtlıysa cron "veya" uygular.
    return day_ok or weekday_ok


def last_slot(expr: str, now: datetime | None = None) -> datetime | None:
    """`now` anında veya öncesinde kalan en son planlanan slot (UTC, dakika hassasiyeti)."""
    parsed = parse(expr)
    moment = (now or schema.now_utc()).astimezone(timezone.utc).replace(second=0, microsecond=0)
    for _ in range(_MAX_SCAN_MINUTES + 1):
        if _matches(parsed, moment):
            return moment
        moment -= timedelta(minutes=1)
    return None


def dispatch(
    event: str | None,
    cron: str | None,
    started_at: datetime | None = None,
    previous_run_at: str | None = None,
) -> dict | None:
    """Koşunun tetikleyicisini ve zamanlama farkını özetler.

    `lag_seconds` yalnızca `schedule` olayında ve cron ayrıştırılabiliyorsa
    hesaplanır; elle tetiklemede `None` kalır. `gap_seconds` ise bir önceki
    koşudan bu yana geçen süredir ve düşen slotları görünür kılar.
    """
    event = (event or "").strip()
    if not event:
        return None
    started = (started_at or schema.now_utc()).astimezone(timezone.utc)
    cron = (cron or "").strip() or None
    entry = {
        "event": event,
        "cron": cron,
        "slot": None,
        "lag_seconds": None,
        "previous_run_at": previous_run_at or None,
        "gap_seconds": None,
    }
    if event == "schedule" and cron:
        try:
            slot = last_slot(cron, started)
        except CronError:
            slot = None
        if slot is not None:
            entry["slot"] = schema.iso(slot)
            entry["lag_seconds"] = max(0, int((started - slot).total_seconds()))
    if previous_run_at:
        try:
            previous = datetime.fromisoformat(previous_run_at.replace("Z", "+00:00"))
        except ValueError:
            previous = None
        if previous is not None:
            entry["gap_seconds"] = max(0, int((started - previous.astimezone(timezone.utc)).total_seconds()))
    return entry
