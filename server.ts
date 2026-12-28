import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  FaultInjectMode,
  Language,
  LocationInfo,
  OperationalDomain,
} from './src/lib/types';
import {
  buildLocationInfo,
  buildMay2024G5StormSnapshot,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from './src/lib/physics/fixtures';
import {
  computeGeomagneticLatitude,
  computeMinKpForAurora,
} from './src/lib/physics/geomagnetic';
import { buildProactiveAlertPayload } from './src/lib/physics/alertEngine';
import {
  createRateLimiter,
  normalizeFaultInject,
  sharedCache,
} from './server/cache';
import { sharedStore } from './server/db/store';
import {
  dispatchFleetWebhook,
  normalizeWebhookFormat,
  validateWebhookUrl,
} from './server/agent/fleetActionAgent';
import {
  buildMcpPromptText,
  executeMcpTool,
  isValidToolName,
  jsonRpcError,
  MCP_PROMPTS_CATALOG,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES_CATALOG,
  MCP_TOOLS_CATALOG,
} from './server/mcp';
import { fetchNoaaSwpcSnapshot } from './server/clients/noaaSwpc';
import { fetchNasaDonkiEvents } from './server/clients/nasaDonki';
import { fetchLocalWeather, geocodeLocation } from './server/clients/openMeteo';
import {
  parseQueryIntent,
  runMultiAgentPipeline,
} from './server/agent/orchestrator';
import { runWatchdogSweep } from './server/agent/watchdog';
import { ExecutionTracer } from './server/agent/tracer';
import { runTelemetryAgent } from './server/agent/telemetryAgent';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const VALID_DOMAINS = new Set<OperationalDomain>([
  'drone',
  'agriculture_rtk',
  'hf_radio',
  'aurora',
]);

const assessLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });
const apiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 90 });

function getClientKey(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress ?? 'local';
}

function extractFaultInject(req: express.Request): FaultInjectMode {
  const fromHeader = req.headers['x-fault-inject'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) {
    return normalizeFaultInject(fromHeader);
  }
  const fromQuery = req.query.faultInject;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return normalizeFaultInject(fromQuery);
  }
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  return normalizeFaultInject(body.faultInject);
}

function clampCoord(val: unknown, min: number, max: number): number | null {
  const num = Number(val);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

function resolveLocationFromParams(params: Record<string, unknown>): LocationInfo {
  const lat = clampCoord(params.lat, -90, 90);
  const lon = clampCoord(params.lon, -180, 180);
  const alt = Number.isFinite(Number(params.alt)) ? Number(params.alt) : 0;

  if (lat !== null && lon !== null) {
    const magLat = computeGeomagneticLatitude(lat, lon);
    const nearestRef = REFERENCE_CITIES.find(
      (c) => Math.abs(c.lat - lat) < 0.5 && Math.abs(c.lon - lon) < 0.5
    );
    return {
      name:
        typeof params.cityName === 'string' && params.cityName.trim()
          ? params.cityName.trim().slice(0, 60)
          : nearestRef?.name ?? `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`,
      nameAr: nearestRef?.nameAr,
      country: nearestRef?.country ?? '',
      countryAr: nearestRef?.countryAr,
      lat,
      lon,
      elevationM: alt || nearestRef?.elevationM || 0,
      geomagneticLat: magLat,
      minKpAurora: computeMinKpForAurora(magLat),
    };
  }

  if (typeof params.cityName === 'string' && params.cityName.trim()) {
    const clean = params.cityName.trim().toLowerCase();
    const matched = REFERENCE_CITIES.find(
      (c) => c.name.toLowerCase() === clean || c.nameAr === params.cityName?.toString().trim() || c.id === clean
    );
    if (matched) {
      return buildLocationInfo(matched);
    }
  }

  return buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'HelioShield AI',
      version: '2.0.0',
      architecture: '4-agent-neuro-symbolic',
      missionsCount: sharedStore.listMissions().length,
      auditRunsCount: sharedStore.listAuditRuns(200).length,
      timestampUtc: new Date().toISOString(),
    });
  });

  app.get('/api/resilience', (req, res) => {
    const faultInject = extractFaultInject(req);
    res.json(sharedCache.getResilienceSnapshot(0, faultInject));
  });

  // Global unauthenticated kill-switch removed; return explicit 410 guiding callers to request-scoped fault injection
  app.post('/api/chaos', (_req, res) => {
    res.status(410).json({
      error: 'GLOBAL_CHAOS_DISABLED',
      message:
        'Global /api/chaos has been removed for multi-user safety. Pass request-scoped X-Fault-Inject header or faultInject body/query param ("noaa_fail" | "gemini_fail" | "donki_fail" | "weather_fail" | "all_fail" | "none").',
    });
  });

  // Persistent Missions CRUD (StateStore)
  app.get('/api/missions', (_req, res) => {
    res.json({ missions: sharedStore.listMissions() });
  });

  app.post('/api/missions', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const lat = clampCoord(body.lat, -90, 90);
    const lon = clampCoord(body.lon, -180, 180);
    if (lat === null || lon === null) {
      res.status(400).json({ error: 'INVALID_COORDINATES', message: 'Valid lat [-90,90] and lon [-180,180] are required.' });
      return;
    }
    const sector: OperationalDomain = VALID_DOMAINS.has(body.sector as OperationalDomain)
      ? (body.sector as OperationalDomain)
      : 'drone';
    const location = resolveLocationFromParams({ ...body, lat, lon });
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : `${location.name} (${sector})`;

    let webhookUrl: string | null = null;
    if (typeof body.webhookUrl === 'string' && body.webhookUrl.trim()) {
      const check = validateWebhookUrl(body.webhookUrl);
      if (!check.ok) {
        res.status(400).json({ error: 'INVALID_WEBHOOK_URL', message: check.error });
        return;
      }
      webhookUrl = check.url!.toString();
    }
    const webhookFormat = normalizeWebhookFormat(body.webhookFormat);

    const mission = sharedStore.createMission({
      name,
      location,
      sector,
      alertThreshold: Number(body.alertThreshold),
      initialStatus:
        body.initialStatus === 'GO' ||
        body.initialStatus === 'CAUTION' ||
        body.initialStatus === 'NO_GO' ||
        body.initialStatus === 'DEGRADED'
          ? body.initialStatus
          : null,
      initialRiskScore:
        typeof body.initialRiskScore === 'number' && Number.isFinite(body.initialRiskScore)
          ? body.initialRiskScore
          : null,
      webhookUrl,
      webhookFormat,
    });
    res.status(201).json({ mission });
  });

  // Live Outbound Webhook Dispatch (SSRF-protected, HTTPS-only, 5s timeout, real delivery receipt)
  app.post('/api/fleet/dispatch', async (req, res) => {
    const rate = apiLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const webhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    const validation = validateWebhookUrl(webhookUrl);
    if (!validation.ok) {
      res.status(400).json({
        delivered: false,
        httpStatus: null,
        latencyMs: 0,
        deliveryId: `blk-${Date.now().toString(36)}`,
        timestampUtc: new Date().toISOString(),
        format: normalizeWebhookFormat(body.payloadFormat),
        error: validation.error,
      });
      return;
    }

    const payloadFormat = normalizeWebhookFormat(body.payloadFormat);
    const missionInput =
      body.mission && typeof body.mission === 'object'
        ? (body.mission as Record<string, unknown>)
        : undefined;
    const assessmentInput =
      body.assessment && typeof body.assessment === 'object'
        ? (body.assessment as Record<string, unknown>)
        : undefined;
    const rawAction =
      body.fleetAction && typeof body.fleetAction === 'object'
        ? (body.fleetAction as Record<string, unknown>)
        : undefined;
    const fleetActionInput =
      rawAction &&
      typeof rawAction.actionType === 'string' &&
      typeof rawAction.verdictStatus === 'string' &&
      (rawAction.verdictStatus === 'GO' ||
        rawAction.verdictStatus === 'CAUTION' ||
        rawAction.verdictStatus === 'NO_GO' ||
        rawAction.verdictStatus === 'DEGRADED')
        ? {
            actionId: typeof rawAction.actionId === 'string' ? rawAction.actionId.slice(0, 80) : `act-${Date.now().toString(36)}`,
            missionId: typeof rawAction.missionId === 'string' ? rawAction.missionId.slice(0, 80) : undefined,
            actionType: rawAction.actionType.slice(0, 32) as import('./src/lib/types').FleetActionType,
            sector: VALID_DOMAINS.has(rawAction.sector as OperationalDomain)
              ? (rawAction.sector as OperationalDomain)
              : ('drone' as OperationalDomain),
            targetLocation: typeof rawAction.targetLocation === 'string' ? rawAction.targetLocation.slice(0, 100) : 'Unknown',
            verdictStatus: rawAction.verdictStatus as import('./src/lib/types').VerdictStatus,
            riskScore: typeof rawAction.riskScore === 'number' && Number.isFinite(rawAction.riskScore) ? rawAction.riskScore : 0,
            reasonCode: typeof rawAction.reasonCode === 'string' ? rawAction.reasonCode.slice(0, 64) : 'DISPATCH',
            reasonSummaryEn: typeof rawAction.reasonSummaryEn === 'string' ? rawAction.reasonSummaryEn.slice(0, 400) : '',
            reasonSummaryAr: typeof rawAction.reasonSummaryAr === 'string' ? rawAction.reasonSummaryAr.slice(0, 400) : '',
            commandPayload:
              rawAction.commandPayload && typeof rawAction.commandPayload === 'object'
                ? (rawAction.commandPayload as Record<string, unknown>)
                : {},
            confidence: (rawAction.confidence === 'HIGH' || rawAction.confidence === 'MEDIUM' || rawAction.confidence === 'LOW'
              ? rawAction.confidence
              : 'MEDIUM') as 'HIGH' | 'MEDIUM' | 'LOW',
            staleData: Boolean(rawAction.staleData),
            createdAtUtc: typeof rawAction.createdAtUtc === 'string' ? rawAction.createdAtUtc : new Date().toISOString(),
          }
        : undefined;

    const tracer = new ExecutionTracer();
    const receipt = await dispatchFleetWebhook({
      webhookUrl: validation.url!.toString(),
      payloadFormat,
      mission: missionInput
        ? {
            id: typeof missionInput.id === 'string' ? missionInput.id : undefined,
            name: typeof missionInput.name === 'string' ? missionInput.name.slice(0, 120) : undefined,
            sector: VALID_DOMAINS.has(missionInput.sector as OperationalDomain)
              ? (missionInput.sector as OperationalDomain)
              : undefined,
            cityName: typeof missionInput.cityName === 'string' ? missionInput.cityName.slice(0, 100) : undefined,
            lat: typeof missionInput.lat === 'number' && Number.isFinite(missionInput.lat) ? missionInput.lat : undefined,
            lon: typeof missionInput.lon === 'number' && Number.isFinite(missionInput.lon) ? missionInput.lon : undefined,
          }
        : undefined,
      assessment: assessmentInput
        ? {
            verdictStatus:
              assessmentInput.verdictStatus === 'GO' ||
              assessmentInput.verdictStatus === 'CAUTION' ||
              assessmentInput.verdictStatus === 'NO_GO' ||
              assessmentInput.verdictStatus === 'DEGRADED'
                ? assessmentInput.verdictStatus
                : undefined,
            riskScore:
              typeof assessmentInput.riskScore === 'number' && Number.isFinite(assessmentInput.riskScore)
                ? assessmentInput.riskScore
                : undefined,
            maxSafeAltitudeM:
              typeof assessmentInput.maxSafeAltitudeM === 'number' && Number.isFinite(assessmentInput.maxSafeAltitudeM)
                ? assessmentInput.maxSafeAltitudeM
                : null,
            observedKp:
              typeof assessmentInput.observedKp === 'number' && Number.isFinite(assessmentInput.observedKp)
                ? assessmentInput.observedKp
                : null,
            bzGsmNt:
              typeof assessmentInput.bzGsmNt === 'number' && Number.isFinite(assessmentInput.bzGsmNt)
                ? assessmentInput.bzGsmNt
                : null,
            solarWindSpeedKms:
              typeof assessmentInput.solarWindSpeedKms === 'number' && Number.isFinite(assessmentInput.solarWindSpeedKms)
                ? assessmentInput.solarWindSpeedKms
                : null,
            geomagneticLat:
              typeof assessmentInput.geomagneticLat === 'number' && Number.isFinite(assessmentInput.geomagneticLat)
                ? assessmentInput.geomagneticLat
                : null,
            staleData: Boolean(assessmentInput.staleData),
          }
        : undefined,
      fleetAction: fleetActionInput ?? null,
      store: sharedStore,
      tracer,
    });

    res.status(receipt.delivered ? 200 : receipt.httpStatus ? 502 : 400).json(receipt);
  });

  app.delete('/api/missions/:id', (req, res) => {
    const deleted = sharedStore.deleteMission(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'MISSION_NOT_FOUND' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  });

  app.get('/api/audit-runs', (req, res) => {
    const limit = Number(req.query.limit ?? 30);
    res.json({
      auditRuns: sharedStore.listAuditRuns(Number.isFinite(limit) ? limit : 30),
    });
  });

  app.get('/api/watchdog/events', (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.json({
      events: sharedStore.listWatchdogEvents(Number.isFinite(limit) ? limit : 50),
    });
  });

  app.post('/api/watchdog/sweep', async (req, res) => {
    const rate = apiLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec });
      return;
    }
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const replayG5 = Boolean(body.replayG5 ?? req.query.replayG5 === 'true');
      const faultInject = extractFaultInject(req);
      const result = await runWatchdogSweep({
        store: sharedStore,
        replayG5,
        faultInject,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Watchdog sweep failed' });
    }
  });

  app.get('/api/alerts/preview', async (req, res) => {
    const replayG5 = req.query.replayG5 === 'true';
    const faultInject = extractFaultInject(req);
    const sector: OperationalDomain = VALID_DOMAINS.has(req.query.sector as OperationalDomain)
      ? (req.query.sector as OperationalDomain)
      : 'drone';
    const location = resolveLocationFromParams({
      lat: req.query.lat,
      lon: req.query.lon,
      cityName: req.query.cityName,
    });
    const tracer = new ExecutionTracer();
    const telemetry = await runTelemetryAgent({
      location,
      replayG5,
      faultInject,
      tracer,
    });
    res.json({
      ...buildProactiveAlertPayload(location, telemetry.spaceWeather),
      sector,
      location: location.name,
      staleData: telemetry.staleData,
      noaaFailed: telemetry.noaaFailed,
    });
  });

  app.post('/api/mcp/tools/:toolName', async (req, res) => {
    const rate = apiLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec });
      return;
    }
    try {
      const toolName = String(req.params.toolName || '');
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const faultInject = extractFaultInject(req);
      const replayG5 = Boolean(body.replayG5);
      const alt = Number.isFinite(Number(body.alt)) ? Number(body.alt) : 0;
      const hours = Number.isFinite(Number(body.hours)) ? Number(body.hours) : 72;
      const sector: OperationalDomain = VALID_DOMAINS.has(body.sector as OperationalDomain)
        ? (body.sector as OperationalDomain)
        : 'drone';
      const location = resolveLocationFromParams(body);

      const tracer = new ExecutionTracer();
      const telemetry = await runTelemetryAgent({
        location,
        replayG5,
        faultInject,
        tracer,
      });

      res.json(
        executeMcpTool(
          toolName,
          location,
          telemetry.spaceWeather,
          telemetry.localWeather,
          sector,
          alt || location.elevationM,
          hours,
          telemetry.staleData
        )
      );
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'MCP execution error' });
    }
  });

  app.get('/api/mcp/resources', async (req, res) => {
    const faultInject = extractFaultInject(req);
    const sector: OperationalDomain = VALID_DOMAINS.has(req.query.sector as OperationalDomain)
      ? (req.query.sector as OperationalDomain)
      : 'drone';
    const location = resolveLocationFromParams({
      lat: req.query.lat,
      lon: req.query.lon,
      cityName: req.query.cityName,
    });
    const [noaa, donki] = await Promise.all([
      fetchNoaaSwpcSnapshot(location.lat, location.lon, { faultInject }),
      fetchNasaDonkiEvents({ faultInject }),
    ]);
    res.json({
      resources: MCP_RESOURCES_CATALOG.map((r) => ({
        ...r,
        contents:
          r.uri === 'helioshield://alerts/noaa'
            ? {
                activeAlerts: noaa.activeAlerts,
                scales: { G: noaa.gScale, R: noaa.rScale, S: noaa.sScale },
                staleData: noaa.stale || noaa.failed,
                failed: noaa.failed,
              }
            : {
                flares: donki.flares.slice(0, 5),
                cmes: donki.cmes.slice(0, 5),
                staleData: donki.stale || donki.failed,
                failed: donki.failed,
              },
      })),
      location: location.name,
      sector,
      timestampUtc: new Date().toISOString(),
    });
  });

  app.post('/api/mcp/prompts/:promptId', async (req, res) => {
    const promptId = String(req.params.promptId || 'pre_flight_briefing');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const merged: Record<string, unknown> = {
      lat: body.lat ?? req.query.lat,
      lon: body.lon ?? req.query.lon,
      cityName: body.cityName ?? req.query.cityName,
      sector: body.sector ?? req.query.sector,
    };
    const sector: OperationalDomain = VALID_DOMAINS.has(merged.sector as OperationalDomain)
      ? (merged.sector as OperationalDomain)
      : 'drone';
    const replayG5 = Boolean(body.replayG5 ?? req.query.replayG5 === 'true');
    const location = resolveLocationFromParams(merged);
    const faultInject = extractFaultInject(req);
    const [space, weather] = replayG5
      ? [buildMay2024G5StormSnapshot(location), buildReplayLocalWeather(location, true)]
      : await (async () => {
          const tracer = new ExecutionTracer();
          const t = await runTelemetryAgent({ location, replayG5: false, faultInject, tracer });
          return [t.spaceWeather, t.localWeather] as const;
        })();
    res.json({
      ...buildMcpPromptText(promptId, location, space, weather),
      location: location.name,
      sector,
    });
  });

  // Real JSON-RPC 2.0 Streamable HTTP MCP Endpoint (POST /mcp)
  app.post('/mcp', async (req, res) => {
    const rate = apiLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json(jsonRpcError(null, -32000, 'RATE_LIMITED', { retryAfterSec: rate.retryAfterSec }));
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      res.status(400).json(jsonRpcError(body?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 Request'));
      return;
    }

    const id: string | number | null =
      typeof body.id === 'string' || typeof body.id === 'number' ? body.id : null;
    const method: string = body.method;
    const params: Record<string, unknown> =
      body.params && typeof body.params === 'object' ? (body.params as Record<string, unknown>) : {};
    const headerFault = extractFaultInject(req);

    try {
      if (method === 'notifications/initialized') {
        res.status(202).end();
        return;
      }

      if (method === 'ping') {
        res.json({ jsonrpc: '2.0', id, result: {} });
        return;
      }

      if (method === 'initialize') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'helioshield-ai',
              version: '2.0.0',
            },
          },
        });
        return;
      }

      if (method === 'tools/list') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS_CATALOG.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = typeof params.name === 'string' ? params.name : '';
        if (!isValidToolName(toolName)) {
          res.status(400).json(jsonRpcError(id, -32602, `Unknown MCP tool: ${toolName}`));
          return;
        }
        const args =
          params.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {};
        const replayG5 = Boolean(args.replayG5);
        const faultInject = args.faultInject ? normalizeFaultInject(args.faultInject) : headerFault;
        const alt = Number.isFinite(Number(args.alt)) ? Number(args.alt) : 0;
        const hours = Number.isFinite(Number(args.hours)) ? Number(args.hours) : 72;
        const sector: OperationalDomain = VALID_DOMAINS.has(args.sector as OperationalDomain)
          ? (args.sector as OperationalDomain)
          : 'drone';
        const location = resolveLocationFromParams(args);

        const tracer = new ExecutionTracer();
        const telemetry = await runTelemetryAgent({
          location,
          replayG5,
          faultInject,
          tracer,
        });

        const output = executeMcpTool(
          toolName,
          location,
          telemetry.spaceWeather,
          telemetry.localWeather,
          sector,
          alt || location.elevationM,
          hours,
          telemetry.staleData
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
            isError: false,
          },
        });
        return;
      }

      if (method === 'resources/list') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            resources: MCP_RESOURCES_CATALOG.map((r) => ({
              uri: r.uri,
              name: r.name,
              description: r.titleEn,
              mimeType: r.mimeType,
            })),
          },
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (uri !== 'helioshield://alerts/noaa' && uri !== 'helioshield://alerts/donki') {
          res.status(404).json(jsonRpcError(id, -32002, `Resource not found: ${uri}`));
          return;
        }
        const location = resolveLocationFromParams(params);
        if (uri === 'helioshield://alerts/noaa') {
          const noaa = await fetchNoaaSwpcSnapshot(location.lat, location.lon, { faultInject: headerFault });
          res.json({
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify({
                    activeAlerts: noaa.activeAlerts,
                    scales: { G: noaa.gScale, R: noaa.rScale, S: noaa.sScale },
                    staleData: noaa.stale || noaa.failed,
                    failed: noaa.failed,
                  }),
                },
              ],
            },
          });
          return;
        }
        const donki = await fetchNasaDonkiEvents({ faultInject: headerFault });
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify({
                  flares: donki.flares.slice(0, 5),
                  cmes: donki.cmes.slice(0, 5),
                  staleData: donki.stale || donki.failed,
                  failed: donki.failed,
                }),
              },
            ],
          },
        });
        return;
      }

      if (method === 'prompts/list') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            prompts: MCP_PROMPTS_CATALOG.map((p) => ({
              name: p.name,
              description: p.description,
            })),
          },
        });
        return;
      }

      if (method === 'prompts/get') {
        const promptName = typeof params.name === 'string' ? params.name : 'pre_flight_briefing';
        const args =
          params.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {};
        const location = resolveLocationFromParams(args);
        const tracer = new ExecutionTracer();
        const telemetry = await runTelemetryAgent({
          location,
          replayG5: Boolean(args.replayG5),
          faultInject: headerFault,
          tracer,
        });
        const built = buildMcpPromptText(
          promptName,
          location,
          telemetry.spaceWeather,
          telemetry.localWeather
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            description: built.promptId,
            messages: [
              {
                role: 'user',
                content: { type: 'text', text: built.content },
              },
            ],
          },
        });
        return;
      }

      res.status(404).json(jsonRpcError(id, -32601, `Method not found: ${method}`));
    } catch (err) {
      res
        .status(500)
        .json(jsonRpcError(id, -32603, err instanceof Error ? err.message : 'Internal MCP error'));
    }
  });

  app.get('/api/geocode', async (req, res) => {
    const rate = apiLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const lang: Language = req.query.lang === 'ar' ? 'ar' : 'en';
    const faultInject = extractFaultInject(req);
    if (!q) {
      res.json({ results: REFERENCE_CITIES.map(buildLocationInfo) });
      return;
    }
    const results = await geocodeLocation(q, lang, { faultInject });
    res.json({ results });
  });

  app.post('/api/assess', async (req, res) => {
    const rate = assessLimiter(getClientKey(req));
    if (!rate.allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec });
      return;
    }

    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 500) : '';
      const requestedLang: Language = body.language === 'en' ? 'en' : 'ar';
      const replayG5 = Boolean(body.replayG5);
      const useAi = body.useAi !== false;
      const faultInject = extractFaultInject(req);

      const parsedIntent = parseQueryIntent(query, requestedLang);
      const effectiveLang: Language = requestedLang;

      let primaryDomain: OperationalDomain = 'drone';
      if (typeof body.domain === 'string' && VALID_DOMAINS.has(body.domain as OperationalDomain)) {
        primaryDomain = body.domain as OperationalDomain;
      } else if (parsedIntent.detectedDomain) {
        primaryDomain = parsedIntent.detectedDomain;
      }

      // Resolve target location WITHOUT silent fallback to Aleppo on lookup failure
      let location: LocationInfo | null = null;
      const explicitLat = clampCoord(body.lat, -90, 90);
      const explicitLon = clampCoord(body.lon, -180, 180);

      if (
        explicitLat !== null &&
        explicitLon !== null &&
        typeof body.cityName === 'string' &&
        body.cityName.trim()
      ) {
        const refCity = REFERENCE_CITIES.find(
          (c) =>
            c.name.toLowerCase() === (body.cityName as string).trim().toLowerCase() ||
            c.nameAr === (body.cityName as string).trim()
        );
        const magLat = computeGeomagneticLatitude(explicitLat, explicitLon);
        location = {
          name: refCity ? refCity.name : body.cityName.trim().slice(0, 60),
          nameAr:
            refCity?.nameAr ??
            (typeof body.cityNameAr === 'string' ? body.cityNameAr.slice(0, 60) : undefined),
          country:
            refCity?.country ??
            (typeof body.country === 'string' ? body.country.slice(0, 60) : ''),
          countryAr: refCity?.countryAr,
          lat: explicitLat,
          lon: explicitLon,
          elevationM: refCity?.elevationM ?? 0,
          geomagneticLat: magLat,
          minKpAurora: computeMinKpForAurora(magLat),
        };
      } else if (
        !parsedIntent.cityQuery &&
        !(typeof body.cityName === 'string' && body.cityName.trim()) &&
        body.fallbackLocation &&
        typeof body.fallbackLocation === 'object'
      ) {
        const fb = body.fallbackLocation as Record<string, unknown>;
        const fbLat = clampCoord(fb.lat, -90, 90);
        const fbLon = clampCoord(fb.lon, -180, 180);
        const fbName = typeof fb.name === 'string' ? fb.name.trim().slice(0, 60) : '';
        if (fbLat !== null && fbLon !== null && fbName) {
          const magLat = computeGeomagneticLatitude(fbLat, fbLon);
          location = {
            name: fbName,
            nameAr: typeof fb.nameAr === 'string' ? fb.nameAr.slice(0, 60) : undefined,
            country: typeof fb.country === 'string' ? fb.country.slice(0, 60) : '',
            countryAr: typeof fb.countryAr === 'string' ? fb.countryAr.slice(0, 60) : undefined,
            lat: fbLat,
            lon: fbLon,
            elevationM: Number.isFinite(Number(fb.elevationM)) ? Number(fb.elevationM) : 0,
            geomagneticLat: magLat,
            minKpAurora: computeMinKpForAurora(magLat),
          };
        }
      }

      if (!location) {
        const explicitCityTerm =
          (typeof body.cityName === 'string' && body.cityName.trim()) ||
          parsedIntent.cityQuery ||
          '';

        if (!explicitCityTerm) {
          res.status(400).json({
            error: 'LOCATION_REQUIRED',
            message:
              effectiveLang === 'ar'
                ? 'يرجى تحديد اسم المدينة أو الإحداثيات قبل تشغيل التقييم.'
                : 'Please specify a city name or coordinates before running an assessment.',
          });
          return;
        }

        const matches = await geocodeLocation(explicitCityTerm, effectiveLang, { faultInject });
        if (matches.length === 0) {
          res.status(404).json({
            error: 'LOCATION_NOT_FOUND',
            query: explicitCityTerm,
            message:
              effectiveLang === 'ar'
                ? `تعذّر العثور على الموقع «${explicitCityTerm}». لن يتم استبداله بمدينة أخرى حفاظاً على دقة القرار.`
                : `Could not resolve location "${explicitCityTerm}". Refusing to silently substitute a default city.`,
          });
          return;
        }
        location = matches[0];
      }

      const { report } = await runMultiAgentPipeline({
        query,
        location,
        primaryDomain,
        language: effectiveLang,
        replayG5,
        useAi,
        faultInject,
        store: sharedStore,
      });

      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal assessment error';
      res.status(500).json({ error: msg });
    }
  });

  const isBundledServer = path.basename(__dirname) === 'dist';
  if (process.env.NODE_ENV === 'production' || isBundledServer) {
    const distDir = isBundledServer ? __dirname : path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HelioShield AI v2.0 (4-Agent Pipeline) listening on http://localhost:${PORT}`);
  });
}

createServer();
