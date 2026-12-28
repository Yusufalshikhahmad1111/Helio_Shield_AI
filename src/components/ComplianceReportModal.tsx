import { useEffect, useMemo } from 'react';
import { Printer, ShieldCheck, X } from 'lucide-react';
import type { DecisionReport, Language, VerdictStatus } from '../lib/types';
import { DOMAIN_LABELS, VERDICT_LABELS } from '../lib/i18n';
import { formatConfidenceLabel } from '../lib/operatorCopy';

interface ComplianceReportModalProps {
  open: boolean;
  onClose: () => void;
  report: DecisionReport;
  language: Language;
}

function makeAuditId(report: DecisionReport): string {
  const ts = report.spaceWeather.generatedAtUtc
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const loc = report.location.name
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4) || 'SITE';
  const sec = report.primaryDomain.slice(0, 3).toUpperCase();
  const score = String(report.verdict.riskScore).padStart(2, '0');
  return `HS-${ts}-${loc}-${sec}-${score}`;
}

function verdictPdfBadge(status: VerdictStatus): {
  bg: string;
  border: string;
  text: string;
} {
  if (status === 'GO') {
    return { bg: '#ECFDF5', border: '#15803D', text: '#14532D' };
  }
  if (status === 'CAUTION') {
    return { bg: '#FFFBEB', border: '#B45309', text: '#78350F' };
  }
  if (status === 'DEGRADED') {
    return { bg: '#FFF7ED', border: '#C2410C', text: '#7C2D12' };
  }
  return { bg: '#FEF2F2', border: '#B91C1C', text: '#7F1D1D' };
}

export function ComplianceReportModal({
  open,
  onClose,
  report,
  language,
}: ComplianceReportModalProps) {
  const isAr = language === 'ar';
  const { verdict, location, spaceWeather, localWeather, windowAnalysis, aiSynthesis } = report;

  const auditId = useMemo(() => makeAuditId(report), [report]);
  const issuedAtUtc = useMemo(
    () => new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
    // Regenerate timestamp when modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, auditId]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const displayCity = isAr ? location.nameAr ?? location.name : location.name;
  const displayCountry = isAr ? location.countryAr ?? location.country : location.country;
  const badge = verdictPdfBadge(verdict.status);
  const verdictText = VERDICT_LABELS[verdict.status][language];
  const confidenceText = formatConfidenceLabel(verdict.confidence, language);
  const bestWindow = windowAnalysis?.windows?.[0] ?? null;
  const maxSafeAlt = verdict.sectorOutput?.maxSafeAltitudeM;
  const dataFreshness =
    report.staleData || spaceWeather.missingFeeds.length > 0
      ? isAr
        ? `جزئي / بيانات مؤقتة (${spaceWeather.missingFeeds.join(', ') || 'degraded'})`
        : `Degraded / Partial (${spaceWeather.missingFeeds.join(', ') || 'stale cache'})`
      : spaceWeather.mode === 'g5_replay'
      ? isAr
        ? 'محاكاة تاريخية (عاصفة مايو 2024 G5)'
        : 'Historical Simulation (May 2024 G5 Replay)'
      : isAr
      ? 'حي ومحدّث (جميع المصادر متصلة)'
      : 'Live & Nominal (All primary feeds active)';

  const mitigations =
    aiSynthesis && aiSynthesis.actionableSteps.length > 0
      ? aiSynthesis.actionableSteps
      : verdict.actionableSteps.map((s) => s[language]);

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        isAr
          ? 'تقرير امتثال الطقس الفضائي قبل الرحلة'
          : 'Pre-Flight Space-Weather Compliance Certificate'
      }
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 sm:p-6 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[820px] space-y-3">
        {/* Non-printing Toolbar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3C3023] bg-[#16120E] px-4 py-3 text-xs text-[#F5EFE6] shadow-xl">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
            <span className="font-semibold">
              {isAr
                ? 'معاينة شهادة الامتثال القابلة للطباعة أو الحفظ كـ PDF'
                : 'Archival Pre-Flight Compliance Report Preview (Print-to-PDF)'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#090807] hover:bg-[#FBBF24] cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              {isAr ? 'طباعة / حفظ كـ PDF' : 'Print / Save as PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق المعاينة' : 'Close preview'}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[#3C3023] bg-[#211B16] px-3 py-1.5 text-xs text-[#E5DACD] hover:border-[#F59E0B] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              {isAr ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>

        {/* Archival High-Contrast White Document */}
        <article
          id="compliance-pdf-printable"
          dir={isAr ? 'rtl' : 'ltr'}
          className="rounded-lg border border-[#D6D3D1] bg-white text-[#111827] shadow-2xl p-6 sm:p-9 space-y-6"
        >
          {/* Header */}
          <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-[#111827] pb-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#B45309]">
                {isAr
                  ? 'شهادة امتثال وتشغيل الطقس الفضائي'
                  : 'OPERATIONAL COMPLIANCE RECORD'}
              </p>
              <h1 className="text-xl sm:text-2xl font-bold text-[#111827]">
                HelioShield AI —{' '}
                {isAr
                  ? 'تقرير الامتثال قبل المهمة'
                  : 'Pre-Flight Space-Weather Compliance Certificate'}
              </h1>
              <p className="text-xs text-[#4B5563]">
                {isAr
                  ? 'تقييم فيزيائي حتمي موثّق عبر محرك 4-Agent Neuro-Symbolic Pipeline'
                  : 'Deterministic Physics Evaluation · 4-Agent Neuro-Symbolic Pipeline'}
              </p>
            </div>

            <div className="text-xs space-y-1 text-end font-mono-tabular">
              <div>
                <span className="text-[#6B7280]">{isAr ? 'رقم التدقيق:' : 'Audit ID:'} </span>
                <span dir="ltr" className="font-bold text-[#111827]">{auditId}</span>
              </div>
              <div>
                <span className="text-[#6B7280]">{isAr ? 'وقت الإصدار:' : 'Issued:'} </span>
                <span dir="ltr" className="text-[#111827]">{issuedAtUtc}</span>
              </div>
              <div>
                <span className="text-[#6B7280]">{isAr ? 'حالة البيانات:' : 'Freshness:'} </span>
                <span className="font-semibold text-[#111827]">{dataFreshness}</span>
              </div>
            </div>
          </header>

          {/* Deterministic Verdict Highlight */}
          <section
            style={{
              backgroundColor: badge.bg,
              borderColor: badge.border,
              color: badge.text,
            }}
            className="rounded-md border-2 px-5 py-4 flex flex-wrap items-center justify-between gap-4"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">
                {isAr ? 'القرار الفيزيائي الحتمي المقفل' : 'Locked Deterministic Verdict'}
              </p>
              <p className="mt-1 text-2xl font-bold">{verdictText}</p>
              <p className="mt-1 text-xs font-medium opacity-90">
                {DOMAIN_LABELS[report.primaryDomain][language]} · {confidenceText}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-5 font-mono-tabular">
              <div className="text-center">
                <p className="text-[11px] uppercase opacity-75">
                  {isAr ? 'مؤشر الخطورة' : 'Risk Score'}
                </p>
                <p dir="ltr" className="text-2xl font-bold">
                  {verdict.riskScore}/100
                </p>
              </div>
              {typeof maxSafeAlt === 'number' && (
                <div className="text-center border-s border-current/25 ps-5">
                  <p className="text-[11px] uppercase opacity-75">
                    {isAr ? 'أقصى ارتفاع آمن' : 'Max Safe Alt'}
                  </p>
                  <p dir="ltr" className="text-2xl font-bold">
                    {maxSafeAlt > 0 ? `${maxSafeAlt} m` : '0 m'}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Mission & Geomagnetic Location Grid */}
          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#374151] border-b border-[#E5E7EB] pb-1">
              {isAr ? '1. بيانات المهمة والموقع الجغرافي والمغناطيسي' : '1. Mission & Location Profile'}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                <p className="text-[#6B7280]">{isAr ? 'المدينة / الموقع' : 'City / Site'}</p>
                <p className="mt-0.5 font-semibold text-[#111827]">
                  {displayCity}
                  {displayCountry ? `, ${displayCountry}` : ''}
                </p>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                <p className="text-[#6B7280]">{isAr ? 'الإحداثيات الجغرافية' : 'Coordinates (Lat/Lon)'}</p>
                <p dir="ltr" className="mt-0.5 font-mono-tabular font-semibold text-[#111827]">
                  {location.lat.toFixed(3)}°, {location.lon.toFixed(3)}°
                </p>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                <p className="text-[#6B7280]">
                  {isAr ? 'خط العرض المغناطيسي (IGRF-14)' : 'Magnetic Latitude (MLat)'}
                </p>
                <p dir="ltr" className="mt-0.5 font-mono-tabular font-semibold text-[#111827]">
                  {location.geomagneticLat.toFixed(2)}°
                </p>
                <p className="text-[10px] text-[#6B7280]">
                  {isAr ? 'تقريب ثنائي القطب' : 'Centered-Dipole Approx.'}
                </p>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                <p className="text-[#6B7280]">{isAr ? 'القطاع التشغيلي' : 'Operational Sector'}</p>
                <p className="mt-0.5 font-semibold text-[#111827]">
                  {DOMAIN_LABELS[report.primaryDomain][language]}
                </p>
              </div>
            </div>
          </section>

          {/* Space Weather & Local Weather Telemetry Table */}
          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#374151] border-b border-[#E5E7EB] pb-1">
              {isAr ? '2. ملخص قياسات الطقس الفضائي والمحلي' : '2. Telemetry Snapshot Summary'}
            </h2>
            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <table className="w-full border-collapse border border-[#E5E7EB]">
                <tbody>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'مؤشر Kp / مقياس NOAA' : 'Planetary Kp / Scales'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      Kp {spaceWeather.observedKp.toFixed(1)} (G{spaceWeather.gScale}/R{spaceWeather.rScale}/S{spaceWeather.sScale})
                    </td>
                  </tr>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'المجال المغناطيسي IMF Bz' : 'IMF Bz (L1)'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {spaceWeather.bzGsmNt ?? '—'} nT
                    </td>
                  </tr>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'سرعة الرياح الشمسية' : 'Solar Wind Speed'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {spaceWeather.solarWindSpeedKms ?? '—'} km/s
                    </td>
                  </tr>
                  <tr>
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'صنف الأشعة السينية GOES' : 'GOES X-Ray Class'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {spaceWeather.xrayClass}
                    </td>
                  </tr>
                </tbody>
              </table>

              <table className="w-full border-collapse border border-[#E5E7EB]">
                <tbody>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'الرياح / الهبّات السطحية' : 'Surface Wind / Gusts'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {localWeather.windSpeedMs} / {localWeather.windGustsMs} m/s
                    </td>
                  </tr>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'الغطاء السحابي' : 'Cloud Cover'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {localWeather.cloudCoverPct}%
                    </td>
                  </tr>
                  <tr className="border-b border-[#E5E7EB]">
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'الهطول المطري' : 'Precipitation'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {localWeather.precipitationMm} mm
                    </td>
                  </tr>
                  <tr>
                    <td className="bg-[#F9FAFB] px-3 py-1.5 font-medium text-[#374151]">
                      {isAr ? 'وقت القياس المرجعي' : 'Telemetry Snapshot UTC'}
                    </td>
                    <td dir="ltr" className="px-3 py-1.5 font-mono-tabular font-semibold text-end">
                      {spaceWeather.generatedAtUtc.slice(0, 19).replace('T', ' ')}Z
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Operational Mitigations & Next Optimal Window */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#374151] border-b border-[#E5E7EB] pb-1">
              {isAr ? '3. إجراءات التخفيف والتوصيات التشغيلية' : '3. Recommended Mitigations & Next Safe Window'}
            </h2>
            <ol className="space-y-1.5 text-xs text-[#1F2937] list-decimal list-inside leading-relaxed">
              {mitigations.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>

            {bestWindow && (
              <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-4 py-2.5 text-xs">
                <span className="font-bold text-[#111827]">
                  {isAr ? 'أفضل نافذة آمنة قادمة (خلال 72 ساعة): ' : 'Optimal Next Safe Window (72h Horizon): '}
                </span>
                <span dir="ltr" className="font-mono-tabular font-semibold text-[#111827]">
                  {bestWindow.startLabel} → {bestWindow.endLabel}
                </span>{' '}
                <span>
                  ({bestWindow.durationHours}h · {bestWindow.status} · avg risk {bestWindow.avgRiskScore}/100)
                </span>
                <p className="mt-1 text-[11px] text-[#4B5563]">
                  {isAr ? bestWindow.reasonAr : bestWindow.reasonEn}
                </p>
              </div>
            )}
          </section>

          {/* Explicit Disclaimer & Third-Party Attribution Footer */}
          <footer className="border-t border-[#D1D5DB] pt-3.5 text-[10px] leading-relaxed text-[#4B5563] space-y-1.5">
            <p>
              <strong className="text-[#111827]">
                {isAr ? 'إخلاء مسؤولية السلامة التشغيلية: ' : 'Operational Safety Disclaimer: '}
              </strong>
              {isAr
                ? 'هذا التقرير مخصص لدعم القرار الاستشاري فقط ولا يُعدّ تصريح طيران رسمياً. يجب التحقق من نشرات الطيران الرسمية (NOTAMs) وقوانين الطيران المحلية ومستقبلات GNSS/RTK قبل أي عملية ميدانية. حسابات خط العرض المغناطيسي تعتمد نموذج IGRF-14 Centered-Dipole Approximation (تقريب ثنائي القطب).'
                : 'This document is advisory decision support only and does not constitute formal flight clearance. Operators must verify official NOTAMs, local aviation regulations, and onboard GNSS/RTK diagnostics prior to field operations. Geomagnetic coordinates use the IGRF-14 Centered-Dipole Approximation (not full degree-13 spherical harmonics).'}
            </p>
            <p>
              <strong className="text-[#111827]">
                {isAr ? 'مصادر البيانات الخارجية: ' : 'Third-Party Data Attribution: '}
              </strong>
              NOAA Space Weather Prediction Center (SWPC) · NASA CCMC DONKI · Open-Meteo (CC BY 4.0)
            </p>
          </footer>
        </article>
      </div>
    </div>
  );
}
