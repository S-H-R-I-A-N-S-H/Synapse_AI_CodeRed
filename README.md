# Smart Streaming Sim

I wanted to see where a player spends its data when a connection slows down.
The replay uses four-second segments of news, football and animation.

Run with Python 3.10 or newer:

```sh
python sim.py
```

Try `python sim.py --clip all --trace data/traces/home.csv` or point
`--trace` at another CSV. Each row sets the available kbps from its
timestamp onward. The last rate carries through the end of playback.
Use `--steps replay.csv` to see individual download times and buffer levels.

This is a simulation. The quality figures come from a precomputed proxy table,
with no real video or VMAF measurements. Quality per MB means average proxy
quality divided by total decimal MB. Rebuffer ratio means stall seconds
divided by clip seconds plus stall seconds. The playback target is eight
buffered seconds, or the whole clip if shorter.

The comparison calls `choose_level(state)` in `policy.py`. At the moment
it uses the same throughput rule as the baseline. See [DEVLOG.md](DEVLOG.md).

For the browser replay, run `python desk.py` and open http://127.0.0.1:8000/.
Both policies share the same clip and network trace. The chart shows the network
samples, buffer at segment arrivals, and the selected bitrate for each download.
Stall marks are placed at the arrival of segments with reported stalls. Use the
time slider for exact values. To add a trace to the menu, run
`python desk.py --trace "path to trace.csv"`.

## Try your own video and connection

Open **Try your own video** to choose a clip longer than six seconds and a lower-quality copy. Use two versions of the same edit. If you have FFmpeg, you can make a copy with `ffmpeg -i original.mp4 -vf scale=-2:180 -c:v libx264 -crf 28 -an lower.mp4`. The browser loads those files locally. The pause is a guided simulation and uses the same download times with any clip.

For a measured trace, put a large test file on another device on your Wi-Fi or hotspot and serve it over HTTP from that device. On this laptop, run `python record_trace.py http://DEVICE_IP:8000/sample.bin wifi.csv` and then `python desk.py --trace wifi.csv`. Select **custom** and run both policies on that trace. This samples download throughput between the devices. Use a large enough file for several samples. The policy comparison uses the selected segment profile and reports estimated picture quality.

The bundled 16-second football animation is original sample media.
