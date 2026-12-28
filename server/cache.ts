import type {
  CircuitState,
  ExternalSourceId,
  FaultInjectMode,
  FeedResilienceMetric,
  ResilienceSnapshot,
} from '../src/lib/types';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  staleUntil: number;
  cachedAtUtc: string;
}

interface SourceTracker {
  sourceId: ExternalSourceId;
  labelEn: string;
  labelAr: string;
  ttlSeconds: number;
  circuitState: CircuitState;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  openedAt: number | null;
  cacheHits: number;
  staleServes: number;
  lastLatencyMs: number | null;
  lastSuccessUtc: string | null;
  lastError: string | null;
  isStale: boolean;
}

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_OPEN_MS = 10 * 60 * 1000; // 10 minutes cooldown
const STALE_WINDOW_MULTIPLIER = 6; // Keep stale entries 6x longer for SWR resilience

export const VALID_FAULT_MODES = new Set<FaultInjectMode>([
  'none',
  'noaa_fail',
  'gemini_fail',
  'donki_fail',
  'weather_fail',
  'all_fail',
]);

export function normalizeFaultInject(raw: unknown): FaultInjectMode {
  if (typeof raw !== 'string') return 'none';
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'noaa_timeout') return 'noaa_fail';
  if (cleaned === 'gemini_error') return 'gemini_fail';
  return VALID_FAULT_MODES.has(cleaned as FaultInjectMode)
    ? (cleaned as FaultInjectMode)
    : 'none';
}

export function isFaultActiveForSource(
  faultInject: FaultInjectMode,
  sourceId: ExternalSourceId
): boolean {
  if (faultInject === 'none') return false;
  if (faultInject === 'all_fail') return true;
  if (faultInject === 'noaa_fail' && sourceId === 'noaaSwpc') return true;
  if (faultInject === 'donki_fail' && sourceId === 'nasaDonki') return true;
  if (faultInject === 'weather_fail' && sourceId === 'openMeteo') return true;
  if (faultInject === 'gemini_fail' && sourceId === 'gemini') return true;
  return false;
}

/**
 * Multi-tier Stale-While-Revalidate (SWR) TTL Cache with independent
 * per-source Circuit Breakers and real runtime metrics (no fabricated uptime numbers).
 */
export class SwrCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private maxEntries: number;
  private trackers = new Map<ExternalSourceId, SourceTracker>();
  private circuitThreshold: number;
  private circuitOpenMs: number;

  constructor(
    maxEntries = 300,
    opts?: { circuitThreshold?: number; circuitOpenMs?: number }
  ) {
    this.maxEntries = maxEntries;
    this.circuitThreshold = opts?.circuitThreshold ?? CIRCUIT_FAILURE_THRESHOLD;
    this.circuitOpenMs = opts?.circuitOpenMs ?? CIRCUIT_OPEN_MS;

    this.registerSource('noaaSwpc', 'NOAA SWPC', 'NOAA SWPC', 300);
    this.registerSource('nasaDonki', 'NASA CCMC DONKI', 'NASA CCMC DONKI', 1800);
    this.registerSource('openMeteo', 'Open-Meteo Weather', 'طقس Open-Meteo', 900);
    this.registerSource('gemini', 'Gemini Advisory', 'مستشار Gemini', 0);
  }

  registerSource(
    sourceId: ExternalSourceId,
    labelEn: string,
    labelAr: string,
    ttlSeconds: number
  ) {
    if (!this.trackers.has(sourceId)) {
      this.trackers.set(sourceId, {
        sourceId,
        labelEn,
        labelAr,
        ttlSeconds,
        circuitState: 'CLOSED',
        totalRequests: 0,
        successCount: 0,
        failureCount: 0,
        consecutiveFailures: 0,
        openedAt: null,
        cacheHits: 0,
        staleServes: 0,
        lastLatencyMs: null,
        lastSuccessUtc: null,
        lastError: null,
        isStale: false,
      });
    }
  }

  getFresh<T>(key: string): { value: T; cachedAtUtc: string } | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) return null;
    return { value: entry.value as T, cachedAtUtc: entry.cachedAtUtc };
  }

  getStale<T>(key: string): { value: T; cachedAtUtc: string } | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.staleUntil) {
      this.store.delete(key);
      return null;
    }
    return { value: entry.value as T, cachedAtUtc: entry.cachedAtUtc };
  }

  get<T>(key: string): { value: T; cachedAtUtc: string } | null {
    return this.getFresh<T>(key);
  }

  set<T>(key: string, value: T, ttlMs: number): string {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    this.store.set(key, {
      value,
      expiresAt: now + ttlMs,
      staleUntil: now + Math.max(ttlMs * STALE_WINDOW_MULTIPLIER, 60 * 60 * 1000),
      cachedAtUtc: nowIso,
    });
    return nowIso;
  }

  getCircuitState(sourceId: ExternalSourceId): CircuitState {
    const tracker = this.trackers.get(sourceId);
    if (!tracker) return 'CLOSED';
    if (
      tracker.circuitState === 'OPEN' &&
      tracker.openedAt &&
      Date.now() - tracker.openedAt >= this.circuitOpenMs
    ) {
      tracker.circuitState = 'HALF_OPEN';
    }
    return tracker.circuitState;
  }

  isCircuitOpen(sourceId: ExternalSourceId): boolean {
    return this.getCircuitState(sourceId) === 'OPEN';
  }

  recordSuccess(
    sourceId: ExternalSourceId,
    latencyMs: number,
    servedFromCache = false,
    servedStale = false
  ) {
    const tracker = this.trackers.get(sourceId);
    if (!tracker) return;
    tracker.totalRequests += 1;
    tracker.successCount += 1;
    tracker.lastLatencyMs = Number(latencyMs.toFixed(1));
    tracker.isStale = servedStale;
    if (servedFromCache) {
      tracker.cacheHits += 1;
      if (servedStale) tracker.staleServes += 1;
      return;
    }
    tracker.consecutiveFailures = 0;
    tracker.circuitState = 'CLOSED';
    tracker.openedAt = null;
    tracker.lastError = null;
    tracker.lastSuccessUtc = new Date().toISOString();
  }

  recordFailure(
    sourceId: ExternalSourceId,
    errorMessage: string,
    latencyMs?: number
  ) {
    const tracker = this.trackers.get(sourceId);
    if (!tracker) return;
    tracker.totalRequests += 1;
    tracker.failureCount += 1;
    tracker.consecutiveFailures += 1;
    tracker.lastError = errorMessage.slice(0, 140);
    if (latencyMs != null) {
      tracker.lastLatencyMs = Number(latencyMs.toFixed(1));
    }
    if (tracker.consecutiveFailures >= this.circuitThreshold) {
      tracker.circuitState = 'OPEN';
      tracker.openedAt = Date.now();
    }
  }

  markStaleServe(sourceId: ExternalSourceId) {
    const tracker = this.trackers.get(sourceId);
    if (!tracker) return;
    tracker.totalRequests += 1;
    tracker.cacheHits += 1;
    tracker.staleServes += 1;
    tracker.isStale = true;
  }

  getResilienceSnapshot(
    physicsLatencyMs = 0,
    activeFaultInject: FaultInjectMode = 'none'
  ): ResilienceSnapshot {
    const feeds: FeedResilienceMetric[] = Array.from(this.trackers.values()).map((t) => {
      const realState = this.getCircuitState(t.sourceId);
      const faulted = isFaultActiveForSource(activeFaultInject, t.sourceId);
      return {
        sourceId: t.sourceId,
        labelEn: t.labelEn,
        labelAr: t.labelAr,
        ttlSeconds: t.ttlSeconds,
        circuitState: faulted ? 'OPEN' : realState,
        totalRequests: t.totalRequests,
        successCount: t.successCount,
        failureCount: t.failureCount,
        cacheHits: t.cacheHits,
        staleServes: t.staleServes,
        lastLatencyMs: t.lastLatencyMs,
        lastSuccessUtc: t.lastSuccessUtc,
        lastError: faulted ? `Request-scoped fault injected: ${activeFaultInject}` : t.lastError,
        isStale: faulted ? true : t.isStale,
      };
    });

    const totalRequests = feeds.reduce((sum, f) => sum + f.totalRequests, 0);
    const totalCacheHits = feeds.reduce((sum, f) => sum + f.cacheHits, 0);
    const healthyFeedCount = feeds.filter((f) => f.circuitState === 'CLOSED').length;

    return {
      feeds,
      cacheEntries: this.store.size,
      totalRequests,
      cacheHitRatePct:
        totalRequests > 0 ? Number(((totalCacheHits / totalRequests) * 100).toFixed(1)) : null,
      healthyFeedCount,
      totalFeedCount: feeds.length,
      activeFaultInject,
      physicsLatencyMs: Number(physicsLatencyMs.toFixed(2)),
      updatedAtUtc: new Date().toISOString(),
    };
  }
}

export const sharedCache = new SwrCache(350);

export const HELIOSHIELD_HEADERS = {
  'User-Agent': 'HelioShield-AI/2.0 (Multi-Agent Space-Weather Ops)',
  Accept: 'application/json',
};

export interface ResilientFetchResult<T> {
  data: T;
  fetchedAtUtc: string;
  stale: boolean;
  cacheHit: boolean;
  latencyMs: number;
  circuitState: CircuitState;
}

/**
 * Resilient fetch wrapper implementing:
 * 1. Request-scoped fault injection (does NOT mutate global state or break other users)
 * 2. Fresh cache hit (real latency measured)
 * 3. Independent per-source circuit breaker check (instant stale fallback when OPEN)
 * 4. Bounded exponential backoff retries (up to maxRetries)
 * 5. Stale-While-Revalidate fallback if upstream fails
 */
export async function resilientFetchJson<T>(opts: {
  sourceId: ExternalSourceId;
  cacheKey: string;
  url: string;
  ttlMs: number;
  timeoutMs?: number;
  maxRetries?: number;
  faultInject?: FaultInjectMode;
  parseText?: (text: string) => T;
  cache?: SwrCache;
}): Promise<ResilientFetchResult<T> | null> {
  const {
    sourceId,
    cacheKey,
    url,
    ttlMs,
    timeoutMs = 7500,
    maxRetries = 1,
    faultInject = 'none',
    parseText,
    cache = sharedCache,
  } = opts;

  const startedAt = performance.now();

  // Request-scoped fault injection: never trips the global circuit breaker for other users
  if (isFaultActiveForSource(faultInject, sourceId)) {
    return null;
  }

  const fresh = cache.getFresh<T>(cacheKey);
  if (fresh) {
    const latencyMs = Number((performance.now() - startedAt).toFixed(2));
    cache.recordSuccess(sourceId, latencyMs, true, false);
    return {
      data: fresh.value,
      fetchedAtUtc: fresh.cachedAtUtc,
      stale: false,
      cacheHit: true,
      latencyMs,
      circuitState: cache.getCircuitState(sourceId),
    };
  }

  // If circuit breaker is OPEN, serve stale cache immediately without hammering upstream
  if (cache.isCircuitOpen(sourceId)) {
    const stale = cache.getStale<T>(cacheKey);
    if (stale) {
      cache.markStaleServe(sourceId);
      return {
        data: stale.value,
        fetchedAtUtc: stale.cachedAtUtc,
        stale: true,
        cacheHit: true,
        latencyMs: Number((performance.now() - startedAt).toFixed(2)),
        circuitState: 'OPEN',
      };
    }
    return null;
  }

  let lastError = 'Upstream fetch failed';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: HELIOSHIELD_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        if (res.status >= 500 && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
          continue;
        }
        break;
      }
      const data = parseText
        ? parseText(await res.text())
        : ((await res.json()) as T);
      const fetchedAtUtc = cache.set(cacheKey, data, ttlMs);
      const latencyMs = Number((performance.now() - startedAt).toFixed(2));
      cache.recordSuccess(sourceId, latencyMs, false, false);
      return {
        data,
        fetchedAtUtc,
        stale: false,
        cacheHit: false,
        latencyMs,
        circuitState: cache.getCircuitState(sourceId),
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
        continue;
      }
    }
  }

  const totalLatency = Number((performance.now() - startedAt).toFixed(2));
  cache.recordFailure(sourceId, lastError, totalLatency);

  // Stale-While-Revalidate fallback if we have previously cached real data
  const stale = cache.getStale<T>(cacheKey);
  if (stale) {
    cache.markStaleServe(sourceId);
    return {
      data: stale.value,
      fetchedAtUtc: stale.cachedAtUtc,
      stale: true,
      cacheHit: true,
      latencyMs: totalLatency,
      circuitState: cache.getCircuitState(sourceId),
    };
  }
  return null;
}

/**
 * Simple in-memory fixed-window rate limiter to protect LLM & external API quotas.
 */
export function createRateLimiter(opts: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return function check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    // Periodically prune expired buckets to avoid unbounded growth
    if (buckets.size > 500) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAt) buckets.delete(k);
      }
    }
    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= opts.maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}
