import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Play,
  Terminal,
} from 'lucide-react';
import type { Language, LocationInfo, OperationalDomain } from '../lib/types';
import { FASTMCP_CONFIG_SNIPPET, MCP_CURL_EXAMPLE, PROJECT_SPEC_DOCS, t } from '../lib/i18n';

interface McpSpecsSectionProps {
  language: Language;
  activeLocation?: LocationInfo;
  activeDomain?: OperationalDomain;
  replayG5?: boolean;
  onCopyMcp?: () => void;
  onDownloadSpec?: (filename: string) => void;
}

const MCP_TOOLS = [
  {
    name: 'get_space_weather_snapshot',
    labelAr: 'لقطة طقس الفضاء + المرونة',
    labelEn: 'Space Weather Snapshot',
  },
  {
    name: 'evaluate_mission_risk',
    labelAr: 'تقييم مخاطر المهمة (0–100)',
    labelEn: 'Evaluate Mission Risk',
  },
  {
    name: 'find_safe_flight_window',
    labelAr: 'إيجاد أفضل نافذة آمنة',
    labelEn: 'Find Safe Flight Window',
  },
  {
    name: 'compute_igrf_vector',
    labelAr: 'تقريب ثنائي القطب IGRF-14',
    labelEn: 'IGRF-14 Dipole Approximation',
  },
] as const;

export function McpSpecsSection({
  language,
  activeLocation,
  activeDomain = 'drone',
  replayG5 = false,
  onCopyMcp,
  onDownloadSpec,
}: McpSpecsSectionProps) {
  const copy = t(language);
  const isAr = language === 'ar';
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [activeDocIdx, setActiveDocIdx] = useState(0);
  const [selectedTool, setSelectedTool] = useState<string>(MCP_TOOLS[1].name);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolResponse, setToolResponse] = useState<string>('');
  const [toolLatencyMs, setToolLatencyMs] = useState<number | null>(null);
  const [leftTab, setLeftTab] = useState<'playground' | 'config'>('playground');

  const activeDoc = PROJECT_SPEC_DOCS[activeDocIdx];

  const handleCopyMcp = async () => {
    try {
      await navigator.clipboard.writeText(FASTMCP_CONFIG_SNIPPET);
    } catch {
      // Clipboard API may be blocked in sandboxed frames
    }
    setCopiedMcp(true);
    onCopyMcp?.();
    setTimeout(() => setCopiedMcp(false), 2000);
  };

  const handleRunTool = async (toolName: string) => {
    setSelectedTool(toolName);
    setToolLoading(true);
    try {
      const res = await fetch(`/api/mcp/tools/${toolName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityName: activeLocation?.name ?? 'Aleppo',
          lat: activeLocation?.lat ?? 36.2,
          lon: activeLocation?.lon ?? 37.13,
          alt: activeLocation?.elevationM ?? 379,
          sector: activeDomain,
          hours: 72,
          replayG5,
        }),
      });
      const data = await res.json();
      setToolLatencyMs(typeof data.latencyMs === 'number' ? data.latencyMs : null);
      setToolResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setToolResponse(JSON.stringify({ error: err instanceof Error ? err.message : 'Request failed' }, null, 2));
    } finally {
      setToolLoading(false);
    }
  };

  const handleInspectResources = async () => {
    setSelectedTool('resources');
    setToolLoading(true);
    try {
      const res = await fetch('/api/mcp/resources');
      const data = await res.json();
      setToolLatencyMs(null);
      setToolResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setToolResponse(JSON.stringify({ error: err instanceof Error ? err.message : 'Request failed' }, null, 2));
    } finally {
      setToolLoading(false);
    }
  };

  const handleDownloadDoc = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onDownloadSpec?.(filename);
  };

  return (
    <section id="mcp-specs" className="scroll-mt-20 space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-[#F5EFE6] headline-balance">
          {copy.mcpTitle}
        </h2>
        <p className="mt-1 text-sm text-[#A89B8C] max-w-3xl">
          {copy.mcpSubtitle}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12 items-stretch">
        {/* Left Panel: Interactive Live MCP Explorer + Client Config */}
        <div className="lg:col-span-6 flex flex-col rounded-lg observatory-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#241E18] px-5 py-3">
            <div className="flex items-center gap-1.5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === 'playground'}
                onClick={() => setLeftTab('playground')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium cursor-pointer ${
                  leftTab === 'playground'
                    ? 'bg-[#262019] text-[#FBBF24] border border-[#493B2C]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                {isAr ? 'مختبر MCP الحي' : 'Live MCP Explorer'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === 'config'}
                onClick={() => setLeftTab('config')}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium cursor-pointer ${
                  leftTab === 'config'
                    ? 'bg-[#262019] text-[#FBBF24] border border-[#493B2C]'
                    : 'text-[#A89B8C] hover:text-[#F5EFE6]'
                }`}
              >
                {isAr ? 'إعدادات العميل' : 'Client Config'}
              </button>
            </div>

            <button
              type="button"
              data-tour="mcp-copy"
              onClick={handleCopyMcp}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#3B3025] bg-[#1B1713] px-3 py-1 text-xs font-medium text-[#F5EFE6] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedMcp ? (
                <Check className="h-3.5 w-3.5 text-[#4ADE80]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
              )}
              {copiedMcp ? copy.copied : copy.copyConfig}
            </button>
          </div>

          {leftTab === 'playground' ? (
            <div className="flex-1 flex flex-col p-4 gap-3 bg-[#0C0A09]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {MCP_TOOLS.map((tool) => {
                  const active = selectedTool === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => void handleRunTool(tool.name)}
                      className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-start text-xs transition-colors cursor-pointer ${
                        active
                          ? 'border-[#543711] bg-[#1E160B] text-[#FBBF24]'
                          : 'border-[#241E18] bg-[#13110F] text-[#D8CEC2] hover:border-[#F59E0B]'
                      }`}
                    >
                      <span className="truncate font-mono-tabular text-[11px]">{tool.name}</span>
                      <Play className="h-3 w-3 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-[#9C8E7E]">
                <button
                  type="button"
                  onClick={() => void handleInspectResources()}
                  className="underline decoration-[#543711] hover:text-[#FBBF24] cursor-pointer"
                >
                  {isAr
                    ? 'قراءة الموارد (helioshield://alerts/noaa · donki)'
                    : 'Inspect Resources (helioshield://alerts/noaa · donki)'}
                </button>
                {toolLatencyMs !== null && (
                  <span dir="ltr" className="font-mono-tabular text-[#4ADE80]">
                    {toolLatencyMs} ms
                  </span>
                )}
              </div>

              <pre
                dir="ltr"
                className="flex-1 min-h-[180px] max-h-[240px] overflow-auto rounded-md border border-[#241E18] bg-[#080706] p-3.5 font-mono-tabular text-[11px] leading-relaxed text-[#E5D5C0]"
              >
                {toolLoading ? (
                  <span className="inline-flex items-center gap-2 text-[#FBBF24]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Executing {selectedTool}...
                  </span>
                ) : (
                  toolResponse ||
                  '// Click any tool above to run a live call against the TypeScript MCP server (also available via JSON-RPC 2.0 at POST /mcp).'
                )}
              </pre>
            </div>
          ) : (
            <div className="flex-1 overflow-x-auto bg-[#0C0A09] p-5 space-y-4">
              <pre
                dir="ltr"
                className="font-mono-tabular text-xs leading-relaxed text-[#E5D5C0]"
              >
                <code>{FASTMCP_CONFIG_SNIPPET}</code>
              </pre>
              <div className="border-t border-[#241E18] pt-3">
                <p className="text-[11px] font-semibold text-[#FBBF24] mb-2">
                  {isAr ? 'مثال curl مباشر (JSON-RPC 2.0):' : 'Live curl Example (JSON-RPC 2.0):'}
                </p>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded border border-[#241E18] bg-[#080706] p-3 font-mono-tabular text-[11px] leading-relaxed text-[#D8CEC2]"
                >
                  <code>{MCP_CURL_EXAMPLE}</code>
                </pre>
              </div>
            </div>
          )}

          <div className="border-t border-[#241E18] px-5 py-3 text-xs text-[#9C8E7E]">
            {isAr
              ? 'خادم TypeScript MCP (server/mcp.ts) · JSON-RPC 2.0 على POST /mcp · REST على /api/mcp/*'
              : 'TypeScript MCP Server (server/mcp.ts) · JSON-RPC 2.0 at POST /mcp · REST at /api/mcp/*'}
          </div>
        </div>

        {/* Right Panel: 4 Exportable Markdown Specification Docs */}
        <div className="lg:col-span-6 flex flex-col rounded-lg observatory-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#241E18] px-5 py-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist">
              {PROJECT_SPEC_DOCS.map((doc, idx) => {
                const active = idx === activeDocIdx;
                return (
                  <button
                    key={doc.filename}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveDocIdx(idx)}
                    className={`min-h-[34px] rounded-md px-2.5 py-1 text-[11px] font-mono-tabular transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#262019] text-[#FBBF24] border border-[#493B2C]'
                        : 'text-[#A89B8C] hover:text-[#F5EFE6] border border-transparent'
                    }`}
                  >
                    {doc.filename}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => handleDownloadDoc(activeDoc.filename, activeDoc.content)}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#090807] transition-colors hover:bg-[#FBBF24] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.downloadDoc}
            </button>
          </div>

          <div className="p-5 flex-1 flex flex-col gap-3">
            <div className="flex items-start gap-2.5">
              <FileText className="h-4 w-4 text-[#F59E0B] mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-[#F5EFE6]">
                  {isAr ? activeDoc.titleAr : activeDoc.titleEn}
                </h3>
                <p className="text-xs text-[#9C8E7E] mt-0.5">
                  {isAr ? activeDoc.summaryAr : activeDoc.summaryEn}
                </p>
              </div>
            </div>

            <pre
              dir="ltr"
              className="flex-1 max-h-[260px] overflow-auto rounded-md border border-[#241E18] bg-[#0C0A09] p-4 font-mono-tabular text-xs leading-relaxed text-[#D8CEC2] whitespace-pre-wrap"
            >
              {activeDoc.content}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
