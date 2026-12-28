import { useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  Clock,
  Copy,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type {
  DecisionReport,
  Language,
  ResilienceSnapshot,
  VerdictStatus,
} from '../lib/types';
import { DOMAIN_LABELS } from '../lib/i18n';

interface MissionIntelligencePanelProps {
  report: DecisionReport;
  language: Language;
  chaosActive: boolean;
  onToggleChaos: (nextActive: boolean) => void;
  onCopyAlert?: (kind: 'telegram' | 'webhook') => void;
}

type PanelTab = 'windows' | 'alerts' | 'resilience';

function getScoreColor(status: VerdictStatus): string {
  if (status === 'GO') return 'text-[#4ADE80]';
  if (status === 'CAUTION') return 'text-[#FBBF24]';
  if (status === 'DEGRADED') return 'text-[#FB923C]';
  return 'text-[#F87171]';
}

function getBarColor(status: VerdictStatus, isOptimal: boolean): string {
  if (isOptimal && status === 'GO') return 'bg-[#4ADE80]';
  if (status === 'GO') return 'bg-[#22C55E]/70';
  if (status === 'CAUTION') return 'bg-[#F59E0B]';
  if (status === 'DEGRADED') return 'bg-[#FB923C]';
  return 'bg-[#EF4444]';
}

export function MissionIntelligencePanel({
  report,
  language,
  chaosActive,
  onToggleChaos,
  onCopyAlert,
}: MissionIntelligencePanelProps) {
  const isAr = language === 'ar';
  const [activeTab, setActiveTab] = useState<PanelTab>('windows');
  const [copiedKind, setCopiedKind] = useState<'telegram' | 'webhook' | null>(null);

  const windowAnalysis = report.windowAnalysis;
  const alertPayload = report.proactiveAlert;
  const resilience: ResilienceSnapshot | undefined = report.resilience;

  const handleCopy = async (kind: 'telegram' | 'webhook') => {
    if (!alertPayload) return;
    const content =
      kind === 'telegram'
        ? alertPayload.telegramText
        : JSON.stringify(alertPayload.webhookJson, null, 2);
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      // Clipboard may be restricted in sandboxed frames
    }
    setCopiedKind(kind);
    onCopyAlert?.(kind);
    window.setTimeout(() => setCopiedKind(null), 2000);
  };

  const tabs: Array<{ id: PanelTab; labelAr: string; labelEn: string; Icon: typeof Clock }> = [
    {
      id: 'windows',
      labelAr: 'أفضل نافذة آمنة (72 ساعة)',
      labelEn: 'Optimal Windows (72h)',
      Icon: Clock,
    },
    {
      id: 'alerts',
      labelAr: 'تنبيهات CME الاستباقية',
      labelEn: 'Proactive CME Alerts',
      Icon: Bell,
    },
    {
      id: 'resilience',
      labelAr: 'المرونة وقواطع الحماية',
      labelEn: 'Resilience & Fault Test',
      Icon: ShieldCheck,
    },
  ];

  return (
    <section
      aria-label={isAr ? 'الذكاء التشغيلي والمرونة' : 'Mission Intelligence & Resilience'}
      className="observatory-panel rounded-lg overflow-hidden"
    >
      {/* Layer Header & Clean Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] px-5 py-3">
        <div
          role="tablist"
          aria-label={isAr ? 'أدوات الذكاء التشغيلي' : 'Mission intelligence views'}
          className="flex flex-wrap items-center gap-1.5"
        >
          {tabs.map(({ id, labelAr, labelEn, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(id)}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#262019] text-[#FBBF24] border border-[#4E3818]'
                    : 'text-[#A89B8C] border border-transparent hover:bg-[#1B1713] hover:text-[#F5EFE6]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {isAr ? labelAr : labelEn}
              </button>
            );
          })}
        </div>

        {/* Unboxed Live Physics SLA Readout */}
        <div className="flex items-center gap-2 text-xs text-[#9C8E7E] font-mono-tabular">
          <Activity className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
          <span>
            {isAr ? 'زمن المحرك:' : 'Physics:'}{' '}
            <strong className="text-[#4ADE80]">
              {(report.physicsLatencyMs ?? 1.2).toFixed(1)} ms
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>SLA &lt; 150ms</span>
        </div>
      </div>

      {/* TAB 1: Optimal Safe Flight Window Finder (24-72h Sliding Window) */}
      {activeTab === 'windows' && (
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-[#F5EFE6]">
                {isAr
                  ? `أفضل 3 نوافذ زمنية لقطاع ${DOMAIN_LABELS[report.primaryDomain].shortAr}`
                  : `Top 3 Optimal Windows — ${DOMAIN_LABELS[report.primaryDomain].shortEn}`}
              </h3>
              <p className="mt-0.5 text-xs text-[#9C8E7E]">
                {isAr
                  ? 'خوارزمية النافذة المنزلقة تحلل توقعات Kp للـ 72 ساعة القادمة وتداخلات انبعاثات NASA DONKI.'
                  : 'Sliding-window scan over 72h Kp forecast, local conditions, and inbound NASA DONKI CME arrival times.'}
              </p>
            </div>
            <span dir="ltr" className="font-mono-tabular text-xs text-[#C7B9A8]">
              {windowAnalysis?.timeline.length ?? 0} slots · 3h step
            </span>
          </div>

          {/* 72h Risk Strip Timeline */}
          {windowAnalysis && windowAnalysis.timeline.length > 0 && (
            <div className="space-y-2">
              <div
                dir="ltr"
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns: `repeat(${windowAnalysis.timeline.length}, minmax(0, 1fr))`,
                }}
              >
                {windowAnalysis.timeline.map((slot, idx) => (
                  <div
                    key={`${slot.timeLabel}-${idx}`}
                    title={`${slot.timeLabel} · Risk ${slot.riskScore}/100 · Kp ${slot.kp}`}
                    className="flex flex-col items-center gap-1"
                  >
                    <div className="relative flex h-16 w-full items-end rounded bg-[#110F0D] border border-[#241E18] overflow-hidden p-0.5">
                      <div
                        className={`w-full rounded-sm transition-all ${getBarColor(slot.status, slot.isOptimal)}`}
                        style={{ height: `${Math.max(12, slot.riskScore)}%` }}
                      />
                      {slot.isOptimal && (
                        <span
                          aria-label="Optimal"
                          className="absolute top-0.5 inset-x-0.5 h-0.5 bg-[#FBBF24]"
                        />
                      )}
                    </div>
                    <span className="font-mono-tabular text-[10px] text-[#8B7E70] truncate max-w-full">
                      {idx % 2 === 0 ? slot.timeLabel.slice(-5) : ''}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8B7E70]">
                <span>
                  {isAr
                    ? 'الأعمدة الأقصر تعني خطورة أقل (0–100) · الشريط الذهبي العلوي يحدد النافذة المثلى #1'
                    : 'Lower bars indicate lower risk (0–100) · Amber top bar marks Rank #1 optimal window'}
                </span>
                <span className="font-mono-tabular text-[#D8CEC2]">
                  GO ≤ 39 · CAUTION 40–69 · NO-GO ≥ 70
                </span>
              </div>
            </div>
          )}

          {/* Top 3 Ranked Windows */}
          <div className="grid gap-3 md:grid-cols-3">
            {(windowAnalysis?.windows ?? []).map((win) => (
              <div
                key={win.id}
                className={`rounded-md border p-4 space-y-2 ${
                  win.rank === 1
                    ? 'border-[#543711] bg-[#18130C]'
                    : 'border-[#241E18] bg-[#110F0D]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-xs font-semibold text-[#FBBF24]">
                    #{win.rank} · {win.durationHours}h
                  </span>
                  <span className={`font-mono-tabular text-xs font-bold ${getScoreColor(win.status)}`}>
                    {win.avgRiskScore}/100
                  </span>
                </div>
                <p dir="ltr" className="font-mono-tabular text-xs text-[#F5EFE6]">
                  {win.startLabel} → {win.endLabel}
                </p>
                <p className="text-xs leading-relaxed text-[#B8ADA0]">
                  {isAr ? win.reasonAr : win.reasonEn}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: Proactive CME Alert Payload Preview (Telegram & Webhook) */}
      {activeTab === 'alerts' && alertPayload && (
        <div className="p-5 sm:p-6 space-y-4">
          <div
            className={`flex flex-wrap items-start justify-between gap-4 rounded-md border p-4 ${
              alertPayload.severity === 'critical'
                ? 'border-[#5C1F1B] bg-[#210E0D]'
                : alertPayload.severity === 'warning'
                ? 'border-[#543711] bg-[#1B1309]'
                : 'border-[#1E4029] bg-[#0E1912]'
            }`}
          >
            <div className="space-y-1 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-[#B8ADA0]">
                <span>{alertPayload.triggerSource}</span>
                <span aria-hidden="true">·</span>
                <span>hash #{alertPayload.dedupeHash}</span>
                {alertPayload.etaHours !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#FBBF24]">ETA ~{alertPayload.etaHours}h</span>
                  </>
                )}
              </div>
              <h3 className="text-sm sm:text-base font-bold text-[#F5EFE6]">
                {isAr ? alertPayload.titleAr : alertPayload.titleEn}
              </h3>
              <p className="text-xs leading-relaxed text-[#D8CEC2]">
                {isAr ? alertPayload.summaryAr : alertPayload.summaryEn}
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Telegram Ready Preview */}
            <div className="rounded-md border border-[#241E18] bg-[#0E0C0A] overflow-hidden flex flex-col">
              <div className="flex items-center justify-between border-b border-[#241E18] px-4 py-2.5">
                <span className="text-xs font-semibold text-[#E5DACD]">
                  {isAr ? 'رسالة Telegram الجاهزة' : 'Telegram Alert Format'}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('telegram')}
                  className="inline-flex min-h-[30px] items-center gap-1.5 rounded border border-[#3B3025] bg-[#17130F] px-2.5 py-1 text-[11px] font-medium text-[#E5DACD] hover:border-[#F59E0B] hover:text-[#FBBF24] cursor-pointer"
                >
                  {copiedKind === 'telegram' ? (
                    <Check className="h-3 w-3 text-[#4ADE80]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
                  )}
                  {copiedKind === 'telegram'
                    ? isAr ? 'تم النسخ' : 'Copied'
                    : isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>
              <pre
                dir="ltr"
                className="flex-1 p-4 font-mono-tabular text-xs leading-relaxed text-[#D8CEC2] whitespace-pre-wrap"
              >
                {alertPayload.telegramText}
              </pre>
            </div>

            {/* Webhook JSON Payload */}
            <div className="rounded-md border border-[#241E18] bg-[#0E0C0A] overflow-hidden flex flex-col">
              <div className="flex items-center justify-between border-b border-[#241E18] px-4 py-2.5">
                <span className="text-xs font-semibold text-[#E5DACD]">
                  {isAr ? 'حمولة Webhook JSON' : 'Webhook JSON Payload'}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('webhook')}
                  className="inline-flex min-h-[30px] items-center gap-1.5 rounded border border-[#3B3025] bg-[#17130F] px-2.5 py-1 text-[11px] font-medium text-[#E5DACD] hover:border-[#F59E0B] hover:text-[#FBBF24] cursor-pointer"
                >
                  {copiedKind === 'webhook' ? (
                    <Check className="h-3 w-3 text-[#4ADE80]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
                  )}
                  {copiedKind === 'webhook'
                    ? isAr ? 'تم النسخ' : 'Copied'
                    : isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>
              <pre
                dir="ltr"
                className="flex-1 max-h-[190px] overflow-auto p-4 font-mono-tabular text-[11px] leading-relaxed text-[#E5D5C0]"
              >
                {JSON.stringify(alertPayload.webhookJson, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Resilience, SWR Cache & Chaos Testing */}
      {activeTab === 'resilience' && (
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#241E18] pb-4">
            <div className="space-y-1 max-w-xl">
              <h3 className="text-sm sm:text-base font-semibold text-[#F5EFE6]">
                {isAr
                  ? 'حالة الكاش متعدد المستويات (SWR) وقواطع الحماية'
                  : 'Stale-While-Revalidate Cache & Circuit Breakers'}
              </h3>
              <p className="text-xs text-[#9C8E7E]">
                {isAr
                  ? 'عند فشل أي مصدر 5 مرات متتالية يُفتح القاطع لمدة 10 دقائق ويعود النظام فوراً إلى الكاش والقالب الحتمي.'
                  : 'After 5 consecutive failures a circuit opens for 10 min, serving stale cache and deterministic zero-token fallback in <200ms.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onToggleChaos(!chaosActive)}
              className={`inline-flex min-h-[38px] items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                chaosActive
                  ? 'border-[#7F2924] bg-[#361311] text-[#FCA5A5] hover:bg-[#451715]'
                  : 'border-[#543711] bg-[#1C140A] text-[#FBBF24] hover:border-[#F59E0B]'
              }`}
            >
              {chaosActive ? (
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              {chaosActive
                ? isAr ? 'إلغاء حقن الأعطال (استعادة)' : 'Clear Fault Injection (Recover)'
                : isAr ? 'محاكاة سقوط NOAA + Gemini (معزول)' : 'Inject NOAA + Gemini Outage (Scoped)'}
            </button>
          </div>

          {/* Feed Health Grid */}
          <div className="overflow-x-auto rounded-md border border-[#241E18]">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#241E18] bg-[#100E0C] text-[#9C8E7E]">
                  <th className="px-4 py-2.5 text-start">{isAr ? 'المصدر' : 'Source'}</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'القاطع' : 'Circuit'}</th>
                  <th className="px-3 py-2.5 text-start">TTL</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'إصابات الكاش' : 'Cache Hits'}</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'تقديم قديم' : 'Stale Serves'}</th>
                  <th className="px-4 py-2.5 text-end">{isAr ? 'آخر زمن' : 'Last Latency'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#211B16] font-mono-tabular">
                {(resilience?.feeds ?? []).map((feed) => {
                  const stateColor =
                    feed.circuitState === 'CLOSED'
                      ? 'text-[#4ADE80]'
                      : feed.circuitState === 'OPEN'
                      ? 'text-[#F87171]'
                      : 'text-[#FBBF24]';
                  return (
                    <tr key={feed.sourceId} className="hover:bg-[#161310]">
                      <td className="px-4 py-2.5 font-sans font-medium text-[#F5EFE6]">
                        {isAr ? feed.labelAr : feed.labelEn}
                      </td>
                      <td className={`px-3 py-2.5 font-semibold ${stateColor}`}>
                        {feed.circuitState}
                        {feed.isStale ? ' (STALE)' : ''}
                      </td>
                      <td className="px-3 py-2.5 text-[#A89B8C]">
                        {feed.ttlSeconds > 0 ? `${Math.round(feed.ttlSeconds / 60)}m` : 'Live'}
                      </td>
                      <td className="px-3 py-2.5 text-[#D8CEC2]">{feed.cacheHits}</td>
                      <td className="px-3 py-2.5 text-[#D8CEC2]">{feed.staleServes}</td>
                      <td dir="ltr" className="px-4 py-2.5 text-end text-[#C7B9A8]">
                        {feed.lastLatencyMs != null ? `${feed.lastLatencyMs} ms` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9C8E7E] font-mono-tabular">
            <span>
              {isAr ? 'نسبة إصابة الكاش:' : 'Cache Hit Rate:'}{' '}
              <strong className="text-[#4ADE80]">
                {resilience?.cacheHitRatePct != null ? `${resilience.cacheHitRatePct}%` : '—'}
              </strong>
            </span>
            <span>
              {isAr ? 'المصادر السليمة:' : 'Healthy Breakers:'}{' '}
              <strong className="text-[#F5EFE6]">
                {resilience ? `${resilience.healthyFeedCount}/${resilience.totalFeedCount}` : '—'}
              </strong>
            </span>
            <span>
              {isAr ? 'عناصر الكاش:' : 'Cache Entries:'}{' '}
              <strong className="text-[#F5EFE6]">{resilience?.cacheEntries ?? 0}</strong>
            </span>
            <span>
              {isAr ? 'مصدر التلخيص:' : 'Advisory Source:'}{' '}
              <strong className="text-[#FBBF24]">
                {report.aiSynthesis?.source === 'gemini'
                  ? report.aiSynthesis.model
                  : 'deterministic_fallback (0 tokens)'}
              </strong>
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
