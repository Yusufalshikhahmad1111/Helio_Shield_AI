import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiSynthesis,
  DomainVerdict,
  FaultInjectMode,
  Language,
  LocalWeatherSnapshot,
  LocationInfo,
  SpaceWeatherSnapshot,
  WindowAnalysisResult,
} from '../../src/lib/types';
import { findOptimalWindows } from '../../src/lib/physics/windowFinder';
import { isFaultActiveForSource, sharedCache } from '../cache';
import type { ExecutionTracer } from './tracer';

export const SYSTEM_PROMPT = `You are HelioShield AI, an expert Space-Weather Operational Decision Agent.
Your mission is to translate verified live solar, geomagnetic, and terrestrial weather telemetry into crystal-clear, actionable, scientifically grounded operational briefings.

STRICT CORE RULES (NEVER VIOLATE):
1. ZERO MENTAL PHYSICS OR ARITHMETIC:
   - You are provided with pre-computed, 100% deterministic telemetry and the locked GO / CAUTION / NO_GO / DEGRADED verdict.
   - NEVER contradict, soften, or override the provided verdict status.
   - NEVER invent, round inconsistently, or hallucinate any measurement not present in the telemetry JSON.
2. CAUSAL STORYTELLING:
   - Write a crisp 2-sentence executive summary leading immediately with the operational outcome.
   - Write a clear, accessible causal solar chain story (Sun DONKI Flare/CME -> L1 Solar Wind Speed & IMF Bz -> Earth Magnetosphere Kp & R/S/G -> User's Local Centered-Dipole MagLat & Weather).
   - Provide exactly 3 concrete, practical actionable steps tailored to the user's specific question and domain.
3. EARLY WARNINGS & TRANSPARENCY:
   - If southwardBzAlert is true or NASA DONKI shows an Earth-directed CME, include a focused earlyWarningNote explaining the 1–72 hour risk window. Otherwise set earlyWarningNote to "".
   - Always mention the UTC freshness timestamp and honestly note any feeds listed in missingFeeds or DEGRADED status.
4. LANGUAGE:
   - Respond strictly in the requested language ("ar" = clean, modern Arabic without jargon clutter; "en" = crisp, accessible plain English).`;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey === 'YOUR_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildDeterministicFallbackSynthesis(params: {
  language: Language;
  location: LocationInfo;
  verdict: DomainVerdict;
  spaceWeather: SpaceWeatherSnapshot;
  localWeather: LocalWeatherSnapshot;
  latencyMs?: number;
}): AiSynthesis {
  const isAr = params.language === 'ar';
  const city = isAr ? params.location.nameAr ?? params.location.name : params.location.name;
  const reasonsText = params.verdict.primaryReasons
    .map((r) => (isAr ? r.ar : r.en))
    .join(' ');
  const earthCme = params.spaceWeather.recentCmes.some((c) => c.isEarthDirected);
  const flareLabel = params.spaceWeather.recentFlares[0]?.classType ?? params.spaceWeather.xrayClass;
  const missingNote =
    params.spaceWeather.missingFeeds.length > 0
      ? isAr
        ? `المصادر المفقودة: ${params.spaceWeather.missingFeeds.join(', ')}.`
        : `Missing feeds: ${params.spaceWeather.missingFeeds.join(', ')}.`
      : isAr
      ? 'جميع المصادر متوفرة.'
      : 'All upstream feeds present.';

  const statusText =
    params.verdict.status === 'DEGRADED'
      ? isAr ? 'حالة متدهورة (Fail-Safe)' : 'DEGRADED (Fail-Safe)'
      : params.verdict.status;

  return {
    model: 'deterministic-template-v2',
    source: 'deterministic_fallback',
    latencyMs: params.latencyMs ?? 1,
    executiveSummary: isAr
      ? `درجة الخطر الموزونة ${params.verdict.riskScore}/100 (${statusText}) لمدينة ${city}. ${reasonsText}`
      : `Weighted risk score is ${params.verdict.riskScore}/100 (${statusText}) for ${city}. ${reasonsText}`,
    causalSolarStory: isAr
      ? `التوهج الشمسي (${flareLabel}) ← سرعة الرياح عند L1 (${params.spaceWeather.solarWindSpeedKms ?? '—'} كم/ثا، Bz ${params.spaceWeather.bzGsmNt ?? '—'} nT) ← مؤشر Kp ${params.spaceWeather.observedKp.toFixed(1)} (G${params.spaceWeather.gScale}) ← خط العرض المغناطيسي التقريبي (${params.location.geomagneticLat.toFixed(2)}°).`
      : `Solar flare (${flareLabel}) → L1 wind (${params.spaceWeather.solarWindSpeedKms ?? '—'} km/s, Bz ${params.spaceWeather.bzGsmNt ?? '—'} nT) → Kp ${params.spaceWeather.observedKp.toFixed(1)} (G${params.spaceWeather.gScale}) → Dipole MagLat (${params.location.geomagneticLat.toFixed(2)}°).`,
    actionableSteps: params.verdict.actionableSteps.map((s) => (isAr ? s.ar : s.en)).slice(0, 3),
    earlyWarningNote:
      params.spaceWeather.southwardBzAlert || earthCme
        ? isAr
          ? 'راقب انعطاف Bz جنوباً أو وصول انبعاث إكليلي متجه للأرض خلال 1–72 ساعة.'
          : 'Monitor southward Bz precursor or inbound Earth-directed CME over the next 1–72h.'
        : null,
    freshnessNote: isAr
      ? `الوقت المرجعي: ${params.spaceWeather.generatedAtUtc.slice(0, 19).replace('T', ' ')} UTC · ${missingNote}`
      : `Snapshot: ${params.spaceWeather.generatedAtUtc.slice(0, 19).replace('T', ' ')} UTC · ${missingNote}`,
  };
}

export async function synthesizeDecisionWithGemini(params: {
  language: Language;
  query: string;
  location: LocationInfo;
  verdict: DomainVerdict;
  spaceWeather: SpaceWeatherSnapshot;
  localWeather: LocalWeatherSnapshot;
  forceFallback?: boolean;
  faultInject?: FaultInjectMode;
}): Promise<{ synthesis: AiSynthesis | null; error: string | null }> {
  const startedAt = performance.now();
  const faulted =
    params.forceFallback ||
    isFaultActiveForSource(params.faultInject ?? 'none', 'gemini');

  if (faulted) {
    return {
      synthesis: buildDeterministicFallbackSynthesis({
        ...params,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      }),
      error:
        params.language === 'ar'
          ? 'تم حقن عطل Gemini لهذا الطلب فقط — تم التبديل الفوري إلى القالب الفيزيائي الحتمي دون استهلاك توكنز.'
          : 'Request-scoped Gemini fault injected — switched instantly to the zero-token deterministic fallback template.',
    };
  }

  if (sharedCache.isCircuitOpen('gemini')) {
    return {
      synthesis: buildDeterministicFallbackSynthesis({
        ...params,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      }),
      error:
        params.language === 'ar'
          ? 'قاطع الحماية الخاص بـ Gemini مفتوح مؤقتاً؛ تم تقديم القالب الحتمي فوراً.'
          : 'Gemini circuit breaker is OPEN; serving deterministic fallback template instantly.',
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      synthesis: buildDeterministicFallbackSynthesis({
        ...params,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      }),
      error:
        params.language === 'ar'
          ? 'مفتاح GEMINI_API_KEY غير مفعّل في الخادم حالياً؛ تم عرض الحكم الفيزيائي الحتمي الموثّق مباشرة.'
          : 'GEMINI_API_KEY is not configured on the server; displaying the verified deterministic physics verdict directly.',
    };
  }

  const model = process.env.HELIOSHIELD_MODEL?.trim() || 'gemini-4-hydrogen';

  const payload = {
    requestedLanguage: params.language,
    userQuery: params.query,
    location: {
      name: params.language === 'ar' ? params.location.nameAr ?? params.location.name : params.location.name,
      country: params.language === 'ar' ? params.location.countryAr ?? params.location.country : params.location.country,
      lat: params.location.lat,
      lon: params.location.lon,
      geomagneticLatDipole: params.location.geomagneticLat,
      minKpAurora: params.location.minKpAurora,
    },
    deterministicVerdict: {
      domain: params.verdict.domain,
      lockedStatus: params.verdict.status,
      riskScore: params.verdict.riskScore,
      confidence: params.verdict.confidence,
      reasons: params.verdict.primaryReasons.map((r) =>
        params.language === 'ar' ? r.ar : r.en
      ),
      caveats: params.verdict.scientificCaveats.map((c) =>
        params.language === 'ar' ? c.ar : c.en
      ),
    },
    spaceWeatherTelemetry: {
      mode: params.spaceWeather.mode,
      observedKp: params.spaceWeather.observedKp,
      kpMax24h: params.spaceWeather.kpMax24h,
      kpMax72hForecast: params.spaceWeather.kpMax72hForecast,
      scales: `G${params.spaceWeather.gScale} / R${params.spaceWeather.rScale} / S${params.spaceWeather.sScale}`,
      xrayClass: params.spaceWeather.xrayClass,
      solarWindSpeedKms: params.spaceWeather.solarWindSpeedKms,
      bzGsmNt: params.spaceWeather.bzGsmNt,
      southwardBzAlert: params.spaceWeather.southwardBzAlert,
      ovationProbLocal: params.spaceWeather.ovationProbLocal,
      recentFlares: params.spaceWeather.recentFlares.slice(0, 3).map((f) => ({
        classType: f.classType,
        peakTime: f.peakTime,
      })),
      recentCmes: params.spaceWeather.recentCmes.slice(0, 3).map((c) => ({
        startTime: c.startTime,
        speedKms: c.speedKms,
        isEarthDirected: c.isEarthDirected,
        estimatedArrivalUtc: c.estimatedArrivalUtc,
      })),
      generatedAtUtc: params.spaceWeather.generatedAtUtc,
      missingFeeds: params.spaceWeather.missingFeeds,
    },
    localWeatherTelemetry: {
      cloudCoverPct: params.localWeather.cloudCoverPct,
      windSpeedMs: params.localWeather.windSpeedMs,
      windGustsMs: params.localWeather.windGustsMs,
      precipitationMm: params.localWeather.precipitationMm,
      solarElevationDeg: params.localWeather.solarElevationDeg,
      twilightState: params.localWeather.twilightState,
      source: params.localWeather.source,
    },
  };

  let lastError = 'Unknown Gemini API error';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Synthesize an operational decision report in ${
          params.language === 'ar' ? 'Arabic' : 'English'
        } strictly grounded in this verified deterministic telemetry JSON:\n${JSON.stringify(
          payload
        )}`,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              causalSolarStory: { type: Type.STRING },
              actionableSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              earlyWarningNote: { type: Type.STRING },
              freshnessNote: { type: Type.STRING },
            },
            required: [
              'executiveSummary',
              'causalSolarStory',
              'actionableSteps',
              'earlyWarningNote',
              'freshnessNote',
            ],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) throw new Error('Empty response returned from Gemini model.');
      const parsed = JSON.parse(raw) as {
        executiveSummary: string;
        causalSolarStory: string;
        actionableSteps: string[];
        earlyWarningNote: string;
        freshnessNote: string;
      };

      const latencyMs = Math.round(performance.now() - startedAt);
      sharedCache.recordSuccess('gemini', latencyMs, false, false);

      return {
        synthesis: {
          model,
          source: 'gemini',
          latencyMs,
          executiveSummary: parsed.executiveSummary,
          causalSolarStory: parsed.causalSolarStory,
          actionableSteps: Array.isArray(parsed.actionableSteps)
            ? parsed.actionableSteps.slice(0, 4)
            : [],
          earlyWarningNote: parsed.earlyWarningNote?.trim() || null,
          freshnessNote: parsed.freshnessNote,
        },
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('UNAVAILABLE');
      if (isTransient && attempt < 1) {
        await sleep(600 * (attempt + 1));
        continue;
      }
      break;
    }
  }

  const totalLatency = Math.round(performance.now() - startedAt);
  sharedCache.recordFailure('gemini', lastError, totalLatency);

  const friendlyError =
    lastError.includes('429') || lastError.includes('RESOURCE_EXHAUSTED')
      ? params.language === 'ar'
        ? 'تم بلوغ حد الطلبات المؤقت لخدمة Gemini؛ تم التبديل الفوري إلى القالب الحتمي.'
        : 'Temporary Gemini rate limit reached; switched immediately to deterministic fallback.'
      : params.language === 'ar'
      ? 'تعذّر توليد التلخيص اللغوي مؤقتاً؛ تم التبديل الفوري إلى القالب الحتمي.'
      : 'AI narrative synthesis unavailable; switched immediately to deterministic fallback.';

  return {
    synthesis: buildDeterministicFallbackSynthesis({
      ...params,
      latencyMs: totalLatency,
    }),
    error: friendlyError,
  };
}

/**
 * Agent 3: MitigationPlannerAgent
 * Computes 72h Optimal Safe Flight Windows and produces a structured JSON mitigation briefing
 * via Gemini (strictly locked to PhysicsGuardrailAgent's verdict) or deterministic fallback.
 */
export async function runMitigationPlannerAgent(opts: {
  language: Language;
  query: string;
  location: LocationInfo;
  verdict: DomainVerdict;
  spaceWeather: SpaceWeatherSnapshot;
  localWeather: LocalWeatherSnapshot;
  useAi: boolean;
  faultInject: FaultInjectMode;
  tracer: ExecutionTracer;
}): Promise<{
  windowAnalysis: WindowAnalysisResult;
  aiSynthesis: AiSynthesis | null;
  aiError: string | null;
}> {
  const winStart = performance.now();
  const windowAnalysis = findOptimalWindows(
    opts.verdict.domain,
    opts.location,
    opts.spaceWeather,
    opts.localWeather,
    72
  );
  opts.tracer.record({
    agent: 'MitigationPlannerAgent',
    tool: 'window_finder_72h',
    status: 'ok',
    latencyMs: performance.now() - winStart,
    cacheHit: false,
    details: `Ranked ${windowAnalysis.windows.length} optimal 72h windows (best avg risk=${windowAnalysis.windows[0]?.avgRiskScore ?? 'N/A'}/100).`,
  });

  if (!opts.useAi) {
    opts.tracer.record({
      agent: 'MitigationPlannerAgent',
      tool: 'gemini_structured_planner',
      status: 'skipped',
      latencyMs: 0,
      cacheHit: false,
      circuitState: sharedCache.getCircuitState('gemini'),
      details: 'AI synthesis skipped by caller (useAi=false).',
    });
    return { windowAnalysis, aiSynthesis: null, aiError: null };
  }

  const synthStart = performance.now();
  const synth = await synthesizeDecisionWithGemini({
    language: opts.language,
    query: opts.query,
    location: opts.location,
    verdict: opts.verdict,
    spaceWeather: opts.spaceWeather,
    localWeather: opts.localWeather,
    faultInject: opts.faultInject,
  });

  const faulted = isFaultActiveForSource(opts.faultInject, 'gemini');
  opts.tracer.record({
    agent: 'MitigationPlannerAgent',
    tool: 'gemini_structured_planner',
    status: synth.synthesis?.source === 'gemini' ? 'ok' : 'fallback',
    latencyMs: performance.now() - synthStart,
    cacheHit: false,
    circuitState: faulted ? 'OPEN' : sharedCache.getCircuitState('gemini'),
    guardrailVerdict: opts.verdict.status,
    details:
      synth.synthesis?.source === 'gemini'
        ? `Gemini (${synth.synthesis.model}) produced structured JSON mitigation plan obeying locked verdict=${opts.verdict.status}.`
        : `Deterministic zero-token fallback template used (${synth.error ?? 'API key unset'}).`,
  });

  return {
    windowAnalysis,
    aiSynthesis: synth.synthesis,
    aiError: synth.error,
  };
}
