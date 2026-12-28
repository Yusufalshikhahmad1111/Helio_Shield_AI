import {
  Activity,
  Cpu,
  Database,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type {
  AgentTraceStep,
  CircuitState,
  FaultInjectMode,
  Language,
  VerdictStatus,
} from '../lib/types';

interface AgentTracePanelProps {
  language: Language;
  trace?: AgentTraceStep[];
  totalLatencyMs?: number;
  lockedStatus: VerdictStatus;
  faultInject?: FaultInjectMode;
  staleData?: boolean;
}

const AGENT_META: Record<
  AgentTraceStep['agent'],
  { labelAr: string; labelEn: string; roleAr: string; roleEn: string; Icon: typeof Activity }
> = {
  TelemetryAgent: {
    labelAr: 'وكيل القياس',
    labelEn: 'TelemetryAgent',
    roleAr: 'جلب متوازٍ + كاش + قواطع',
    roleEn: 'Parallel fetch · SWR · Breakers',
    Icon: Database,
  },
  PhysicsGuardrailAgent: {
    labelAr: 'حارس الفيزياء',
    labelEn: 'PhysicsGuardrailAgent',
    roleAr: 'حتمي (بدون LLM) + قفل القرار',
    roleEn: 'Deterministic · Locked Verdict',
    Icon: Lock,
  },
  MitigationPlannerAgent: {
    labelAr: 'مخطط التخفيف',
    labelEn: 'MitigationPlannerAgent',
    roleAr: 'نوافذ 72س + Gemini / بديل حتمي',
    roleEn: '72h Window + Gemini / Fallback',
    Icon: Cpu,
  },
  FleetActionAgent: {
    labelAr: 'وكيل أوامر الأسطول',
    labelEn: 'FleetActionAgent',
    roleAr: 'توليد JSON تشغيلي',
    roleEn: 'Executable Action Payload',
    Icon: Terminal,
  },
};

const AGENT_ORDER: AgentTraceStep['agent'][] = [
  'TelemetryAgent',
  'PhysicsGuardrailAgent',
  'MitigationPlannerAgent',
  'FleetActionAgent',
];

function statusTextClass(status: AgentTraceStep['status']): string {
  switch (status) {
    case 'ok':
      return 'text-[#4ADE80]';
    case 'fallback':
      return 'text-[#FBBF24]';
    case 'blocked':
      return 'text-[#FB923C]';
    case 'degraded':
      return 'text-[#F87171]';
    default:
      return 'text-[#8B7E70]';
  }
}

function circuitTextClass(state?: CircuitState): string {
  if (state === 'OPEN') return 'text-[#F87171]';
  if (state === 'HALF_OPEN') return 'text-[#FBBF24]';
  return 'text-[#4ADE80]';
}

function verdictTextClass(status?: VerdictStatus): string {
  if (status === 'GO') return 'text-[#4ADE80]';
  if (status === 'CAUTION') return 'text-[#FBBF24]';
  if (status === 'DEGRADED') return 'text-[#FB923C]';
  return 'text-[#F87171]';
}

export function AgentTracePanel({
  language,
  trace = [],
  totalLatencyMs,
  lockedStatus,
  faultInject = 'none',
  staleData = false,
}: AgentTracePanelProps) {
  const isAr = language === 'ar';

  return (
    <section
      aria-label={isAr ? 'سجل تتبع الوكلاء الأربعة المباشر' : 'Live 4-Agent Execution Trace'}
      className="observatory-panel rounded-lg overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          {lockedStatus === 'DEGRADED' ? (
            <ShieldAlert className="h-4 w-4 text-[#FB923C] shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
          )}
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-[#F5EFE6]">
              {isAr
                ? 'سجل التنفيذ الحي لخط الوكلاء الأربعة'
                : 'Live 4-Agent Execution Trace'}
            </h3>
            <p className="text-xs text-[#9C8E7E]">
              {isAr
                ? 'قياسات زمنية فعلية بالمللي ثانية وحالة الكاش وقواطع الحماية لكل وكيل مستقل.'
                : 'Real runtime latencies (ms), cache hit/miss state, circuit breaker health, and locked guardrail verdict.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-tabular text-[#C7B9A8]">
          {faultInject !== 'none' && (
            <span className="text-[#FB923C] font-semibold">
              FAULT: {faultInject.toUpperCase()}
            </span>
          )}
          <span>
            {isAr ? 'القرار المقفل:' : 'Guardrail:'}{' '}
            <strong className={verdictTextClass(lockedStatus)}>{lockedStatus}</strong>
          </span>
          <span aria-hidden="true" className="text-[#493B2C]">·</span>
          <span>
            {isAr ? 'الإجمالي:' : 'Total:'}{' '}
            <strong className="text-[#FBBF24]">
              {totalLatencyMs != null ? `${totalLatencyMs.toFixed(1)} ms` : '—'}
            </strong>
          </span>
        </div>
      </div>

      {/* 4-Agent Stage Pipeline Strip */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 border-b border-[#241E18] p-4 bg-[#0D0B09]">
        {AGENT_ORDER.map((agentKey, idx) => {
          const meta = AGENT_META[agentKey];
          const Icon = meta.Icon;
          const steps = trace.filter((s) => s.agent === agentKey);
          const aggLatency = steps.reduce((sum, s) => sum + s.latencyMs, 0);
          const worstStatus: AgentTraceStep['status'] = steps.some((s) => s.status === 'blocked')
            ? 'blocked'
            : steps.some((s) => s.status === 'degraded')
            ? 'degraded'
            : steps.some((s) => s.status === 'fallback')
            ? 'fallback'
            : steps.length > 0 && steps.every((s) => s.status === 'skipped')
            ? 'skipped'
            : steps.length > 0
            ? 'ok'
            : 'skipped';

          return (
            <div
              key={agentKey}
              className="rounded-md border border-[#241E18] bg-[#13110F] p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5EFE6]">
                  <span className="font-mono-tabular text-[11px] text-[#F59E0B]">
                    {idx + 1}.
                  </span>
                  <Icon className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                  <span className="truncate">{isAr ? meta.labelAr : meta.labelEn}</span>
                </span>
                <span
                  dir="ltr"
                  className={`font-mono-tabular text-[11px] font-semibold uppercase ${statusTextClass(worstStatus)}`}
                >
                  {steps.length > 0 ? worstStatus : 'idle'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#9C8E7E]">
                <span className="truncate">{isAr ? meta.roleAr : meta.roleEn}</span>
                <span dir="ltr" className="font-mono-tabular text-[#D8CEC2] shrink-0">
                  {steps.length > 0 ? `${aggLatency.toFixed(1)} ms` : '—'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Trace Table */}
      {trace.length === 0 ? (
        <div className="px-5 py-6 text-xs text-[#9C8E7E] text-center">
          {isAr
            ? 'اضغط «تحليل القرار» أو «تحديث» لعرض سجل تتبع الوكلاء الأربعة الفعلي.'
            : 'Run an assessment or refresh telemetry to inspect live 4-agent execution steps.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#241E18] bg-[#100E0C] text-[#9C8E7E]">
                <th className="px-4 py-2.5 text-start font-medium">#</th>
                <th className="px-3 py-2.5 text-start font-medium">
                  {isAr ? 'الوكيل' : 'Agent'}
                </th>
                <th className="px-3 py-2.5 text-start font-medium">
                  {isAr ? 'الأداة' : 'Tool'}
                </th>
                <th className="px-3 py-2.5 text-start font-medium">
                  {isAr ? 'الحالة' : 'Status'}
                </th>
                <th className="px-3 py-2.5 text-start font-medium">
                  {isAr ? 'الكاش' : 'Cache'}
                </th>
                <th className="px-3 py-2.5 text-start font-medium">
                  {isAr ? 'القاطع' : 'Breaker'}
                </th>
                <th className="px-3 py-2.5 text-end font-medium">
                  {isAr ? 'الزمن' : 'Latency'}
                </th>
                <th className="px-4 py-2.5 text-start font-medium">
                  {isAr ? 'التفاصيل' : 'Details'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#211B16]">
              {trace.map((step) => (
                <tr key={`${step.stepIndex}-${step.tool}`} className="hover:bg-[#161310]">
                  <td className="px-4 py-2.5 font-mono-tabular text-[#8B7E70]">
                    {step.stepIndex}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[11px] font-semibold text-[#F5EFE6] whitespace-nowrap">
                    {step.agent}
                  </td>
                  <td dir="ltr" className="px-3 py-2.5 font-mono-tabular text-[11px] text-[#C7B9A8] whitespace-nowrap">
                    {step.tool}
                  </td>
                  <td className={`px-3 py-2.5 font-mono-tabular text-[11px] font-semibold uppercase whitespace-nowrap ${statusTextClass(step.status)}`}>
                    {step.status}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[11px] whitespace-nowrap">
                    <span className={step.cacheHit ? 'text-[#4ADE80]' : 'text-[#9C8E7E]'}>
                      {step.cacheHit ? 'HIT' : 'MISS'}
                    </span>
                  </td>
                  <td className={`px-3 py-2.5 font-mono-tabular text-[11px] whitespace-nowrap ${circuitTextClass(step.circuitState)}`}>
                    {step.circuitState ?? '—'}
                  </td>
                  <td dir="ltr" className="px-3 py-2.5 text-end font-mono-tabular text-[11px] text-[#F5EFE6] whitespace-nowrap">
                    {step.latencyMs.toFixed(1)} ms
                  </td>
                  <td className="px-4 py-2.5 text-[11px] text-[#B8ADA0] max-w-[340px]">
                    {step.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Guardrail Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#241E18] bg-[#0B0A08] px-5 py-2.5 text-[11px] text-[#9C8E7E]">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3 w-3 text-[#F59E0B] shrink-0" aria-hidden="true" />
          {isAr
            ? 'قيد أمان حتمي: يُمنع نموذج Gemini برمجياً من تعديل قرار PhysicsGuardrailAgent المقفل (Object.freeze).'
            : 'Deterministic lock: Gemini cannot override PhysicsGuardrailAgent verdict (Object.freeze enforced).'}
        </span>
        {staleData && (
          <span className="font-mono-tabular text-[#FB923C]">
            STALE / DEGRADED FAIL-SAFE ACTIVE
          </span>
        )}
      </div>
    </section>
  );
}
