import type {
  FaultInjectMode,
  VerdictStatus,
  WatchdogSweepResult,
  WatchdogTransition,
  WebhookDeliveryReceipt,
} from '../../src/lib/types';
import type { StateStore } from '../db/store';
import { runMultiAgentPipeline } from './orchestrator';
import { dispatchFleetWebhook } from './fleetActionAgent';
import { ExecutionTracer } from './tracer';
import type { TelemetryFetchers } from './telemetryAgent';

const SEVERITY_RANK: Record<VerdictStatus, number> = {
  GO: 0,
  CAUTION: 1,
  DEGRADED: 2,
  NO_GO: 3,
};

function isStatusDowngrade(prev: VerdictStatus | null, next: VerdictStatus): boolean {
  if (!prev) return false;
  return SEVERITY_RANK[next] > SEVERITY_RANK[prev];
}

/**
 * Autonomous Watchdog Loop:
 * Re-evaluates every saved mission in the persistent StateStore through the 4-agent pipeline,
 * detects status transitions (e.g. GO -> NO_GO or GO -> DEGRADED), persists audit runs,
 * emits executable FleetActionPayloads, and dispatches outbound webhooks on downgrades.
 */
export async function runWatchdogSweep(opts: {
  store: StateStore;
  replayG5?: boolean;
  faultInject?: FaultInjectMode;
  fetchers?: TelemetryFetchers;
  webhookFetchImpl?: typeof fetch;
  webhookResolveHost?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}): Promise<WatchdogSweepResult> {
  const {
    store,
    replayG5 = false,
    faultInject = 'none',
    fetchers,
    webhookFetchImpl,
    webhookResolveHost,
  } = opts;
  const missions = store.listMissions();
  const sweepTracer = new ExecutionTracer();
  const transitions: WatchdogTransition[] = [];
  let anyStale = false;

  for (const mission of missions) {
    const previousStatus = mission.lastStatus;
    const previousRiskScore = mission.lastRiskScore;

    const { report } = await runMultiAgentPipeline({
      query: `Autonomous watchdog re-evaluation for ${mission.name}`,
      location: mission.location,
      primaryDomain: mission.sector,
      language: 'en',
      replayG5,
      useAi: false, // Watchdog runs 100% deterministic at zero token cost!
      faultInject,
      missionId: mission.id,
      store,
      fetchers,
    });

    const nextStatus = report.verdict.status;
    const nextRiskScore = report.verdict.riskScore;
    if (report.staleData) anyStale = true;

    store.updateMissionStatus(mission.id, nextStatus, nextRiskScore);

    const statusChanged = previousStatus !== nextStatus;
    const downgraded = isStatusDowngrade(previousStatus, nextStatus);
    const crossedThreshold =
      previousRiskScore !== null &&
      previousRiskScore < mission.alertThreshold &&
      nextRiskScore >= mission.alertThreshold;

    let webhookDispatch: WebhookDeliveryReceipt | null = null;
    if (mission.webhookUrl && (downgraded || crossedThreshold)) {
      webhookDispatch = await dispatchFleetWebhook({
        webhookUrl: mission.webhookUrl,
        payloadFormat: mission.webhookFormat ?? 'generic',
        mission: {
          id: mission.id,
          name: mission.name,
          sector: mission.sector,
          cityName: mission.location.name,
          lat: mission.location.lat,
          lon: mission.location.lon,
        },
        assessment: {
          verdictStatus: nextStatus,
          riskScore: nextRiskScore,
          maxSafeAltitudeM: report.verdict.sectorOutput?.maxSafeAltitudeM ?? null,
          observedKp: report.spaceWeather.observedKp,
          bzGsmNt: report.spaceWeather.bzGsmNt,
          solarWindSpeedKms: report.spaceWeather.solarWindSpeedKms,
          geomagneticLat: report.location.geomagneticLat,
          staleData: Boolean(report.staleData),
        },
        fleetAction: report.fleetAction ?? null,
        store,
        tracer: sweepTracer,
        fetchImpl: webhookFetchImpl,
        resolveHost: webhookResolveHost,
      });
    }

    if (statusChanged || crossedThreshold) {
      const transition = store.recordWatchdogTransition({
        missionId: mission.id,
        missionName: mission.name,
        previousStatus,
        nextStatus,
        previousRiskScore,
        nextRiskScore,
        fleetAction: report.fleetAction!,
        webhookDispatch,
        evaluatedAtUtc: new Date().toISOString(),
      });
      transitions.push(transition);
    }

    sweepTracer.record({
      agent: 'FleetActionAgent',
      tool: `watchdog_eval:${mission.id}`,
      status: report.verdict.status === 'DEGRADED' ? 'degraded' : 'ok',
      latencyMs: report.totalLatencyMs ?? 0,
      cacheHit: false,
      guardrailVerdict: nextStatus,
      details: `${mission.name}: ${previousStatus ?? 'NEW'} -> ${nextStatus} (${nextRiskScore}/100)${statusChanged ? ' [TRANSITION]' : ''}${webhookDispatch ? ` [WEBHOOK ${webhookDispatch.delivered ? 'OK' : 'FAIL'}]` : ''}`,
    });
  }

  return {
    sweepId: `swp-${Date.now().toString(36)}`,
    evaluatedCount: missions.length,
    transitionsCount: transitions.length,
    transitions,
    checkedAtUtc: new Date().toISOString(),
    staleData: anyStale,
    faultInject,
    trace: sweepTracer.getSteps(),
  };
}
