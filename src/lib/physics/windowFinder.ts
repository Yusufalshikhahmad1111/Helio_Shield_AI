import type {
  HourlyWeatherPoint,
  LocalWeatherSnapshot,
  LocationInfo,
  OperationalDomain,
  OptimalWindow,
  SpaceWeatherSnapshot,
  VerdictStatus,
  WindowAnalysisResult,
} from '../types';
import { computeSectorRiskMatrix } from './riskMatrix';
import {
  classifyTwilight,
  computeIgrfVector,
  computeSolarElevationDeg,
  kpToGScale,
} from './geomagnetic';

function statusFromRisk(domain: OperationalDomain, score: number): VerdictStatus {
  if (domain === 'aurora') {
    if (score <= 35) return 'GO';
    if (score <= 65) return 'CAUTION';
    return 'NO_GO';
  }
  if (score >= 70) return 'NO_GO';
  if (score >= 40) return 'CAUTION';
  return 'GO';
}

function parseSlotTimestampMs(timeTag: string, fallbackMs: number): number {
  if (!timeTag || typeof timeTag !== 'string') return fallbackMs;
  const trimmed = timeTag.trim();
  // NOAA time_tag format is "YYYY-MM-DD HH:mm:ss" (UTC)
  const isoCandidate = trimmed.includes('T')
    ? trimmed.endsWith('Z')
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = Date.parse(isoCandidate);
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

function findNearestHourlyForecast(
  hourly: HourlyWeatherPoint[] | undefined,
  slotMs: number
): HourlyWeatherPoint | null {
  if (!hourly || hourly.length === 0) return null;
  let best: HourlyWeatherPoint | null = null;
  let bestDiff = Infinity;
  for (const pt of hourly) {
    const ptMs = Date.parse(pt.timeUtc.endsWith('Z') ? pt.timeUtc : `${pt.timeUtc}Z`);
    if (!Number.isFinite(ptMs)) continue;
    const diff = Math.abs(ptMs - slotMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = pt;
    }
  }
  // Only apply match if within 3 hours of the forecast slot
  return best && bestDiff <= 3 * 3_600_000 ? best : null;
}

/**
 * 24-72h Sliding Window Optimal Mission Window Finder.
 * Computes real per-slot UTC solar elevation and matches hourly 72h weather forecast arrays
 * (falling back gracefully per-hour to current weather if hourly forecast is unavailable).
 */
export function findOptimalWindows(
  domain: OperationalDomain,
  location: LocationInfo,
  space: SpaceWeatherSnapshot,
  weather: LocalWeatherSnapshot,
  horizonHours = 72,
  opts?: { now?: Date }
): WindowAnalysisResult {
  const igrf = computeIgrfVector(location.lat, location.lon, location.elevationM);
  const earthDirectedCme = space.recentCmes.find((c) => c.isEarthDirected);
  const nowMs = (opts?.now ?? new Date()).getTime();
  const cmeArrivalMs = earthDirectedCme?.estimatedArrivalUtc
    ? Date.parse(earthDirectedCme.estimatedArrivalUtc)
    : NaN;

  // Prefer predicted/estimated points, falling back to recent series
  const maxSlots = Math.max(4, Math.min(24, Math.ceil(horizonHours / 3)));
  const predictedPts = space.kpSeries.filter((p) => p.observed !== 'observed');
  const sourceSeries = (
    predictedPts.length >= 4
      ? predictedPts
      : space.kpSeries.slice(-Math.min(maxSlots, space.kpSeries.length))
  ).slice(0, maxSlots);

  const timeline = sourceSeries.map((pt, idx) => {
    // Approximate forecast offset in hours relative to series index (3h step)
    const hoursAhead = idx * 3;
    const fallbackMs = nowMs + hoursAhead * 3_600_000;
    const slotMs = parseSlotTimestampMs(pt.timeTag, fallbackMs);
    const slotDate = new Date(slotMs);

    const hasCme =
      Number.isFinite(cmeArrivalMs) &&
      Math.abs(slotMs - cmeArrivalMs) <= 9 * 3_600_000;

    // Recompute real solar elevation & twilight for each future UTC timestamp
    const slotSolarElevationDeg = computeSolarElevationDeg(
      location.lat,
      location.lon,
      slotDate
    );
    const slotTwilightState = classifyTwilight(slotSolarElevationDeg);
    const slotIsDay = slotSolarElevationDeg > 0;

    // Match hourly forecast weather for this slot, falling back per-hour if unavailable
    const hourlyMatch = findNearestHourlyForecast(weather.hourlyForecast, slotMs);
    const slotWeather: LocalWeatherSnapshot = {
      ...weather,
      cloudCoverPct: hourlyMatch ? hourlyMatch.cloudCoverPct : weather.cloudCoverPct,
      windSpeedMs: hourlyMatch ? hourlyMatch.windSpeedMs : weather.windSpeedMs,
      windGustsMs: hourlyMatch ? hourlyMatch.windGustsMs : weather.windGustsMs,
      precipitationMm: hourlyMatch ? hourlyMatch.precipitationMm : weather.precipitationMm,
      solarElevationDeg: slotSolarElevationDeg,
      twilightState: slotTwilightState,
      isDay: slotIsDay,
    };

    // Synthesize point-in-time solar snapshot for exact Risk Matrix reuse
    const slotSpace: SpaceWeatherSnapshot = {
      ...space,
      observedKp: pt.kp,
      kpMax24h: pt.kp,
      gScale: kpToGScale(pt.kp),
    };

    const evalRes = computeSectorRiskMatrix(domain, location, slotSpace, slotWeather, igrf);
    // Slight CME arrival adjustment if an Earth-directed CME coincides with the slot
    const riskScore = Math.min(
      100,
      domain === 'aurora'
        ? hasCme
          ? Math.max(0, evalRes.riskScore - 15)
          : evalRes.riskScore
        : evalRes.riskScore + (hasCme ? 12 : 0)
    );

    const status = statusFromRisk(domain, riskScore);
    const shortLabel = pt.timeTag.includes(' ')
      ? pt.timeTag.slice(5, 16)
      : pt.timeTag.includes('T')
      ? pt.timeTag.slice(5, 16).replace('T', ' ')
      : pt.timeTag || `+${hoursAhead}h`;

    return {
      timeLabel: shortLabel,
      kp: Number(pt.kp.toFixed(1)),
      riskScore: Math.round(riskScore),
      status,
      isOptimal: false,
      hasCme,
    };
  });

  // Slide a 2-slot (~6h) window across the timeline to score contiguous intervals
  const windowSize = Math.min(2, Math.max(1, timeline.length));
  const candidates: Array<{
    startIdx: number;
    endIdx: number;
    avgRisk: number;
    peakKp: number;
    hasCme: boolean;
  }> = [];

  for (let i = 0; i <= timeline.length - windowSize; i++) {
    const slice = timeline.slice(i, i + windowSize);
    const avgRisk = Math.round(
      slice.reduce((acc, s) => acc + s.riskScore, 0) / slice.length
    );
    const peakKp = Math.max(...slice.map((s) => s.kp));
    const hasCme = slice.some((s) => s.hasCme);
    candidates.push({
      startIdx: i,
      endIdx: i + windowSize - 1,
      avgRisk,
      peakKp,
      hasCme,
    });
  }

  candidates.sort((a, b) => a.avgRisk - b.avgRisk);

  // Pick up to 3 non-overlapping top windows
  const selected: typeof candidates = [];
  for (const cand of candidates) {
    if (selected.length >= 3) break;
    const overlaps = selected.some(
      (s) => cand.startIdx <= s.endIdx && cand.endIdx >= s.startIdx
    );
    if (!overlaps) {
      selected.push(cand);
    }
  }

  // Mark timeline indices belonging to Rank 1 window as optimal
  if (selected[0]) {
    for (let i = selected[0].startIdx; i <= selected[0].endIdx; i++) {
      if (timeline[i]) {
        timeline[i].isOptimal = true;
      }
    }
  }

  const windows: OptimalWindow[] = selected.map((c, idx) => {
    const startLabel = timeline[c.startIdx]?.timeLabel ?? 'Now';
    const endLabel = timeline[c.endIdx]?.timeLabel ?? `+${(c.endIdx + 1) * 3}h`;
    const status = statusFromRisk(domain, c.avgRisk);
    const rank = (idx + 1) as 1 | 2 | 3;

    const reasonEn = c.hasCme
      ? `Peak Kp ${c.peakKp.toFixed(1)} with potential Earth-directed CME proximity — plan conservative margins.`
      : domain === 'aurora'
      ? `Lowest sky-obstruction risk with darkness & clouds factored; Kp up to ${c.peakKp.toFixed(1)} vs MinKp ${igrf.minKpAurora.toFixed(1)}.`
      : `Lowest weighted risk (${c.avgRisk}/100) · Peak Kp ${c.peakKp.toFixed(1)} with hourly weather & no CME overlap.`;

    const reasonAr = c.hasCme
      ? `ذروة Kp ${c.peakKp.toFixed(1)} مع قرب وصول انبعاث CME متجه للأرض — يُوصى بهامش أمان إضافي.`
      : domain === 'aurora'
      ? `أقل عوائق للرصد مع حساب الظلام والسحب لكل ساعة؛ Kp يصل إلى ${c.peakKp.toFixed(1)} مقابل عتبة ${igrf.minKpAurora.toFixed(1)}.`
      : `أدنى درجة خطر موزونة (${c.avgRisk}/100) · ذروة Kp ${c.peakKp.toFixed(1)} وفق توقعات الطقس الساعية دون تداخل CME.`;

    return {
      id: `win-${rank}-${c.startIdx}`,
      rank,
      startLabel,
      endLabel,
      durationHours: (c.endIdx - c.startIdx + 1) * 3,
      avgRiskScore: c.avgRisk,
      peakKp: c.peakKp,
      status,
      reasonEn,
      reasonAr,
      hasCmeOverlap: c.hasCme,
    };
  });

  return {
    domain,
    horizonHours,
    windows,
    timeline,
    computedAtUtc: new Date(nowMs).toISOString(),
  };
}
