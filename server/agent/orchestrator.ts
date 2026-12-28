import type {
  DecisionReport,
  FaultInjectMode,
  Language,
  LocationInfo,
  OperationalDomain,
} from '../../src/lib/types';
import { REFERENCE_CITIES } from '../../src/lib/physics/fixtures';
import { buildProactiveAlertPayload } from '../../src/lib/physics/alertEngine';
import { sharedCache } from '../cache';
import { sharedStore, type StateStore } from '../db/store';
import { ExecutionTracer } from './tracer';
import { runTelemetryAgent, type TelemetryFetchers } from './telemetryAgent';
import { runPhysicsGuardrailAgent } from './physicsAgent';
import {
  buildDeterministicFallbackSynthesis,
  runMitigationPlannerAgent,
  synthesizeDecisionWithGemini,
  SYSTEM_PROMPT,
} from './plannerAgent';
import { runFleetActionAgent } from './fleetActionAgent';

export {
  buildDeterministicFallbackSynthesis,
  synthesizeDecisionWithGemini,
  SYSTEM_PROMPT,
};

export interface ParsedIntent {
  detectedDomain: OperationalDomain | null;
  cityQuery: string | null;
  detectedLanguage: Language;
}

const ARABIC_REGEX = /[\u0600-\u06FF]/;

export function parseQueryIntent(
  query: string,
  fallbackLang: Language = 'ar'
): ParsedIntent {
  const trimmed = query.trim();
  const detectedLanguage: Language = ARABIC_REGEX.test(trimmed)
    ? 'ar'
    : trimmed.length > 0
    ? 'en'
    : fallbackLang;

  const lower = trimmed.toLowerCase();

  let detectedDomain: OperationalDomain | null = null;
  if (
    /drone|uav|quadcopter|survey|mapping|lidar|درون|طائرة|مسح|تصوير جوي|طيران/.test(lower)
  ) {
    detectedDomain = 'drone';
  } else if (
    /farm|tractor|rtk|agricult|plant|crop|spray|زراع|جرار|بذر|حصاد|مزرع|توجيه/.test(lower)
  ) {
    detectedDomain = 'agriculture_rtk';
  } else if (
    /radio|hf|shortwave|aviation|maritime|blackout|d-rap|راديو|لاسلكي|اتصال|طيران|ملاحة|بث/.test(
      lower
    )
  ) {
    detectedDomain = 'hf_radio';
  } else if (
    /aurora|northern lights|borealis|skywatch|شفق|قطبي|سماء|الليلة/.test(lower)
  ) {
    detectedDomain = 'aurora';
  }

  const cityAliases: Array<{ pattern: RegExp; city: string }> = [
    { pattern: /troms[oø]|ترومسو/i, city: 'Tromsø' },
    { pattern: /oslo|أوسلو|اوسلو/i, city: 'Oslo' },
    { pattern: /london|لندن/i, city: 'London' },
    { pattern: /des moines|iowa|دي موين|آيوا|ايوا/i, city: 'Des Moines, Iowa' },
    { pattern: /new york|nyc|نيويورك/i, city: 'New York' },
    { pattern: /aleppo|حلب/i, city: 'Aleppo' },
    { pattern: /riyadh|الرياض|رياض/i, city: 'Riyadh' },
  ];

  for (const alias of cityAliases) {
    if (alias.pattern.test(trimmed)) {
      return { detectedDomain, cityQuery: alias.city, detectedLanguage };
    }
  }

  const enMatch = trimmed.match(/\b(?:in|at|near|over|for)\s+([A-Z][a-zA-Z\s-]{2,28})/i);
  if (enMatch?.[1]) {
    const candidate = enMatch[1]
      .replace(/\b(today|tonight|tomorrow|now|next|hours|days)\b.*$/i, '')
      .trim();
    if (candidate.length >= 2) {
      return { detectedDomain, cityQuery: candidate, detectedLanguage };
    }
  }

  const arMatch = trimmed.match(/(?:في|فوق|بمدينة|بـ)\s+([\u0600-\u06FF]{3,20}(?:\s+[\u0600-\u06FF]{3,16})?)/);
  if (arMatch?.[1]) {
    const candidate = arMatch[1]
      .replace(/(?:اليوم|الليلة|غداً|غدا|خلال|الآن|الساعات|الأيام).*$/, '')
      .trim();
    if (candidate.length >= 2) {
      return { detectedDomain, cityQuery: candidate, detectedLanguage };
    }
  }

  if (trimmed.length >= 2 && trimmed.length <= 32 && trimmed.split(/\s+/).length <= 3) {
    const refDirect = REFERENCE_CITIES.find(
      (c) => c.name.toLowerCase() === lower || c.nameAr === trimmed
    );
    if (refDirect) {
      return {
        detectedDomain: detectedDomain ?? refDirect.defaultDomain,
        cityQuery: refDirect.name,
        detectedLanguage,
      };
    }
    if (!detectedDomain) {
      return { detectedDomain: null, cityQuery: trimmed, detectedLanguage };
    }
  }

  return { detectedDomain, cityQuery: null, detectedLanguage };
}

/**
 * Coordinates the 4-agent neuro-symbolic pipeline:
 * 1. TelemetryAgent -> 2. PhysicsGuardrailAgent -> 3. MitigationPlannerAgent -> 4. FleetActionAgent
 * Persists every audit run to StateStore.
 */
export async function runMultiAgentPipeline(opts: {
  query: string;
  location: LocationInfo;
  primaryDomain: OperationalDomain;
  language: Language;
  replayG5?: boolean;
  useAi?: boolean;
  faultInject?: FaultInjectMode;
  missionId?: string;
  store?: StateStore;
  fetchers?: TelemetryFetchers;
}): Promise<{ report: DecisionReport; auditRunId: string }> {
  const {
    query,
    location,
    primaryDomain,
    language,
    replayG5 = false,
    useAi = true,
    faultInject = 'none',
    missionId,
    store = sharedStore,
    fetchers,
  } = opts;

  const tracer = new ExecutionTracer();

  // 1. TelemetryAgent (parallel live fetch + per-source circuit breakers + real latencies)
  const telemetry = await runTelemetryAgent({
    location,
    replayG5,
    faultInject,
    tracer,
    fetchers,
  });

  // 2. PhysicsGuardrailAgent (deterministic GO / CAUTION / NO_GO / DEGRADED lock)
  const physics = runPhysicsGuardrailAgent({
    location,
    primaryDomain,
    telemetry,
    tracer,
  });

  // 3. MitigationPlannerAgent (72h WindowFinder + Gemini JSON or deterministic fallback)
  const plan = await runMitigationPlannerAgent({
    language,
    query:
      query ||
      (language === 'ar'
        ? `تقييم حالة ${primaryDomain} في ${location.nameAr ?? location.name}`
        : `Assess ${primaryDomain} conditions in ${location.name}`),
    location,
    verdict: physics.verdict,
    spaceWeather: telemetry.spaceWeather,
    localWeather: telemetry.localWeather,
    useAi,
    faultInject,
    tracer,
  });

  // 4. FleetActionAgent (executable JSON action payload)
  const fleetAction = runFleetActionAgent({
    missionId,
    location,
    verdict: physics.verdict,
    spaceWeather: telemetry.spaceWeather,
    staleData: telemetry.staleData,
    tracer,
  });

  const proactiveAlert = buildProactiveAlertPayload(location, telemetry.spaceWeather);
  const resilience = sharedCache.getResilienceSnapshot(
    physics.physicsLatencyMs,
    faultInject
  );
  const trace = tracer.getSteps();
  const totalLatencyMs = tracer.getTotalLatencyMs();

  // Persist audit run to StateStore
  const auditRun = store.recordAuditRun({
    missionId,
    query,
    locationName: location.name,
    sector: primaryDomain,
    status: physics.verdict.status,
    riskScore: physics.verdict.riskScore,
    staleData: telemetry.staleData,
    faultInject,
    totalLatencyMs,
    trace,
    fleetAction,
  });

  const report: DecisionReport = {
    language,
    query,
    location,
    igrfVector: physics.igrfVector,
    primaryDomain,
    verdict: physics.verdict,
    allDomainVerdicts: physics.allDomainVerdicts,
    windowAnalysis: plan.windowAnalysis,
    proactiveAlert,
    resilience,
    trace,
    fleetAction,
    faultInject,
    degradedReason: physics.degradedReason,
    staleData: telemetry.staleData,
    physicsLatencyMs: physics.physicsLatencyMs,
    totalLatencyMs,
    spaceWeather: telemetry.spaceWeather,
    localWeather: telemetry.localWeather,
    aiSynthesis: plan.aiSynthesis,
    aiError: plan.aiError,
  };

  return { report, auditRunId: auditRun.id };
}
