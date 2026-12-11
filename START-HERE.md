# Start here

Use Python 3.10 or later. From this folder, run:

```sh
python desk.py
```

Open [Streaming Replay Desk](http://127.0.0.1:8000/). Play the bundled football animation in both qualities. The guided example simulates a three-second stall in high quality and continuous playback in lower quality.

Then choose **football** and **mobile** in the policy comparison. Inspect the timeline near a bandwidth drop and rerun the same segment profile on the home trace. The two policies use the same choices at the moment.

You can try a video of your own in the guided example or record a download trace for the policy comparison. The [README](README.md) has both workflows.

Read [PS.md](PS.md) for the challenge and [IDEAS.md](IDEAS.md) for possible directions. The app calls the same replay engine as `python sim.py`. Edit the candidate in `policy.py` and restart the desk to compare it.
