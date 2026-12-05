# Small-model tier (Windows CPU laptops)

The 2.8 GB Gemma 4 E2B model needs more free RAM than Manen's and Zaid's laptops have (1.3–3.6 GB free, CPU only). They join the mesh with a smaller model instead: **Gemma 3 1B, Q4_K_M, 0.81 GB**. The scheduler sends them short, simple requests; the Macs keep the bigger model.

## On each Windows laptop (once)
1. Use the same `C:\llama-b13004` folder as before (the CPU build already contains `llama-server.exe`).
2. Download the model into that folder (about 0.8 GB, no login needed):
   https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q4_K_M.gguf
3. Open **PowerShell as Administrator** (Start → type PowerShell → right-click → Run as administrator) and allow only the host laptop to reach port 8080:
   ```powershell
   Remove-NetFirewallRule -DisplayName "llama-rpc-from-host" -ErrorAction SilentlyContinue
   New-NetFirewallRule -DisplayName "doorway-mesh-from-host" -Direction Inbound -Protocol TCP -LocalPort 8080 -RemoteAddress 172.16.27.16 -Action Allow
   ```
   No admin rights? Skip this step. The `--api-key` below still stops anyone else on the Wi-Fi from using the laptop.

## Start the worker (each test session)
In a normal PowerShell window in `C:\llama-b13004` (replace `TEAMKEY` with the word the host gives you):
```powershell
.\llama-server.exe -m .\gemma-3-1b-it-Q4_K_M.gguf -c 2048 -t 6 --host 0.0.0.0 --port 8080 --api-key TEAMKEY
```
If Windows asks about the firewall, click **Cancel** when the rule above exists, otherwise **Allow (private networks)**. Stop with Ctrl+C when the test is done.

## On the host
```bash
MESH_API_KEY=TEAMKEY MESH_BACKENDS="m5=http://127.0.0.1:8081,m4=http://172.16.27.172:8080,manen=http://172.16.31.194:8080,zaid=http://172.16.29.157:8080" COUNT=12 mesh/poc/run.sh burst
```
(IPs change when someone reconnects: run `ipconfig` on Windows and use the Wi-Fi adapter's IPv4 address.)

## Cleanup after the event
```powershell
Remove-NetFirewallRule -DisplayName "doorway-mesh-from-host"
```
