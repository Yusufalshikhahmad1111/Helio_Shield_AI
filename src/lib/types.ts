export type Language = 'ar' | 'en';

export type OperationalDomain =
  | 'drone'
  | 'agriculture_rtk'
  | 'hf_radio'
  | 'aurora';

export type VerdictStatus = 'GO' | 'CAUTION' | 'NO_GO' | 'DEGRADED';

export type FaultInjectMode =
  | 'none'
  | 'noaa_fail'
  | 'gemini_fail'
  | 'donki_fail'
  | 'weather_fail'
  | 'all_fail';

export type TwilightState =
  | 'day'
  | 'civil_twilight'
  | 'nautical_twilight'
  | 'dark';

export interface LocationInfo {
  name: string;
  nameAr?: string;
  country: string;
  countryAr?: string;
  lat: number;
  lon: number;
  elevationM: number;
  geomagneticLat: number;
  minKpAurora: number;
  timezone?: string;
}

export interface KpDataPoint {
  timeTag: string; // ISO or YYYY-MM-DD HH:mm UTC
  kp: number;
  observed: 'observed' | 'estimated' | 'predicted';
  noaaScale: string | null;
}

export interface SolarWindSample {
  timeTag: string;
  speedKms: number | null;
  densityCm3: number | null;
  bzGsmNt: number | null;
  btNt: number | null;
}

export interface DonkiFlare {
  flrId: string;
  beginTime: string;
  peakTime: string;
  classType: string; // e.g. "X5.8", "M4.2"
  sourceLocation: string;
  activeRegionNum: number | null;
  linkedEvents: string[];
}

export interface DonkiCme {
  activityId: string;
  startTime: string;
  speedKms: number | null;
  halfAngleDeg: number | null;
  isEarthDirected: boolean;
  estimatedArrivalUtc: string | null;
  note: string;
  linkedEvents: string[];
}

export interface SpaceWeatherAlert {
  productId: string;
  issueDatetime: string;
  message: string;
}

export interface SpaceWeatherSnapshot {
  mode: 'live' | 'g5_replay';
  observedKp: number;
  kpMax24h: number;
  kpMax72hForecast: number;
  gScale: number; // 0..5
  rScale: number; // 0..5
  sScale: number; // 0..5
  xrayFluxWm2: number | null;
  xrayClass: string;
  protonFluxPfu: number | null;
  solarWindSpeedKms: number | null;
  solarWindDensityCm3: number | null;
  bzGsmNt: number | null;
  bzMin3hNt: number | null;
  btNt: number | null;
  southwardBzAlert: boolean;
  ovationProbLocal: number | null; // 0..100 for queried location
  kpSeries: KpDataPoint[];
  solarWindSeries: SolarWindSample[];
  recentFlares: DonkiFlare[];
  recentCmes: DonkiCme[];
  activeAlerts: SpaceWeatherAlert[];
  feedFreshnessUtc: Record<string, string>;
  missingFeeds: string[];
  generatedAtUtc: string;
}

export interface HourlyWeatherPoint {
  timeUtc: string; // ISO-8601 UTC timestamp
  cloudCoverPct: number;
  windSpeedMs: number;
  windGustsMs: number;
  precipitationMm: number;
}

export interface LocalWeatherSnapshot {
  cloudCoverPct: number;
  windSpeedMs: number;
  windGustsMs: number;
  precipitationMm: number;
  visibilityM: number;
  isDay: boolean;
  solarElevationDeg: number;
  twilightState: TwilightState;
  temperatureC: number | null;
  fetchedAtUtc: string;
  source: 'open-meteo' | 'replay-fixture' | 'fallback' | 'unavailable';
  hourlyForecast?: HourlyWeatherPoint[];
}

export interface ReasonItem {
  code: string;
  en: string;
  ar: string;
}

export interface IgrfVector {
  geomagneticLat: number;
  declinationDeg: number; // D (east positive)
  inclinationDeg: number; // I (down positive)
  intensityNt: number;    // F total field intensity in nT
  horizontalNt: number;   // H horizontal component in nT
  minKpAurora: number;
  altitudeM: number;
  epochYear: number;
}

export interface RiskFactorBreakdown {
  id: string;
  labelEn: string;
  labelAr: string;
  weightPct: number;      // e.g. 35
  normalizedRisk: number; // 0..100
  contribution: number;   // weightPct/100 * normalizedRisk
  rawDisplay: string;
}

export interface SectorSpecificOutput {
  headlineEn: string;
  headlineAr: string;
  detailEn: string;
  detailAr: string;
  badgeEn: string;
  badgeAr: string;
  // UAV extras
  maxSafeAltitudeM?: number;
  navMode?: string;
  // RTK extras
  estimatedDriftCm?: number;
  fixStability?: 'RTK-FIX' | 'FLOAT-RISK' | 'LOSS-LIKELY';
  // HF extras
  bandGuidance?: string;
  // Aurora extras
  visualProbabilityPct?: number;
  bestDirectionEn?: string;
  bestDirectionAr?: string;
}

export interface OptimalWindow {
  id: string;
  rank: 1 | 2 | 3;
  startLabel: string;
  endLabel: string;
  durationHours: number;
  avgRiskScore: number; // 0..100
  peakKp: number;
  status: VerdictStatus;
  reasonEn: string;
  reasonAr: string;
  hasCmeOverlap: boolean;
}

export interface WindowAnalysisResult {
  domain: OperationalDomain;
  horizonHours: number;
  windows: OptimalWindow[];
  timeline: Array<{
    timeLabel: string;
    kp: number;
    riskScore: number;
    status: VerdictStatus;
    isOptimal: boolean;
    hasCme: boolean;
  }>;
  computedAtUtc: string;
}

export interface ProactiveAlertPayload {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  titleEn: string;
  titleAr: string;
  summaryEn: string;
  summaryAr: string;
  etaHours: number | null;
  etaUtc: string | null;
  triggerSource: 'NASA_DONKI_CME' | 'L1_SOUTHWARD_BZ' | 'NOAA_KP_STORM' | 'NOMINAL';
  dedupeHash: string;
  telegramText: string;
  webhookJson: {
    service: 'HelioShield-AI';
    version: '1.1.0';
    event: string;
    severity: 'info' | 'warning' | 'critical';
    etaHours: number | null;
    etaUtc: string | null;
    kp: number;
    bzNt: number | null;
    windKms: number | null;
    location: string;
    recommendedAction: string;
    timestampUtc: string;
  };
}

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type ExternalSourceId = 'noaaSwpc' | 'nasaDonki' | 'openMeteo' | 'gemini';

export interface FeedResilienceMetric {
  sourceId: ExternalSourceId;
  labelEn: string;
  labelAr: string;
  ttlSeconds: number;
  circuitState: CircuitState;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  cacheHits: number;
  staleServes: number;
  lastLatencyMs: number | null;
  lastSuccessUtc: string | null;
  lastError: string | null;
  isStale: boolean;
}

export interface ResilienceSnapshot {
  feeds: FeedResilienceMetric[];
  cacheEntries: number;
  totalRequests: number;
  cacheHitRatePct: number | null; // null when 0 requests have occurred yet
  healthyFeedCount: number;
  totalFeedCount: number;
  activeFaultInject: FaultInjectMode;
  physicsLatencyMs: number;
  updatedAtUtc: string;
}

export interface AgentTraceStep {
  stepIndex: number;
  agent:
    | 'TelemetryAgent'
    | 'PhysicsGuardrailAgent'
    | 'MitigationPlannerAgent'
    | 'FleetActionAgent';
  tool: string;
  status: 'ok' | 'degraded' | 'blocked' | 'fallback' | 'skipped';
  latencyMs: number;
  cacheHit: boolean;
  circuitState?: CircuitState;
  guardrailVerdict?: VerdictStatus;
  details: string;
  timestampUtc: string;
}

export type FleetActionType =
  | 'PROCEED'
  | 'HOLD'
  | 'RTL'
  | 'RTK_WARNING'
  | 'RTK_SUSPEND'
  | 'HF_FREQ_SHIFT'
  | 'HF_SATCOM_FAILOVER'
  | 'AURORA_NOTIFY'
  | 'AURORA_STAND_DOWN'
  | 'DEGRADED_HOLD';

export interface FleetActionPayload {
  actionId: string;
  missionId?: string;
  actionType: FleetActionType;
  sector: OperationalDomain;
  targetLocation: string;
  verdictStatus: VerdictStatus;
  riskScore: number;
  reasonCode: string;
  reasonSummaryEn: string;
  reasonSummaryAr: string;
  commandPayload: Record<string, unknown>;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  staleData: boolean;
  createdAtUtc: string;
}

export type WebhookPayloadFormat = 'generic' | 'discord' | 'slack';

export interface WebhookDeliveryReceipt {
  delivered: boolean;
  httpStatus: number | null;
  latencyMs: number;
  deliveryId: string;
  timestampUtc: string;
  format: WebhookPayloadFormat;
  targetHost?: string;
  traceStep?: AgentTraceStep;
  error?: string;
}

export interface SavedMission {
  id: string;
  name: string;
  location: LocationInfo;
  sector: OperationalDomain;
  lastStatus: VerdictStatus | null;
  lastRiskScore: number | null;
  lastEvaluatedAtUtc: string | null;
  alertThreshold: number;
  webhookUrl?: string | null;
  webhookFormat?: WebhookPayloadFormat;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface AuditRunRecord {
  id: string;
  missionId?: string;
  query: string;
  locationName: string;
  sector: OperationalDomain;
  status: VerdictStatus;
  riskScore: number;
  staleData: boolean;
  faultInject: FaultInjectMode;
  totalLatencyMs: number;
  trace: AgentTraceStep[];
  fleetAction: FleetActionPayload;
  createdAtUtc: string;
}

export interface WatchdogTransition {
  id: string;
  missionId: string;
  missionName: string;
  previousStatus: VerdictStatus | null;
  nextStatus: VerdictStatus;
  previousRiskScore: number | null;
  nextRiskScore: number;
  fleetAction: FleetActionPayload;
  webhookDispatch?: WebhookDeliveryReceipt | null;
  evaluatedAtUtc: string;
}

export interface WatchdogSweepResult {
  sweepId: string;
  evaluatedCount: number;
  transitionsCount: number;
  transitions: WatchdogTransition[];
  checkedAtUtc: string;
  staleData: boolean;
  faultInject: FaultInjectMode;
  trace: AgentTraceStep[];
}

export interface DomainVerdict {
  domain: OperationalDomain;
  status: VerdictStatus;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  riskScore: number; // 0..100 deterministic weighted score
  riskFactors: RiskFactorBreakdown[];
  sectorOutput: SectorSpecificOutput;
  primaryReasons: ReasonItem[];
  actionableSteps: { en: string; ar: string }[];
  scientificCaveats: { en: string; ar: string }[];
  keyMetrics: {
    labelEn: string;
    labelAr: string;
    value: string;
    unit?: string;
    severity?: 'normal' | 'warn' | 'critical';
  }[];
}

export interface AiSynthesis {
  model: string;
  source: 'gemini' | 'deterministic_fallback';
  latencyMs?: number;
  executiveSummary: string;
  causalSolarStory: string;
  actionableSteps: string[];
  earlyWarningNote: string | null;
  freshnessNote: string;
}

export interface DecisionReport {
  language: Language;
  query: string;
  location: LocationInfo;
  igrfVector?: IgrfVector;
  primaryDomain: OperationalDomain;
  verdict: DomainVerdict;
  allDomainVerdicts: Record<OperationalDomain, DomainVerdict>;
  windowAnalysis?: WindowAnalysisResult;
  proactiveAlert?: ProactiveAlertPayload;
  resilience?: ResilienceSnapshot;
  trace?: AgentTraceStep[];
  fleetAction?: FleetActionPayload;
  faultInject?: FaultInjectMode;
  degradedReason?: string | null;
  staleData?: boolean;
  physicsLatencyMs?: number;
  totalLatencyMs?: number;
  spaceWeather: SpaceWeatherSnapshot;
  localWeather: LocalWeatherSnapshot;
  aiSynthesis: AiSynthesis | null;
  aiError: string | null;
}

export interface ReferenceCity {
  id: string;
  name: string;
  nameAr: string;
  country: string;
  countryAr: string;
  lat: number;
  lon: number;
  elevationM: number;
  operationalNoteEn: string;
  operationalNoteAr: string;
  defaultDomain: OperationalDomain;
}
