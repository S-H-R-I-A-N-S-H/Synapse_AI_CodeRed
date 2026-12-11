# 2-Minute Demo Script (`sudden_drop` Trace)

**Setup before recording (0:00)**
- Open `Smart Streaming Sim` (`app/index.html`) in Chrome (loaded unpacked from `extension/` or zipped package).
- Set **Clip** = `football`, **Policy A** = `Baseline (Throughput 75%)`, **Policy B** = `Adaptive (Harmonic + Buffer)`, **Device profile** = `TV (cap 6000 kbps)`.
- Keep [tests/traces/sudden_drop.csv](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/traces/sudden_drop.csv) ready (`0s: 8000 kbps`, `40s: 400 kbps`).

---

## 0:00 – 0:25 | Introduce the Problem & Upload `sudden_drop.csv`
- **Action:** Click **Upload network trace CSV** and select `sudden_drop.csv`.
- **Narration:**
  > "This is Smart Streaming Sim running purely inside a Manifest V3 Chrome extension. Here we're testing `football` (150 four-second segments, 600 s total) on `sudden_drop.csv`, where bandwidth starts fast at `8000 kbps` and suddenly collapses to `400 kbps` at `40 s`. We're comparing the Python-ported `Baseline` policy against our new `Adaptive` policy under the `TV (cap 6000 kbps)` profile."

---

## 0:25 – 1:00 | Walk Through Startup & the 40 s Bandwidth Cliff
- **Action:** Click **Play** at **4x** (or **16x**) speed; pause around `t = 45–60 s`, then scrub between `0 s` and `130 s` on the timeline.
- **Narration (citing exact values from this build):**
  > "Watch startup at `t = 0`: `Baseline` jumps straight from `300 kbps` to `6000 kbps` on segment 1, taking `3.15 s` to fill its `8 s` startup buffer. `Adaptive` steps up at most one rung per segment (`300 → 750 → 1500 → 3000 → 6000`), starting playback in `0.53 s` (`0.525 s`) and reaching `25.75 s` of buffer right before the `40 s` drop (versus `20.00 s` for `Baseline`)."
  >
  > "At `40 s`, bandwidth drops to `400 kbps`. Both previews freeze with the stall spinner as shaded red stall regions appear on the timeline. `Baseline` stays stuck requesting `6000`, `3000`, and `1500 kbps` segments across three separate stalls (`23.85 s`, `26.00 s`, and `11.00 s`), not dropping to `300 kbps` until `128.00 s`. `Adaptive` stalls for `10.97 s` on its in-flight `6000 kbps` segment and `3.50 s` at `750 kbps`, then hits its critical buffer threshold (`<= 2 s`) and recovers to `300 kbps` at `83.00 s` — `45 s` earlier."

---

## 1:00 – 1:30 | Summary Cards & Honest Trade-Offs
- **Action:** Point to the 6 Summary Cards (`football` × `sudden_drop`, `TV`).
- **Narration:**
  > "Across the full 600-second clip on `TV`:
  > - **Total stall time:** `Baseline` stalls `60.85 s` (`3` stalls, `9.21%` of a `664.00 s` session). `Adaptive` cuts stalling to `14.48 s` (`14.475 s`, `2` stalls, `2.36%` of `615.00 s`) — **`46.38 s` less rebuffering**.
  > - **Startup delay:** `0.53 s` (`0.525 s`) vs `3.15 s` (`-2.63 s`).
  > - **Data used:** `61.95 MB` vs `64.35 MB` (`-2.40 MB`), giving `0.742` vs `0.717` quality per MB.
  > - **Honest trade-off:** `Adaptive` scores slightly lower mean proxy quality (`45.96` vs `46.13`, `-0.17`) and makes more quality switches (`6` vs `4`) because of its step-up cap and faster drop."

---

## 1:30 – 2:00 | Device Profile Assumption & Compare View Export
- **Action:** Switch **Device profile** to `Phone (cap 1500 kbps)`, then scroll to the **Compare View** and click **Export Compare CSV**.
- **Narration:**
  > "Now watch what happens when we switch **Device profile** to `Phone (cap 1500 kbps)` — which, as noted on screen, is a modeling assumption rather than a hardware benchmark. Because neither policy pulls `6000 kbps` segments before the `40 s` cliff, **both policies drop to `0` stalls (`0.00 s`)**, and mean proxy quality actually rises to `50.00` (`56.10 MB`, `0.90 s` startup) for `Baseline` and `51.97` (`63.53 MB`, `0.53 s` startup) for `Adaptive`. Finally, the Compare View runs every `policy × clip × trace` together and exports everything to CSV for offline analysis."
