import { resilientFetchJson, sharedCache } from '../cache';
import type {
  FaultInjectMode,
  HourlyWeatherPoint,
  Language,
  LocalWeatherSnapshot,
  LocationInfo,
} from '../../src/lib/types';
import {
  classifyTwilight,
  computeGeomagneticLatitude,
  computeMinKpForAurora,
  computeSolarElevationDeg,
} from '../../src/lib/physics/geomagnetic';
import { buildLocationInfo, REFERENCE_CITIES } from '../../src/lib/physics/fixtures';

const GEOCODE_TTL_MS = 24 * 60 * 60 * 1000;
const WEATHER_TTL_MS = 15 * 60 * 1000;

interface OpenMeteoGeoResult {
  results?: Array<{
    name: string;
    country?: string;
    latitude: number;
    longitude: number;
    elevation?: number;
    timezone?: string;
  }>;
}

interface OpenMeteoWeatherResponse {
  current?: {
    cloud_cover?: number;
    wind_speed_10m?: number;
    wind_gusts_10m?: number;
    precipitation?: number;
    is_day?: number;
    temperature_2m?: number;
  };
  hourly?: {
    time?: string[];
    cloud_cover?: number[];
    wind_speed_10m?: number[];
    wind_gusts_10m?: number[];
    precipitation?: number[];
    visibility?: number[];
  };
}

export async function geocodeLocation(
  query: string,
  language: Language = 'en',
  opts?: { faultInject?: FaultInjectMode }
): Promise<LocationInfo[]> {
  const clean = query.trim().slice(0, 80);
  if (!clean) return [];

  // Instant match against reference cities first (reliable Arabic & English aliases)
  const lower = clean.toLowerCase();
  const refMatches = REFERENCE_CITIES.filter(
    (c) =>
      c.name.toLowerCase().includes(lower) ||
      c.nameAr.includes(clean) ||
      c.id === lower
  ).map(buildLocationInfo);

  const cacheKey = `geo:${language}:${lower}`;
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    clean
  )}&count=5&language=${language}&format=json`;

  const res = await resilientFetchJson<OpenMeteoGeoResult>({
    sourceId: 'openMeteo',
    cacheKey,
    url,
    ttlMs: GEOCODE_TTL_MS,
    timeoutMs: 7000,
    maxRetries: 1,
    faultInject: opts?.faultInject ?? 'none',
    cache: sharedCache,
  });

  if (!res) {
    return refMatches;
  }

  const mapped: LocationInfo[] = (res.data.results ?? []).map((r) => {
    const magLat = computeGeomagneticLatitude(r.latitude, r.longitude);
    return {
      name: r.name,
      country: r.country ?? '',
      lat: Number(r.latitude.toFixed(4)),
      lon: Number(r.longitude.toFixed(4)),
      elevationM: Math.round(r.elevation ?? 0),
      geomagneticLat: magLat,
      minKpAurora: computeMinKpForAurora(magLat),
      timezone: r.timezone,
    };
  });

  return mapped.length > 0 ? mapped : refMatches;
}

export interface LocalWeatherResult {
  snapshot: LocalWeatherSnapshot;
  latencyMs: number;
  cacheHit: boolean;
  stale: boolean;
  failed: boolean;
}

export async function fetchLocalWeather(
  location: LocationInfo,
  opts?: { faultInject?: FaultInjectMode }
): Promise<LocalWeatherResult> {
  const startedAt = performance.now();
  const now = new Date();
  const solarElevationDeg = computeSolarElevationDeg(location.lat, location.lon, now);
  const twilightState = classifyTwilight(solarElevationDeg);

  const latKey = location.lat.toFixed(2);
  const lonKey = location.lon.toFixed(2);
  const cacheKey = `weather:${latKey}:${lonKey}`;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
    String(location.lat)
  )}&longitude=${encodeURIComponent(
    String(location.lon)
  )}&current=cloud_cover,wind_speed_10m,wind_gusts_10m,precipitation,is_day,temperature_2m&hourly=cloud_cover,wind_speed_10m,wind_gusts_10m,precipitation,visibility&wind_speed_unit=ms&forecast_days=3&timezone=UTC`;

  const res = await resilientFetchJson<OpenMeteoWeatherResponse>({
    sourceId: 'openMeteo',
    cacheKey,
    url,
    ttlMs: WEATHER_TTL_MS,
    timeoutMs: 7000,
    maxRetries: 1,
    faultInject: opts?.faultInject ?? 'none',
    cache: sharedCache,
  });

  if (!res) {
    // Fail-safe honest unavailable weather snapshot (NOT silent fake clear skies!)
    const unavailableSnapshot: LocalWeatherSnapshot = {
      cloudCoverPct: 50,
      windSpeedMs: 0,
      windGustsMs: 0,
      precipitationMm: 0,
      visibilityM: 0,
      isDay: solarElevationDeg > 0,
      solarElevationDeg,
      twilightState,
      temperatureC: null,
      fetchedAtUtc: now.toISOString(),
      source: 'unavailable',
    };
    return {
      snapshot: unavailableSnapshot,
      latencyMs: Number((performance.now() - startedAt).toFixed(2)),
      cacheHit: false,
      stale: true,
      failed: true,
    };
  }

  const cur = res.data.current ?? {};
  const vis = res.data.hourly?.visibility?.[0] ?? 20000;
  const times = res.data.hourly?.time ?? [];
  const cloudsArr = res.data.hourly?.cloud_cover ?? [];
  const windArr = res.data.hourly?.wind_speed_10m ?? [];
  const gustsArr = res.data.hourly?.wind_gusts_10m ?? [];
  const precipArr = res.data.hourly?.precipitation ?? [];

  const hourlyForecast: HourlyWeatherPoint[] = times.slice(0, 72).map((rawTime, idx) => {
    const normalizedUtc = rawTime.endsWith('Z') ? rawTime : `${rawTime}:00Z`;
    const windVal = windArr[idx] ?? cur.wind_speed_10m ?? 0;
    return {
      timeUtc: normalizedUtc,
      cloudCoverPct: Number((cloudsArr[idx] ?? cur.cloud_cover ?? 20).toFixed(0)),
      windSpeedMs: Number(windVal.toFixed(1)),
      windGustsMs: Number((gustsArr[idx] ?? windVal).toFixed(1)),
      precipitationMm: Number((precipArr[idx] ?? cur.precipitation ?? 0).toFixed(1)),
    };
  });

  const snapshot: LocalWeatherSnapshot = {
    cloudCoverPct: Number((cur.cloud_cover ?? 20).toFixed(0)),
    windSpeedMs: Number((cur.wind_speed_10m ?? 0).toFixed(1)),
    windGustsMs: Number((cur.wind_gusts_10m ?? cur.wind_speed_10m ?? 0).toFixed(1)),
    precipitationMm: Number((cur.precipitation ?? 0).toFixed(1)),
    visibilityM: Math.round(vis),
    isDay: typeof cur.is_day === 'number' ? cur.is_day === 1 : solarElevationDeg > 0,
    solarElevationDeg,
    twilightState,
    temperatureC: typeof cur.temperature_2m === 'number' ? Number(cur.temperature_2m.toFixed(1)) : null,
    fetchedAtUtc: res.fetchedAtUtc,
    source: 'open-meteo',
    hourlyForecast,
  };

  return {
    snapshot,
    latencyMs: res.latencyMs,
    cacheHit: res.cacheHit,
    stale: res.stale,
    failed: false,
  };
}
