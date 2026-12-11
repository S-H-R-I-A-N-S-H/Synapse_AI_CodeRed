/**
 * Piecewise-constant network bandwidth trace and segment download timing.
 * Mirrors reference trace.py (including bisect_left semantics in rateAt).
 */

/**
 * Return leftmost insertion index for target in sorted array (Python bisect_left).
 * @param {readonly number[]} array
 * @param {number} target
 * @returns {number}
 */
export function bisectLeft(array, target) {
  let lo = 0;
  let hi = array.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (array[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Return rightmost insertion index for target in sorted array (Python bisect_right).
 * @param {readonly number[]} array
 * @param {number} target
 * @returns {number}
 */
export function bisectRight(array, target) {
  let lo = 0;
  let hi = array.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (array[mid] <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function parseStrictNumber(raw, label, lineNumber) {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error(`Trace line ${lineNumber} needs finite values for ${label}.`);
    }
    return raw;
  }
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`Trace line ${lineNumber} needs numeric values.`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Trace line ${lineNumber} needs numeric values.`);
  }
  return value;
}

function parseCsvLine(line, lineNumber) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      if (current.length > 0) {
        throw new Error(`Malformed CSV quote on trace line ${lineNumber}.`);
      }
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (inQuotes) {
    throw new Error(`Unterminated CSV quote on trace line ${lineNumber}.`);
  }
  fields.push(current);
  return fields;
}

/**
 * Immutable bandwidth trace mapping timestamps (s) to bandwidth (kbps).
 */
export class Trace {
  /**
   * @param {readonly number[]} times
   * @param {readonly number[]} rates
   */
  constructor(times, rates) {
    this.times = Object.freeze([...times]);
    this.rates = Object.freeze([...rates]);
  }

  /**
   * Return bandwidth in kbps at `time` (piecewise-constant from each timestamp onward).
   * Uses bisectRight - 1 so exact boundary timestamps take the new rate.
   * @param {number} time
   * @returns {number}
   */
  rateAt(time) {
    return this.rates[Math.max(0, bisectRight(this.times, time) - 1)];
  }

  /**
   * Compute arrival timestamp (s) for downloading `kilobits` starting at `start` (s).
   * Matches reference trace.py:15-29 while guarding against 0 kbps stalls at trace end.
   * @param {number} start
   * @param {number} kilobits
   * @returns {number}
   */
  finish(start, kilobits) {
    if (!Number.isFinite(start) || start < 0) {
      throw new Error("Download start time must be a finite non-negative number.");
    }
    if (!Number.isFinite(kilobits) || kilobits < 0) {
      throw new Error("Download size (kilobits) must be a finite non-negative number.");
    }
    let now = start;
    let left = kilobits;
    const maxSteps = this.times.length + 1;
    for (let step = 0; step < maxSteps && left > 1e-9; step += 1) {
      const position = bisectRight(this.times, now);
      const rate = this.rateAt(now);
      if (!Number.isFinite(rate) || rate < 0) {
        throw new Error(`Invalid bandwidth rate (${rate} kbps) at time ${now}s.`);
      }
      if (position === this.times.length) {
        if (rate === 0) {
          throw new Error(
            `Cannot complete download at ${now}s: bandwidth is 0 kbps through end of trace.`
          );
        }
        return now + left / rate;
      }
      const edge = this.times[position];
      const capacity = rate * (edge - now);
      if (rate > 0 && left <= capacity) {
        return now + left / rate;
      }
      left -= capacity;
      now = edge;
    }
    if (left > 1e-9) {
      throw new Error("Cannot complete download: trace exhausted before transfer finished.");
    }
    return now;
  }
}

/**
 * Validate and construct a Trace from `{ times, rates }` or `[[time_s, kbps], ...]`.
 * @param {Trace | { times: number[], rates: number[] } | Array<[number, number]>} input
 * @param {{ allowZeroRates?: boolean }} [options]
 * @returns {Trace}
 */
export function createTrace(input, options = {}) {
  if (input instanceof Trace) {
    return input;
  }
  const allowZeroRates = options.allowZeroRates ?? true;
  let rawTimes;
  let rawRates;
  if (Array.isArray(input)) {
    rawTimes = [];
    rawRates = [];
    for (let i = 0; i < input.length; i += 1) {
      const pair = input[i];
      if (!Array.isArray(pair) || pair.length < 2) {
        throw new Error(`Trace entry ${i + 1} must be a [time_s, kbps] pair.`);
      }
      rawTimes.push(pair[0]);
      rawRates.push(pair[1]);
    }
  } else if (input && Array.isArray(input.times) && Array.isArray(input.rates)) {
    rawTimes = input.times;
    rawRates = input.rates;
  } else {
    throw new Error("Trace must be a Trace instance, {times, rates}, or [[time_s, kbps], ...].");
  }

  if (rawTimes.length === 0 || rawTimes.length !== rawRates.length) {
    throw new Error("Trace must contain at least one (time_s, kbps) sample.");
  }

  const times = [];
  const rates = [];
  for (let i = 0; i < rawTimes.length; i += 1) {
    const lineNum = i + 2;
    const time = parseStrictNumber(rawTimes[i], "time_s", lineNum);
    const rate = parseStrictNumber(rawRates[i], "kbps", lineNum);
    if (allowZeroRates ? rate < 0 : rate <= 0) {
      throw new Error(
        `Trace line ${lineNum} needs finite values and ${allowZeroRates ? "non-negative" : "positive"} kbps.`
      );
    }
    if ((times.length === 0 && time !== 0) || (times.length > 0 && time <= times[times.length - 1])) {
      throw new Error("Trace times must start at zero and strictly increase.");
    }
    times.push(time);
    rates.push(rate);
  }
  return new Trace(times, rates);
}

/**
 * Parse a CSV trace string with `time_s` and `kbps` columns.
 * @param {string} csvText
 * @param {{ allowZeroRates?: boolean }} [options]
 * @returns {Trace}
 */
export function parseTrace(csvText, options = {}) {
  if (typeof csvText !== "string") {
    throw new Error("Trace CSV input must be a string.");
  }
  const clean = csvText.replace(/^\uFEFF/, "");
  if (clean.trim() === "") {
    throw new Error("Trace is empty.");
  }

  const rawLines = clean.split(/\r?\n/);
  // Drop a single trailing empty line produced by a final newline, matching Python csv.DictReader.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  if (rawLines.length === 0) {
    throw new Error("Trace is empty.");
  }

  const header = parseCsvLine(rawLines[0], 1);
  const timeIdx = header.indexOf("time_s");
  const rateIdx = header.indexOf("kbps");
  if (timeIdx === -1 || rateIdx === -1) {
    throw new Error("Trace needs time_s and kbps columns.");
  }
  if (rawLines.length < 2) {
    throw new Error("Trace has no data rows.");
  }

  const allowZeroRates = options.allowZeroRates ?? true;
  const times = [];
  const rates = [];
  for (let i = 1; i < rawLines.length; i += 1) {
    const lineNumber = i + 1;
    const row = parseCsvLine(rawLines[i], lineNumber);
    if (row.length <= Math.max(timeIdx, rateIdx)) {
      throw new Error(`Trace line ${lineNumber} needs numeric values.`);
    }
    const time = parseStrictNumber(row[timeIdx], "time_s", lineNumber);
    const rate = parseStrictNumber(row[rateIdx], "kbps", lineNumber);
    if (allowZeroRates ? rate < 0 : rate <= 0) {
      throw new Error(
        `Trace line ${lineNumber} needs finite values and ${allowZeroRates ? "non-negative" : "positive"} kbps.`
      );
    }
    if ((times.length === 0 && time !== 0) || (times.length > 0 && time <= times[times.length - 1])) {
      throw new Error("Trace times must start at zero and strictly increase.");
    }
    times.push(time);
    rates.push(rate);
  }
  return new Trace(times, rates);
}
