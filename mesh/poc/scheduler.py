"""Mesh scheduler (request-level): every laptop runs its own copy of the model.

Each request goes to the next healthy laptop (round robin). A laptop that errors
or times out is skipped for COOLDOWN seconds, then tried again. If every laptop
is down, the request falls back to the Gemini free tier (when GEMINI_API_KEY is set).
Standard library only (macOS system Python 3.9).

Config (environment):
  MESH_BACKENDS  comma list of name=url, e.g. "m5=http://127.0.0.1:8081,m4=http://172.16.27.172:8080"
  MESH_API_KEY   key every llama-server was started with (--api-key)
  GEMINI_API_KEY optional fallback; GEMINI_MODELS defaults to gemini-flash-lite-latest, then named lite models

Usage:
  python3 scheduler.py once "prompt"
  python3 scheduler.py loop [count] [gap_s]      # sequential; stop a laptop mid-run to test failover
  python3 scheduler.py burst [count]             # concurrent requests; shows load spreading
"""
import itertools
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

TIMEOUT = float(os.environ.get("MESH_TIMEOUT", "30"))
COOLDOWN = float(os.environ.get("MESH_COOLDOWN", "15"))
MAX_TOKENS = int(os.environ.get("MESH_MAX_TOKENS", "64"))
API_KEY = os.environ.get("MESH_API_KEY", "")


def _post(url, body, headers=None):
    req = urllib.request.Request(
        url, data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read())


def llama_call(base):
    def call(prompt):
        out = _post(base + "/v1/chat/completions",
                    {"messages": [{"role": "user", "content": prompt}], "max_tokens": MAX_TOKENS,
                     # Gemma 4 "thinks" first by default; short agent calls need the answer only.
                     "chat_template_kwargs": {"enable_thinking": False}},
                    {"Authorization": f"Bearer {API_KEY}"} if API_KEY else None)
        tps = (out.get("timings") or {}).get("predicted_per_second")
        return out["choices"][0]["message"]["content"], tps
    return call


def gemini_call():
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        return None
    # Free tier often answers 503 (overloaded), 429 (rate limit) or just stalls.
    # Lite first (fastest); an overload gets one quick retry, anything else
    # (timeout, unknown model, empty answer) moves straight to the next model.
    models = os.environ.get("GEMINI_MODELS", "gemini-flash-lite-latest,gemini-3.5-flash-lite,gemini-2.5-flash-lite,gemini-flash-latest").split(",")
    gem_timeout = float(os.environ.get("GEMINI_TIMEOUT", "15"))

    def call(prompt):
        last = None
        for model in (m.strip() for m in models if m.strip()):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            body = {"contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"maxOutputTokens": max(MAX_TOKENS, 256)}}
            for attempt in range(2):
                try:
                    req = urllib.request.Request(
                        url, data=json.dumps(body).encode(),
                        headers={"Content-Type": "application/json", "x-goog-api-key": key})
                    with urllib.request.urlopen(req, timeout=gem_timeout) as r:
                        out = json.loads(r.read())
                    parts = out["candidates"][0].get("content", {}).get("parts", [])
                    text = "".join(p.get("text", "") for p in parts).strip()
                    if not text:
                        raise ValueError(f"{model}: empty answer")
                    return text, None
                except urllib.error.HTTPError as e:
                    last = e
                    if e.code in (429, 503) and attempt == 0:
                        time.sleep(1)
                        continue
                    break
                except Exception as e:  # noqa: BLE001 - timeout, network, empty: next model
                    last = e
                    break
        raise last
    return call


def _parse_backends():
    raw = os.environ.get("MESH_BACKENDS", "m5=http://127.0.0.1:8081")
    pairs = [p.split("=", 1) for p in raw.split(",") if p.strip()]
    return [(n.strip(), llama_call(u.strip().rstrip("/"))) for n, u in pairs]


LAPTOPS = _parse_backends()
GEMINI = gemini_call()
_rr = itertools.cycle(range(max(len(LAPTOPS), 1)))
_lock = threading.Lock()
_down_until = {}


def _order():
    if not LAPTOPS:
        return []
    with _lock:
        start = next(_rr)
    return [LAPTOPS[(start + i) % len(LAPTOPS)] for i in range(len(LAPTOPS))]


def ask(prompt):
    errors = []
    candidates = [b for b in _order() if _down_until.get(b[0], 0) <= time.time()]
    if GEMINI:
        candidates.append(("gemini", GEMINI))
    for name, call in candidates:
        t0 = time.time()
        try:
            text, tps = call(prompt)
            return {"ok": True, "backend": name, "seconds": round(time.time() - t0, 2),
                    "tokens_per_s": round(tps, 1) if tps else None, "text": text.strip()}
        except Exception as e:  # noqa: BLE001 - any failure means "try the next one"
            _down_until[name] = time.time() + COOLDOWN
            errors.append(f"{name}: {type(e).__name__}: {e}"[:160])
    return {"ok": False, "backend": None, "errors": errors}


def _line(i, r):
    if r["ok"]:
        return f'[{i:02d}] {r["backend"]:7s} {r["seconds"]:>5}s  {r["tokens_per_s"] or "-":>5} tok/s'
    return f'[{i:02d}] FAILED  ' + "; ".join(r["errors"])


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "once"
    print("laptops:", ", ".join(n for n, _ in LAPTOPS), "| gemini fallback:", "on" if GEMINI else "off")
    if mode == "once":
        prompt = sys.argv[2] if len(sys.argv) > 2 else "In one sentence, what is a café?"
        print(json.dumps(ask(prompt), indent=2, ensure_ascii=False))
        return
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    prompts = [f"Request {i}: name one popular dish in Lahore, in five words." for i in range(1, count + 1)]
    t0 = time.time()
    if mode == "burst":
        with ThreadPoolExecutor(max_workers=len(LAPTOPS) * 2) as pool:
            results = list(pool.map(ask, prompts))
        for i, r in enumerate(results, 1):
            print(_line(i, r))
    else:
        gap = float(sys.argv[3]) if len(sys.argv) > 3 else 2
        results = []
        for i, p in enumerate(prompts, 1):
            r = ask(p)
            results.append(r)
            print(_line(i, r), flush=True)
            time.sleep(gap)
    ok = sum(r["ok"] for r in results)
    by = {}
    for r in results:
        if r["ok"]:
            by[r["backend"]] = by.get(r["backend"], 0) + 1
    print(f"\n{ok}/{count} answered in {round(time.time() - t0, 1)}s; by laptop: {by}")
    sys.exit(0 if ok == count else 1)


if __name__ == "__main__":
    main()
