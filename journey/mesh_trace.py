"""Journey mesh scene: run the real Mesh scheduler (mesh/poc/scheduler.py) and trace it.

scheduler.py's own `once` mode prints only the winning backend: on success the list of
laptops it tried and skipped is dropped, and with round robin starting at the first laptop
a switched-off second laptop is never even tried. So this wrapper imports scheduler.py
unchanged, wraps each backend's call to record every attempt (name, ok, seconds, error type),
and sends REQUESTS requests through scheduler.ask() so the round robin routes one request
to each laptop first. Output: one JSON object per line. Never prints backend URLs or env values.

Env: MESH_BACKENDS (same as scheduler.py), MESH_TRACE_REQUESTS (default: one per laptop),
MESH_TRACE_PROMPT (optional prompt).
"""
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mesh", "poc"))
import scheduler  # noqa: E402  (the real scheduler, unmodified)

URL_RE = re.compile(r"https?://\S+")
current = {"request": 0}


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def clean(text):
    return URL_RE.sub("[url]", str(text))[:160]


def traced(name, call):
    def wrapper(prompt):
        t0 = time.time()
        try:
            out = call(prompt)
            emit({"type": "attempt", "request": current["request"], "backend": name, "ok": True,
                  "seconds": round(time.time() - t0, 2)})
            return out
        except Exception as e:  # noqa: BLE001 - report, then let scheduler.ask() fail over
            emit({"type": "attempt", "request": current["request"], "backend": name, "ok": False,
                  "seconds": round(time.time() - t0, 2), "error": clean(f"{type(e).__name__}: {e}")})
            raise
    return wrapper


scheduler.LAPTOPS = [(n, traced(n, c)) for n, c in scheduler.LAPTOPS]
if scheduler.GEMINI:
    scheduler.GEMINI = traced("gemini", scheduler.GEMINI)

names = [n for n, _ in scheduler.LAPTOPS]
emit({"type": "laptops", "names": names, "gemini_fallback": bool(scheduler.GEMINI)})
count = int(os.environ.get("MESH_TRACE_REQUESTS") or max(len(names), 1))
prompt = os.environ.get("MESH_TRACE_PROMPT") or \
    "In one short sentence, tell a guest what Karak Chai is at a Lahore cafe."
answered, by = 0, {}
t_all = time.time()
for i in range(1, count + 1):
    current["request"] = i
    order = [n for n, _ in scheduler._order()]
    # _order() advanced the round robin; step it back so ask() uses the same order we report.
    for _ in range(len(names) - 1):
        next(scheduler._rr)
    emit({"type": "request", "request": i, "first_choice": order[0] if order else None,
          "skipping_cooldown": [n for n in order if scheduler._down_until.get(n, 0) > time.time()]})
    r = scheduler.ask(prompt)
    if r.get("ok"):
        answered += 1
        by[r["backend"]] = by.get(r["backend"], 0) + 1
    else:
        r["errors"] = [clean(e) for e in r.get("errors", [])]
    emit({"type": "result", "request": i, **r})
emit({"type": "summary", "answered": answered, "total": count, "by": by,
      "seconds": round(time.time() - t_all, 2)})
sys.exit(0 if answered == count else 1)
