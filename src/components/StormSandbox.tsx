import { RotateCcw, ShieldAlert, SlidersHorizontal, Zap } from 'lucide-react';
import type { FaultInjectMode, Language } from '../lib/types';
import { SANDBOX_PRESETS, type SandboxParams } from '../lib/observatory';
import { kpToGScale } from '../lib/physics/geomagnetic';

interface StormSandboxProps {
  language: Language;
  params: SandboxParams;
  faultInject: FaultInjectMode;
  onChange: (next: SandboxParams) => void;
  onActivateG5Replay: () => void;
  onFaultInjectChange: (next: FaultInjectMode) => void;
  onReturnLive: () => void;
}

export function StormSandbox({
  language,
  params,
  faultInject,
  onChange,
  onActivateG5Replay,
  onFaultInjectChange,
  onReturnLive,
}: StormSandboxProps) {
  const isAr = language === 'ar';
  const gScale = kpToGScale(params.kp);
  const noaaFault = faultInject === 'noaa_fail' || faultInject === 'all_fail';
  const geminiFault = faultInject === 'gemini_fail' || faultInject === 'all_fail';

  const toggleFault = (target: 'noaa' | 'gemini') => {
    const nextNoaa = target === 'noaa' ? !noaaFault : noaaFault;
    const nextGemini = target === 'gemini' ? !geminiFault : geminiFault;
    if (nextNoaa && nextGemini) onFaultInjectChange('all_fail');
    else if (nextNoaa) onFaultInjectChange('noaa_fail');
    else if (nextGemini) onFaultInjectChange('gemini_fail');
    else onFaultInjectChange('none');
  };

  return (
    <section
      aria-label={isAr ? 'مختبر المحاكاة التفاعلي' : 'Interactive What-If Storm Lab'}
      className="observatory-elevated rounded-lg p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B231B] pb-3">
        <div className="flex items-center gap-2.5">
          <SlidersHorizontal className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[#F5EFE6]">
              {isAr
                ? 'مختبر المحاكاة وحقن الأعطال المعزول (0ms)'
                : 'Interactive What-If Lab & Request-Scoped Fault Injection'}
            </h2>
            <p className="text-xs text-[#A89B8C] mt-0.5">
              {isAr
                ? 'حرّك المنزلقات أو شغّل محاكاة مايو 2024 التاريخية أو احقن أعطالاً معزولة لطلبك فقط لاختبار قواطع الحماية.'
                : 'Adjust parameters, launch the historical May 2024 G5 replay, or inject isolated request-scoped outages without affecting other users.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onActivateG5Replay}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#7F2924] bg-[#361311] px-3 py-1.5 text-xs font-semibold text-[#FCA5A5] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] whitespace-nowrap cursor-pointer"
          >
            <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {isAr
              ? 'إعادة عاصفة مايو 2024 G5 (محاكاة تاريخية)'
              : 'May 2024 G5 Superstorm Replay (Historical Simulation)'}
          </button>

          <button
            type="button"
            onClick={onReturnLive}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#3B3025] bg-[#161310] px-3 py-1.5 text-xs font-medium text-[#E5DACD] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {isAr ? 'العودة للبيانات الحية' : 'Return to Live'}
          </button>
        </div>
      </div>

      {/* 3 Calibrated Parameter Sliders */}
      <div className="grid gap-5 md:grid-cols-3">
        {/* Kp Index */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="sandbox-kp" className="text-xs font-medium text-[#D8CEC2]">
              {isAr ? 'مؤشر الاضطراب المغناطيسي (Kp)' : 'Planetary Kp Index'}
            </label>
            <span
              dir="ltr"
              className={`font-mono-tabular text-sm font-bold ${
                params.kp >= 6 ? 'text-[#F87171]' : params.kp >= 4.67 ? 'text-[#FBBF24]' : 'text-[#4ADE80]'
              }`}
            >
              Kp {params.kp.toFixed(1)} · G{gScale}
            </span>
          </div>
          <div dir="ltr" className="space-y-1.5">
            <input
              id="sandbox-kp"
              type="range"
              min={0}
              max={9}
              step={0.1}
              value={params.kp}
              onChange={(e) => onChange({ ...params, kp: Number(e.target.value) })}
              className="solar-slider w-full"
            />
            <div className="flex justify-between font-mono-tabular text-[10px] text-[#8B7E70]">
              <span>0.0 Quiet</span>
              <span>4.7 G1</span>
              <span>6.0 Drone</span>
              <span>9.0 G5</span>
            </div>
          </div>
        </div>

        {/* IMF Bz GSM */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="sandbox-bz" className="text-xs font-medium text-[#D8CEC2]">
              {isAr ? 'اتجاه المجال المغناطيسي (IMF Bz)' : 'L1 Interplanetary Bz (GSM)'}
            </label>
            <span
              dir="ltr"
              className={`font-mono-tabular text-sm font-bold ${
                params.bzNt <= -10 ? 'text-[#F87171]' : params.bzNt <= -5 ? 'text-[#FBBF24]' : 'text-[#F5EFE6]'
              }`}
            >
              {params.bzNt > 0 ? `+${params.bzNt.toFixed(1)}` : params.bzNt.toFixed(1)} nT
            </span>
          </div>
          <div dir="ltr" className="space-y-1.5">
            <input
              id="sandbox-bz"
              type="range"
              min={-40}
              max={10}
              step={0.5}
              value={params.bzNt}
              onChange={(e) => onChange({ ...params, bzNt: Number(e.target.value) })}
              className="solar-slider w-full"
            />
            <div className="flex justify-between font-mono-tabular text-[10px] text-[#8B7E70]">
              <span>-40 nT South</span>
              <span>-5 nT Alert</span>
              <span>+10 nT North</span>
            </div>
          </div>
        </div>

        {/* Solar Wind Speed */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="sandbox-wind" className="text-xs font-medium text-[#D8CEC2]">
              {isAr ? 'سرعة الرياح الشمسية (L1)' : 'L1 Solar Wind Speed'}
            </label>
            <span
              dir="ltr"
              className={`font-mono-tabular text-sm font-bold ${
                params.windSpeedKms >= 700 ? 'text-[#F87171]' : params.windSpeedKms >= 500 ? 'text-[#FBBF24]' : 'text-[#F5EFE6]'
              }`}
            >
              {params.windSpeedKms} km/s
            </span>
          </div>
          <div dir="ltr" className="space-y-1.5">
            <input
              id="sandbox-wind"
              type="range"
              min={300}
              max={900}
              step={10}
              value={params.windSpeedKms}
              onChange={(e) => onChange({ ...params, windSpeedKms: Number(e.target.value) })}
              className="solar-slider w-full"
            />
            <div className="flex justify-between font-mono-tabular text-[10px] text-[#8B7E70]">
              <span>300 Slow</span>
              <span>500 Fast</span>
              <span>900 CME</span>
            </div>
          </div>
        </div>
      </div>

      {/* Scenario Presets + Request-Scoped Fault Injection */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2B231B] pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SANDBOX_PRESETS.map((preset) => {
            const isActive =
              Math.abs(params.kp - preset.params.kp) < 0.15 &&
              Math.abs(params.bzNt - preset.params.bzNt) < 0.6;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange(preset.params)}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[#2B2116] text-[#FBBF24] border border-[#5C3D15]'
                    : 'bg-[#14110E] text-[#B8ADA0] border border-[#2A231C] hover:border-[#F59E0B] hover:text-[#F5EFE6]'
                }`}
              >
                {isAr ? preset.labelAr : preset.labelEn}
              </button>
            );
          })}
        </div>

        {/* GOES R-Scale Quick Toggle */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-[#8B7E70]">
            {isAr ? 'توهج راديوي:' : 'Radio Flare:'}
          </span>
          {([0, 1, 3, 4] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChange({ ...params, rScale: r })}
              className={`min-h-[32px] min-w-[34px] rounded px-2 text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                params.rScale === r
                  ? 'bg-[#F59E0B] text-[#090807]'
                  : 'bg-[#14110E] text-[#B8ADA0] border border-[#2A231C] hover:border-[#F59E0B]'
              }`}
            >
              R{r}
            </button>
          ))}
        </div>
      </div>

      {/* Request-Scoped Fault Injection Controls (isolated from all other users) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#3B2A1A] bg-[#120D09] px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-[#E5DACD]">
          <ShieldAlert className="h-4 w-4 text-[#FB923C] shrink-0" aria-hidden="true" />
          <div>
            <span className="font-semibold">
              {isAr ? 'حقن الأعطال المعزول (X-Fault-Inject):' : 'Request-Scoped Fault Injection:'}
            </span>{' '}
            <span className="text-[#9C8E7E]">
              {isAr
                ? 'يختبر سقوط المصادر على طلبك فقط دون التأثير على أي مستخدم آخر.'
                : 'Applies strictly to your request to test fail-safe recovery live.'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={noaaFault}
            onClick={() => toggleFault('noaa')}
            className={`min-h-[34px] rounded-md border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              noaaFault
                ? 'border-[#9A4E1C] bg-[#3A1C0E] text-[#FDBA74]'
                : 'border-[#2E251D] bg-[#161310] text-[#B8ADA0] hover:border-[#FB923C] hover:text-[#F5EFE6]'
            }`}
          >
            {isAr ? 'محاكاة سقوط NOAA' : 'Simulate NOAA Outage'}
          </button>

          <button
            type="button"
            aria-pressed={geminiFault}
            onClick={() => toggleFault('gemini')}
            className={`min-h-[34px] rounded-md border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              geminiFault
                ? 'border-[#543711] bg-[#2E1F0C] text-[#FBBF24]'
                : 'border-[#2E251D] bg-[#161310] text-[#B8ADA0] hover:border-[#F59E0B] hover:text-[#F5EFE6]'
            }`}
          >
            {isAr ? 'محاكاة سقوط Gemini' : 'Simulate Gemini Outage'}
          </button>

          {faultInject !== 'none' && (
            <button
              type="button"
              onClick={() => onFaultInjectChange('none')}
              className="min-h-[34px] rounded-md border border-[#3B3025] bg-[#1B1713] px-2.5 py-1 text-xs text-[#E5DACD] hover:border-[#4ADE80] hover:text-[#4ADE80] cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Clear'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
