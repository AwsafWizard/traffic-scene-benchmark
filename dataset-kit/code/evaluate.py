"""Runs a vision-language model on DhakaDrive-VQA with the exact protocol of the published results.

  export OPENROUTER_API_KEY=...
  python code/evaluate.py --preset gemma-4-31b --split mcq_accepted          # a model from config/models.json
  python code/evaluate.py --model qwen/qwen3-vl-8b-instruct --name qwen3-vl-8b --split mcq_all \
      --options '{"temperature": 0}'
  python code/evaluate.py --model my-model --name my-model --base-url http://localhost:8000/v1 --split mcq_all

Writes one JSON line per answer to model_outputs/<name>.jsonl (or --out). Resumable: a question
already answered (or answered with no letter) is skipped, so rerun after a failure or rate limit.
Free-text questions in the split get the free-text prompt and their reply is kept ungraded.

Options are shuffled per model and question. The published runs used an unseeded shuffle; here it
is seeded (--seed, default 0) so a rerun shows each model the same order. Standard library only.
"""
import argparse
import base64
import concurrent.futures
import datetime
import json
import os
import random
import sys
import threading
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dhakavqa import ROOT, build_prompt, free_text_prompt, is_right, load_questions, load_split, parse_letter, read_jsonl  # noqa: E402

OPENROUTER = "https://openrouter.ai/api/v1"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--preset", help="a slug from config/models.json (model id and settings as published)")
    ap.add_argument("--model", help="model id at the endpoint, e.g. google/gemma-3-4b-it")
    ap.add_argument("--name", help="name for the output file (default: preset slug or model id)")
    ap.add_argument("--options", default="{}", help="JSON merged into each request, e.g. reasoning or temperature")
    ap.add_argument("--split", default="mcq_all", help="split name in splits/ or a path to a file of question ids")
    ap.add_argument("--base-url", default=OPENROUTER, help="any OpenAI-compatible /v1 endpoint")
    ap.add_argument("--api-key-env", default="OPENROUTER_API_KEY", help="environment variable holding the key")
    ap.add_argument("--concurrency", type=int, default=6)
    ap.add_argument("--limit", type=int, help="only the first N questions of the split (a smoke test)")
    ap.add_argument("--seed", type=int, default=0, help="seed for the option shuffle")
    ap.add_argument("--max-tokens", type=int, default=16000)
    ap.add_argument("--out", help="output folder (default model_outputs/)")
    args = ap.parse_args()

    options = json.loads(args.options)
    model_id = args.model
    if args.preset:
        presets = {m["slug"]: m for m in json.load(open(os.path.join(ROOT, "config", "models.json")))}
        if args.preset not in presets:
            sys.exit(f"No preset {args.preset!r}; choose from {', '.join(presets)}")
        model_id = presets[args.preset]["openrouter"]
        options = {**presets[args.preset]["options"], **options}
    if not model_id:
        sys.exit("Give --preset or --model.")
    name = args.name or args.preset or model_id.replace("/", "_")
    key = os.environ.get(args.api_key_env, "")
    if args.base_url == OPENROUTER and not key:
        sys.exit(f"Set {args.api_key_env}.")

    questions = {q["id"]: q for q in load_questions()}
    ids = load_split(args.split)[: args.limit]
    out_dir = args.out or os.path.join(ROOT, "model_outputs")
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, f"{name}.jsonl")
    done = {a["question_id"] for a in read_jsonl(out_file) if not a["error"] or a["error"] == "no-letter"}
    queue = [questions[i] for i in ids if i not in done]
    print(f"{name}: {len(queue)} to ask, {len(ids) - len(queue)} already done", flush=True)

    lock = threading.Lock()
    tally = {"done": 0, "right": 0, "failed": 0, "cost": 0.0}

    def ask(q):
        free = q["type"] != "mcq"
        marked = bool(q["marks"])
        if free:
            order, prompt = [], free_text_prompt(q["prompt"], marked)
        else:
            order = [o["id"] for o in q["options"]]
            random.Random(f"{args.seed}:{name}:{q['id']}").shuffle(order)
            prompt = build_prompt(q["prompt"], q["options"], order, marked)
        with open(os.path.join(ROOT, q["image"]), "rb") as f:
            image = base64.b64encode(f.read()).decode()
        body = {
            **options,
            "model": model_id,
            "max_tokens": args.max_tokens,
            "messages": [{"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{image}"}},
                {"type": "text", "text": prompt},
            ]}],
        }
        if args.base_url != OPENROUTER:
            body.pop("provider", None)  # OpenRouter routing; other servers don't know it
        else:
            # Ask providers not to log or train on the test set; report cost.
            body["provider"] = {**options.get("provider", {}), "data_collection": "deny"}
            body["usage"] = {"include": True}
        started = time.time()
        text, error, usage, provider = "", None, {}, None
        for attempt in range(3):
            try:
                req = urllib.request.Request(
                    f"{args.base_url.rstrip('/')}/chat/completions", data=json.dumps(body).encode(),
                    headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {key}"} if key else {})},
                )
                with urllib.request.urlopen(req, timeout=600) as r:
                    reply = json.loads(r.read())
                if reply.get("error"):
                    raise RuntimeError(reply["error"].get("message", "error"))
                content = reply["choices"][0]["message"].get("content")
                text = content if isinstance(content, str) else "\n".join(p.get("text", "") for p in content or [] if isinstance(p, dict))
                usage, provider, error = reply.get("usage") or {}, reply.get("provider"), None
                break
            except (urllib.error.URLError, RuntimeError, KeyError, IndexError, ValueError, TimeoutError) as e:
                detail = e.read().decode(errors="replace")[:300] if isinstance(e, urllib.error.HTTPError) else ""
                error = f"{e} {detail}".strip()[:500]
                time.sleep(5 * (attempt + 1))
        chosen = None if error or free else parse_letter(text, order)
        if not error and not free and chosen is None:
            error = "no-letter"
        if not error and free and not text.strip():
            error = "empty reply"
        answer = {
            "question_id": q["id"], "code": q["code"], "type": q["type"], "model": name, "model_id": model_id,
            "provider": provider, "option_order": order, "chosen_option": chosen, "error": error,
            "raw_output": text[:20000], "tokens_in": usage.get("prompt_tokens"), "tokens_out": usage.get("completion_tokens"),
            "cost_usd": usage.get("cost"), "latency_ms": round((time.time() - started) * 1000),
            "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds"),
        }
        answer["correct"] = None if error and error != "no-letter" else is_right(q, answer)
        with lock:
            with open(out_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(answer, ensure_ascii=False) + "\n")
            tally["done"] += 1
            tally["right"] += bool(answer["correct"])
            tally["failed"] += bool(error) and error != "no-letter"
            tally["cost"] += answer["cost_usd"] or 0
            if tally["done"] % 25 == 0 or tally["done"] == len(queue):
                print(f"  {tally['done']}/{len(queue)}  right {tally['right']}  failed calls {tally['failed']}  ${tally['cost']:.3f}", flush=True)

    with concurrent.futures.ThreadPoolExecutor(args.concurrency) as pool:
        list(pool.map(ask, queue))
    print(f"Done. {tally['failed']} calls failed: rerun to retry them." if tally["failed"] else "Done.", flush=True)
    return 1 if tally["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
