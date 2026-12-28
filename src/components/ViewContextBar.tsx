import { ArrowLeft, ArrowRight, Compass, SlidersHorizontal, Zap } from 'lucide-react';
import type { DecisionReport, Language, VerdictStatus } from '../lib/types';
import { DOMAIN_LABELS, VERDICT_LABELS } from '../lib/i18n';

interface ViewContextBarProps {
  language: Language;
  report: DecisionReport;
  workspaceMode: 'live' | 'g5' | 'sandbox';
  onReturnDecision: () => void;
  onOpenSandbox: () => void;
}

function getStatusColor(status: VerdictStatus): string {
  if (status === 'GO') return 'text-[#4ADE80]';
  if (status === 'CAUTION') return 'text-[#FBBF24]';
  if (status === 'DEGRADED') return 'text-[#FB923C]';
  return 'text-[#F87171]';
}

export function ViewContextBar({
  language,
  report,
  workspaceMode,
  onReturnDecision,
  onOpenSandbox,
}: ViewContextBarProps) {
  const isAr = language === 'ar';
  const city = isAr ? report.location.nameAr ?? report.location.name : report.location.name;
  const v = report.verdict;
  const statusGlyph = VERDICT_LABELS[v.status].glyph;

  return (
    <div className="observatory-panel rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5EFE6]">
          <Compass className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
          {city}
        </span>
        <span aria-hidden="true" className="text-[#493B2C]">·</span>
        <span className="text-[#B8ADA0]">
          {isAr ? DOMAIN_LABELS[report.primaryDomain].shortAr : DOMAIN_LABELS[report.primaryDomain].shortEn}
        </span>
        <span aria-hidden="true" className="text-[#493B2C]">·</span>
        <span className={`font-semibold ${getStatusColor(v.status)}`}>
          {statusGlyph}{' '}
          {v.status === 'GO'
            ? isAr ? 'مناسب' : 'GO'
            : v.status === 'CAUTION'
            ? isAr ? 'حذر' : 'CAUTION'
            : v.status === 'DEGRADED'
            ? isAr ? 'متدهورة' : 'DEGRADED'
            : isAr ? 'إيقاف' : 'NO-GO'}
        </span>
        <span dir="ltr" className="font-mono-tabular text-[#D8CEC2]">
          {v.riskScore}/100
        </span>
        <span aria-hidden="true" className="text-[#493B2C] hidden sm:inline">·</span>
        <span dir="ltr" className="font-mono-tabular text-[#9C8E7E] hidden sm:inline">
          Kp {report.spaceWeather.observedKp.toFixed(1)} · G{report.spaceWeather.gScale}/R{report.spaceWeather.rScale}/S{report.spaceWeather.sScale}
        </span>
        {workspaceMode === 'g5' && (
          <span className="inline-flex items-center gap-1 text-[#FCA5A5] font-medium">
            <Zap className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
            G5 Replay
          </span>
        )}
        {workspaceMode === 'sandbox' && (
          <span className="inline-flex items-center gap-1 text-[#FBBF24] font-medium">
            <SlidersHorizontal className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
            {isAr ? 'مختبر تفاعلي' : 'What-If Lab'}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {workspaceMode !== 'sandbox' && (
          <button
            type="button"
            onClick={onOpenSandbox}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#3B3025] bg-[#171411] px-3 py-1 text-xs font-medium text-[#D8CEC2] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
            {isAr ? 'محاكاة' : 'What-If'}
          </button>
        )}
        <button
          type="button"
          onClick={onReturnDecision}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#543711] bg-[#1A130A] px-3 py-1 text-xs font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B] hover:bg-[#241A0D] whitespace-nowrap cursor-pointer"
        >
          {isAr ? (
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isAr ? 'مركز القرار' : 'Decision Console'}
        </button>
      </div>
    </div>
  );
}
