import assert from 'node:assert/strict';
import test from 'node:test';
import { computeIgrfVector } from './geomagnetic';
import { computeSectorRiskMatrix } from './riskMatrix';
import { findOptimalWindows } from './windowFinder';
import { buildProactiveAlertPayload } from './alertEngine';
import {
  buildLocationInfo,
  buildMay2024G5StormSnapshot,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from './fixtures';
import { evaluateAllDomains } from './riskEngines';
import { buildDeterministicFallbackSynthesis } from '../../../server/agent/orchestrator';
import { SwrCache } from '../../../server/cache';

const aleppo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);
const iowa = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'des-moines')!);
const oslo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'oslo')!);

test('IGRF-14 centered-dipole approximation returns realistic declination, inclination, and altitude-attenuated intensity', () => {
  const seaLevel = computeIgrfVector(aleppo.lat, aleppo.lon, 0, new Date('2026-06-01T00:00:00Z'));
  const highAlt = computeIgrfVector(aleppo.lat, aleppo.lon, 100_000, new Date('2026-06-01T00:00:00Z'));

  assert.ok(Math.abs(seaLevel.geomagneticLat - 32.62) < 0.25);
  assert.ok(seaLevel.intensityNt > 30_000 && seaLevel.intensityNt < 65_000);
  assert.ok(seaLevel.inclinationDeg > 35 && seaLevel.inclinationDeg < 75);
  assert.ok(highAlt.intensityNt < seaLevel.intensityNt, 'Field strength must decay with altitude (r^-3)');
  assert.ok(Math.abs(seaLevel.declinationDeg) < 25);
});

test('Historical Storm Replay (May 2024 G5): UAV and RTK risk scores exceed 90/100', () => {
  const g5Space = buildMay2024G5StormSnapshot(iowa);
  const g5Weather = buildReplayLocalWeather(iowa, true);

  const uav = computeSectorRiskMatrix('drone', iowa, g5Space, g5Weather);
  const rtk = computeSectorRiskMatrix('agriculture_rtk', iowa, g5Space, g5Weather);

  assert.ok(uav.riskScore >= 90, `Expected UAV G5 risk >= 90, got ${uav.riskScore}`);
  assert.equal(uav.sectorOutput.maxSafeAltitudeM, 0);
  assert.ok(rtk.riskScore >= 90, `Expected RTK G5 risk >= 90, got ${rtk.riskScore}`);
  assert.equal(rtk.sectorOutput.fixStability, 'LOSS-LIKELY');
  assert.ok((rtk.sectorOutput.estimatedDriftCm ?? 0) >= 3000);
});

test('Quiet Day G0 Replay: RTK risk score stays below 15/100 with zero false positives', () => {
  const quiet = buildQuietDayFallbackSnapshot(iowa);
  quiet.missingFeeds = [];
  const calmWeather = buildReplayLocalWeather(iowa, false);

  const rtk = computeSectorRiskMatrix('agriculture_rtk', iowa, quiet, calmWeather);
  assert.ok(rtk.riskScore < 15, `Expected quiet RTK risk < 15, got ${rtk.riskScore}`);
  assert.equal(rtk.sectorOutput.fixStability, 'RTK-FIX');

  const uav = computeSectorRiskMatrix('drone', aleppo, quiet, calmWeather);
  assert.ok(uav.riskScore < 35, `Expected quiet UAV risk < 35, got ${uav.riskScore}`);
  assert.equal(uav.sectorOutput.maxSafeAltitudeM, 120);
});

test('Risk factor weights sum strictly to 100% for all four operational sectors', () => {
  const space = buildQuietDayFallbackSnapshot(oslo);
  const weather = buildReplayLocalWeather(oslo, false);
  const sectors = ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'] as const;

  for (const sector of sectors) {
    const res = computeSectorRiskMatrix(sector, oslo, space, weather);
    const totalWeight = res.riskFactors.reduce((sum, f) => sum + f.weightPct, 0);
    assert.equal(totalWeight, 100, `Weights for ${sector} must sum to 100%, got ${totalWeight}`);
  }
});

test('Optimal Window Finder returns up to 3 non-overlapping ranked windows within 72h', () => {
  const space = buildMay2024G5StormSnapshot(aleppo);
  const weather = buildReplayLocalWeather(aleppo, true);
  const result = findOptimalWindows('drone', aleppo, space, weather, 72);

  assert.equal(result.windows.length, 3);
  assert.equal(result.windows[0].rank, 1);
  assert.ok(result.windows[0].avgRiskScore <= result.windows[1].avgRiskScore);
  assert.ok(result.windows[1].avgRiskScore <= result.windows[2].avgRiskScore);
  assert.ok(result.timeline.some((s) => s.isOptimal));
});

test('Proactive CME Alert Engine generates critical alert on G5 storm and nominal info on G0', () => {
  const g5Alert = buildProactiveAlertPayload(aleppo, buildMay2024G5StormSnapshot(aleppo));
  assert.equal(g5Alert.severity, 'critical');
  assert.equal(g5Alert.triggerSource, 'NOAA_KP_STORM');
  assert.ok(g5Alert.telegramText.includes('GEOMAG_STORM_G5'));
  assert.equal(g5Alert.webhookJson.service, 'HelioShield-AI');

  const quietAlert = buildProactiveAlertPayload(aleppo, buildQuietDayFallbackSnapshot(aleppo));
  assert.equal(quietAlert.severity, 'info');
  assert.equal(quietAlert.triggerSource, 'NOMINAL');
});

test('Chaos & SLA Test: Circuit breaker trips after 5 failures and deterministic fallback runs <150ms', () => {
  const cache = new SwrCache(50);
  cache.set('noaa:test', { kp: 2.3 }, 1000);
  assert.ok(cache.getFresh('noaa:test'));

  for (let i = 0; i < 5; i++) {
    cache.recordFailure('noaaSwpc', '503 Service Unavailable', 120);
  }
  assert.equal(cache.isCircuitOpen('noaaSwpc'), true);

  const startedAt = performance.now();
  const space = buildMay2024G5StormSnapshot(aleppo);
  const weather = buildReplayLocalWeather(aleppo, true);
  const verdicts = evaluateAllDomains(aleppo, space, weather);
  const windows = findOptimalWindows('drone', aleppo, space, weather, 72);
  const fallback = buildDeterministicFallbackSynthesis({
    language: 'ar',
    location: aleppo,
    verdict: verdicts.drone,
    spaceWeather: space,
    localWeather: weather,
  });
  const elapsedMs = performance.now() - startedAt;

  assert.equal(fallback.source, 'deterministic_fallback');
  assert.ok(windows.windows.length === 3);
  assert.ok(elapsedMs < 150, `Physics + fallback exceeded 150ms SLA: ${elapsedMs.toFixed(2)}ms`);
});
