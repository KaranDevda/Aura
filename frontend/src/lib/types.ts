export type Lang = 'en' | 'hi' | 'hinglish'

export interface AgentConfig {
  personality: string; speaking_style: string; system_instructions: string; business_context: string; objectives: string
  guardrails: string; fallback: string; primary_language: Lang; languages: Lang[]; greeting: string
  voice_provider: string; voice_id: string; voice_speed: number; handoff_enabled: boolean
  avatar: 'cyan' | 'mint' | 'amber' | 'ivory'; tone: string; formality: '' | 'casual' | 'formal'; response_length: '' | 'brief' | 'detailed'; escalation: string
  blocked_tools: string[]; document_ids: string[]; model: string
}
export interface Agent {
  id: string; name: string; description: string; workflow_id: string | null; config: AgentConfig; active: boolean; version: number; created_at: string; updated_at: string; conversations?: number
}
export type NodeType = 'start' | 'greeting' | 'collect' | 'intent' | 'knowledge' | 'condition' | 'tool' | 'availability' | 'confirmation' | 'handoff' | 'end'
  | 'language' | 'route' | 'verification' | 'eligibility' | 'explain'
export interface NodeConfig {
  instructions?: string; field?: string | null; required?: boolean; tool?: string | null; phase?: 'ask' | 'announce'; level?: 'order' | 'phone'
  variable?: string | null; operator?: 'is_set' | 'equals' | 'contains'; value?: string
}
export interface FlowNode { id: string; type: NodeType; label: string; position: { x: number; y: number }; config: NodeConfig }
export interface FlowEdge { id: string; source: string; target: string; branch: string | null }
export interface Workflow {
  id: string; name: string; description: string; definition: { nodes: FlowNode[]; edges: FlowEdge[] }; version: number; updated_at: string; problems: string[]
}
export interface Conversation {
  id: string; agent_id: string | null; agent_name: string; channel: string; engine: string; stt: string; tts: string; language: string
  customer_name: string; customer_phone: string; status: string; outcome: string; booking_ref: string; order_number: string; summary: string; is_sample: boolean
  recording_consent: boolean; has_recording: boolean; started_at: string; ended_at: string | null; duration_s: number | null
}
export interface ToolRun {
  id: string; turn: number; name: string; requested_by: string; arguments: Record<string, unknown>; result: Record<string, unknown>
  status: 'ok' | 'blocked' | 'error'; duration_ms: number; created_at: string
}
export interface ModelCall {
  id: string; turn: number; model: string; request_id: string; status: string; ttft_ms: number | null; first_event_ms: number | null
  total_ms: number | null; input_tokens: number | null; cached_tokens: number | null; output_tokens: number | null
}
export interface TurnMetric {
  turn: number; engine: string; stt_final_ms: number | null; first_text_ms: number | null; tts_first_audio_ms: number | null
  audible_ms: number | null; total_ms: number | null; interrupted: boolean; endpoint_ms: number | null; barge_in_ms: number | null
}
export interface Booking {
  reference: string; service: string; date: string; time: string; customer_name: string; customer_phone: string; status: string
  conversation_id: string | null; created_at: string
}
export interface ConversationDetail extends Conversation {
  messages: { id: string; turn: number; role: 'customer' | 'agent'; text: string; interrupted: boolean; created_at: string }[]
  tools: ToolRun[]; turns: TurnMetric[]; model_calls: ModelCall[]; booking: Booking | null; order: Order | null; tickets: { id: string; reference: string; category: string; status: string; summary: string }[]
  events: { turn: number; kind: string; detail: string; at: string }[]
}
export interface Doc { id: string; kind: 'faq' | 'pdf' | 'text'; title: string; content: string; characters: number; chunks: number; is_demo: boolean; created_at: string }
export interface Stat { n: number; avg: number | null; p50: number | null; p95: number | null }
export interface Analytics {
  days: number; sessions: number; completed: number; failed: number; active: number; successful: number; bookings: number; conversion: number | null
  resolution_rate: number | null; handoffs: number; handoff_rate: number | null; tool_success: number | null; tool_runs: number; tools_blocked: number; avg_duration_s: number | null
  interruptions: number; offline_sessions: number
  latency: { moss_ttft: Stat; stt_final: Stat; tts_first_audio: Stat; audible: Stat; audible_offline: Stat; total: Stat; endpoint: Stat; barge_in: Stat }
  moss: { calls: number; input_tokens: number; cached_tokens: number; output_tokens: number; errors: number }
  languages: Record<string, number>; tools: { name: string; ok: number; failed: number; held: number }[]
  agents: { name: string; sessions: number; resolved: number; handoffs: number; ttft_p50: number | null }[]; ttft_histogram: { from: number; to: number | null; n: number }[]
  outcomes: Record<string, number>; per_day: { date: string; sessions: number; resolved: number; ttft_p50: number | null }[]
}
export interface Integration { id: string; name: string; env: string[]; configured: boolean; active: boolean; note: string; checkable: boolean; last_check: { ok: boolean; message: string; at: string } | null }
/** Configured is not connected: `connected` means Moss answered a real request since the backend started. */
export interface MossStatus { state: 'not_configured' | 'untested' | 'connected' | 'error'; message: string; at: string | null }
export interface Integrations {
  engine: 'moss' | 'offline'; moss: MossStatus; stt: string; tts: string; model: string; endpoint: string; categories: { name: string; items: Integration[] }[]
}
export interface Benchmark {
  id: string; status: 'running' | 'completed' | 'failed'; created_at: string
  config: { model: string; endpoint: string; n: number; host: string; method: string; warmup: number; max_output_tokens: number }
  samples: { prompt: string; ttft_ms: number | null; total_ms?: number; request_id?: string; error?: string }[]
  summary: { n?: number; succeeded?: number; failed?: number; p50?: number | null; p95?: number | null; min?: number | null; max?: number | null; under_200?: number }
}
export interface Workspace { id: string; name: string; description: string; kind: 'commerce' | 'appointments'; is_demo: boolean }
export interface Order {
  number: string; customer_name: string; customer_phone: string; items: { name: string; qty?: number; price_inr?: number }[]; total_inr: number; payment: string; status: string
  carrier: string; tracking_number: string; last_location: string; placed_on: string; expected_on: string | null; delivered_on: string | null
  cancel_reference: string; cancelled_at: string | null; cancelled_in: string | null; is_demo: boolean; updated_at: string
  returns: { reference: string; status: string; item: string; pickup_on: string | null }[]
  refunds: { reference: string; status: string; amount_inr: number; method: string; expected_on: string | null; processed_on: string | null }[]
}
export interface QueueItem {
  id: string; kind: 'ticket' | 'handoff' | 'callback'; reference: string; customer_name: string; customer_phone: string; order_number: string; category: string; text: string
  status: 'open' | 'resolved'; conversation_id: string | null; created_at: string; resolved_at: string | null
}
export interface Note { id: string; tone: 'amber' | 'red'; to: string; at: string; title: string; text: string }
export interface VersionRow { version: number; created_at: string; changed: string[] }
