#!/usr/bin/env python3
"""
Validate the 14 unified TOEIC Trainer rule files + data/manifest.json.
Blocking errors exit non-zero. Non-blocking quality findings are exported to scripts/todo_fix.json.
"""

from __future__ import annotations

import difflib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
RULES_DIR = REPO_ROOT / "data" / "rules"
MANIFEST_PATH = REPO_ROOT / "data" / "manifest.json"
TODO_FIX_PATH = REPO_ROOT / "scripts" / "todo_fix.json"

EXPECTED_RULES = 14
EXPECTED_QUESTIONS = 2090

REQUIRED_ROOT_KEYS = {"id", "type", "rule", "tip", "full", "blocks", "parts", "questions"}

META_LEAK_RE = re.compile(
    r"\bgrammar sheet\b|textbook\s+(?:example|rule|contrast|note|sheet)|mirroring the (?:exact )?textbook",
    re.IGNORECASE,
)

FAKE_ENGLISH_RE = re.compile(
    r"\b(?:"
    r"wills|woulds|shoulds|shoulded|willn't|amn't|cans|musts|coulds|mights|mayed|musted|shalls|"
    r"did\s+had|didn't\s+had|is\s+will|would\s+to|will\s+to|doesn't\s+came|didn't\s+went|"
    r"bes|haves|informations|advices|equipments|furnitures|luggages|machineries"
    r")\b",
    re.IGNORECASE,
)

ITALIC_RE = re.compile(r"<i>(.*?)</i>", re.IGNORECASE | re.DOTALL)
BAD_WHY_MARKER_RE = re.compile(
    r"\(\s*(?:ungrammatical|invalid|wrong|non-standard|incomplete|missing|incorrect|not valid)\b",
    re.IGNORECASE,
)


def main() -> int:
    errors: list[str] = []

    if not MANIFEST_PATH.exists():
        print("ERROR: data/manifest.json missing")
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    manifest_files = manifest.get("files")
    if not isinstance(manifest_files, list) or len(manifest_files) != EXPECTED_RULES:
        errors.append(f"manifest files count != {EXPECTED_RULES}: {len(manifest_files or [])}")
        manifest_files = manifest_files or []

    disk_files = sorted(f"data/rules/{p.name}" for p in RULES_DIR.glob("*.json"))
    if manifest_files != sorted(manifest_files):
        errors.append("manifest 'files' list is not sorted")
    if sorted(manifest_files) != disk_files:
        errors.append(f"manifest/disk mismatch: manifest={len(manifest_files)}, disk={len(disk_files)}")

    seen_ids: set[str] = set()
    all_questions: list[tuple[str, str, str]] = []  # (id, rule_id, q_lower)
    todo_fake: list[dict[str, str]] = []
    todo_why: list[dict[str, str]] = []

    for rel in manifest_files:
        path = REPO_ROOT / rel
        if not path.exists():
            errors.append(f"missing file: {rel}")
            continue
        slug = path.stem
        try:
            data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"{rel}: invalid JSON ({exc})")
            continue

        missing_keys = REQUIRED_ROOT_KEYS - set(data.keys())
        if missing_keys:
            errors.append(f"{slug}: missing root keys {sorted(missing_keys)}")
        if data.get("id") != slug:
            errors.append(f"{slug}: id {data.get('id')!r} != filename stem")
        if data.get("type") != "full":
            errors.append(f"{slug}: type {data.get('type')!r} != 'full'")
        for rk in ("rule", "tip", "full"):
            if not isinstance(data.get(rk), str) or not data.get(rk, "").strip():
                errors.append(f"{slug}: empty '{rk}'")

        blocks = data.get("blocks")
        parts = data.get("parts")
        if not isinstance(blocks, list) or not blocks:
            errors.append(f"{slug}: invalid or empty 'blocks'")
            blocks = []
        if not isinstance(parts, list) or len(parts) != len(blocks):
            errors.append(f"{slug}: 'parts' length != 'blocks' length")

        qs = data.get("questions")
        if not isinstance(qs, list) or not qs:
            errors.append(f"{slug}: invalid or empty 'questions'")
            continue

        for pos, q in enumerate(qs):
            qid = str(q.get("id") or "").strip()
            if not qid:
                errors.append(f"{slug}[{pos}]: missing question id")
                continue
            if qid in seen_ids:
                errors.append(f"{qid}: duplicate question id")
            seen_ids.add(qid)
            if not re.fullmatch(rf"{re.escape(slug)}_\d{{4}}", qid):
                errors.append(f"{qid}: id does not match <rule_id>_<0001..>")

            blk = q.get("block")
            if not isinstance(blk, int) or isinstance(blk, bool) or not (0 <= blk < len(blocks)):
                errors.append(f"{qid}: invalid block {blk!r}")

            sent = str(q.get("q") or "").strip()
            ans = str(q.get("a") or "").strip()
            wrongs = q.get("w")
            why = str(q.get("why") or "").strip()

            if not sent:
                errors.append(f"{qid}: empty 'q'")
            elif "___" not in sent:
                errors.append(f"{qid}: missing '___' in 'q'")
            if not ans:
                errors.append(f"{qid}: empty 'a'")
            if not why:
                errors.append(f"{qid}: empty 'why'")
            if not isinstance(wrongs, list) or len(wrongs) != 3:
                errors.append(f"{qid}: 'w' must have length 3")
                w_clean: list[str] = []
            else:
                w_clean = [str(w).strip() for w in wrongs]
                if any(not w for w in w_clean):
                    errors.append(f"{qid}: empty distractor in 'w'")
                if ans in w_clean:
                    errors.append(f"{qid}: answer {ans!r} appears in 'w'")
                if len(set(w_clean)) != 3:
                    errors.append(f"{qid}: duplicate distractors in 'w'")

            m_leak = META_LEAK_RE.search(why)
            if m_leak:
                errors.append(f"{qid}: meta-leak {m_leak.group(0)!r}")

            # Non-blocking audit 1: fake English forms in choices
            fake_hits: list[str] = []
            for opt in [ans] + w_clean:
                m_fake = FAKE_ENGLISH_RE.search(opt)
                if m_fake:
                    fake_hits.append(m_fake.group(0))
            if fake_hits:
                todo_fake.append(
                    {
                        "id": qid,
                        "rule": slug,
                        "reason": f"fake form(s): {', '.join(sorted(set(fake_hits)))}",
                    }
                )

            # Non-blocking audit 2: ungrammatical/flagged italic examples in why
            bad_italics: list[str] = []
            for span in ITALIC_RE.findall(why):
                m_bad = BAD_WHY_MARKER_RE.search(span)
                if m_bad:
                    bad_italics.append(m_bad.group(0).strip())
            if bad_italics:
                todo_why.append(
                    {
                        "id": qid,
                        "rule": slug,
                        "reason": f"flagged <i> example: {', '.join(sorted(set(bad_italics)))}",
                    }
                )

            all_questions.append((qid, slug, re.sub(r"\s+", " ", sent.lower())))

    if len(all_questions) != EXPECTED_QUESTIONS:
        errors.append(f"total questions {len(all_questions)} != {EXPECTED_QUESTIONS}")

    # Non-blocking audit 3: near-duplicates (SequenceMatcher >= 0.82 on q)
    # Use length bucketing and inverted rare-token index to stay fast & exact-ish
    by_len = sorted(all_questions, key=lambda x: len(x[2]))
    todo_dups: list[dict[str, str]] = []
    # Precompute token sets for quick overlap filter
    token_sets = [set(re.findall(r"[a-z]+", x[2])) for x in by_len]
    n = len(by_len)
    for i in range(n):
        id1, r1, s1 = by_len[i]
        l1 = len(s1)
        t1 = token_sets[i]
        max_l2 = int(l1 / 0.82) + 1
        # Length ratio upper bound for SequenceMatcher ratio >= 0.82 is l1 / l2 >= 0.82 / (2 - 0.82)
        upper_bound_len = int(l1 * 1.44) + 1
        for j in range(i + 1, n):
            id2, r2, s2 = by_len[j]
            l2 = len(s2)
            if l2 > upper_bound_len:
                break
            # Fast length-based ratio upper bound: 2 * min(l1, l2) / (l1 + l2)
            if (2 * l1) / (l1 + l2) < 0.82:
                break
            # Cheap token overlap check before SequenceMatcher
            t2 = token_sets[j]
            if t1 and t2:
                inter = len(t1 & t2)
                if (2 * inter) / (len(t1) + len(t2)) < 0.45:
                    continue
            sm = difflib.SequenceMatcher(None, s1, s2)
            if sm.quick_ratio() < 0.82:
                continue
            ratio = sm.ratio()
            if ratio >= 0.82:
                todo_dups.append(
                    {
                        "id": id1,
                        "other_id": id2,
                        "rule": r1 if r1 == r2 else f"{r1}|{r2}",
                        "reason": f"similarity={ratio:.2f}",
                    }
                )

    todo_payload = {
        "summary": {
            "fake_english_forms": len(todo_fake),
            "ungrammatical_why_examples": len(todo_why),
            "near_duplicates": len(todo_dups),
        },
        "fake_english_forms": todo_fake,
        "ungrammatical_why_examples": todo_why,
        "near_duplicates": todo_dups,
    }
    TODO_FIX_PATH.write_text(json.dumps(todo_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"VALIDATE rules={len(manifest_files)} questions={len(all_questions)} "
        f"blocking_errors={len(errors)} "
        f"todo_fix=(fake={len(todo_fake)}, why={len(todo_why)}, dups={len(todo_dups)})"
    )
    if errors:
        for e in errors[:30]:
            print(f"  ERROR: {e}")
        if len(errors) > 30:
            print(f"  ... and {len(errors) - 30} more errors")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
