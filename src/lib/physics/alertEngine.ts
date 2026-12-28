import type {
  LocationInfo,
  ProactiveAlertPayload,
  SpaceWeatherSnapshot,
} from '../types';
import { estimateL1ArrivalMinutes } from '../observatory';

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Proactive CME & Geomagnetic Alert Evaluator.
 * Produces structured Webhook + Telegram-ready payloads with ETA countdown and deduplication hash.
 */
export function buildProactiveAlertPayload(
  location: LocationInfo,
  space: SpaceWeatherSnapshot
): ProactiveAlertPayload {
  const nowIso = new Date().toISOString();
  const earthCme = space.recentCmes.find((c) => c.isEarthDirected);
  const cityLabel = location.name;
  const cityLabelAr = location.nameAr ?? location.name;

  if (space.observedKp >= 6.67) {
    const sev = space.observedKp >= 8.5 ? 'critical' : 'warning';
    const event = `GEOMAG_STORM_G${space.gScale}`;
    const actionEn = 'Suspend sensitive RTK planting & precision UAV photogrammetry; switch polar/dayside HF links to backup.';
    const actionAr = 'علّق مهام RTK الحساسة ومسح الدرون الدقيق وفعّل بدائل اتصالات HF فوراً.';
    const hash = simpleHash(`${event}:${space.gScale}:${location.name}:${nowIso.slice(0, 13)}`);

    return {
      id: `hs-${hash}`,
      severity: sev,
      titleEn: `Active G${space.gScale} Geomagnetic Storm (Kp ${space.observedKp.toFixed(1)})`,
      titleAr: `عاصفة جيومغناطيسية نشطة G${space.gScale} (Kp ${space.observedKp.toFixed(1)})`,
      summaryEn: `Severe planetary disturbance detected. ${actionEn}`,
      summaryAr: `تم رصد اضطراب كوكبي قوي. ${actionAr}`,
      etaHours: 0,
      etaUtc: nowIso,
      triggerSource: 'NOAA_KP_STORM',
      dedupeHash: hash,
      telegramText: `🚨 HelioShield Alert [${event}]\nLocation: ${cityLabel} (MLat ${location.geomagneticLat.toFixed(1)}°)\nKp: ${space.observedKp.toFixed(1)} | Bz: ${space.bzGsmNt ?? '—'} nT | Wind: ${space.solarWindSpeedKms ?? '—'} km/s\nAction: ${actionEn}`,
      webhookJson: {
        service: 'HelioShield-AI',
        version: '1.1.0',
        event,
        severity: sev,
        etaHours: 0,
        etaUtc: nowIso,
        kp: space.observedKp,
        bzNt: space.bzGsmNt,
        windKms: space.solarWindSpeedKms,
        location: cityLabel,
        recommendedAction: actionEn,
        timestampUtc: nowIso,
      },
    };
  }

  if (earthCme) {
    const etaMs = earthCme.estimatedArrivalUtc
      ? Date.parse(earthCme.estimatedArrivalUtc) - Date.now()
      : NaN;
    const etaHours =
      Number.isFinite(etaMs) && etaMs > 0
        ? Math.round(etaMs / 3_600_000)
        : 24;
    const hash = simpleHash(`${earthCme.activityId}:${location.name}`);
    const actionEn = 'Pre-schedule sensitive RTK/UAV operations ahead of CME shock arrival.';
    const actionAr = 'جدول عمليات الدرون والـ RTK الحساسة قبل وصول صدمة الانبعاث الإكليلي.';

    return {
      id: `hs-${hash}`,
      severity: etaHours <= 12 ? 'critical' : 'warning',
      titleEn: `Earth-Directed CME Detected (ETA ~${etaHours}h)`,
      titleAr: `رصد انبعاث إكليلي متجه للأرض (الوصول خلال ~${etaHours} ساعة)`,
      summaryEn: `NASA DONKI ${earthCme.activityId} (${earthCme.speedKms ?? 'N/A'} km/s). ${actionEn}`,
      summaryAr: `مرصد NASA DONKI يرصد ${earthCme.activityId} بسرعة ${earthCme.speedKms ?? '—'} كم/ثا. ${actionAr}`,
      etaHours,
      etaUtc: earthCme.estimatedArrivalUtc,
      triggerSource: 'NASA_DONKI_CME',
      dedupeHash: hash,
      telegramText: `⚠️ HelioShield CME Alert\nID: ${earthCme.activityId}\nSpeed: ${earthCme.speedKms ?? '—'} km/s | ETA: ~${etaHours}h\nLocation: ${cityLabel}\nAction: ${actionEn}`,
      webhookJson: {
        service: 'HelioShield-AI',
        version: '1.1.0',
        event: 'CME_EARTH_DIRECTED',
        severity: etaHours <= 12 ? 'critical' : 'warning',
        etaHours,
        etaUtc: earthCme.estimatedArrivalUtc,
        kp: space.observedKp,
        bzNt: space.bzGsmNt,
        windKms: space.solarWindSpeedKms,
        location: cityLabel,
        recommendedAction: actionEn,
        timestampUtc: nowIso,
      },
    };
  }

  if (space.southwardBzAlert) {
    const arrivalMin = estimateL1ArrivalMinutes(space.solarWindSpeedKms) ?? 45;
    const etaHours = Number((arrivalMin / 60).toFixed(1));
    const hash = simpleHash(`BZ:${space.bzGsmNt}:${location.name}:${nowIso.slice(0, 13)}`);
    const actionEn = 'Expect possible geomagnetic escalation within 30–90 minutes; hold tight GNSS margins.';
    const actionAr = 'استعد لاحتمال تصاعد Kp خلال 30–90 دقيقة مع تشديد هوامش أمان الملاحة.';

    return {
      id: `hs-${hash}`,
      severity: 'warning',
      titleEn: `L1 Southward Bz Precursor (ETA ~${arrivalMin} min)`,
      titleAr: `إنذار L1 مبكر: انعطاف Bz جنوباً (~${arrivalMin} دقيقة)`,
      summaryEn: `Bz = ${space.bzGsmNt?.toFixed(1)} nT with ${space.solarWindSpeedKms?.toFixed(0)} km/s wind. ${actionEn}`,
      summaryAr: `Bz = ${space.bzGsmNt?.toFixed(1)} nT مع رياح ${space.solarWindSpeedKms?.toFixed(0)} كم/ثا. ${actionAr}`,
      etaHours,
      etaUtc: new Date(Date.now() + arrivalMin * 60_000).toISOString(),
      triggerSource: 'L1_SOUTHWARD_BZ',
      dedupeHash: hash,
      telegramText: `🟡 HelioShield L1 Precursor\nBz: ${space.bzGsmNt?.toFixed(1)} nT | Wind: ${space.solarWindSpeedKms?.toFixed(0)} km/s\nETA: ~${arrivalMin} min | Location: ${cityLabel}\nAction: ${actionEn}`,
      webhookJson: {
        service: 'HelioShield-AI',
        version: '1.1.0',
        event: 'L1_SOUTHWARD_BZ_ALERT',
        severity: 'warning',
        etaHours,
        etaUtc: new Date(Date.now() + arrivalMin * 60_000).toISOString(),
        kp: space.observedKp,
        bzNt: space.bzGsmNt,
        windKms: space.solarWindSpeedKms,
        location: cityLabel,
        recommendedAction: actionEn,
        timestampUtc: nowIso,
      },
    };
  }

  const hash = simpleHash(`NOMINAL:${location.name}:${nowIso.slice(0, 10)}`);
  return {
    id: `hs-${hash}`,
    severity: 'info',
    titleEn: `No Active Solar Storm Alerts for ${cityLabel}`,
    titleAr: `لا توجد تنبيهات عواصف شمسية نشطة لمدينة ${cityLabelAr}`,
    summaryEn: 'NOAA SWPC, NASA DONKI, and L1 Bz monitors report nominal conditions. Automated webhook alerts stand by.',
    summaryAr: 'تشير قياسات NOAA SWPC وNASA DONKI ونقطة L1 إلى استقرار كامل. نظام التنبيهات الاستباقية في وضع الاستعداد.',
    etaHours: null,
    etaUtc: null,
    triggerSource: 'NOMINAL',
    dedupeHash: hash,
    telegramText: `✅ HelioShield Nominal\nLocation: ${cityLabel} (MLat ${location.geomagneticLat.toFixed(1)}°)\nKp: ${space.observedKp.toFixed(1)} (G${space.gScale}) | No active CME/Bz alerts.`,
    webhookJson: {
      service: 'HelioShield-AI',
      version: '1.1.0',
      event: 'SPACE_WEATHER_NOMINAL',
      severity: 'info',
      etaHours: null,
      etaUtc: null,
      kp: space.observedKp,
      bzNt: space.bzGsmNt,
      windKms: space.solarWindSpeedKms,
      location: cityLabel,
      recommendedAction: 'Proceed with standard operational checklists.',
      timestampUtc: nowIso,
    },
  };
}
