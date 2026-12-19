#!/usr/bin/env python3
"""
Deterministic, idempotent script to merge/split legacy TOEIC Trainer rule files
into 14 unified JSON files and rebuild data/manifest.json.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
RULES_DIR = REPO_ROOT / "data" / "rules"
MANIFEST_PATH = REPO_ROOT / "data" / "manifest.json"

SUPERSEDED_FILES = [
    "time-markers.json",
    "depuis-for-since.json",
    "for-during-while-ago-since-there-is.json",
    "modals-can-cant-cant-have-be-able-to.json",
    "could-couldnt-could-have-was-able-to.json",
]

THERE_IT_ANSWER_RE = re.compile(r"^(there|is there|are there|it is|it's|is it)\b", re.IGNORECASE)

META_LEAK_CHECK_RE = re.compile(
    r"\bgrammar sheet\b|textbook\s+(?:example|rule|contrast|note|sheet)|mirroring the (?:exact )?textbook",
    re.IGNORECASE,
)

# Ordered regex replacements to remove meta-references to textbook / grammar sheet
# while keeping natural English grammar explanations intact.
WHY_CLEANUP_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # "mirroring the textbook's ... ('...'), " and "mirroring the textbook 'Be careful!' note ('...'), "
    (
        re.compile(
            r"\bmirroring the textbook(?:'s|’s)?\s+(?:'[^']*'\s+)?[^(]+?\([^)]*\)\s*,?\s*",
            re.IGNORECASE,
        ),
        "",
    ),
    # "mirroring the (exact) textbook example ('...'), " / "'...',"
    (
        re.compile(
            r"\bmirroring the (?:exact )?textbook example\s*(?:\([^)]*\)|'[^']*'|\"[^\"]*\")\s*,?\s*",
            re.IGNORECASE,
        ),
        "",
    ),
    # "textbook example ('...'): " / "textbook example (...): "
    (
        re.compile(
            r"\btextbook example\s*(?:\([^)]*\)|'[^']*'|\"[^\"]*\")\s*[:,]?\s*",
            re.IGNORECASE,
        ),
        "",
    ),
    # "textbook rule: " / "textbook contrast: " / "textbook note: "
    (
        re.compile(r"\btextbook (?:rule|contrast|note)\s*[:,]?\s*", re.IGNORECASE),
        "",
    ),
    # "(as )?(noted|highlighted) on the grammar sheet (...), "
    (
        re.compile(
            r"\b(?:as\s+)?(?:noted|highlighted)\s+on\s+the\s+grammar\s+sheet(?:\s*\([^)]*\))?\s*[:,]?\s*",
            re.IGNORECASE,
        ),
        "",
    ),
    # "mirrors the grammar sheet example (...)"
    (
        re.compile(
            r"\bmirrors\s+the\s+grammar\s+sheet\s+example(?:\s*\([^)]*\))?\s*",
            re.IGNORECASE,
        ),
        "is used ",
    ),
    # "(also )?explicitly (flagged|forbidden) on the grammar sheet (...): "
    (
        re.compile(
            r"\b(?:also\s+)?explicitly\s+(?:flagged|forbidden)\s+on\s+the\s+grammar\s+sheet(?:\s*\([^)]*\))?\s*[:,]?\s*",
            re.IGNORECASE,
        ),
        "",
    ),
    # "(a classic |double-auxiliary )?error explicitly warned against on the grammar sheet (...): "
    (
        re.compile(
            r"\b(?:a\s+classic\s+|double-auxiliary\s+)?error\s+explicitly\s+warned\s+against\s+on\s+the\s+grammar\s+sheet(?:\s*\([^)]*\))?\s*[:,]?\s*",
            re.IGNORECASE,
        ),
        "classic auxiliary error: ",
    ),
    # Fallback for any remaining "on the grammar sheet"
    (
        re.compile(
            r",?\s*\b(?:as\s+)?(?:explicitly\s+)?(?:warned against|flagged|forbidden|noted|highlighted|mentioned)?\s*on\s+the\s+grammar\s+sheet(?:\s*\([^)]*\))?\s*[:,]?\s*",
            re.IGNORECASE,
        ),
        " ",
    ),
    # Fallback for any remaining standalone "grammar sheet"
    (
        re.compile(r"\bgrammar\s+sheet\b", re.IGNORECASE),
        "grammar rule",
    ),
]


def clean_why(text: str) -> str:
    s = str(text or "").strip()
    for pat, repl in WHY_CLEANUP_PATTERNS:
        s = pat.sub(repl, s)
    # Fix punctuation/spacing artifacts after stripping phrases right after "</b>: "
    s = re.sub(r"(</b>:\s*)[,.;:]+\s*", r"\1", s)
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"\s+([,.;:!?])", r"\1", s)
    s = re.sub(r",\s*\.", ".", s)
    s = re.sub(r":\s*:", ":", s)
    s = re.sub(r"\.\s*<br>", ".<br>", s)
    # If removing a prefix left lowercase right after "</b>: " leave as-is (consistent style in repo)
    # Just remove accidental trailing comma before <br> or end
    s = re.sub(r",\s*(<br>|$)", r".\1", s)
    # Remove empty trailing/double punctuation like "classic auxiliary error: classic auxiliary error:"
    s = re.sub(r"(classic auxiliary error:\s*)+", "classic auxiliary error: ", s, flags=re.IGNORECASE)
    # Clean "a classic auxiliary error:" -> "a classic auxiliary error:"
    s = re.sub(r"\ba\s+classic auxiliary error:", "a classic auxiliary error:", s, flags=re.IGNORECASE)
    # Clean "</b>: . " -> "</b>: "
    s = re.sub(r"(</b>:\s*)\.\s+", r"\1", s)
    # Clean "</b>: for example " / leading "for " etc. untouched
    return s.strip()


def strip_block_prefix(title: str) -> str:
    return re.sub(r"^\d+\.\s*", "", str(title or "").strip()).strip()


def build_parts(blocks: list[str]) -> list[str]:
    return [f"{i + 1}. {b}" for i, b in enumerate(blocks)]


def read_rule_items(data: dict[str, Any]) -> tuple[list[str], list[dict[str, Any]]]:
    """Read blocks and normalized question dicts from either legacy or unified format."""
    raw_blocks = data.get("blocks") or []
    blocks = [strip_block_prefix(b) for b in raw_blocks]
    items: list[dict[str, Any]] = []

    if isinstance(data.get("questions"), list):
        for q in data["questions"]:
            blk = int(q.get("block", 0))
            wrongs = [str(x).strip() for x in q.get("w", [])]
            items.append(
                {
                    "block": blk,
                    "q": str(q.get("q") or "").strip(),
                    "a": str(q.get("a") or "").strip(),
                    "w": wrongs,
                    "why": clean_why(q.get("why") or ""),
                }
            )
    elif isinstance(data.get("q"), list):
        map_str = str(data.get("map") or "")
        whys = data.get("why") if isinstance(data.get("why"), list) else []
        for idx, qt in enumerate(data["q"]):
            blk = int(map_str[idx]) if idx < len(map_str) and map_str[idx].isdigit() else 0
            raw_why = qt[5] if len(qt) > 5 else (whys[idx] if idx < len(whys) else "")
            items.append(
                {
                    "block": blk,
                    "q": str(qt[0]).strip(),
                    "a": str(qt[1]).strip(),
                    "w": [str(qt[2]).strip(), str(qt[3]).strip(), str(qt[4]).strip()],
                    "why": clean_why(raw_why),
                }
            )
    else:
        raise ValueError(f"Unsupported rule format (rule={data.get('rule')!r})")

    return blocks, items


def make_unified_rule(
    rule_id: str,
    title: str,
    tip: str,
    full_html: str,
    blocks: list[str],
    items: list[dict[str, Any]],
) -> dict[str, Any]:
    clean_blocks = [strip_block_prefix(b) for b in blocks]
    # Ensure questions are ordered contiguously by block index
    ordered = sorted(enumerate(items), key=lambda pair: (pair[1]["block"], pair[0]))
    questions: list[dict[str, Any]] = []
    for pos, (_, item) in enumerate(ordered, start=1):
        questions.append(
            {
                "id": f"{rule_id}_{pos:04d}",
                "block": int(item["block"]),
                "q": item["q"],
                "a": item["a"],
                "w": item["w"],
                "why": item["why"],
            }
        )
    return {
        "id": rule_id,
        "type": "full",
        "rule": title.strip(),
        "tip": tip.strip(),
        "full": full_html.strip(),
        "blocks": clean_blocks,
        "parts": build_parts(clean_blocks),
        "questions": questions,
    }


def merge_full_html(sections: list[tuple[str, str]]) -> str:
    parts: list[str] = []
    for heading, html in sections:
        body = str(html or "").strip()
        if not body:
            continue
        if heading:
            parts.append(f"<h3>{heading}</h3>\n{body}")
        else:
            parts.append(body)
    return "\n\n".join(parts)


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, data: dict[str, Any]) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def validate_before_write(rules: dict[str, dict[str, Any]]) -> None:
    assert len(rules) == 14, f"Expected 14 rules, got {len(rules)}: {sorted(rules)}"
    total_qs = 0
    seen_ids: set[str] = set()
    for slug, r in sorted(rules.items()):
        assert r["id"] == slug, f"{slug}: id mismatch {r['id']!r}"
        assert r["type"] == "full", f"{slug}: type != 'full'"
        assert r["rule"].strip(), f"{slug}: empty rule title"
        assert isinstance(r["blocks"], list) and len(r["blocks"]) > 0, f"{slug}: empty blocks"
        assert len(r["parts"]) == len(r["blocks"]), f"{slug}: parts/blocks length mismatch"
        assert r["parts"] == build_parts(r["blocks"]), f"{slug}: parts not synced with blocks"
        n_blocks = len(r["blocks"])
        for q in r["questions"]:
            qid = q["id"]
            assert qid not in seen_ids, f"Duplicate question id: {qid}"
            seen_ids.add(qid)
            assert re.fullmatch(rf"{re.escape(slug)}_\d{{4}}", qid), f"Invalid qid format: {qid}"
            assert isinstance(q["block"], int) and 0 <= q["block"] < n_blocks, (
                f"{qid}: invalid block {q['block']} (n_blocks={n_blocks})"
            )
            assert q["q"].strip(), f"{qid}: empty q"
            assert q["a"].strip(), f"{qid}: empty a"
            assert isinstance(q["w"], list) and len(q["w"]) == 3, f"{qid}: w must have 3 items"
            assert all(str(w).strip() for w in q["w"]), f"{qid}: empty distractor"
            assert q["a"] not in q["w"], f"{qid}: answer found in w"
            assert q["why"].strip(), f"{qid}: empty why"
            m = META_LEAK_CHECK_RE.search(q["why"])
            assert not m, f"{qid}: meta-leak remains: {m.group(0)!r}"
            total_qs += 1
    assert total_qs == 2090, f"Expected 2090 total questions, got {total_qs}"


def build_rules_from_legacy() -> dict[str, dict[str, Any]]:
    rules: dict[str, dict[str, Any]] = {}

    # 1. time-markers-and-duration + there-is-and-it-is
    tm = load_json(RULES_DIR / "time-markers.json")
    df = load_json(RULES_DIR / "depuis-for-since.json")
    fd = load_json(RULES_DIR / "for-during-while-ago-since-there-is.json")

    tm_blocks, tm_items = read_rule_items(tm)
    df_blocks, df_items = read_rule_items(df)
    fd_blocks, fd_items = read_rule_items(fd)

    # Shift depuis-for-since blocks
    df_offset = len(tm_blocks)
    for item in df_items:
        item["block"] += df_offset

    # Split for-during-while-ago-since-there-is blocks
    fd_time_blocks = fd_blocks[0:3]
    fd_time_offset = df_offset + len(df_blocks)
    fd_time_items: list[dict[str, Any]] = []
    fd_there_items: list[dict[str, Any]] = []
    fd_mixed_time_items: list[dict[str, Any]] = []
    fd_mixed_there_items: list[dict[str, Any]] = []

    for item in fd_items:
        if item["block"] in (0, 1, 2):
            item["block"] += fd_time_offset
            fd_time_items.append(item)
        elif item["block"] == 3:
            item["block"] = 0
            fd_there_items.append(item)
        elif item["block"] == 4:
            if THERE_IT_ANSWER_RE.match(item["a"].strip()):
                item["block"] = 1
                fd_mixed_there_items.append(item)
            else:
                item["block"] = fd_time_offset + 3
                fd_mixed_time_items.append(item)
        else:
            raise ValueError(f"Unexpected block {item['block']} in for-during-while-ago-since-there-is.json")

    assert len(fd_mixed_time_items) == 15, f"Expected 15 mixed time items, got {len(fd_mixed_time_items)}"
    assert len(fd_mixed_there_items) == 15, f"Expected 15 mixed there/it items, got {len(fd_mixed_there_items)}"

    tmd_blocks = tm_blocks + df_blocks + fd_time_blocks + ["Mixed time & duration traps"]
    tmd_items = tm_items + df_items + fd_time_items + fd_mixed_time_items
    tmd_tip = (
        "<b>For</b> + duration · <b>Since</b> + starting point (often Present/Past Perfect) · "
        "<b>Ago</b> + Past Simple · <b>During</b> + noun · <b>While</b> + clause/-ing · "
        "<b>By</b> (deadline) vs <b>until</b> (continuous up to)."
    )
    tmd_full = merge_full_html(
        [
            ("Time markers overview", tm.get("full", "")),
            ("Translating 'depuis': for & since with tenses", df.get("full", "")),
            ("For, during, while, ago & since in context", fd.get("full", "")),
        ]
    )
    rules["time-markers-and-duration"] = make_unified_rule(
        rule_id="time-markers-and-duration",
        title="Time markers & duration (for, since, ago, during, while, by, until)",
        tip=tmd_tip,
        full_html=tmd_full,
        blocks=tmd_blocks,
        items=tmd_items,
    )

    there_tip = (
        "<b>There is / There are</b> states existence (agree with the real noun after it; works in all tenses & with modals). "
        "<b>It is + distance/time</b> expresses distance or travel duration (<i>It is 10 km from A to B</i>)."
    )
    there_full = (
        "<h3>There is / There are (existence across tenses & modals)</h3>\n"
        "<p>Use <b>there is</b> with singular or uncountable nouns, and <b>there are</b> with plural nouns. "
        "Conjugate <b>be</b> for the tense or modal required:</p>\n"
        "<ul>"
        "<li>Present: <i>There is a delay.</i> / <i>There are several delays.</i></li>"
        "<li>Past: <i>There was a meeting yesterday.</i> / <i>There were two errors.</i></li>"
        "<li>Present Perfect: <i>There has been a lot of rain.</i> / <i>There have been many changes.</i></li>"
        "<li>Future &amp; modals: <i>There will be a briefing.</i> / <i>There might be delays.</i></li>"
        "</ul>\n"
        "<h3>It is + distance / travel time</h3>\n"
        "<p>Use <b>It is</b> (never <i>There is</i>) to state a distance or travel time between two places: "
        "<i>It is 100 miles from A to B.</i> / <i>How far is it from the hotel to the station?</i></p>"
    )
    rules["there-is-and-it-is"] = make_unified_rule(
        rule_id="there-is-and-it-is",
        title="There is / There are & It is",
        tip=there_tip,
        full_html=there_full,
        blocks=[
            "There is / There are (all tenses & modals)",
            "It is + distance & mixed traps",
        ],
        items=fd_there_items + fd_mixed_there_items,
    )

    # 2. can-could-be-able-to
    mc = load_json(RULES_DIR / "modals-can-cant-cant-have-be-able-to.json")
    cd = load_json(RULES_DIR / "could-couldnt-could-have-was-able-to.json")
    mc_blocks, mc_items = read_rule_items(mc)
    cd_blocks, cd_items = read_rule_items(cd)
    cd_offset = len(mc_blocks)
    for item in cd_items:
        item["block"] += cd_offset

    cc_tip = (
        "<b>Can / can't</b>: present ability, permission & impossibility. "
        "<b>Could / couldn't</b>: general past ability, polite requests & possibility. "
        "<b>Be able to / was able to</b>: missing tenses & specific past achievements. "
        "<b>Could have / can't have + V-ed</b>: past possibility, regret & deduction."
    )
    cc_full = merge_full_html(
        [
            ("Can, can't, can't have & be able to", mc.get("full", "")),
            ("Could, couldn't, could have, couldn't have & was/were able to", cd.get("full", "")),
        ]
    )
    rules["can-could-be-able-to"] = make_unified_rule(
        rule_id="can-could-be-able-to",
        title="Can, could & be able to (ability, permission & deduction)",
        tip=cc_tip,
        full_html=cc_full,
        blocks=mc_blocks + cd_blocks,
        items=mc_items + cd_items,
    )

    # 3. Remaining 11 rules
    for path in sorted(RULES_DIR.glob("*.json")):
        if path.name in SUPERSEDED_FILES:
            continue
        slug = path.stem
        d = load_json(path)
        blocks, items = read_rule_items(d)
        title = (
            "Modal verbs: obligation, advice & deduction"
            if slug == "modal-verbs"
            else str(d.get("rule") or "")
        )
        rules[slug] = make_unified_rule(
            rule_id=slug,
            title=title,
            tip=str(d.get("tip") or ""),
            full_html=str(d.get("full") or ""),
            blocks=blocks,
            items=items,
        )

    return rules


def build_rules_in_place() -> dict[str, dict[str, Any]]:
    rules: dict[str, dict[str, Any]] = {}
    for path in sorted(RULES_DIR.glob("*.json")):
        slug = path.stem
        d = load_json(path)
        blocks, items = read_rule_items(d)
        title = (
            "Modal verbs: obligation, advice & deduction"
            if slug == "modal-verbs"
            else str(d.get("rule") or "")
        )
        rules[slug] = make_unified_rule(
            rule_id=slug,
            title=title,
            tip=str(d.get("tip") or ""),
            full_html=str(d.get("full") or ""),
            blocks=blocks,
            items=items,
        )
    return rules


def main() -> int:
    has_legacy = any((RULES_DIR / fn).exists() for fn in SUPERSEDED_FILES)
    if has_legacy:
        missing = [fn for fn in SUPERSEDED_FILES if not (RULES_DIR / fn).exists()]
        if missing:
            raise FileNotFoundError(f"Partial legacy state; missing superseded files: {missing}")
        rules = build_rules_from_legacy()
    else:
        rules = build_rules_in_place()

    validate_before_write(rules)

    # Write all 14 unified rule files first
    sorted_slugs = sorted(rules.keys())
    for slug in sorted_slugs:
        save_json(RULES_DIR / f"{slug}.json", rules[slug])

    # Rebuild manifest with sorted relative paths
    manifest = {"files": [f"data/rules/{slug}.json" for slug in sorted_slugs]}
    save_json(MANIFEST_PATH, manifest)

    # Remove old superseded files only after all assertions and writes succeeded
    if has_legacy:
        for fn in SUPERSEDED_FILES:
            p = RULES_DIR / fn
            if p.exists():
                p.unlink()

    total_qs = sum(len(rules[s]["questions"]) for s in sorted_slugs)
    print(f"OK mode={'merge' if has_legacy else 'normalize'} rules={len(sorted_slugs)} total_questions={total_qs}")
    for slug in sorted_slugs:
        r = rules[slug]
        print(f"  {slug}: {len(r['questions'])} qs | {len(r['blocks'])} blocks | {r['rule']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
