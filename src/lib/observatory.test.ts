import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSandboxSpaceWeatherSnapshot,
  DEFAULT_SANDBOX_PARAMS,
  estimateL1ArrivalMinutes,
  estimateMagnetopauseRe,
  evaluateAndFilterCities,
  SANDBOX_PRESETS,
} from './observatory';
import { buildLocationInfo, REFERENCE_CITIES } from './physics/fixtures';
import { evaluateAllDomains } from './physics/riskEngines';
import { buildReplayLocalWeather } from './physics/fixtures';

test('estimateL1ArrivalMinutes computes realistic solar wind propagation times', () => {
  // 1,500,000 km / 500 km/s = 3000s = 50 minutes
  assert.equal(estimateL1ArrivalMinutes(500), 50);
  // 1,500,000 km / 1000 km/s = 1500s = 25 minutes
  assert.equal(estimateL1ArrivalMinutes(1000), 25);
  assert.equal(estimateL1ArrivalMinutes(null), null);
});

test('estimateMagnetopauseRe compresses inward under fast wind and southward Bz', () => {
  const quiet = estimateMagnetopauseRe(350, 2, 1.5);
  const storm = estimateMagnetopauseRe(880, -38, 9.0);
  assert.ok(quiet > 9.5, `Expected quiet standoff > 9.5 Re, got ${quiet}`);
  assert.ok(storm < 6.6, `Expected extreme storm standoff inside GEO (<6.6 Re), got ${storm}`);
});

test('buildSandboxSpaceWeatherSnapshot flips deterministic verdicts cleanly across presets', () => {
  const iowa = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'des-moines')!);
  const localWeather = buildReplayLocalWeather(iowa, false);

  const quietSnap = buildSandboxSpaceWeatherSnapshot(iowa, SANDBOX_PRESETS[0].params);
  const quietVerdicts = evaluateAllDomains(iowa, quietSnap, localWeather);
  assert.equal(quietVerdicts.drone.status, 'GO');
  assert.equal(quietVerdicts.agriculture_rtk.status, 'GO');

  const g5Snap = buildSandboxSpaceWeatherSnapshot(iowa, SANDBOX_PRESETS[3].params);
  const g5Verdicts = evaluateAllDomains(iowa, g5Snap, localWeather);
  assert.equal(g5Verdicts.drone.status, 'NO_GO');
  assert.equal(g5Verdicts.agriculture_rtk.status, 'NO_GO');
  assert.equal(g5Snap.gScale, 5);
  assert.equal(g5Snap.southwardBzAlert, true);
});

test('evaluateAndFilterCities returns live verdicts and filters high-latitude cities accurately', () => {
  const oslo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'oslo')!);
  const snap = buildSandboxSpaceWeatherSnapshot(oslo, DEFAULT_SANDBOX_PARAMS);

  const all = evaluateAndFilterCities(REFERENCE_CITIES, snap, 'drone', 'all');
  assert.equal(all.length, REFERENCE_CITIES.length);

  const highLat = evaluateAndFilterCities(REFERENCE_CITIES, snap, 'drone', 'high_lat');
  assert.ok(highLat.length > 0 && highLat.length < all.length);
  assert.ok(highLat.every((r) => Math.abs(r.location.geomagneticLat) >= 50));

  const goOnly = evaluateAndFilterCities(REFERENCE_CITIES, snap, 'drone', 'go');
  assert.ok(goOnly.every((r) => r.status === 'GO'));
});
