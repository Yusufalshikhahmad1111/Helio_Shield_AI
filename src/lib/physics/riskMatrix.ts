import type {
  IgrfVector,
  LocalWeatherSnapshot,
  LocationInfo,
  OperationalDomain,
  RiskFactorBreakdown,
  SectorSpecificOutput,
  SpaceWeatherSnapshot,
} from '../types';
import { computeIgrfVector } from './geomagnetic';

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function makeFactor(
  id: string,
  labelEn: string,
  labelAr: string,
  weightPct: number,
  normalizedRisk: number,
  rawDisplay: string
): RiskFactorBreakdown {
  const clamped = Math.round(clamp(normalizedRisk, 0, 100));
  return {
    id,
    labelEn,
    labelAr,
    weightPct,
    normalizedRisk: clamped,
    contribution: Number(((weightPct / 100) * clamped).toFixed(1)),
    rawDisplay,
  };
}

export interface SectorRiskEvaluation {
  riskScore: number; // 0..100
  riskFactors: RiskFactorBreakdown[];
  sectorOutput: SectorSpecificOutput;
}

/**
 * Compute auditable 0-100 weighted Risk Matrix and domain-specific engineering outputs.
 * Formula: Risk_sector = min(100, sum(w_i * f_i(x_i)))
 */
export function computeSectorRiskMatrix(
  domain: OperationalDomain,
  location: LocationInfo,
  space: SpaceWeatherSnapshot,
  weather: LocalWeatherSnapshot,
  igrf?: IgrfVector
): SectorRiskEvaluation {
  const vec = igrf ?? computeIgrfVector(location.lat, location.lon, location.elevationM);
  const absMlat = Math.abs(location.geomagneticLat);
  const earthCme = space.recentCmes.some((c) => c.isEarthDirected);
  const bz = space.bzGsmNt ?? 0;
  const kp = space.observedKp;
  const kp24 = Math.max(space.kpMax24h, kp);
  const kp72 = Math.max(space.kpMax72hForecast, kp24);
  const wind = space.solarWindSpeedKms ?? 380;

  if (domain === 'drone') {
    // Weights sum to 100%
    const kpRisk = clamp((kp / 8.5) * 100, 0, 100);
    const windGustRisk = clamp((weather.windGustsMs / 15) * 100, 0, 100);
    const bzRisk =
      bz < 0
        ? clamp((Math.abs(bz) / 28) * 100 + (wind >= 500 ? 15 : 0), 0, 100)
        : 0;
    const compassDeclRisk = clamp(
      (Math.abs(vec.declinationDeg) / 25) * 35 + (kp >= 6 ? 65 : kp * 8),
      0,
      100
    );
    const precipRisk =
      weather.precipitationMm > 0.5
        ? clamp(65 + weather.precipitationMm * 15, 0, 100)
        : 0;

    const factors = [
      makeFactor('kp', 'Planetary Kp', 'مؤشر Kp الكوكبي', 38, kpRisk, `Kp ${kp.toFixed(1)}`),
      makeFactor('gusts', 'Wind Gusts (10m)', 'هبّات الرياح', 24, windGustRisk, `${weather.windGustsMs.toFixed(1)} m/s`),
      makeFactor('gnss_bz', 'GNSS / L1 Bz Drift', 'اضطراب GNSS / Bz', 18, bzRisk, `${bz >= 0 ? '+' : ''}${bz.toFixed(1)} nT`),
      makeFactor('compass', 'IGRF-14 Compass Stress', 'إجهاد بوصلة IGRF-14', 10, compassDeclRisk, `D ${vec.declinationDeg.toFixed(1)}°`),
      makeFactor('precip', 'Precipitation', 'الهطول المطري', 10, precipRisk, `${weather.precipitationMm.toFixed(1)} mm`),
    ];

    let riskScore = Math.round(factors.reduce((sum, f) => sum + f.contribution, 0));
    // Hard operational safety floors matching NOAA storm severity
    if (kp >= 8.5) riskScore = Math.max(riskScore, 94);
    else if (kp >= 6.0 || weather.windGustsMs >= 12.0 || weather.precipitationMm > 0.5) {
      riskScore = Math.max(riskScore, 72);
    }
    riskScore = clamp(riskScore, 0, 100);

    const maxSafeAltitudeM =
      riskScore >= 85 ? 0 : riskScore >= 65 ? 40 : riskScore >= 40 ? 80 : 120;
    const navMode =
      riskScore >= 75
        ? 'Visual / ATTI Only'
        : riskScore >= 45
        ? 'Multi-GNSS + OptFlow'
        : 'GPS / RTK Nominal';

    return {
      riskScore,
      riskFactors: factors,
      sectorOutput: {
        badgeEn: navMode,
        badgeAr:
          riskScore >= 75
            ? 'بصري / ATTI فقط'
            : riskScore >= 45
            ? 'ملاحة متعددة + بصري'
            : 'GPS / RTK مستقر',
        headlineEn:
          maxSafeAltitudeM === 0
            ? 'Ground Drone (0 m AGL)'
            : `Max Safe Alt: ${maxSafeAltitudeM} m AGL`,
        headlineAr:
          maxSafeAltitudeM === 0
            ? 'إيقاف الإقلاع (0 م)'
            : `الارتفاع الآمن الأقصى: ${maxSafeAltitudeM} م`,
        detailEn: `Dipole Approx. D: ${vec.declinationDeg.toFixed(1)}° · F: ${vec.intensityNt.toLocaleString('en-US')} nT · Mode: ${navMode}`,
        detailAr: `تقريب ثنائي القطب D: ${vec.declinationDeg.toFixed(1)}° · الشدة: ${vec.intensityNt.toLocaleString('en-US')} nT`,
        maxSafeAltitudeM,
        navMode,
      },
    };
  }

  if (domain === 'agriculture_rtk') {
    const ionoKpRisk = clamp((kp24 / 8.0) * 100, 0, 100);
    const bzRisk = bz < 0 ? clamp((Math.abs(bz) / 25) * 100, 0, 100) : 0;
    const cmeRisk = earthCme ? 95 : clamp(((kp72 - 3) / 5) * 60, 0, 60);
    const flareRisk = clamp((space.rScale / 4) * 100, 0, 100);
    const magLatFactor = clamp(((absMlat - 15) / 50) * 100, 10, 100);

    const factors = [
      makeFactor('iono_kp', 'Ionospheric Kp (24h)', 'تشوه الأيونوسفير Kp', 38, ionoKpRisk, `Kp ${kp24.toFixed(1)}`),
      makeFactor('bz_scint', 'IMF Bz Coupling', 'اقتران المجال Bz', 22, bzRisk, `${bz >= 0 ? '+' : ''}${bz.toFixed(1)} nT`),
      makeFactor('cme', 'Earth-Directed CME', 'انبعاث CME للأرض', 20, cmeRisk, earthCme ? 'ACTIVE' : 'NONE'),
      makeFactor('flare', 'GOES Flare X-Ray', 'توهجات الأشعة السينية', 10, flareRisk, `R${space.rScale}`),
      makeFactor('mlat', 'Magnetic Latitude', 'حساسية العرض المغناطيسي', 10, magLatFactor, `${location.geomagneticLat.toFixed(1)}°`),
    ];

    let riskScore = Math.round(factors.reduce((sum, f) => sum + f.contribution, 0));
    if (kp24 >= 8.5 && earthCme) riskScore = Math.max(riskScore, 95);
    else if (kp24 >= 7.0 || (kp >= 6.0 && earthCme)) riskScore = Math.max(riskScore, 78);
    else if (kp72 < 3.5 && !earthCme && bz >= -4) riskScore = Math.min(riskScore, 14);
    riskScore = clamp(riskScore, 0, 100);

    // Empirical order-of-magnitude drift estimate (NOT a survey-grade ionospheric model):
    // ~±1-3 cm in quiet conditions, up to ±7000 cm (~70m) during G5-class storms
    const estimatedDriftCm =
      kp >= 8.5
        ? Math.round(3500 + (absMlat / 60) * 3500)
        : kp >= 7
        ? Math.round(180 + (kp - 7) * 600)
        : kp >= 5
        ? Math.round(20 + (kp - 5) * 60)
        : kp >= 3.5
        ? Math.round(4 + (kp - 3.5) * 8)
        : 2;

    const fixStability: 'RTK-FIX' | 'FLOAT-RISK' | 'LOSS-LIKELY' =
      riskScore >= 70 ? 'LOSS-LIKELY' : riskScore >= 38 ? 'FLOAT-RISK' : 'RTK-FIX';

    const driftDisplay =
      estimatedDriftCm >= 100
        ? `±${(estimatedDriftCm / 100).toFixed(1)} m`
        : `±${estimatedDriftCm} cm`;

    return {
      riskScore,
      riskFactors: factors,
      sectorOutput: {
        badgeEn: fixStability,
        badgeAr:
          fixStability === 'LOSS-LIKELY'
            ? 'فقدان تثبيت محتمل'
            : fixStability === 'FLOAT-RISK'
            ? 'خطر RTK-Float'
            : 'تثبيت RTK مستقر',
        headlineEn: `Est. Drift (empirical): ${driftDisplay}`,
        headlineAr: `انحراف تقديري (تجريبي): ${driftDisplay}`,
        detailEn: `24h Peak Kp ${kp24.toFixed(1)} · ${earthCme ? 'Earth-directed CME inbound' : 'No inbound CME'} · Order-of-magnitude guide`,
        detailAr: `ذروة Kp (24س): ${kp24.toFixed(1)} · ${earthCme ? 'انبعاث CME متجه للأرض' : 'لا يوجد CME موجه للأرض'} · تقدير استرشادي`,
        estimatedDriftCm,
        fixStability,
      },
    };
  }

  if (domain === 'hf_radio') {
    const isDay = weather.isDay || weather.solarElevationDeg > 0;
    const xrayRisk = isDay ? clamp((space.rScale / 4) * 100, 0, 100) : clamp((space.rScale / 5) * 30, 0, 30);
    const protonRisk = absMlat >= 55 ? clamp((space.sScale / 3) * 100, 0, 100) : clamp((space.sScale / 5) * 25, 0, 25);
    const f2StormRisk = clamp(((kp - 1) / 8) * 100, 0, 100);
    const flareEventRisk = space.recentFlares.some((f) => f.classType.startsWith('X'))
      ? 90
      : space.recentFlares.some((f) => f.classType.startsWith('M'))
      ? 50
      : 5;

    const factors = [
      makeFactor('r_scale', 'D-Region Absorption (R)', 'امتصاص طبقة D', 40, xrayRisk, `R${space.rScale} (${isDay ? 'DAY' : 'NIGHT'})`),
      makeFactor('f2_kp', 'F2 MUF Depression (Kp)', 'اضطراب طبقة F2', 25, f2StormRisk, `Kp ${kp.toFixed(1)}`),
      makeFactor('pca_s', 'Polar Cap Protons (S)', 'امتصاص قطبي PCA', 20, protonRisk, `S${space.sScale}`),
      makeFactor('donki_flr', 'Active M/X Flares', 'توهجات DONKI', 15, flareEventRisk, space.xrayClass),
    ];

    let riskScore = Math.round(factors.reduce((sum, f) => sum + f.contribution, 0));
    if (isDay && space.rScale >= 3) riskScore = Math.max(riskScore, 88);
    if (absMlat >= 60 && space.sScale >= 2) riskScore = Math.max(riskScore, 84);
    riskScore = clamp(riskScore, 0, 100);

    const bandGuidance =
      isDay && space.rScale >= 3
        ? 'SATCOM / VHF Backup'
        : isDay && space.rScale >= 1
        ? 'Step up > 14 MHz'
        : kp >= 6
        ? 'Step down 5–10 MHz'
        : 'Nominal 3–30 MHz';

    return {
      riskScore,
      riskFactors: factors,
      sectorOutput: {
        badgeEn: `R${space.rScale} / S${space.sScale}`,
        badgeAr: `انقطاع R${space.rScale} / S${space.sScale}`,
        headlineEn: bandGuidance,
        headlineAr:
          isDay && space.rScale >= 3
            ? 'تحويل إلى SATCOM / VHF'
            : isDay && space.rScale >= 1
            ? 'انتقل لترددات > 14 MHz'
            : kp >= 6
            ? 'اخفض التردد (5–10 MHz)'
            : 'انتشار طبيعي (3–30 MHz)',
        detailEn: `Solar elevation ${weather.solarElevationDeg.toFixed(0)}° · D-RAP caveat active on 2.5–4 MHz`,
        detailAr: `زاوية الشمس ${weather.solarElevationDeg.toFixed(0)}° · تنبيه D-RAP نشط لنطاق 2.5–4 MHz`,
        bandGuidance,
      },
    };
  }

  // Aurora Visibility: Higher RISK = poorer viewing / blocked sky; also report explicit visualProbabilityPct
  const isDark = weather.solarElevationDeg <= -6.0;
  const clouds = weather.cloudCoverPct;
  const minKp = location.minKpAurora;
  const ovation = space.ovationProbLocal ?? 0;

  const daylightRisk = isDark ? 0 : 100;
  const cloudRisk = clamp(clouds, 0, 100);
  const kpGap = minKp - kp;
  const magGapRisk = kpGap <= 0 ? 0 : clamp((kpGap / 5.5) * 100, 0, 100);
  const bzBonusRisk = bz <= -5 ? 5 : bz < 0 ? 25 : 55;

  const factors = [
    makeFactor('darkness', 'Solar Darkness', 'الظلام الفلكي', 30, daylightRisk, `${weather.solarElevationDeg.toFixed(0)}°`),
    makeFactor('clouds', 'Cloud Cover', 'الغطاء السحابي', 30, cloudRisk, `${clouds.toFixed(0)}%`),
    makeFactor('mag_reach', 'IGRF-14 Kp Gap', 'فجوة Kp المغناطيسية', 30, magGapRisk, `Need ${minKp.toFixed(1)}`),
    makeFactor('bz_trigger', 'Bz Substorm Trigger', 'محفّز Bz للشفق', 10, bzBonusRisk, `${bz >= 0 ? '+' : ''}${bz.toFixed(1)} nT`),
  ];

  let riskScore = Math.round(factors.reduce((sum, f) => sum + f.contribution, 0));
  if (!isDark) riskScore = Math.max(riskScore, 85);
  riskScore = clamp(riskScore, 0, 100);

  // Visual viewing probability % (inverse of blocking factors, capped cleanly by darkness & clouds)
  const rawProb = isDark
    ? Math.max(ovation, Math.round(clamp(100 - magGapRisk * 1.15, 0, 95)))
    : 0;
  const cloudAttenuation = clamp(1 - clouds / 100, 0, 1);
  const visualProbabilityPct = Math.round(rawProb * (0.25 + 0.75 * cloudAttenuation));

  const isNorthern = location.lat >= 0;
  return {
    riskScore,
    riskFactors: factors,
    sectorOutput: {
      badgeEn: `${visualProbabilityPct}% Chance`,
      badgeAr: `احتمال ${visualProbabilityPct}%`,
      headlineEn: isNorthern ? 'Look North (Poleward)' : 'Look South (Poleward)',
      headlineAr: isNorthern ? 'أفضل اتجاه: الشمال المغناطيسي' : 'أفضل اتجاه: الجنوب المغناطيسي',
      detailEn: `MinKp ${minKp.toFixed(1)} at ${location.geomagneticLat.toFixed(1)}° MLat · Clouds ${clouds.toFixed(0)}%`,
      detailAr: `أدنى Kp: ${minKp.toFixed(1)} عند ${location.geomagneticLat.toFixed(1)}° · الغيوم ${clouds.toFixed(0)}%`,
      visualProbabilityPct,
      bestDirectionEn: isNorthern ? 'North' : 'South',
      bestDirectionAr: isNorthern ? 'الشمال' : 'الجنوب',
    },
  };
}
