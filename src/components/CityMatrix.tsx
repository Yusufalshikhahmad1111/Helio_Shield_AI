import { useMemo, useState } from 'react';
import type {
  Language,
  LocationInfo,
  OperationalDomain,
  SpaceWeatherSnapshot,
  VerdictStatus,
} from '../lib/types';
import { REFERENCE_CITIES } from '../lib/physics/fixtures';
import { evaluateAndFilterCities, type CityMatrixFilter } from '../lib/observatory';
import { DOMAIN_LABELS, t, VERDICT_LABELS } from '../lib/i18n';

interface CityMatrixProps {
  language: Language;
  activeLocation: LocationInfo;
  activeDomain: OperationalDomain;
  spaceWeather: SpaceWeatherSnapshot;
  onInspectCity: (city: {
    cityName: string;
    lat: number;
    lon: number;
    domain: OperationalDomain;
  }) => void;
}

function getVerdictTextColor(status: VerdictStatus): string {
  if (status === 'GO') return 'text-[#4ADE80]';
  if (status === 'CAUTION') return 'text-[#FBBF24]';
  return 'text-[#F87171]';
}

export function CityMatrix({
  language,
  activeLocation,
  activeDomain,
  spaceWeather,
  onInspectCity,
}: CityMatrixProps) {
  const copy = t(language);
  const isAr = language === 'ar';
  const [filter, setFilter] = useState<CityMatrixFilter>('all');

  const rows = useMemo(
    () => evaluateAndFilterCities(REFERENCE_CITIES, spaceWeather, activeDomain, filter),
    [spaceWeather, activeDomain, filter]
  );

  const filterTabs: Array<{ id: CityMatrixFilter; ar: string; en: string }> = [
    { id: 'all', ar: 'جميع المدن', en: 'All Cities' },
    { id: 'go', ar: 'مناسب الآن', en: 'GO Now' },
    { id: 'caution_or_nogo', ar: 'حذر / إيقاف', en: 'Caution / No-Go' },
    { id: 'high_lat', ar: 'خطوط عرض عالية', en: 'High Latitude' },
  ];

  const currentKp = spaceWeather.observedKp;

  return (
    <section id="city-matrix" className="scroll-mt-20 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[#F5EFE6] headline-balance">
            {copy.citiesTitle}
          </h2>
          <p className="mt-1 text-sm text-[#A89B8C] max-w-3xl">
            {copy.citiesSubtitle}
          </p>
        </div>

        {/* Interactive City Matrix Filter Tabs */}
        <div
          role="group"
          aria-label={isAr ? 'تصفية مدن المرجع' : 'Filter reference cities'}
          className="flex flex-wrap items-center gap-1 rounded-md border border-[#2A231C] bg-[#12100E] p-1"
        >
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[34px] rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#2A221A] text-[#FBBF24]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                {isAr ? tab.ar : tab.en}
              </button>
            );
          })}
        </div>
      </div>

      <div className="observatory-panel overflow-x-auto rounded-lg">
        <table className="w-full text-start border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#241E18] bg-[#100E0C] text-xs font-semibold text-[#9C8E7E]">
              <th className="px-5 py-3.5 text-start">{copy.colCity}</th>
              <th className="px-4 py-3.5 text-start">{copy.colGeoLat}</th>
              <th className="px-4 py-3.5 text-start">{copy.colMagLat}</th>
              <th className="px-4 py-3.5 text-start">{copy.colMinKp}</th>
              <th className="px-4 py-3.5 text-start whitespace-nowrap">
                {isAr
                  ? `حالة ${DOMAIN_LABELS[activeDomain].shortAr}`
                  : `${DOMAIN_LABELS[activeDomain].shortEn} Verdict`}
              </th>
              <th className="px-4 py-3.5 text-start">{copy.colNote}</th>
              <th className="px-5 py-3.5 text-end">{copy.colAction}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#211B16]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-8 text-center text-xs text-[#9C8E7E]">
                  {isAr
                    ? 'لا توجد مدن مطابقة لهذا التصنيف تحت ظروف الطقس الفضائي الحالية.'
                    : 'No reference cities match this filter under the current space weather conditions.'}
                </td>
              </tr>
            ) : (
              rows.map(({ city, location, status, riskScore }) => {
                const magLat = location.geomagneticLat;
                const minKp = location.minKpAurora;
                const isSelected =
                  Math.abs(activeLocation.lat - city.lat) < 0.25 &&
                  Math.abs(activeLocation.lon - city.lon) < 0.25;
                const auroraReachableNow = currentKp >= minKp;
                const vLabel = VERDICT_LABELS[status];

                return (
                  <tr
                    key={city.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-[#1E1812]' : 'hover:bg-[#181410]'
                    }`}
                  >
                    <td className="px-5 py-3.5 font-medium text-[#F5EFE6] whitespace-nowrap">
                      {isAr ? city.nameAr : city.name}
                      <span className="block text-xs font-normal text-[#8B7E70]">
                        {isAr ? city.countryAr : city.country}
                      </span>
                    </td>
                    <td dir="ltr" className="px-4 py-3.5 font-mono-tabular text-xs text-[#C7B9A8] whitespace-nowrap">
                      {city.lat.toFixed(2)}° N
                    </td>
                    <td dir="ltr" className="px-4 py-3.5 font-mono-tabular text-xs font-semibold text-[#FBBF24] whitespace-nowrap">
                      {magLat.toFixed(2)}°
                    </td>
                    <td dir="ltr" className="px-4 py-3.5 font-mono-tabular text-xs whitespace-nowrap">
                      <span
                        className={
                          auroraReachableNow ? 'text-[#4ADE80] font-semibold' : 'text-[#D8CEC2]'
                        }
                      >
                        ~{minKp.toFixed(1)}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs font-semibold whitespace-nowrap">
                      <span className={getVerdictTextColor(status)}>
                        {vLabel.glyph}{' '}
                        {status === 'GO'
                          ? isAr
                            ? 'مناسب'
                            : 'GO'
                          : status === 'CAUTION'
                          ? isAr
                            ? 'حذر'
                            : 'CAUTION'
                          : isAr
                          ? 'إيقاف'
                          : 'NO-GO'}
                      </span>
                      <span dir="ltr" className="ms-2 font-mono-tabular text-[11px] font-normal text-[#A89B8C]">
                        {riskScore}/100
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs leading-relaxed text-[#B8ADA0] max-w-md">
                      {isAr ? city.operationalNoteAr : city.operationalNoteEn}
                    </td>
                    <td className="px-5 py-3.5 text-end whitespace-nowrap">
                      <button
                        type="button"
                        data-tour={`city-inspect-${city.id}`}
                        onClick={() =>
                          onInspectCity({
                            cityName: city.name,
                            lat: city.lat,
                            lon: city.lon,
                            domain: city.defaultDomain,
                          })
                        }
                        aria-label={`${copy.inspectCity} ${
                          isAr ? city.nameAr : city.name
                        }`}
                        className="min-h-[36px] rounded-md border border-[#3B3025] bg-[#17130F] px-3.5 py-1.5 text-xs font-medium text-[#F5EFE6] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        {copy.inspectCity}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
