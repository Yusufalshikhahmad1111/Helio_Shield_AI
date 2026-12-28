import { useCallback, useEffect, useReducer, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Compass,
  Globe2,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { PRESET_SCENARIOS, t } from './lib/i18n';
import {
  getTourCopy,
  INITIAL_TOUR_STATE,
  TOUR_STEPS,
  tourReducer,
  type TourActionId,
  type TourViewId,
} from './lib/tour';
import { VIEW_MODE_STORAGE_KEY, type ViewMode } from './lib/operatorCopy';
import { useMissionOps } from './hooks/useMissionOps';
import { TopBar } from './components/TopBar';
import { ViewContextBar } from './components/ViewContextBar';
import { IgrfVectorBanner } from './components/IgrfVectorBanner';
import { HeliosphereDiagram } from './components/HeliosphereDiagram';
import { StormSandbox } from './components/StormSandbox';
import { DecisionCard } from './components/DecisionCard';
import { AgentTracePanel } from './components/AgentTracePanel';
import { FleetOpsPanel } from './components/FleetOpsPanel';
import { MissionIntelligencePanel } from './components/MissionIntelligencePanel';
import { TelemetryCharts } from './components/TelemetryCharts';
import { CityMatrix } from './components/CityMatrix';
import { McpSpecsSection } from './components/McpSpecsSection';
import { GuidedTour } from './components/GuidedTour';
import { ComplianceReportModal } from './components/ComplianceReportModal';

const VALID_VIEWS = new Set<TourViewId>([
  'decision-console',
  'solar-telemetry',
  'city-matrix',
  'mcp-specs',
]);

export default function App() {
  const [activeView, setActiveView] = useState<TourViewId>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash.replace('#', '') as TourViewId;
      if (VALID_VIEWS.has(h)) return h;
    }
    return 'decision-console';
  });
  const [tourState, dispatchTour] = useReducer(tourReducer, INITIAL_TOUR_STATE);
  const [complianceModalOpen, setComplianceModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
        if (saved === 'simple' || saved === 'technical') return saved;
      } catch {
        // Ignore storage errors in sandboxed iframes
      }
    }
    return 'simple';
  });

  const handleChangeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignore storage errors in sandboxed iframes
      }
    }
  }, []);

  const notifyTourAction = useCallback((actionId: TourActionId) => {
    dispatchTour({ type: 'ACTION_PERFORMED', actionId });
  }, []);

  const handleNavigate = useCallback((viewId: string) => {
    const next = VALID_VIEWS.has(viewId as TourViewId)
      ? (viewId as TourViewId)
      : 'decision-console';
    setActiveView(next);
    if (typeof window !== 'undefined' && window.location.hash !== `#${next}`) {
      window.history.replaceState(null, '', `#${next}`);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const onInspectMatrixNavigate = useCallback(() => {
    if (tourState.status !== 'active') {
      handleNavigate('decision-console');
    }
  }, [tourState.status, handleNavigate]);

  const ops = useMissionOps({
    onTourAction: notifyTourAction,
    onInspectMatrixNavigate,
  });

  const {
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
  } = ops;

  const copy = t(language);
  const tourCopy = getTourCopy(language);
  const isAr = language === 'ar';

  // Optional ?tour=1 query param launcher (respects ?autostart=1 by skipping)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tour') === '1' && params.get('autostart') !== '1') {
      dispatchTour({ type: 'START' });
    }
  }, []);

  // Sync URL hash changes (browser back/forward) with dedicated view state
  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash.replace('#', '') as TourViewId;
      if (VALID_VIEWS.has(h)) {
        setActiveView(h);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Automatically switch to target view when GuidedTour steps across screens
  useEffect(() => {
    if (tourState.status !== 'active') return;
    const step = TOUR_STEPS[tourState.stepIndex];
    if (step) {
      setActiveView(step.viewId);
      if (typeof window !== 'undefined' && window.location.hash !== `#${step.viewId}`) {
        window.history.replaceState(null, '', `#${step.viewId}`);
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [tourState.status, tourState.stepIndex]);

  const mobileNavItems: Array<{ id: TourViewId; label: string }> = [
    { id: 'decision-console', label: copy.navDecision },
    { id: 'solar-telemetry', label: copy.navTelemetry },
    { id: 'city-matrix', label: copy.navCities },
    { id: 'mcp-specs', label: copy.navMcp },
  ];

  const openSandboxFromSubView = () => {
    handleModeChange('sandbox');
    handleNavigate('decision-console');
  };

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar
        language={language}
        onToggleLanguage={handleToggleLanguage}
        activeSection={activeView}
        onNavigate={handleNavigate}
      />

      <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-6">
        {/* Non-sticky Mobile Dedicated View Switcher */}
        <nav
          aria-label={isAr ? 'التنقل بين الواجهات' : 'Switch screens'}
          className="md:hidden grid grid-cols-4 gap-1.5"
        >
          {mobileNavItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNavigate(item.id)}
                className={`min-h-[38px] rounded-md px-1.5 py-1.5 text-[11px] font-medium truncate cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#261E15] text-[#FBBF24] border border-[#4E3818]'
                    : 'bg-[#13110F] text-[#B8ADA0] border border-[#241E18]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* VIEW 1: Dedicated Command & Operational Decision Console */}
        {activeView === 'decision-console' && (
          <section key="decision-console" id="decision-console" className="animate-view-enter space-y-6">
            {/* Workspace Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] pb-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <div
                  role="group"
                  aria-label={isAr ? 'وضع البيانات' : 'Telemetry mode'}
                  className="inline-flex flex-wrap items-center rounded-md border border-[#2C241C] bg-[#12100E] p-1 gap-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={workspaceMode === 'live'}
                    onClick={() => handleModeChange('live')}
                    className={`min-h-[36px] rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      workspaceMode === 'live'
                        ? 'bg-[#2A221A] text-[#FBBF24]'
                        : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                    }`}
                  >
                    {copy.modeLive}
                  </button>
                  <button
                    type="button"
                    data-tour="mode-g5"
                    aria-pressed={workspaceMode === 'g5'}
                    onClick={() => handleModeChange('g5')}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      workspaceMode === 'g5'
                        ? 'bg-[#451412] text-[#FCA5A5]'
                        : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                    {copy.modeG5}
                  </button>
                  <button
                    type="button"
                    aria-pressed={workspaceMode === 'sandbox'}
                    onClick={() => handleModeChange('sandbox')}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      workspaceMode === 'sandbox'
                        ? 'bg-[#2E200F] text-[#FBBF24]'
                        : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                    {isAr ? 'مختبر تفاعلي' : 'What-If Lab'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshLive}
                  disabled={isLoading}
                  aria-label={isAr ? 'تحديث البيانات الحية' : 'Refresh live telemetry'}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[#2F271F] bg-[#14110E] px-3 py-1.5 text-xs font-medium text-[#D8CEC2] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#F59E0B] ${isLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">
                    {isAr ? 'تحديث' : 'Refresh'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => dispatchTour({ type: 'START' })}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[#543711] bg-[#1A130A] px-3.5 py-1.5 text-xs font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B] hover:bg-[#241A0D] whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {tourCopy.launchBtn}
                </button>
              </div>

              {/* Clean Unboxed Telemetry Metadata */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9C8E7E] font-mono-tabular">
                <span>NOAA SWPC</span>
                <span aria-hidden="true">·</span>
                <span>NASA CCMC DONKI</span>
                <span aria-hidden="true">·</span>
                <span>Open-Meteo</span>
                <span aria-hidden="true">·</span>
                <span dir="ltr" className="text-[#C7B9A8]">
                  {effectiveReport.spaceWeather.generatedAtUtc.slice(0, 19).replace('T', ' ')} UTC
                </span>
              </div>
            </div>

            {/* Contextual G5 Storm Replay Banner */}
            {workspaceMode === 'g5' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#5C1F1B] bg-[#1E0D0C] px-4 py-2.5 text-xs text-[#FECACA]">
                <span>
                  {isAr
                    ? 'وضع المحاكاة التاريخية نشط: بيانات عاصفة مايو 2024 (G5 Extreme · Kp 9.0 · Bz -38.4 nT).'
                    : 'Historical Simulation Active: May 2024 G5 Superstorm Replay (Kp 9.0 · Bz -38.4 nT).'}
                </span>
                <button
                  type="button"
                  onClick={() => handleModeChange('live')}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-[#7F2924] bg-[#2D1210] px-3 py-1 text-xs font-semibold text-[#FEE2E2] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {isAr ? 'العودة للبيانات الحية' : 'Return to Live Data'}
                </button>
              </div>
            )}

            {/* Request-Scoped Fault Injection Banner */}
            {faultInject !== 'none' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#9A4E1C] bg-[#241208] px-4 py-2.5 text-xs text-[#FED7AA]">
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[#FB923C] shrink-0" aria-hidden="true" />
                  {isAr
                    ? `حقن أعطال معزول نشط لطلبك فقط (${faultInject}) — لم يتأثر أي مستخدم آخر.`
                    : `Request-scoped fault injection active (${faultInject}) — isolated from all other users.`}
                </span>
                <button
                  type="button"
                  onClick={() => handleFaultInjectChange('none')}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded border border-[#9A4E1C] bg-[#361B0D] px-3 py-1 text-xs font-semibold text-[#FDBA74] hover:border-[#4ADE80] hover:text-[#4ADE80] whitespace-nowrap cursor-pointer"
                >
                  {isAr ? 'إلغاء الحقن واستعادة المصادر' : 'Clear Fault & Recover'}
                </button>
              </div>
            )}

            {/* Interactive What-If Storm Sandbox + Request-Scoped Fault Injection */}
            {workspaceMode === 'sandbox' && (
              <StormSandbox
                language={language}
                params={sandboxParams}
                faultInject={faultInject}
                onChange={setSandboxParams}
                onActivateG5Replay={() => handleModeChange('g5')}
                onFaultInjectChange={handleFaultInjectChange}
                onReturnLive={() => handleModeChange('live')}
              />
            )}

            {/* Hero Split: Natural Language Command Console + Multi-Layer Observatory */}
            <div className="grid gap-6 lg:grid-cols-12 items-stretch">
              <div className="lg:col-span-5 flex flex-col justify-between gap-5 rounded-lg observatory-panel p-5 sm:p-6">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F5EFE6] leading-tight headline-balance">
                    {copy.heroTitle}
                  </h1>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#B8ADA0]">
                    {copy.heroSubtitle}
                  </p>
                </div>

                {/* Natural-Language Query Form */}
                <form onSubmit={handleSubmitQuery} className="space-y-3">
                  <div>
                    <label htmlFor="helioshield-query" className="sr-only">
                      {copy.queryPlaceholder}
                    </label>
                    <textarea
                      id="helioshield-query"
                      rows={3}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (query.trim() && !isLoading) {
                            void runAssessment({
                              queryText: query.trim(),
                              fallbackLocation: report.location,
                              lang: language,
                              g5Mode: replayG5,
                              useAi: workspaceMode !== 'sandbox',
                            });
                          }
                        }
                      }}
                      placeholder={copy.queryPlaceholder}
                      className="w-full resize-none rounded-md border border-[#362C22] bg-[#0C0A09] px-3.5 py-2.5 text-sm leading-relaxed text-[#F5EFE6] placeholder:text-[#786C5F] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  {/* City Quick-Search + Primary Submit CTA */}
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <label htmlFor="city-search-input" className="sr-only">
                        {copy.citySearchPlaceholder}
                      </label>
                      <Search
                        className="pointer-events-none absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-[#8B7E70]"
                        aria-hidden="true"
                      />
                      <input
                        id="city-search-input"
                        type="text"
                        role="combobox"
                        aria-expanded={showCityDropdown && citySearch.trim().length >= 2}
                        aria-autocomplete="list"
                        value={citySearch}
                        onFocus={() => setShowCityDropdown(true)}
                        onBlur={() => setTimeout(() => setShowCityDropdown(false), 180)}
                        onChange={(e) => {
                          setCitySearch(e.target.value);
                          setShowCityDropdown(true);
                        }}
                        onKeyDown={(e) => {
                          if (!showCityDropdown) return;
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setActiveCityIdx((prev) =>
                              Math.min(citySuggestions.length - 1, prev + 1)
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setActiveCityIdx((prev) => Math.max(0, prev - 1));
                          } else if (
                            e.key === 'Enter' &&
                            activeCityIdx >= 0 &&
                            citySuggestions[activeCityIdx]
                          ) {
                            e.preventDefault();
                            handleSelectCitySuggestion(citySuggestions[activeCityIdx]);
                          } else if (e.key === 'Escape') {
                            setShowCityDropdown(false);
                          }
                        }}
                        placeholder={copy.citySearchPlaceholder}
                        className="min-h-[42px] w-full rounded-md border border-[#362C22] bg-[#0C0A09] ps-9 pe-8 py-2 text-xs text-[#F5EFE6] placeholder:text-[#786C5F] focus:border-[#F59E0B] focus:outline-none"
                      />
                      {citySearch && (
                        <button
                          type="button"
                          aria-label={isAr ? 'مسح البحث' : 'Clear city search'}
                          onClick={() => {
                            setCitySearch('');
                            setCitySuggestions([]);
                            setShowCityDropdown(false);
                          }}
                          className="absolute top-1/2 -translate-y-1/2 end-2 rounded p-1 text-[#8B7E70] hover:text-[#F5EFE6] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}

                      {showCityDropdown && citySearch.trim().length >= 2 && (
                        <div className="observatory-elevated absolute z-30 mt-1 w-full rounded-md py-1">
                          {citySearchLoading ? (
                            <div className="flex items-center gap-2 px-3 py-2 text-xs text-[#A89B8C]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F59E0B]" aria-hidden="true" />
                              <span>{isAr ? 'جارٍ البحث...' : 'Searching...'}</span>
                            </div>
                          ) : citySuggestions.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-[#9C8E7E]">
                              {isAr ? 'لا توجد مدن مطابقة لهذا الاسم.' : 'No matching cities found.'}
                            </div>
                          ) : (
                            <ul role="listbox">
                              {citySuggestions.map((loc, idx) => (
                                <li
                                  key={`${loc.name}-${loc.lat}-${idx}`}
                                  role="option"
                                  aria-selected={idx === activeCityIdx}
                                >
                                  <button
                                    type="button"
                                    onMouseDown={() => handleSelectCitySuggestion(loc)}
                                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-xs text-[#F5EFE6] cursor-pointer ${
                                      idx === activeCityIdx ? 'bg-[#2A221A]' : 'hover:bg-[#241E18]'
                                    }`}
                                  >
                                    <span className="inline-flex items-center gap-1.5 truncate">
                                      <MapPin className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                                      <span className="truncate">
                                        {loc.name}
                                        {loc.country ? `, ${loc.country}` : ''}
                                      </span>
                                    </span>
                                    <span dir="ltr" className="font-mono-tabular text-[11px] text-[#A89B8C] shrink-0">
                                      MLat {loc.geomagneticLat.toFixed(1)}°
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading || !query.trim()}
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md bg-[#F59E0B] px-5 py-2 text-xs font-bold text-[#090807] transition-colors hover:bg-[#FBBF24] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FEF3C7]"
                    >
                      {isLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {isLoading ? copy.assessingBtn : copy.assessBtn}
                    </button>
                  </div>
                </form>

                {/* 4 One-Click Demo Scenario Buttons */}
                <div className="pt-1 border-t border-[#241E18]">
                  <p className="text-[11px] font-medium text-[#8B7E70] mb-2">
                    {copy.presetsLabel}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {PRESET_SCENARIOS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        data-tour={`preset-${preset.id}`}
                        onClick={() => handleSelectPreset(preset)}
                        className="min-h-[38px] rounded-md border border-[#2F271F] bg-[#171411] px-3 py-1.5 text-start text-xs font-medium text-[#D8CEC2] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] truncate cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        {isAr ? preset.labelAr : preset.labelEn}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Multi-Layer Heliosphere Observatory */}
              <div className="lg:col-span-7 flex flex-col">
                <HeliosphereDiagram
                  language={language}
                  location={effectiveReport.location}
                  spaceWeather={effectiveReport.spaceWeather}
                />
              </div>
            </div>

            {networkError && (
              <div
                role="alert"
                className="rounded-md border border-[#5C1F1B] bg-[#210E0D] px-4 py-3 text-xs text-[#FCA5A5]"
              >
                {networkError}
              </div>
            )}

            {/* Dominant Focal Anchor: Traffic-Light Decision Card */}
            <DecisionCard
              report={effectiveReport}
              language={language}
              isLoading={isLoading}
              viewMode={viewMode}
              onChangeViewMode={handleChangeViewMode}
              onSelectDomain={handleSelectDomain}
              onToggleDrawer={(isOpen) => {
                if (isOpen) {
                  notifyTourAction('toggle_causal_drawer');
                }
              }}
              onCopyBriefing={() => {
                showToast(
                  isAr
                    ? 'تم نسخ التقرير التشغيلي الكامل إلى الحافظة'
                    : 'Operational briefing copied to clipboard'
                );
              }}
              onExportPdf={() => setComplianceModalOpen(true)}
            />

            {/* Live 4-Agent Execution Trace Panel (always shown in Technical mode; 1-click switch in Simple mode) */}
            {viewMode === 'technical' ? (
              <AgentTracePanel
                language={language}
                trace={effectiveReport.trace}
                totalLatencyMs={effectiveReport.totalLatencyMs}
                lockedStatus={effectiveReport.verdict.status}
                faultInject={effectiveReport.faultInject ?? faultInject}
                staleData={effectiveReport.staleData}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#241E18] bg-[#100E0C] px-5 py-3 text-xs text-[#A89B8C]">
                <span>
                  {isAr
                    ? 'أنت الآن في الوضع المبسّط للمشغّلين (معلومات تنفيذية مباشرة بدون مصطلحات فنية).'
                    : 'You are in Simple (Operator) mode — showing plain guidance without raw telemetry jargon.'}
                </span>
                <button
                  type="button"
                  onClick={() => handleChangeViewMode('technical')}
                  className="min-h-[34px] rounded-md border border-[#3B3025] bg-[#171411] px-3 py-1 font-medium text-[#FBBF24] transition-colors hover:border-[#F59E0B] cursor-pointer whitespace-nowrap"
                >
                  {isAr ? 'عرض سجل الوكلاء والتفاصيل التقنية' : 'Show Agent Trace & Technical Telemetry'}
                </button>
              </div>
            )}

            {/* Next-View Discovery Strip */}
            <div className="grid gap-3 md:grid-cols-3 pt-1">
              {[
                {
                  id: 'solar-telemetry' as TourViewId,
                  Icon: Activity,
                  titleAr: 'القياس وأوامر الأسطول (Watchdog)',
                  titleEn: 'Telemetry, Watchdog & Fleet Ops',
                  descAr: 'المهام المحفوظة، فحص Watchdog الذاتي، حمولات MAVLink/Webhook، ورسوم L1.',
                  descEn: 'Saved missions, autonomous Watchdog sweep, Fleet JSON payloads & L1 charts.',
                },
                {
                  id: 'city-matrix' as TourViewId,
                  Icon: Globe2,
                  titleAr: 'مصفوفة المدن ومتجه IGRF-14',
                  titleEn: 'City Matrix & IGRF-14 Vector',
                  descAr: 'قارن 7 مدن مرجعية بدرجات الخطورة ومتجه المجال المغناطيسي الثلاثي.',
                  descEn: 'Compare 7 reference cities with 0–100 risk & 3D magnetic vector.',
                },
                {
                  id: 'mcp-specs' as TourViewId,
                  Icon: Terminal,
                  titleAr: 'مختبر TypeScript MCP والمواصفات',
                  titleEn: 'TypeScript MCP Explorer & Specs',
                  descAr: 'جرّب أدوات server/mcp.ts الأربع مباشرة وحمّل ملفات التوثيق الهندسي.',
                  descEn: 'Execute all 4 server/mcp.ts tools live & download engineering specs.',
                },
              ].map(({ id, Icon, titleAr, titleEn, descAr, descEn }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNavigate(id)}
                  className="observatory-panel group rounded-lg p-4 text-start transition-colors hover:border-[#543711] cursor-pointer flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#F5EFE6] group-hover:text-[#FBBF24] transition-colors">
                      <Icon className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
                      <span>{isAr ? titleAr : titleEn}</span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#9C8E7E]">
                      {isAr ? descAr : descEn}
                    </p>
                  </div>
                  {isAr ? (
                    <ArrowLeft className="h-4 w-4 text-[#6F6255] group-hover:text-[#FBBF24] mt-1 shrink-0 transition-colors" aria-hidden="true" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-[#6F6255] group-hover:text-[#FBBF24] mt-1 shrink-0 transition-colors" aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* VIEW 2: Telemetry, Fleet Actions, Autonomous Watchdog & Resilience */}
        {activeView === 'solar-telemetry' && (
          <div key="solar-telemetry" className="animate-view-enter space-y-6">
            <ViewContextBar
              language={language}
              report={effectiveReport}
              workspaceMode={workspaceMode}
              onReturnDecision={() => handleNavigate('decision-console')}
              onOpenSandbox={openSandboxFromSubView}
            />

            <FleetOpsPanel
              language={language}
              report={effectiveReport}
              missions={missions}
              watchdogEvents={watchdogEvents}
              lastSweep={lastSweep}
              watchdogLoading={watchdogLoading}
              faultInject={faultInject}
              webhookDispatching={webhookDispatching}
              lastWebhookReceipt={lastWebhookReceipt}
              onSaveMission={saveMission}
              onDeleteMission={deleteMission}
              onRunWatchdog={runWatchdogSweep}
              onDispatchWebhook={dispatchWebhook}
              onCopyPayload={() => {
                showToast(
                  isAr
                    ? 'تم نسخ حمولة أوامر الأسطول JSON إلى الحافظة'
                    : 'FleetActionAgent JSON payload copied to clipboard'
                );
              }}
            />

            <MissionIntelligencePanel
              report={effectiveReport}
              language={language}
              chaosActive={faultInject !== 'none'}
              onToggleChaos={(next) => handleFaultInjectChange(next ? 'all_fail' : 'none')}
              onCopyAlert={(kind) => {
                showToast(
                  kind === 'telegram'
                    ? isAr ? 'تم نسخ رسالة تنبيه Telegram' : 'Telegram alert copied'
                    : isAr ? 'تم نسخ حمولة Webhook JSON' : 'Webhook JSON payload copied'
                );
              }}
            />

            <TelemetryCharts
              language={language}
              spaceWeather={effectiveReport.spaceWeather}
            />
          </div>
        )}

        {/* VIEW 3: Global IGRF-14 City Matrix & 3D Geomagnetic Vector */}
        {activeView === 'city-matrix' && (
          <div key="city-matrix" className="animate-view-enter space-y-6">
            <ViewContextBar
              language={language}
              report={effectiveReport}
              workspaceMode={workspaceMode}
              onReturnDecision={() => handleNavigate('decision-console')}
              onOpenSandbox={openSandboxFromSubView}
            />

            <IgrfVectorBanner
              language={language}
              location={effectiveReport.location}
              igrfVector={effectiveReport.igrfVector}
              activeDomain={effectiveReport.primaryDomain}
              onSelectDomain={handleSelectDomain}
            />

            <CityMatrix
              language={language}
              activeLocation={effectiveReport.location}
              activeDomain={effectiveReport.primaryDomain}
              spaceWeather={effectiveReport.spaceWeather}
              onInspectCity={handleInspectMatrixCity}
            />
          </div>
        )}

        {/* VIEW 4: TypeScript MCP Explorer & Engineering Specs */}
        {activeView === 'mcp-specs' && (
          <div key="mcp-specs" className="animate-view-enter space-y-6">
            <ViewContextBar
              language={language}
              report={effectiveReport}
              workspaceMode={workspaceMode}
              onReturnDecision={() => handleNavigate('decision-console')}
              onOpenSandbox={openSandboxFromSubView}
            />

            <McpSpecsSection
              language={language}
              activeLocation={effectiveReport.location}
              activeDomain={effectiveReport.primaryDomain}
              replayG5={replayG5}
              onCopyMcp={() => {
                notifyTourAction('copy_mcp_config');
                showToast(
                  isAr
                    ? 'تم نسخ إعدادات خادم TypeScript MCP بنجاح'
                    : 'TypeScript MCP HTTP config copied to clipboard'
                );
              }}
              onDownloadSpec={(filename) => {
                showToast(
                  isAr
                    ? `تم تحميل ملف المواصفات ${filename}`
                    : `Downloaded specification ${filename}`
                );
              }}
            />
          </div>
        )}
      </main>

      {/* Quiet Attribution Footer */}
      <footer className="mt-14 border-t border-[#241E18] bg-[#0B0A08] py-6">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 text-xs text-[#8B7E70]">
          <span>HelioShield AI · {copy.footerAttribution}</span>
          <span className="font-mono-tabular">
            IGRF-14 Dipole Approximation · Deterministic 4-Agent Pipeline
          </span>
        </div>
      </footer>

      {/* Pre-Flight Compliance Print-to-PDF Certificate Modal */}
      <ComplianceReportModal
        open={complianceModalOpen}
        onClose={() => setComplianceModalOpen(false)}
        report={effectiveReport}
        language={language}
      />

      {/* Interactive Click-to-Advance Guided Tour Overlay */}
      <GuidedTour
        language={language}
        tourState={tourState}
        onNext={() => dispatchTour({ type: 'NEXT' })}
        onPrev={() => dispatchTour({ type: 'PREV' })}
        onClose={() => dispatchTour({ type: 'CLOSE' })}
        onReturnLive={() => handleModeChange('live')}
      />

      {/* Non-intrusive Operational Toast Feedback */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 end-5 z-40 max-w-sm rounded-md border border-[#543711] bg-[#16120E]/95 px-4 py-2.5 text-xs font-medium text-[#FEF3C7] shadow-xl backdrop-blur-sm"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
