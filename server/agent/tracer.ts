import type { AgentTraceStep, CircuitState, VerdictStatus } from '../../src/lib/types';

/**
 * Structured execution tracer for the 4-agent neuro-symbolic pipeline.
 * Every latency value is measured via performance.now() at runtime.
 */
export class ExecutionTracer {
  private steps: AgentTraceStep[] = [];
  private startedAt = performance.now();

  record(step: {
    agent: AgentTraceStep['agent'];
    tool: string;
    status: AgentTraceStep['status'];
    latencyMs: number;
    cacheHit?: boolean;
    circuitState?: CircuitState;
    guardrailVerdict?: VerdictStatus;
    details: string;
  }): AgentTraceStep {
    const entry: AgentTraceStep = {
      stepIndex: this.steps.length + 1,
      agent: step.agent,
      tool: step.tool,
      status: step.status,
      latencyMs: Number(Math.max(0, step.latencyMs).toFixed(2)),
      cacheHit: Boolean(step.cacheHit),
      circuitState: step.circuitState,
      guardrailVerdict: step.guardrailVerdict,
      details: step.details,
      timestampUtc: new Date().toISOString(),
    };
    this.steps.push(entry);
    return entry;
  }

  getSteps(): AgentTraceStep[] {
    return [...this.steps];
  }

  getTotalLatencyMs(): number {
    return Number((performance.now() - this.startedAt).toFixed(2));
  }
}
