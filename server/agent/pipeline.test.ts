import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SwrCache,
  normalizeFaultInject,
  isFaultActiveForSource,
} from '../cache';
import { StateStore } from '../db/store';
import { runMultiAgentPipeline } from './orchestrator';
import { runWatchdogSweep } from './watchdog';
import type { TelemetryFetchers } from './telemetryAgent';
import {
  buildLocationInfo,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from '../../src/lib/physics/fixtures';

const aleppo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);
const iowa = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'des-moines')!);

function makeQuietFetchers(opts?: { noaaFailed?: boolean; weatherFailed?: boolean }): TelemetryFetchers {
  return {
    fetchNoaa: async (_lat, _lon) => {
      if (opts?.noaaFailed) {
        return {
          observedKp: null,
          kpMax24h: null,
          kpMax72hForecast: null,
          gScale: null,
          rScale: null,
          sScale: null,
          xrayFluxWm2: null,
          xrayClass: 'UNAVAILABLE',
          protonFluxPfu: null,
          solarWindSpeedKms: null,
          solarWindDensityCm3: null,
          bzGsmNt: null,
          bzMin3hNt: null,
          btNt: null,
          southwardBzAlert: false,
          ovationProbLocal: null,
          kpSeries: [],
          solarWindSeries: [],
          activeAlerts: [],
          freshness: {} as Record<string, string>,
          missingFeeds: ['noaa_kp'],
          latencyMs: 3.2,
          cacheHit: false,
          stale: true,
          failed: true,
        };
      }
      const q = buildQuietDayFallbackSnapshot(aleppo);
      return {
        observedKp: q.observedKp,
        kpMax24h: q.kpMax24h,
        kpMax72hForecast: q.kpMax72hForecast,
        gScale: q.gScale,
        rScale: q.rScale,
        sScale: q.sScale,
        xrayFluxWm2: q.xrayFluxWm2,
        xrayClass: q.xrayClass,
        protonFluxPfu: q.protonFluxPfu,
        solarWindSpeedKms: q.solarWindSpeedKms,
        solarWindDensityCm3: q.solarWindDensityCm3,
        bzGsmNt: q.bzGsmNt,
        bzMin3hNt: q.bzMin3hNt,
        btNt: q.btNt,
        southwardBzAlert: false,
        ovationProbLocal: 5,
        kpSeries: q.kpSeries,
        solarWindSeries: q.solarWindSeries,
        activeAlerts: [],
        freshness: { noaa_kp: new Date().toISOString() },
        missingFeeds: [],
        latencyMs: 4.1,
        cacheHit: true,
        stale: false,
        failed: false,
      };
    },
    fetchDonki: async () => ({
      flares: [],
      cmes: [],
      freshness: { nasa_donki_flr: new Date().toISOString() },
      missingFeeds: [],
      latencyMs: 2.5,
      cacheHit: true,
      stale: false,
      failed: false,
    }),
    fetchWeather: async (loc) => {
      if (opts?.weatherFailed) {
        return {
          snapshot: {
            cloudCoverPct: 50,
            windSpeedMs: 0,
            windGustsMs: 0,
            precipitationMm: 0,
            visibilityM: 0,
            isDay: true,
            solarElevationDeg: 25,
            twilightState: 'day',
            temperatureC: null,
            fetchedAtUtc: new Date().toISOString(),
            source: 'unavailable',
          },
          latencyMs: 1.8,
          cacheHit: false,
          stale: true,
          failed: true,
        };
      }
      return {
        snapshot: buildReplayLocalWeather(loc, false),
        latencyMs: 1.4,
        cacheHit: true,
        stale: false,
        failed: false,
      };
    },
  };
}

test('Per-source circuit breakers isolate failures and report zero fake uptime %', () => {
  const cache = new SwrCache(50, { circuitThreshold: 5, circuitOpenMs: 60_000 });
  const initialSnap = cache.getResilienceSnapshot(0);

  // Zero fabricated availability %
  assert.equal('overallAvailabilityPct' in initialSnap, false);
  assert.equal(initialSnap.cacheHitRatePct, null);
  assert.equal(initialSnap.healthyFeedCount, 4);
  assert.equal(initialSnap.totalFeedCount, 4);

  // Trip ONLY noaaSwpc
  for (let i = 0; i < 5; i++) {
    cache.recordFailure('noaaSwpc', '503', 80);
  }
  assert.equal(cache.isCircuitOpen('noaaSwpc'), true);
  assert.equal(cache.isCircuitOpen('nasaDonki'), false);
  assert.equal(cache.isCircuitOpen('openMeteo'), false);
  assert.equal(cache.isCircuitOpen('gemini'), false);

  cache.recordSuccess('nasaDonki', 0.2, true, false);
  const afterSnap = cache.getResilienceSnapshot(1.2);
  assert.equal(afterSnap.healthyFeedCount, 3);
  assert.equal(afterSnap.totalRequests, 6);
  assert.equal(afterSnap.cacheHitRatePct, Number(((1 / 6) * 100).toFixed(1)));
});

test('Request-scoped fault injection normalizes modes cleanly per source', () => {
  assert.equal(normalizeFaultInject('noaa_timeout'), 'noaa_fail');
  assert.equal(normalizeFaultInject('gemini_error'), 'gemini_fail');
  assert.equal(normalizeFaultInject('bogus'), 'none');
  assert.equal(isFaultActiveForSource('noaa_fail', 'noaaSwpc'), true);
  assert.equal(isFaultActiveForSource('noaa_fail', 'nasaDonki'), false);
  assert.equal(isFaultActiveForSource('all_fail', 'gemini'), true);
});

test('Fail-safe policy: NOAA outage forces DEGRADED verdict and DEGRADED_HOLD fleet action (never GO)', async () => {
  const store = new StateStore(':memory:');
  const { report, auditRunId } = await runMultiAgentPipeline({
    query: 'Drone survey in Aleppo',
    location: aleppo,
    primaryDomain: 'drone',
    language: 'en',
    useAi: false,
    faultInject: 'noaa_fail',
    store,
    fetchers: makeQuietFetchers({ noaaFailed: true }),
  });

  assert.equal(report.verdict.status, 'DEGRADED');
  assert.equal(report.verdict.confidence, 'LOW');
  assert.equal(Object.isFrozen(report.verdict), true);
  assert.equal(report.fleetAction?.actionType, 'DEGRADED_HOLD');
  assert.equal(report.staleData, true);
  assert.ok(auditRunId.startsWith('run-'));
  assert.equal(store.listAuditRuns(10).length, 1);
  // Ensure trace contains all 4 agents in order
  const agents = new Set((report.trace ?? []).map((s) => s.agent));
  assert.ok(agents.has('TelemetryAgent'));
  assert.ok(agents.has('PhysicsGuardrailAgent'));
  assert.ok(agents.has('MitigationPlannerAgent'));
  assert.ok(agents.has('FleetActionAgent'));
});

test('Fail-safe policy: Local weather failure downgrades drone GO verdict to CAUTION', async () => {
  const store = new StateStore(':memory:');
  const { report } = await runMultiAgentPipeline({
    query: 'Drone flight in Aleppo',
    location: aleppo,
    primaryDomain: 'drone',
    language: 'en',
    useAi: false,
    store,
    fetchers: makeQuietFetchers({ weatherFailed: true }),
  });

  assert.equal(report.verdict.status, 'CAUTION');
  assert.equal(report.verdict.confidence, 'MEDIUM');
  assert.equal(report.fleetAction?.actionType, 'HOLD');
});

test('4-agent pipeline emits RTL/RTK_SUSPEND executable payloads during May 2024 G5 storm replay', async () => {
  const store = new StateStore(':memory:');

  const droneRes = await runMultiAgentPipeline({
    query: 'Survey drone',
    location: aleppo,
    primaryDomain: 'drone',
    language: 'en',
    replayG5: true,
    useAi: true,
    faultInject: 'gemini_fail',
    store,
  });
  assert.equal(droneRes.report.verdict.status, 'NO_GO');
  assert.equal(droneRes.report.fleetAction?.actionType, 'RTL');
  assert.equal(droneRes.report.aiSynthesis?.source, 'deterministic_fallback');

  const rtkRes = await runMultiAgentPipeline({
    query: 'RTK tractor',
    location: iowa,
    primaryDomain: 'agriculture_rtk',
    language: 'en',
    replayG5: true,
    useAi: false,
    store,
  });
  assert.equal(rtkRes.report.verdict.status, 'NO_GO');
  assert.equal(rtkRes.report.fleetAction?.actionType, 'RTK_SUSPEND');
});

test('Autonomous watchdog sweep detects GO -> NO_GO transition and logs event in StateStore', async () => {
  const store = new StateStore(':memory:');
  const mission = store.createMission({
    name: 'Iowa North Field RTK',
    location: iowa,
    sector: 'agriculture_rtk',
    alertThreshold: 50,
    initialStatus: 'GO',
    initialRiskScore: 8,
  });

  const sweep = await runWatchdogSweep({
    store,
    replayG5: true,
  });

  assert.equal(sweep.evaluatedCount, 1);
  assert.equal(sweep.transitionsCount, 1);
  assert.equal(sweep.transitions[0].previousStatus, 'GO');
  assert.equal(sweep.transitions[0].nextStatus, 'NO_GO');
  assert.equal(sweep.transitions[0].fleetAction.actionType, 'RTK_SUSPEND');
  assert.equal(store.getMission(mission.id)?.lastStatus, 'NO_GO');
  assert.equal(store.listWatchdogEvents(10).length, 1);
});
