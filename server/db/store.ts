import fs from 'fs';
import path from 'path';
import type {
  AuditRunRecord,
  LocationInfo,
  OperationalDomain,
  SavedMission,
  VerdictStatus,
  WatchdogTransition,
  WebhookPayloadFormat,
} from '../../src/lib/types';

interface PersistedState {
  missions: SavedMission[];
  auditRuns: AuditRunRecord[];
  watchdogEvents: WatchdogTransition[];
}

const DEFAULT_STORE_FILE = path.resolve(process.cwd(), '.data', 'helioshield-store.json');
const MAX_AUDIT_RUNS = 200;
const MAX_WATCHDOG_EVENTS = 200;

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/**
 * Persistent State & Memory Store for HelioShield AI.
 * Stores saved fleet missions, agent audit runs, and autonomous watchdog transitions.
 * Supports atomic JSON file persistence across Node/tsx/Bun and isolated ':memory:' mode for tests.
 */
export class StateStore {
  private filePath: string | null;
  private state: PersistedState = {
    missions: [],
    auditRuns: [],
    watchdogEvents: [],
  };

  constructor(filePath: string | null = DEFAULT_STORE_FILE) {
    this.filePath = filePath === ':memory:' ? null : filePath;
    this.load();
  }

  private load() {
    if (!this.filePath) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        this.state = {
          missions: Array.isArray(parsed.missions) ? parsed.missions : [],
          auditRuns: Array.isArray(parsed.auditRuns) ? parsed.auditRuns : [],
          watchdogEvents: Array.isArray(parsed.watchdogEvents) ? parsed.watchdogEvents : [],
        };
      }
    } catch {
      // If file is corrupted or unreadable, start clean in memory without crashing server
      this.state = { missions: [], auditRuns: [], watchdogEvents: [] };
    }
  }

  private persist() {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore write failures on read-only containers while keeping in-memory state consistent
    }
  }

  createMission(input: {
    name: string;
    location: LocationInfo;
    sector: OperationalDomain;
    alertThreshold?: number;
    initialStatus?: VerdictStatus | null;
    initialRiskScore?: number | null;
    webhookUrl?: string | null;
    webhookFormat?: WebhookPayloadFormat;
  }): SavedMission {
    const now = new Date().toISOString();
    const mission: SavedMission = {
      id: makeId('msn'),
      name: input.name.trim().slice(0, 80) || `${input.location.name} (${input.sector})`,
      location: input.location,
      sector: input.sector,
      lastStatus: input.initialStatus ?? null,
      lastRiskScore: input.initialRiskScore ?? null,
      lastEvaluatedAtUtc: input.initialStatus ? now : null,
      alertThreshold:
        typeof input.alertThreshold === 'number' && Number.isFinite(input.alertThreshold)
          ? Math.min(100, Math.max(0, Math.round(input.alertThreshold)))
          : 40,
      webhookUrl: input.webhookUrl ?? null,
      webhookFormat: input.webhookFormat ?? 'generic',
      createdAtUtc: now,
      updatedAtUtc: now,
    };
    this.state.missions.unshift(mission);
    this.persist();
    return mission;
  }

  listMissions(): SavedMission[] {
    return [...this.state.missions];
  }

  getMission(id: string): SavedMission | null {
    return this.state.missions.find((m) => m.id === id) ?? null;
  }

  updateMissionStatus(
    id: string,
    status: VerdictStatus,
    riskScore: number
  ): SavedMission | null {
    const mission = this.state.missions.find((m) => m.id === id);
    if (!mission) return null;
    const now = new Date().toISOString();
    mission.lastStatus = status;
    mission.lastRiskScore = riskScore;
    mission.lastEvaluatedAtUtc = now;
    mission.updatedAtUtc = now;
    this.persist();
    return mission;
  }

  deleteMission(id: string): boolean {
    const prevLen = this.state.missions.length;
    this.state.missions = this.state.missions.filter((m) => m.id !== id);
    if (this.state.missions.length !== prevLen) {
      this.persist();
      return true;
    }
    return false;
  }

  recordAuditRun(run: Omit<AuditRunRecord, 'id' | 'createdAtUtc'>): AuditRunRecord {
    const record: AuditRunRecord = {
      ...run,
      id: makeId('run'),
      createdAtUtc: new Date().toISOString(),
    };
    this.state.auditRuns.unshift(record);
    if (this.state.auditRuns.length > MAX_AUDIT_RUNS) {
      this.state.auditRuns = this.state.auditRuns.slice(0, MAX_AUDIT_RUNS);
    }
    this.persist();
    return record;
  }

  listAuditRuns(limit = 30): AuditRunRecord[] {
    return this.state.auditRuns.slice(0, Math.max(1, Math.min(200, limit)));
  }

  recordWatchdogTransition(
    transition: Omit<WatchdogTransition, 'id'>
  ): WatchdogTransition {
    const record: WatchdogTransition = {
      ...transition,
      id: makeId('wdg'),
    };
    this.state.watchdogEvents.unshift(record);
    if (this.state.watchdogEvents.length > MAX_WATCHDOG_EVENTS) {
      this.state.watchdogEvents = this.state.watchdogEvents.slice(0, MAX_WATCHDOG_EVENTS);
    }
    this.persist();
    return record;
  }

  listWatchdogEvents(limit = 50): WatchdogTransition[] {
    return this.state.watchdogEvents.slice(0, Math.max(1, Math.min(200, limit)));
  }
}

export const sharedStore = new StateStore();
