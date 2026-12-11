from dataclasses import dataclass

from clips import LEVELS, SECONDS


@dataclass(frozen=True)
class State:
    segment_index: int
    complexity: float
    quality: tuple[float, ...]
    buffer_s: float
    recent_kbps: tuple[float, ...]
    previous_level: int | None


def baseline(state):
    """Fixed throughput-based reference policy using 75% of recent mean bandwidth."""
    if not state.recent_kbps:
        return 0
    estimates = state.recent_kbps[-3:]
    budget = .75 * sum(estimates) / len(estimates)
    feasible = [index for index, bitrate in enumerate(LEVELS) if bitrate <= budget]
    return feasible[-1] if feasible else 0


def _estimate_bandwidth(recent_kbps):
    """Estimate safe bandwidth using harmonic mean with fast drop reaction."""
    recent = recent_kbps[-3:]
    harmonic = len(recent) / sum(1.0 / rate for rate in recent)
    last_rate = recent[-1]
    if len(recent) >= 2:
        prev_avg = sum(recent[:-1]) / len(recent[:-1])
        if last_rate < 0.75 * prev_avg:
            return min(harmonic, last_rate * 1.05)
    return harmonic


def _safety_factor(buffer_s):
    """Scale throughput headroom conservatively at low buffer, more freely when buffered."""
    if buffer_s < 5.0:
        return 0.52
    if buffer_s < 8.0:
        return 0.65
    if buffer_s < 10.5:
        return 0.75
    return 0.80


def choose_level(state):
    """Buffer-, throughput-, and complexity-aware adaptive bitrate policy."""
    if not state.recent_kbps:
        return 0

    # Keep pre-buffering segments modest so playback starts quickly.
    if state.segment_index < 2 and state.buffer_s < 8.0:
        return 1 if state.recent_kbps[-1] >= 2500 else 0

    est_bw = _estimate_bandwidth(state.recent_kbps)
    budget = est_bw * _safety_factor(state.buffer_s)
    feasible = [index for index, bitrate in enumerate(LEVELS) if bitrate <= budget]
    target = feasible[-1] if feasible else 0

    # When buffer is critically low, ensure download time fits comfortably inside remaining buffer.
    last_rate = max(state.recent_kbps[-1], 1.0)
    if state.buffer_s < 5.5 and target > 0:
        while target > 0 and (LEVELS[target] * SECONDS / last_rate) > state.buffer_s * 0.70:
            target -= 1

    # Avoid spending 2x data on low-complexity segments when marginal quality gain is small.
    if target >= 3 and state.complexity < 0.35:
        gain = state.quality[target] - state.quality[target - 1]
        if gain < 6.0 and state.quality[target - 1] >= 85.0:
            target -= 1

    # Dampen upward switches while buffer is still recovering to avoid oscillation.
    if state.previous_level is not None and target > state.previous_level:
        if state.buffer_s < 6.5:
            target = state.previous_level
        elif target > state.previous_level + 1 and state.buffer_s < 10.5:
            target = state.previous_level + 1

    return target
