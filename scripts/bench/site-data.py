"""Freezes finished benchmark runs into the JSON the admin Benchmark page reads:

  mkdir -p data && python3 -I scripts/bench/site-data.py ../benchmark-all ../benchmark-2 ../benchmark-3 > data/benchmark-results.json

Each folder is one set of questions (named after the folder); the page can show them apart or
together. Only multiple-choice questions go in: free-text replies are on the answers page.
The output holds every question's answer key, so data/ is gitignored (the repo is public);
the build traces it into each release.

Needs, in each folder: questions.raw.jsonl, models.json (the same models in every folder),
runs/*.jsonl (from run.mts) and questions.people.jsonl (author, sprint and checks per question,
exported read-only):

  \\copy (select row_to_json(t) from (select q.id, q.author_id, q.sprint_id, q.created_at,
    coalesce((select json_agg(json_build_object('checker_id', k.checker_id, 'role', k.role,
    'blind_choice', k.blind_choice) order by k.created_at) from checks k where k.question_id = q.id), '[]')
    as checks from questions q where q.id = any('{…question ids…}'::uuid[])) t) to 'people.csv' csv

Only ids go in (names are looked up live). Confidence intervals are computed by the page for
whatever questions it shows.
"""
import collections
import json
import os
import statistics
import sys

roots = sys.argv[1:]
assert roots, "Pass one or more benchmark folders."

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


roster = json.load(open(os.path.join(roots[0], "models.json")))
qs, rows = [], {m["slug"]: {} for m in roster}
for root in roots:
    assert [m["slug"] for m in json.load(open(os.path.join(root, "models.json")))] == list(rows), f"{root} has other models"
    sets = os.path.basename(os.path.abspath(root))
    people = {p["id"]: p for p in map(json.loads, open(os.path.join(root, "questions.people.jsonl")))}
    here = [q for q in map(json.loads, open(os.path.join(root, "questions.raw.jsonl"))) if q["question_type"] == "mcq"]
    assert all(q["id"] in people for q in here), f"{root}: people export doesn't cover the questions"
    for q in here:
        q["set"], q["people"] = sets, people[q["id"]]
        # The first set was all accepted when it was frozen; later folders record each question's status.
        q.setdefault("status", "accepted")
    qs += here
    ids = {q["id"] for q in here}
    # skipped.json names models that were not run on this folder's questions; they get no answer (null) there.
    skipped = json.load(open(os.path.join(root, "skipped.json"))) if os.path.exists(os.path.join(root, "skipped.json")) else {}
    assert set(skipped) <= set(rows), f"{root}: skipped.json names an unknown model"
    for slug in rows:
        if slug in skipped:
            continue
        latest = {}
        for line in open(os.path.join(root, "runs", f"{slug}.jsonl")):
            a = json.loads(line)
            if a["question_id"] in ids:
                latest[a["question_id"]] = a
        assert set(latest) == ids, f"{root}: {slug} hasn't answered every question"
        assert not any(a["error"] and a["error"] != "no-letter" for a in latest.values()), f"{root}: {slug} has failed calls"
        rows[slug].update(latest)

models, answers = [], {}
for m in roster:
    r = rows[m["slug"]]
    models.append({
        "slug": m["slug"], "name": m["name"], "short": SHORT.get(m["slug"], m["name"]), "tier": m["tier"],
        "openrouter": m["openrouter"], "settings": settings(m["options"]), "note": m.get("note"),
        "providers": [p for p, _ in collections.Counter(a["provider"] for a in r.values() if a["provider"]).most_common()],
        "ranAt": [min(a["at"] for a in r.values()), max(a["at"] for a in r.values())],
    })
    assert all(len(o) == 1 for a in r.values() for o in a["option_order"]), "option ids must be single characters"
    # [chosen option id or null, the option ids in the order shown, cost in USD, tokens in, tokens out, ms],
    # or null where the model was not run on that question (skipped.json).
    answers[m["slug"]] = [
        [a["chosen_option"], "".join(a["option_order"]), a["cost"] or 0, a["tokens_in"] or 0, a["tokens_out"] or 0, a["latency_ms"]]
        if a else None
        for a in (r.get(q["id"]) for q in qs)
    ]

questions = []
for q in qs:
    p = q["people"]
    questions.append({
        "id": q["id"], "code": q["code"], "prompt": q["prompt"], "set": q["set"], "status": q["status"],
        "options": [[o["id"], o["text"]] for o in q["options"]], "correct": q["correct_option"],
        "cat": q["category"], "catName": q["category_name"], "sub": q["subtype"], "subName": q["subtype_name"],
        "v": q["verifiability"], "marks": sorted({mk["kind"] for mk in q["marks"]}), "tags": q["tags"],
        "image": q["image_id"], "author": p["author_id"], "sprint": p["sprint_id"], "sprintName": q["sprint"],
        "written": p["created_at"],
        # [checker id, role, blind answer or null]
        "checks": [[k["checker_id"], k["role"], k["blind_choice"]] for k in p["checks"]],
    })

json.dump({
    "name": " + ".join(os.path.basename(os.path.abspath(r)) for r in roots),
    "sets": [os.path.basename(os.path.abspath(r)) for r in roots],
    "frozenAt": max(m["ranAt"][1] for m in models)[:10],
    "models": models, "questions": questions, "answers": answers,
}, sys.stdout, ensure_ascii=False, separators=(",", ":"))
