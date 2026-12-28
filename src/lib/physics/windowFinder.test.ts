import assert from 'node:assert/strict';
import test from 'node:test';
import { findOptimalWindows } from './windowFinder';
import { computeSolarElevationDeg } from './geomagnetic';
import {
  buildLocationInfo,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from './fixtures';
import type { HourlyWeatherPoint, SpaceWeatherSnapshot } from '../types';

const oslo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'oslo')!);
const aleppo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);

function makeUtcTag(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

test('windowFinder: daytime Aurora check still discovers future nighttime GO windows', () => {
  // Start at solar noon in Oslo (winter midday still above horizon? Use spring equinox midday for guaranteed >25 deg daylight)
  const startDate = new Date('2026-03-21T11:00:00Z');
  const startElev = computeSolarElevationDeg(oslo.lat, oslo.lon, startDate);
  assert.ok(startElev > 20, `Expected Oslo spring midday daylight > 20°, got ${startElev}°`);

  const startMs = startDate.getTime();
  // Active storm Kp=5.5 across next 36 hours (exceeds Oslo MinKp ~3.3)
  const kpSeries: SpaceWeatherSnapshot['kpSeries'] = Array.from({ length: 12 }, (_, idx) => ({
    timeTag: makeUtcTag(startMs + idx * 3 * 3_600_000),
    kp: 5.5,
    observed: 'predicted',
    noaaScale: 'G1',
  }));

  const hourlyForecast: HourlyWeatherPoint[] = Array.from({ length: 48 }, (_, h) => ({
    timeUtc: new Date(startMs + h * 3_600_000).toISOString(),
    cloudCoverPct: 5,
    windSpeedMs: 3,
    windGustsMs: 5,
    precipitationMm: 0,
  }));

  const space = {
    ...buildQuietDayFallbackSnapshot(oslo),
    observedKp: 5.5,
    kpMax24h: 5.5,
    kpMax72hForecast: 5.5,
    bzGsmNt: -8.0,
    southwardBzAlert: true,
    kpSeries,
  };

  // Current weather is bright daylight — old bug froze solarElevationDeg across all 72h!
  const weather = {
    ...buildReplayLocalWeather(oslo, false),
    isDay: true,
    solarElevationDeg: startElev,
    twilightState: 'day' as const,
    cloudCoverPct: 5,
    hourlyForecast,
  };

  const result = findOptimalWindows('aurora', oslo, space, weather, 36, { now: startDate });

  // First slot (midday) must be NO_GO due to daylight
  assert.equal(result.timeline[0].status, 'NO_GO');
  // Future nighttime slots must flip to GO (dark + clear + Kp 5.5)
  assert.ok(
    result.timeline.some((slot) => slot.status === 'GO'),
    'Expected at least one future nighttime GO window for aurora despite daytime query'
  );
  assert.equal(result.windows[0].status, 'GO');
});

test('windowFinder: Drone avoids forecasted high-wind future slots even when current weather is calm', () => {
  const startDate = new Date('2026-06-15T06:00:00Z');
  const startMs = startDate.getTime();

  const kpSeries: SpaceWeatherSnapshot['kpSeries'] = Array.from({ length: 12 }, (_, idx) => ({
    timeTag: makeUtcTag(startMs + idx * 3 * 3_600_000),
    kp: 2.0,
    observed: 'predicted',
    noaaScale: 'G0',
  }));

  // First 12 hours (slots 0..3) have gale-force gusts (18 m/s); later hours (15..36h) are calm (3 m/s)
  const hourlyForecast: HourlyWeatherPoint[] = Array.from({ length: 48 }, (_, h) => ({
    timeUtc: new Date(startMs + h * 3_600_000).toISOString(),
    cloudCoverPct: 10,
    windSpeedMs: h < 12 ? 12 : 2,
    windGustsMs: h < 12 ? 18 : 3,
    precipitationMm: 0,
  }));

  const space = {
    ...buildQuietDayFallbackSnapshot(aleppo),
    observedKp: 2.0,
    kpMax24h: 2.0,
    kpMax72hForecast: 2.0,
    bzGsmNt: 1.5,
    southwardBzAlert: false,
    kpSeries,
  };

  // Current snapshot is calm, so without hourlyForecast slot 0..3 would look GO
  const weather = {
    ...buildReplayLocalWeather(aleppo, false),
    windSpeedMs: 2,
    windGustsMs: 3,
    precipitationMm: 0,
    hourlyForecast,
  };

  const result = findOptimalWindows('drone', aleppo, space, weather, 36, { now: startDate });

  assert.equal(result.timeline[0].status, 'NO_GO', 'Windy forecasted slot 0 must be NO_GO');
  assert.equal(result.timeline[1].status, 'NO_GO', 'Windy forecasted slot 1 must be NO_GO');
  assert.equal(result.windows[0].status, 'GO', 'Optimal Rank #1 window must pick the calm future interval');
  assert.equal(result.timeline[0].isOptimal, false, 'Windy slot 0 must NOT be selected as optimal');
});
