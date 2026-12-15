"""Build an offline subscription report and a DataLens table from demo events."""
import argparse
import csv
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEADLINES = (10, 30, 60)
LABELS = {"ok": "Вовремя", "late": "С задержкой", "missing": "Нет отметки", "wait": "Ожидание"}
SQL = """
WITH orders AS (
 SELECT ref, MIN(CASE WHEN kind = 'paid' THEN t END) AS paid,
        MIN(CASE WHEN kind = 'grant' THEN t END) AS granted,
        SUM(kind = 'paid') - 1 AS repeats, SUM(kind = 'grant') AS grants
 FROM events WHERE t <= ? GROUP BY ref
)
SELECT ref, paid, granted, repeats, grants,
       COALESCE(granted, ?) - paid AS seconds
FROM orders ORDER BY paid, ref
"""


def seconds(s):
    if not isinstance(s, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]", s):
        raise ValueError(f"Нужно время ЧЧ:ММ:СС в пределах одних суток. Получено {s!r}")
    h, m, sec = map(int, s.split(":"))
    return 3600 * h + 60 * m + sec


def stamp(t):
    return "" if t is None else f"{t // 3600:02d}:{t // 60 % 60:02d}:{t % 60:02d}"


def status(done, duration, limit):
    if done:
        return "ok" if duration <= limit else "late"
    return "wait" if duration <= limit else "missing"


def collect(events, at):
    cutoff = seconds(at)
    timeline, records, result = {}, [], []
    for ref, kind, ts in events:
        if not isinstance(ref, str) or not re.fullmatch("[A-Z][0-9]{3,6}", ref):
            raise ValueError("Ожидается учебный идентификатор, например A120")
        if kind not in ("paid", "grant"):
            raise ValueError(f"{ref} — неизвестное событие {kind!r}")
        t = seconds(ts)
        if t <= cutoff:
            records.append((ref, kind, t))
            timeline.setdefault(ref, []).append((ts, kind))
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("CREATE TABLE events(ref TEXT, kind TEXT, t INTEGER)")
        db.executemany("INSERT INTO events VALUES (?,?,?)", records)
        for ref, paid, granted, repeats, grants, duration in db.execute(SQL, (cutoff, cutoff)):
            if paid is None or duration < 0 or grants > 1:
                raise ValueError(f"{ref} — проверьте порядок оплаты и число активаций")
            result.append(dict(ref=ref, paid=stamp(paid), granted=stamp(granted),
                               repeats=repeats, seconds=duration,
                               states={limit: status(grants, duration, limit) for limit in DEADLINES},
                               history=sorted(timeline[ref], key=lambda p: (p[0], p[1] == "grant"))))
    return result


def build(events, at, limit, dest):
    if limit not in DEADLINES:
        raise ValueError("Выберите 10, 30 или 60 секунд")
    orders = collect(events, at)
    if not orders:
        raise ValueError("К моменту среза нет оплат. Укажите более позднее время")
    dest.mkdir(exist_ok=True, parents=True)
    payload = dict(orders=orders, at=at, limit=limit, labels=LABELS, limits=DEADLINES)
    template = (HERE / "template.html").read_text(encoding="utf-8")
    html = template.replace("/*REPORT*/", json.dumps(payload, ensure_ascii=False))
    (dest / "index.html").write_text(html, encoding="utf-8")
    cols = ["ref", "paid", "granted", "repeats", "seconds", "state", "as_of", "limit_s"]
    data = [[o["ref"], o["paid"], o["granted"], o["repeats"], o["seconds"],
             LABELS[o["states"][limit]], at, limit] for o in orders]
    with (dest / "orders.csv").open("w", newline="", encoding="utf-8") as f:
        out = csv.writer(f)
        out.writerow(cols)
        out.writerows(data)
    head = ["Заказ", "Оплата", "Выдача", "Повторы", "Секунды", "Статус", "Срез", "Порог, с"]
    table = {"head": [dict(id=k, name=v) for k, v in zip(cols, head)],
             "rows": [{"cells": [{"value": value} for value in row]} for row in data]}
    js = "module.exports = " + json.dumps(table, indent=2, ensure_ascii=False) + ";\n"
    (dest / "prepare.js").write_text(js, encoding="utf-8")
    print(f"Заказов {len(data)}, повторов {sum(o['repeats'] for o in orders)}, порог {limit} с")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=HERE / "example.json")
    parser.add_argument("--at", default="10:05:00")
    parser.add_argument("--limit", type=int, choices=DEADLINES, default=30)
    parser.add_argument("--out", type=Path, default=HERE / "dist")
    args = parser.parse_args()
    try:
        build(json.loads(args.input.read_text(encoding="utf-8")), args.at, args.limit, args.out)
    except (ValueError, TypeError, OSError) as exc:
        parser.error(str(exc))
