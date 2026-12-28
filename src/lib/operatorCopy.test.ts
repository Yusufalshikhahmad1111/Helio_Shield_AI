import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOperatorSummary,
  formatConfidenceLabel,
  stripDuplicateWarningPrefix,
} from './operatorCopy';
import type { DecisionReport, OperationalDomain, VerdictStatus } from './types';

function makeDummyReport(
  domain: OperationalDomain,
  status: VerdictStatus
): DecisionReport {
  return {
    query: 'test',
    language: 'ar',
    location: {
      name: 'Aleppo',
      nameAr: 'حلب',
      country: 'Syria',
      countryAr: 'سوريا',
      lat: 36.2,
      lon: 37.13,
      elevationM: 380,
      geomagneticLat: 33.4,
      minKpAurora: 7.5,
    },
    primaryDomain: domain,
    verdict: {
      domain,
      status,
      riskScore: status === 'GO' ? 12 : status === 'CAUTION' ? 31 : 82,
      confidence: 'HIGH',
      primaryReasons: [],
      keyMetrics: [],
      actionableSteps: [],
      scientificCaveats: [],
      riskFactors: [],
      sectorOutput: {
        headlineEn: 'Safe up to 120 m',
        headlineAr: 'آمن حتى 120 م',
        detailEn: '',
        detailAr: '',
        badgeEn: '',
        badgeAr: '',
        maxSafeAltitudeM: status === 'NO_GO' ? 0 : status === 'CAUTION' ? 60 : 120,
        estimatedDriftCm: status === 'GO' ? 2 : status === 'CAUTION' ? 18 : 65,
        fixStability: status === 'GO' ? 'RTK-FIX' : status === 'CAUTION' ? 'FLOAT-RISK' : 'LOSS-LIKELY',
        visualProbabilityPct: status === 'GO' ? 72 : status === 'CAUTION' ? 32 : 5,
      },
    },
    allDomainVerdicts: {} as DecisionReport['allDomainVerdicts'],
    spaceWeather: {
      mode: 'live',
      observedKp: 4.0,
      kpMax24h: 4.5,
      kpMax72hForecast: 5.0,
      gScale: 0,
      rScale: 0,
      sScale: 0,
      xrayFluxWm2: null,
      xrayClass: 'C1.0',
      protonFluxPfu: null,
      solarWindSpeedKms: 520,
      solarWindDensityCm3: 5,
      bzGsmNt: -8.2,
      bzMin3hNt: -9.1,
      btNt: 11.2,
      southwardBzAlert: true,
      ovationProbLocal: 20,
      kpSeries: [],
      solarWindSeries: [],
      recentFlares: [],
      recentCmes: [],
      activeAlerts: [],
      feedFreshnessUtc: {},
      missingFeeds: [],
      generatedAtUtc: new Date().toISOString(),
    },
    localWeather: {
      cloudCoverPct: 15,
      windSpeedMs: 4,
      windGustsMs: 7,
      precipitationMm: 0,
      visibilityM: 10000,
      isDay: false,
      solarElevationDeg: -15,
      twilightState: 'dark',
      temperatureC: 18,
      fetchedAtUtc: new Date().toISOString(),
      source: 'open-meteo',
    },
    aiSynthesis: null,
    aiError: null,
    staleData: status === 'DEGRADED',
  };
}

describe('operatorCopy', () => {
  it('translates confidence labels in Arabic and English', () => {
    assert.equal(formatConfidenceLabel('HIGH', 'ar'), 'ثقة عالية');
    assert.equal(formatConfidenceLabel('MEDIUM', 'ar'), 'ثقة متوسطة');
    assert.equal(formatConfidenceLabel('LOW', 'ar'), 'ثقة منخفضة');
    assert.equal(formatConfidenceLabel('HIGH', 'en'), 'High Confidence');
    assert.equal(formatConfidenceLabel('MEDIUM', 'en'), 'Medium Confidence');
    assert.equal(formatConfidenceLabel('LOW', 'en'), 'Low Confidence');
  });

  it('strips duplicated Arabic and English early-warning prefixes', () => {
    assert.equal(
      stripDuplicateWarningPrefix('إنذار مبكر نشط (1–72 ساعة): راقب انعطاف Bz جنوباً.'),
      'راقب انعطاف Bz جنوباً.'
    );
    assert.equal(
      stripDuplicateWarningPrefix('Active early warning (1–72h): Monitor inbound CME.'),
      'Monitor inbound CME.'
    );
    assert.equal(
      stripDuplicateWarningPrefix('Early warning: Expect minor fading.'),
      'Expect minor fading.'
    );
    assert.equal(
      stripDuplicateWarningPrefix('إنذار مبكر (1–72 ساعة): إنذار مبكر نشط (1–72 ساعة): نص مكرر.'),
      'نص مكرر.'
    );
  });

  it('keeps Simple (Operator) copy free of technical jargon across all domains and verdicts', () => {
    const forbidden = /\b(L1|Bz|nT|Kp|MLat|IGRF-14|CME)\b/i;
    const domains: OperationalDomain[] = ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'];
    const verdicts: VerdictStatus[] = ['GO', 'CAUTION', 'NO_GO', 'DEGRADED'];
    const langs = ['ar', 'en'] as const;

    for (const domain of domains) {
      for (const status of verdicts) {
        for (const lang of langs) {
          const summary = buildOperatorSummary(makeDummyReport(domain, status), lang);
          const combined = [
            summary.questionTitle,
            summary.meaning,
            ...summary.actions,
            ...summary.quickFacts.map((f) => `${f.label} ${f.value}`),
            summary.earlyWarningPlain ?? '',
          ].join(' ');
          assert.equal(
            forbidden.test(combined),
            false,
            `Found forbidden jargon in ${domain}/${status}/${lang}: ${combined}`
          );
          assert.ok(summary.actions.length >= 2 && summary.actions.length <= 3);
        }
      }
    }
  });
});
