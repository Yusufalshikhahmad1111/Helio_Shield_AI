import { Compass } from 'lucide-react';
import type { IgrfVector, Language, LocationInfo, OperationalDomain } from '../lib/types';
import { DOMAIN_LABELS } from '../lib/i18n';

interface IgrfVectorBannerProps {
  language: Language;
  location: LocationInfo;
  igrfVector?: IgrfVector;
  activeDomain: OperationalDomain;
  onSelectDomain: (domain: OperationalDomain) => void;
}

const DOMAINS: OperationalDomain[] = ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'];

export function IgrfVectorBanner({
  language,
  location,
  igrfVector,
  activeDomain,
  onSelectDomain,
}: IgrfVectorBannerProps) {
  const isAr = language === 'ar';
  const city = isAr ? location.nameAr ?? location.name : location.name;
  const country = isAr ? location.countryAr ?? location.country : location.country;

  const stats = [
    {
      label: isAr ? 'خط العرض المغناطيسي' : 'Magnetic Lat',
      value: `${(igrfVector?.geomagneticLat ?? location.geomagneticLat).toFixed(2)}°`,
      accent: true,
    },
    {
      label: isAr ? 'الانحراف المغناطيسي (D)' : 'Declination (D)',
      value: igrfVector ? `${igrfVector.declinationDeg.toFixed(2)}°` : '—',
      accent: false,
    },
    {
      label: isAr ? 'الميل المغناطيسي (I)' : 'Inclination (I)',
      value: igrfVector ? `${igrfVector.inclinationDeg.toFixed(2)}°` : '—',
      accent: false,
    },
    {
      label: isAr ? 'الشدة الكلية (F)' : 'Total Field (F)',
      value: igrfVector ? `${igrfVector.intensityNt.toLocaleString('en-US')} nT` : '—',
      accent: false,
    },
    {
      label: isAr ? 'المركّبة الأفقية (H)' : 'Horizontal (H)',
      value: igrfVector ? `${igrfVector.horizontalNt.toLocaleString('en-US')} nT` : '—',
      accent: false,
    },
    {
      label: isAr ? 'أدنى Kp للشفق' : 'MinKp Aurora',
      value: `~${(igrfVector?.minKpAurora ?? location.minKpAurora).toFixed(1)}`,
      accent: true,
    },
  ];

  return (
    <div className="observatory-panel rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#241E18] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Compass className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[#F5EFE6]">
              {isAr
                ? `متجه ثنائي القطب التقريبي (IGRF-14 Centered-Dipole) — ${city}${country ? `، ${country}` : ''}`
                : `IGRF-14 Centered-Dipole Approximation — ${city}${country ? `, ${country}` : ''}`}
            </h2>
            <p dir="ltr" className="text-[11px] font-mono-tabular text-[#9C8E7E]">
              {location.lat.toFixed(2)}°, {location.lon.toFixed(2)}° · Elev {location.elevationM} m · Epoch {igrfVector?.epochYear ?? 2026.9} · Dipole Model
            </p>
          </div>
        </div>

        {/* Sector Switcher for City Matrix Comparison */}
        <div
          role="group"
          aria-label={isAr ? 'اختر قطاع المقارنة' : 'Select comparison sector'}
          className="flex flex-wrap items-center gap-1 rounded-md border border-[#2C241C] bg-[#12100E] p-1"
        >
          {DOMAINS.map((dom) => {
            const active = activeDomain === dom;
            return (
              <button
                key={dom}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectDomain(dom)}
                className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#2A221A] text-[#FBBF24]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                {isAr ? DOMAIN_LABELS[dom].shortAr : DOMAIN_LABELS[dom].shortEn}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 divide-[#241E18] bg-[#100E0C]">
        {stats.map((s, idx) => (
          <div
            key={s.label}
            className={`px-4 py-3.5 ${idx > 0 ? 'lg:border-s lg:border-[#241E18]' : ''}`}
          >
            <p className="text-[11px] text-[#9C8E7E]">{s.label}</p>
            <p
              dir="ltr"
              className={`mt-1 font-mono-tabular text-base font-bold ${
                s.accent ? 'text-[#FBBF24]' : 'text-[#F5EFE6]'
              }`}
            >
              {s.value}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
