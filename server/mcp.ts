import type {
  LocationInfo,
  OperationalDomain,
  SpaceWeatherSnapshot,
  LocalWeatherSnapshot,
} from '../src/lib/types';
import { computeIgrfVector, GEOMAGNETIC_MODEL_NAME } from '../src/lib/physics/geomagnetic';
import { evaluateAllDomains } from '../src/lib/physics/riskEngines';
import { findOptimalWindows } from '../src/lib/physics/windowFinder';
import { buildProactiveAlertPayload } from '../src/lib/physics/alertEngine';
import { sharedCache } from './cache';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const MCP_TOOLS_CATALOG = [
  {
    name: 'get_space_weather_snapshot',
    description:
      'Unified live space-weather snapshot with cache freshness & independent circuit breaker health.',
    summaryEn: 'Unified live space-weather snapshot with cache freshness & circuit breaker health.',
    summaryAr: 'لقطة حية موحدة لطقس الفضاء مع حالة الكاش وقواطع الحماية.',
    paramsExample: '{}',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude [-90, 90]' },
        lon: { type: 'number', description: 'Longitude [-180, 180]' },
        cityName: { type: 'string', description: 'Optional city name' },
        replayG5: { type: 'boolean', description: 'Use May 2024 G5 historical simulation' },
      },
    },
  },
  {
    name: 'evaluate_mission_risk',
    description:
      'Weighted 0-100 deterministic risk matrix with factor breakdown, GO/CAUTION/NO_GO/DEGRADED verdict & mitigation steps.',
    summaryEn: 'Weighted 0-100 risk matrix with factor breakdown & mitigation checklist.',
    summaryAr: 'مصفوفة مخاطر موزونة (0–100) مع تفصيل الأوزان وخطوات التخفيف.',
    paramsExample: '{"lat": 36.2, "lon": 37.13, "alt": 80, "sector": "drone"}',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude [-90, 90]' },
        lon: { type: 'number', description: 'Longitude [-180, 180]' },
        cityName: { type: 'string', description: 'Optional city name' },
        alt: { type: 'number', description: 'Altitude in meters' },
        sector: {
          type: 'string',
          enum: ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'],
          default: 'drone',
        },
        replayG5: { type: 'boolean' },
      },
    },
  },
  {
    name: 'find_safe_flight_window',
    description:
      '24-72h sliding-window search using per-slot solar elevation and hourly weather returning Top 3 lowest-risk intervals.',
    summaryEn: '24-72h sliding-window search returning Top 3 lowest-risk operational intervals.',
    summaryAr: 'خوارزمية النافذة المنزلقة (24–72 ساعة) لإرجاع أفضل 3 نوافذ آمنة.',
    paramsExample: '{"lat": 36.2, "lon": 37.13, "sector": "drone", "hours": 72}',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude [-90, 90]' },
        lon: { type: 'number', description: 'Longitude [-180, 180]' },
        cityName: { type: 'string', description: 'Optional city name' },
        sector: {
          type: 'string',
          enum: ['drone', 'agriculture_rtk', 'hf_radio', 'aurora'],
          default: 'drone',
        },
        hours: { type: 'number', minimum: 24, maximum: 72, default: 72 },
        replayG5: { type: 'boolean' },
      },
    },
  },
  {
    name: 'compute_igrf_vector',
    description:
      'Local IGRF-14 Centered-Dipole Approximation geomagnetic vector (D, I, H, F, MLat, MinKp). Not full degree-13 spherical harmonics.',
    summaryEn: 'Local IGRF-14 centered-dipole approximation vector (D, I, H, F, MLat, MinKp).',
    summaryAr: 'حساب متجه ثنائي القطب التقريبي (IGRF-14 Centered-Dipole).',
    paramsExample: '{"lat": 36.2, "lon": 37.13, "alt": 379}',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude [-90, 90]' },
        lon: { type: 'number', description: 'Longitude [-180, 180]' },
        cityName: { type: 'string', description: 'Optional city name' },
        alt: { type: 'number', description: 'Altitude in meters' },
      },
    },
  },
] as const;

export const MCP_RESOURCES_CATALOG = [
  {
    uri: 'helioshield://alerts/noaa',
    name: 'noaa_alerts',
    mimeType: 'application/json',
    titleEn: 'Cached NOAA SWPC Geomagnetic Alerts',
    titleAr: 'آخر تنبيهات NOAA SWPC المخزنة في الكاش',
  },
  {
    uri: 'helioshield://alerts/donki',
    name: 'donki_alerts',
    mimeType: 'application/json',
    titleEn: 'Cached NASA CCMC DONKI CME & Flare Alerts',
    titleAr: 'آخر تنبيهات NASA DONKI للكتل الإكليلية والتوهجات',
  },
] as const;

export const MCP_PROMPTS_CATALOG = [
  {
    id: 'pre_flight_briefing',
    name: 'pre_flight_briefing',
    description: 'UAV pre-flight safety briefing grounded in deterministic space-weather telemetry.',
    titleEn: 'UAV Pre-Flight Briefing Prompt',
    titleAr: 'قالب تقرير ما قبل الإقلاع للدرونز',
  },
  {
    id: 'solar_storm_impact_report',
    name: 'solar_storm_impact_report',
    description: 'Cross-sector infrastructure solar storm exposure prompt.',
    titleEn: 'Solar Storm Infrastructure Impact Prompt',
    titleAr: 'قالب تحليل أثر العاصفة الشمسية على البنية التحتية',
  },
] as const;

export function executeMcpTool(
  toolName: string,
  location: LocationInfo,
  space: SpaceWeatherSnapshot,
  weather: LocalWeatherSnapshot,
  sector: OperationalDomain,
  altitudeM = 0,
  hours = 72,
  staleData = false
) {
  const startedAt = performance.now();
  const igrf = computeIgrfVector(location.lat, location.lon, altitudeM);

  let payload: unknown;
  switch (toolName) {
    case 'get_space_weather_snapshot':
      payload = {
        mode: space.mode,
        observedKp: space.observedKp,
        scales: { G: space.gScale, R: space.rScale, S: space.sScale },
        solarWindSpeedKms: space.solarWindSpeedKms,
        bzGsmNt: space.bzGsmNt,
        xrayClass: space.xrayClass,
        southwardBzAlert: space.southwardBzAlert,
        staleData,
        resilience: sharedCache.getResilienceSnapshot(0),
        proactiveAlert: buildProactiveAlertPayload(location, space).webhookJson,
      };
      break;
    case 'evaluate_mission_risk': {
      const verdicts = evaluateAllDomains(location, space, weather);
      const target = verdicts[sector] ?? verdicts.drone;
      payload = {
        location: {
          name: location.name,
          lat: location.lat,
          lon: location.lon,
          geomagneticLat: igrf.geomagneticLat,
        },
        geomagneticModel: GEOMAGNETIC_MODEL_NAME,
        sector: target.domain,
        status: target.status,
        riskScore: target.riskScore,
        sectorOutput: target.sectorOutput,
        factors: target.riskFactors,
        mitigationSteps: target.actionableSteps.map((s) => s.en),
        confidence: target.confidence,
      };
      break;
    }
    case 'find_safe_flight_window':
      payload = findOptimalWindows(sector, location, space, weather, Math.min(72, Math.max(24, hours)));
      break;
    case 'compute_igrf_vector':
      payload = {
        model: GEOMAGNETIC_MODEL_NAME,
        note: 'Simplified centered tilted dipole approximation — not full degree-13 spherical harmonic IGRF-14 coefficients.',
        coordinates: { lat: location.lat, lon: location.lon, altitudeM: igrf.altitudeM },
        vector: igrf,
      };
      break;
    default:
      payload = { error: `Unknown MCP tool: ${toolName}` };
  }

  return {
    tool: toolName,
    protocol: `MCP/${MCP_PROTOCOL_VERSION}`,
    latencyMs: Number((performance.now() - startedAt).toFixed(2)),
    timestampUtc: new Date().toISOString(),
    result: payload,
  };
}

export function buildMcpPromptText(
  promptId: string,
  location: LocationInfo,
  space: SpaceWeatherSnapshot,
  weather: LocalWeatherSnapshot
) {
  const igrf = computeIgrfVector(location.lat, location.lon, location.elevationM);
  const verdicts = evaluateAllDomains(location, space, weather);

  if (promptId === 'solar_storm_impact_report') {
    return {
      promptId,
      role: 'system',
      content: `Analyze infrastructure exposure for ${location.name} (${GEOMAGNETIC_MODEL_NAME}: MLat ${igrf.geomagneticLat}°, D ${igrf.declinationDeg}°, F ${igrf.intensityNt} nT).\nCurrent NOAA Scales: G${space.gScale} / R${space.rScale} / S${space.sScale} (Kp ${space.observedKp.toFixed(1)}, Bz ${space.bzGsmNt ?? '—'} nT, Solar Wind ${space.solarWindSpeedKms ?? '—'} km/s).\nDeterministic Risks: UAV ${verdicts.drone.riskScore}/100 (${verdicts.drone.status}) | RTK ${verdicts.agriculture_rtk.riskScore}/100 (${verdicts.agriculture_rtk.status}) | HF ${verdicts.hf_radio.riskScore}/100 (${verdicts.hf_radio.status}).\nDo not override deterministic verdicts. Output concise executive mitigation steps.`,
    };
  }

  return {
    promptId: 'pre_flight_briefing',
    role: 'system',
    content: `Prepare a concise UAV pre-flight safety briefing for ${location.name} (${location.lat}°, ${location.lon}°).\n${GEOMAGNETIC_MODEL_NAME}: Declination ${igrf.declinationDeg}°, Inclination ${igrf.inclinationDeg}°, Intensity ${igrf.intensityNt} nT.\nDeterministic UAV Score: ${verdicts.drone.riskScore}/100 (${verdicts.drone.status}) | Max Safe Alt: ${verdicts.drone.sectorOutput.maxSafeAltitudeM} m | Nav Mode: ${verdicts.drone.sectorOutput.navMode}.\nWind Gusts: ${weather.windGustsMs} m/s | Precip: ${weather.precipitationMm} mm | Kp: ${space.observedKp.toFixed(1)}.`,
  };
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

export function isValidToolName(name: string): boolean {
  return MCP_TOOLS_CATALOG.some((t) => t.name === name);
}
