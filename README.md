# StreamIQ (`Synapse_AI_CodeRed`)

**StreamIQ** shows how video players decide what picture quality to load when your internet speed goes up and down.

When you stream a video, the player downloads it in short **4-second chunks** across 5 quality levels (`300`, `750`, `1500`, `3000`, `6000` kbps) and has to pick one level for each chunk:
- **Too high** → the video freezes and buffers (stalls).
- **Too low** → the video looks blurry even when your internet is fine, or wastes mobile data on calm scenes.

This project lets you compare a **standard streaming rule ("Baseline")** against our smart streaming engine (**LAVA**) side-by-side—either directly inside **Google Chrome (via our Browser Extension)** or through the **Python Web Dashboard & CLI**.

---

## What Is LAVA? (And How It Works)

**LAVA** stands for **Lyapunov-Adaptive Value-Aware** Multi-Objective Adaptive Bitrate (ABR) streaming.

Instead of guessing quality from your last few seconds of download speed alone, LAVA scores every possible quality level at each 4-second chunk and picks the best overall trade-off:

1. **Safe Speed Estimate:** Looks at recent download speeds, lowers its confidence when the connection is shaky, and reacts immediately if speed suddenly drops by 35%+ (like entering a tunnel or elevator).
2. **Scene-Aware Quality:** Checks how busy the video scene is (`complexity`). It spends more data on fast, detailed scenes (like football) and saves data on calm scenes (like a news anchor).
3. **Buffer Protection:** Uses a target buffer and a safety floor so playback doesn't freeze—and avoids jarring quality jumps between chunks.
4. **Viewer Modes & Data Budget:**
   - **Live Mode:** Prioritizes zero stalls for live sports or real-time streams.
   - **Balanced Mode:** Smooth everyday streaming with strong picture quality.
   - **Saver Mode:** Cuts down mobile data usage while keeping video clear.
   - **Optional Data Cap (MB):** Dynamically adjusts a "data price" so total usage stays under your chosen megabyte limit.
5. **Clear Decision Explanations:** Compares the chosen level against the next alternative ("what-if" counterfactual) and outputs a `reason_code` with a clear explanation for every chunk.

---

## System Architecture & Data Flow

Both the **Chrome Extension** and the **Python Engine** share the same simulation logic and produce identical results:

```mermaid
flowchart LR
    subgraph Inputs["1. Inputs"]
        C["Clip Profiles<br/>(news, football, animation)"]
        N["Network Trace<br/>(mobile, home, evening, or custom CSV)"]
        V["Video Source<br/>(Sample MP4, Upload, or Live YouTube)"]
        U["User Controls<br/>(Mode: Live / Balanced / Saver + Data Cap)"]
    end

    subgraph Engine["2. Simulation Engine (Runs Side-by-Side)"]
        B["Baseline Policy<br/>(75% of recent avg speed)"]
        L["LAVA Policy<br/>(Safe Speed + Scene Value + Buffer + Budget)"]
        S["4s Chunk Simulator<br/>(Downloads, Buffer & Stall Tracker)"]
        B --> S
        L --> S
    end

    subgraph Outputs["3. Visual Outputs"]
        M["Scoreboard & Metrics<br/>(Quality, Data MB, Stalls, Startup)"]
        T["Synchronized Timeline &<br/>Side-by-Side Video Preview"]
        E["Decision Flowchart &<br/>Segment Explainer"]
    end

    Inputs --> Engine --> Outputs
```

---

## Tech Stack

Everything in this repository is built with **zero external dependencies** (no `npm install`, no `pip install`, no build step):

| Layer | Technologies Used |
| :--- | :--- |
| **Chrome Browser Extension (`extension/`)** | Chrome **Manifest V3**, Vanilla **JavaScript (ES Modules)**, **HTML5** (`<video>`, `<canvas>`), **CSS3**, `chrome.tabs` & `chrome.storage` APIs |
| **Python Engine & Server** | **Python 3.10+** standard library only (`http.server`, `csv`, `json`, `dataclasses`, `bisect`, `statistics`) |
| **Web Analytics Dashboard (`web/`)** | Vanilla **HTML5**, **CSS3**, and **JavaScript** served by `desk.py` |
| **Automated Testing** | **Node.js** built-in test runner (`node:test`) and **Python** `unittest` |

---

## 1. Chrome Browser Extension (`extension/`)

The easiest way to try the project is the **StreamIQ** Chrome extension. It runs 100% inside your browser.

### How to Install in Chrome
1. Open `chrome://extensions/` in Google Chrome.
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `extension/` folder from this repo *(or unzip `smart-streaming-sim-extension.zip` and select the folder containing `manifest.json`)*.
4. Click the **StreamIQ** icon in your Chrome toolbar to open the Simulation Studio—or open any YouTube video to see the live floating monitor.

> **Prefer not to install an extension?** You can also run the Studio as a regular local web page:
> ```sh
> python3 -m http.server 8080 --bind 127.0.0.1 --directory extension
> ```
> Then open `http://127.0.0.1:8080/app/index.html` in any browser.

### What You Can Do with the Extension

#### A. Simulation Studio (Toolbar Icon)
- **Pick a Video & Network:** Choose a sample clip (`news`, `football`, `animation`) and a network condition (`mobile`, `home`, `evening`), or upload your own network speed CSV.
- **Try 1-Click Presets:** Instantly test **Mobile Cliff**, **80 MB Budget Cap**, **Live Sports Low-Stall**, or **Data Saver**, or click **Inject Tunnel Drop** to simulate a sudden connection drop.
- **Side-by-Side Video Preview:** Watch the included sample video (`extension/data/training-ground.mp4`)—or upload any MP4/WebM video of your own—played side-by-side to see how **Policy A** vs. **Policy B (LAVA)** look and when buffering freezes happen.
- **Visual Timeline & Flowchart:** Scrub through synchronized charts (network speed, buffer level, and chosen bitrate), inspect the live **"How LAVA Chooses Each Segment"** flowchart, and read automated session insights.
- **Compare Everything & Export:** View a full **Benchmark Matrix** across all policies, clips, and network traces, and download the results as a CSV file.

#### B. Live YouTube Floating Window
When you watch any video on **YouTube**, a small, draggable **LAVA OTT** floating window appears on the page:
- Shows **Baseline vs. LAVA** side-by-side in real time using frames from the YouTube video you are watching.
- Lets you switch network scenarios, trigger a sudden **Drop** shock or **80MB Cap**, and see the live reason why LAVA chose its current quality.
- Click **Open Full Studio** anytime to send that session into the full Simulation Studio.

### Good to Know (Modeling Assumptions)
- Video is simulated in **4-second chunks** downloaded one after another.
- **Device Profiles** (`Phone ≤ 1500 kbps`, `Laptop ≤ 3000 kbps`, `TV ≤ 6000 kbps`) cap the maximum bitrate as a simple modeling rule.
- Low-level internet behavior (like packet loss or DNS/TLS handshake delays) is not simulated. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) and [SPEC.md](SPEC.md) for full details.

---

## 2. Python Simulation Engine & Web Dashboard

If you want to run simulations from the terminal, record your own Wi-Fi/hotspot trace, or use the Python local dashboard, you only need **Python 3.10+**.

### Start the Local Web Dashboard
```sh
python3 desk.py
```
Then open `http://127.0.0.1:8000/` in your browser to compare Baseline vs. LAVA with interactive charts, scrubber controls, presets, and step-by-step explanations.

### Run from the Command Line
```sh
# Quick comparison (football clip on a mobile network trace)
python3 sim.py

# Test all video clips on the home network trace
python3 sim.py --clip all --trace data/traces/home.csv

# Save a step-by-step CSV log of every 4-second segment
python3 sim.py --clip football --trace data/traces/mobile.csv --steps replay.csv

# Run the full benchmark across all clips, traces, and LAVA modes
python3 benchmark.py

# Optional: Record a real download speed trace from another device on your network
python3 record_trace.py http://DEVICE_IP:8000/sample.bin wifi.csv
```

---

## Project Structure

| File / Folder | What It Does |
| :--- | :--- |
| `extension/` | Chrome Manifest V3 extension (Simulation Studio + YouTube floating monitor) |
| `smart-streaming-sim-extension.zip` | Ready-to-unzip package of the Chrome extension |
| `web/` | Frontend HTML/CSS/JS for the Python Web Dashboard (`desk.py`) |
| `policy.py` | Baseline rule + LAVA smart streaming engine (Python) |
| `sim.py` | Core Python simulator and CLI comparison tool |
| `desk.py` | Local Python web server (`http://127.0.0.1:8000/`) |
| `benchmark.py` | Runs Baseline vs. LAVA across all clips and network traces |
| `record_trace.py` | Records real Wi-Fi or mobile hotspot speeds into a CSV trace |
| `data/` | Sample clip profiles (`clips.json`) and network traces (`mobile.csv`, `home.csv`, `evening.csv`) |
| `tests/` | Automated tests for both the Chrome extension and the Python engine |

---

## Running the Tests

**Chrome Extension Tests (Node.js, zero dependencies):**
```sh
node --test
```

**Python Engine & Simulator Tests:**
```sh
python3 -m unittest discover -s tests
python3 sim.py --clip all --trace data/traces/mobile.csv
```
