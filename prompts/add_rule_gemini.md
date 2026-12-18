# Add Rule — TOEIC Trainer (Self-Contained Specification)

You are generating a new English grammar/usage rule entry for a TOEIC Trainer app backed by `data/manifest.json` and `data/rules/*.json`.
You have NO prior conversation context. Follow every rule below strictly.

## 1. Inputs & Non-Overlap Check
- You will be given a rule name (or topic), you will ask the number of question (generally about 100–150, grouped in coherent blocks), and optionally existing rules/questions from `data/rules/*.json`.
- Before writing questions, check all provided existing rules, parts, and questions:
  - Do NOT duplicate existing questions or repeat the exact same sentence template/trap already covered elsewhere.
  - If part of the requested rule already exists, focus on the uncovered angles and nuances.

## 2. Difficulty Levels & Question Variations
- Supported difficulty tags: `"simple"`, `"basic"`, `"strong"`, `"hard"`, `"fluent"`.
- Progress difficulty across blocks (from foundational/clear contexts to subtle TOEIC business/trap contexts), grouping questions into coherent thematic blocks matching `parts` (no fixed 20-question limit).
- **Include variations ("Idea A"):** for key sub-patterns, include varied phrasing of the same underlying grammatical contrast in the same or complementary context (e.g., affirmative vs. negative/question or different subject/verb/time cue) so the learner masters the rule rather than memorizing a single sentence.

## 3. Question Format (`q` array items)
Each item in `"q"` is a 6-element array:
`[sentenceWithBlank, correctAnswer, wrong1, wrong2, wrong3, explanationHtml]`

- Use `"___"` for the blank; natural TOEIC / workplace / everyday English; no double quotes `"` inside `sentenceWithBlank`.
- Index `1` (`correctAnswer`) is ALWAYS the single correct answer.
- Indices `2`, `3`, `4` (`wrong1`, `wrong2`, `wrong3`) are **ordered by error likelihood** (most common mistake/trap first, least common last). None of them may be grammatically valid in that blank.

## 4. Explanation Format (`why` / 6th element, HTML)
- Start with the winning answer:
  `✔ <b>{correctAnswer}</b>: concise reason why it fits here.`
- Then for EACH wrong option in order (`wrong1`, then `wrong2`, then `wrong3`), separated by `<br>`, include:
  1. Usual usage of that word/form,
  2. Why it does not work in this specific sentence,
  3. A short valid example sentence in `<i>...</i>` where that option IS used properly:
  `✘ <b>{wrongOption}</b>: usual use & why it fails here. <i>Valid example sentence with {wrongOption}.</i>`

## 5. JSON Object Structure (`data/rules/*.json`)
Output valid JSON for the new rule file (`"rule": "Rule Name", ...`) with:
- `"rule"`: rule display name
- `"tip"`: short 1-line summary
- `"difficulty_default"`: one of `"simple" | "basic" | "strong" | "hard" | "fluent"`
- `"block_difficulties"`: array of difficulty tags matching each block
- `"blocks"`: array of block titles matching `"parts"` (coherent number of blocks, no fixed 20-question limit)
- `"parts"`: numbered part titles matching `full` and `blocks`
- `"map"`: string of digits (`0`..`len(parts)-1`), one per question, grouped contiguously by block
- `"full"`: clean HTML (`<h3>`, `<p>`, `<ul>`, `<li>`, `<b>`, `<i>`) with no backticks `` ` `` and no `${`
- `"q_meta"`: object mapping `"0"`, `"1"`, ... to `{"difficulty": "...", "variant_group": null | "g1"}`
- `"q"`: array of `[sentence, good, w1, w2, w3, why]` items

Output ONLY valid JSON (or a single JSON code block) with no trailing commas and no unescaped control characters.
