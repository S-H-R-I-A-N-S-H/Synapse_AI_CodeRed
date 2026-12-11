(() => {
    const get = id => document.getElementById(id);
    const video = get("sample-video");
    const status = get("lesson-status");
    const overlay = get("playback-overlay");
    const highButton = get("play-high");
    const lower = get("play-low");
    const stopButton = get("pause-demo");
    const original = get("own-high");
    const reduced = get("own-low");
    const reset = get("use-sample");
    const qualityChip = get("player-quality-chip");
    const resChip = get("player-res-chip");
    const sample = { high: "/media/training-ground.mp4", low: "/media/training-ground-low.mp4" };
    let sources = { ...sample };
    let choice = null;
    let reachedDrop = false;
    let stallTimer;
    let session = 0;

    function notify(type, title, msg) {
        if (typeof window !== "undefined" && typeof window.showToast === "function") {
            window.showToast(type, title, msg);
        }
    }

    function updateChoiceVisuals(activeQuality) {
        highButton?.classList?.toggle("is-active-choice", activeQuality === "high");
        lower?.classList?.toggle("is-active-choice", activeQuality === "low");
        if (qualityChip) {
            qualityChip.textContent = activeQuality === "high"
                ? "High Quality"
                : activeQuality === "low"
                    ? "Lower Quality"
                    : "Sample Stream";
        }
    }

    function stop() {
        session += 1;
        clearTimeout(stallTimer);
        video.pause();
        overlay.hidden = true;
        stopButton.disabled = true;
        choice = null;
        updateChoiceVisuals(null);
    }

    function play() {
        const current = session;
        video.play().catch(() => {
            if (session !== current) return;
            stop();
            status.textContent = "This browser couldn't play the video. Try an H.264 MP4.";
            notify("error", "Playback error", "This browser couldn't play the video. Try an H.264 MP4.");
        });
    }

    function start(quality) {
        if (!sources[quality]) return;
        stop();
        choice = quality;
        reachedDrop = false;
        video.src = sources[quality];
        stopButton.disabled = false;
        updateChoiceVisuals(quality);
        status.textContent = "Watch what happens six seconds into playback.";
        play();
    }

    function replaceSource(quality, file) {
        if (sources[quality]?.startsWith("blob:")) URL.revokeObjectURL(sources[quality]);
        sources[quality] = file ? URL.createObjectURL(file) : null;
    }

    function isValidVideoFile(file) {
        if (!file) return false;
        if (file.type && !file.type.startsWith("video/")) return false;
        return true;
    }

    video.addEventListener("loadedmetadata", () => {
        if (resChip) {
            if (video.videoWidth > 0 && video.videoHeight > 0) {
                resChip.textContent = `${video.videoWidth}×${video.videoHeight}`;
                resChip.hidden = false;
            } else {
                resChip.hidden = true;
            }
        }
        if (sources.high !== sample.high && Number.isFinite(video.duration) && video.duration > 0 && video.duration < 6.5) {
            status.textContent = "This clip is shorter than 6.5 seconds; the 6-second slowdown won't trigger.";
            notify("warning", "Clip too short", "Choose a video longer than 6 seconds to see the simulated stall.");
        }
    });

    highButton.addEventListener("click", () => start("high"));
    lower.addEventListener("click", () => start("low"));
    stopButton.addEventListener("click", () => {
        stop();
        video.currentTime = 0;
        status.textContent = "Stopped. Select a quality to start again.";
    });
    video.addEventListener("timeupdate", () => {
        if (!choice || reachedDrop || video.currentTime < 6) return;
        reachedDrop = true;
        if (choice === "low") {
            status.textContent = "No stall. The chunk arrived in 3 seconds while 6 seconds were ready to play.";
            return;
        }
        video.pause();
        overlay.hidden = false;
        status.textContent = "The buffer ran out. A 9-second download with 6 seconds ready leaves a 3-second stall.";
        stallTimer = setTimeout(() => {
            overlay.hidden = true;
            status.textContent = "Playback resumed. Try lower quality to compare.";
            play();
        }, 3000);
    });
    video.addEventListener("ended", () => {
        if (!choice) return;
        const result = reachedDrop
            ? (choice === "high" ? "High-quality replay finished with a 3-second stall." : "Lower-quality replay finished without a stall.")
            : "The video ended before the slowdown. Try one longer than six seconds.";
        stop();
        status.textContent = result;
    });
    original.addEventListener("change", () => {
        const file = original.files[0];
        if (!file) return;
        if (!isValidVideoFile(file)) {
            original.value = "";
            status.textContent = "Invalid file format. Please choose a valid video file.";
            notify("error", "Invalid video format", `${file.name} is not a supported video file.`);
            return;
        }
        stop();
        replaceSource("high", file);
        replaceSource("low", null);
        video.src = sources.high;
        reduced.value = "";
        reduced.disabled = false;
        lower.disabled = true;
        reset.hidden = false;
        status.textContent = "Your video is ready. Add a lower-quality copy to compare both choices.";
        notify("success", "Video uploaded", `${file.name} ready as high-quality clip.`);
    });
    reduced.addEventListener("change", () => {
        const file = reduced.files[0];
        if (file && !isValidVideoFile(file)) {
            reduced.value = "";
            status.textContent = "Invalid file format. Please choose a valid video file.";
            notify("error", "Invalid video format", `${file.name} is not a supported video file.`);
            return;
        }
        stop();
        replaceSource("low", file);
        lower.disabled = !sources.low;
        if (sources.low) {
            status.textContent = "Both copies are ready. The slowdown is simulated.";
            notify("success", "Lower-quality copy uploaded", `${file.name} ready for comparison.`);
        }
    });
    reset.addEventListener("click", () => {
        stop();
        replaceSource("high", null);
        replaceSource("low", null);
        sources = { ...sample };
        video.src = sources.high;
        original.value = reduced.value = "";
        reduced.disabled = true;
        lower.disabled = false;
        reset.hidden = true;
        if (resChip) resChip.hidden = true;
        status.textContent = "Bundled sample restored. Select either quality to replay.";
        notify("success", "Sample video restored", "Bundled football animation is active.");
    });
})();
