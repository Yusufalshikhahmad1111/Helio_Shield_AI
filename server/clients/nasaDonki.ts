import { resilientFetchJson, sharedCache } from '../cache';
import type { DonkiCme, DonkiFlare, FaultInjectMode } from '../../src/lib/types';

/**
 * Post-September 30, 2026 verified NASA CCMC DONKI base URL (NO API key required).
 * Legacy api.nasa.gov/DONKI returns 404.
 */
const DONKI_BASE = 'https://ccmc.gsfc.nasa.gov/DONKI-API/get';
const TTL_MS = 30 * 60 * 1000;

function formatDateYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

interface RawDonkiLinked {
  activityID?: string;
}

interface RawDonkiFlare {
  flrID?: string;
  beginTime?: string;
  peakTime?: string;
  classType?: string;
  sourceLocation?: string;
  activeRegionNum?: number | null;
  linkedEvents?: RawDonkiLinked[] | null;
}

interface RawDonkiCmeAnalysis {
  speed?: number | null;
  halfAngle?: number | null;
  isMostAccurate?: boolean;
  enlilList?: Array<{
    isEarthGB?: boolean;
    estimatedShockArrivalTime?: string | null;
    impactList?: Array<{ location?: string; arrivalTime?: string }> | null;
  }> | null;
}

interface RawDonkiCme {
  activityID?: string;
  startTime?: string;
  note?: string;
  cmeAnalyses?: RawDonkiCmeAnalysis[] | null;
  linkedEvents?: RawDonkiLinked[] | null;
}

export interface DonkiResult {
  flares: DonkiFlare[];
  cmes: DonkiCme[];
  freshness: Record<string, string>;
  missingFeeds: string[];
  latencyMs: number;
  cacheHit: boolean;
  stale: boolean;
  failed: boolean;
}

export async function fetchNasaDonkiEvents(opts?: {
  faultInject?: FaultInjectMode;
}): Promise<DonkiResult> {
  const startedAt = performance.now();
  const faultInject = opts?.faultInject ?? 'none';

  const end = new Date();
  const start = new Date(end.getTime() - 4 * 24 * 60 * 60 * 1000);
  const startDate = formatDateYmd(start);
  const endDate = formatDateYmd(end);

  const parseArray = <T,>(text: string): T[] => {
    const trimmed = text.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  };

  const [flrRes, cmeRes] = await Promise.all([
    resilientFetchJson<RawDonkiFlare[]>({
      sourceId: 'nasaDonki',
      cacheKey: `donki:FLR:${startDate}:${endDate}`,
      url: `${DONKI_BASE}/FLR?startDate=${startDate}&endDate=${endDate}`,
      ttlMs: TTL_MS,
      timeoutMs: 8000,
      maxRetries: 1,
      faultInject,
      parseText: parseArray<RawDonkiFlare>,
      cache: sharedCache,
    }),
    resilientFetchJson<RawDonkiCme[]>({
      sourceId: 'nasaDonki',
      cacheKey: `donki:CME:${startDate}:${endDate}`,
      url: `${DONKI_BASE}/CME?startDate=${startDate}&endDate=${endDate}`,
      ttlMs: TTL_MS,
      timeoutMs: 8000,
      maxRetries: 1,
      faultInject,
      parseText: parseArray<RawDonkiCme>,
      cache: sharedCache,
    }),
  ]);

  const freshness: Record<string, string> = {};
  const missingFeeds: string[] = [];

  const flares: DonkiFlare[] = [];
  if (flrRes) {
    freshness.nasa_donki_flr = flrRes.fetchedAtUtc;
    for (const f of flrRes.data.slice(-8).reverse()) {
      flares.push({
        flrId: String(f.flrID ?? 'FLR'),
        beginTime: String(f.beginTime ?? ''),
        peakTime: String(f.peakTime ?? f.beginTime ?? ''),
        classType: String(f.classType ?? 'Unknown'),
        sourceLocation: String(f.sourceLocation ?? 'Solar Disk'),
        activeRegionNum: typeof f.activeRegionNum === 'number' ? f.activeRegionNum : null,
        linkedEvents: Array.isArray(f.linkedEvents)
          ? f.linkedEvents.map((e) => String(e.activityID ?? '')).filter(Boolean)
          : [],
      });
    }
  } else {
    missingFeeds.push('nasa_donki_flr');
  }

  const cmes: DonkiCme[] = [];
  if (cmeRes) {
    freshness.nasa_donki_cme = cmeRes.fetchedAtUtc;
    for (const c of cmeRes.data.slice(-8).reverse()) {
      const analyses = Array.isArray(c.cmeAnalyses) ? c.cmeAnalyses : [];
      const best = analyses.find((a) => a.isMostAccurate) ?? analyses[0];

      let isEarthDirected = false;
      let estimatedArrivalUtc: string | null = null;
      if (best?.enlilList && Array.isArray(best.enlilList)) {
        for (const enlil of best.enlilList) {
          if (enlil.isEarthGB || enlil.estimatedShockArrivalTime) {
            isEarthDirected = true;
            estimatedArrivalUtc = enlil.estimatedShockArrivalTime ?? estimatedArrivalUtc;
          }
          if (Array.isArray(enlil.impactList)) {
            const earthImpact = enlil.impactList.find(
              (imp) => String(imp.location ?? '').toLowerCase() === 'earth'
            );
            if (earthImpact) {
              isEarthDirected = true;
              estimatedArrivalUtc = earthImpact.arrivalTime ?? estimatedArrivalUtc;
            }
          }
        }
      }

      cmes.push({
        activityId: String(c.activityID ?? 'CME'),
        startTime: String(c.startTime ?? ''),
        speedKms: typeof best?.speed === 'number' ? Math.round(best.speed) : null,
        halfAngleDeg: typeof best?.halfAngle === 'number' ? Math.round(best.halfAngle) : null,
        isEarthDirected,
        estimatedArrivalUtc,
        note: String(c.note ?? '').slice(0, 220),
        linkedEvents: Array.isArray(c.linkedEvents)
          ? c.linkedEvents.map((e) => String(e.activityID ?? '')).filter(Boolean)
          : [],
      });
    }
  } else {
    missingFeeds.push('nasa_donki_cme');
  }

  const cacheHit = Boolean(flrRes && cmeRes && flrRes.cacheHit && cmeRes.cacheHit);
  const stale = Boolean(flrRes?.stale || cmeRes?.stale);
  const failed = !flrRes && !cmeRes;

  return {
    flares,
    cmes,
    freshness,
    missingFeeds,
    latencyMs: Number((performance.now() - startedAt).toFixed(2)),
    cacheHit,
    stale,
    failed,
  };
}
