from dataclasses import dataclass

from clips import LEVELS


@dataclass(frozen=True)
class State:
    segment_index: int
    complexity: float
    quality: tuple[float, ...]
    buffer_s: float
    recent_kbps: tuple[float, ...]
    previous_level: int | None


def baseline(state):
    if not state.recent_kbps:
        return 0
    estimates = state.recent_kbps[-3:]
    budget = .75 * sum(estimates) / len(estimates)
    feasible = [index for index, bitrate in enumerate(LEVELS) if bitrate <= budget]
    return feasible[-1] if feasible else 0


def choose_level(state):
    return baseline(state)
