#!/usr/bin/env python3
"""
Export a solo transcription from the Weimar Jazz Database (wjazzd.db, ODbL)
into the JSON format imported by Jazz Band's Practice Hub.

Usage:
  python3 scripts/export_wjd.py path/to/wjazzd.db --list
  python3 scripts/export_wjd.py path/to/wjazzd.db --melid 1 --out solo.json
  python3 scripts/export_wjd.py path/to/wjazzd.db --search "Miles" --out miles.json

License note:
  The Weimar Jazz Database is released under the Open Data Commons Open Database License (ODbL):
  https://jazzomat.hfm-weimar.de/dbformat/dboverview.html
  Preserve attribution when sharing exported JSON files.
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
from pathlib import Path
from typing import Any


def parse_beats(row_dict: dict[str, Any]) -> tuple[int, float]:
    bar = int(row_dict.get("bar") or 1)
    beat = float(row_dict.get("beat") or 1) - 1.0
    tatum = float(row_dict.get("tatum") or 0)
    subtatum = float(row_dict.get("subtatum") or 0)
    beat_pos = max(0.0, beat + (tatum * 0.25 if tatum > 0 else 0.0) + (subtatum * 0.0625 if subtatum > 0 else 0.0))
    return max(1, bar), round(beat_pos, 3)


def chunk_phrases(solo_id: str, notes: list[dict[str, Any]], bars_per_chunk: int = 4) -> list[dict[str, Any]]:
    if not notes:
        return []
    min_bar = min(n["bar"] for n in notes)
    max_bar = max(n["bar"] for n in notes)
    phrases: list[dict[str, Any]] = []
    for start in range(min_bar, max_bar + 1, bars_per_chunk):
        end = min(max_bar, start + bars_per_chunk - 1)
        chunk = [n for n in notes if start <= n["bar"] <= end]
        if not chunk:
            continue
        chords = []
        for b in range(start, end + 1):
            seen = []
            for n in chunk:
                c = n.get("chord")
                if n["bar"] == b and c and c not in seen:
                    seen.append(c)
            chords.append(" / ".join(seen) if seen else "–")
        phrases.append(
            {
                "id": f"{solo_id}:b{start}-{end}",
                "title": f"Bars {start}–{end}",
                "barStart": start,
                "barEnd": end,
                "chords": chords,
                "notes": chunk,
            }
        )
    return phrases


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "solo"


def list_solos(conn: sqlite3.Connection, search: str | None = None, limit: int = 40) -> None:
    cur = conn.cursor()
    if search:
        like = f"%{search}%"
        rows = cur.execute(
            """
            SELECT melid, performer, title, instrument, style, avgtempo, key
            FROM solo_info
            WHERE performer LIKE ? OR title LIKE ? OR instrument LIKE ?
            ORDER BY melid
            LIMIT ?
            """,
            (like, like, like, limit),
        ).fetchall()
    else:
        rows = cur.execute(
            """
            SELECT melid, performer, title, instrument, style, avgtempo, key
            FROM solo_info
            ORDER BY melid
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    for r in rows:
        print(f"{r[0]:>4} | {r[1]} — {r[2]} ({r[3]}, {r[4]}, {round(r[5] or 0)} BPM, key {r[6]})")


def export_solo(conn: sqlite3.Connection, melid: int, bars_per_chunk: int) -> dict[str, Any]:
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    info = cur.execute("SELECT * FROM solo_info WHERE melid = ?", (melid,)).fetchone()
    if info is None:
        raise SystemExit(f"No solo found for melid={melid}")

    rows = cur.execute(
        """
        SELECT onset, duration, pitch, bar, beat, tatum, subtatum, chord
        FROM melody
        WHERE melid = ?
        ORDER BY onset
        """,
        (melid,),
    ).fetchall()

    bpm = float(info["avgtempo"] or 140.0)
    sec_per_beat = 60.0 / bpm if bpm > 0 else 0.5
    notes: list[dict[str, Any]] = []
    for row in rows:
        d = dict(row)
        pitch = d.get("pitch")
        if pitch is None:
            continue
        bar, beat_pos = parse_beats(d)
        dur_beats = max(0.25, round(float(d.get("duration") or sec_per_beat) / sec_per_beat, 3))
        entry: dict[str, Any] = {
            "bar": bar,
            "beat": beat_pos,
            "dur": dur_beats,
            "midi": int(round(float(pitch))),
        }
        chord = d.get("chord")
        if chord and str(chord).strip():
            entry["chord"] = str(chord).strip()
        notes.append(entry)

    max_bar = max((n["bar"] for n in notes), default=1)
    form: list[list[str]] = []
    for b in range(1, max_bar + 1):
        bar_chords: list[str] = []
        for n in notes:
            c = n.get("chord")
            if n["bar"] == b and c and (not bar_chords or bar_chords[-1] != c):
                bar_chords.append(c)
        form.append(bar_chords or ["NC"])

    title = f"{info['title']} (Solo)"
    artist = str(info["performer"] or "Unknown")
    solo_id = f"wjd-{melid}-{slugify(title)}"
    return {
        "id": solo_id,
        "title": title,
        "artist": artist,
        "instrument": str(info["instrument"] or "Solo"),
        "style": str(info["style"] or "Swing"),
        "bpm": round(bpm),
        "key": str(info["key"] or "C"),
        "source": "wjd",
        "license": "ODbL — Weimar Jazz Database (Jazzomat Research Project)",
        "form": form,
        "phrases": chunk_phrases(solo_id, notes, bars_per_chunk=bars_per_chunk),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export Weimar Jazz Database solos to Jazz Band JSON.")
    parser.add_argument("db", type=Path, help="Path to wjazzd.db")
    parser.add_argument("--list", action="store_true", help="List available solos")
    parser.add_argument("--search", type=str, help="Filter solos by performer, title, or instrument")
    parser.add_argument("--melid", type=int, help="melid of the solo to export")
    parser.add_argument("--bars", type=int, default=4, help="Bars per practice chunk (default: 4)")
    parser.add_argument("--out", type=Path, help="Output JSON file path")
    args = parser.parse_args()

    if not args.db.exists():
        raise SystemExit(f"Database file not found: {args.db}")

    conn = sqlite3.connect(str(args.db))
    try:
        if args.list or (args.melid is None and args.search):
            list_solos(conn, search=args.search)
            return
        if args.melid is None:
            raise SystemExit("Provide --list or --melid <id>.")
        data = export_solo(conn, args.melid, bars_per_chunk=max(1, args.bars))
        text = json.dumps(data, ensure_ascii=False, indent=2)
        if args.out:
            args.out.write_text(text + "\n", encoding="utf-8")
            print(f"Wrote {args.out} ({len(data['phrases'])} phrases).")
        else:
            print(text)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
