
export const SPAN_KINDS = ['rpc', 'proc', 'fetch', 'link', 'send', 'hop', 'turn', 'model', 'tool', 'mcp', 'boot', 'frame', 'ui', 'py', 'sample', 'count'] as const
export type SpanKind = (typeof SPAN_KINDS)[number]

export const KIND_LABEL: Record<SpanKind, string> = {
  rpc: 'backend call',
  proc: 'process',
  fetch: 'fetch',
  link: 'cross-host call',
  send: 'send',
  hop: 'send hop',
  turn: 'chat turn',
  model: 'model call',
  tool: 'tool call',
  mcp: 'MCP call',
  boot: 'backend start',
  frame: 'long frame',
  ui: 'window action',
  py: 'research run',
  sample: 'backend sample',
  count: 'counted calls'
}

export type SpanAttrs = Record<string, string | number>

export interface Span {
  id: string
  parent: string | null
  trace: string
  kind: SpanKind
  name: string
  host: string
  start: number
  dur: number
  ok: boolean
  attrs?: SpanAttrs
}

export interface TraceSummary {
  trace: string
  kind: SpanKind
  name: string
  host: string
  start: number
  dur: number
  ok: boolean
  spans: number
  chat?: string
  nonce?: string
}

export interface TraceQuery {
  kind?: SpanKind
  name?: string
  chat?: string
  host?: string
  since?: number
  until?: number
  minMs?: number
  limit?: number
}

export interface TraceTopRow {
  kind: SpanKind
  name: string
  host: string
  n: number
  p50: number
  p95: number
  max: number
  total: number
  caller?: string
}

export interface TraceTopQuery extends TraceQuery {
  names?: string[]
  group?: 'caller'
  by?: 'total' | 'p95' | 'p50' | 'max' | 'n' | 'caller'
}

export interface TraceStats {
  dir: string
  host: string
  days: { day: string; bytes: number; spans: number }[]
  spans: number
  bytes: number
  bytesPerSpan: number | null
  otlpBytesPerSpan: number | null
  otlpGzipBytesPerSpan?: number
  measuredSpans?: number
  oursBytesPerSpanMeasured?: number
  wrapperUs: number | null
  counted: number
  pending: number
}
