#!/usr/bin/env python3
"""
Batch-generate clean, idempotent Postgres UPSERT SQL statements from data/rules/*.json
to seed public.rules and public.questions in Supabase.

Usage examples:
  # Print full seed SQL to stdout (using data/manifest.json order):
  python3 scripts/export_seed_sql.py

  # Write execution-ready SQL batch files (<2 MB each for MCP execute_sql) + stale row cleanup:
  python3 scripts/export_seed_sql.py --batch-size 250 --prune-stale --output-dir /tmp/toeic_seed_batches
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


def pg_text(value: str) -> str:
    """Escape a Python string as a standard-conforming Postgres text literal."""
    if "\x00" in value:
        raise ValueError("NUL byte is not allowed in Postgres text literals")
    return "'" + value.replace("'", "''") + "'"


def pg_jsonb(value: Any) -> str:
    """Serialize a Python object as a Postgres jsonb literal."""
    dumped = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return f"{pg_text(dumped)}::jsonb"


def resolve_rule_files(repo_root: Path, manifest_path: Path | None, scan_dir: bool) -> list[Path]:
    if not scan_dir and manifest_path and manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        rel_files = manifest.get("files", [])
        if not isinstance(rel_files, list) or not rel_files:
            raise ValueError(f"Manifest {manifest_path} has empty or invalid 'files' list")
        paths = [repo_root / rel for rel in rel_files]
        missing = [str(p) for p in paths if not p.exists()]
        if missing:
            raise FileNotFoundError(f"Manifest references missing rule files: {missing}")
        return paths

    rules_dir = repo_root / "data" / "rules"
    paths = sorted(rules_dir.glob("*.json"))
    if not paths:
        raise FileNotFoundError(f"No .json files found in {rules_dir}")
    return paths


def parse_rule_file(path: Path, sort_order: int, strict: bool = True) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    slug = path.stem
    rule_id = str(raw.get("id") or slug).strip()
    if strict and raw.get("id") != slug:
        raise ValueError(f"{path.name}: rule 'id' ({raw.get('id')!r}) must match filename stem ({slug!r})")

    title = str(raw.get("rule") or "").strip()
    if not title:
        raise ValueError(f"{path.name}: missing non-empty 'rule' title")

    tip = str(raw.get("tip") or "")
    full_html = str(raw.get("full") or "")
    blocks = raw.get("blocks") if isinstance(raw.get("blocks"), list) else []
    parts = raw.get("parts") if isinstance(raw.get("parts"), list) else []

    questions_out: list[dict[str, Any]] = []

    if isinstance(raw.get("questions"), list):
        for pos, item in enumerate(raw["questions"]):
            q_id = str(item.get("id") or "").strip()
            if not q_id:
                raise ValueError(f"{path.name} question #{pos}: missing 'id'")
            block_idx = int(item.get("block", 0))
            sentence = str(item.get("q") or "").strip()
            answer = str(item.get("a") or "").strip()
            wrongs = item.get("w")
            if not isinstance(wrongs, list) or len(wrongs) != 3:
                raise ValueError(f"{path.name} question {q_id}: 'w' must be a 3-element list")
            w1, w2, w3 = (str(wrongs[0]).strip(), str(wrongs[1]).strip(), str(wrongs[2]).strip())
            why_html = str(item.get("why") or "").strip()
            if not sentence or not answer or not w1 or not w2 or not w3 or not why_html:
                raise ValueError(f"{path.name} question {q_id}: empty required field")

            questions_out.append(
                {
                    "id": q_id,
                    "rule_id": rule_id,
                    "block_idx": block_idx,
                    "position": pos,
                    "sentence": sentence,
                    "answer": answer,
                    "wrong_1": w1,
                    "wrong_2": w2,
                    "wrong_3": w3,
                    "why_html": why_html,
                }
            )
    elif not strict and isinstance(raw.get("q"), list):
        # Legacy fallback for non-strict local inspection
        map_str = str(raw.get("map") or "")
        whys = raw.get("why") if isinstance(raw.get("why"), list) else []
        for pos, q_tuple in enumerate(raw["q"]):
            if not isinstance(q_tuple, list) or len(q_tuple) < 5:
                raise ValueError(f"{path.name} legacy question #{pos}: invalid tuple")
            block_idx = int(map_str[pos]) if pos < len(map_str) and map_str[pos].isdigit() else 0
            why_html = str(q_tuple[5] if len(q_tuple) > 5 else (whys[pos] if pos < len(whys) else ""))
            questions_out.append(
                {
                    "id": f"{rule_id}_{pos + 1:04d}",
                    "rule_id": rule_id,
                    "block_idx": block_idx,
                    "position": pos,
                    "sentence": str(q_tuple[0]),
                    "answer": str(q_tuple[1]),
                    "wrong_1": str(q_tuple[2]),
                    "wrong_2": str(q_tuple[3]),
                    "wrong_3": str(q_tuple[4]),
                    "why_html": why_html,
                }
            )
    else:
        raise ValueError(f"{path.name}: missing unified 'questions' list")

    rule_row = {
        "id": rule_id,
        "title": title,
        "tip": tip,
        "full_html": full_html,
        "blocks": blocks,
        "parts": parts,
        "question_count": len(questions_out),
        "sort_order": sort_order,
    }
    return rule_row, questions_out


def build_rules_upsert_sql(rules: list[dict[str, Any]]) -> str:
    values_lines = []
    for r in rules:
        row_sql = (
            f"  ({pg_text(r['id'])}, {pg_text(r['title'])}, {pg_text(r['tip'])}, "
            f"{pg_text(r['full_html'])}, {pg_jsonb(r['blocks'])}, {pg_jsonb(r['parts'])}, "
            f"{r['question_count']}, {r['sort_order']}, now())"
        )
        values_lines.append(row_sql)

    values_block = ",\n".join(values_lines)
    return (
        "insert into public.rules (\n"
        "  id, title, tip, full_html, blocks, parts, question_count, sort_order, updated_at\n"
        ") values\n"
        f"{values_block}\n"
        "on conflict (id) do update set\n"
        "  title = excluded.title,\n"
        "  tip = excluded.tip,\n"
        "  full_html = excluded.full_html,\n"
        "  blocks = excluded.blocks,\n"
        "  parts = excluded.parts,\n"
        "  question_count = excluded.question_count,\n"
        "  sort_order = excluded.sort_order,\n"
        "  updated_at = now();\n"
    )


def build_questions_upsert_sql(questions_batch: list[dict[str, Any]]) -> str:
    values_lines = []
    for q in questions_batch:
        row_sql = (
            f"  ({pg_text(q['id'])}, {pg_text(q['rule_id'])}, {q['block_idx']}, {q['position']}, "
            f"{pg_text(q['sentence'])}, {pg_text(q['answer'])}, "
            f"{pg_text(q['wrong_1'])}, {pg_text(q['wrong_2'])}, {pg_text(q['wrong_3'])}, "
            f"{pg_text(q['why_html'])}, now())"
        )
        values_lines.append(row_sql)

    values_block = ",\n".join(values_lines)
    return (
        "insert into public.questions (\n"
        "  id, rule_id, block_idx, position, sentence, answer, wrong_1, wrong_2, wrong_3, why_html, updated_at\n"
        ") values\n"
        f"{values_block}\n"
        "on conflict (id) do update set\n"
        "  rule_id = excluded.rule_id,\n"
        "  block_idx = excluded.block_idx,\n"
        "  position = excluded.position,\n"
        "  sentence = excluded.sentence,\n"
        "  answer = excluded.answer,\n"
        "  wrong_1 = excluded.wrong_1,\n"
        "  wrong_2 = excluded.wrong_2,\n"
        "  wrong_3 = excluded.wrong_3,\n"
        "  why_html = excluded.why_html,\n"
        "  updated_at = now();\n"
    )


def build_prune_stale_sql(rule_ids: list[str], question_ids: list[str]) -> str:
    q_list = ", ".join(pg_text(qid) for qid in question_ids)
    r_list = ", ".join(pg_text(rid) for rid in rule_ids)
    return (
        "-- Remove stale questions and rules no longer present in active rule files\n"
        f"delete from public.questions where id not in ({q_list});\n"
        f"delete from public.rules where id not in ({r_list});\n"
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate batched Postgres INSERT ... ON CONFLICT DO UPDATE seed SQL from data/rules/*.json"
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Path to repository root (defaults to parent of scripts/)",
    )
    parser.add_argument(
        "--manifest",
        type=Path,
        default=None,
        help="Optional path to manifest.json (defaults to <repo-root>/data/manifest.json)",
    )
    parser.add_argument(
        "--scan-dir",
        action="store_true",
        help="Scan data/rules/*.json directly in sorted filename order instead of reading data/manifest.json",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=250,
        help="Number of questions per INSERT statement batch (default: 250)",
    )
    parser.add_argument(
        "--prune-stale",
        action="store_true",
        help="Include DELETE statements removing stale rules/questions not in the current dataset",
    )
    parser.add_argument(
        "--allow-legacy",
        action="store_true",
        help="Allow legacy q/why/map schema when unified questions schema is not yet present",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Write numbered .sql batch files into this directory instead of printing to stdout",
    )
    args = parser.parse_args()

    if args.batch_size < 1:
        parser.error("--batch-size must be >= 1")

    repo_root = args.repo_root.resolve()
    manifest_path = args.manifest.resolve() if args.manifest else (repo_root / "data" / "manifest.json")
    rule_files = resolve_rule_files(repo_root, manifest_path, scan_dir=args.scan_dir)

    rules: list[dict[str, Any]] = []
    all_questions: list[dict[str, Any]] = []
    seen_rule_ids: set[str] = set()
    seen_question_ids: set[str] = set()

    for idx, rule_file in enumerate(rule_files):
        rule_row, q_rows = parse_rule_file(rule_file, sort_order=idx, strict=not args.allow_legacy)
        if rule_row["id"] in seen_rule_ids:
            raise ValueError(f"Duplicate rule id: {rule_row['id']}")
        seen_rule_ids.add(rule_row["id"])
        for q in q_rows:
            if q["id"] in seen_question_ids:
                raise ValueError(f"Duplicate question id across rules: {q['id']} (in {rule_file.name})")
            seen_question_ids.add(q["id"])
        rules.append(rule_row)
        all_questions.extend(q_rows)

    rules_sql = build_rules_upsert_sql(rules)
    question_batches_sql: list[str] = []
    for start in range(0, len(all_questions), args.batch_size):
        batch = all_questions[start : start + args.batch_size]
        question_batches_sql.append(build_questions_upsert_sql(batch))

    prune_sql = (
        build_prune_stale_sql([r["id"] for r in rules], [q["id"] for q in all_questions])
        if args.prune_stale
        else ""
    )

    if args.output_dir:
        out_dir = args.output_dir.resolve()
        out_dir.mkdir(parents=True, exist_ok=True)
        for old_sql in out_dir.glob("*.sql"):
            old_sql.unlink()

        written_files: list[str] = []

        rules_path = out_dir / "00_rules.sql"
        rules_path.write_text(f"begin;\n\n{rules_sql}\ncommit;\n", encoding="utf-8")
        written_files.append(str(rules_path))

        for b_idx, b_sql in enumerate(question_batches_sql, start=1):
            b_path = out_dir / f"{b_idx:02d}_questions_batch_{b_idx:02d}.sql"
            b_path.write_text(f"begin;\n\n{b_sql}\ncommit;\n", encoding="utf-8")
            written_files.append(str(b_path))

        if prune_sql:
            prune_path = out_dir / "99_prune_stale.sql"
            prune_path.write_text(f"begin;\n\n{prune_sql}\ncommit;\n", encoding="utf-8")
            written_files.append(str(prune_path))

        summary = {
            "rule_count": len(rules),
            "question_count": len(all_questions),
            "batch_size": args.batch_size,
            "sql_files": written_files,
        }
        (out_dir / "seed_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(json.dumps(summary, indent=2))
    else:
        chunks = ["begin;", f"-- Rules ({len(rules)})", rules_sql.rstrip()]
        for b_idx, b_sql in enumerate(question_batches_sql, start=1):
            chunks.append(f"-- Questions batch {b_idx}/{len(question_batches_sql)}")
            chunks.append(b_sql.rstrip())
        if prune_sql:
            chunks.append(prune_sql.rstrip())
        chunks.append("commit;\n")
        sys.stdout.write("\n\n".join(chunks))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
