# Add Rule — TOEIC Trainer (Self-Contained Specification)

You are generating a new English grammar/usage rule entry for a TOEIC Trainer app backed by `data/manifest.json` and `data/rules/*.json`.
You have NO prior conversation context. Follow every rule below strictly.

## 1. Inputs & Non-Overlap Check
- You will be given a rule name (or topic), you will ask the number of questions (generally about 70–150, grouped in coherent blocks), and optionally existing rules/questions from `data/rules/*.json`.
- Before writing questions, check all provided existing rules, blocks, and questions:
  - Do NOT duplicate existing questions or repeat the exact same sentence template/trap already covered elsewhere (including near-duplicates that only swap a name or noun).
  - If part of the requested rule already exists, focus on the uncovered angles and nuances.

## 2. Difficulty & Variations
- Progress difficulty across blocks (from foundational/clear contexts to subtle TOEIC business/trap contexts), grouping questions into coherent thematic blocks (no fixed block size).
- Include varied phrasing of the same grammatical contrast (affirmative vs. negative/question, different subject/verb/time cue) so the learner masters the rule rather than memorizing one sentence.

## 3. JSON Object Structure (`data/rules/<slug>.json`) — Unified Schema
Output ONE valid JSON object:

```json
{
  "id": "<file-slug>",
  "type": "full",
  "rule": "<Display Title>",
  "tip": "<1-2 line HTML summary>",
  "full": "<clean HTML course>",
  "blocks": ["Block 1 title (no leading '1. ')", "Block 2 title"],
  "parts": ["1. Block 1 title", "2. Block 2 title"],
  "questions": [
    {
      "id": "<file-slug>_0001",
      "block": 0,
      "q": "Sentence with ___ blank.",
      "a": "correctOption",
      "w": ["wrong1", "wrong2", "wrong3"],
      "why": "✔ <b>correctOption</b>: ...<br>✘ <b>wrong1</b>: ... <i>...</i><br>✘ <b>wrong2</b>: ... <i>...</i><br>✘ <b>wrong3</b>: ... <i>...</i>"
    }
  ]
}
```

- `id`: file slug (same as filename without `.json`, lowercase, hyphens).
- `type`: always `"full"`.
- `rule`, `tip`: display title and short summary.
- `full`: clean HTML (`<h3>`, `<p>`, `<ul>`, `<li>`, `<b>`, `<i>`) with no backticks `` ` `` and no `${`.
- `blocks` / `parts`: same length; `parts[i]` = `"{i+1}. " + blocks[i]`.
- `questions`: ordered contiguously by `block` (0, 1, 2 ...), `block` is an integer `0..len(blocks)-1`.
- Question `id`: `<rule_id>_<0001..>` (rule slug + underscore + 4-digit counter, e.g. `tenses-after-when_0001`). IDs are **stable forever** (user stats are keyed by them) and globally unique across all rule files: never renumber, never reuse. New questions get the next free number.
- `q`: contains exactly one `___`; natural TOEIC / workplace / everyday English; no unescaped double quotes.
- `a`: the single correct answer.
- `w`: exactly 3 distinct wrong options, ordered by error likelihood (most common trap first), all different from `a`.
- Do NOT use the legacy keys `map`, `q` array-of-arrays, or top-level `why`.

## 4. Distractors: REAL English only
- Every option in `a` and `w` must be a real English word or form that exists in standard English.
- NEVER invent words by inflecting words that cannot be inflected: no `musts`, `cans`, `shoulds`, `woulds`, `coulds`, `mights`, `mayed`, `musted`, `shalls`, `wills` (as a modal), `bes`, `haves`, `informations`, `advices`, `equipments`, `furnitures`, `luggages`, `machineries`, `cans speak`, `wills send`, etc.
- Use genuine wrong choices instead: another tense (`sent`, `sending`, `to send`), another modal, a wrong determiner/quantifier (`many`, `several`), a wrong preposition, a different auxiliary, etc.
- The wrong option must be unambiguously wrong in the blank, yet be grammatical English somewhere else (this is what makes the `<i>` example below possible).

## 5. Explanation Format (`why`, HTML) — strict
- Start with the winning answer: `✔ <b>{a}</b>: concise reason why it fits here.`
- Then for EACH wrong option, in order `w[0]`, `w[1]`, `w[2]`, separated by `<br>`:
  `✘ <b>{wrongOption}</b>: (1) its usual use, (2) why it fails in this sentence. <i>(3) a sentence or rewording where this exact option IS right.</i>`
- Each `✘` entry MUST contain a 100% grammatically valid English sentence (or a rewording of the original sentence) inside `<i>...</i>` in which that exact option is correct, and the option text appears in it.
- NEVER put ungrammatical sentences, parentheses, or disclaimers such as `(ungrammatical)`, `(incorrect)`, `(wrong)`, `(invalid)`, `(double past)`, `(not valid)`, `never takes` inside `<i>...</i>`. Explanations of why it fails go OUTSIDE `<i>`.
- Never mention the prompt, a "textbook", or a "grammar sheet" in `why` (no "mirroring the textbook example", "textbook rule:", "as noted on the grammar sheet").
- The whole `why` therefore has exactly 4 `<br>`-separated parts and at least 3 `<i>...</i>` spans.

## 6. Self-check before answering
Run `python3 scripts/validate_rules.py` on the result: schema, unique IDs, `___` in every `q`, distinct real-English options, strict `why` format, near-duplicates report. Fix every error.

Output ONLY valid JSON (or a single JSON code block) with no trailing commas and no unescaped control characters.
