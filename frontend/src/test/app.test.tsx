import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../App'
import { setWorkspaceId } from '../lib/api'

const agent = {
  id: 'a1', name: 'Aura', description: 'Front desk', workflow_id: 'w1', active: true, version: 1, conversations: 2, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z',
  config: { personality: '', speaking_style: '', system_instructions: '', business_context: '', objectives: '', guardrails: '', fallback: '', primary_language: 'en', languages: ['en'], greeting: 'Hello', voice_provider: '', voice_id: '', voice_speed: 1, handoff_enabled: true, avatar: 'cyan', tone: '', formality: '', response_length: '', escalation: '', blocked_tools: [], document_ids: [], model: '' },
}
const none = { n: 0, avg: null, p50: null, p95: null }
const DATA: Record<string, unknown> = {
  '/workspaces': [{ id: 'b1', name: 'Nivara Commerce', description: '', kind: 'commerce', is_demo: true }, { id: 'b2', name: 'Nivara Wellness', description: '', kind: 'appointments', is_demo: true }],
  '/orders': [], '/queue': [], '/notifications': [{ id: 'ticket-1', tone: 'amber', to: '/queue', at: '2027-01-01T00:00:00Z', title: 'Ticket TKT-1', text: 'Damaged' }], '/models': { default: 'moss/fastlane-1', models: [] },
  '/agents': [agent],
  '/workflows': [{ id: 'w1', name: 'Reception', description: '', version: 1, updated_at: '', problems: [], definition: { nodes: [{ id: 's', type: 'start', label: 'Start', position: { x: 0, y: 0 }, config: {} }], edges: [] } }],
  '/integrations': { engine: 'offline', moss: { state: 'not_configured', message: 'Moss is not configured.', at: null }, stt: 'browser', tts: 'browser', model: 'moss/fastlane-1', endpoint: '', categories: [{ name: 'Moss Inference', items: [{ id: 'moss', name: 'Moss Inference', env: ['MOSS_PROJECT_ID', 'MOSS_PROJECT_KEY'], configured: false, active: false, note: '', checkable: false, last_check: null }] }] },
  '/conversations': { total: 0, items: [] }, '/knowledge': [], '/knowledge/gaps': [], '/bookings': [], '/benchmarks': [], '/services': [],
  '/voices': { provider: 'browser', voices: [] },
  '/settings': { business: { name: 'Nivara', description: '', is_demo: true }, timezone: 'Asia/Kolkata', access_protected: false, retention_days: 30, max_session_minutes: 20, max_turns_per_minute: 30, allowed_origins: [] },
  '/analytics': { days: 14, sessions: 0, completed: 0, failed: 0, active: 0, successful: 0, bookings: 0, conversion: null, resolution_rate: null, handoffs: 0, languages: {}, tools: [], agents: [], ttft_histogram: [], handoff_rate: null, tool_success: null, tool_runs: 0, tools_blocked: 0, avg_duration_s: null, interruptions: 0, offline_sessions: 0, latency: { moss_ttft: none, stt_final: none, tts_first_audio: none, audible: none, audible_offline: none, total: none, endpoint: none, barge_in: none }, moss: { calls: 0, input_tokens: 0, cached_tokens: 0, output_tokens: 0, errors: 0 }, outcomes: {}, per_day: [] },
}

class FakeSocket {
  static OPEN = 1
  static last: FakeSocket
  readyState = 1
  sent: any[] = []
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  constructor() { FakeSocket.last = this; setTimeout(() => this.onopen?.()) }
  send(m: string) { this.sent.push(JSON.parse(m)) }
  close() { this.onclose?.() }
  emit(e: object) { this.onmessage?.({ data: JSON.stringify(e) }) }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.replace(/^.*\/api/, '').split('?')[0]
    return new Response(JSON.stringify(DATA[path] ?? null), { status: path in DATA ? 200 : 404 })
  }))
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => vi.unstubAllGlobals())

/** Answer one path differently, for this test only. */
const serve = (path: string, body: unknown) => { const old = DATA[path]; DATA[path] = body; undo.push(() => { DATA[path] = old }) }
const undo: (() => void)[] = []
afterEach(() => undo.splice(0).forEach((f) => f()))
const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

test('every sidebar link opens a working page', async () => {
  open()
  const user = userEvent.setup()
  const nav = await screen.findByRole('navigation', { name: 'Main' })
  for (const [link, heading] of [['Agents', 'Agents'], ['Agent Studio', 'Agent Studio'], ['Flow Builder', 'Flow Builder'], ['Live Voice', 'AURA Live'], ['Knowledge Base', 'Knowledge base'], ['Conversations', 'Conversations'], ['Orders', 'Orders'], ['Support Queue', 'Support queue'], ['Analytics', 'Analytics'], ['Integrations', 'Integrations'], ['Settings', 'Settings'], ['Overview', 'Every conversation, intelligently handled.']]) {
    await user.click(within(nav).getByRole('link', { name: link }))
    expect(await screen.findByRole('heading', { level: 1, name: heading }, { timeout: 4000 })).toBeInTheDocument()
  }
}, 20000)

test('unconfigured Moss is stated plainly and empty data invents nothing', async () => {
  open()
  expect(await screen.findByText(/Moss Inference is not connected/)).toBeInTheDocument()
  expect(await screen.findByText('No calls yet')).toBeInTheDocument()
})

test('typed demo: chosen by the person, labelled, with tool, interruption and end', async () => {
  open('/voice')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Type to the demo' }))
  await waitFor(() => expect(FakeSocket.last?.sent[0]).toMatchObject({ type: 'start', agent_id: 'a1', channel: 'text', demo: true }))
  const ws = FakeSocket.last
  ws.emit({ type: 'ready', conversation_id: 'c1', token: 't', engine: 'offline', model: 'offline-rules', stt: 'browser', tts: 'browser', agent: 'Aura', resumed: false, seq: 0 })
  let seq = 0
  const state = (s: string, turn: number) => ws.emit({ type: 'state', state: s, seq: ++seq, session: 'c1', turn, reason: 'test' })
  ws.emit({ type: 'transcript', role: 'agent', text: 'Namaste', turn: 0 })
  state('speaking', 0)
  ws.emit({ type: 'audio_end', turn: 0 })
  state('listening', 0)
  expect(await screen.findByText('Offline demo')).toBeInTheDocument()
  expect(await screen.findByText('Namaste')).toBeInTheDocument()
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'book tomorrow{Enter}')
  expect(ws.sent.at(-1)).toEqual({ type: 'user_text', text: 'book tomorrow' })
  ws.emit({ type: 'transcript', role: 'customer', text: 'book tomorrow', turn: 1 })
  state('generating', 1)
  ws.emit({ type: 'tool', turn: 1, name: 'check_availability', status: 'ok', arguments: {}, result: { ok: true, slots: ['18:00', '18:30'] }, duration_ms: 2, requested_by: 'model' })
  ws.emit({ type: 'delta', turn: 1, text: 'Six or' })
  expect(await screen.findAllByText(/Open: 6:00 PM, 6:30 PM/)).toHaveLength(2) // transcript and activity panel
  await user.click(screen.getByRole('button', { name: 'Stop the agent' }))
  expect(ws.sent.at(-1)).toMatchObject({ type: 'barge_in', turn: 1, by: 'button' })
  ws.emit({ type: 'interrupted', turn: 1, heard: 'Six' })
  state('interrupted', 1)
  expect(await screen.findByText('Interrupted')).toBeInTheDocument()
  ws.emit({ type: 'delta', turn: 1, text: ' LATE' })
  expect(screen.queryByText(/LATE/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'End' }))
  expect(ws.sent.at(-1)).toEqual({ type: 'end' })
  state('completed', 1)
  ws.emit({ type: 'ended', conversation_id: 'c1' })
  expect(await screen.findByRole('link', { name: 'View saved conversation' })).toHaveAttribute('href', '/conversations/c1')
})

test('a refused microphone explains itself and leaves typing available', async () => {
  vi.stubGlobal('webkitSpeechRecognition', class {})
  vi.stubGlobal('AudioContext', class { destination = {}; state = 'running'; createMediaStreamDestination() { return {} } close() {} })
  vi.stubGlobal('AnalyserNode', class { connect() {} })
  vi.stubGlobal('GainNode', class { gain = { setTargetAtTime() {} }; connect() {} })
  serve('/integrations', { ...(DATA['/integrations'] as object), engine: 'moss', moss: { state: 'connected', message: 'Connected.', at: null } })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')) } })
  open('/voice')
  await userEvent.click(await screen.findByRole('button', { name: 'Start call' }))
  expect(await screen.findByText(/Microphone access is blocked/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Type instead' })).toBeEnabled()
})

test('without Moss a real call cannot be started, and the reason and the way out are shown', async () => {
  serve('/integrations/reload', { moss: { state: 'error', message: 'Moss rejected the project ID or key.', at: null }, stt: 'browser', tts: 'browser' })
  open('/voice')
  expect(await screen.findByRole('heading', { name: 'Moss is not connected' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start call' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Check connection' }))
  expect(await screen.findByText('Moss rejected the project ID or key.')).toBeInTheDocument()
})

test('a Moss failure during a call says so and offers a retry', async () => {
  serve('/integrations', { ...(DATA['/integrations'] as object), engine: 'moss', moss: { state: 'connected', message: 'Connected.', at: null } })
  open('/voice')
  await userEvent.click(await screen.findByRole('button', { name: 'Type instead' }))
  await waitFor(() => expect(FakeSocket.last?.sent[0]).toMatchObject({ type: 'start', channel: 'text', demo: false }))
  const ws = FakeSocket.last
  ws.emit({ type: 'ready', conversation_id: 'c1', token: 't', engine: 'moss', model: 'moss/fastlane-1', stt: 'browser', tts: 'browser', agent: 'Aura', resumed: false, seq: 0 })
  ws.emit({ type: 'state', state: 'listening', seq: 1, session: 'c1', turn: 0, reason: 'test' })
  ws.emit({ type: 'error', code: 'moss_unreachable', message: 'Moss could not be reached.', recoverable: true, retry_text: 'where is my order', service: 'moss' })
  expect(await screen.findByText(/Moss could not be reached/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(ws.sent.at(-1)).toEqual({ type: 'user_text', text: 'where is my order' })
})

test('changing workspace swaps the data, the menu and the header sent to the server', async () => {
  open()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Workspace: Nivara Commerce' }))
  await user.click(screen.getByRole('button', { name: /Nivara Wellness/ }))
  const nav = await screen.findByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Bookings' })).toBeInTheDocument()
  expect(within(nav).queryByRole('link', { name: 'Orders' })).not.toBeInTheDocument()
  await waitFor(() => expect(vi.mocked(fetch).mock.lastCall?.[1]?.headers).toMatchObject({ 'X-Aura-Workspace': 'b2' }))
  setWorkspaceId('b1')
})

test('search, shortcuts and notifications', async () => {
  open()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 new' }))
  expect(screen.getByText('Ticket TKT-1')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Mark as read' }))
  await user.keyboard('{Escape}{Control>}k{/Control}')
  await user.type(await screen.findByRole('combobox', { name: /Search pages/ }), 'talk to aura{Enter}')
  expect(await screen.findByRole('heading', { level: 1, name: 'AURA Live' }, { timeout: 4000 })).toBeInTheDocument()
  await waitFor(() => expect(document.querySelector('dialog')).toBeNull()) // closing animation
  await user.keyboard('gq')
  expect(await screen.findByRole('heading', { level: 1, name: 'Support queue' }, { timeout: 4000 })).toBeInTheDocument()
})
