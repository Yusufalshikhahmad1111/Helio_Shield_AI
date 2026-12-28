import type {
  FaultInjectMode,
  LocalWeatherSnapshot,
  LocationInfo,
  SpaceWeatherSnapshot,
} from '../../src/lib/types';
import {
  buildMay2024G5StormSnapshot,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
} from '../../src/lib/physics/fixtures';
import { kpToGScale } from '../../src/lib/physics/geomagnetic';
import { isFaultActiveForSource, sharedCache } from '../cache';
import { fetchNoaaSwpcSnapshot, type NoaaTelemetryResult } from '../clients/noaaSwpc';
import { fetchNasaDonkiEvents, type DonkiResult } from '../clients/nasaDonki';
import { fetchLocalWeather, type LocalWeatherResult } from '../clients/openMeteo';
import type { ExecutionTracer } from './tracer';

export interface TelemetryBundle {
  spaceWeather: SpaceWeatherSnapshot;
  localWeather: LocalWeatherSnapshot;
  noaaFailed: boolean;
  donkiFailed: boolean;
  weatherFailed: boolean;
  staleData: boolean;
  degradedReasons: string[];
}

export interface TelemetryFetchers {
  fetchNoaa: (
    lat: number,
    lon: number,
    opts?: { faultInject?: FaultInjectMode }
  ) => Promise<NoaaTelemetryResult>;
  fetchDonki: (opts?: { faultInject?: FaultInjectMode }) => Promise<DonkiResult>;
  fetchWeather: (
    location: LocationInfo,
    opts?: { faultInject?: FaultInjectMode }
  ) => Promise<LocalWeatherResult>;
}

const DEFAULT_FETCHERS: TelemetryFetchers = {
  fetchNoaa: fetchNoaaSwpcSnapshot,
  fetchDonki: fetchNasaDonkiEvents,
  fetchWeather: fetchLocalWeather,
};

/**
 * Agent 1: TelemetryAgent
 * Performs parallel async calls to NOAA SWPC, NASA CCMC DONKI, and Open-Meteo
 * with per-source circuit breakers, request-scoped fault injection, and real latency tracing.
 */
export async function runTelemetryAgent(opts: {
  location: LocationInfo;
  replayG5: boolean;
  faultInject: FaultInjectMode;
  tracer: ExecutionTracer;
  fetchers?: TelemetryFetchers;
}): Promise<TelemetryBundle> {
  const { location, replayG5, faultInject, tracer, fetchers = DEFAULT_FETCHERS } = opts;

  if (replayG5) {
    const t0 = performance.now();
    const spaceWeather = buildMay2024G5StormSnapshot(location);
    const localWeather = buildReplayLocalWeather(location, true);
    tracer.record({
      agent: 'TelemetryAgent',
      tool: 'historical_replay:may_2024_g5',
      status: 'ok',
      latencyMs: performance.now() - t0,
      cacheHit: true,
      details: 'Loaded historical May 2024 G5 superstorm simulation fixture (Kp 9.0, Bz -38.4 nT).',
    });
    return {
      spaceWeather,
      localWeather,
      noaaFailed: false,
      donkiFailed: false,
      weatherFailed: false,
      staleData: false,
      degradedReasons: [],
    };
  }

  const [noaa, donki, weather] = await Promise.all([
    fetchers.fetchNoaa(location.lat, location.lon, { faultInject }),
    fetchers.fetchDonki({ faultInject }),
    fetchers.fetchWeather(location, { faultInject }),
  ]);

  const noaaFaulted = isFaultActiveForSource(faultInject, 'noaaSwpc');
  const donkiFaulted = isFaultActiveForSource(faultInject, 'nasaDonki');
  const weatherFaulted = isFaultActiveForSource(faultInject, 'openMeteo');

  tracer.record({
    agent: 'TelemetryAgent',
    tool: 'noaa_swpc_telemetry',
    status: noaa.failed ? 'degraded' : noaa.stale ? 'fallback' : 'ok',
    latencyMs: noaa.latencyMs,
    cacheHit: noaa.cacheHit,
    circuitState: noaaFaulted ? 'OPEN' : sharedCache.getCircuitState('noaaSwpc'),
    details: noaa.failed
      ? noaaFaulted
        ? 'NOAA SWPC fault injected for this request — live space-weather data unavailable.'
        : 'NOAA SWPC unreachable and no cached snapshot available.'
      : `Kp=${noaa.observedKp?.toFixed(1) ?? 'N/A'}, Bz=${noaa.bzGsmNt ?? 'N/A'} nT${noaa.stale ? ' (stale cache)' : ''}.`,
  });

  tracer.record({
    agent: 'TelemetryAgent',
    tool: 'nasa_donki_events',
    status: donki.failed ? 'degraded' : donki.stale ? 'fallback' : 'ok',
    latencyMs: donki.latencyMs,
    cacheHit: donki.cacheHit,
    circuitState: donkiFaulted ? 'OPEN' : sharedCache.getCircuitState('nasaDonki'),
    details: donki.failed
      ? donkiFaulted
        ? 'NASA DONKI fault injected for this request — flare/CME feed unavailable.'
        : 'NASA DONKI unreachable.'
      : `FLR=${donki.flares.length}, CME=${donki.cmes.length}${donki.stale ? ' (stale cache)' : ''}.`,
  });

  tracer.record({
    agent: 'TelemetryAgent',
    tool: 'open_meteo_weather',
    status: weather.failed ? 'degraded' : weather.stale ? 'fallback' : 'ok',
    latencyMs: weather.latencyMs,
    cacheHit: weather.cacheHit,
    circuitState: weatherFaulted ? 'OPEN' : sharedCache.getCircuitState('openMeteo'),
    details: weather.failed
      ? weatherFaulted
        ? 'Open-Meteo fault injected for this request — terrestrial weather unavailable.'
        : 'Open-Meteo unreachable.'
      : `Gusts=${weather.snapshot.windGustsMs} m/s, Clouds=${weather.snapshot.cloudCoverPct}%${weather.stale ? ' (stale cache)' : ''}.`,
  });

  const degradedReasons: string[] = [];
  if (noaa.failed) degradedReasons.push('NOAA SWPC live telemetry unavailable');
  if (donki.failed) degradedReasons.push('NASA CCMC DONKI event feed unavailable');
  if (weather.failed) degradedReasons.push('Local terrestrial weather feed unavailable');
  if (!noaa.failed && noaa.stale) degradedReasons.push('Serving stale cached NOAA SWPC snapshot');

  // Construct snapshot honestly: if NOAA failed, keep placeholder numeric values solely for chart safety
  // while marking missingFeeds + noaaFailed=true so PhysicsGuardrailAgent strictly blocks any GO verdict!
  const basePlaceholder = buildQuietDayFallbackSnapshot(location);
  const allMissing = [
    ...noaa.missingFeeds,
    ...donki.missingFeeds,
    ...(weather.failed ? ['open_meteo_weather'] : []),
  ];

  const observedKp = noaa.failed ? basePlaceholder.observedKp : (noaa.observedKp ?? basePlaceholder.observedKp);
  const kpMax24h = noaa.failed ? basePlaceholder.kpMax24h : (noaa.kpMax24h ?? observedKp);
  const kpMax72hForecast = noaa.failed
    ? basePlaceholder.kpMax72hForecast
    : (noaa.kpMax72hForecast ?? kpMax24h);

  const spaceWeather: SpaceWeatherSnapshot = {
    mode: 'live',
    observedKp,
    kpMax24h,
    kpMax72hForecast,
    gScale: noaa.failed ? 0 : (noaa.gScale ?? kpToGScale(observedKp)),
    rScale: noaa.failed ? 0 : (noaa.rScale ?? 0),
    sScale: noaa.failed ? 0 : (noaa.sScale ?? 0),
    xrayFluxWm2: noaa.xrayFluxWm2,
    xrayClass: noaa.failed ? 'UNAVAILABLE' : noaa.xrayClass,
    protonFluxPfu: noaa.protonFluxPfu,
    solarWindSpeedKms: noaa.solarWindSpeedKms,
    solarWindDensityCm3: noaa.solarWindDensityCm3,
    bzGsmNt: noaa.bzGsmNt,
    bzMin3hNt: noaa.bzMin3hNt,
    btNt: noaa.btNt,
    southwardBzAlert: noaa.southwardBzAlert,
    ovationProbLocal: noaa.ovationProbLocal,
    kpSeries: noaa.kpSeries.length > 0 ? noaa.kpSeries : basePlaceholder.kpSeries,
    solarWindSeries:
      noaa.solarWindSeries.length > 0 ? noaa.solarWindSeries : basePlaceholder.solarWindSeries,
    recentFlares: donki.flares,
    recentCmes: donki.cmes,
    activeAlerts: noaa.activeAlerts,
    feedFreshnessUtc: {
      ...noaa.freshness,
      ...donki.freshness,
    },
    missingFeeds: allMissing,
    generatedAtUtc: new Date().toISOString(),
  };

  return {
    spaceWeather,
    localWeather: weather.snapshot,
    noaaFailed: noaa.failed,
    donkiFailed: donki.failed,
    weatherFailed: weather.failed,
    staleData: noaa.failed || donki.failed || weather.failed || noaa.stale || donki.stale || weather.stale,
    degradedReasons,
  };
}
