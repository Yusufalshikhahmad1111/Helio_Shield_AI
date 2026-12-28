import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DecisionReport,
  FaultInjectMode,
  Language,
  LocationInfo,
  OperationalDomain,
  SavedMission,
  WatchdogSweepResult,
  WatchdogTransition,
  WebhookDeliveryReceipt,
  WebhookPayloadFormat,
} from '../lib/types';
import {
  buildLocationInfo,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from '../lib/physics/fixtures';
import { computeIgrfVector } from '../lib/physics/geomagnetic';
import { evaluateAllDomains } from '../lib/physics/riskEngines';
import { findOptimalWindows } from '../lib/physics/windowFinder';
import { buildProactiveAlertPayload } from '../lib/physics/alertEngine';
import { PRESET_SCENARIOS } from '../lib/i18n';
import {
  buildSandboxSpaceWeatherSnapshot,
  DEFAULT_SANDBOX_PARAMS,
  type SandboxParams,
} from '../lib/observatory';
import type { TourActionId } from '../lib/tour';

export type WorkspaceMode = 'live' | 'g5' | 'sandbox';

function createInitialBootstrapReport(language: Language): DecisionReport {
  const aleppo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);
  const spaceWeather = buildQuietDayFallbackSnapshot(aleppo);
  spaceWeather.missingFeeds = [];
  const localWeather = buildReplayLocalWeather(aleppo, false);
  const allDomainVerdicts = evaluateAllDomains(aleppo, spaceWeather, localWeather);
  return {
    language,
    query: PRESET_SCENARIOS[0].queryAr,
    location: aleppo,
    igrfVector: computeIgrfVector(aleppo.lat, aleppo.lon, aleppo.elevationM),
    primaryDomain: 'drone',
    verdict: allDomainVerdicts.drone,
    allDomainVerdicts,
    windowAnalysis: findOptimalWindows('drone', aleppo, spaceWeather, localWeather, 72),
    proactiveAlert: buildProactiveAlertPayload(aleppo, spaceWeather),
    physicsLatencyMs: 1.0,
    spaceWeather,
    localWeather,
    aiSynthesis: null,
    aiError: null,
    faultInject: 'none',
  };
}

interface UseMissionOpsOptions {
  onTourAction: (actionId: TourActionId) => void;
  onInspectMatrixNavigate: () => void;
}

export function useMissionOps({
  onTourAction,
  onInspectMatrixNavigate,
}: UseMissionOpsOptions) {
  const [language, setLanguage] = useState<Language>('ar');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('live');
  const [sandboxParams, setSandboxParams] = useState<SandboxParams>(DEFAULT_SANDBOX_PARAMS);
  const [faultInject, setFaultInject] = useState<FaultInjectMode>('none');
  const [query, setQuery] = useState<string>(PRESET_SCENARIOS[0].queryAr);
  const [citySearch, setCitySearch] = useState('');
  const [citySuggestions, setCitySuggestions] = useState<LocationInfo[]>([]);
  const [citySearchLoading, setCitySearchLoading] = useState(false);
  const [activeCityIdx, setActiveCityIdx] = useState(-1);
  const [showCityDropdown, setShowCityDropdown] = useState(false);
  const [report, setReport] = useState<DecisionReport>(() =>
    createInitialBootstrapReport('ar')
  );
  const [isLoading, setIsLoading] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Persistent State DB & Autonomous Watchdog state
  const [missions, setMissions] = useState<SavedMission[]>([]);
  const [watchdogEvents, setWatchdogEvents] = useState<WatchdogTransition[]>([]);
  const [lastSweep, setLastSweep] = useState<WatchdogSweepResult | null>(null);
  const [watchdogLoading, setWatchdogLoading] = useState(false);
  const [webhookDispatching, setWebhookDispatching] = useState(false);
  const [lastWebhookReceipt, setLastWebhookReceipt] = useState<WebhookDeliveryReceipt | null>(null);

  const requestSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const replayG5 = workspaceMode === 'g5';

  // Local 0ms deterministic physics override strictly when What-If Sandbox mode is active
  const effectiveReport = useMemo<DecisionReport>(() => {
    if (workspaceMode !== 'sandbox') {
      return report;
    }
    const simStart = performance.now();
    const simSpaceWeather = buildSandboxSpaceWeatherSnapshot(
      report.location,
      sandboxParams
    );
    const igrfVector = computeIgrfVector(
      report.location.lat,
      report.location.lon,
      report.location.elevationM
    );
    const allDomainVerdicts = evaluateAllDomains(
      report.location,
      simSpaceWeather,
      report.localWeather
    );
    const windowAnalysis = findOptimalWindows(
      report.primaryDomain,
      report.location,
      simSpaceWeather,
      report.localWeather,
      72
    );
    const proactiveAlert = buildProactiveAlertPayload(report.location, simSpaceWeather);
    const physicsLatencyMs = Number((performance.now() - simStart).toFixed(2));
    return {
      ...report,
      igrfVector,
      spaceWeather: simSpaceWeather,
      allDomainVerdicts,
      verdict: allDomainVerdicts[report.primaryDomain],
      windowAnalysis,
      proactiveAlert,
      physicsLatencyMs,
      aiSynthesis: null,
      aiError: null,
    };
  }, [workspaceMode, report, sandboxParams]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 3400);
  }, []);

  useEffect(() => {
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
  }, [language]);

  const runAssessment = useCallback(
    async (opts: {
      queryText?: string;
      cityName?: string;
      cityNameAr?: string;
      country?: string;
      lat?: number;
      lon?: number;
      fallbackLocation?: LocationInfo;
      domain?: OperationalDomain;
      lang?: Language;
      g5Mode?: boolean;
      useAi?: boolean;
      faultInject?: FaultInjectMode;
    }) => {
      const seq = ++requestSeqRef.current;
      const effectiveFault = opts.faultInject ?? faultInject;
      setIsLoading(true);
      setNetworkError(null);

      try {
        const res = await fetch('/api/assess', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Fault-Inject': effectiveFault,
          },
          body: JSON.stringify({
            query: opts.queryText ?? '',
            cityName: opts.cityName,
            cityNameAr: opts.cityNameAr,
            country: opts.country,
            lat: opts.lat,
            lon: opts.lon,
            fallbackLocation: opts.fallbackLocation,
            domain: opts.domain,
            language: opts.lang ?? language,
            replayG5: opts.g5Mode ?? replayG5,
            useAi: opts.useAi !== false,
            faultInject: effectiveFault,
          }),
        });

        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload.error || `HTTP ${res.status}`);
        }

        const data = (await res.json()) as DecisionReport;
        if (seq === requestSeqRef.current) {
          setReport(data);
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          const msg = err instanceof Error ? err.message : 'Request failed';
          setNetworkError(
            (opts.lang ?? language) === 'ar'
              ? `تعذّر الاتصال بخادم التحليل: ${msg}`
              : `Assessment request failed: ${msg}`
          );
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [language, replayG5, faultInject]
  );

  const refreshMissionsAndEvents = useCallback(async () => {
    try {
      const [mRes, eRes] = await Promise.all([
        fetch('/api/missions'),
        fetch('/api/watchdog/events?limit=25'),
      ]);
      if (mRes.ok) {
        const mData = (await mRes.json()) as { missions?: SavedMission[] };
        setMissions(mData.missions ?? []);
      }
      if (eRes.ok) {
        const eData = (await eRes.json()) as { events?: WatchdogTransition[] };
        setWatchdogEvents(eData.events ?? []);
      }
    } catch {
      // Non-fatal background sync error
    }
  }, []);

  // Initial live assessment + load persisted missions & watchdog log
  useEffect(() => {
    void runAssessment({
      queryText: PRESET_SCENARIOS[0].queryAr,
      cityName: 'Aleppo',
      lat: 36.2,
      lon: 37.13,
      domain: 'drone',
      lang: 'ar',
      g5Mode: false,
      useAi: true,
      faultInject: 'none',
    });
    void refreshMissionsAndEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced Open-Meteo city autocomplete
  useEffect(() => {
    const trimmed = citySearch.trim();
    if (trimmed.length < 2) {
      setCitySuggestions([]);
      setCitySearchLoading(false);
      setActiveCityIdx(-1);
      return;
    }
    setCitySearchLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/geocode?q=${encodeURIComponent(trimmed)}&lang=${language}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { results?: LocationInfo[] };
        setCitySuggestions(data.results ?? []);
        setActiveCityIdx(-1);
      } catch {
        // Non-fatal autocomplete error
      } finally {
        setCitySearchLoading(false);
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [citySearch, language]);

  const handleToggleLanguage = useCallback(() => {
    const nextLang: Language = language === 'ar' ? 'en' : 'ar';
    setLanguage(nextLang);
    const matchingPreset = PRESET_SCENARIOS.find(
      (p) => p.queryAr === query || p.queryEn === query
    );
    const nextQuery = matchingPreset
      ? nextLang === 'ar'
        ? matchingPreset.queryAr
        : matchingPreset.queryEn
      : query;
    setQuery(nextQuery);
    void runAssessment({
      queryText: nextQuery,
      cityName: report.location.name,
      lat: report.location.lat,
      lon: report.location.lon,
      domain: report.primaryDomain,
      lang: nextLang,
      g5Mode: workspaceMode === 'g5',
      useAi: workspaceMode !== 'sandbox',
    });
  }, [language, query, report.location, report.primaryDomain, workspaceMode, runAssessment]);

  const handleModeChange = useCallback(
    (nextMode: WorkspaceMode) => {
      if (nextMode === 'g5') {
        onTourAction('activate_g5_replay');
      }
      if (nextMode === workspaceMode) return;
      setWorkspaceMode(nextMode);

      if (nextMode === 'sandbox') {
        showToast(
          language === 'ar'
            ? 'تم فتح مختبر المحاكاة التفاعلي — حرّك المنزلقات أو احقن الأعطال المعزولة'
            : 'Interactive What-If Lab active — adjust sliders or inject isolated faults'
        );
        return;
      }

      showToast(
        nextMode === 'g5'
          ? language === 'ar'
            ? 'تم تفعيل محاكاة عاصفة مايو 2024 التاريخية (G5) — Kp = 9.0'
            : 'May 2024 G5 Superstorm Replay (Historical Simulation) activated — Kp = 9.0'
          : language === 'ar'
          ? 'تمت العودة إلى بيانات الطقس الفضائي الحية'
          : 'Switched back to live space weather telemetry'
      );
      void runAssessment({
        queryText: query,
        cityName: report.location.name,
        lat: report.location.lat,
        lon: report.location.lon,
        domain: report.primaryDomain,
        lang: language,
        g5Mode: nextMode === 'g5',
        useAi: true,
      });
    },
    [workspaceMode, language, query, report.location, report.primaryDomain, onTourAction, showToast, runAssessment]
  );

  const handleFaultInjectChange = useCallback(
    (nextFault: FaultInjectMode) => {
      setFaultInject(nextFault);
      // Switch out of local 0ms sandbox so the user immediately sees the real backend 4-agent trace & DEGRADED/fallback verdict
      if (workspaceMode === 'sandbox' && nextFault !== 'none') {
        setWorkspaceMode('live');
      }

      const labels: Record<FaultInjectMode, { ar: string; en: string }> = {
        none: {
          ar: 'تم إلغاء حقن الأعطال واستعادة المصادر الحية',
          en: 'Fault injection cleared; live upstream feeds restored',
        },
        noaa_fail: {
          ar: 'تم حقن عطل NOAA معزول لطلبك — يُفعَّل وضع الأمان DEGRADED',
          en: 'Request-scoped NOAA outage injected — DEGRADED fail-safe active',
        },
        gemini_fail: {
          ar: 'تم حقن عطل Gemini معزول لطلبك — يعمل البديل الحتمي (0 توكن)',
          en: 'Request-scoped Gemini outage injected — deterministic fallback active',
        },
        donki_fail: {
          ar: 'تم حقن عطل NASA DONKI معزول لطلبك',
          en: 'Request-scoped NASA DONKI outage injected',
        },
        weather_fail: {
          ar: 'تم حقن عطل Open-Meteo معزول لطلبك',
          en: 'Request-scoped Open-Meteo outage injected',
        },
        all_fail: {
          ar: 'تم حقن عطل NOAA + Gemini معزول لطلبك فقط',
          en: 'Request-scoped NOAA + Gemini outage injected (isolated)',
        },
      };
      showToast(language === 'ar' ? labels[nextFault].ar : labels[nextFault].en);

      void runAssessment({
        queryText: query,
        cityName: report.location.name,
        lat: report.location.lat,
        lon: report.location.lon,
        domain: report.primaryDomain,
        lang: language,
        g5Mode: workspaceMode === 'g5',
        useAi: true,
        faultInject: nextFault,
      });
    },
    [workspaceMode, language, query, report.location, report.primaryDomain, showToast, runAssessment]
  );

  const handleRefreshLive = useCallback(() => {
    if (workspaceMode !== 'live') {
      setWorkspaceMode('live');
    }
    showToast(
      language === 'ar'
        ? 'جارٍ تحديث بيانات NOAA SWPC و NASA DONKI الحية...'
        : 'Refreshing live NOAA SWPC & NASA DONKI telemetry...'
    );
    void runAssessment({
      queryText: query,
      cityName: report.location.name,
      lat: report.location.lat,
      lon: report.location.lon,
      domain: report.primaryDomain,
      lang: language,
      g5Mode: false,
      useAi: true,
      faultInject,
    });
  }, [workspaceMode, language, query, report.location, report.primaryDomain, faultInject, showToast, runAssessment]);

  const handleSubmitQuery = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!query.trim()) return;
      void runAssessment({
        queryText: query.trim(),
        fallbackLocation: report.location,
        lang: language,
        g5Mode: replayG5,
        useAi: workspaceMode !== 'sandbox',
      });
    },
    [query, report.location, language, replayG5, workspaceMode, runAssessment]
  );

  const handleSelectPreset = useCallback(
    (preset: (typeof PRESET_SCENARIOS)[number]) => {
      const q = language === 'ar' ? preset.queryAr : preset.queryEn;
      setQuery(q);
      if (preset.id === 'iowa-rtk') {
        onTourAction('select_iowa_preset');
      }
      void runAssessment({
        queryText: q,
        cityName: preset.cityName,
        lat: preset.lat,
        lon: preset.lon,
        domain: preset.domain,
        lang: language,
        g5Mode: replayG5,
        useAi: workspaceMode !== 'sandbox',
      });
    },
    [language, replayG5, workspaceMode, onTourAction, runAssessment]
  );

  const handleSelectDomain = useCallback(
    (domain: OperationalDomain) => {
      onTourAction('switch_domain_tab');
      setReport((prev) => ({
        ...prev,
        primaryDomain: domain,
        verdict: prev.allDomainVerdicts[domain],
        aiSynthesis: workspaceMode === 'sandbox' ? null : prev.aiSynthesis,
      }));
      if (workspaceMode === 'sandbox') {
        return;
      }
      void runAssessment({
        queryText:
          language === 'ar'
            ? `تقييم ${domain} في ${report.location.nameAr ?? report.location.name}`
            : `Assess ${domain} operations in ${report.location.name}`,
        cityName: report.location.name,
        lat: report.location.lat,
        lon: report.location.lon,
        domain,
        lang: language,
        g5Mode: replayG5,
        useAi: true,
      });
    },
    [workspaceMode, language, report.location, replayG5, onTourAction, runAssessment]
  );

  const handleSelectCitySuggestion = useCallback(
    (loc: LocationInfo) => {
      setCitySearch(loc.name);
      setShowCityDropdown(false);
      setActiveCityIdx(-1);
      const nextQ =
        language === 'ar'
          ? `ما حالة الطقس الفضائي للعمليات في ${loc.nameAr ?? loc.name} الآن؟`
          : `What is the current space weather operational verdict for ${loc.name}?`;
      setQuery(nextQ);
      showToast(
        language === 'ar'
          ? `جارٍ تحليل الطقس الفضائي لمدينة ${loc.nameAr ?? loc.name}...`
          : `Loading space weather assessment for ${loc.name}...`
      );
      void runAssessment({
        queryText: nextQ,
        cityName: loc.name,
        cityNameAr: loc.nameAr,
        country: loc.country,
        lat: loc.lat,
        lon: loc.lon,
        domain: report.primaryDomain,
        lang: language,
        g5Mode: replayG5,
        useAi: workspaceMode !== 'sandbox',
      });
    },
    [language, report.primaryDomain, replayG5, workspaceMode, showToast, runAssessment]
  );

  const handleInspectMatrixCity = useCallback(
    (city: {
      cityName: string;
      lat: number;
      lon: number;
      domain: OperationalDomain;
    }) => {
      const nextQ =
        language === 'ar'
          ? `فحص حالة ${city.cityName} وفق خط العرض المغناطيسي IGRF-14`
          : `Inspect space weather operations in ${city.cityName} using IGRF-14 geomagnetic latitude`;
      setQuery(nextQ);
      if (city.cityName.toLowerCase().includes('oslo')) {
        onTourAction('inspect_oslo_city');
      }
      showToast(
        language === 'ar'
          ? `تم تحميل قياسات ${city.cityName} (IGRF-14)`
          : `Loaded ${city.cityName} IGRF-14 telemetry`
      );
      onInspectMatrixNavigate();
      void runAssessment({
        queryText: nextQ,
        cityName: city.cityName,
        lat: city.lat,
        lon: city.lon,
        domain: city.domain,
        lang: language,
        g5Mode: replayG5,
        useAi: workspaceMode !== 'sandbox',
      });
    },
    [language, replayG5, workspaceMode, onTourAction, onInspectMatrixNavigate, showToast, runAssessment]
  );

  const saveMission = useCallback(
    async (name: string, webhookUrl?: string, webhookFormat?: WebhookPayloadFormat) => {
      try {
        const res = await fetch('/api/missions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            sector: effectiveReport.primaryDomain,
            cityName: effectiveReport.location.name,
            cityNameAr: effectiveReport.location.nameAr,
            country: effectiveReport.location.country,
            lat: effectiveReport.location.lat,
            lon: effectiveReport.location.lon,
            alt: effectiveReport.location.elevationM,
            initialStatus: effectiveReport.verdict.status,
            initialRiskScore: effectiveReport.verdict.riskScore,
            webhookUrl: webhookUrl?.trim() || undefined,
            webhookFormat: webhookFormat ?? 'generic',
          }),
        });
        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload.message || errPayload.error || `HTTP ${res.status}`);
        }
        await refreshMissionsAndEvents();
        showToast(
          language === 'ar'
            ? `تم حفظ المهمة «${name}» في قاعدة الحالة الدائمة`
            : `Saved mission "${name}" to persistent State DB`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Save failed';
        showToast(
          language === 'ar' ? `تعذر حفظ المهمة: ${msg}` : `Failed to save mission: ${msg}`
        );
      }
    },
    [effectiveReport, language, refreshMissionsAndEvents, showToast]
  );

  const dispatchWebhook = useCallback(
    async (opts: { webhookUrl: string; payloadFormat: WebhookPayloadFormat }) => {
      setWebhookDispatching(true);
      try {
        const res = await fetch('/api/fleet/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            webhookUrl: opts.webhookUrl,
            payloadFormat: opts.payloadFormat,
            mission: {
              name: `${effectiveReport.location.name} (${effectiveReport.primaryDomain})`,
              sector: effectiveReport.primaryDomain,
              cityName: effectiveReport.location.name,
              lat: effectiveReport.location.lat,
              lon: effectiveReport.location.lon,
            },
            assessment: {
              verdictStatus: effectiveReport.verdict.status,
              riskScore: effectiveReport.verdict.riskScore,
              maxSafeAltitudeM: effectiveReport.verdict.sectorOutput?.maxSafeAltitudeM ?? null,
              observedKp: effectiveReport.spaceWeather.observedKp,
              bzGsmNt: effectiveReport.spaceWeather.bzGsmNt,
              solarWindSpeedKms: effectiveReport.spaceWeather.solarWindSpeedKms,
              geomagneticLat: effectiveReport.location.geomagneticLat,
              staleData: Boolean(effectiveReport.staleData),
            },
            fleetAction: effectiveReport.fleetAction ?? null,
          }),
        });
        const receipt = (await res.json()) as WebhookDeliveryReceipt;
        setLastWebhookReceipt(receipt);
        if (receipt.traceStep) {
          setReport((prev) => {
            const existing = prev.trace ?? [];
            const nextStep = {
              ...receipt.traceStep!,
              stepIndex: existing.length + 1,
            };
            return {
              ...prev,
              trace: [...existing, nextStep],
            };
          });
        }
        showToast(
          receipt.delivered
            ? language === 'ar'
              ? `تم تسليم الأمر الحي بنجاح (HTTP ${receipt.httpStatus} · ${receipt.latencyMs}ms)`
              : `Live webhook delivered (HTTP ${receipt.httpStatus} · ${receipt.latencyMs}ms)`
            : language === 'ar'
            ? `تعذر إرسال Webhook: ${receipt.error ?? `HTTP ${receipt.httpStatus}`}`
            : `Webhook blocked/failed: ${receipt.error ?? `HTTP ${receipt.httpStatus}`}`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        setLastWebhookReceipt({
          delivered: false,
          httpStatus: null,
          latencyMs: 0,
          deliveryId: `err-${Date.now().toString(36)}`,
          timestampUtc: new Date().toISOString(),
          format: opts.payloadFormat,
          error: msg,
        });
        showToast(
          language === 'ar' ? `خطأ في إرسال Webhook: ${msg}` : `Webhook dispatch error: ${msg}`
        );
      } finally {
        setWebhookDispatching(false);
      }
    },
    [effectiveReport, language, showToast]
  );

  const deleteMission = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/missions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        setMissions((prev) => prev.filter((m) => m.id !== id));
        showToast(language === 'ar' ? 'تم حذف المهمة' : 'Mission deleted');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Delete failed';
        showToast(
          language === 'ar' ? `تعذر حذف المهمة: ${msg}` : `Failed to delete mission: ${msg}`
        );
      }
    },
    [language, showToast]
  );

  const runWatchdogSweep = useCallback(
    async (opts: { replayG5: boolean }) => {
      setWatchdogLoading(true);
      try {
        const res = await fetch('/api/watchdog/sweep', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Fault-Inject': faultInject,
          },
          body: JSON.stringify({
            replayG5: opts.replayG5,
            faultInject,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const sweep = (await res.json()) as WatchdogSweepResult;
        setLastSweep(sweep);
        await refreshMissionsAndEvents();
        showToast(
          language === 'ar'
            ? `اكتمل فحص Watchdog: تم تقييم ${sweep.evaluatedCount} مهمة وتسجيل ${sweep.transitionsCount} انتقال حالة`
            : `Watchdog sweep complete: ${sweep.evaluatedCount} evaluated, ${sweep.transitionsCount} transition(s)`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sweep failed';
        showToast(
          language === 'ar' ? `تعذر تشغيل Watchdog: ${msg}` : `Watchdog sweep failed: ${msg}`
        );
      } finally {
        setWatchdogLoading(false);
      }
    },
    [faultInject, language, refreshMissionsAndEvents, showToast]
  );

  return {
    language,
    workspaceMode,
    sandboxParams,
    setSandboxParams,
    faultInject,
    query,
    setQuery,
    citySearch,
    setCitySearch,
    citySuggestions,
    setCitySuggestions,
    citySearchLoading,
    activeCityIdx,
    setActiveCityIdx,
    showCityDropdown,
    setShowCityDropdown,
    report,
    effectiveReport,
    isLoading,
    networkError,
    toastMsg,
    showToast,
    replayG5,
    missions,
    watchdogEvents,
    lastSweep,
    watchdogLoading,
    webhookDispatching,
    lastWebhookReceipt,
    runAssessment,
    handleToggleLanguage,
    handleModeChange,
    handleFaultInjectChange,
    handleRefreshLive,
    handleSubmitQuery,
    handleSelectPreset,
    handleSelectDomain,
    handleSelectCitySuggestion,
    handleInspectMatrixCity,
    saveMission,
    deleteMission,
    runWatchdogSweep,
    dispatchWebhook,
  };
}
