import dns from 'dns/promises';
import net from 'net';
import type {
  DomainVerdict,
  FleetActionPayload,
  FleetActionType,
  LocationInfo,
  OperationalDomain,
  SpaceWeatherSnapshot,
  VerdictStatus,
  WebhookDeliveryReceipt,
  WebhookPayloadFormat,
} from '../../src/lib/types';
import type { StateStore } from '../db/store';
import type { ExecutionTracer } from './tracer';

function makeActionId(sector: string, status: string): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `act-${sector}-${status.toLowerCase()}-${Date.now().toString(36)}-${rand}`;
}

function makeDeliveryId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `dlv-${Date.now().toString(36)}-${rand}`;
}

export function normalizeWebhookFormat(raw: unknown): WebhookPayloadFormat {
  if (raw === 'discord' || raw === 'slack' || raw === 'generic') {
    return raw;
  }
  return 'generic';
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b, c] = octets;

  // 0.0.0.0/8 (unspecified / current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments) & 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved)
  if (a >= 224) return true;

  return false;
}

export function isBlockedIpv6(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleaned) return true;

  // Strip zone index if present (e.g., fe80::1%eth0)
  const ip = cleaned.split('%')[0];

  // Unspecified or loopback
  if (ip === '::' || ip === '::1' || /^0{0,4}(:0{0,4}){6}:0{0,3}1$/.test(ip)) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:7f00:1)
  const mappedPrefix = '::ffff:';
  if (ip.startsWith(mappedPrefix)) {
    const tail = ip.slice(mappedPrefix.length);
    if (net.isIPv4(tail)) {
      return isBlockedIpv4(tail);
    }
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isBlockedIpv4(v4);
    }
    return true;
  }

  // Expand first hextet to check ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  const firstGroup = ip.split(':')[0];
  if (!firstGroup) {
    // Starts with :: (not ::1 or ::ffff:) — treat unspecified/all-zeros as blocked
    return ip === '::' || /^:+0*$/.test(ip);
  }
  const firstVal = parseInt(firstGroup, 16);
  if (Number.isNaN(firstVal)) return true;

  // fc00::/7 (Unique Local Address: fc00..fdff)
  if ((firstVal & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local: fe80..febf)
  if ((firstVal & 0xffc0) === 0xfe80) return true;
  // ff00::/8 (Multicast)
  if ((firstVal & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return false;
}

export interface WebhookUrlValidation {
  ok: boolean;
  url?: URL;
  error?: string;
}

/**
 * Strictly validates an outbound webhook URL before any network request is attempted.
 * Blocks non-HTTPS schemes, credentials in URL, localhost, internal TLDs, single-label hosts,
 * numeric/hex IPv4 encodings, private/loopback/link-local IPv4 ranges, and reserved IPv6 ranges.
 */
export function validateWebhookUrl(rawUrl: unknown): WebhookUrlValidation {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'Webhook URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { ok: false, error: 'Webhook URL exceeds maximum length.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid webhook URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Only HTTPS (https://) webhook URLs are permitted.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Webhook URLs must not contain embedded credentials.',
    };
  }

  const hostRaw = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const hostNoBrackets = hostRaw.replace(/^\[|\]$/g, '');

  if (!hostNoBrackets) {
    return { ok: false, error: 'Webhook URL is missing a valid hostname.' };
  }

  if (
    hostNoBrackets === 'localhost' ||
    hostNoBrackets.endsWith('.localhost') ||
    hostNoBrackets.endsWith('.local') ||
    hostNoBrackets.endsWith('.internal') ||
    hostNoBrackets.endsWith('.home.arpa') ||
    hostNoBrackets === 'metadata.google.internal'
  ) {
    return {
      ok: false,
      error: 'Local and internal hostnames are blocked for outbound webhooks.',
    };
  }

  // Literal IPv4 or IPv6 check (note: Node URL parser normalizes decimal/octal/hex IPv4 literals to dotted quad)
  const ipFamily = net.isIP(hostNoBrackets);
  if (ipFamily === 4) {
    if (isBlockedIpv4(hostNoBrackets)) {
      return {
        ok: false,
        error: 'Private, loopback, link-local, or reserved IPv4 addresses are blocked.',
      };
    }
    return { ok: true, url: parsed };
  }
  if (ipFamily === 6) {
    if (isBlockedIpv6(hostNoBrackets)) {
      return {
        ok: false,
        error: 'Loopback, link-local, ULA, or reserved IPv6 addresses are blocked.',
      };
    }
    return { ok: true, url: parsed };
  }

  // Reject single-label hostnames (e.g. "redis", "postgres", "intranet")
  if (!hostNoBrackets.includes('.')) {
    return {
      ok: false,
      error: 'Single-label internal hostnames are blocked; use a public HTTPS domain.',
    };
  }

  return { ok: true, url: parsed };
}

export interface WebhookDispatchInput {
  format: WebhookPayloadFormat;
  deliveryId: string;
  timestampUtc: string;
  mission?: {
    id?: string;
    name?: string;
    sector?: OperationalDomain;
    cityName?: string;
    lat?: number;
    lon?: number;
  };
  assessment?: {
    verdictStatus?: VerdictStatus;
    riskScore?: number;
    maxSafeAltitudeM?: number | null;
    observedKp?: number | null;
    bzGsmNt?: number | null;
    solarWindSpeedKms?: number | null;
    geomagneticLat?: number | null;
    staleData?: boolean;
  };
  fleetAction?: FleetActionPayload | null;
}

function verdictEmbedColor(status: VerdictStatus): number {
  if (status === 'GO') return 0x22c55e;
  if (status === 'CAUTION') return 0xf59e0b;
  if (status === 'DEGRADED') return 0xfb923c;
  return 0xef4444;
}

function verdictHexColor(status: VerdictStatus): string {
  if (status === 'GO') return '#22C55E';
  if (status === 'CAUTION') return '#F59E0B';
  if (status === 'DEGRADED') return '#FB923C';
  return '#EF4444';
}

export function formatWebhookPayload(input: WebhookDispatchInput): Record<string, unknown> {
  const status: VerdictStatus =
    input.fleetAction?.verdictStatus ?? input.assessment?.verdictStatus ?? 'CAUTION';
  const riskScore =
    input.fleetAction?.riskScore ?? input.assessment?.riskScore ?? 0;
  const actionType = input.fleetAction?.actionType ?? 'HOLD';
  const sector =
    input.fleetAction?.sector ?? input.mission?.sector ?? 'drone';
  const locationLabel =
    input.fleetAction?.targetLocation ?? input.mission?.cityName ?? 'Unknown Location';
  const missionTitle = input.mission?.name ?? `${locationLabel} (${sector})`;
  const summaryEn =
    input.fleetAction?.reasonSummaryEn ??
    `HelioShield AI operational verdict ${status} (${riskScore}/100) for ${locationLabel}.`;
  const maxAlt = input.assessment?.maxSafeAltitudeM;
  const kp = input.assessment?.observedKp;
  const bz = input.assessment?.bzGsmNt;
  const wind = input.assessment?.solarWindSpeedKms;

  if (input.format === 'discord') {
    const fields: Array<{ name: string; value: string; inline: boolean }> = [
      { name: 'Verdict', value: `**${status}** (${riskScore}/100)`, inline: true },
      { name: 'Fleet Action', value: `\`${actionType}\``, inline: true },
      { name: 'Sector', value: sector, inline: true },
      { name: 'Location', value: locationLabel, inline: true },
    ];
    if (typeof maxAlt === 'number') {
      fields.push({ name: 'Max Safe Altitude', value: `${maxAlt} m`, inline: true });
    }
    if (typeof kp === 'number') {
      fields.push({ name: 'Kp Index', value: kp.toFixed(1), inline: true });
    }
    if (typeof bz === 'number') {
      fields.push({ name: 'IMF Bz', value: `${bz.toFixed(1)} nT`, inline: true });
    }
    if (typeof wind === 'number') {
      fields.push({ name: 'Solar Wind', value: `${Math.round(wind)} km/s`, inline: true });
    }

    return {
      username: 'HelioShield AI',
      embeds: [
        {
          title: `HelioShield AI Alert — ${missionTitle}`,
          description: summaryEn,
          color: verdictEmbedColor(status),
          fields,
          footer: {
            text: `Delivery ID: ${input.deliveryId} · Advisory only`,
          },
          timestamp: input.timestampUtc,
        },
      ],
    };
  }

  if (input.format === 'slack') {
    const detailLines = [
      `*Verdict:* ${status} (${riskScore}/100)`,
      `*Fleet Action:* \`${actionType}\``,
      `*Location / Sector:* ${locationLabel} · ${sector}`,
    ];
    if (typeof maxAlt === 'number') detailLines.push(`*Max Safe Altitude:* ${maxAlt} m`);
    if (typeof kp === 'number') detailLines.push(`*Kp:* ${kp.toFixed(1)}`);
    if (typeof bz === 'number') detailLines.push(`*Bz:* ${bz.toFixed(1)} nT`);

    return {
      text: `HelioShield AI — ${missionTitle}: ${status} (${riskScore}/100) -> ${actionType}`,
      attachments: [
        {
          color: verdictHexColor(status),
          blocks: [
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*HelioShield AI — ${missionTitle}*\n${summaryEn}`,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: detailLines.join('\n'),
              },
            },
            {
              type: 'context',
              elements: [
                {
                  type: 'mrkdwn',
                  text: `Delivery ID: \`${input.deliveryId}\` · ${input.timestampUtc}`,
                },
              ],
            },
          ],
        },
      ],
    };
  }

  // Generic structured JSON (ideal for webhook.site, n8n, Zapier, MAVLink bridges)
  return {
    source: 'HelioShield-AI',
    version: '2.0.0',
    deliveryId: input.deliveryId,
    timestampUtc: input.timestampUtc,
    event: 'fleet.action.dispatch',
    mission: {
      id: input.mission?.id ?? input.fleetAction?.missionId ?? null,
      name: missionTitle,
      sector,
      location: locationLabel,
      lat: input.mission?.lat ?? null,
      lon: input.mission?.lon ?? null,
    },
    assessment: {
      verdictStatus: status,
      riskScore,
      maxSafeAltitudeM: maxAlt ?? null,
      observedKp: kp ?? null,
      bzGsmNt: bz ?? null,
      solarWindSpeedKms: wind ?? null,
      geomagneticLat: input.assessment?.geomagneticLat ?? null,
      staleData: Boolean(input.fleetAction?.staleData ?? input.assessment?.staleData),
    },
    fleetAction: input.fleetAction ?? {
      actionType,
      sector,
      targetLocation: locationLabel,
      verdictStatus: status,
      riskScore,
      reasonSummaryEn: summaryEn,
    },
  };
}

/**
 * Dispatches an outbound webhook with strict SSRF protection, DNS verification,
 * manual redirect rejection, and a 5-second AbortController timeout.
 * Persists a real audit entry in StateStore and returns a verifiable delivery receipt.
 */
export async function dispatchFleetWebhook(opts: {
  webhookUrl: string;
  payloadFormat?: WebhookPayloadFormat;
  mission?: WebhookDispatchInput['mission'];
  assessment?: WebhookDispatchInput['assessment'];
  fleetAction?: FleetActionPayload | null;
  store?: StateStore;
  tracer?: ExecutionTracer;
  fetchImpl?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}): Promise<WebhookDeliveryReceipt> {
  const startedAt = performance.now();
  const deliveryId = makeDeliveryId();
  const timestampUtc = new Date().toISOString();
  const format = normalizeWebhookFormat(opts.payloadFormat);
  const fetchFn = opts.fetchImpl ?? fetch;
  const resolveFn =
    opts.resolveHost ??
    ((hostname: string) => dns.lookup(hostname, { all: true }));

  const recordAudit = (receipt: WebhookDeliveryReceipt) => {
    const status: VerdictStatus =
      opts.fleetAction?.verdictStatus ?? opts.assessment?.verdictStatus ?? 'CAUTION';
    const sector: OperationalDomain =
      opts.fleetAction?.sector ?? opts.mission?.sector ?? 'drone';
    const locationName =
      opts.fleetAction?.targetLocation ?? opts.mission?.cityName ?? 'Unknown';
    const riskScore =
      opts.fleetAction?.riskScore ?? opts.assessment?.riskScore ?? 0;

    const traceStep = {
      stepIndex: 1,
      agent: 'FleetActionAgent' as const,
      tool: 'webhook_dispatch',
      status: receipt.delivered ? ('ok' as const) : ('degraded' as const),
      latencyMs: receipt.latencyMs,
      cacheHit: false,
      guardrailVerdict: status,
      details: receipt.delivered
        ? `Delivered ${format.toUpperCase()} webhook to ${receipt.targetHost ?? 'endpoint'} (HTTP ${receipt.httpStatus}, ID=${receipt.deliveryId}).`
        : `Webhook dispatch blocked/failed (${receipt.error ?? `HTTP ${receipt.httpStatus}`}).`,
      timestampUtc,
    };
    receipt.traceStep = traceStep;

    opts.tracer?.record({
      agent: 'FleetActionAgent',
      tool: 'webhook_dispatch',
      status: receipt.delivered ? 'ok' : 'degraded',
      latencyMs: receipt.latencyMs,
      cacheHit: false,
      guardrailVerdict: status,
      details: traceStep.details,
    });

    if (opts.store) {
      const actionFallback: FleetActionPayload = opts.fleetAction ?? {
        actionId: `wh-${deliveryId}`,
        missionId: opts.mission?.id,
        actionType: status === 'DEGRADED' ? 'DEGRADED_HOLD' : status === 'NO_GO' ? 'HOLD' : 'PROCEED',
        sector,
        targetLocation: locationName,
        verdictStatus: status,
        riskScore,
        reasonCode: 'MANUAL_WEBHOOK_DISPATCH',
        reasonSummaryEn: traceStep.details,
        reasonSummaryAr: traceStep.details,
        commandPayload: { deliveryId, format, delivered: receipt.delivered },
        confidence: 'HIGH',
        staleData: Boolean(opts.assessment?.staleData),
        createdAtUtc: timestampUtc,
      };
      opts.store.recordAuditRun({
        missionId: opts.mission?.id,
        query: `Outbound webhook dispatch (${format}) -> ${receipt.targetHost ?? 'blocked'}`,
        locationName,
        sector,
        status,
        riskScore,
        staleData: Boolean(opts.assessment?.staleData),
        faultInject: 'none',
        totalLatencyMs: receipt.latencyMs,
        trace: [traceStep],
        fleetAction: actionFallback,
      });
    }
  };

  const validation = validateWebhookUrl(opts.webhookUrl);
  if (!validation.ok || !validation.url) {
    const receipt: WebhookDeliveryReceipt = {
      delivered: false,
      httpStatus: null,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      deliveryId,
      timestampUtc,
      format,
      error: validation.error ?? 'Invalid webhook URL.',
    };
    recordAudit(receipt);
    return receipt;
  }

  const parsedUrl = validation.url;
  const hostNoBrackets = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  // DNS pre-resolution check blocks domains pointing to private/loopback/metadata IPs
  if (!net.isIP(hostNoBrackets)) {
    try {
      const addresses = await resolveFn(hostNoBrackets);
      if (!addresses || addresses.length === 0) {
        const receipt: WebhookDeliveryReceipt = {
          delivered: false,
          httpStatus: null,
          latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
          deliveryId,
          timestampUtc,
          format,
          targetHost: hostNoBrackets,
          error: `Could not resolve hostname "${hostNoBrackets}".`,
        };
        recordAudit(receipt);
        return receipt;
      }
      for (const entry of addresses) {
        if (isBlockedIpAddress(entry.address)) {
          const receipt: WebhookDeliveryReceipt = {
            delivered: false,
            httpStatus: null,
            latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
            deliveryId,
            timestampUtc,
            format,
            targetHost: hostNoBrackets,
            error: `Blocked destination: hostname resolves to a restricted/private IP address.`,
          };
          recordAudit(receipt);
          return receipt;
        }
      }
    } catch {
      const receipt: WebhookDeliveryReceipt = {
        delivered: false,
        httpStatus: null,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
        deliveryId,
        timestampUtc,
        format,
        targetHost: hostNoBrackets,
        error: `DNS lookup failed for "${hostNoBrackets}".`,
      };
      recordAudit(receipt);
      return receipt;
    }
  }

  const bodyObj = formatWebhookPayload({
    format,
    deliveryId,
    timestampUtc,
    mission: opts.mission,
    assessment: opts.assessment,
    fleetAction: opts.fleetAction,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchFn(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'HelioShield-AI-Webhook/2.0',
        'X-HelioShield-Delivery-Id': deliveryId,
      },
      body: JSON.stringify(bodyObj),
      redirect: 'manual',
      signal: controller.signal,
    });

    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

    // Reject HTTP redirects to prevent bypassing host validation
    if (response.status >= 300 && response.status < 400) {
      const receipt: WebhookDeliveryReceipt = {
        delivered: false,
        httpStatus: response.status,
        latencyMs,
        deliveryId,
        timestampUtc,
        format,
        targetHost: hostNoBrackets,
        error: `Endpoint returned HTTP ${response.status} redirect; redirects are blocked for security.`,
      };
      recordAudit(receipt);
      return receipt;
    }

    const ok = response.status >= 200 && response.status < 300;
    const receipt: WebhookDeliveryReceipt = {
      delivered: ok,
      httpStatus: response.status,
      latencyMs,
      deliveryId,
      timestampUtc,
      format,
      targetHost: hostNoBrackets,
      error: ok ? undefined : `Endpoint responded with HTTP ${response.status}.`,
    };
    recordAudit(receipt);
    return receipt;
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const receipt: WebhookDeliveryReceipt = {
      delivered: false,
      httpStatus: null,
      latencyMs,
      deliveryId,
      timestampUtc,
      format,
      targetHost: hostNoBrackets,
      error: isTimeout
        ? 'Webhook request timed out after 5 seconds.'
        : err instanceof Error
        ? err.message.slice(0, 180)
        : 'Outbound webhook delivery failed.',
    };
    recordAudit(receipt);
    return receipt;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Agent 4: FleetActionAgent
 * Translates locked deterministic verdicts into executable machine-readable
 * payloads (MAVLink/JSON drone commands, RTK base-station alerts, HF frequency plans).
 */
export function runFleetActionAgent(opts: {
  missionId?: string;
  location: LocationInfo;
  verdict: DomainVerdict;
  spaceWeather: SpaceWeatherSnapshot;
  staleData: boolean;
  tracer: ExecutionTracer;
}): FleetActionPayload {
  const startedAt = performance.now();
  const { missionId, location, verdict, spaceWeather, staleData, tracer } = opts;

  let actionType: FleetActionType;
  let reasonCode: string;
  let reasonSummaryEn: string;
  let reasonSummaryAr: string;
  let commandPayload: Record<string, unknown>;

  if (verdict.status === 'DEGRADED') {
    actionType = 'DEGRADED_HOLD';
    reasonCode = 'FAIL_SAFE_TELEMETRY_LOSS';
    reasonSummaryEn = 'Primary space-weather telemetry unavailable. Place autonomous assets in safe HOLD until live feed recovers.';
    reasonSummaryAr = 'بيانات الطقس الفضائي الأساسية غير متاحة. أوقف العمليات الذاتية احترازياً (HOLD) حتى عودة البث الحي.';
    commandPayload = {
      protocol: 'HELIOSHIELD_ACTION/1.0',
      command: 'HOLD',
      failSafe: true,
      allowAutonomousTakeoff: false,
      recheckIntervalSec: 300,
    };
  } else if (verdict.domain === 'drone') {
    if (verdict.status === 'NO_GO') {
      actionType = spaceWeather.observedKp >= 7 ? 'RTL' : 'HOLD';
      reasonCode = actionType === 'RTL' ? 'SEVERE_GEOMAG_RTL' : 'DRONE_ENVELOPE_EXCEEDED';
      reasonSummaryEn =
        actionType === 'RTL'
          ? 'Trigger immediate Return-to-Launch (RTL) / manual ATTI standby due to severe geomagnetic storm risk.'
          : 'Hold ground launch: Kp, wind gusts, or precipitation exceed safe survey drone envelope.';
      reasonSummaryAr =
        actionType === 'RTL'
          ? 'تفعيل العودة الفورية لنقطة الإقلاع (RTL) والاستعداد للتحكم اليدوي بسبب شدة العاصفة الجيومغناطيسية.'
          : 'تجميد الإقلاع (HOLD): مؤشر Kp أو هبّات الرياح أو الهطول تتجاوز هامش الأمان.';
      commandPayload = {
        protocol: 'MAVLINK_ADVISORY/1.0',
        mavCmd: actionType === 'RTL' ? 'MAV_CMD_NAV_RETURN_TO_LAUNCH' : 'MAV_CMD_NAV_LOITER_UNLIM',
        maxSafeAltitudeM: 0,
        navMode: 'MANUAL_ATTI_STANDBY',
        groundLock: true,
      };
    } else if (verdict.status === 'CAUTION') {
      actionType = 'HOLD';
      reasonCode = 'DRONE_MARGIN_RESTRICTED';
      reasonSummaryEn = 'Restrict altitude, verify >=14 GNSS satellites, and maintain 30% battery reserve before dispatch.';
      reasonSummaryAr = 'تقييد الارتفاع والتحقق من 14 قمراً صناعياً مع الاحتفاظ بهامش بطارية 30% قبل الإطلاق.';
      commandPayload = {
        protocol: 'MAVLINK_ADVISORY/1.0',
        mavCmd: 'PREFLIGHT_RESTRICTED',
        maxSafeAltitudeM: verdict.sectorOutput.maxSafeAltitudeM ?? 60,
        minBatteryReservePct: 30,
        navMode: 'MULTI_GNSS_OPTFLOW',
      };
    } else {
      actionType = 'PROCEED';
      reasonCode = 'DRONE_NOMINAL';
      reasonSummaryEn = 'Nominal space-weather and surface wind envelope for standard UAV survey operations.';
      reasonSummaryAr = 'ظروف فضائية وسطحية مستقرة لتنفيذ مهام مسح الدرون الاعتيادية.';
      commandPayload = {
        protocol: 'MAVLINK_ADVISORY/1.0',
        mavCmd: 'PREFLIGHT_CLEARED',
        maxSafeAltitudeM: verdict.sectorOutput.maxSafeAltitudeM ?? 120,
        navMode: 'GPS_RTK_NOMINAL',
      };
    }
  } else if (verdict.domain === 'agriculture_rtk') {
    if (verdict.status === 'NO_GO') {
      actionType = 'RTK_SUSPEND';
      reasonCode = 'RTK_SEVERE_DRIFT_RISK';
      reasonSummaryEn = 'Suspend centimeter-critical RTK planting/spraying and archive A-B guidance lines.';
      reasonSummaryAr = 'تعليق عمليات البذر والرش الدقيق المعتمدة على RTK وحفظ خطوط التوجيه A-B.';
      commandPayload = {
        protocol: 'ISOBUS_RTK_ADVISORY/1.0',
        action: 'SUSPEND_RTK_AUTOPILOT',
        estimatedDriftCm: verdict.sectorOutput.estimatedDriftCm ?? null,
        fixStability: 'LOSS-LIKELY',
      };
    } else if (verdict.status === 'CAUTION') {
      actionType = 'RTK_WARNING';
      reasonCode = 'RTK_FLOAT_RISK';
      reasonSummaryEn = 'Emit RTK-Float caution to cab terminals; enable multi-constellation GNSS and monitor baseline <15 km.';
      reasonSummaryAr = 'إرسال تحذير RTK-Float لشاشات الجرارات وتفعيل المنظومات المتعددة مع مراقبة محطة الأساس.';
      commandPayload = {
        protocol: 'ISOBUS_RTK_ADVISORY/1.0',
        action: 'RTK_WARNING',
        enableMultiConstellation: true,
        maxBaselineKm: 15,
        fixStability: verdict.sectorOutput.fixStability ?? 'FLOAT-RISK',
      };
    } else {
      actionType = 'PROCEED';
      reasonCode = 'RTK_NOMINAL';
      reasonSummaryEn = 'Stable ionospheric conditions for centimeter-level RTK field passes.';
      reasonSummaryAr = 'استقرار أيونوسفيري ملائم لعمليات RTK الدقيقة على مستوى السنتيمتر.';
      commandPayload = {
        protocol: 'ISOBUS_RTK_ADVISORY/1.0',
        action: 'PROCEED_RTK_FIX',
        fixStability: 'RTK-FIX',
      };
    }
  } else if (verdict.domain === 'hf_radio') {
    if (verdict.status === 'NO_GO') {
      actionType = 'HF_SATCOM_FAILOVER';
      reasonCode = 'HF_BLACKOUT_OR_PCA';
      reasonSummaryEn = 'Fail over critical aviation/maritime links from HF to SATCOM or VHF-UHF relay immediately.';
      reasonSummaryAr = 'تحويل الاتصالات الحرجة فوراً من راديو HF إلى الأقمار الصناعية SATCOM أو VHF/UHF.';
      commandPayload = {
        protocol: 'COMMS_ADVISORY/1.0',
        action: 'FAILOVER_SATCOM',
        avoidBandsMhz: '2.0-10.0',
        rScale: spaceWeather.rScale,
        sScale: spaceWeather.sScale,
      };
    } else if (verdict.status === 'CAUTION') {
      actionType = 'HF_FREQ_SHIFT';
      reasonCode = 'HF_BAND_DEGRADATION';
      reasonSummaryEn = `Shift HF operating frequency: ${verdict.sectorOutput.bandGuidance ?? 'adjust band'}.`;
      reasonSummaryAr = `تعديل تردد التشغيل لراديو HF: ${verdict.sectorOutput.headlineAr}.`;
      commandPayload = {
        protocol: 'COMMS_ADVISORY/1.0',
        action: 'FREQ_SHIFT',
        guidance: verdict.sectorOutput.bandGuidance ?? 'Step up > 14 MHz',
        backupModes: ['ALE', 'JS8Call', 'Winlink'],
      };
    } else {
      actionType = 'PROCEED';
      reasonCode = 'HF_NOMINAL';
      reasonSummaryEn = 'Maintain standard diurnal HF propagation schedule (3–30 MHz).';
      reasonSummaryAr = 'مواصلة خطة الترددات اليومية المعتادة لراديو HF (3–30 MHz).';
      commandPayload = {
        protocol: 'COMMS_ADVISORY/1.0',
        action: 'NOMINAL_BANDS',
        rangeMhz: '3.0-30.0',
      };
    }
  } else {
    if (verdict.status === 'GO') {
      actionType = 'AURORA_NOTIFY';
      reasonCode = 'AURORA_WINDOW_OPEN';
      reasonSummaryEn = `Dispatch skywatch alert: look ${verdict.sectorOutput.bestDirectionEn ?? 'poleward'} (${verdict.sectorOutput.visualProbabilityPct ?? 0}% estimated).`;
      reasonSummaryAr = `إرسال تنبيه الرصد: اتجه نحو ${verdict.sectorOutput.bestDirectionAr ?? 'الشمال'} (احتمال تقديري ${verdict.sectorOutput.visualProbabilityPct ?? 0}%).`;
    } else {
      actionType = 'AURORA_STAND_DOWN';
      reasonCode = 'AURORA_BLOCKED';
      reasonSummaryEn = 'Hold aurora expedition alert until darkness, cloud cover, and magnetic threshold align.';
      reasonSummaryAr = 'إرجاء تنبيه رحلة الشفق حتى يتحقق الظلام وصفاء السماء وعتبة Kp.';
    }
    commandPayload = {
      protocol: 'OBSERVATORY_ADVISORY/1.0',
      action: actionType,
      visualProbabilityPct: verdict.sectorOutput.visualProbabilityPct ?? 0,
      bestDirection: verdict.sectorOutput.bestDirectionEn ?? 'North',
    };
  }

  const payload: FleetActionPayload = {
    actionId: makeActionId(verdict.domain, verdict.status),
    missionId,
    actionType,
    sector: verdict.domain,
    targetLocation: location.name,
    verdictStatus: verdict.status,
    riskScore: verdict.riskScore,
    reasonCode,
    reasonSummaryEn,
    reasonSummaryAr,
    commandPayload: {
      ...commandPayload,
      location: {
        name: location.name,
        lat: location.lat,
        lon: location.lon,
        dipoleMagLat: location.geomagneticLat,
      },
      observedKp: spaceWeather.observedKp,
      gScale: spaceWeather.gScale,
      riskScore: verdict.riskScore,
      staleData,
    },
    confidence: verdict.confidence,
    staleData,
    createdAtUtc: new Date().toISOString(),
  };

  tracer.record({
    agent: 'FleetActionAgent',
    tool: 'fleet_payload_generator',
    status: actionType === 'DEGRADED_HOLD' ? 'degraded' : 'ok',
    latencyMs: performance.now() - startedAt,
    cacheHit: false,
    guardrailVerdict: verdict.status,
    details: `Emitted executable ${actionType} payload for ${verdict.domain} @ ${location.name}.`,
  });

  return payload;
}
