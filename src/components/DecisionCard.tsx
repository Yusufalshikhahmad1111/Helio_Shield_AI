import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Loader2,
  ShieldCheck,
  XOctagon,
} from 'lucide-react';
import type {
  DecisionReport,
  Language,
  OperationalDomain,
  VerdictStatus,
} from '../lib/types';
import { DOMAIN_LABELS, t, VERDICT_LABELS } from '../lib/i18n';
import {
  buildOperatorSummary,
  formatConfidenceLabel,
  stripDuplicateWarningPrefix,
  type ViewMode,
} from '../lib/operatorCopy';

interface DecisionCardProps {
  report: DecisionReport;
  language: Language;
  isLoading?: boolean;
  viewMode?: ViewMode;
  onChangeViewMode?: (mode: ViewMode) => void;
  onSelectDomain: (domain: OperationalDomain) => void;
  onToggleDrawer?: (isOpen: boolean) => void;
  onCopyBriefing?: () => void;
  onExportPdf?: () => void;
}

const VERDICT_STYLES: Record<
  VerdictStatus,
  {
    surface: string;
    border: string;
    accentText: string;
    headingText: string;
    Icon: typeof CheckCircle2;
  }
> = {
  GO: {
    surface: 'bg-[#0E1B12]',
    border: 'border-[#1E4029]',
    accentText: 'text-[#4ADE80]',
    headingText: 'text-[#DCFCE7]',
    Icon: CheckCircle2,
  },
  CAUTION: {
    surface: 'bg-[#1D150A]',
    border: 'border-[#543711]',
    accentText: 'text-[#FBBF24]',
    headingText: 'text-[#FEF3C7]',
    Icon: AlertTriangle,
  },
  NO_GO: {
    surface: 'bg-[#210E0D]',
    border: 'border-[#5C1F1B]',
    accentText: 'text-[#F87171]',
    headingText: 'text-[#FEE2E2]',
    Icon: XOctagon,
  },
  DEGRADED: {
    surface: 'bg-[#1F1711]',
    border: 'border-[#6E4423]',
    accentText: 'text-[#FB923C]',
    headingText: 'text-[#FFEDD5]',
    Icon: AlertTriangle,
  },
};

const DOMAINS_ORDER: OperationalDomain[] = [
  'drone',
  'agriculture_rtk',
  'hf_radio',
  'aurora',
];

export function DecisionCard({
  report,
  language,
  isLoading = false,
  viewMode = 'simple',
  onChangeViewMode,
  onSelectDomain,
  onToggleDrawer,
  onCopyBriefing,
  onExportPdf,
}: DecisionCardProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedBriefing, setCopiedBriefing] = useState(false);
  const isSimple = viewMode === 'simple';
  const copy = t(language);
  const { verdict, location, spaceWeather, localWeather, aiSynthesis, aiError } = report;
  const style = VERDICT_STYLES[verdict.status];
  const StatusIcon = style.Icon;
  const verdictLabel = VERDICT_LABELS[verdict.status][language];
  const operatorSummary = buildOperatorSummary(report, language);
  const confidenceLabel = formatConfidenceLabel(verdict.confidence, language);

  const riskBarColor =
    verdict.status === 'GO'
      ? 'bg-[#4ADE80]'
      : verdict.status === 'CAUTION'
      ? 'bg-[#F59E0B]'
      : verdict.status === 'DEGRADED'
      ? 'bg-[#FB923C]'
      : 'bg-[#EF4444]';

  const rawWarningBody =
    aiSynthesis?.earlyWarningNote ||
    (spaceWeather.southwardBzAlert
      ? language === 'ar'
        ? `رُصد انعطاف جنوبي للمجال المغناطيسي (Bz = ${spaceWeather.bzGsmNt} nT) مع رياح شمسية سريعة (${spaceWeather.solarWindSpeedKms} كم/ثا) — يُحتمل تصاعد العاصفة خلال 30–90 دقيقة.`
        : `L1 telemetry shows southward Bz (${spaceWeather.bzGsmNt} nT) and fast solar wind (${spaceWeather.solarWindSpeedKms} km/s) — geomagnetic escalation possible within 30–90 min.`
      : '');
  const warningBody = isSimple
    ? operatorSummary.earlyWarningPlain
    : stripDuplicateWarningPrefix(rawWarningBody);

  const displayCity =
    language === 'ar'
      ? location.nameAr ?? location.name
      : location.name;
  const displayCountry =
    language === 'ar'
      ? location.countryAr ?? location.country
      : location.country;

  const stepsToRender = isSimple
    ? operatorSummary.actions
    : aiSynthesis && aiSynthesis.actionableSteps.length > 0
    ? aiSynthesis.actionableSteps
    : verdict.actionableSteps.map((s) => s[language]);

  const executiveText = isSimple
    ? operatorSummary.meaning
    : aiSynthesis?.executiveSummary ||
      verdict.primaryReasons.map((r) => r[language]).join(' ');

  const handleCopyBriefing = async () => {
    const metricsSummary = verdict.keyMetrics
      .map(
        (m) =>
          `${language === 'ar' ? m.labelAr : m.labelEn}: ${m.value}${m.unit ? ` ${m.unit}` : ''}`
      )
      .join(' | ');
    const briefingText = [
      `HelioShield AI — ${DOMAIN_LABELS[report.primaryDomain][language]}`,
      `${displayCity}${displayCountry ? `, ${displayCountry}` : ''} (MLat ${location.geomagneticLat.toFixed(2)}°)`,
      `Verdict: ${verdictLabel}`,
      metricsSummary,
      executiveText,
      ...stepsToRender.map((s, idx) => `${idx + 1}. ${s}`),
      `UTC: ${spaceWeather.generatedAtUtc}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(briefingText);
    } catch {
      // Clipboard may be restricted in sandboxed frames
    }
    setCopiedBriefing(true);
    onCopyBriefing?.();
    window.setTimeout(() => setCopiedBriefing(false), 2000);
  };

  return (
    <article
      aria-label={verdictLabel}
      className="observatory-panel rounded-lg overflow-hidden"
    >
      {/* Cross-Sector Segmented Domain Tabs (Interactive Buttons) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] px-5 py-3">
        <div
          role="tablist"
          data-tour="domain-tabs"
          aria-label={copy.allDomainsTitle}
          className="flex flex-wrap items-center gap-1.5"
        >
          {DOMAINS_ORDER.map((dom) => {
            const isSelected = report.primaryDomain === dom;
            const domVerdict = report.allDomainVerdicts[dom];
            const domColor =
              domVerdict.status === 'GO'
                ? 'text-[#4ADE80]'
                : domVerdict.status === 'CAUTION'
                ? 'text-[#FBBF24]'
                : domVerdict.status === 'DEGRADED'
                ? 'text-[#FB923C]'
                : 'text-[#F87171]';
            const domGlyph = VERDICT_LABELS[domVerdict.status].glyph;

            return (
              <button
                key={dom}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSelectDomain(dom)}
                className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                  isSelected
                    ? 'bg-[#262019] text-[#F5EFE6] border border-[#493B2C]'
                    : 'bg-transparent text-[#A89B8C] border border-transparent hover:bg-[#1B1713] hover:text-[#F5EFE6]'
                }`}
              >
                <span className={`${domColor} inline-block me-1.5`} aria-hidden="true">
                  {domGlyph}
                </span>
                {language === 'ar' ? DOMAIN_LABELS[dom].shortAr : DOMAIN_LABELS[dom].shortEn}
              </button>
            );
          })}
        </div>

        {/* Right Controls: Dual View Mode Toggle + Clean Location Metadata */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#9C8E7E]">
          {onChangeViewMode && (
            <div
              role="group"
              data-testid="view-mode-toggle"
              aria-label={language === 'ar' ? 'نمط العرض' : 'Display mode'}
              className="inline-flex items-center rounded-md border border-[#2C241C] bg-[#0F0D0B] p-0.5 gap-0.5"
            >
              <button
                type="button"
                aria-pressed={isSimple}
                onClick={() => onChangeViewMode('simple')}
                className={`min-h-[30px] rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isSimple
                    ? 'bg-[#2A221A] text-[#FBBF24]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                {language === 'ar' ? 'مبسّط (للمشغّلين)' : 'Simple (Operator)'}
              </button>
              <button
                type="button"
                aria-pressed={!isSimple}
                onClick={() => onChangeViewMode('technical')}
                className={`min-h-[30px] rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  !isSimple
                    ? 'bg-[#2A221A] text-[#FBBF24]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                {language === 'ar' ? 'تقني (هندسي)' : 'Technical (Engineer)'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#E5DACD]">
              {displayCity}
              {displayCountry ? `, ${displayCountry}` : ''}
            </span>
            {!isSimple && (
              <>
                <span aria-hidden="true">·</span>
                <span dir="ltr" className="font-mono-tabular">
                  {location.lat.toFixed(2)}°, {location.lon.toFixed(2)}°
                </span>
                <span aria-hidden="true">·</span>
                <span dir="ltr" className="font-mono-tabular text-[#FBBF24]">
                  MLat {location.geomagneticLat.toFixed(2)}°
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Primary Traffic-Light Verdict Banner */}
      <div className={`border-b ${style.border} ${style.surface} px-6 py-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 max-w-3xl">
            <StatusIcon
              className={`mt-0.5 h-7 w-7 shrink-0 ${style.accentText}`}
              aria-hidden="true"
            />
            <div>
              <p className="text-xs font-medium text-[#B8ADA0] flex flex-wrap items-center gap-x-2">
                <span>{DOMAIN_LABELS[report.primaryDomain][language]}</span>
                {!isSimple && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {aiSynthesis?.source === 'gemini'
                        ? `${copy.aiBriefingTitle} (${aiSynthesis.model})`
                        : copy.deterministicOnlyLabel}
                    </span>
                  </>
                )}
                {isLoading && (
                  <span className="inline-flex items-center gap-1 text-[#FBBF24]">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    {language === 'ar' ? 'جارٍ التحديث...' : 'Updating...'}
                  </span>
                )}
              </p>
              <h2
                className={`mt-1 text-2xl sm:text-3xl font-bold tracking-tight ${style.headingText}`}
              >
                {verdictLabel}
              </h2>
              {isSimple && (
                <p className="mt-2 text-xs font-semibold text-[#FBBF24]">
                  {operatorSummary.questionTitle}
                </p>
              )}
              <p className={`${isSimple ? 'mt-1' : 'mt-2.5'} text-sm sm:text-[15px] leading-relaxed text-[#E9E0D5]`}>
                {executiveText}
              </p>
            </div>
          </div>

          {/* Right Controls: 0-100 Weighted Risk Gauge + Copy Operational Briefing */}
          <div className="flex flex-col items-end gap-2.5 shrink-0 min-w-[200px]">
            <div className="w-full max-w-[220px] rounded-md border border-[#2C241C] bg-[#0F0D0B]/90 px-3 py-2">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-[#A89B8C]">
                  {language === 'ar' ? 'مؤشر الخطورة الموزون' : 'Weighted Risk Score'}
                </span>
                <span dir="ltr" className={`font-mono-tabular text-base font-bold ${style.accentText}`}>
                  {verdict.riskScore}/100
                </span>
              </div>
              <div dir="ltr" className="mt-1.5 h-1.5 w-full rounded-full bg-[#241E18] overflow-hidden">
                <div
                  data-testid="risk-progress-bar"
                  data-verdict-status={verdict.status}
                  className={`h-full transition-all duration-300 ${riskBarColor}`}
                  style={{ width: `${Math.max(4, Math.min(100, verdict.riskScore))}%` }}
                />
              </div>
              {verdict.sectorOutput && (
                <p className="mt-1.5 text-[11px] font-medium text-[#E5DACD] truncate">
                  {language === 'ar'
                    ? verdict.sectorOutput.headlineAr
                    : verdict.sectorOutput.headlineEn}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <span
                data-testid="confidence-badge"
                className="inline-flex items-center gap-1 text-[11px] text-[#B8ADA0]"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                {confidenceLabel}
              </span>
              {onExportPdf && (
                <button
                  type="button"
                  data-testid="export-compliance-pdf-btn"
                  onClick={onExportPdf}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#543711] bg-[#1C140A] px-3 py-1 text-xs font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B] hover:bg-[#241A0D] whitespace-nowrap cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                  {language === 'ar' ? 'تصدير تقرير امتثال PDF' : 'Export Compliance PDF'}
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyBriefing}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#3B3025] bg-[#14110E]/85 px-3 py-1 text-xs font-medium text-[#E5DACD] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] whitespace-nowrap cursor-pointer"
              >
                {copiedBriefing ? (
                  <Check className="h-3.5 w-3.5 text-[#4ADE80]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                )}
                {copiedBriefing
                  ? copy.copied
                  : language === 'ar'
                  ? 'نسخ التقرير'
                  : 'Copy Briefing'}
              </button>
            </div>
          </div>
        </div>

        {/* Early Warning Note (single prefix guaranteed) */}
        {warningBody && (
          <div
            data-testid="early-warning-banner"
            className="mt-4 rounded-md border border-[#5C3B10] bg-[#161008]/80 px-4 py-2.5 text-xs sm:text-sm text-[#FDE68A]"
          >
            <span className="font-semibold text-[#FBBF24]">
              {copy.earlyWarningTitle}:{' '}
            </span>
            {warningBody}
          </div>
        )}

        {/* Transparent Gemini API error note if AI synthesis wasn't available (Technical mode) */}
        {!isSimple && aiError && !aiSynthesis && (
          <p className="mt-3 text-xs text-[#B8ADA0]">
            {aiError}
          </p>
        )}
      </div>

      {/* Summary Strip: Plain Facts (Simple) OR 4 Technical Metrics (Technical) */}
      {isSimple ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 divide-[#241E18] border-b border-[#241E18] bg-[#100E0C]">
            {operatorSummary.quickFacts.map((fact, idx) => {
              const toneColor =
                fact.tone === 'bad'
                  ? 'text-[#F87171]'
                  : fact.tone === 'warn'
                  ? 'text-[#FBBF24]'
                  : 'text-[#4ADE80]';
              return (
                <div
                  key={fact.label}
                  className={`px-5 py-4 ${
                    idx > 0 ? 'sm:border-s sm:border-[#241E18]' : ''
                  }`}
                >
                  <p className="text-xs text-[#9C8E7E]">{fact.label}</p>
                  <p className={`mt-1 text-base sm:text-lg font-bold ${toneColor}`}>
                    {fact.value}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="p-6">
            <h3 className="text-sm font-semibold text-[#F5EFE6]">
              {language === 'ar' ? 'ماذا تفعل الآن؟' : 'What to do now'}
            </h3>
            <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#E5DACD]">
              {operatorSummary.actions.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="font-mono-tabular text-xs font-semibold text-[#F59E0B] mt-1 shrink-0">
                    0{i + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
            {onChangeViewMode && (
              <p className="mt-5 text-xs text-[#9C8E7E]">
                {language === 'ar'
                  ? 'هل تحتاج البيانات الخام ومعادلة الخطورة؟ '
                  : 'Need raw solar metrics and equation weights? '}
                <button
                  type="button"
                  onClick={() => onChangeViewMode('technical')}
                  className="font-medium text-[#FBBF24] underline underline-offset-4 hover:text-[#FDE68A] cursor-pointer"
                >
                  {language === 'ar' ? 'التبديل إلى الوضع التقني' : 'Switch to Technical mode'}
                </button>
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          {/* 4 Key Tabular-Nums Domain Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 divide-[#241E18] border-b border-[#241E18] bg-[#100E0C]">
            {verdict.keyMetrics.map((metric, idx) => {
              const valColor =
                metric.severity === 'critical'
                  ? 'text-[#F87171]'
                  : metric.severity === 'warn'
                  ? 'text-[#FBBF24]'
                  : 'text-[#F5EFE6]';
              return (
                <div
                  key={metric.labelEn}
                  className={`px-5 py-4 ${
                    idx > 0 ? 'lg:border-s lg:border-[#241E18]' : ''
                  }`}
                >
                  <p className="text-xs text-[#9C8E7E]">
                    {language === 'ar' ? metric.labelAr : metric.labelEn}
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className={`font-mono-tabular text-2xl font-bold ${valColor}`}>
                      {metric.value}
                    </span>
                    {metric.unit && (
                      <span className="font-mono-tabular text-xs text-[#8B7E70]">
                        {metric.unit}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Auditable Weighted Risk Equation Factor Breakdown */}
          {verdict.riskFactors && verdict.riskFactors.length > 0 && (
            <div className="border-b border-[#241E18] bg-[#110F0D] px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-[11px] font-semibold text-[#A89B8C]">
                  {language === 'ar'
                    ? 'تفصيل أوزان معادلة الخطورة الحتمية (Risk = Σ wᵢ · fᵢ)'
                    : 'Weighted Risk Equation Breakdown (Risk = Σ wᵢ · fᵢ)'}
                </span>
                {verdict.sectorOutput && (
                  <span dir="ltr" className="font-mono-tabular text-[11px] text-[#FBBF24]">
                    {language === 'ar' ? verdict.sectorOutput.badgeAr : verdict.sectorOutput.badgeEn}
                  </span>
                )}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                {verdict.riskFactors.map((f) => (
                  <div key={f.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="text-[#C7B9A8] truncate">
                        {language === 'ar' ? f.labelAr : f.labelEn}
                      </span>
                      <span dir="ltr" className="font-mono-tabular text-[#8B7E70] shrink-0">
                        {f.weightPct}%
                      </span>
                    </div>
                    <div dir="ltr" className="h-1.5 w-full rounded-full bg-[#241E18] overflow-hidden">
                      <div
                        className={`h-full ${
                          f.normalizedRisk >= 70
                            ? 'bg-[#EF4444]'
                            : f.normalizedRisk >= 40
                            ? 'bg-[#F59E0B]'
                            : 'bg-[#4ADE80]'
                        }`}
                        style={{ width: `${Math.max(3, f.normalizedRisk)}%` }}
                      />
                    </div>
                    <div dir="ltr" className="flex justify-between font-mono-tabular text-[10px] text-[#8B7E70]">
                      <span>{f.rawDisplay}</span>
                      <span className="text-[#D8CEC2]">+{f.contribution.toFixed(1)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actionable Checklist + Physical Basis */}
          <div className="grid gap-6 p-6 md:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F5EFE6]">
                {copy.actionStepsTitle}
              </h3>
              <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#D8CEC2]">
                {stepsToRender.map((step, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="font-mono-tabular text-xs font-semibold text-[#F59E0B] mt-1 shrink-0">
                      0{i + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-[#F5EFE6]">
                  {copy.primaryReasonsTitle}
                </h3>
                <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#C7B9A8]">
                  {verdict.primaryReasons.map((r) => (
                    <li key={r.code} className="leading-relaxed">
                      {r[language]}
                    </li>
                  ))}
                </ul>
              </div>

              {verdict.scientificCaveats.length > 0 && (
                <div className="border-t border-[#241E18] pt-3.5">
                  <h4 className="text-xs font-semibold text-[#A89B8C]">
                    {copy.caveatsTitle}
                  </h4>
                  {verdict.scientificCaveats.map((c, idx) => (
                    <p key={idx} className="mt-1.5 text-xs leading-relaxed text-[#8E8173]">
                      {c[language]}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Expandable "Behind the Science & Telemetry" Causal Drawer */}
          <div className="border-t border-[#241E18] bg-[#0E0C0A]">
        <button
          type="button"
          data-tour="causal-drawer"
          aria-expanded={drawerOpen}
          onClick={() => {
            const next = !drawerOpen;
            setDrawerOpen(next);
            onToggleDrawer?.(next);
          }}
          className="flex w-full min-h-[44px] items-center justify-between px-6 py-3 text-xs font-medium text-[#D4C5B4] transition-colors hover:bg-[#161310] hover:text-[#FBBF24] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F59E0B]"
        >
          <span>
            {drawerOpen ? copy.drawerToggleOpen : copy.drawerToggleClosed}
          </span>
          {drawerOpen ? (
            <ChevronUp className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
          )}
        </button>

        {drawerOpen && (
          <div className="border-t border-[#241E18] px-6 py-5 space-y-5">
            {/* Causal Solar Story */}
            {aiSynthesis?.causalSolarStory && (
              <div>
                <h4 className="text-xs font-semibold text-[#FBBF24]">
                  {language === 'ar'
                    ? 'القصة السببية: من الشمس إلى موقعك'
                    : 'Causal Chain: Sun → L1 → Magnetosphere → Local Weather'}
                </h4>
                <p className="mt-1.5 text-sm leading-relaxed text-[#D8CEC2]">
                  {aiSynthesis.causalSolarStory}
                </p>
              </div>
            )}

            {/* 3-Column Raw Telemetry Provenance */}
            <div className="grid gap-5 md:grid-cols-3 text-xs">
              <div>
                <h4 className="font-semibold text-[#F5EFE6]">
                  {copy.localWeatherTitle}
                </h4>
                <dl className="mt-2 space-y-1.5 text-[#A89B8C] font-mono-tabular">
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'الغطاء السحابي' : 'Cloud Cover'}</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">{localWeather.cloudCoverPct}%</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'الرياح / الهبّات' : 'Wind / Gusts'}</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">
                      {localWeather.windSpeedMs} / {localWeather.windGustsMs} m/s
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'الهطول' : 'Precipitation'}</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">{localWeather.precipitationMm} mm</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'زاوية الشمس' : 'Solar Elevation'}</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">
                      {localWeather.solarElevationDeg}° ({localWeather.twilightState})
                    </dd>
                  </div>
                </dl>
              </div>

              <div>
                <h4 className="font-semibold text-[#F5EFE6]">
                  {language === 'ar'
                    ? 'إحداثيات IGRF-14 (تقريب ثنائي القطب)'
                    : 'IGRF-14 Centered-Dipole & L1 State'}
                </h4>
                <dl className="mt-2 space-y-1.5 text-[#A89B8C] font-mono-tabular">
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'العرض المغناطيسي (تقريبي)' : 'MagLat (Dipole)'}</dt>
                    <dd dir="ltr" className="text-[#FBBF24]">{location.geomagneticLat.toFixed(2)}°</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'أدنى Kp للشفق' : 'MinKp Aurora'}</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">{location.minKpAurora.toFixed(1)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt dir="ltr">L1 IMF Bz / Bt</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">
                      {spaceWeather.bzGsmNt ?? '—'} / {spaceWeather.btNt ?? '—'} nT
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt dir="ltr">GOES X-Ray / Protons</dt>
                    <dd dir="ltr" className="text-[#F5EFE6]">
                      {spaceWeather.xrayClass} · {spaceWeather.protonFluxPfu ?? '—'} pfu
                    </dd>
                  </div>
                  {report.igrfVector && (
                    <>
                      <div className="flex justify-between gap-2">
                        <dt dir="ltr">IGRF-14 D / I</dt>
                        <dd dir="ltr" className="text-[#FBBF24]">
                          {report.igrfVector.declinationDeg.toFixed(2)}° / {report.igrfVector.inclinationDeg.toFixed(2)}°
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt dir="ltr">Field F / H (nT)</dt>
                        <dd dir="ltr" className="text-[#F5EFE6]">
                          {report.igrfVector.intensityNt.toLocaleString('en-US')} / {report.igrfVector.horizontalNt.toLocaleString('en-US')}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </div>

              <div>
                <h4 className="font-semibold text-[#F5EFE6]">{copy.freshnessTitle}</h4>
                <dl className="mt-2 space-y-1.5 text-[#A89B8C] font-mono-tabular">
                  <div className="flex justify-between gap-2">
                    <dt>Snapshot</dt>
                    <dd dir="ltr" className="text-[#F5EFE6] truncate">
                      {spaceWeather.generatedAtUtc.slice(0, 19).replace('T', ' ')}Z
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Weather</dt>
                    <dd dir="ltr" className="text-[#F5EFE6] truncate">
                      {localWeather.source}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>{language === 'ar' ? 'المصادر المفقودة' : 'Missing Feeds'}</dt>
                    <dd className={spaceWeather.missingFeeds.length > 0 ? 'text-[#FBBF24]' : 'text-[#4ADE80]'}>
                      {spaceWeather.missingFeeds.length > 0
                        ? spaceWeather.missingFeeds.join(', ')
                        : language === 'ar'
                        ? 'لا يوجد (كاملة)'
                        : 'None (All live)'}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        )}
          </div>
        </>
      )}
    </article>
  );
}
