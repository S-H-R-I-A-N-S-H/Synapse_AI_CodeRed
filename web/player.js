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
    let fileNames = { high: "", low: "" };
    let isCustom = false;
    let choice = null;
    let reachedDrop = false;
    let stallTimer = null;
    let session = 0;

    function notify(type, title, msg) {
        if (typeof window !== "undefined" && typeof window.showToast === "function") {
            window.showToast(type, title, msg);
        }
    }

    function updateChoiceVisuals(activeQuality) {
        highButton?.classList?.toggle("is-active-choice", activeQuality === "high");
        lower?.classList?.toggle("is-active-choice", activeQuality === "low");
        video?.closest(".lesson-screen")?.classList?.toggle("is-playing", Boolean(activeQuality));
        if (qualityChip) {
            qualityChip.textContent = activeQuality === "high"
                ? (fileNames.high ? `High · ${fileNames.high}` : "High Quality")
                : activeQuality === "low"
                    ? (fileNames.low ? `Low · ${fileNames.low}` : "Lower Quality")
                    : (isCustom ? "Custom Clip" : "Sample Stream");
        }
    }

    function syncButtons() {
        highButton.disabled = !sources.high;
        lower.disabled = !sources.low;
        reset.hidden = !isCustom;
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
        const result = video.play();
        if (result && typeof result.catch === "function") {
            result.catch(() => {
                if (session !== current) return;
                stop();
                status.textContent = "This browser couldn't play the video. Try an H.264 MP4.";
                notify("error", "Playback error", "This browser couldn't play the video. Try an H.264 MP4.");
            });
        }
    }

    function isSameSource(targetSrc) {
        if (!targetSrc) return false;
        const attrSrc = typeof video.getAttribute === "function" ? video.getAttribute("src") : "";
        if (attrSrc === targetSrc || video.src === targetSrc) return true;
        if (video.currentSrc && targetSrc.startsWith("/") && video.currentSrc.endsWith(targetSrc)) {
            return true;
        }
        return false;
    }

    function start(quality) {
        const targetSrc = sources[quality];
        if (!targetSrc) {
            status.textContent = "Please upload both the original and lower-quality video files.";
            notify("warning", "Missing video file", "Please upload both the original and lower-quality video files.");
            return;
        }

        const wasEnded = Boolean(
            video.ended ||
            (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.15)
        );
        const resumeTime = wasEnded ? 0 : (Number.isFinite(video.currentTime) ? video.currentTime : 0);

        stop();
        const currentSession = session;
        choice = quality;
        reachedDrop = resumeTime >= 6;
        stopButton.disabled = false;
        updateChoiceVisuals(quality);

        const clipLabel = fileNames[quality]
            ? `"${fileNames[quality]}"`
            : (quality === "high" ? "High Quality" : "Lower Quality");
        status.textContent = reachedDrop
            ? `Playing ${clipLabel} from ${resumeTime.toFixed(1)}s.`
            : `Playing ${clipLabel}. Watch what happens six seconds into playback.`;

        if (isSameSource(targetSrc) && (video.readyState === undefined || video.readyState >= 1)) {
            if (wasEnded) {
                try { video.currentTime = 0; } catch (_) {}
            }
            play();
            return;
        }

        video.src = targetSrc;
        if (resumeTime > 0) {
            video.addEventListener("loadedmetadata", () => {
                if (session !== currentSession) return;
                const maxTime = Number.isFinite(video.duration) && video.duration > 0.2
                    ? video.duration - 0.1
                    : resumeTime;
                try {
                    video.currentTime = Math.max(0, Math.min(resumeTime, maxTime));
                } catch (_) {}
                play();
            }, { once: true });
        } else {
            play();
        }
    }

    function replaceSource(quality, file) {
        if (sources[quality]?.startsWith("blob:")) {
            URL.revokeObjectURL(sources[quality]);
        }
        sources[quality] = file ? URL.createObjectURL(file) : null;
    }

    function isValidVideoFile(file) {
        if (!file) return false;
        if (file.type) {
            if (!file.type.startsWith("video/")) return false;
            if (typeof video.canPlayType === "function") {
                return video.canPlayType(file.type) !== "";
            }
            return true;
        }
        return /\.(mp4|webm|ogg|m4v)$/i.test(file.name || "");
    }

    function checkUploadedDuration(blobUrl, fileName) {
        if (!blobUrl || typeof document.createElement !== "function") return;
        const probe = document.createElement("video");
        probe.preload = "metadata";
        probe.addEventListener("loadedmetadata", () => {
            if (Number.isFinite(probe.duration) && probe.duration > 0 && probe.duration < 6.5) {
                status.textContent = `"${fileName}" is shorter than 6.5 seconds; the 6-second slowdown won't trigger.`;
                notify("warning", "Clip too short", `"${fileName}" is under 6.5 seconds.`);
            }
            probe.src = "";
        }, { once: true });
        probe.src = blobUrl;
    }

    function statusForCustomFiles() {
        if (sources.high && sources.low) {
            return `Ready: "${fileNames.high}" (High) & "${fileNames.low}" (Low). Select a quality to play.`;
        }
        if (sources.high) {
            return `Uploaded "${fileNames.high}". Please upload both the original and lower-quality video files.`;
        }
        if (sources.low) {
            return `Uploaded "${fileNames.low}". Please upload both the original and lower-quality video files.`;
        }
        return "Please upload both the original and lower-quality video files.";
    }

    function handleFileUpload(quality, inputEl) {
        const file = inputEl.files?.[0];
        if (!file) return;

        if (!isValidVideoFile(file)) {
            inputEl.value = "";
            if (isCustom) {
                replaceSource(quality, null);
                fileNames[quality] = "";
                syncButtons();
            }
            status.textContent = "Invalid file format. Please choose a supported video file (MP4, WebM, or OGG).";
            notify("error", "Invalid video format", `${file.name} is not a supported video file.`);
            return;
        }

        stop();
        const wasPreviewingThis = isSameSource(sources[quality]);
        if (!isCustom) {
            isCustom = true;
            const other = quality === "high" ? "low" : "high";
            sources[other] = null;
            fileNames[other] = "";
        }

        replaceSource(quality, file);
        fileNames[quality] = file.name;

        if (quality === "high" || !sources.high || wasPreviewingThis) {
            video.src = sources[quality];
        }
        try { video.currentTime = 0; } catch (_) {}

        syncButtons();
        updateChoiceVisuals(null);
        status.textContent = statusForCustomFiles();
        checkUploadedDuration(sources[quality], file.name);
        notify(
            "success",
            quality === "high" ? "Original video uploaded" : "Lower-quality copy uploaded",
            `${file.name} loaded.`
        );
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

    video.addEventListener("error", () => {
        if (!choice && !isCustom) return;
        stop();
        status.textContent = "This browser couldn't load the selected video file. Try an H.264 MP4 or WebM.";
        notify("error", "Video load failed", "The selected video could not be decoded by the browser.");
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

    original.addEventListener("change", () => handleFileUpload("high", original));
    reduced.addEventListener("change", () => handleFileUpload("low", reduced));

    reset.addEventListener("click", () => {
        stop();
        replaceSource("high", null);
        replaceSource("low", null);
        isCustom = false;
        sources = { ...sample };
        fileNames = { high: "", low: "" };
        video.src = sources.high;
        try { video.currentTime = 0; } catch (_) {}
        original.value = "";
        reduced.value = "";
        syncButtons();
        updateChoiceVisuals(null);
        if (resChip) resChip.hidden = true;
        status.textContent = "Bundled sample restored. Select either quality to replay.";
        notify("success", "Sample video restored", "Bundled football animation is active.");
    });

    syncButtons();
})();
