import { resilientFetchJson, sharedCache } from '../cache';
import type {
  FaultInjectMode,
  KpDataPoint,
  SolarWindSample,
  SpaceWeatherAlert,
} from '../../src/lib/types';
import {
  computeSouthwardBzAlert,
  kpToGScale,
  lookupOvationProbability,
  protonFluxToSScale,
  xrayFluxToClassLabel,
  xrayFluxToRScale,
} from '../../src/lib/physics/geomagnetic';

const BASE = 'https://services.swpc.noaa.gov';

const TTL = {
  SCALES: 5 * 60 * 1000,
  KP_OBS: 5 * 60 * 1000,
  KP_FORECAST: 15 * 60 * 1000,
  RTSW: 3 * 60 * 1000,
  GOES_XRAY: 3 * 60 * 1000,
  GOES_PROTON: 5 * 60 * 1000,
  OVATION: 15 * 60 * 1000,
  ALERTS: 5 * 60 * 1000,
};

function parseNumeric(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export interface NoaaTelemetryResult {
  observedKp: number | null;
  kpMax24h: number | null;
  kpMax72hForecast: number | null;
  gScale: number | null;
  rScale: number | null;
  sScale: number | null;
  xrayFluxWm2: number | null;
  xrayClass: string;
  protonFluxPfu: number | null;
  solarWindSpeedKms: number | null;
  solarWindDensityCm3: number | null;
  bzGsmNt: number | null;
  bzMin3hNt: number | null;
  btNt: number | null;
  southwardBzAlert: boolean;
  ovationProbLocal: number | null;
  kpSeries: KpDataPoint[];
  solarWindSeries: SolarWindSample[];
  activeAlerts: SpaceWeatherAlert[];
  freshness: Record<string, string>;
  missingFeeds: string[];
  latencyMs: number;
  cacheHit: boolean;
  stale: boolean;
  failed: boolean;
}

export async function fetchNoaaSwpcSnapshot(
  lat: number,
  lon: number,
  opts?: { faultInject?: FaultInjectMode }
): Promise<NoaaTelemetryResult> {
  const startedAt = performance.now();
  const faultInject = opts?.faultInject ?? 'none';

  const fetchNoaa = <T,>(
    cacheKey: string,
    url: string,
    ttlMs: number,
    timeoutMs = 7500
  ) =>
    resilientFetchJson<T>({
      sourceId: 'noaaSwpc',
      cacheKey,
      url,
      ttlMs,
      timeoutMs,
      maxRetries: 1,
      faultInject,
      cache: sharedCache,
    });

  const [
    scalesRes,
    kpObsRes,
    kpFcstRes,
    windRes,
    magRes,
    xrayRes,
    protonRes,
    ovationRes,
    alertsRes,
  ] = await Promise.all([
    fetchNoaa<Record<string, Record<string, { Scale?: string | number }>>>(
      'noaa:scales',
      `${BASE}/products/noaa-scales.json`,
      TTL.SCALES
    ),
    fetchNoaa<unknown[]>(
      'noaa:kp_obs',
      `${BASE}/products/noaa-planetary-k-index.json`,
      TTL.KP_OBS
    ),
    fetchNoaa<unknown[]>(
      'noaa:kp_forecast',
      `${BASE}/products/noaa-planetary-k-index-forecast.json`,
      TTL.KP_FORECAST
    ),
    fetchNoaa<Record<string, unknown>[]>(
      'noaa:rtsw_wind',
      `${BASE}/json/rtsw/rtsw_wind_1m.json`,
      TTL.RTSW
    ).then((r) =>
      r ??
      fetchNoaa<unknown[]>(
        'noaa:plasma_fallback',
        `${BASE}/products/solar-wind/plasma-1-day.json`,
        TTL.RTSW
      )
    ),
    fetchNoaa<Record<string, unknown>[]>(
      'noaa:rtsw_mag',
      `${BASE}/json/rtsw/rtsw_mag_1m.json`,
      TTL.RTSW
    ).then((r) =>
      r ??
      fetchNoaa<unknown[]>(
        'noaa:mag_fallback',
        `${BASE}/products/solar-wind/mag-1-day.json`,
        TTL.RTSW
      )
    ),
    fetchNoaa<Array<{ energy?: string; flux?: number; time_tag?: string }>>(
      'noaa:goes_xray',
      `${BASE}/json/goes/primary/xrays-1-day.json`,
      TTL.GOES_XRAY
    ),
    fetchNoaa<Array<{ energy?: string; flux?: number; time_tag?: string }>>(
      'noaa:goes_proton',
      `${BASE}/json/goes/primary/integral-protons-1-day.json`,
      TTL.GOES_PROTON
    ),
    fetchNoaa<{ coordinates?: [number, number, number][] }>(
      'noaa:ovation',
      `${BASE}/json/ovation_aurora_latest.json`,
      TTL.OVATION,
      10000
    ),
    fetchNoaa<Array<{ product_id?: string; issue_datetime?: string; message?: string }>>(
      'noaa:alerts',
      `${BASE}/products/alerts.json`,
      TTL.ALERTS
    ),
  ]);

  const allResults = [
    scalesRes,
    kpObsRes,
    kpFcstRes,
    windRes,
    magRes,
    xrayRes,
    protonRes,
    ovationRes,
    alertsRes,
  ].filter(Boolean);

  const anyStale = allResults.some((r) => r!.stale);
  const cacheHit = allResults.length > 0 && allResults.every((r) => r!.cacheHit);

  const freshness: Record<string, string> = {};
  const missingFeeds: string[] = [];

  // 1. Parse Observed Kp + sort chronologically before taking latest 8 points
  const kpSeries: KpDataPoint[] = [];
  let observedKp: number | null = null;
  let kpMax24h: number | null = null;
  let kpMax72hForecast: number | null = null;

  if (kpObsRes?.data && Array.isArray(kpObsRes.data)) {
    freshness.noaa_kp = kpObsRes.fetchedAtUtc;
    const parsedObs: Array<{ fullTime: string; kp: number }> = [];
    for (const row of kpObsRes.data) {
      let timeTag = '';
      let kpVal: number | null = null;
      if (Array.isArray(row)) {
        if (row[0] === 'time_tag') continue;
        timeTag = String(row[0] ?? '');
        kpVal = parseNumeric(row[1]);
      } else if (row && typeof row === 'object') {
        const obj = row as Record<string, unknown>;
        timeTag = String(obj.time_tag ?? '');
        kpVal = parseNumeric(obj.Kp ?? obj.kp_index ?? obj.kp);
      }
      if (kpVal !== null && timeTag) {
        parsedObs.push({ fullTime: timeTag, kp: kpVal });
      }
    }
    parsedObs.sort((a, b) => a.fullTime.localeCompare(b.fullTime));
    const recentObs = parsedObs.slice(-8);
    for (const item of recentObs) {
      kpSeries.push({
        timeTag: item.fullTime.slice(5, 16),
        kp: Number(item.kp.toFixed(2)),
        observed: 'observed',
        noaaScale: kpToGScale(item.kp) > 0 ? `G${kpToGScale(item.kp)}` : null,
      });
    }
    if (recentObs.length > 0) {
      observedKp = recentObs[recentObs.length - 1].kp;
      kpMax24h = Math.max(...recentObs.map((r) => r.kp));
    }
  } else {
    missingFeeds.push('noaa_kp');
  }

  if (kpFcstRes?.data && Array.isArray(kpFcstRes.data)) {
    freshness.noaa_kp_forecast = kpFcstRes.fetchedAtUtc;
    const predictedKps: Array<{ fullTime: string; kp: number; status: string; scale: string | null }> = [];
    for (const row of kpFcstRes.data) {
      let timeTag = '';
      let kpVal: number | null = null;
      let statusStr = '';
      let scale: string | null = null;
      if (Array.isArray(row)) {
        if (row[0] === 'time_tag') continue;
        timeTag = String(row[0] ?? '');
        kpVal = parseNumeric(row[1]);
        statusStr = String(row[2] ?? 'predicted').toLowerCase();
        scale = row[3] ? String(row[3]) : null;
      } else if (row && typeof row === 'object') {
        const obj = row as Record<string, unknown>;
        timeTag = String(obj.time_tag ?? '');
        kpVal = parseNumeric(obj.kp ?? obj.Kp);
        statusStr = String(obj.observed ?? 'predicted').toLowerCase();
        scale = obj.noaa_scale ? String(obj.noaa_scale) : null;
      }
      if (kpVal !== null && statusStr !== 'observed') {
        predictedKps.push({ fullTime: timeTag, kp: kpVal, status: statusStr, scale });
      }
    }
    predictedKps.sort((a, b) => a.fullTime.localeCompare(b.fullTime));
    for (const item of predictedKps.slice(0, 12)) {
      kpSeries.push({
        timeTag: item.fullTime.slice(5, 16),
        kp: Number(item.kp.toFixed(2)),
        observed: item.status === 'estimated' ? 'estimated' : 'predicted',
        noaaScale: item.scale,
      });
    }
    if (predictedKps.length > 0) {
      kpMax72hForecast = Math.max(...predictedKps.map((p) => p.kp));
    }
  } else {
    missingFeeds.push('noaa_kp_forecast');
  }

  // 2. Solar Wind (L1 RTSW plasma + mag)
  let solarWindSpeedKms: number | null = null;
  let solarWindDensityCm3: number | null = null;
  let bzGsmNt: number | null = null;
  let bzMin3hNt: number | null = null;
  let btNt: number | null = null;

  const windSamples: { timeTag: string; speed: number | null; density: number | null }[] = [];
  if (windRes?.data && Array.isArray(windRes.data)) {
    freshness.noaa_rtsw_wind = windRes.fetchedAtUtc;
    const raw = windRes.data as unknown[];
    const tail = raw.slice(-180);
    for (const item of tail) {
      if (Array.isArray(item)) {
        if (item[0] === 'time_tag') continue;
        const density = parseNumeric(item[1]);
        const speed = parseNumeric(item[2]);
        if (speed !== null) {
          windSamples.push({ timeTag: String(item[0]).slice(11, 16), speed, density });
        }
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const speed = parseNumeric(obj.proton_speed ?? obj.speed);
        const density = parseNumeric(obj.proton_density ?? obj.density);
        if (speed !== null) {
          windSamples.push({
            timeTag: String(obj.time_tag ?? '').slice(11, 16),
            speed,
            density,
          });
        }
      }
    }
    if (windSamples.length > 0) {
      const latest = windSamples[windSamples.length - 1];
      solarWindSpeedKms = Number(latest.speed!.toFixed(0));
      solarWindDensityCm3 = latest.density != null ? Number(latest.density.toFixed(1)) : null;
    }
  } else {
    missingFeeds.push('noaa_rtsw_wind');
  }

  const magSamples: { timeTag: string; bz: number | null; bt: number | null }[] = [];
  if (magRes?.data && Array.isArray(magRes.data)) {
    freshness.noaa_rtsw_mag = magRes.fetchedAtUtc;
    const raw = magRes.data as unknown[];
    const tail = raw.slice(-180);
    for (const item of tail) {
      if (Array.isArray(item)) {
        if (item[0] === 'time_tag') continue;
        const bz = parseNumeric(item[3]);
        const bt = parseNumeric(item[6]);
        if (bz !== null) {
          magSamples.push({ timeTag: String(item[0]).slice(11, 16), bz, bt });
        }
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const bz = parseNumeric(obj.bz_gsm ?? obj.bz);
        const bt = parseNumeric(obj.bt);
        if (bz !== null) {
          magSamples.push({
            timeTag: String(obj.time_tag ?? '').slice(11, 16),
            bz,
            bt,
          });
        }
      }
    }
    if (magSamples.length > 0) {
      const latest = magSamples[magSamples.length - 1];
      bzGsmNt = Number(latest.bz!.toFixed(1));
      btNt = latest.bt != null ? Number(latest.bt.toFixed(1)) : null;
      bzMin3hNt = Number(
        Math.min(...magSamples.map((s) => s.bz!).filter(Number.isFinite)).toFixed(1)
      );
    }
  } else {
    missingFeeds.push('noaa_rtsw_mag');
  }

  const solarWindSeries: SolarWindSample[] = [];
  const sampleCount = 12;
  const maxLen = Math.max(windSamples.length, magSamples.length);
  if (maxLen > 0) {
    for (let i = 0; i < sampleCount; i++) {
      const wIdx = Math.min(
        windSamples.length - 1,
        Math.floor((i / Math.max(1, sampleCount - 1)) * (windSamples.length - 1))
      );
      const mIdx = Math.min(
        magSamples.length - 1,
        Math.floor((i / Math.max(1, sampleCount - 1)) * (magSamples.length - 1))
      );
      const w = windSamples[wIdx];
      const m = magSamples[mIdx];
      if (w || m) {
        solarWindSeries.push({
          timeTag: w?.timeTag || m?.timeTag || '',
          speedKms: w?.speed != null ? Number(w.speed.toFixed(0)) : null,
          densityCm3: w?.density != null ? Number(w.density.toFixed(1)) : null,
          bzGsmNt: m?.bz != null ? Number(m.bz.toFixed(1)) : null,
          btNt: m?.bt != null ? Number(m.bt.toFixed(1)) : null,
        });
      }
    }
  }

  // 3. GOES X-Ray Flux
  let xrayFluxWm2: number | null = null;
  if (xrayRes?.data && Array.isArray(xrayRes.data)) {
    freshness.noaa_goes_xray = xrayRes.fetchedAtUtc;
    const longChannel = xrayRes.data.filter(
      (d) => d.energy === '0.1-0.8nm' && typeof d.flux === 'number'
    );
    if (longChannel.length > 0) {
      xrayFluxWm2 = longChannel[longChannel.length - 1].flux ?? null;
    }
  } else {
    missingFeeds.push('noaa_goes_xray');
  }

  // 4. GOES Integral Protons
  let protonFluxPfu: number | null = null;
  if (protonRes?.data && Array.isArray(protonRes.data)) {
    freshness.noaa_goes_proton = protonRes.fetchedAtUtc;
    const ch10 = protonRes.data.filter(
      (d) => d.energy === '>=10 MeV' && typeof d.flux === 'number'
    );
    if (ch10.length > 0) {
      protonFluxPfu = Number((ch10[ch10.length - 1].flux ?? 0).toFixed(2));
    }
  } else {
    missingFeeds.push('noaa_goes_proton');
  }

  // 5. NOAA Scales
  let gScale = observedKp != null ? kpToGScale(observedKp) : null;
  let rScale = xrayFluxToRScale(xrayFluxWm2);
  let sScale = protonFluxToSScale(protonFluxPfu);

  if (scalesRes?.data && scalesRes.data['0']) {
    freshness.noaa_scales = scalesRes.fetchedAtUtc;
    const current = scalesRes.data['0'];
    const gFromApi = parseNumeric(current.G?.Scale);
    const rFromApi = parseNumeric(current.R?.Scale);
    const sFromApi = parseNumeric(current.S?.Scale);
    if (gFromApi !== null) gScale = Math.max(gScale ?? 0, gFromApi);
    if (rFromApi !== null) rScale = Math.max(rScale, rFromApi);
    if (sFromApi !== null) sScale = Math.max(sScale, sFromApi);
  } else {
    missingFeeds.push('noaa_scales');
  }

  // 6. OVATION Local Aurora Grid Lookup
  let ovationProbLocal: number | null = null;
  if (ovationRes?.data?.coordinates) {
    freshness.noaa_ovation = ovationRes.fetchedAtUtc;
    ovationProbLocal = lookupOvationProbability(ovationRes.data.coordinates, lat, lon);
  } else {
    missingFeeds.push('noaa_ovation');
  }

  // 7. Active Alerts
  const activeAlerts: SpaceWeatherAlert[] = [];
  if (alertsRes?.data && Array.isArray(alertsRes.data)) {
    freshness.noaa_alerts = alertsRes.fetchedAtUtc;
    for (const a of alertsRes.data.slice(0, 4)) {
      if (a.message) {
        activeAlerts.push({
          productId: String(a.product_id ?? 'ALERT'),
          issueDatetime: String(a.issue_datetime ?? ''),
          message: String(a.message).slice(0, 320),
        });
      }
    }
  }

  const southwardBzAlert = computeSouthwardBzAlert(bzGsmNt, bzMin3hNt, solarWindSpeedKms);
  const failed = observedKp === null && allResults.length === 0;

  return {
    observedKp,
    kpMax24h,
    kpMax72hForecast,
    gScale,
    rScale,
    sScale,
    xrayFluxWm2,
    xrayClass: xrayFluxToClassLabel(xrayFluxWm2),
    protonFluxPfu,
    solarWindSpeedKms,
    solarWindDensityCm3,
    bzGsmNt,
    bzMin3hNt,
    btNt,
    southwardBzAlert,
    ovationProbLocal,
    kpSeries,
    solarWindSeries,
    activeAlerts,
    freshness,
    missingFeeds,
    latencyMs: Number((performance.now() - startedAt).toFixed(2)),
    cacheHit,
    stale: anyStale,
    failed,
  };
}
