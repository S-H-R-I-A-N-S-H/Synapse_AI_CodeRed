(() => {
    const get = id => document.getElementById(id);
    const video = get("sample-video");
    const status = get("lesson-status");
    const overlay = get("playback-overlay");
    const highButton = get("play-high");
    const lower = get("play-low");
    const stopButton = get("pause-demo");
    const original = get("own-high");
    const reset = get("use-sample");
    const qualityChip = get("player-quality-chip");
    const resChip = get("player-res-chip");
    const progressBox = get("upload-progress");
    const progressSpinner = get("upload-spinner");
    const progressText = get("upload-progress-text");

    const sample = { high: "/media/training-ground.mp4", low: "/media/training-ground-low.mp4" };
    const MAX_CLIENT_BYTES = 100 * 1024 * 1024;
    let sources = { ...sample };
    let fileNames = { high: "", low: "" };
    let isCustom = false;
    let isShortClip = false;
    let activeUploadId = "";
    let orphanUploadIds = new Set();
    let uploadAbort = null;
    let uploadSeq = 0;
    let choice = null;
    let reachedDrop = false;
    let stallTimer = null;
    let session = 0;

    function notify(type, title, msg) {
        if (typeof window !== "undefined" && typeof window.showToast === "function") {
            window.showToast(type, title, msg);
        }
    }

    function formatSize(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return "";
        if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }

    function setUploadProgress(mode, message) {
        if (!progressBox || !progressText) return;
        if (!mode) {
            progressBox.hidden = true;
            progressBox.classList.remove("is-ready", "is-error");
            if (progressSpinner) progressSpinner.hidden = true;
            progressText.textContent = "";
            return;
        }
        progressBox.hidden = false;
        progressBox.classList.toggle("is-ready", mode === "ready");
        progressBox.classList.toggle("is-error", mode === "error");
        if (progressSpinner) progressSpinner.hidden = mode !== "loading";
        progressText.textContent = message;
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
        stallTimer = null;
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
        if (video.currentSrc && targetSrc.startsWith("/") && video.currentSrc.includes(targetSrc)) {
            return true;
        }
        return false;
    }

    function start(quality) {
        const targetSrc = sources[quality];
        if (!targetSrc) {
            status.textContent = quality === "low" && isCustom
                ? "Low Quality is unavailable until 360p conversion succeeds."
                : "Please select a video file first.";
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

    function replaceSource(quality, value) {
        if (sources[quality]?.startsWith("blob:")) {
            URL.revokeObjectURL(sources[quality]);
        }
        sources[quality] = value || null;
    }

    function cleanupServerUpload(token) {
        if (!token || typeof fetch !== "function") return;
        fetch("/upload-cleanup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ upload_id: token }),
            keepalive: true,
        }).catch(() => {});
    }

    function isValidVideoFile(file) {
        if (!file || file.size <= 0) return false;
        if (file.type) {
            if (!file.type.startsWith("video/")) return false;
            if (typeof video.canPlayType === "function") {
                const support = video.canPlayType(file.type);
                if (support === "" && !/\.(mp4|webm|ogg|mov|m4v|mkv)$/i.test(file.name || "")) {
                    return false;
                }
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

    async function handleSingleUpload() {
        const file = original.files?.[0];
        if (!file) return;

        if (!isValidVideoFile(file)) {
            original.value = "";
            setUploadProgress("error", "Invalid file format. Please choose MP4, WebM, OGG, MOV, M4V, or MKV.");
            status.textContent = "Invalid video format. Please choose a supported video file.";
            notify("error", "Invalid video format", `${file.name} is not a supported video file.`);
            return;
        }

        if (file.size > MAX_CLIENT_BYTES) {
            original.value = "";
            setUploadProgress("error", "File exceeds the 100 MB limit. Choose a smaller video.");
            status.textContent = "Video is larger than 100 MB. Please choose a smaller file.";
            notify("error", "File too large", `${file.name} exceeds 100 MB.`);
            return;
        }

        if (uploadAbort) uploadAbort.abort();
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        uploadAbort = controller;
        const seq = ++uploadSeq;
        if (activeUploadId) orphanUploadIds.add(activeUploadId);
        const previousId = activeUploadId || orphanUploadIds.values().next().value || "";
        if (previousId) orphanUploadIds.delete(previousId);
        activeUploadId = "";

        stop();
        isCustom = true;
        isShortClip = false;
        replaceSource("high", URL.createObjectURL(file));
        replaceSource("low", null);
        fileNames.high = file.name;
        fileNames.low = "";

        video.src = sources.high;
        try { video.currentTime = 0; } catch (_) {}
        syncButtons();
        updateChoiceVisuals(null);
        status.textContent = `"${file.name}" ready for High Quality. Converting 360p Low Quality copy with FFmpeg…`;
        setUploadProgress("loading", `Converting "${file.name}" to 360p Low Quality with FFmpeg…`);

        try {
            const useFormData = typeof FormData === "function";
            let fetchOpts;
            if (useFormData) {
                const formData = new FormData();
                formData.append("video", file, file.name);
                if (previousId) formData.append("previous_id", previousId);
                fetchOpts = {
                    method: "POST",
                    body: formData,
                    signal: controller ? controller.signal : undefined,
                };
            } else {
                fetchOpts = {
                    method: "POST",
                    headers: {
                        "X-File-Name": encodeURIComponent(file.name),
                        "X-Previous-Upload": previousId,
                        "Content-Type": file.type || "application/octet-stream",
                    },
                    body: file,
                    signal: controller ? controller.signal : undefined,
                };
            }

            const response = await fetch("/upload-video", fetchOpts);
            const rawText = await response.text();
            let data = {};
            try { data = rawText ? JSON.parse(rawText) : {}; } catch (_) {}

            if (seq !== uploadSeq) {
                if (data.upload_id) cleanupServerUpload(data.upload_id);
                return;
            }
            if (!response.ok || !data.low_url) {
                const serverMsg = data.error || `Server error (HTTP ${response.status}).`;
                throw new Error(serverMsg);
            }

            activeUploadId = data.upload_id;
            orphanUploadIds.forEach(id => cleanupServerUpload(id));
            orphanUploadIds.clear();
            sources.low = data.low_url;
            fileNames.low = `${file.name} (360p)`;
            syncButtons();

            const highSize = formatSize(data.high_bytes || file.size);
            const lowSize = formatSize(data.low_bytes);
            const sizeSummary = highSize && lowSize ? ` (${highSize} → ${lowSize})` : (lowSize ? ` (${lowSize})` : "");
            setUploadProgress("ready", `360p Low Quality copy ready${sizeSummary}.`);
            status.textContent = isShortClip
                ? `Ready: "${file.name}" (< 6.5s clip — shorter than the 6s simulated stall window). Select a quality to play.`
                : `Ready: "${file.name}" (High) & auto-generated 360p copy (Low). Select a quality to play.`;
            notify("success", "360p copy generated", `"${file.name}" is ready in High and Low Quality.`);
        } catch (error) {
            if (error?.name === "AbortError" || seq !== uploadSeq) {
                orphanUploadIds.forEach(id => {
                    cleanupServerUpload(id);
                    orphanUploadIds.delete(id);
                });
                return;
            }
            let friendlyMsg = error?.message || "Video conversion failed.";
            if (error instanceof TypeError || /failed to fetch/i.test(friendlyMsg)) {
                try {
                    const probe = await fetch("/upload-status", { cache: "no-store" });
                    friendlyMsg = probe.status === 404
                        ? "Running server does not support /upload-video yet. Please restart python desk.py."
                        : "Upload connection was interrupted. Please check server logs and try again.";
                } catch (_) {
                    friendlyMsg = "Cannot reach the desk.py server. Make sure python desk.py is running.";
                }
            }
            sources.low = null;
            fileNames.low = "";
            syncButtons();
            setUploadProgress("error", friendlyMsg);
            status.textContent = `"${file.name}" ready for High Quality. Low Quality unavailable: ${friendlyMsg}`;
            notify("error", "Low Quality conversion failed", friendlyMsg);
        } finally {
            if (uploadAbort === controller) uploadAbort = null;
        }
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
        if (isCustom && Number.isFinite(video.duration) && video.duration > 0 && video.duration < 6.5) {
            isShortClip = true;
            if (!uploadAbort) {
                status.textContent = "This clip is shorter than 6.5 seconds; the 6-second slowdown won't trigger.";
            }
            notify("warning", "Clip too short", "Choose a video longer than 6 seconds to see the simulated stall.");
        }
    });

    video.addEventListener("error", () => {
        if (!choice && !isCustom) return;
        const failedQuality = choice;
        stop();
        if (failedQuality === "high" && sources.low) {
            status.textContent = "Browser couldn't decode the original High Quality codec. Try Low Quality (360p H.264) instead.";
        } else {
            status.textContent = "This browser couldn't load the selected video file. Try an H.264 MP4 or WebM.";
        }
        notify("error", "Video load failed", "The selected video could not be decoded by the browser.");
    });

    highButton.addEventListener("click", () => start("high"));
    lower.addEventListener("click", () => start("low"));
    stopButton.addEventListener("click", () => {
        stop();
        try { video.currentTime = 0; } catch (_) {}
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
        const stallSession = session;
        stallTimer = setTimeout(() => {
            stallTimer = null;
            if (session !== stallSession) return;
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

    original.addEventListener("change", handleSingleUpload);

    reset.addEventListener("click", () => {
        if (uploadAbort) uploadAbort.abort();
        uploadSeq += 1;
        cleanupServerUpload(activeUploadId);
        orphanUploadIds.forEach(id => cleanupServerUpload(id));
        orphanUploadIds.clear();
        activeUploadId = "";
        stop();
        replaceSource("high", null);
        replaceSource("low", null);
        isCustom = false;
        isShortClip = false;
        sources = { ...sample };
        fileNames = { high: "", low: "" };
        video.src = sources.high;
        try { video.currentTime = 0; } catch (_) {}
        original.value = "";
        setUploadProgress(null, "");
        syncButtons();
        updateChoiceVisuals(null);
        if (resChip) resChip.hidden = true;
        status.textContent = "Bundled sample restored. Select either quality to replay.";
        notify("success", "Sample video restored", "Bundled football animation is active.");
    });

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("pagehide", () => {
            cleanupServerUpload(activeUploadId);
            orphanUploadIds.forEach(id => cleanupServerUpload(id));
            orphanUploadIds.clear();
        });
    }

    syncButtons();
})();
