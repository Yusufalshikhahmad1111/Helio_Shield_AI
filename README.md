# HelioShield AI — راصد الدرع الشمسي الذكي

> **Bilingual (Arabic RTL & English LTR) Multi-Agent Space-Weather Operational Decision Platform** translating live **NOAA SWPC**, **NASA CCMC DONKI**, and **Open-Meteo** telemetry into fail-safe, hallucination-free **GO / CAUTION / NO-GO / DEGRADED** decisions and executable fleet actions.

---

## Arabic Overview — نظرة عامة

**HelioShield AI** هو نظام وكلاء متعدد (4-Agent Neuro-Symbolic Pipeline) ثنائي اللغة يدمج قياسات الطقس الفضائي الحية مع محرك فيزيائي حتمي غير قابل للتجاوز من قِبل النموذج اللغوي لإصدار قرارات تشغيلية آمنة وأوامر أسطول تنفيذية لأربعة قطاعات حيوية:

1. **طيران الدرون والمسح الجوي (Drone & Aerial Mapping):** فحص مؤشر $K_p$، والتحذير المبكر من انعطاف $B_z$ جنوباً عند نقطة $L_1$، وهبات الرياح والهطول المحلي.
2. **الزراعة الدقيقة (Precision Agriculture RTK-GNSS):** رصد عواصف $G1\text{–}G5$ المتوقعة والانبعاثات الإكليلية المتجهة نحو الأرض (CMEs) لحماية جرارات RTK-GPS.
3. **اتصالات الراديو عالي التردد والطيران (HF Radio & Aviation):** تمييز انقطاعات الراديو النهارية ($R1\text{–}R5$) والعواصف الإشعاعية القطبية ($S1\text{–}S5$ PCA) مع تنبيه الترددات المنخفضة (D-RAP).
4. **رصد الشفق القطبي (Aurora Visibility):** حساب خط العرض المغناطيسي التقريبي (نموذج ثنائي القطب المرتبط بالقطب المغناطيسي IGRF-14)، واحتمالية OVATION-Prime، والظلام الفلكي، والغطاء السحابي.

---

## Multi-Agent Neuro-Symbolic Architecture

HelioShield AI enforces a strict separation between **deterministic physics** and **LLM synthesis**. Every request flows through four modular agents under `server/agent/` tracked by `ExecutionTracer` with real `performance.now()` latencies, cache hit/miss reporting, and independent per-source circuit breakers.

```mermaid
flowchart TD
    Req["Mission Request / Autonomous Watchdog Sweep"] --> T

    subgraph Pipeline["4-Agent Pipeline (server/agent/)"]
        T["1. TelemetryAgent (telemetryAgent.ts)\nParallel NOAA SWPC + NASA DONKI + Open-Meteo\nIndependent Circuit Breakers · SWR Cache · Real ms"]
        P["2. PhysicsGuardrailAgent (physicsAgent.ts)\n100% Deterministic Engine (NO LLM)\nLocked Verdict via Object.freeze:\nGO | CAUTION | NO_GO | DEGRADED"]
        M["3. MitigationPlannerAgent (plannerAgent.ts)\n72h WindowFinder + Gemini Structured JSON\nDeterministic 0-token Fallback on LLM Failure"]
        F["4. FleetActionAgent (fleetActionAgent.ts)\nExecutable JSON Payloads:\nPROCEED · HOLD · RTL · RTK_WARNING · RTK_SUSPEND\nHF_FREQ_SHIFT · HF_SATCOM_FAILOVER · DEGRADED_HOLD"]
    end

    T --> P --> M --> F
    F --> DB[("Persistent StateStore\nserver/db/store.ts\nMissions · Audit Runs · Watchdog Transitions")]
    F --> UI["React 19 Frontend\nLive Agent Trace · Fleet Ops · 4 Dedicated Views"]
    T -. "real latencyMs, cacheHit, circuitState" .-> TR["ExecutionTracer (tracer.ts)"]
    P -. "guardrail lock" .-> TR
    M -. "gemini | fallback" .-> TR
    F -. "actionType" .-> TR
    TR --> UI
```

```text
[Mission Request / Watchdog]
         │
         ▼
1. TelemetryAgent         ──► Parallel fetch (noaaSwpc, nasaDonki, openMeteo) + Per-Source Breakers
         │
         ▼
2. PhysicsGuardrailAgent  ──► Deterministic NO-LLM Verdict (Object.freeze: GO / CAUTION / NO_GO / DEGRADED)
         │
         ▼
3. MitigationPlannerAgent ──► 72h WindowFinder + Gemini JSON (or deterministic zero-token fallback)
         │
         ▼
4. FleetActionAgent       ──► Executable Payload (HOLD / RTL / RTK_SUSPEND / HF_FREQ_SHIFT / DEGRADED_HOLD)
         │
         ▼
   StateStore (.data/)    ──► Persists saved missions, audit runs & Watchdog transition logs
```

### Core Engineering Guarantees

- **Zero Fabricated Metrics:** All displayed latencies (`ms`), cache hit rates, healthy breaker counts, and circuit states are measured live at runtime (`performance.now()`). Hardcoded availability/uptime percentages have been completely removed.
- **Fail-Safe, Never Fail-Open:** If NOAA SWPC fails (no cached live reading), the engine refuses to emit a quiet-day `GO` verdict — it forces **`DEGRADED`** status and **`DEGRADED_HOLD`** fleet action. If local weather fails, drone verdicts downgrade to **`CAUTION`**. Unknown cities return **`HTTP 404 LOCATION_NOT_FOUND`** instead of silently falling back to a default city.
- **Independent Circuit Breakers:** Separate breakers isolate `noaaSwpc`, `nasaDonki`, `openMeteo`, and `gemini` (`CLOSED → OPEN → HALF_OPEN`).
- **Request-Scoped Fault Injection:** The legacy global `/api/chaos` kill-switch is permanently disabled (`HTTP 410`). Faults are injected strictly per request via the `X-Fault-Inject` header or `faultInject` field so one user never disrupts another session.
- **TypeScript HTTP MCP Server (`server/mcp.ts`):** Native TypeScript MCP tool, resource, and prompt endpoints exposed directly by the Express server — no external Python FastMCP dependency required.

---

## Key Features

- **4 Dedicated Interactive Views (Obsidian Void & Solar Corona UI):**
  1. **Decision Console (`#decision-console`):** Natural-language query console (AR/EN), Sun-to-Earth Heliosphere schematic, traffic-light `DecisionCard`, 4-sector comparison tabs, Sun-to-Earth causal drawer, and **Live 4-Agent Execution Trace Panel** (`AgentTracePanel.tsx`).
  2. **Solar Telemetry & Fleet Ops (`#solar-telemetry`):** **Fleet Actions & Autonomous Watchdog Panel** (`FleetOpsPanel.tsx`) with persistent mission saving, Watchdog sweeps, executable JSON payload inspection, 72h optimal window finder, proactive CME alerts, circuit breaker health table, and live L1 charts.
  3. **City Matrix (`#city-matrix`):** 7-city geomagnetic latitude comparison matrix and 3D dipole magnetic vector breakdown.
  4. **TypeScript MCP & Specs (`#mcp-specs`):** Live interactive MCP tool explorer (`get_space_weather_snapshot`, `evaluate_mission_risk`, `find_safe_flight_window`, `compute_igrf_vector`), resource inspector, HTTP client config copy, and 4 downloadable Markdown engineering specs.
- **May 2024 G5 Superstorm Replay (Historical Simulation):** One-click replay of the historic May 10–11, 2024 storm (`Kp = 9.0`, `Bz = -38.4 nT`, X5.8 flare), explicitly labeled as *Historical Simulation*.
- **Interactive 6-Stage Guided Tour:** Click-to-advance SVG spotlight walkthrough across screens with automatic hash-synced view switching.

---

## Quick Start

### Option A: Local Development (Bun or Node.js 22+)

```bash
git clone https://github.com/Yusufalshikhahmad1111/HelioShield-AI.git
cd HelioShield-AI

# Install dependencies (Bun recommended, npm also supported)
bun install
# or: npm install

# Configure optional environment variables
cp .env.example .env
```

Edit `.env` if you want Gemini-synthesized briefings (optional — the deterministic physics engine, 4-agent pipeline, fallback planner, live telemetry, Watchdog, and MCP endpoints all work with **zero API key**):

```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
HELIOSHIELD_MODEL="gemini-4-hydrogen"
PORT="3000"
```

Start the development server:

```bash
npm run dev
# Opens http://localhost:3000
```

Run tests, typecheck, and production builds:

```bash
npm test              # Runs all 40 unit tests (physics, windowFinder, risk matrix, orchestrator, 4-agent pipeline, tour)
npm run lint          # Runs TypeScript type checking (tsc --noEmit)
npm run build         # Builds the production Vite frontend into dist/
npm run build:server  # Optional standalone server bundle check into dist/server.mjs
```

### Option B: Production Docker Deployment (`oven/bun:1-alpine`)

The multi-stage `Dockerfile` builds the Vite frontend, installs production-only dependencies, and serves the static UI, Express API, and TypeScript MCP endpoints from a single container on `process.env.PORT || 3000` running as the non-root `bun` user.

```bash
# Build the image
docker build -t helioshield-ai .

# Run (default port 3000, optional GEMINI_API_KEY, persistent mission store volume)
docker run --rm -p 3000:3000 \
  -e PORT=3000 \
  -e GEMINI_API_KEY="YOUR_GEMINI_API_KEY" \
  -v helioshield_data:/app/.data \
  helioshield-ai
```

Verify health:

```bash
curl http://localhost:3000/api/health
```

---

## API & TypeScript MCP Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service status, version, mission count, audit run count |
| `GET` | `/api/resilience` | Real per-source circuit breaker states, cache hit rate, last latency |
| `POST` | `/api/assess` | Runs the full 4-agent pipeline and returns `DecisionReport` + `trace` + `fleetAction` |
| `GET` | `/api/geocode?q=...&lang=en` | Open-Meteo geocoding autocomplete |
| `GET` | `/api/missions` | List saved fleet missions from persistent `StateStore` |
| `POST` | `/api/missions` | Save a mission (`name`, `lat`, `lon`, `sector`, `initialStatus`, `initialRiskScore`) |
| `DELETE` | `/api/missions/:id` | Delete a saved mission |
| `GET` | `/api/audit-runs?limit=30` | Inspect persisted 4-agent audit trail |
| `POST` | `/api/watchdog/sweep` | Re-evaluate all saved missions and log status transitions (`GO → NO_GO`, etc.) |
| `GET` | `/api/watchdog/events?limit=50` | Retrieve recorded autonomous Watchdog transitions |
| `GET` | `/api/alerts/preview` | Preview proactive CME / L1 Bz alert payload (accepts `lat`, `lon`, `cityName`, `sector`, `replayG5`) |
| `POST` | `/mcp` | **JSON-RPC 2.0 Streamable HTTP MCP Endpoint** (`initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`) |
| `POST` | `/api/mcp/tools/:toolName` | Execute TypeScript MCP tool via REST (`server/mcp.ts`) |
| `GET` | `/api/mcp/resources` | Inspect live MCP resources (accepts `lat`, `lon`, `cityName`, `sector`) |
| `POST` | `/api/mcp/prompts/:promptId` | Render structured MCP prompt (accepts `lat`, `lon`, `cityName`, `sector`, `replayG5`) |
| `POST` | `/api/chaos` | Disabled (`HTTP 410 GLOBAL_CHAOS_DISABLED`) — use request-scoped fault injection instead |

---

## Live Fault Injection & Watchdog Testing Guide

### 1. Test via the Web UI (Zero Risk to Other Users)
1. Open the **Decision Console** (`#decision-console`). You immediately see the **Live 4-Agent Execution Trace** panel showing `TelemetryAgent → PhysicsGuardrailAgent → MitigationPlannerAgent → FleetActionAgent` with real latencies and cache badges.
2. Click **What-If Lab** to open the sandbox.
3. Click **May 2024 G5 Superstorm Replay (Historical Simulation)** to trigger extreme storm physics across all views.
4. Click **Simulate NOAA Outage** to inject a request-scoped `noaa_fail` outage — observe the verdict lock to **`DEGRADED`**, the fleet payload switch to **`DEGRADED_HOLD`**, and the active fault banner appear (isolated solely to your request).
5. Click **Simulate Gemini Outage** to confirm `MitigationPlannerAgent` switches seamlessly to `deterministic_fallback (0 tokens)` while preserving the locked physics verdict.
6. Clear faults and switch to **Telemetry** (`#solar-telemetry`): save a mission in **Fleet Actions & Autonomous Watchdog**, toggle **G5 Replay Sweep**, and click **Run Autonomous Watchdog Sweep** to watch state transitions (e.g., `GO → NO_GO`) and executable `RTL` / `RTK_SUSPEND` payloads recorded live.

### 2. Test via `curl`

```bash
# Request-scoped NOAA outage (returns DEGRADED + DEGRADED_HOLD, never GO)
curl -s -X POST http://localhost:3000/api/assess \
  -H "Content-Type: application/json" \
  -H "X-Fault-Inject: noaa_fail" \
  -d '{"cityName":"Aleppo","lat":36.2,"lon":37.13,"domain":"drone","language":"en"}' | head -c 600

# Request-scoped Gemini outage (returns deterministic fallback synthesis)
curl -s -X POST http://localhost:3000/api/assess \
  -H "Content-Type: application/json" \
  -H "X-Fault-Inject: gemini_fail" \
  -d '{"cityName":"Aleppo","lat":36.2,"lon":37.13,"domain":"drone","language":"en"}' | head -c 600

# Save a mission, then run a G5 Watchdog sweep
curl -s -X POST http://localhost:3000/api/missions \
  -H "Content-Type: application/json" \
  -d '{"name":"Aleppo Survey UAV","cityName":"Aleppo","lat":36.2,"lon":37.13,"sector":"drone","initialStatus":"GO","initialRiskScore":12}'

curl -s -X POST http://localhost:3000/api/watchdog/sweep \
  -H "Content-Type: application/json" \
  -d '{"replayG5":true}'

# Confirm global chaos endpoint is disabled (HTTP 410)
curl -i -X POST http://localhost:3000/api/chaos

# Call the real JSON-RPC 2.0 Streamable HTTP MCP endpoint
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"evaluate_mission_risk","arguments":{"cityName":"Oslo","sector":"aurora"}}}'
```

---

## Repository Structure

```text
├── Dockerfile                      # Multi-stage oven/bun:1-alpine production container
├── .dockerignore                   # Clean container build context
├── server.ts                       # Express + Vite (dev) / static dist (prod) entry point
├── server/
│   ├── cache.ts                    # Per-source circuit breakers, SWR cache, rate limiter, fault normalization
│   ├── mcp.ts                      # Native TypeScript HTTP MCP server implementation
│   ├── db/store.ts                 # Atomic persistent StateStore (.data/helioshield-store.json)
│   ├── clients/
│   │   ├── noaaSwpc.ts             # NOAA SWPC live telemetry client
│   │   ├── nasaDonki.ts            # NASA CCMC DONKI FLR / CME / GST client
│   │   └── openMeteo.ts            # Open-Meteo geocoding + local weather client
│   └── agent/
│       ├── tracer.ts               # Real performance.now() step tracer
│       ├── telemetryAgent.ts       # Agent 1: parallel telemetry fetch + cache/breaker metrics
│       ├── physicsAgent.ts         # Agent 2: deterministic Object.freeze guardrail engine
│       ├── plannerAgent.ts         # Agent 3: 72h WindowFinder + Gemini / deterministic fallback
│       ├── fleetActionAgent.ts     # Agent 4: executable MAVLink/Webhook action payloads
│       ├── watchdog.ts             # Autonomous mission re-evaluation & transition logger
│       ├── orchestrator.ts         # Pipeline coordinator + query intent parser
│       ├── orchestrator.test.ts    # Intent parsing unit tests
│       └── pipeline.test.ts        # 4-agent, fail-safe, circuit breaker & Watchdog tests
└── src/
    ├── App.tsx                     # Modular 4-view application shell
    ├── hooks/useMissionOps.ts      # Extracted state, API, geocode, fault-inject & Watchdog hook
    ├── lib/                        # Types, i18n, tour state machine, observatory helpers & physics engine
    └── components/                 # TopBar, ViewContextBar, DecisionCard, AgentTracePanel,
                                    # FleetOpsPanel, StormSandbox, MissionIntelligencePanel,
                                    # TelemetryCharts, IgrfVectorBanner, CityMatrix, McpSpecsSection, GuidedTour
```

---

## Third-Party & Open-Source Disclosure

HelioShield AI relies on the following public scientific data sources, AI APIs, and open-source technologies:

### External Data Sources & APIs
- **NOAA Space Weather Prediction Center (SWPC):** Live planetary $K_p$ index, DSCOVR/ACE $L_1$ solar wind plasma and IMF $B_z$, GOES X-ray and proton flux, OVATION Aurora probability grid, alerts, and 3-day geomagnetic forecasts. Publicly available operational data (attribution: *NOAA/NWS Space Weather Prediction Center*).
- **NASA CCMC DONKI:** Solar flare (FLR), coronal mass ejection (CME), and geomagnetic storm (GST) event feeds via the Community Coordinated Modeling Center DONKI API (post-September 30, 2026 endpoint). Publicly available NASA scientific data.
- **Open-Meteo:** Geocoding and terrestrial weather telemetry (wind gusts, cloud cover, precipitation). Attributed under **CC BY 4.0**. *Licensing note:* Open-Meteo's free public API tier is restricted to **non-commercial use**; commercial deployments should migrate to an Open-Meteo commercial plan or a commercially permissive provider such as **MET Norway (`api.met.no`)**.
- **Google Gemini API (`@google/genai`):** Optional server-side advisory briefing synthesis generating structured JSON grounded strictly in pre-computed deterministic telemetry. The system operates safely without a Gemini key via its built-in deterministic fallback template.

### Open-Source Software & Runtime
- **[Bun](https://bun.sh/)** (MIT) — Production runtime and container base image (`oven/bun:1-alpine`).
- **[React 19](https://react.dev/)** (MIT) & **[Vite](https://vite.dev/)** (MIT) — Frontend UI framework and bundler.
- **[Express](https://expressjs.com/)** (MIT) & **[dotenv](https://github.com/motdotla/dotenv)** (BSD-2-Clause) — HTTP server, API routing, and environment configuration.
- **[Tailwind CSS](https://tailwindcss.com/)** (MIT) & **[Lucide React](https://lucide.dev/)** (ISC) — Styling and iconography.
- **[Motion](https://motion.dev/)** (MIT) — UI animations.
- **[TypeScript](https://www.typescriptlang.org/)** (Apache-2.0), **[esbuild](https://esbuild.github.io/)** (MIT), & **[tsx](https://github.com/privatenumber/tsx)** (MIT) — Type safety, bundling, and test execution.
- **Starter Environment:** Built atop a standard React + Vite + Express + TypeScript web application scaffold configured for containerized deployment.

### Scientific Model Scope & Operational Safety Disclaimer
- **Geomagnetic Model Honesty:** `computeIgrfVector` in `src/lib/physics/geomagnetic.ts` implements a **centered tilted dipole approximation** anchored to the IGRF-14 geomagnetic pole coordinates — **not** the full degree-13 spherical harmonic Gauss coefficient expansion of IGRF-14. Values for declination ($D$), inclination ($I$), horizontal ($H$), and total field intensity ($F$) are suitable for educational comparison and approximate geomagnetic latitude banding, not precision magnetic compass calibration or surveying.
- **RTK Drift & Historical Replay:** RTK-GNSS drift ranges displayed in risk matrices are illustrative order-of-magnitude guides calibrated against historical events (including the explicitly labeled *May 2024 G5 Superstorm Replay*), not guaranteed engineering error bounds.
- **Advisory Only:** HelioShield AI provides situational decision support only. Always verify official aviation NOTAMs, local flight regulations, GNSS receiver diagnostics, and authoritative NOAA SWPC / regional advisories prior to conducting field operations.

## Third-Party Components & Disclosure
Built during the Zyrelyx Global AI Hackathon submission window (ending December 31, 2026). External services, models, and open-source tools used:
- **Public Data APIs:** NOAA Space Weather Prediction Center (SWPC), NASA CCMC DONKI, and Open-Meteo Weather & Geocoding APIs.
- **Pre-Trained AI Model:** Google Gemini API (`@google/genai`) used strictly for constrained mission briefing synthesis (with deterministic fallback).
- **Open-Source Frameworks & Tooling:** TypeScript, React, Vite, Node.js, Bun, esbuild, Docker, and Lucide Icons.
- **Development & Hosting:** Prototyped with Google AI Studio and deployed on Google Cloud Run.
- **Creative Assets:** Demo video thumbnail generated with AI assistance (if used).
---

## License

Licensed under the [Apache License 2.0](./LICENSE).
