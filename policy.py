from dataclasses import dataclass
import math

from clips import LEVELS, SECONDS

SEGMENT_SIZES_MB = tuple(bitrate * SECONDS / 8000.0 for bitrate in LEVELS)
_LOG_ONE_PLUS_BETA = math.log(1.0 + 4.0)


@dataclass(frozen=True)
class State:
    segment_index: int
    complexity: float
    quality: tuple[float, ...]
    buffer_s: float
    recent_kbps: tuple[float, ...]
    previous_level: int | None


@dataclass(frozen=True)
class ModeParams:
    name: str
    b_target: float
    b_crit: float
    v_lyap: float
    w_stall: float
    w_drain: float
    kappa_cv: float
    eta_mode: float
    w_up: float
    w_down: float
    hysteresis: float
    alpha_c: float
    i_cold: int


MODES: dict[str, ModeParams] = {
    "live": ModeParams(
        name="live",
        b_target=8.0,
        b_crit=4.0,
        v_lyap=1.2,
        w_stall=3.5,
        w_drain=0.40,
        kappa_cv=0.65,
        eta_mode=0.015,
        w_up=0.045,
        w_down=0.030,
        hysteresis=0.015,
        alpha_c=0.35,
        i_cold=2,
    ),
    "balanced": ModeParams(
        name="balanced",
        b_target=10.0,
        b_crit=3.5,
        v_lyap=1.5,
        w_stall=2.5,
        w_drain=0.30,
        kappa_cv=0.50,
        eta_mode=0.035,
        w_up=0.045,
        w_down=0.025,
        hysteresis=0.015,
        alpha_c=0.55,
        i_cold=2,
    ),
    "saver": ModeParams(
        name="saver",
        b_target=10.0,
        b_crit=3.5,
        v_lyap=1.5,
        w_stall=2.2,
        w_drain=0.25,
        kappa_cv=0.55,
        eta_mode=0.160,
        w_up=0.055,
        w_down=0.020,
        hysteresis=0.020,
        alpha_c=0.50,
        i_cold=1,
    ),
}


@dataclass(frozen=True)
class RungScore:
    level: int
    utility: float
    stall_penalty: float
    data_cost: float
    smoothness_penalty: float
    total: float
    projected_post_dl_buffer_s: float


@dataclass(frozen=True)
class DecisionContext:
    selected_level: int
    c_safe_kbps: float
    cv: float
    cliff_active: bool
    cold_start_capped: bool
    feasible_levels: tuple[int, ...]
    scores: dict[int, RungScore]


def get_mode_params(mode: str) -> ModeParams:
    """Return calibrated LAVA parameters for a viewer mode."""
    if mode not in MODES:
        valid = ", ".join(MODES)
        raise ValueError(f"Unknown mode '{mode}'; choose {valid}.")
    return MODES[mode]


def estimate_safe_bandwidth(
    recent_kbps: tuple[float, ...],
    params: ModeParams,
) -> tuple[float, float, bool]:
    """Estimate conservative safe bandwidth (kbps), CV, and cliff state."""
    n = len(recent_kbps)
    if n == 0:
        return 1.25 * LEVELS[params.i_cold], 0.50, False
    if n == 1:
        x0 = max(50.0, float(recent_kbps[0]))
        return 0.78 * x0, 0.35, False

    samples = [max(50.0, float(rate)) for rate in recent_kbps[-3:]]
    weights = [1.5 ** idx for idx in range(len(samples))]
    h_rec = sum(weights) / sum(w / x for w, x in zip(weights, samples))
    mean_x = sum(samples) / len(samples)
    var_x = sum((x - mean_x) ** 2 for x in samples) / len(samples)
    cv = math.sqrt(var_x) / max(mean_x, 1e-6)

    prior_mean = sum(samples[:-1]) / (len(samples) - 1)
    cliff_active = samples[-1] < 0.65 * prior_mean
    if cliff_active:
        h_rec = min(h_rec, 0.85 * samples[-1] + 0.15 * h_rec)
        phi_cliff = 0.90
    else:
        phi_cliff = 1.0

    lcb = max(0.50, 1.0 - params.kappa_cv * min(cv, 1.0))
    c_safe = h_rec * lcb * phi_cliff
    return c_safe, cv, cliff_active


def concave_utility(quality_val: float, complexity: float, alpha_c: float) -> float:
    """Compute diminishing-returns perceptual utility scaled by scene complexity."""
    q_norm = max(0.0, min(100.0, float(quality_val))) / 100.0
    u_conc = math.log(1.0 + 4.0 * q_norm) / _LOG_ONE_PLUS_BETA
    c_clamped = max(0.0, min(1.0, float(complexity)))
    return u_conc * (1.0 - 0.40 * alpha_c + alpha_c * c_clamped)


def buffer_penalty(
    level: int,
    buffer_s: float,
    c_safe_kbps: float,
    params: ModeParams,
) -> tuple[float, float]:
    """Compute hybrid Lyapunov queue pressure plus quadratic critical-floor barrier."""
    d_hat = SECONDS * (LEVELS[level] / max(c_safe_kbps, 1.0))
    b_next = buffer_s - d_hat
    stall = max(0.0, d_hat - buffer_s)
    g_t = max(0.0, (params.b_target - buffer_s) / params.b_target)
    crit = max(0.0, (params.b_crit - b_next) / params.b_crit)
    delta = max(0.0, d_hat / SECONDS - 1.0)

    p_buf = (
        params.w_stall * (0.35 * crit * crit + stall / SECONDS)
        + (g_t / params.v_lyap) * (d_hat / SECONDS) * params.w_drain
        + delta * (0.15 + 0.65 * g_t)
    )
    return p_buf, b_next


def smoothness_penalty(
    level: int,
    prev_level: int | None,
    quality: tuple[float, ...],
    buffer_s: float,
    c_safe_kbps: float,
    params: ModeParams,
) -> float:
    """Compute JND-normalized switching friction with emergency downshift waiver."""
    if prev_level is None or level == prev_level:
        return 0.0
    m_step = 0.5 * (abs(quality[level] - quality[prev_level]) / 25.0) + 0.5 * abs(level - prev_level)
    if level > prev_level:
        return params.w_up * m_step + params.hysteresis

    d_hat_prev = SECONDS * (LEVELS[prev_level] / max(c_safe_kbps, 1.0))
    b_next_prev = buffer_s - d_hat_prev
    eps_emerg = 1.0 if b_next_prev > params.b_crit else max(0.0, b_next_prev / params.b_crit)
    return params.w_down * m_step * eps_emerg


def score_rung(
    level: int,
    state: State,
    params: ModeParams,
    c_safe_kbps: float,
    lam_mb: float,
) -> RungScore:
    """Score a single candidate bitrate rung in LAVA's additive QoE currency."""
    utility = concave_utility(state.quality[level], state.complexity, params.alpha_c)
    p_buf, b_next = buffer_penalty(level, state.buffer_s, c_safe_kbps, params)
    data_cost = (params.eta_mode + lam_mb) * SEGMENT_SIZES_MB[level]
    p_smooth = smoothness_penalty(
        level, state.previous_level, state.quality, state.buffer_s, c_safe_kbps, params
    )
    total = utility - p_buf - data_cost - p_smooth
    return RungScore(
        level=level,
        utility=utility,
        stall_penalty=p_buf,
        data_cost=data_cost,
        smoothness_penalty=p_smooth,
        total=total,
        projected_post_dl_buffer_s=b_next,
    )


def decide_level(
    state: State,
    mode: str = "balanced",
    lam_mb: float = 0.0,
    max_allowed_level: int = len(LEVELS) - 1,
) -> tuple[int, DecisionContext]:
    """Select optimal feasible bitrate rung and return full scoring context."""
    params = get_mode_params(mode)
    c_safe_kbps, cv, cliff_active = estimate_safe_bandwidth(state.recent_kbps, params)

    cold_start_capped = len(state.recent_kbps) == 0
    upper_bound = min(max_allowed_level, params.i_cold if cold_start_capped else len(LEVELS) - 1)
    upper_bound = max(0, upper_bound)
    feasible = tuple(range(upper_bound + 1))

    scores = {
        idx: score_rung(idx, state, params, c_safe_kbps, lam_mb)
        for idx in range(len(LEVELS))
    }
    best_level = max(feasible, key=lambda idx: scores[idx].total)
    ctx = DecisionContext(
        selected_level=best_level,
        c_safe_kbps=c_safe_kbps,
        cv=cv,
        cliff_active=cliff_active,
        cold_start_capped=cold_start_capped,
        feasible_levels=feasible,
        scores=scores,
    )
    return best_level, ctx


def baseline(state: State) -> int:
    if not state.recent_kbps:
        return 0
    estimates = state.recent_kbps[-3:]
    budget = 0.75 * sum(estimates) / len(estimates)
    feasible = [index for index, bitrate in enumerate(LEVELS) if bitrate <= budget]
    return feasible[-1] if feasible else 0


def choose_level(state: State) -> int:
    level, _ = decide_level(state, mode="balanced")
    return int(level)


@dataclass(frozen=True)
class StepRecord:
    state: State
    context: DecisionContext
    lam_mb: float
    budget_max_level: int


class LAVAController:
    """Stateful LAVA session controller supporting viewer modes and MB data-cap pacing."""

    def __init__(
        self,
        mode: str = "balanced",
        data_cap_mb: float | None = None,
        total_segments: int | None = None,
    ) -> None:
        self.params = get_mode_params(mode)
        self.mode = self.params.name
        if data_cap_mb is not None:
            if not math.isfinite(data_cap_mb) or data_cap_mb <= 0:
                raise ValueError("data_cap_mb must be a positive finite number.")
            if total_segments is None or total_segments < 1:
                raise ValueError("total_segments >= 1 is required when data_cap_mb is set.")
            self.data_cap_mb: float | None = float(data_cap_mb)
            self.total_segments: int | None = int(total_segments)
            self.remaining_mb: float | None = float(data_cap_mb)
            avg_allowance = self.remaining_mb / self.total_segments
            self.lam_mb = max(0.0, 0.25 * (1.0 - avg_allowance / 1.5))
        else:
            self.data_cap_mb = None
            self.total_segments = total_segments
            self.remaining_mb = None
            self.lam_mb = 0.0
        self.history: list[StepRecord] = []

    def _budget_max_level(self, segment_index: int) -> int:
        if self.remaining_mb is None or self.total_segments is None:
            return len(LEVELS) - 1
        n_rem = max(1, self.total_segments - segment_index)
        max_seg_mb = max(
            SEGMENT_SIZES_MB[0],
            self.remaining_mb - (n_rem - 1) * SEGMENT_SIZES_MB[0],
        )
        allowed = [idx for idx, size in enumerate(SEGMENT_SIZES_MB) if size <= max_seg_mb + 1e-9]
        return allowed[-1] if allowed else 0

    def __call__(self, state: State) -> int:
        max_allowed = self._budget_max_level(state.segment_index)
        level, ctx = decide_level(
            state,
            mode=self.mode,
            lam_mb=self.lam_mb,
            max_allowed_level=max_allowed,
        )
        self.history.append(
            StepRecord(
                state=state,
                context=ctx,
                lam_mb=self.lam_mb,
                budget_max_level=max_allowed,
            )
        )
        if self.remaining_mb is not None and self.total_segments is not None:
            chosen_mb = SEGMENT_SIZES_MB[level]
            n_rem = max(1, self.total_segments - state.segment_index)
            if n_rem > 1:
                b_bar_rem = max(
                    SEGMENT_SIZES_MB[0],
                    (self.remaining_mb - chosen_mb) / (n_rem - 1),
                )
                grad = (chosen_mb - b_bar_rem) / max(b_bar_rem, 0.15)
                self.lam_mb = min(5.0, max(0.0, self.lam_mb + 0.12 * grad))
            self.remaining_mb = max(0.0, self.remaining_mb - chosen_mb)
        return int(level)


def make_policy(
    mode: str = "balanced",
    data_cap_mb: float | None = None,
    total_segments: int | None = None,
) -> LAVAController:
    """Create a configured LAVA policy callable for sim.replay()."""
    return LAVAController(mode=mode, data_cap_mb=data_cap_mb, total_segments=total_segments)


def _classify_reason(
    record: StepRecord,
    cf_level: int,
    adv_buf: float,
    adv_data: float,
    adv_smooth: float,
    delta_u: float,
    delta_raw_q: float,
) -> str:
    ctx = record.context
    if cf_level not in ctx.feasible_levels:
        if cf_level > record.budget_max_level:
            return "DATA_BUDGET_CAP_MASK"
        return "COLD_START_GUARD"

    if adv_buf >= adv_data and adv_buf >= adv_smooth and adv_buf > 0.0:
        if ctx.cv > 0.30 or ctx.cliff_active:
            return "VOLATILITY_HEADROOM"
        return "STALL_RISK_GUARD"

    if record.lam_mb > 0.0 and adv_data >= adv_smooth and adv_data > 0.0:
        return "DATA_BUDGET_PACING"

    if adv_data + adv_smooth > abs(delta_u) and adv_buf <= 0.02 and delta_raw_q <= 5.0:
        return "MARGINAL_UTILITY_CAP"

    if adv_smooth >= adv_data and adv_smooth > 0.0:
        return "SMOOTHNESS_HOLD"

    return "MARGINAL_UTILITY_CAP"


def _plain_english(
    reason_code: str,
    sel_kbps: int,
    cf_kbps: int | None,
    delta_raw_q: float,
    delta_mb: float,
    record: StepRecord,
) -> str:
    ctx = record.context
    buf = round(record.state.buffer_s, 1)
    if reason_code == "OPTIMAL_QUALITY":
        return f"Selected maximum {sel_kbps} kbps: network speed, {buf}s buffer, and budget support top quality."
    if reason_code == "COLD_START_GUARD":
        return f"Started conservatively at {sel_kbps} kbps (holding below {cf_kbps} kbps) until network speed is measured."
    if reason_code == "DATA_BUDGET_CAP_MASK":
        return f"Capped at {sel_kbps} kbps instead of {cf_kbps} kbps to reserve enough data for remaining segments."
    if reason_code == "DATA_BUDGET_PACING":
        return f"Chose {sel_kbps} kbps over {cf_kbps} kbps to save {abs(delta_mb):.2f} MB now so high-action scenes stay sharp later."
    if reason_code == "VOLATILITY_HEADROOM":
        return f"Chose {sel_kbps} kbps instead of {cf_kbps} kbps because network speed fluctuated abruptly; keeping a safety margin."
    if reason_code == "STALL_RISK_GUARD":
        return f"Chose {sel_kbps} kbps instead of {cf_kbps} kbps to protect the {buf}s buffer and prevent rebuffering."
    if reason_code == "SMOOTHNESS_HOLD":
        return f"Held {sel_kbps} kbps instead of switching to {cf_kbps} kbps to avoid distracting quality jumps."
    return (
        f"Kept {sel_kbps} kbps instead of {cf_kbps} kbps: this scene only gains "
        f"+{delta_raw_q:.1f} quality points for {abs(delta_mb):.2f} MB extra data."
    )


def explain_step(record: StepRecord, mode: str = "balanced") -> dict[str, object]:
    """Build exact counterfactual explainability JSON for a single segment decision."""
    ctx = record.context
    state = record.state
    sel = ctx.selected_level
    sel_kbps = LEVELS[sel]
    s_sel = ctx.scores[sel]

    prev = state.previous_level
    if prev is not None and sel < prev:
        cf_level: int | None = prev
    elif sel < len(LEVELS) - 1:
        cf_level = sel + 1
    else:
        cf_level = None

    if cf_level is None:
        reason_code = "OPTIMAL_QUALITY"
        plain = _plain_english(reason_code, sel_kbps, None, 0.0, 0.0, record)
        counterfactual = None
    else:
        s_cf = ctx.scores[cf_level]
        margin = s_sel.total - s_cf.total
        delta_u = s_sel.utility - s_cf.utility
        adv_buf = s_cf.stall_penalty - s_sel.stall_penalty
        adv_data = s_cf.data_cost - s_sel.data_cost
        adv_smooth = s_cf.smoothness_penalty - s_sel.smoothness_penalty
        delta_raw_q = state.quality[cf_level] - state.quality[sel]
        delta_mb = SEGMENT_SIZES_MB[cf_level] - SEGMENT_SIZES_MB[sel]

        reason_code = _classify_reason(
            record, cf_level, adv_buf, adv_data, adv_smooth, delta_u, delta_raw_q
        )
        plain = _plain_english(reason_code, sel_kbps, LEVELS[cf_level], delta_raw_q, delta_mb, record)
        counterfactual = {
            "vs_bitrate_kbps": LEVELS[cf_level],
            "margin": round(margin, 3),
            "delta_raw_quality_pts": round(delta_raw_q, 2),
            "delta_mb": round(delta_mb, 3),
            "advantage_from_buffer": round(adv_buf, 3),
            "advantage_from_data": round(adv_data, 3),
            "advantage_from_smoothness": round(adv_smooth, 3),
            "utility_forgone": round(abs(delta_u), 3),
        }

    return {
        "selected_level": sel,
        "selected_bitrate_kbps": sel_kbps,
        "reason_code": reason_code,
        "plain_english": plain,
        "factors": {
            "c_safe_kbps": round(ctx.c_safe_kbps, 1),
            "cv": round(ctx.cv, 3),
            "buffer_s": round(state.buffer_s, 2),
            "projected_post_dl_buffer_s": round(s_sel.projected_post_dl_buffer_s, 2),
            "complexity": round(state.complexity, 3),
            "lam_mb": round(record.lam_mb, 3),
            "mode": mode,
        },
        "score_breakdown": {
            "utility": round(s_sel.utility, 3),
            "stall_penalty": round(s_sel.stall_penalty, 3),
            "data_cost": round(s_sel.data_cost, 3),
            "smoothness_penalty": round(s_sel.smoothness_penalty, 3),
            "total": round(s_sel.total, 3),
        },
        "counterfactual": counterfactual,
    }
