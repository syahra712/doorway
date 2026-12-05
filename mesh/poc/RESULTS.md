# Mesh PoC results

Run on 5 Dec 2026, on the venue Wi-Fi. llama.cpp build b13004 everywhere. Model: `gemma-4-E2B-it-Q4_0.gguf` (2.84 GB).

## Machines
| Role | Machine | IP | Notes |
|---|---|---|---|
| Host | MacBook, Apple M5, 16 GB | 172.16.27.16 | loads the model, runs the scheduler |
| Worker 1 | MacBook Air, Apple M4, 16 GB | 172.16.27.172 | Metal GPU, ~12 GB usable |
| Worker 2 | Windows, Ryzen 7 PRO 4750U, CPU build | 172.16.29.207 | only ~2.5 GB RAM free at start |

## Gate 0: netcheck — PASS
- Host reaches both workers on port 50052. The venue Wi-Fi does **not** block device-to-device traffic.
- Latency is high and jumpy for a LAN: ping to the M4 averaged 65 ms (14–163 ms); to the Windows laptop 46 ms (21–107 ms). Expect this to slow mesh generation.

## Gate 1: baseline (host only) — PASS
`llama-bench -ngl 99 -p 128 -n 64 -r 3` on the M5 (Metal):
- prompt processing (pp128): **2,687 tokens/s**
- generation (tg64): **37.9 tokens/s**

## Gate 2: mesh, layer split over Wi-Fi — FAIL (too slow)
- 3-laptop run (M5 + M4 + Windows #1): first attempt could not connect to the M4 ("Failed to connect"), although the port answered seconds later. Treated as a Wi-Fi hiccup; not retried.
- 2-laptop run (M5 host + M4 worker), `llama-bench -r 1 --rpc 172.16.27.172:50052`:
  - prompt processing: **12.6 tokens/s** (about 213× slower than the M5 alone)
  - generation: **0.50 tokens/s** (about 76× slower). Unusable live.
- Cause (inferred): llama.cpp RPC makes several network round trips per generated token; at 45–160 ms Wi-Fi latency that dominates. The model already fits on one laptop, so splitting it only adds network time.
- Not tested: adding the Windows CPU laptop (it would only add more round trips and a slower device).

## Decision needed
Layer-splitting one model across laptops does not work on venue Wi-Fi. Options:
1. **Request-level mesh (recommended)**: every laptop runs its own full copy of a small model; the scheduler spreads requests across laptops and fails over when one drops. One network round trip per request, so each laptop runs at its own local speed.
2. **Layer split over a Thunderbolt cable** between the two Macs (much lower latency than Wi-Fi; the RPC server reports "RDMA auto-negotiate enabled"). Untested.

## Request-level mesh (chosen after Gate 2)
Every laptop runs its own full copy of the model (`llama-server`); `scheduler.py` round-robins requests and skips a laptop that fails, then falls back to Gemini.
- Host server (M5, 127.0.0.1:8081): single request 0.4 s at ~62 tokens/s; burst of 6 concurrent requests answered 6/6 in 1.5 s (~24–33 tokens/s each).
- Gemma 4 "thinks" before answering by default, which used the whole 64-token budget and returned empty text. Fixed by sending `chat_template_kwargs.enable_thinking=false`.
- Gemini fallback (free tier, key set in the user's terminal only): first tries got 503 (overloaded) and a 30 s timeout on `gemini-flash-latest`. After switching to `gemini-flash-lite-latest` first, 15 s timeout and skip-on-failure, the fallback answered in 3.2 s with no laptop available.

## Two-Mac burst — PASS
Sara's M4 runs its own `llama-server` on :8080 (port locked to the host's IP with pf). Single request: 0.9 s at 53 tokens/s.
`MESH_BACKENDS="m5=...:8081,m4=...:8080" COUNT=12 run.sh burst`: **12/12 answered in 1.7 s, split 6 / 6** between the Macs (20–48 tokens/s per request).

## Gate 3: failover — PASS (Mac to Mac)
- First run (30 requests): 30/30 answered, but Sara's server was never stopped, so it only proved load-balancing (15 / 15).
- Second run: the host's own server (M5) was killed after request 6. **16/16 answered**; requests 7–16 all went to the M4 with no failures (0.24–0.61 s each).
- Not yet run: the same test with the Gemini key set, so that losing *both* Macs falls back to Gemini (Gemini fallback alone was verified separately: 3.2 s).

## Doorway agent demo with Gemini as the brain — PASS
- Run by the user in their own terminal; the key lives in a git-ignored env file that Claude never reads.
- The `-latest` aliases returned 404 through the Gemini SDK (it calls API v1). The demo now asks the API for available Flash models; it used `gemini-3.5-flash-lite`. Defaults now list named models first.
- BEFORE: the agent read the site, found only phone/WhatsApp, and told the user to call (5.5 s).
- AFTER: get_business_info, check_availability (16 seats left), book_table: **DW-0003**, 4 guests, 2026-12-05 20:00 (15.2 s, including two failed model calls). It appeared on the owner dashboard.

## Small-model tier (for the Windows CPU laptops)
- `gemma-3-1b-it-Q4_K_M.gguf`, 0.81 GB, sha256 matches Hugging Face.
- CPU only on the M5 (`-ngl 0 -t 6`): 124 tokens/s prompt, **32.5 tokens/s generation**. The Ryzen laptops will be slower (not measured).
