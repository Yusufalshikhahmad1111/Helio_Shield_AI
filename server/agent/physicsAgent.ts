import type {
  DomainVerdict,
  IgrfVector,
  LocationInfo,
  OperationalDomain,
} from '../../src/lib/types';
import { computeIgrfVector } from '../../src/lib/physics/geomagnetic';
import { evaluateAllDomains } from '../../src/lib/physics/riskEngines';
import type { TelemetryBundle } from './telemetryAgent';
import type { ExecutionTracer } from './tracer';

export interface PhysicsGuardrailResult {
  igrfVector: IgrfVector;
  allDomainVerdicts: Record<OperationalDomain, DomainVerdict>;
  verdict: DomainVerdict;
  physicsLatencyMs: number;
  degradedReason: string | null;
}

/**
 * Agent 2: PhysicsGuardrailAgent
 * 100% deterministic, zero-LLM safety guardrail engine.
 * Enforces FAIL-SAFE policy:
 *  - NEVER returns GO when live NOAA SWPC telemetry has failed (forces DEGRADED, LOW confidence).
 *  - NEVER returns silent GO when local weather fails for drone/aurora or when serving stale cache (forces CAUTION).
 *  - Locks the computed verdict (Object.freeze) so downstream LLM agents cannot override it.
 */
export function runPhysicsGuardrailAgent(opts: {
  location: LocationInfo;
  primaryDomain: OperationalDomain;
  telemetry: TelemetryBundle;
  tracer: ExecutionTracer;
}): PhysicsGuardrailResult {
  const { location, primaryDomain, telemetry, tracer } = opts;
  const startedAt = performance.now();

  const igrfVector = computeIgrfVector(location.lat, location.lon, location.elevationM);
  const rawVerdicts = evaluateAllDomains(
    location,
    telemetry.spaceWeather,
    telemetry.localWeather
  );

  const allDomainVerdicts = {} as Record<OperationalDomain, DomainVerdict>;
  const degradedReason =
    telemetry.degradedReasons.length > 0 ? telemetry.degradedReasons.join(' · ') : null;

  const domains: OperationalDomain[] = ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'];
  for (const domain of domains) {
    const v = rawVerdicts[domain];

    if (telemetry.noaaFailed) {
      // Strict FAIL-SAFE: Never return GO on missing primary space-weather telemetry!
      allDomainVerdicts[domain] = Object.freeze({
        ...v,
        status: 'DEGRADED',
        confidence: 'LOW',
        primaryReasons: [
          {
            code: 'NOAA_TELEMETRY_UNAVAILABLE',
            en: 'Fail-safe guardrail triggered: live NOAA SWPC space-weather data is unavailable. GO verdicts are blocked until live telemetry recovers.',
            ar: 'تم تفعيل حاجز الأمان (Fail-Safe): بيانات طقس الفضاء الحية من NOAA SWPC غير متاحة حالياً، ويُمنع إصدار قرار GO حتى تعود البيانات الحية.',
          },
          ...v.primaryReasons.filter((r) => r.code !== 'DRONE_NOMINAL' && r.code !== 'RTK_NOMINAL' && r.code !== 'HF_PROPAGATION_NOMINAL'),
        ],
        actionableSteps: [
          {
            en: 'Hold sensitive autonomous operations or verify NOAA SWPC directly before dispatching.',
            ar: 'علّق العمليات الذاتية الحساسة أو تحقق مباشرة من نشرة NOAA SWPC قبل الإطلاق.',
          },
          {
            en: 'Wait for circuit breaker recovery and confirm fresh UTC timestamp.',
            ar: 'انتظر استعادة الاتصال بالبيانات الحية وتأكد من حداثة الطابع الزمني UTC.',
          },
          {
            en: 'Use manual fallback checklists and local field instruments.',
            ar: 'اعتمد على قوائم الفحص اليدوية وأجهزة القياس الميدانية المحلية.',
          },
        ],
      });
    } else if (
      telemetry.weatherFailed &&
      (domain === 'drone' || domain === 'aurora') &&
      v.status === 'GO'
    ) {
      allDomainVerdicts[domain] = Object.freeze({
        ...v,
        status: 'CAUTION',
        confidence: 'MEDIUM',
        primaryReasons: [
          {
            code: 'LOCAL_WEATHER_UNAVAILABLE',
            en: 'Local terrestrial weather feed (wind gusts / clouds / precipitation) is unavailable; downgraded from GO to CAUTION as a fail-safe.',
            ar: 'بيانات الطقس المحلي (هبّات الرياح / الغيوم / الهطول) غير متاحة؛ تم خفض القرار احترازياً من GO إلى CAUTION.',
          },
        ],
      });
    } else if (telemetry.staleData && v.status === 'GO') {
      allDomainVerdicts[domain] = Object.freeze({
        ...v,
        status: 'CAUTION',
        confidence: 'MEDIUM',
        primaryReasons: [
          {
            code: 'STALE_CACHE_GUARDRAIL',
            en: 'Operating on cached/partial telemetry — verify live conditions before executing precision tasks.',
            ar: 'يعتمد القرار حالياً على بيانات مخزنة مؤقتاً أو ناقصة — تحقق من الحالة الحية قبل المهام الدقيقة.',
          },
          ...v.primaryReasons,
        ],
      });
    } else {
      allDomainVerdicts[domain] = Object.freeze(v);
    }
  }

  const verdict = allDomainVerdicts[primaryDomain];
  const physicsLatencyMs = Number((performance.now() - startedAt).toFixed(2));

  tracer.record({
    agent: 'PhysicsGuardrailAgent',
    tool: 'deterministic_risk_matrix + fail_safe_lock',
    status: verdict.status === 'DEGRADED' ? 'blocked' : 'ok',
    latencyMs: physicsLatencyMs,
    cacheHit: false,
    guardrailVerdict: verdict.status,
    details: `Locked ${primaryDomain} verdict=${verdict.status} (risk=${verdict.riskScore}/100, confidence=${verdict.confidence}). LLM override forbidden.`,
  });

  return {
    igrfVector,
    allDomainVerdicts,
    verdict,
    physicsLatencyMs,
    degradedReason,
  };
}
