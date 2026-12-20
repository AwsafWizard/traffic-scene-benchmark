"""Rebuilds the run folders site-data.py reads from a downloaded dataset archive (DhakaDrive-VQA-v1.tar),
for a machine that doesn't have the original runs:

  python3 -I scripts/bench/from-kit.py DhakaDrive-VQA-v1 questions.people.jsonl out/
  mkdir -p data && python3 -I scripts/bench/site-data.py out/benchmark-all out/benchmark-2 > data/benchmark-results.json

The archive names people by pseudonym, so the real ids come from questions.people.jsonl: the read-only
export described in site-data.py, for the archive's multiple-choice questions. Answer keys and statuses
are the archive's, which are the database's when it was built (newer than at the run; see its
changes_since_run.csv).
"""
import json
import os
import sys

kit, people_file, out = sys.argv[1:4]
# The archive's set names, and the run folder each was frozen in (the page labels sets by folder).
FOLDER = {"set1": "benchmark-all", "set2": "benchmark-2", "set3": "benchmark-3"}

questions = [json.loads(line) for line in open(os.path.join(kit, "data", "questions.jsonl"))]
people = [json.loads(line) for line in open(people_file)]
roster = json.load(open(os.path.join(kit, "config", "models.json")))
replies = {
    m["slug"]: {a["question_id"]: a for a in map(json.loads, open(os.path.join(kit, "model_outputs", f"{m['slug']}.jsonl")))}
    for m in roster
}

for name in sorted({q["set"] for q in questions}):
    here = [q for q in questions if q["set"] == name]
    root = os.path.join(out, FOLDER[name])
    os.makedirs(os.path.join(root, "runs"), exist_ok=True)
    with open(os.path.join(root, "questions.raw.jsonl"), "w") as f:
        for q in here:
            f.write(json.dumps({
                "id": q["id"], "code": q["code"], "prompt": q["prompt"], "question_type": q["type"], "status": q["status"],
                "options": q["options"], "correct_option": q["answer"], "category": q["category"],
                "category_name": q["category_name"], "subtype": q["subtype"], "subtype_name": q["subtype_name"],
                "verifiability": q["verifiability"], "marks": q["marks"], "tags": q["tags"], "image_id": q["image_id"],
                "sprint": q["sprint"],
            }, ensure_ascii=False) + "\n")
    with open(os.path.join(root, "questions.people.jsonl"), "w") as f:
        for p in people:
            f.write(json.dumps(p) + "\n")
    json.dump(roster, open(os.path.join(root, "models.json"), "w"), indent=2)
    ids = [q["id"] for q in here]
    for slug, by_id in replies.items():
        with open(os.path.join(root, "runs", f"{slug}.jsonl"), "w") as f:
            for i in ids:
                a = by_id.get(i)
                if a is None:
                    continue
                f.write(json.dumps({
                    "question_id": i, "chosen_option": a["chosen_option"], "option_order": a["option_order"],
                    "cost": a["cost_usd"], "tokens_in": a["tokens_in"], "tokens_out": a["tokens_out"],
                    "latency_ms": a["latency_ms"], "provider": a["provider"], "at": a["at"], "error": a["error"],
                }) + "\n")
    print(f"{FOLDER[name]}: {len(here)} questions ({sum(q['type'] == 'mcq' for q in here)} multiple choice)", file=sys.stderr)
