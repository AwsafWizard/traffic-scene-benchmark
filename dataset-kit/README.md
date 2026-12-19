# DhakaDrive-VQA v1

Visual question answering on real road-traffic scenes from Dhaka, Bangladesh. Every question was written by a
trained annotator about one camera frame, and most were checked by other annotators answering blind.

This folder is self-contained:
- the questions;
- the exact images the models saw;
- every reply from ten vision-language models;
- the splits, including the "hard" subsets;
- small scripts to score, rebuild the splits, and run new models with the same protocol.

Built from the project's database at the moment you download it: answer keys and statuses are the current ones,
and the model replies come from the runs of 2026-12-12 (set 1) and 2026-12-17 (set 2). `data/about.json` records
when the archive was built and how many of everything it holds.

**Handling.** This folder contains the answer key. Please don't post it publicly or put it anywhere a model
could be trained on it. Annotators appear only as pseudonyms (`A001`…). Terms of use: _to be set by the
dataset owners before sharing._

## At a glance

Counts as of 2026-12-18; `data/about.json` has the ones for your copy.

| | Count |
|---|---|
| Questions | 3,051: 2,791 multiple choice (MCQ), 260 free text |
| Question sets | set 1: 1,378 MCQ; set 2: 1,413 MCQ + 260 free text |
| Status | 2,966 accepted; 85 flagged, dropped or not yet checked (all MCQ but 4) |
| Source photos | 2,605 (one photo can carry several questions) |
| Options per MCQ | 2: 1,451; 3: 739; 4: 545; 5: 56; chance level 40.1% |
| Categories / subtypes | 8 / 41 |
| MCQs with blind human answers | 1,724 |
| Models evaluated | 10, all through OpenRouter, $78.47 in total |

## Folder layout

```
README.md                  this file
data/about.json            when this copy was built, and its counts
data/questions.jsonl       every question, one JSON object per line, in a fixed order
images/<question id>.jpg   the image exactly as the models got it (marks drawn in)
model_outputs/<model>.jsonl  each model's final reply to every question
splits/<name>.txt          question ids, one per line
config/models.json         the ten models: OpenRouter ids and request settings
code/                      score.py, make_splits.py, evaluate.py, dhakavqa.py (Python 3, standard library only)
SHA256SUMS                 checksums of every file (sha256sum -c SHA256SUMS)
```

## Questions (`data/questions.jsonl`)

| Field | Meaning |
|---|---|
| `id` | Question id (UUID). Images and outputs are keyed by it. |
| `code` | Human-readable code, `<setter batch>-<subtype>-<number>`, e.g. `03-1.1-001`. |
| `set` | `set1`, `set2`, …: which benchmark run the question was answered in, in run order. |
| `type` | `mcq` or `free_text`. |
| `status` | `accepted`, `flagged` (a checker or admin disputes it), `dropped` (removed from the benchmark), `checking` or `written` (not yet checked). |
| `prompt` | The question text. |
| `options` | `[{"id": "a", "text": …}, …]` in the setter's order. For free text, a single option holding the setter's reference answer. |
| `answer` | Id of the correct option (the reference answer for free text). |
| `answer_text` | Its text. |
| `category`, `category_name` | One of 8 categories, e.g. `2` Counting & traffic-flow estimation. |
| `subtype`, `subtype_name` | One of 41 subtypes, e.g. `2.1`. |
| `verifiability` | How the answer was checked. `V` verifiable from the image: setter only, no blind check. `C` consensus: a checker answers blind, and the question is accepted when they agree with the setter. `I` inferential: two checkers in turn answer blind, then judge. |
| `marks` | Boxes or pen strokes the setter drew to point at something. Coordinates are fractions (0–1) of the image width and height. Boxes are `{"kind": "box", "color", "x", "y", "w", "h"}`; pen strokes are `{"kind": "pen", "color", "points": [[x, y], …]}`. |
| `image` | Path of the image file. |
| `image_id`, `image_width`, `image_height` | The source photo and its original size. Questions sharing an `image_id` share a photo. |
| `tags` | Labels on the photo by group: `Location`, `Time of day`, `Traffic density`, `View`, `Weather & visibility`. |
| `sprint` | The annotation round the question was written in. |
| `setter` | Pseudonym of the annotator who wrote it. |
| `blind_answers` | `[{"annotator", "role", "choice"}]`: the checkers' answers given before they saw the setter's. `role` is `c` for a consensus checker, or `second`/`third` for the two inferential checkers. |

## Images

`images/<question id>.jpg` is the exact image sent with that question:
- the original photo, scaled to at most 1,600 px wide, JPEG quality 90;
- the setter's marks drawn in, when there are any (236 questions).

Marks belong to the question, not the photo, so two questions on one photo can have different images. The original
full-resolution photos, without marks, are not in this folder. The coordinates in `marks` let you redraw the marks
on any copy of the photo.

**Use `image_id` when resampling.** Questions on one photo are not independent, so confidence intervals should
resample whole photos. The published intervals use 1,000 resamples of photos.

## Splits (`splits/*.txt`)

Every split is a list of question ids. `code/make_splits.py` rebuilds all of them from the questions and the
published outputs.

Sizes as of 2026-12-18.

| Split | Questions | What it is |
|---|---|---|
| `mcq_all` | 2,791 | Every multiple-choice question, any status. |
| `mcq_accepted` | 2,710 | Accepted MCQs. **Use this for headline numbers.** |
| `mcq_not_accepted` | 81 | Flagged, dropped or unchecked MCQs. Many have a disputed key: blind checkers agree with it only 26.9% of the time. |
| `set1_mcq`, `set2_mcq`, … | 1,378 / 1,413 / … | One split per question set, in the order the sets were run. A model not run on a set has no answers there, and the hard splits use only questions every model answered. |
| `free_text_all`, `free_text_accepted` | 260 / 256 | Free-text questions. |
| `hard_no_all_right` | 1,631 | `mcq_all` without the questions all ten models got right. |
| `hard_no_proprietary_all_right` | 1,119 | Without those all five proprietary models got right. |
| `hard_no_frontier_both_right` | 650 | Without those both frontier models (Gemini 4 Hydrogen and Claude Opus 5.5, the two best on `mcq_all`) got right. |
| `hard_mean_under65` | 1,987 | The fewest questions left out so the ten models' mean is under 65%. |
| `hard_every_max65` | 1,388 | The fewest left out so every model is at 65% or lower. |
| `hard_every_under60` | 1,167 | The fewest left out so every model is under 60%. |
| `hard_every_under60_minus90` | 1,077 | `hard_every_under60` with the next 90 questions also left out. |

How the "fewest" splits are built:
- Start from `mcq_all` and leave out questions one at a time, in a fixed order: most models right first, then
  "both frontier models right" first, then dataset order. Stop as soon as the target holds.
- For the models' mean, this gives the true minimum. For "every model", it is a greedy answer: a cleverer choice
  could need slightly fewer.
- `hard_every_under60_minus90` simply continues the same order for 90 more questions. All 90 were answered
  correctly by 8 of the 10 models, both frontier models included.

**Read the hard splits with care:**
- They are chosen using these ten models' answers, so these models score low on them by construction. A new model
  will usually fall less. Report a hard split as a filtered subset, next to `mcq_accepted`, and say how it was built.
- Chance is still about 40% on every hard split. On the hardest ones, several models score at or below chance
  (see "above chance" in `score.py`). That reflects the filtering, not the models being worse than guessing in
  general.
- Blind human checkers still score 68.5% on `hard_every_under60`, against 29.6–60.0% for the models. So the
  questions left are hard for models, not broken.

## Models and protocol

| Model | OpenRouter id | Settings (as sent) |
|---|---|---|
| Gemini 4 Hydrogen | `google/gemini-4-hydrogen` | reasoning effort minimal, temperature 0 |
| Claude Opus 5.5 | `anthropic/claude-opus-5.5` | reasoning effort minimal |
| Claude Sonnet 5.5 | `anthropic/claude-sonnet-5.5` | reasoning effort minimal |
| GPT-6 Luna | `openai/gpt-6-luna` | reasoning effort minimal |
| Qwen4-Max | `qwen/qwen4-max` | reasoning effort high |
| DeepSeek-V4.1-Flash | `deepseek/deepseek-v4.1-flash-1017` | reasoning effort high; DeepInfra only |
| GLM-5.3-Flash | `z-ai/glm-5.3-flash` | reasoning effort minimal; Z.AI only |
| Mistral Large 4 | `mistralai/mistral-large-4-0` | reasoning effort low, temperature 0; Mistral only |
| Gemma 4 31B | `google/gemma-4-31b-it` | temperature 0; Amazon Bedrock only |
| Qwen3.5-9B | `qwen/qwen3.5-9b` | reasoning off, temperature 0; DeepInfra only |

`config/models.json` holds the exact request options and a note on each setting that differs from the plan. Most
proprietary models can't switch reasoning off through OpenRouter, so they ran at the lowest effort accepted.

**Request settings:**
- one user message, with the image first and then the prompt text; no system prompt;
- at most 16,000 output tokens;
- set 2 requests also asked providers not to log or train on the data (`provider.data_collection: "deny"`); set 1
  requests did not send this flag.

**Options are shuffled** separately for every model and question. The order each model saw is in its output as
`option_order`.

**The prompt.** The scene's location is deliberately left out. The MCQ prompt, with options lettered in the
shuffled order:

```
The image shows a road traffic scene.

Question: <prompt>

Options:
A. <option>
B. <option>
C. <option>

Answer with the letter of the correct option (A, B or C) only.
```

When the setter drew marks, the first line is instead:

```
The image shows a road traffic scene. Coloured boxes or lines were added to the image by the annotators to mark the objects or areas the question refers to; they are not part of the scene.
```

Free-text questions get the same first line, then `Question: <prompt>`, then `Answer in one or two sentences.`

**Scoring:**
- The answer letter is read from the reply by `parse_letter` in `code/dhakavqa.py`. It looks, in order, for a reply
  that starts with the letter, then "answer is X", then the last standalone letter on its line.
- A reply with no letter counts as wrong, and was not asked again (50 such replies from Mistral Large 4, 2 or fewer
  from each other model).
- Failed calls, such as rate limits and provider errors, were retried until answered.
- The Python code reproduces the app that ran the benchmark exactly. It gives byte-identical prompts for all 3,051
  questions and re-reads every stored MCQ reply to the same option.

## Results

`python code/score.py` prints every model's accuracy on every split, with chance-adjusted accuracy and the blind
human baseline (`--csv results.csv` also writes them to a file). As of 2026-12-18, on `mcq_accepted`: Gemini 4
Hydrogen 83.3%, Claude Opus 5.5 83.1%, Qwen4-Max 80.3%, Claude Sonnet 5.5 77.7%, GPT-6 Luna 75.8%, DeepSeek-V4.1-Flash
73.4%, GLM-5.3-Flash 73.4%, Mistral Large 4 72.0%, Gemma 4 31B 70.5%, Qwen3.5-9B 66.7%; blind human checkers 81.3%.
On `hard_every_under60` every model is under 60% (best 60.0%, i.e. 59.98%) while the checkers score 68.5%.

**How the human score is computed.** It is the share of each question's blind checker answers that match the key,
averaged over the questions that have any. Only C and I questions have blind answers. It reads high by design: a C
question is accepted only when its checker agreed with the setter.

## Model outputs (`model_outputs/<model>.jsonl`)

One line per question, with that model's final answer:

| Field | Meaning |
|---|---|
| `question_id`, `code`, `type` | Which question. |
| `model`, `model_id`, `provider` | The model's slug, its OpenRouter id, and the provider that served it. |
| `option_order` | Option ids in the order shown, so the reply's `A` is `option_order[0]`. |
| `chosen_option` | The option id read from the reply, or `null`: always for free text, and for MCQ replies with no letter. |
| `correct` | Against the current answer key; `null` for free text. |
| `error` | `null`, or `no-letter` for an MCQ reply with no option letter. |
| `raw_output` | The reply text, cut at 20,000 characters. |
| `tokens_in`, `tokens_out` | Prompt (image included) and output tokens, including thinking. |
| `cost_usd`, `latency_ms`, `at` | What OpenRouter charged, how long the call took, and when it ended (UTC). |

**Free-text replies are not graded.** Each one sits next to the setter's reference answer in `questions.jsonl`, so
you can grade them with your own rubric or a judge model.

## Reproducing and extending

All the scripts are Python 3.9+ and need nothing outside the standard library. Run them from this folder.

```bash
sha256sum -c SHA256SUMS --quiet              # check the files

python code/score.py                         # every model on every split
python code/score.py mcq_accepted hard_every_under60

python code/make_splits.py                   # rebuild the splits and show each one's numbers
python code/make_splits.py --write           # rewrite splits/*.txt (they come out identical)
```

**Run a model with the same protocol.** `evaluate.py` sends the exact prompts and images, shuffles the options,
reads the letter, and appends to `model_outputs/<name>.jsonl`. If it stops, run it again: it skips what is already
answered and retries what failed.

```bash
export OPENROUTER_API_KEY=...
python code/evaluate.py --preset gemma-4-31b --split mcq_accepted --limit 5     # smoke test first
python code/evaluate.py --model google/gemma-3-4b-it --name gemma-3-4b --split mcq_all --options '{"temperature": 0}'

# Any OpenAI-compatible server, e.g. a local vLLM running a small open model:
python code/evaluate.py --model Qwen/Qwen3.5-0.8B --name qwen3.5-0.8b --base-url http://localhost:8000/v1 --split mcq_all

python code/score.py mcq_accepted            # your model now appears next to the others
```

Things to know before you run it:
- `--split free_text_all` collects free-text replies.
- The shuffle is seeded (`--seed`, default 0), so a rerun shows a model the same order. The published runs used an
  unseeded shuffle, so a rerun of a published model won't see exactly the same orders.
- Writing your outputs into `model_outputs/` doesn't change the hard splits. They are always built from the ten
  published models in `config/models.json`.
- To build hard splits from other models, change `models` in `make_splits.build`.

## Known limitations

- **Two-option questions.** Half the MCQs have two options (many are yes/no), so chance is about 40% overall. Compare
  groups or splits with chance-adjusted accuracy, which `score.py` prints as "above chance".
- **Verifiable questions have no human score.** `V` questions were accepted on the setter's answer, without a blind
  check.
- **Unaccepted questions are included for completeness.** Leave them out of headline numbers.
- **Edits after the run.** Answer keys, statuses and question text are the current ones; the model replies were
  given when each set was run. A key corrected since then is simply scored as corrected (the image, options and
  text the models saw being unchanged). If a question's wording was edited after its run, the reply answers the
  earlier wording: as of 2026-12-18 that is one question, `09-7.7-003`, now flagged.
- **Model and provider variance.** Outputs came from the providers OpenRouter chose, or the one pinned in
  `config/models.json`, on the dates above. The same model may answer differently on another day or provider.
- **Free text is ungraded**, as described above.
