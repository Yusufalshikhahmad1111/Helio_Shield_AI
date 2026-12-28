import type {
  LocationInfo,
  OperationalDomain,
  ReferenceCity,
  SpaceWeatherSnapshot,
  VerdictStatus,
} from './types';
import {
  buildLocationInfo,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
} from './physics/fixtures';
import {
  computeSouthwardBzAlert,
  kpToGScale,
} from './physics/geomagnetic';
import { evaluateAllDomains } from './physics/riskEngines';

export type ObservatoryLayerId = 'corona' | 'l1_wind' | 'magnetosphere' | 'aurora_oval';

export type ObservatoryNodeId = 'sun' | 'l1' | 'earth';

export interface ObservatoryLayerState {
  corona: boolean;
  l1_wind: boolean;
  magnetosphere: boolean;
  aurora_oval: boolean;
}

export const DEFAULT_OBSERVATORY_LAYERS: ObservatoryLayerState = {
  corona: true,
  l1_wind: true,
  magnetosphere: true,
  aurora_oval: true,
};

export interface SandboxParams {
  kp: number;             // 0..9
  bzNt: number;           // -40..+10 nT
  windSpeedKms: number;   // 300..900 km/s
  rScale: 0 | 1 | 2 | 3 | 4 | 5;
}

export const DEFAULT_SANDBOX_PARAMS: SandboxParams = {
  kp: 5.3,
  bzNt: -11.5,
  windSpeedKms: 620,
  rScale: 1,
};

export interface SandboxPreset {
  id: string;
  labelAr: string;
  labelEn: string;
  params: SandboxParams;
}

export const SANDBOX_PRESETS: SandboxPreset[] = [
  {
    id: 'quiet',
    labelAr: 'يوم هادئ (G0)',
    labelEn: 'Quiet Day (G0)',
    params: { kp: 1.7, bzNt: 2.0, windSpeedKms: 360, rScale: 0 },
  },
  {
    id: 'bz-precursor',
    labelAr: 'إنذار Bz مبكر',
    labelEn: 'L1 Bz Precursor',
    params: { kp: 3.3, bzNt: -12.0, windSpeedKms: 560, rScale: 0 },
  },
  {
    id: 'g2-storm',
    labelAr: 'عاصفة متوسطة (G2)',
    labelEn: 'Moderate Storm (G2)',
    params: { kp: 6.0, bzNt: -15.0, windSpeedKms: 650, rScale: 2 },
  },
  {
    id: 'g5-extreme',
    labelAr: 'عاصفة فائقة (G5)',
    labelEn: 'Extreme Storm (G5)',
    params: { kp: 9.0, bzNt: -38.4, windSpeedKms: 880, rScale: 4 },
  },
];

/**
 * Estimates solar wind propagation travel time from the L1 Lagrange point (~1.5M km)
 * to Earth's magnetopause in minutes.
 */
export function estimateL1ArrivalMinutes(windSpeedKms: number | null): number | null {
  if (windSpeedKms == null || !Number.isFinite(windSpeedKms) || windSpeedKms <= 0) {
    return null;
  }
  const clampedSpeed = Math.max(200, Math.min(2500, windSpeedKms));
  const distanceKm = 1_500_000;
  return Math.round(distanceKm / clampedSpeed / 60);
}

/**
 * Approximates subsolar magnetopause standoff distance in Earth radii (Re)
 * from solar wind dynamic pressure proxy and southward Bz erosion.
 * Nominal quiet value is ~10.5 Re; extreme G5 compresses inside geosynchronous orbit (<6.6 Re).
 */
export function estimateMagnetopauseRe(
  windSpeedKms: number | null,
  bzNt: number | null,
  kp: number
): number {
  const speed = windSpeedKms ?? 400;
  const speedCompression = Math.max(0, (speed - 350) / 140);
  const bzErosion = bzNt != null && bzNt < 0 ? Math.min(2.2, Math.abs(bzNt) * 0.06) : 0;
  const kpFactor = Math.max(0, kp - 2) * 0.22;
  const re = 10.8 - speedCompression - bzErosion - kpFactor;
  return Number(Math.max(4.8, Math.min(12.0, re)).toFixed(1));
}

/**
 * Builds a deterministic client-side SpaceWeatherSnapshot from interactive What-If sandbox sliders
 * so users can drag Kp, IMF Bz, and Solar Wind and see instant 0ms physics responses.
 */
export function buildSandboxSpaceWeatherSnapshot(
  location: LocationInfo,
  params: SandboxParams
): SpaceWeatherSnapshot {
  const kp = Number(Math.max(0, Math.min(9, params.kp)).toFixed(1));
  const bzNt = Number(Math.max(-50, Math.min(20, params.bzNt)).toFixed(1));
  const windSpeedKms = Math.round(Math.max(250, Math.min(1200, params.windSpeedKms)));
  const rScale = params.rScale;
  const gScale = kpToGScale(kp);
  const sScale: 0 | 1 | 2 | 3 | 4 | 5 = kp >= 8.5 ? 2 : kp >= 6.5 ? 1 : 0;
  const base = buildQuietDayFallbackSnapshot(location);

  const xrayClassMap: Record<number, string> = {
    0: 'B4.2',
    1: 'M1.4',
    2: 'M5.8',
    3: 'X1.6',
    4: 'X5.2',
    5: 'X22.0',
  };
  const xrayFluxMap: Record<number, number> = {
    0: 4.2e-7,
    1: 1.4e-5,
    2: 5.8e-5,
    3: 1.6e-4,
    4: 5.2e-4,
    5: 2.2e-3,
  };

  const btNt = Number((Math.abs(bzNt) + 4.2).toFixed(1));
  const southwardBzAlert = computeSouthwardBzAlert(bzNt, bzNt, windSpeedKms);
  const densityCm3 = Number((4.5 + Math.max(0, (windSpeedKms - 350) / 35)).toFixed(1));

  // Estimate local OVATION probability from geomagnetic latitude vs Kp auroral boundary
  const latGap = location.geomagneticLat - (67 - kp * 2.2);
  const ovationProbLocal = Math.max(
    0,
    Math.min(98, Math.round(latGap >= 0 ? 52 + latGap * 3.5 : Math.max(0, 35 + latGap * 4.5)))
  );

  // Build responsive Kp and Solar Wind curves that reflect the slider values
  const kpSeries = base.kpSeries.map((pt, idx) => {
    const wave = Math.sin(idx * 0.7) * 0.6;
    const isPeakWindow = idx >= 4 && idx <= 8;
    const computedKp = isPeakWindow
      ? Math.max(0, Math.min(9, Number((kp + wave * 0.4).toFixed(2))))
      : Math.max(0, Math.min(9, Number((kp * 0.72 + wave).toFixed(2))));
    const g = kpToGScale(computedKp);
    return {
      ...pt,
      kp: computedKp,
      noaaScale: g > 0 ? `G${g}` : null,
    };
  });

  const solarWindSeries = base.solarWindSeries.map((pt, idx) => {
    const progress = idx / Math.max(1, base.solarWindSeries.length - 1);
    const speedAtIdx = Math.round(360 + (windSpeedKms - 360) * (0.45 + 0.55 * progress));
    const bzAtIdx = Number((2.0 + (bzNt - 2.0) * (0.35 + 0.65 * progress)).toFixed(1));
    return {
      ...pt,
      speedKms: speedAtIdx,
      bzGsmNt: bzAtIdx,
      densityCm3,
    };
  });

  const recentCmes =
    kp >= 5 || windSpeedKms >= 600
      ? [
          {
            activityId: 'SANDBOX-CME-001',
            startTime: new Date(Date.now() - 28 * 3600_000).toISOString(),
            speedKms: Math.max(750, windSpeedKms + 320),
            halfAngleDeg: 48,
            isEarthDirected: true,
            estimatedArrivalUtc: new Date(
              Date.now() + (estimateL1ArrivalMinutes(windSpeedKms) ?? 40) * 60_000
            ).toISOString(),
            note: 'Simulated Earth-directed halo CME matching active What-If parameters.',
            linkedEvents: rScale >= 1 ? ['SANDBOX-FLR-001'] : [],
          },
        ]
      : [];

  return {
    ...base,
    mode: 'g5_replay',
    observedKp: kp,
    kpMax24h: Math.max(kp, Number(Math.min(9, kp + 0.3).toFixed(1))),
    kpMax72hForecast: kp,
    gScale,
    rScale,
    sScale,
    xrayFluxWm2: xrayFluxMap[rScale],
    xrayClass: xrayClassMap[rScale],
    protonFluxPfu: sScale >= 2 ? 120 : sScale === 1 ? 18 : 0.4,
    solarWindSpeedKms: windSpeedKms,
    solarWindDensityCm3: densityCm3,
    bzGsmNt: bzNt,
    bzMin3hNt: bzNt,
    btNt,
    southwardBzAlert,
    ovationProbLocal,
    kpSeries,
    solarWindSeries,
    recentCmes,
    recentFlares:
      rScale >= 1
        ? [
            {
              flrId: 'SANDBOX-FLR-001',
              classType: xrayClassMap[rScale],
              beginTime: new Date(Date.now() - 3.4 * 3600_000).toISOString(),
              peakTime: new Date(Date.now() - 3 * 3600_000).toISOString(),
              sourceLocation: 'S16W14',
              activeRegionNum: 3664,
              linkedEvents: recentCmes.length > 0 ? ['SANDBOX-CME-001'] : [],
            },
          ]
        : [],
    missingFeeds: [],
    generatedAtUtc: new Date().toISOString(),
  };
}

export type CityMatrixFilter = 'all' | 'go' | 'high_lat' | 'caution_or_nogo';

export interface EvaluatedCityRow {
  city: ReferenceCity;
  location: LocationInfo;
  status: VerdictStatus;
  riskScore: number;
}

/**
 * Evaluates all reference cities deterministically for the active sector under current space weather,
 * and filters them by the selected filter tab.
 */
export function evaluateAndFilterCities(
  cities: ReferenceCity[],
  spaceWeather: SpaceWeatherSnapshot,
  activeDomain: OperationalDomain,
  filter: CityMatrixFilter
): EvaluatedCityRow[] {
  const rows: EvaluatedCityRow[] = cities.map((city) => {
    const loc = buildLocationInfo(city);
    const weather = buildReplayLocalWeather(loc, spaceWeather.mode === 'g5_replay');
    const verdicts = evaluateAllDomains(loc, spaceWeather, weather);
    return {
      city,
      location: loc,
      status: verdicts[activeDomain].status,
      riskScore: verdicts[activeDomain].riskScore,
    };
  });

  if (filter === 'go') {
    return rows.filter((r) => r.status === 'GO');
  }
  if (filter === 'caution_or_nogo') {
    return rows.filter((r) => r.status !== 'GO');
  }
  if (filter === 'high_lat') {
    return rows.filter((r) => Math.abs(r.location.geomagneticLat) >= 50);
  }
  return rows;
}
