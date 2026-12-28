import { useState } from 'react';
import { Eye, EyeOff, Layers, X } from 'lucide-react';
import type { Language, LocationInfo, SpaceWeatherSnapshot } from '../lib/types';
import { t } from '../lib/i18n';
import {
  DEFAULT_OBSERVATORY_LAYERS,
  estimateL1ArrivalMinutes,
  estimateMagnetopauseRe,
  type ObservatoryLayerId,
  type ObservatoryLayerState,
  type ObservatoryNodeId,
} from '../lib/observatory';

interface HeliosphereDiagramProps {
  language: Language;
  location: LocationInfo;
  spaceWeather: SpaceWeatherSnapshot;
}

const LAYER_CONFIG: Array<{
  id: ObservatoryLayerId;
  labelAr: string;
  labelEn: string;
}> = [
  { id: 'corona', labelAr: 'الإكليل و CME', labelEn: 'Corona & CME' },
  { id: 'l1_wind', labelAr: 'رياح L1 و Bz', labelEn: 'L1 Wind & Bz' },
  { id: 'magnetosphere', labelAr: 'الغلاف المغناطيسي', labelEn: 'Magnetosphere' },
  { id: 'aurora_oval', labelAr: 'الشفق و IGRF-14', labelEn: 'Aurora & IGRF-14' },
];

/**
 * Interactive Multi-Layer Non-Blue Space-Observatory SVG Diagram:
 * - Toggleable physical layers (Corona/CME, L1 Solar Wind & Bz, Magnetosphere Bow-Shock, Auroral Oval & IGRF-14)
 * - Clickable Sun, L1 DSCOVR/ACE Probe, and Earth Magnetosphere nodes opening an elevated telemetry inspector layer
 * - Storm-reactive bow-shock compression and solar wind streamline flow (respecting prefers-reduced-motion)
 */
export function HeliosphereDiagram({
  language,
  location,
  spaceWeather,
}: HeliosphereDiagramProps) {
  const copy = t(language);
  const isAr = language === 'ar';
  const [layers, setLayers] = useState<ObservatoryLayerState>(DEFAULT_OBSERVATORY_LAYERS);
  const [selectedNode, setSelectedNode] = useState<ObservatoryNodeId | null>(null);

  const kp = spaceWeather.observedKp;
  const gScale = spaceWeather.gScale;
  const rScale = spaceWeather.rScale;
  const bz = spaceWeather.bzGsmNt;
  const speed = spaceWeather.solarWindSpeedKms;
  const hasEarthCme = spaceWeather.recentCmes.some((c) => c.isEarthDirected);
  const stormSeverity = kp >= 7 ? 'extreme' : kp >= 4.67 ? 'storm' : 'quiet';

  const l1EtaMin = estimateL1ArrivalMinutes(speed);
  const magnetopauseRe = estimateMagnetopauseRe(speed, bz, kp);

  const magnetColor =
    stormSeverity === 'extreme'
      ? '#EF4444'
      : stormSeverity === 'storm'
      ? '#F59E0B'
      : '#D4A373';

  const sunCoronaIntensity = rScale >= 3 || kp >= 7 ? 1 : rScale >= 1 || kp >= 4 ? 0.72 : 0.45;
  const bzColor = bz != null && bz <= -5 ? '#EF4444' : '#FBBF24';

  // Position city marker on Earth globe (center 640, 128, radius 36) using geomagnetic latitude
  const mlatRad = (Math.max(-85, Math.min(85, location.geomagneticLat)) * Math.PI) / 180;
  const markerX = 640 - Math.cos(mlatRad) * 14;
  const markerY = 128 - Math.sin(mlatRad) * 32;

  // Bow-shock compresses inward dynamically as magnetopause standoff shrinks
  const compressionOffset = Math.round((10.8 - magnetopauseRe) * 4.2);
  const bowEdgeX = Math.min(600, 566 + compressionOffset);
  const bowApexX = Math.min(574, 524 + compressionOffset);

  // Aurora oval band thickness expands equatorward as Kp grows
  const ovalRadiusY = Math.min(26, 6 + kp * 2.1);

  const toggleLayer = (id: ObservatoryLayerId) => {
    setLayers((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleNode = (node: ObservatoryNodeId) => {
    setSelectedNode((prev) => (prev === node ? null : node));
  };

  return (
    <section
      aria-label={copy.heliosphereTitle}
      className="relative overflow-hidden rounded-lg observatory-panel solar-starfield flex flex-col justify-between h-full"
    >
      {/* Top quiet header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#241E18] px-5 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#F5EFE6]">
            {copy.heliosphereTitle}
          </h2>
        </div>
        <div dir="ltr" className="flex flex-wrap items-center gap-2 font-mono-tabular text-xs text-[#A89B8C]">
          <span>Kp {kp.toFixed(1)}</span>
          <span aria-hidden="true">·</span>
          <span>
            G{spaceWeather.gScale} / R{spaceWeather.rScale} / S{spaceWeather.sScale}
          </span>
          <span aria-hidden="true">·</span>
          <span>{speed != null ? `${speed} km/s` : '— km/s'}</span>
          <span aria-hidden="true">·</span>
          <span className={bz != null && bz <= -5 ? 'text-[#F87171]' : 'text-[#FBBF24]'}>
            Bz {bz != null ? `${bz > 0 ? '+' : ''}${bz.toFixed(1)} nT` : '—'}
          </span>
        </div>
      </div>

      {/* Interactive Layer Toggle Bar (Clean Functional Controls) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#211B16] bg-[#0E0C0A]/75 px-4 py-2">
        <div
          role="group"
          aria-label={isAr ? 'طبقات المرصد الفيزيائية' : 'Observatory physical layers'}
          className="flex flex-wrap items-center gap-1.5"
        >
          {LAYER_CONFIG.map((layer) => {
            const active = layers[layer.id];
            return (
              <button
                key={layer.id}
                type="button"
                aria-pressed={active}
                onClick={() => toggleLayer(layer.id)}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#261E15] text-[#FBBF24] border border-[#4E3818]'
                    : 'bg-[#14110E] text-[#8B7E70] border border-[#241E18] hover:text-[#D8CEC2]'
                }`}
              >
                {active ? (
                  <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <EyeOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                {isAr ? layer.labelAr : layer.labelEn}
              </button>
            );
          })}
        </div>

        {/* Accessible Node Quick-Inspect Buttons */}
        <div
          role="group"
          aria-label={isAr ? 'فحص عقد السلسلة السببية' : 'Inspect telemetry nodes'}
          className="flex items-center gap-1"
        >
          {(
            [
              { id: 'sun', ar: 'الشمس', en: 'Sun' },
              { id: 'l1', ar: 'نقطة L1', en: 'L1 Probe' },
              { id: 'earth', ar: 'الأرض', en: 'Earth' },
            ] as const
          ).map((node) => {
            const active = selectedNode === node.id;
            return (
              <button
                key={node.id}
                type="button"
                aria-pressed={active}
                onClick={() => toggleNode(node.id)}
                className={`min-h-[30px] rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#F59E0B] text-[#090807] font-semibold'
                    : 'text-[#B8ADA0] hover:bg-[#1E1915] hover:text-[#F5EFE6]'
                }`}
              >
                {isAr ? node.ar : node.en}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main SVG Heliocentric Observatory Stage (always LTR coordinate space for physical accuracy) */}
      <div className="relative px-3 py-2 sm:px-5 flex-1 flex items-center">
        <div dir="ltr" className="w-full">
          <svg
            viewBox="0 0 760 245"
            className="h-auto w-full"
            role="img"
            aria-label={`Sun to Earth space weather telemetry diagram showing Kp ${kp.toFixed(
              1
            )}, solar wind ${speed ?? 'unknown'} km/s, IMF Bz ${bz ?? 'unknown'} nT, and ${
              location.name
            } at ${location.geomagneticLat} degrees geomagnetic latitude.`}
          >
            <defs>
              <radialGradient id="sunCore" cx="42%" cy="48%" r="55%">
                <stop offset="0%" stopColor="#FEF3C7" />
                <stop offset="35%" stopColor="#F59E0B" />
                <stop offset="75%" stopColor="#C2410C" />
                <stop offset="100%" stopColor="#7C2D12" />
              </radialGradient>
              <radialGradient id="sunCoronaGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#F59E0B" stopOpacity={0.55 * sunCoronaIntensity} />
                <stop offset="55%" stopColor="#EA580C" stopOpacity={0.2 * sunCoronaIntensity} />
                <stop offset="100%" stopColor="#090807" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="windStream" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.65" />
                <stop offset="60%" stopColor={hasEarthCme ? '#EF4444' : '#D97706'} stopOpacity="0.5" />
                <stop offset="100%" stopColor={magnetColor} stopOpacity="0.18" />
              </linearGradient>
              <radialGradient id="earthBronze" cx="32%" cy="42%" r="68%">
                <stop offset="0%" stopColor="#926C44" />
                <stop offset="52%" stopColor="#3B2E22" />
                <stop offset="100%" stopColor="#14100D" />
              </radialGradient>
            </defs>

            {/* Subtle equatorial orbital grid lines */}
            <line x1="120" y1="128" x2="600" y2="128" stroke="#2B241D" strokeWidth="1" strokeDasharray="3 5" />
            <circle cx="90" cy="128" r="195" fill="none" stroke="#1E1915" strokeWidth="1" />
            <circle cx="90" cy="128" r="345" fill="none" stroke="#1E1915" strokeWidth="1" />

            {/* LAYER 1: Solar Corona & Earth-Directed CME Shockfront */}
            <g
              onClick={() => toggleNode('sun')}
              className="cursor-pointer"
              opacity={layers.corona ? 1 : 0.25}
            >
              {layers.corona && <circle cx="72" cy="128" r="108" fill="url(#sunCoronaGlow)" />}

              {layers.corona && (
                <>
                  <path
                    d="M 118 88 C 148 76, 152 114, 128 118"
                    fill="none"
                    stroke={rScale >= 2 ? '#F87171' : '#FBBF24'}
                    strokeWidth={rScale >= 2 ? 2 : 1.3}
                    opacity="0.78"
                  />
                  <path
                    d="M 122 146 C 156 154, 146 184, 112 170"
                    fill="none"
                    stroke="#EA580C"
                    strokeWidth="1.4"
                    opacity="0.68"
                  />
                </>
              )}

              {/* Sun Disk */}
              <circle
                cx="72"
                cy="128"
                r="56"
                fill="url(#sunCore)"
                stroke={selectedNode === 'sun' ? '#FEF3C7' : '#FBBF24'}
                strokeWidth={selectedNode === 'sun' ? 2.4 : 1.2}
                strokeOpacity={selectedNode === 'sun' ? 1 : 0.65}
              />
              <circle cx="102" cy="136" r={rScale >= 3 ? 6 : 3.5} fill="#FEF3C7" opacity="0.9" />
              <circle
                cx="102"
                cy="136"
                r={rScale >= 3 ? 12 : 7}
                fill="none"
                stroke="#F87171"
                strokeWidth="1"
                opacity={rScale >= 1 ? 0.8 : 0.3}
              />

              {/* Earth-Directed CME Shockfront Arc */}
              {layers.corona && hasEarthCme && (
                <g>
                  <path
                    d="M 278 60 Q 340 128 278 196"
                    fill="none"
                    stroke="#EF4444"
                    strokeWidth="2.4"
                    opacity="0.9"
                  />
                  <path
                    d="M 262 72 Q 318 128 262 184"
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth="1.2"
                    strokeDasharray="4 4"
                    opacity="0.7"
                  />
                  <text
                    x="298"
                    y="48"
                    textAnchor="middle"
                    fill="#FCA5A5"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    CME SHOCKFRONT
                  </text>
                </g>
              )}
            </g>

            {/* LAYER 2: L1 Solar Wind Streamlines & IMF Bz Probe */}
            {layers.l1_wind && (
              <g>
                {[96, 112, 128, 144, 160].map((y, idx) => (
                  <path
                    key={y}
                    d={`M 134 ${y} Q 340 ${y + (idx - 2) * 3.5} ${bowApexX + 12} ${128 + (idx - 2) * 20}`}
                    fill="none"
                    stroke="url(#windStream)"
                    strokeWidth={idx === 2 ? 1.9 : 1.1}
                    strokeDasharray={stormSeverity === 'extreme' ? '12 6' : '8 10'}
                    className={
                      (speed ?? 400) >= 550 ? 'animate-solar-wind-fast' : 'animate-solar-wind'
                    }
                  />
                ))}

                {/* L1 Lagrange Telemetry Node (DSCOVR / ACE) */}
                <g
                  transform="translate(432, 128)"
                  onClick={() => toggleNode('l1')}
                  className="cursor-pointer"
                >
                  <circle
                    r="23"
                    fill="#171411"
                    stroke={selectedNode === 'l1' ? '#FEF3C7' : bzColor}
                    strokeWidth={selectedNode === 'l1' ? 2.2 : 1.3}
                    strokeOpacity={selectedNode === 'l1' ? 1 : 0.8}
                  />
                  <circle r="4" fill={bzColor} />
                  {/* IMF Bz orientation vector arrow */}
                  <line
                    x1="0"
                    y1={bz != null && bz < 0 ? -9 : 9}
                    x2="0"
                    y2={bz != null && bz < 0 ? 11 : -11}
                    stroke={bzColor}
                    strokeWidth="1.8"
                  />
                  <polygon
                    points={bz != null && bz < 0 ? '-4,7 4,7 0,14' : '-4,-7 4,-7 0,-14'}
                    fill={bzColor}
                  />
                  <rect x="-46" y="-46" width="92" height="16" rx="3" fill="#110F0D" fillOpacity="0.88" />
                  <text
                    x="0"
                    y="-34"
                    textAnchor="middle"
                    fill="#F5EFE6"
                    fontSize="10.5"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    L1 · 1.5M km
                  </text>
                  <rect x="-44" y="29" width="88" height="30" rx="4" fill="#110F0D" fillOpacity="0.92" />
                  <text
                    x="0"
                    y="41"
                    textAnchor="middle"
                    fill={bzColor}
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {bz != null ? `Bz ${bz > 0 ? '+' : ''}${bz.toFixed(1)} nT` : 'Bz —'}
                  </text>
                  <text
                    x="0"
                    y="54"
                    textAnchor="middle"
                    fill="#A89B8C"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {speed != null ? `${speed} km/s` : 'Wind —'}
                  </text>
                </g>
              </g>
            )}

            {/* LAYER 3 & 4: Earth Magnetosphere Bow-Shock + Auroral Oval & IGRF-14 */}
            <g onClick={() => toggleNode('earth')} className="cursor-pointer">
              {layers.magnetosphere && (
                <>
                  {/* Outer bow shock compressed inward during storms */}
                  <path
                    d={`M ${bowEdgeX} 42 Q ${bowApexX} 128 ${bowEdgeX} 214`}
                    fill="none"
                    stroke={magnetColor}
                    strokeWidth="2.2"
                    opacity="0.88"
                  />
                  {/* Closed dipole magnetosphere shells */}
                  <ellipse
                    cx="648"
                    cy="128"
                    rx="64"
                    ry="72"
                    fill="none"
                    stroke={magnetColor}
                    strokeWidth="1"
                    strokeDasharray="3 4"
                    opacity="0.55"
                  />
                  <ellipse
                    cx="644"
                    cy="128"
                    rx="48"
                    ry="52"
                    fill="none"
                    stroke={magnetColor}
                    strokeWidth="1.2"
                    opacity="0.68"
                  />
                </>
              )}

              {/* Earth Globe (Warm Obsidian/Bronze Terminator — Zero Blue) */}
              <circle
                cx="640"
                cy="128"
                r="36"
                fill="url(#earthBronze)"
                stroke={selectedNode === 'earth' ? '#FEF3C7' : '#7A654F'}
                strokeWidth={selectedNode === 'earth' ? 2.2 : 1.2}
              />

              {layers.aurora_oval && (
                <>
                  {/* Northern Auroral Oval Ring */}
                  <ellipse
                    cx="640"
                    cy="97"
                    rx={Math.min(28, 12 + kp * 1.6)}
                    ry={ovalRadiusY * 0.28}
                    fill="none"
                    stroke={kp >= 5 ? '#4ADE80' : '#FBBF24'}
                    strokeWidth="2"
                    opacity={kp >= 3 ? 0.92 : 0.45}
                  />
                  {/* Magnetic Dipole Axis */}
                  <line
                    x1="634"
                    y1="86"
                    x2="646"
                    y2="170"
                    stroke="#B8ADA0"
                    strokeWidth="0.9"
                    strokeDasharray="2 3"
                    opacity="0.6"
                  />
                  {/* Queried City IGRF-14 Marker */}
                  <circle cx={markerX} cy={markerY} r="4.5" fill="#FBBF24" stroke="#090807" strokeWidth="1.5" />
                  <line
                    x1={markerX}
                    y1={markerY}
                    x2="692"
                    y2={Math.max(58, Math.min(198, markerY - 10))}
                    stroke="#FBBF24"
                    strokeWidth="1"
                    opacity="0.7"
                  />
                  <text
                    x="696"
                    y={Math.max(58, Math.min(198, markerY - 12))}
                    fill="#F5EFE6"
                    fontSize="10.5"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    {location.name.slice(0, 14)}
                  </text>
                  <text
                    x="696"
                    y={Math.max(71, Math.min(211, markerY + 1))}
                    fill="#FBBF24"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    MLat {location.geomagneticLat.toFixed(1)}°
                  </text>
                </>
              )}
            </g>

            {/* Axis Labels */}
            <text
              x="72"
              y="214"
              textAnchor="middle"
              fill="#C7B9A8"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              SUN · {spaceWeather.xrayClass} (R{spaceWeather.rScale})
            </text>
            <text
              x="640"
              y="224"
              textAnchor="middle"
              fill="#C7B9A8"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              EARTH · G{gScale} ({magnetopauseRe} Re)
            </text>
          </svg>
        </div>

        {/* Layer 2 Floating Contextual Telemetry Inspector (appears cleanly when user clicks Sun / L1 / Earth) */}
        {selectedNode && (
          <div
            role="region"
            aria-label={isAr ? 'فاحص العقدة الشمسية' : 'Telemetry node inspector'}
            className="observatory-elevated absolute bottom-3 inset-x-3 sm:inset-x-5 z-20 rounded-md p-3.5 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-[#FBBF24]">
                  {selectedNode === 'sun'
                    ? isAr
                      ? 'طبقة الإكليل الشمسي والتوهجات (GOES / NASA DONKI)'
                      : 'Solar Corona & CME Layer (GOES / NASA DONKI)'
                    : selectedNode === 'l1'
                    ? isAr
                      ? 'طبقة نقطة لاغرانج L1 — الإنذار المبكر قبل الوصول للأرض'
                      : 'L1 Lagrange Point — Pre-Impact Solar Wind Probe'
                    : isAr
                    ? 'طبقة الغلاف المغناطيسي وخط العرض IGRF-14'
                    : 'Earth Magnetosphere & IGRF-14 Local Shield'}
                </p>
                <p className="mt-1 text-[#D8CEC2] leading-relaxed">
                  {selectedNode === 'sun'
                    ? isAr
                      ? `فئة أشعة إكس الحالية ${spaceWeather.xrayClass} (مقياس الراديو R${rScale})، والتوهجات المرصودة: ${spaceWeather.recentFlares.length}، وانبعاثات CME نحو الأرض: ${spaceWeather.recentCmes.filter((c) => c.isEarthDirected).length}.`
                      : `Current GOES X-ray class ${spaceWeather.xrayClass} (R${rScale} radio scale), ${spaceWeather.recentFlares.length} tracked flares, ${spaceWeather.recentCmes.filter((c) => c.isEarthDirected).length} Earth-directed CMEs.`
                    : selectedNode === 'l1'
                    ? isAr
                      ? `سرعة الرياح ${speed ?? '—'} كم/ثا وكثافة ${spaceWeather.solarWindDensityCm3 ?? '—'} بروتون/سم³ مع Bz = ${bz ?? '—'} nT. زمن الوصول التقديري للغلاف المغناطيسي: ~${l1EtaMin ?? '—'} دقيقة.`
                      : `Solar wind ${speed ?? '—'} km/s, density ${spaceWeather.solarWindDensityCm3 ?? '—'} p/cm³, IMF Bz ${bz ?? '—'} nT. Estimated propagation time to magnetopause: ~${l1EtaMin ?? '—'} min.`
                    : isAr
                      ? `المسافة التقديرية لحد الغلاف المغناطيسي ${magnetopauseRe} Re ${magnetopauseRe < 6.6 ? '(مضغوط دون مدار الأقمار الجيومتزامنة GEO!)' : '(ضمن النطاق الطبيعي)'}. موقع ${location.nameAr ?? location.name} يقع عند عرض مغناطيسي ${location.geomagneticLat.toFixed(2)}° ويحتاج Kp ≥ ${location.minKpAurora.toFixed(1)} للشفق.`
                      : `Estimated magnetopause standoff: ${magnetopauseRe} Re ${magnetopauseRe < 6.6 ? '(compressed inside GEO 6.6 Re orbit!)' : '(nominal standoff)'}. ${location.name} sits at MLat ${location.geomagneticLat.toFixed(2)}° (aurora threshold Kp ≥ ${location.minKpAurora.toFixed(1)}).`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNode(null)}
                aria-label={isAr ? 'إغلاق فاحص الطبقة' : 'Close layer inspector'}
                className="rounded p-1 text-[#9C8E7E] hover:bg-[#241E18] hover:text-[#F5EFE6] cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom quiet legend line */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#241E18] px-5 py-2.5 text-xs text-[#9C8E7E]">
        <span>
          {spaceWeather.southwardBzAlert ? copy.bzAlertActive : copy.bzNominal}
        </span>
        <span dir="ltr" className="font-mono-tabular">
          IGRF-14 · MinKp {location.minKpAurora.toFixed(1)} · Standoff {magnetopauseRe} Re · OVATION{' '}
          {spaceWeather.ovationProbLocal != null ? `${spaceWeather.ovationProbLocal}%` : '—'}
        </span>
      </div>
    </section>
  );
}
