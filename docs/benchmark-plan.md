# DhakaDrive-VQA benchmark v0.1: evaluation plan

Drafted 12 Dec 2026. Runs 12 models on a frozen 550-question subset of the annotation platform's accepted questions.

## 0. Where the dataset stands

Production (Supabase), read-only queries on 12 Dec 2026:

| Status | MCQ | Description | Total |
|---|---|---|---|
| accepted | **1,379** | 132 | 1,511 |
| written (Sprint 3.5, still writing) | 197 | 49 | 246 |
| checking | 8 | — | 8 |
| flagged | 24 | 3 | 27 |
| dropped | 21 | — | 21 |
| **all** | | | **1,813** |

- **Pool: 1,379 accepted MCQs** on 1,227 images, from Test Sprint (28), Sprint 1 (543), Sprint 2 (441) and Sprint 3 (499).
- No true/false questions exist. 67% of the pool are 2-option MCQs.
- 840 pool questions have blind checker answers (human baseline).
- Nothing has run yet: 0 model answers, 0 model samples, **0 API connections**.

## 1. The subset: 550 questions (frozen)

**Rule:** accepted MCQs created before 2026-12-12 00:00 (Dhaka time); at most 2 per image; at most **15 per subtype**; subtypes with fewer than 3 questions left out (7.1 and 7.4, 1 each). Order within each subtype comes from `md5(id || 'dhakadrive-v0.1')`, so anyone with database access can regenerate it exactly.

**Manifest:** [benchmark-v0.1-manifest.csv](benchmark-v0.1-manifest.csv) (question id, code, category, subtype, verifiability, option count, image id, has-blind-answer).

| | |
|---|---|
| Questions / images / subtypes | 550 / 525 / 38 |
| Per category | 1: 75 · 2: 60 · 3: 75 · 4: 82 · 5: 75 · 6: 60 · 7: 93 · **8: 30** |
| Verifiability | V 181 · C 245 · I 124 |
| Options | 2: 350 · 3: 154 · 4: 41 · 5: 5 |
| Chance-level accuracy | **43.2%** |
| With blind human answers | 353 |
| Below the cap | 4.1 (7), 7.9 (3) |

Precision (95% CI, at ~60% accuracy):

| Level | n | ± |
|---|---|---|
| Overall | 550 | 4.1 pp |
| Per category | 60–93 | 10–12 pp (category 8: 17.5 pp) |
| Per V / C / I | 124–245 | 6–8.6 pp |
| Per subtype | 15 | ~25 pp (descriptive only) |

A paired McNemar test on 550 questions detects gaps of about 6–7 pp between two models. That supports tier-level claims, not rankings of neighbouring models.

Reportable scene slices: Day vs Night, Dashcam vs CCTV, density, location. Weather, Roadside and Dawn/dusk are too thin to report. Treat them as a dataset gap for Sprint 4.

## 2. Roster: 12 models, 6 tiers, 10 labs

Same tier structure as the AstroLabe roster. The domain-specialist tier is driving and physical-scene models instead of astronomy. All 12 take image input.

| # | Model | Lab | API ID / Hugging Face repo | Size | Access | Hosting | Role |
|---|---|---|---|---|---|---|---|
| **Proprietary, fast (thinking off / lowest effort): 3** |||||||||
| 1 | GPT-6 Luna | OpenAI | `gpt-6-luna`* | — | Closed API | OpenAI API | Cheap OpenAI baseline |
| 2 | Gemini 4 Hydrogen (thinking off) | Google | `gemini-4-hydrogen` | — | Closed API | Gemini API | Google fast tier; closed pair to #7 |
| 3 | Claude Sonnet 5.5 (thinking off) | Anthropic | `claude-sonnet-5-5` | — | Closed API | Anthropic API | Anthropic fast tier |
| **Proprietary reasoning (highest reasoning setting): 1** |||||||||
| 4 | Qwen4-Max | Alibaba | `qwen4-max`* | — | Closed API | DashScope (intl) | Alibaba flagship; closed pair to #6 |
| **Open-weight, ≤10B: 2** |||||||||
| 5 | InternVL3.5-8B | Shanghai AI Lab | `OpenGVLab/InternVL3_5-8B` | 8B | Apache-2.0 | vLLM, 1× RTX 4090 | Widely used open baseline |
| 6 | Qwen3.5-9B | Alibaba | `Qwen/Qwen3.5-9B` | 9B | Apache-2.0 | vLLM, 1× RTX 4090 | Small Qwen; LoRA base candidate |
| **Open-weight, >10B: 3** |||||||||
| 7 | Gemma 4 31B | Google | `google/gemma-4-31B-it` | 31B | Apache-2.0 | vLLM, 1× A100-80G | Largest Gemma |
| 8 | GLM-5.3-Flash | Zhipu (Z.ai) | `zai-org/GLM-5.3-Flash` | 320B MoE | MIT | Z.ai API | Zhipu open vision model |
| 9 | Mistral Large 4 | Mistral AI | `mistralai/Mistral-Large-4-1T-A52B` | 1T-A52B | Mistral (custom) | Mistral API | European open model |
| **Open-weight reasoning: 1** |||||||||
| 10 | DeepSeek-V4.1-Flash | DeepSeek | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | 552B-A16B | MIT | DeepSeek API | Open reasoner |
| **Driving / physical-scene specialists: 2** |||||||||
| 11 | Impromptu VLA | Impromptu VLA authors | repo † | ~3B (Qwen2.5-VL base) † | check † | vLLM, 1× RTX 4090 | Trained on unstructured-road corner cases; closest to Dhaka |
| 12 | Cosmos-Reason2 8B | NVIDIA | `nvidia/Cosmos-Reason2-8B` † | 8B | NVIDIA Open Model License † | vLLM, 1× RTX 4090 | Physical-AI reasoning incl. driving |

\* API ID inferred (from the AstroLabe roster); confirm with "List remote models" on the connection.
† Not verified; check the repo, size and licence on Hugging Face before P1.

**Why these 12:**
- **10 labs, 4 regions** (US, China, Europe, plus the driving specialists).
- **Two closed/open pairs from the same lab:** Google (Gemini 4 Hydrogen vs Gemma 4 31B) and Alibaba (Qwen4-Max vs Qwen3.5-9B).
- **Same-size comparison:** the two 8–9B generalists (#5, #6) against the two driving/physical specialists (#11, #12). This tests whether driving training helps on Dhaka scenes.
- **Reasoning vs not:** 3 fast proprietary models against 1 reasoning proprietary model plus 1 open reasoner. No same-lab fast/reasoning pair while Opus 5.5 is out.

**Left out, from the 22-model list:** Claude Opus 5.5 (removed for now; it was the biggest cost item at ~$60), GPT-6 Astra (about $120 on its own at this size; swap it in for Qwen4-Max if a same-lab OpenAI fast/reasoning pair matters more than covering Alibaba), Gemma 4 E2B / 12B, Qwen3.5-2B, Qwen3.8-27B, InternVL3.5-38B, Muse Spark Open (816B, provider access uncertain), DriveLMM-o1, Senna.

**Hosting notes:**
- GLM-5.3-Flash, Mistral Large 4 and DeepSeek-V4.1-Flash are open weights served by their providers' APIs, at unknown precision. Say so in the paper.
- Impromptu VLA may answer in its own driving format rather than with a letter. Report its no-letter rate; don't tune prompts per model.

**Production `models` table changes (P1):**
- Already present, fill in `model_id`: GPT-6 Luna, InternVL3.5 8B, Gemma 4 31B (activate), GLM-5.3-Flash (activate), Impromptu VLA, Cosmos-Reason2 8B.
- Claude Sonnet 5.5: present in the catalogue but inactive. Rename it to "Claude Sonnet 5.5 (thinking off)", activate it, check that `model_id` = `claude-sonnet-5-5`, link it to the Anthropic connection, and set `request_options` to `{"thinking": {"type": "disabled"}}` so thinking is off explicitly rather than left to the default.
- Rename "Qwen3.5 (small dense, ≤10B)" → "Qwen3.5-9B".
- Add: Gemini 4 Hydrogen (thinking off), Qwen4-Max, Mistral Large 4, DeepSeek-V4.1-Flash.
- Deactivate every other active catalogue model (Claude Opus 5.5 and Haiku 4.5 included) so the check page shows only the roster.

## 3. Protocol

- **Prompt:** the existing `buildPrompt` (question, lettered options, "Answer with the letter of the correct option only."), with the setter's marks drawn into the image. The same prompt for every model; no system prompt, no few-shot.
- **Option order:** shuffled fresh per call and stored in `model_answers.option_order` (current behaviour, kept).
- **Decoding:** temperature 0 where allowed. Fast tier: thinking off or lowest effort. Reasoning tier and DeepSeek: the provider's highest reasoning setting, in `request_options`.
- **One run per model.** The top model in each tier gets a second run on 150 questions to measure run-to-run variance.
- **Parse failures and errors count as wrong** (errors are retried twice first). Both rates are reported.

## 4. Execution

| Phase | What | Exit criterion |
|---|---|---|
| P0 | ✅ Subset drawn and manifest saved. Load it into `model_samples`, each question under its own sprint, so the existing check page and Runner pick it up. | 550 rows in `model_samples`. |
| P1 | Create connections: OpenAI, Google, Anthropic, Alibaba (DashScope intl), Z.ai, Mistral, DeepSeek, self-hosted vLLM. Make the model table changes in §2. | "List remote models" shows every ID. |
| P2 | **Smoke test:** 16 questions (2 per category) on all 12 models. For Sonnet 5.5, confirm that output tokens stay at a handful per answer (thinking really off). | Parse rate ≥95% (specialists excepted); cost and latency per question noted. |
| P3 | Full run, cheapest first: fast → open ≤10B → specialists → open >10B → open reasoner → proprietary reasoning. | 550 answers per model. |
| P4 | Variance re-runs; extract the human baseline. | — |
| P5 | Analysis and write-up. | — |

The Runner sends 3 requests at a time from a browser tab. Reasoning models can take minutes per call, so leave the tab open for a few hours per model.

### How it actually runs (decided 12 Dec)

Offline, through OpenRouter, with no web portal and no database writes:

- `../benchmark-v0.1/` (outside git, private: faces and plates) holds `questions.raw.jsonl` (550 questions with options, answers, marks, tags and blind checker answers), `images/<question id>.jpg` (marks already drawn, same transform the app uses) and `models.json` (OpenRouter IDs and reasoning settings).
- `scripts/bench/fetch-images.mts` built the image folder (one-off). `scripts/bench/run.mts` asks the models and appends one JSONL line per answer to `runs/<model>.jsonl`. It uses the app's own `buildPrompt`, `newOrder`, `parseLetter` and `openAIBody`. It can be resumed: rerunning retries only failed requests. For analysis, take the latest line per question.
- 9 of the 12 models are on OpenRouter. InternVL3.5-8B, Impromptu VLA and Cosmos-Reason2 8B need a GPU (vLLM) or a swap.
- Each answer records the OpenRouter provider that served it. After the smoke test, pin each open model to that provider (`"provider": {"order": [...], "allow_fallbacks": false}` in `models.json`).

## 5. Budget (rough; check prices before P3)

Assumptions: ~2k input tokens per question; output ~10 tokens (fast/open) or ~4k (reasoning); 550 questions + 25% for the smoke test, retries and variance runs ≈ 690 calls per model.

| Model | $/M in / out | Est. |
|---|---|---|
| Qwen4-Max (reasoning) | ~2 / 6 (Qwen3.8-Max price) | ~$20 |
| DeepSeek-V4.1-Flash (reasoning) | ~0.3 / 1.2 | ~$4 |
| GPT-6 Luna, Gemini 4 Hydrogen | 0.1 / 0.5; ~1.5 / 7.5 | ~$3 |
| Claude Sonnet 5.5 (thinking off) | 2 / 10 (catalogue) | ~$3 |
| GLM-5.3-Flash, Mistral Large 4 | ~0.5–2 / 1.5–6 | ~$5 |
| **API total** | | **~$40** |
| GPU: 4 models on an RTX 4090, Gemma 4 31B on an A100 | | ~6 GPU-hours |

## 6. Analysis

- **Accuracy** and **chance-adjusted accuracy** `(acc − chance) / (1 − chance)` with chance = 1/#options. Chance overall is 43.2%, so raw accuracy alone flatters every model.
- Broken down by category, V/C/I, option count and the reportable scene slices.
- **95% CIs** by bootstrap over images; **paired McNemar tests** for the comparisons below.
- **Human baseline:** checker blind answers on the 353 questions that have them. Models are compared on the same 353. Acceptance partly depends on checker agreement, so treat this as a ceiling, not a peer.
- **Position bias** (accuracy by the letter the correct answer sat under) and **no-letter / error rates**.

Questions the results answer:
1. Does reasoning help, and more on I (inferential) than on V (verifiable) questions?
2. How big is the closed/open gap within Google and within Alibaba?
3. Do driving/physical specialists beat same-size generalists on Dhaka scenes?
4. Which subtypes do all models fail that humans get right?

## 7. Risks

| Risk | Mitigation |
|---|---|
| Category 8 has only 30 questions | Report it with its CI; ask Sprint 4 for more 8.x MCQs. |
| Inferred API IDs or HF repos are wrong | Verify in P1; the smoke test catches the rest. |
| Specialists can't follow the letter format | Report the no-letter rate; optionally a lenient second parse, reported separately. |
| 2-option questions dominate (64%) | Always pair raw with chance-adjusted accuracy. |
| Faces / plates in images | Exports are private (signed URLs); blur before any public release. |

## Appendix: regenerating the subset (read-only)

```sql
begin transaction read only;
with e as (
  select q.id, q.code, q.subtype_id, q.image_id, q.verifiability, jsonb_array_length(q.options) n_opts,
    row_number() over (partition by q.image_id order by md5(q.id::text || 'dhakadrive-v0.1')) ri
  from questions q
  where q.status = 'accepted' and q.question_type = 'mcq' and q.created_at <= '2026-12-12 00:00:00+06'),
e2 as (
  select e.*, count(*) over (partition by subtype_id) n_sub,
    row_number() over (partition by subtype_id order by md5(id::text || 'dhakadrive-v0.1')) rs
  from e where ri <= 2)
select e2.id, e2.code, c.code category, st.code subtype, e2.verifiability, e2.n_opts, e2.image_id
from e2 join subtypes st on st.id = e2.subtype_id join categories c on c.id = st.category_id
where rs <= 15 and n_sub >= 3
order by c.sort, st.sort, e2.code;   -- 550 rows
rollback;
```

Caveat: if an accepted question is later dropped or edited back out of `accepted`, rerunning this gives a different set. The CSV manifest is the source of truth for v0.1.
