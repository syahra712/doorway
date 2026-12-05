# Mesh proof of concept

Goal: prove, before we build anything on top, that one open Gemma model can run **split across two or more laptops** on our network at a usable speed, and that our scheduler **keeps answering when a laptop drops**.

We use llama.cpp's RPC mode: one **host** laptop loads the model and sends parts of it to **worker** laptops, which run `ggml-rpc-server`. Workers do **not** need the model file.

## Everyone must use the same llama.cpp version: build b13004
Mixing versions breaks the RPC protocol. Download only from the official release page:
https://github.com/ggml-org/llama.cpp/releases/tag/b13004

| Laptop | File to download from that page |
|---|---|
| Mac with Apple chip (M1–M5) | `llama-b13004-bin-macos-arm64.tar.gz` |
| Windows with an NVIDIA GPU | `llama-b13004-bin-win-cuda-12.4-x64.zip` **and** `cudart-llama-bin-win-cuda-12.4-x64.zip` (unzip both into the same folder) |
| Windows with AMD/Intel GPU, or unsure | `llama-b13004-bin-win-vulkan-x64.zip` |
| Windows, no usable GPU | `llama-b13004-bin-win-cpu-x64.zip` |

## Setup per laptop

### Mac worker (e.g. the M4)
```bash
mkdir -p ~/llama-b13004 && tar -xzf ~/Downloads/llama-b13004-bin-macos-arm64.tar.gz -C ~/llama-b13004
xattr -dr com.apple.quarantine ~/llama-b13004
~/llama-b13004/llama-b13004/ggml-rpc-server -H 0.0.0.0 -p 50052 -c
```
macOS may ask to allow incoming connections: click **Allow**.

### Windows worker
1. Right-click the downloaded zip → **Properties** → tick **Unblock** → OK. Then **Extract All** to `C:\llama-b13004`.
2. Open PowerShell in that folder and run:
   ```powershell
   .\ggml-rpc-server.exe -H 0.0.0.0 -p 50052 -c
   ```
3. If SmartScreen warns, click **More info → Run anyway**. When Windows Firewall asks, allow it (see the security note below).
4. Find the laptop's IP: `ipconfig` → "IPv4 Address" of the Wi-Fi adapter. Send it to the host.

### Host (the M5 MacBook)
Already set up in this repo: `mesh/vendor/llama-b13004/llama-b13004/` and the model in `models/gemma-4-E2B-it-Q4_0.gguf`.

## Security note (read before running a worker)
`ggml-rpc-server` has **no password**. While it runs with `-H 0.0.0.0`, anyone on the same Wi-Fi can connect and use that laptop's compute. So:
- Run workers only while testing, and stop them (Ctrl+C) right after.
- Prefer a phone hotspot that only our laptops join. On venue Wi-Fi, keep test sessions short.
- On Windows, allow the firewall rule only for this test, and remove it afterwards.

## The test gates (run from the host; `mesh/poc/run.sh <gate>`)
| Gate | What it proves | Pass when |
|---|---|---|
| 0 `netcheck` | Laptops can reach each other on this network (venue Wi-Fi may block device-to-device traffic) | the host can open port 50052 on every worker |
| 1 `baseline` | Speed of the model on the host alone | we have a tokens/sec number |
| 2 `mesh` | The model split across host + workers | answers correctly; speed recorded and compared to gate 1 |
| 3 `failover` | Kill a worker mid-test; the scheduler keeps answering | no request fails; it falls back to host-only, then to Gemini free tier |

Results go in `mesh/poc/RESULTS.md`.

## What to expect honestly
- On fast hardware, splitting a small model across Wi-Fi is usually **slower** than one laptop, because every token crosses the network. That's fine: the point of the mesh is running models too big for one laptop and surviving drops, and we should measure, not assume.
- llama.cpp itself does **not** re-shard live when a worker dies. "Keeps answering" comes from **our scheduler** (gate 3) falling back, and that is what we demo.
