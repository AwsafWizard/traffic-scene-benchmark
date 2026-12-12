"""Freezes a finished benchmark run into the JSON the admin Benchmark page reads:

  mkdir -p data && python3 -I scripts/bench/site-data.py ../benchmark-all > data/benchmark-results.json

The output holds every question's answer key, so data/ is gitignored (the repo is public);
the build traces it into each release.

Needs, in the benchmark folder: questions.raw.jsonl, models.json, runs/*.jsonl (from run.mts) and
questions.people.jsonl (author, sprint and checks per question, exported read-only):

  \\copy (select row_to_json(t) from (select q.id, q.author_id, q.sprint_id, q.created_at,
    coalesce((select json_agg(json_build_object('checker_id', k.checker_id, 'role', k.role,
    'blind_choice', k.blind_choice) order by k.created_at) from checks k where k.question_id = q.id), '[]')
    as checks from questions q where q.status = 'accepted' and q.question_type = 'mcq') t) to 'people.csv' csv

Only ids go in (names are looked up live). Overall 95% CIs use the same bootstrap as analyze.py
(over images, seed 0, 1000 resamples), so the page and results.md agree.
"""
import collections
import glob
import json
import os
import random
import statistics
import sys

root = sys.argv[1]
qs = [json.loads(l) for l in open(os.path.join(root, "questions.raw.jsonl"))]
people = {p["id"]: p for p in map(json.loads, open(os.path.join(root, "questions.people.jsonl")))}
roster = json.load(open(os.path.join(root, "models.json")))
assert set(people) == {q["id"] for q in qs}, "people export doesn't match the questions"

SHORT = {
    "gpt-6-luna": "GPT-6 Luna", "gemini-4-hydrogen": "Gemini 4 H", "claude-sonnet-5.5": "Sonnet 5.5",
    "claude-opus-5.5": "Opus 5.5", "qwen4-max": "Qwen4-Max", "qwen3.5-9b": "Qwen3.5-9B",
    "gemma-4-31b": "Gemma 4 31B", "glm-5.3-flash": "GLM-5.3-F", "mistral-large-4": "Mistral L4",
    "deepseek-v4.1-flash": "DeepSeek V4.1-F",
}


def settings(options):
    out = []
    r = options.get("reasoning")
    if r:
        out.append("thinking off" if r.get("enabled") is False else f"thinking {r.get('effort')}")
    else:
        out.append("no thinking")
    if "temperature" in options:
        out.append(f"temperature {options['temperature']}")
    if options.get("provider"):
        out.append(f"pinned to {', '.join(options['provider']['order'])}")
    return ", ".join(out)


latest = {}
for path in glob.glob(os.path.join(root, "runs", "*.jsonl")):
    rows = {}
    for line in open(path):
        a = json.loads(line)
        rows[a["question_id"]] = a
    latest[os.path.basename(path)[:-6]] = rows

# Bootstrap exactly as analyze.py does (same question order, same seed).
by_image = collections.defaultdict(list)
for q in qs:
    by_image[q["image_id"]].append(q["id"])
images = list(by_image)
rng = random.Random(0)
boots = [[qid for img in (rng.choice(images) for _ in images) for qid in by_image[img]] for _ in range(1000)]

models = []
answers = {}
for m in roster:
    rows = latest[m["slug"]]
    assert set(rows) == set(people), f"{m['slug']} hasn't answered every question"
    assert not any(a["error"] and a["error"] != "no-letter" for a in rows.values()), f"{m['slug']} has failed calls"
    correct = {k: bool(a["correct"]) for k, a in rows.items()}
    vals = sorted(sum(correct[i] for i in b) / len(b) for b in boots)
    lat = [a["latency_ms"] for a in rows.values()]
    models.append({
        "slug": m["slug"], "name": m["name"], "short": SHORT.get(m["slug"], m["name"]), "tier": m["tier"],
        "openrouter": m["openrouter"], "settings": settings(m["options"]), "note": m.get("note"),
        "providers": [p for p, _ in collections.Counter(a["provider"] for a in rows.values() if a["provider"]).most_common()],
        "ci": [vals[25], vals[974]],
        "cost": round(sum(a["cost"] or 0 for a in rows.values()), 4),
        "tokensIn": round(statistics.mean(a["tokens_in"] or 0 for a in rows.values())),
        "tokensOut": round(statistics.mean(a["tokens_out"] or 0 for a in rows.values())),
        "latencyMs": round(statistics.median(lat)),
        "ranAt": [min(a["at"] for a in rows.values()), max(a["at"] for a in rows.values())],
    })
    # [chosen option id or null, the option ids in the order this model was shown them]
    answers[m["slug"]] = [[rows[q["id"]]["chosen_option"], "".join(rows[q["id"]]["option_order"])] for q in qs]
    assert all(len(o) == 1 for q in qs for o in rows[q["id"]]["option_order"]), "option ids must be single characters"

questions = []
for q in qs:
    p = people[q["id"]]
    questions.append({
        "id": q["id"], "code": q["code"], "prompt": q["prompt"],
        "options": [[o["id"], o["text"]] for o in q["options"]], "correct": q["correct_option"],
        "cat": q["category"], "catName": q["category_name"], "sub": q["subtype"], "subName": q["subtype_name"],
        "v": q["verifiability"], "marks": sorted({mk["kind"] for mk in q["marks"]}), "tags": q["tags"],
        "image": q["image_id"], "author": p["author_id"], "sprint": p["sprint_id"], "sprintName": q["sprint"],
        "written": p["created_at"],
        # [checker id, role, blind answer or null]
        "checks": [[k["checker_id"], k["role"], k["blind_choice"]] for k in p["checks"]],
    })

json.dump({
    "name": os.path.basename(os.path.abspath(root)),
    "frozenAt": max(m["ranAt"][1] for m in models)[:10],
    "models": models, "questions": questions, "answers": answers,
}, sys.stdout, ensure_ascii=False, separators=(",", ":"))
