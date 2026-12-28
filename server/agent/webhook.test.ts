import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchFleetWebhook,
  formatWebhookPayload,
  validateWebhookUrl,
} from './fleetActionAgent';
import { runWatchdogSweep } from './watchdog';
import { StateStore } from '../db/store';
import {
  buildLocationInfo,
  buildQuietDayFallbackSnapshot,
  buildReplayLocalWeather,
  REFERENCE_CITIES,
} from '../../src/lib/physics/fixtures';
import type { FleetActionPayload } from '../../src/lib/types';

const SAMPLE_ACTION: FleetActionPayload = {
  actionId: 'act-drone-no_go-test',
  actionType: 'RTL',
  sector: 'drone',
  targetLocation: 'Aleppo',
  verdictStatus: 'NO_GO',
  riskScore: 92,
  reasonCode: 'SEVERE_GEOMAG_RTL',
  reasonSummaryEn: 'Trigger immediate RTL due to severe storm.',
  reasonSummaryAr: 'تفعيل العودة الفورية بسبب شدة العاصفة.',
  commandPayload: { maxSafeAltitudeM: 0, navMode: 'MANUAL_ATTI_STANDBY' },
  confidence: 'HIGH',
  staleData: false,
  createdAtUtc: '2026-12-25T16:00:00.000Z',
};

describe('validateWebhookUrl (SSRF protection)', () => {
  it('allows valid public HTTPS webhook URLs', () => {
    const allowed = [
      'https://webhook.site/12345678-1234-1234-1234-1234567890ab',
      'https://discord.com/api/webhooks/123456789/abcdef',
      'https://hooks.slack.com/services/T000/B000/XXXX',
      'https://api.example.org/fleet/hook?env=prod',
      'https://8.8.8.8/hook',
    ];
    for (const url of allowed) {
      const res = validateWebhookUrl(url);
      assert.equal(res.ok, true, `Expected ${url} to be allowed, got error: ${res.error}`);
    }
  });

  it('blocks non-HTTPS schemes, credentials, localhost, single-label hosts, and private/reserved IPs', () => {
    const blocked = [
      'http://webhook.site/abc',
      'ftp://example.com/file',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'https://user:pass@webhook.site/abc',
      'https://localhost/hook',
      'https://sub.localhost/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://printer.local/hook',
      'https://redis/hook',
      'https://127.0.0.1/hook',
      'https://127.55.1.9/hook',
      'https://0.0.0.0/hook',
      'https://10.0.0.1/hook',
      'https://10.255.255.254/hook',
      'https://172.16.0.1/hook',
      'https://172.31.255.254/hook',
      'https://192.168.1.1/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/hook',
      'https://[::1]/hook',
      'https://[fe80::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fd12:3456::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[::ffff:169.254.169.254]/hook',
      'https://2130706433/hook', // decimal 127.0.0.1
      'https://0x7f000001/hook', // hex 127.0.0.1
      '',
    ];
    for (const url of blocked) {
      const res = validateWebhookUrl(url);
      assert.equal(res.ok, false, `Expected ${url} to be blocked!`);
    }
  });
});

describe('formatWebhookPayload', () => {
  it('formats generic structured JSON payload', () => {
    const payload = formatWebhookPayload({
      format: 'generic',
      deliveryId: 'dlv-123',
      timestampUtc: '2026-12-25T16:00:00.000Z',
      mission: { name: 'Aleppo UAV', sector: 'drone', cityName: 'Aleppo', lat: 36.2, lon: 37.13 },
      assessment: { verdictStatus: 'NO_GO', riskScore: 92, maxSafeAltitudeM: 0, observedKp: 8.7 },
      fleetAction: SAMPLE_ACTION,
    });
    assert.equal(payload.source, 'HelioShield-AI');
    assert.equal(payload.deliveryId, 'dlv-123');
    assert.equal((payload.assessment as any).verdictStatus, 'NO_GO');
    assert.equal((payload.fleetAction as any).actionType, 'RTL');
  });

  it('formats Discord embed payload', () => {
    const payload = formatWebhookPayload({
      format: 'discord',
      deliveryId: 'dlv-discord',
      timestampUtc: '2026-12-25T16:00:00.000Z',
      mission: { name: 'Aleppo UAV', sector: 'drone', cityName: 'Aleppo' },
      assessment: { verdictStatus: 'NO_GO', riskScore: 92, observedKp: 8.7, bzGsmNt: -30.5 },
      fleetAction: SAMPLE_ACTION,
    });
    const embeds = payload.embeds as Array<Record<string, unknown>>;
    assert.equal(payload.username, 'HelioShield AI');
    assert.equal(embeds.length, 1);
    assert.equal(embeds[0].color, 0xef4444);
    assert.ok(String(embeds[0].title).includes('Aleppo UAV'));
  });

  it('formats Slack block/attachment payload', () => {
    const payload = formatWebhookPayload({
      format: 'slack',
      deliveryId: 'dlv-slack',
      timestampUtc: '2026-12-25T16:00:00.000Z',
      mission: { name: 'Aleppo UAV', sector: 'drone', cityName: 'Aleppo' },
      assessment: { verdictStatus: 'CAUTION', riskScore: 31, maxSafeAltitudeM: 60 },
      fleetAction: { ...SAMPLE_ACTION, verdictStatus: 'CAUTION', actionType: 'HOLD', riskScore: 31 },
    });
    const attachments = payload.attachments as Array<Record<string, unknown>>;
    assert.ok(String(payload.text).includes('CAUTION'));
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0].color, '#F59E0B');
  });
});

describe('dispatchFleetWebhook & Watchdog auto-dispatch', () => {
  it('delivers HTTPS webhook, returns receipt, and records audit run', async () => {
    const store = new StateStore(':memory:');
    let capturedBody = '';
    const receipt = await dispatchFleetWebhook({
      webhookUrl: 'https://webhook.site/test-endpoint',
      payloadFormat: 'discord',
      mission: { name: 'Aleppo UAV', sector: 'drone', cityName: 'Aleppo' },
      assessment: { verdictStatus: 'NO_GO', riskScore: 92 },
      fleetAction: SAMPLE_ACTION,
      store,
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (_url, init) => {
        capturedBody = String(init?.body ?? '');
        return new Response('ok', { status: 200 });
      },
    });

    assert.equal(receipt.delivered, true);
    assert.equal(receipt.httpStatus, 200);
    assert.equal(receipt.format, 'discord');
    assert.ok(receipt.deliveryId.startsWith('dlv-'));
    assert.ok(capturedBody.includes('"embeds"'));
    assert.equal(store.listAuditRuns(5).length, 1);
  });

  it('blocks hostnames resolving to private IPs and blocks HTTP redirects', async () => {
    const dnsBlocked = await dispatchFleetWebhook({
      webhookUrl: 'https://evil.example.com/hook',
      resolveHost: async () => [{ address: '169.254.169.254', family: 4 }],
      fetchImpl: async () => {
        throw new Error('fetch should not be called');
      },
    });
    assert.equal(dnsBlocked.delivered, false);
    assert.equal(dnsBlocked.httpStatus, null);
    assert.ok(dnsBlocked.error?.toLowerCase().includes('private') || dnsBlocked.error?.toLowerCase().includes('restricted'));

    const redirectBlocked = await dispatchFleetWebhook({
      webhookUrl: 'https://redir.example.com/hook',
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => new Response('', { status: 302, headers: { location: 'http://127.0.0.1/' } }),
    });
    assert.equal(redirectBlocked.delivered, false);
    assert.equal(redirectBlocked.httpStatus, 302);
    assert.ok(redirectBlocked.error?.toLowerCase().includes('redirect'));
  });

  it('automatically triggers webhook on Watchdog status downgrade (GO -> NO_GO)', async () => {
    const store = new StateStore(':memory:');
    const aleppo = buildLocationInfo(REFERENCE_CITIES.find((c) => c.id === 'aleppo')!);
    store.createMission({
      name: 'Aleppo Watchdog UAV',
      location: aleppo,
      sector: 'drone',
      initialStatus: 'GO',
      initialRiskScore: 12,
      webhookUrl: 'https://webhook.site/watchdog-hook',
      webhookFormat: 'generic',
    });

    let webhookCalls = 0;
    const sweep = await runWatchdogSweep({
      store,
      replayG5: true,
      fetchers: {
        fetchNoaa: async () => {
          const q = buildQuietDayFallbackSnapshot(aleppo);
          return {
            observedKp: q.observedKp,
            kpMax24h: q.kpMax24h,
            kpMax72hForecast: q.kpMax72hForecast,
            gScale: q.gScale,
            rScale: q.rScale,
            sScale: q.sScale,
            xrayFluxWm2: q.xrayFluxWm2,
            xrayClass: q.xrayClass,
            protonFluxPfu: q.protonFluxPfu,
            solarWindSpeedKms: q.solarWindSpeedKms,
            solarWindDensityCm3: q.solarWindDensityCm3,
            bzGsmNt: q.bzGsmNt,
            bzMin3hNt: q.bzMin3hNt,
            btNt: q.btNt,
            southwardBzAlert: false,
            ovationProbLocal: q.ovationProbLocal,
            kpSeries: q.kpSeries,
            solarWindSeries: q.solarWindSeries,
            activeAlerts: [],
            freshness: {},
            missingFeeds: [],
            latencyMs: 5,
            cacheHit: false,
            stale: false,
            failed: false,
          };
        },
        fetchDonki: async () => ({
          flares: [],
          cmes: [],
          freshness: {},
          missingFeeds: [],
          latencyMs: 5,
          cacheHit: false,
          stale: false,
          failed: false,
        }),
        fetchWeather: async () => ({
          snapshot: buildReplayLocalWeather(aleppo, false),
          latencyMs: 5,
          cacheHit: false,
          stale: false,
          failed: false,
        }),
      },
      webhookResolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      webhookFetchImpl: async () => {
        webhookCalls++;
        return new Response(null, { status: 204 });
      },
    });

    assert.equal(sweep.transitionsCount, 1);
    assert.equal(sweep.transitions[0].previousStatus, 'GO');
    assert.equal(sweep.transitions[0].nextStatus, 'NO_GO');
    assert.equal(webhookCalls, 1);
    assert.equal(sweep.transitions[0].webhookDispatch?.delivered, true);
    assert.equal(sweep.transitions[0].webhookDispatch?.httpStatus, 204);
  });
});
