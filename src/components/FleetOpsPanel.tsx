import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  Check,
  Copy,
  Loader2,
  Radar,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  DecisionReport,
  FaultInjectMode,
  Language,
  SavedMission,
  VerdictStatus,
  WatchdogSweepResult,
  WatchdogTransition,
  WebhookDeliveryReceipt,
  WebhookPayloadFormat,
} from '../lib/types';
import { DOMAIN_LABELS } from '../lib/i18n';

interface FleetOpsPanelProps {
  language: Language;
  report: DecisionReport;
  missions: SavedMission[];
  watchdogEvents: WatchdogTransition[];
  lastSweep: WatchdogSweepResult | null;
  watchdogLoading: boolean;
  faultInject: FaultInjectMode;
  webhookDispatching: boolean;
  lastWebhookReceipt: WebhookDeliveryReceipt | null;
  onSaveMission: (name: string, webhookUrl?: string, webhookFormat?: WebhookPayloadFormat) => Promise<void>;
  onDeleteMission: (id: string) => Promise<void>;
  onRunWatchdog: (opts: { replayG5: boolean }) => Promise<void>;
  onDispatchWebhook: (opts: { webhookUrl: string; payloadFormat: WebhookPayloadFormat }) => Promise<void>;
  onCopyPayload: () => void;
}

function statusClass(status: VerdictStatus | null): string {
  if (status === 'GO') return 'text-[#4ADE80]';
  if (status === 'CAUTION') return 'text-[#FBBF24]';
  if (status === 'DEGRADED') return 'text-[#FB923C]';
  if (status === 'NO_GO') return 'text-[#F87171]';
  return 'text-[#9C8E7E]';
}

export function FleetOpsPanel({
  language,
  report,
  missions,
  watchdogEvents,
  lastSweep,
  watchdogLoading,
  faultInject,
  webhookDispatching,
  lastWebhookReceipt,
  onSaveMission,
  onDeleteMission,
  onRunWatchdog,
  onDispatchWebhook,
  onCopyPayload,
}: FleetOpsPanelProps) {
  const isAr = language === 'ar';
  const [missionName, setMissionName] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [sweepWithG5, setSweepWithG5] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [payloadFormat, setPayloadFormat] = useState<WebhookPayloadFormat>('generic');

  const action = report.fleetAction;
  const defaultName = `${isAr ? report.location.nameAr ?? report.location.name : report.location.name} · ${
    isAr ? DOMAIN_LABELS[report.primaryDomain].shortAr : DOMAIN_LABELS[report.primaryDomain].shortEn
  }`;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveMission(
        missionName.trim() || defaultName,
        webhookUrl.trim() || undefined,
        payloadFormat
      );
      setMissionName('');
    } finally {
      setSaving(false);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webhookUrl.trim()) return;
    await onDispatchWebhook({
      webhookUrl: webhookUrl.trim(),
      payloadFormat,
    });
  };

  const handleCopyAction = async () => {
    if (!action) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(action, null, 2));
    } catch {
      // Clipboard may be restricted in sandboxed frames
    }
    setCopiedPayload(true);
    onCopyPayload();
    window.setTimeout(() => setCopiedPayload(false), 2000);
  };

  return (
    <section
      aria-label={isAr ? 'عمليات الأسطول والمراقب الذاتي' : 'Fleet Actions & Autonomous Watchdog'}
      className="observatory-panel rounded-lg overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Radar className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-[#F5EFE6]">
              {isAr
                ? 'أوامر الأسطول التنفيذية والمراقب الذاتي (Watchdog)'
                : 'Fleet Actions & Autonomous Watchdog'}
            </h3>
            <p className="text-xs text-[#9C8E7E]">
              {isAr
                ? 'احفظ مهامك في قاعدة الحالة الدائمة، وشغّل فحص Watchdog لاكتشاف انتقالات الحالة وإصدار أوامر MAVLink/Webhook.'
                : 'Persist fleet missions, run autonomous Watchdog sweeps to log status transitions, and inspect executable action payloads.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[#B8ADA0] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sweepWithG5}
              onChange={(e) => setSweepWithG5(e.target.checked)}
              className="accent-[#F59E0B]"
            />
            <span className="inline-flex items-center gap-1">
              <Zap className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
              {isAr ? 'محاكاة G5 أثناء الفحص' : 'G5 Replay Sweep'}
            </span>
          </label>
          <button
            type="button"
            disabled={watchdogLoading || missions.length === 0}
            onClick={() => void onRunWatchdog({ replayG5: sweepWithG5 })}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-md bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#090807] transition-colors hover:bg-[#FBBF24] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {watchdogLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Radar className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isAr ? 'تشغيل فحص Watchdog الذاتي' : 'Run Autonomous Watchdog Sweep'}
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12 p-5">
        {/* Left Column: Save Mission + Persistent Missions + Transitions */}
        <div className="lg:col-span-7 space-y-5">
          {/* Save Current Mission Form */}
          <form onSubmit={handleSave} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={missionName}
              onChange={(e) => setMissionName(e.target.value)}
              placeholder={
                isAr ? `اسم المهمة (افتراضياً: ${defaultName})` : `Mission name (default: ${defaultName})`
              }
              className="min-h-[38px] flex-1 rounded-md border border-[#362C22] bg-[#0C0A09] px-3 py-1.5 text-xs text-[#F5EFE6] placeholder:text-[#786C5F] focus:border-[#F59E0B] focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md border border-[#543711] bg-[#1C140A] px-3.5 py-1.5 text-xs font-semibold text-[#FBBF24] hover:border-[#F59E0B] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isAr ? 'حفظ المهمة الحالية' : 'Save Current Mission'}
            </button>
          </form>

          {/* Saved Missions List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#9C8E7E]">
              <span className="font-semibold text-[#D8CEC2]">
                {isAr ? 'المهام المحفوظة في قاعدة الحالة' : 'Saved Missions (State DB)'}
              </span>
              <span className="font-mono-tabular">{missions.length}</span>
            </div>

            {missions.length === 0 ? (
              <div className="rounded-md border border-dashed border-[#2C241C] bg-[#0E0C0A] p-4 text-xs text-[#9C8E7E]">
                {isAr
                  ? 'لا توجد مهام محفوظة بعد. احفظ المهمة الحالية لتفعيل مراقبة Watchdog التلقائية واكتشاف تحولات الحالة.'
                  : 'No missions saved yet. Save the active assessment above to enable autonomous Watchdog monitoring.'}
              </div>
            ) : (
              <div className="divide-y divide-[#211B16] rounded-md border border-[#241E18] bg-[#100E0C]">
                {missions.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F5EFE6] truncate">{m.name}</p>
                      <p className="text-[11px] text-[#9C8E7E] font-mono-tabular">
                        {m.location.name} · {m.sector} · {m.location.lat.toFixed(2)}, {m.location.lon.toFixed(2)}
                        {m.webhookUrl ? ` · WH:${m.webhookFormat ?? 'generic'}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className={`font-mono-tabular font-bold ${statusClass(m.lastStatus)}`}>
                        {m.lastStatus ?? 'NEW'}
                        {m.lastRiskScore != null ? ` (${m.lastRiskScore})` : ''}
                      </span>
                      <button
                        type="button"
                        aria-label={isAr ? 'حذف المهمة' : 'Delete mission'}
                        onClick={() => void onDeleteMission(m.id)}
                        className="rounded p-1 text-[#8B7E70] hover:text-[#F87171] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Watchdog Transitions Log */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9C8E7E]">
              <span className="font-semibold text-[#D8CEC2]">
                {isAr ? 'سجل تحولات Watchdog' : 'Autonomous Watchdog Transitions'}
              </span>
              {lastSweep && (
                <span className="font-mono-tabular text-[11px] text-[#FBBF24]">
                  Last sweep: {lastSweep.evaluatedCount} eval · {lastSweep.transitionsCount} transition(s)
                  {faultInject !== 'none' ? ` · ${faultInject}` : ''}
                </span>
              )}
            </div>

            {watchdogEvents.length === 0 ? (
              <p className="text-xs text-[#8B7E70]">
                {isAr
                  ? 'لم تُسجَّل انتقالات حالة بعد. فعّل خيار «محاكاة G5 أثناء الفحص» واضغط تشغيل فحص Watchdog لاختبار انتقال GO → NO_GO فوراً.'
                  : 'No state transitions recorded yet. Toggle "G5 Replay Sweep" and run Watchdog to observe GO → NO_GO transitions live.'}
              </p>
            ) : (
              <div className="max-h-[190px] overflow-auto divide-y divide-[#211B16] rounded-md border border-[#241E18] bg-[#0C0A09]">
                {watchdogEvents.slice(0, 12).map((evt) => (
                  <div
                    key={evt.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#F5EFE6]">{evt.missionName}</span>
                      <span className="mx-2 text-[#493B2C]">·</span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <span className={statusClass(evt.previousStatus)}>
                          {evt.previousStatus ?? 'NEW'}
                        </span>
                        <ArrowRight className="h-3 w-3 text-[#8B7E70]" aria-hidden="true" />
                        <span className={`font-bold ${statusClass(evt.nextStatus)}`}>
                          {evt.nextStatus}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono-tabular shrink-0">
                      <span className="text-[#FBBF24] font-semibold">
                        {evt.fleetAction.actionType}
                      </span>
                      {evt.webhookDispatch && (
                        <span
                          className={
                            evt.webhookDispatch.delivered
                              ? 'text-[#4ADE80]'
                              : 'text-[#F87171]'
                          }
                        >
                          {evt.webhookDispatch.delivered
                            ? `WH ${evt.webhookDispatch.httpStatus}`
                            : 'WH ERR'}
                        </span>
                      )}
                      <span className="text-[#8B7E70]">
                        {evt.evaluatedAtUtc.slice(11, 19)} UTC
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Executable FleetActionAgent JSON Payload */}
        <div className="lg:col-span-5 flex flex-col rounded-md border border-[#241E18] bg-[#0C0A09] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[#241E18] px-4 py-2.5 bg-[#120F0D]">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5EFE6]">
              <Terminal className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
              {action ? action.actionType : isAr ? 'حمولة الأمر' : 'Action Payload'}
            </span>
            <button
              type="button"
              disabled={!action}
              onClick={() => void handleCopyAction()}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded border border-[#3B3025] bg-[#181410] px-2.5 py-1 text-[11px] font-medium text-[#E5DACD] hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:opacity-50 cursor-pointer"
            >
              {copiedPayload ? (
                <Check className="h-3 w-3 text-[#4ADE80]" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
              )}
              {copiedPayload ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ JSON' : 'Copy JSON'}
            </button>
          </div>

          {action ? (
            <>
              <div className="border-b border-[#211B16] px-4 py-2.5 text-xs text-[#D8CEC2] leading-relaxed">
                {isAr ? action.reasonSummaryAr : action.reasonSummaryEn}
              </div>
              <pre
                dir="ltr"
                className="flex-1 max-h-[260px] overflow-auto p-3.5 font-mono-tabular text-[11px] leading-relaxed text-[#E5D5C0]"
              >
                {JSON.stringify(action, null, 2)}
              </pre>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-xs text-[#8B7E70]">
              {isAr
                ? 'شغّل تقييماً حياً لتوليد حمولة FleetActionAgent التنفيذية.'
                : 'Run a live assessment to inspect the executable FleetActionAgent payload.'}
            </div>
          )}
        </div>
      </div>

      {/* Live Outbound Webhook Dispatch Bar (SSRF-Protected, HTTPS-Only) */}
      <div className="border-t border-[#241E18] bg-[#100E0C] px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Send className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
            <h4 className="text-xs sm:text-sm font-semibold text-[#F5EFE6]">
              {isAr ? 'إرسال أمر حي عبر Webhook (HTTPS آمن)' : 'Live Webhook Dispatch'}
            </h4>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-[#9C8E7E]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#4ADE80]" aria-hidden="true" />
            {isAr
              ? 'حماية SSRF: HTTPS عام فقط · مهلة 5 ثوانٍ · يُربط تلقائياً مع المهام المحفوظة'
              : 'HTTPS-only · Private IPs blocked · 5s timeout · Attached to saved Watchdog missions'}
          </span>
        </div>

        <form onSubmit={handleDispatch} className="grid gap-2.5 sm:grid-cols-12">
          <input
            type="url"
            dir="ltr"
            data-testid="webhook-url-input"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://webhook.site/... or Discord Webhook URL"
            className="sm:col-span-6 min-h-[38px] rounded-md border border-[#362C22] bg-[#0C0A09] px-3 py-1.5 text-xs text-[#F5EFE6] placeholder:text-[#786C5F] focus:border-[#F59E0B] focus:outline-none font-mono-tabular"
          />

          <select
            aria-label={isAr ? 'تنسيق الحمولة' : 'Webhook payload format'}
            value={payloadFormat}
            onChange={(e) => setPayloadFormat(e.target.value as WebhookPayloadFormat)}
            className="sm:col-span-3 min-h-[38px] rounded-md border border-[#362C22] bg-[#0C0A09] px-3 py-1.5 text-xs text-[#F5EFE6] focus:border-[#F59E0B] focus:outline-none cursor-pointer"
          >
            <option value="generic">Generic JSON / webhook.site</option>
            <option value="discord">Discord</option>
            <option value="slack">Slack</option>
          </select>

          <button
            type="submit"
            data-testid="send-webhook-btn"
            disabled={webhookDispatching || !webhookUrl.trim()}
            className="sm:col-span-3 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md bg-[#F59E0B] px-4 py-1.5 text-xs font-bold text-[#090807] transition-colors hover:bg-[#FBBF24] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {webhookDispatching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isAr ? 'إرسال أمر حي' : 'Send Live Action'}
          </button>
        </form>

        {lastWebhookReceipt && (
          <div
            role="status"
            data-testid="webhook-receipt"
            className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2 text-xs font-mono-tabular ${
              lastWebhookReceipt.delivered
                ? 'border-[#1E4029] bg-[#0E1B12] text-[#86EFAC]'
                : 'border-[#5C1F1B] bg-[#210E0D] text-[#FCA5A5]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {lastWebhookReceipt.delivered ? (
                <Check className="h-3.5 w-3.5 text-[#4ADE80] shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 text-[#F87171] shrink-0" aria-hidden="true" />
              )}
              {lastWebhookReceipt.delivered ? (
                <span dir="ltr">
                  HTTP {lastWebhookReceipt.httpStatus} OK · {lastWebhookReceipt.latencyMs}ms · ID: {lastWebhookReceipt.deliveryId}
                </span>
              ) : (
                <span>
                  {lastWebhookReceipt.httpStatus ? `HTTP ${lastWebhookReceipt.httpStatus} · ` : ''}
                  {lastWebhookReceipt.error ?? (isAr ? 'فشل الإرسال' : 'Dispatch failed')}
                </span>
              )}
            </span>
            <span dir="ltr" className="text-[11px] opacity-80">
              {lastWebhookReceipt.format.toUpperCase()} · {lastWebhookReceipt.timestampUtc.slice(11, 19)} UTC
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
